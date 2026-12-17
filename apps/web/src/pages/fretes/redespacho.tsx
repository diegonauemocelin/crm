import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Loader2Icon,
  PlusIcon,
  Trash2Icon,
  TruckIcon,
  WarehouseIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, errorMessage } from "@/lib/api";
import { UF_LIST } from "@/lib/atendimento";
import { useAuth } from "@/lib/auth";
import { useFreightContext } from "@/lib/fretes";

interface Hub {
  id: string;
  name: string;
  city: string;
  uf: string;
  zip: string;
  active: boolean;
  /** Tabelas de redespacho que saem deste endereço; vazio = todas. */
  tableIds: string[];
}
interface RedispatchTable {
  id: string;
  name: string;
  carrierName: string;
  active: boolean;
}
interface Agreement {
  id?: string;
  name: string;
  active: boolean;
  unitIds: string[];
  leg1CarrierId: string;
  hubId: string;
  /** PERCENT = % da nota com frete mínimo; COTACAO = tabela, API ou SSW da transportadora até o centro. */
  pricing: "PERCENT" | "COTACAO";
  percent: number;
  minValue: number | null;
  leg1Days: number | null;
  ufs: string[];
  cities: string[];
  notes: string | null;
}
interface Config {
  hubs: Hub[];
  list: Agreement[];
  tables?: RedispatchTable[];
}

const blank = (hubId = ""): Agreement => ({
  name: "",
  active: true,
  unitIds: [],
  leg1CarrierId: "",
  hubId,
  pricing: "PERCENT",
  percent: 0,
  minValue: null,
  leg1Days: null,
  ufs: [],
  cities: [],
  notes: null,
});
const blankHub = (n: number): Hub => ({
  id: `novo-${Date.now().toString(36)}`,
  name: n ? `Centro Logístico SP ${n + 1}` : "Centro Logístico SP",
  city: "",
  uf: "SP",
  zip: "",
  active: true,
  tableIds: [],
});
const numOrNull = (v: string) =>
  v.trim() === "" ? null : Number(v.replace(",", "."));
const money = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Redespacho pelo Centro Logístico SP (Campanhas de frete): 1º trecho até o Centro Logístico pela transportadora da
 * campanha (% da nota, com frete mínimo) + 2º trecho pelas transportadoras de redespacho (tabela de redespacho delas).
 */
export function RedispatchSection() {
  const { can } = useAuth();
  const editable = can("fretes_tabelas", "edit");
  const qc = useQueryClient();
  const ctx = useFreightContext();
  const q = useQuery({
    queryKey: ["fretes", "redespachos"],
    queryFn: () => api.get<Config>("/fretes/redespachos"),
  });
  const [draft, setDraft] = useState<Config | null>(null);
  const cfg: Config = draft ?? q.data ?? { hubs: [], list: [] };
  // Sem endereço cadastrado: começa com um em branco para preencher.
  const hubs = cfg.hubs.length ? cfg.hubs : [blankHub(0)];
  const list = cfg.list;
  const tables = q.data?.tables ?? [];
  const save = useMutation({
    mutationFn: (c: Config) =>
      api.put<Config>("/fretes/redespachos", { hubs: c.hubs, list: c.list }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["fretes", "redespachos"] });
      setDraft(null);
      toast.success("Redespacho salvo.");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const setHubs = (h: Hub[]) => setDraft({ hubs: h, list, tables });
  const setHub = (k: number, patch: Partial<Hub>) =>
    setHubs(hubs.map((h, j) => (j === k ? { ...h, ...patch } : h)));
  const setList = (l: Agreement[]) => setDraft({ hubs, list: l, tables });
  const set = (i: number, patch: Partial<Agreement>) =>
    setList(list.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const carriers = ctx.data?.carriers ?? [];
  const units = ctx.data?.units ?? [];
  const hubOk = (h: Hub) =>
    !!h.city.trim() && h.zip.replace(/\D/g, "").length === 8;
  const filled = hubs.filter(hubOk);
  const hubName = (id: string) =>
    hubs.find((h) => h.id === id)?.name || hubs[0]?.name || "Centro Logístico";
  const incomplete = (a: Agreement) => !a.leg1CarrierId || !(a.percent >= 0);
  const example = (a: Agreement) => {
    if (!a.percent && !a.minValue) return null;
    const at = (v: number) => Math.max((v * a.percent) / 100, a.minValue ?? 0);
    return `Ex.: nota de ${money(2000)} → ${money(at(2000))} · nota de ${money(10000)} → ${money(at(10000))}`;
  };
  return (
    <div className="space-y-3 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <TruckIcon className="size-5" /> Redespacho pelo Centro Logístico
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            1º trecho: a transportadora escolhida aqui leva da filial até o
            Centro Logístico, cobrando um % do valor da nota com frete mínimo.
            2º trecho: as transportadoras marcadas “Faz redespacho” levam até o
            destino pela tabela de redespacho delas (Tabelas de frete › “Tabela
            de redespacho”). Aparece na cotação quando marcar “Redespacho”.
          </p>
        </div>
        {editable && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setHubs([...hubs, blankHub(hubs.length)])}
            >
              <WarehouseIcon /> Novo endereço
            </Button>
            <Button
              variant="outline"
              onClick={() => setList([blank(hubs[0]?.id), ...list])}
            >
              <PlusIcon /> Nova transportadora do 1º trecho
            </Button>
            <Button
              disabled={
                !draft ||
                save.isPending ||
                list.some(incomplete) ||
                (!!list.length && !filled.length)
              }
              onClick={() => draft && save.mutate({ hubs: filled, list })}
              title={
                list.some(incomplete)
                  ? "Escolha a transportadora e o %"
                  : !filled.length
                    ? "Preencha a cidade e o CEP do Centro Logístico"
                    : undefined
              }
            >
              {save.isPending && <Loader2Icon className="animate-spin" />}{" "}
              Salvar redespacho
            </Button>
          </div>
        )}
      </div>
      {hubs.map((hub, k) => (
        <Card key={hub.id} className={!hub.active ? "opacity-70" : undefined}>
          <CardContent className="grid gap-3 sm:grid-cols-[1fr_1fr_5rem_9rem]">
            <div className="flex items-center gap-2 sm:col-span-4">
              <p className="flex flex-1 items-center gap-2 text-sm font-medium">
                <WarehouseIcon className="size-4" />{" "}
                {hubs.length > 1
                  ? `Endereço ${k + 1} do Centro Logístico`
                  : "Centro Logístico (de onde sai o redespacho)"}
                {!hubOk(hub) && (
                  <span className="text-xs font-normal text-amber-700 dark:text-amber-300">
                    preencha cidade e CEP (sem eles o endereço não é salvo)
                  </span>
                )}
              </p>
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={hub.active}
                  disabled={!editable}
                  onCheckedChange={(v) => setHub(k, { active: v })}
                />{" "}
                Ativo
              </label>
              {editable && hubs.length > 1 && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Excluir endereço"
                  title={
                    list.some((a) => a.hubId === hub.id)
                      ? "As transportadoras do 1º trecho deste endereço passam para o primeiro endereço"
                      : "Excluir endereço"
                  }
                  onClick={() =>
                    setDraft({
                      hubs: hubs.filter((_, j) => j !== k),
                      list: list.map((a) =>
                        a.hubId === hub.id
                          ? { ...a, hubId: hubs.find((_, j) => j !== k)!.id }
                          : a,
                      ),
                      tables,
                    })
                  }
                >
                  <Trash2Icon />
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`h-name-${k}`}>Nome</Label>
              <Input
                id={`h-name-${k}`}
                value={hub.name}
                maxLength={80}
                disabled={!editable}
                onChange={(e) => setHub(k, { name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`h-city-${k}`}>Cidade</Label>
              <Input
                id={`h-city-${k}`}
                value={hub.city}
                placeholder="Ex.: Guarulhos"
                maxLength={80}
                disabled={!editable}
                onChange={(e) => setHub(k, { city: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>UF</Label>
              <Select
                value={hub.uf}
                onValueChange={(v) => setHub(k, { uf: v })}
                disabled={!editable}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label="UF do Centro Logístico"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UF_LIST.map((uf) => (
                    <SelectItem key={uf} value={uf}>
                      {uf}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`h-zip-${k}`}>CEP</Label>
              <Input
                id={`h-zip-${k}`}
                value={hub.zip}
                placeholder="00000-000"
                inputMode="numeric"
                maxLength={9}
                disabled={!editable}
                onChange={(e) => setHub(k, { zip: e.target.value })}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-4">
              <Label>
                Tabelas de redespacho que saem deste endereço{" "}
                {hub.tableIds.length ? `(${hub.tableIds.length})` : "(todas)"}
              </Label>
              {tables.length ? (
                <div className="flex flex-wrap gap-1">
                  {tables.map((t) => {
                    const on = hub.tableIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        disabled={!editable}
                        onClick={() =>
                          setHub(k, {
                            tableIds: on
                              ? hub.tableIds.filter((x) => x !== t.id)
                              : [...hub.tableIds, t.id],
                          })
                        }
                        className={`rounded border px-2 py-0.5 text-xs ${on ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground"}`}
                        title={t.active ? undefined : "Tabela não está ativa"}
                      >
                        {t.carrierName}: {t.name}
                        {!t.active && " (inativa)"}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Nenhuma tabela marcada “Tabela de redespacho” em Tabelas de
                  frete.
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Nenhuma marcada = todas as tabelas de redespacho saem daqui. Com
                mais de um endereço, marque as de cada um.
              </p>
            </div>
          </CardContent>
        </Card>
      ))}
      {q.isLoading && (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      )}
      {q.data && !list.length && (
        <p className="text-sm text-muted-foreground">
          Nenhuma transportadora do 1º trecho cadastrada.
        </p>
      )}
      {list.map((a, i) => (
        <Card
          key={a.id ?? `novo-${i}`}
          className={!a.active ? "opacity-70" : undefined}
        >
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="flex items-end gap-3 md:col-span-2">
              <div className="flex-1 space-y-1.5">
                <Label>
                  1º trecho: transportadora até o {hubName(a.hubId)}
                </Label>
                <Select
                  value={a.leg1CarrierId || undefined}
                  onValueChange={(v) => set(i, { leg1CarrierId: v })}
                  disabled={!editable}
                >
                  <SelectTrigger
                    className="w-full"
                    aria-label="Transportadora do 1º trecho"
                  >
                    <SelectValue placeholder="Escolha a transportadora" />
                  </SelectTrigger>
                  <SelectContent>
                    {carriers.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center gap-2 pb-2 text-sm">
                <Switch
                  checked={a.active}
                  disabled={!editable}
                  onCheckedChange={(v) => set(i, { active: v })}
                />{" "}
                Ativa
              </label>
              {editable && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Excluir"
                  onClick={() => setList(list.filter((_, j) => j !== i))}
                >
                  <Trash2Icon />
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              <div className="space-y-1.5">
                <Label>Como cobra o 1º trecho</Label>
                <Select
                  value={a.pricing ?? "PERCENT"}
                  onValueChange={(v) =>
                    set(i, { pricing: v as Agreement["pricing"] })
                  }
                  disabled={!editable}
                >
                  <SelectTrigger
                    className="w-full"
                    aria-label="Como cobra o 1º trecho"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PERCENT">
                      % da nota com frete mínimo (acordo)
                    </SelectItem>
                    <SelectItem value="COTACAO">
                      Cotação da transportadora (tabela, API ou SSW)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {(a.pricing ?? "PERCENT") === "PERCENT" ? (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`r-pct-${i}`}>% da nota</Label>
                      <Input
                        id={`r-pct-${i}`}
                        inputMode="decimal"
                        value={String(a.percent).replace(".", ",")}
                        disabled={!editable}
                        onChange={(e) =>
                          set(i, {
                            percent:
                              Number(e.target.value.replace(",", ".")) || 0,
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`r-min-${i}`}>Frete mínimo (R$)</Label>
                      <Input
                        id={`r-min-${i}`}
                        inputMode="decimal"
                        value={
                          a.minValue === null
                            ? ""
                            : String(a.minValue).replace(".", ",")
                        }
                        placeholder="sem mínimo"
                        disabled={!editable}
                        onChange={(e) =>
                          set(i, { minValue: numOrNull(e.target.value) })
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`r-days-${i}`}>Prazo (dias úteis)</Label>
                      <Input
                        id={`r-days-${i}`}
                        inputMode="numeric"
                        value={a.leg1Days ?? ""}
                        placeholder="—"
                        disabled={!editable}
                        onChange={(e) =>
                          set(i, { leg1Days: numOrNull(e.target.value) })
                        }
                      />
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Cobra o % da nota; se der menos que o frete mínimo, cobra o
                    mínimo. {example(a)}
                  </p>
                </>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-xs text-muted-foreground">
                    O CRM cota esta transportadora da filial até o CEP do
                    endereço do Centro Logístico, como numa cotação normal:
                    tabela de frete ativa dela, API ou SSW (vale a mais barata
                    dela). O prazo vem da cotação; o campo abaixo só vale se ela
                    não informar.
                  </p>
                  <div className="w-40 space-y-1.5">
                    <Label htmlFor={`r-days-${i}`}>
                      Prazo se faltar (dias úteis)
                    </Label>
                    <Input
                      id={`r-days-${i}`}
                      inputMode="numeric"
                      value={a.leg1Days ?? ""}
                      placeholder="—"
                      disabled={!editable}
                      onChange={(e) =>
                        set(i, { leg1Days: numOrNull(e.target.value) })
                      }
                    />
                  </div>
                </div>
              )}
            </div>
            {hubs.length > 1 && (
              <div className="space-y-1.5">
                <Label>Até qual endereço do Centro Logístico</Label>
                <Select
                  value={
                    hubs.some((h) => h.id === a.hubId) ? a.hubId : hubs[0]!.id
                  }
                  onValueChange={(v) => set(i, { hubId: v })}
                  disabled={!editable}
                >
                  <SelectTrigger
                    className="w-full"
                    aria-label="Endereço do Centro Logístico"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {hubs.map((h) => (
                      <SelectItem key={h.id} value={h.id}>
                        {h.name}
                        {h.city ? ` (${h.city}/${h.uf})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`r-name-${i}`}>Nome (opcional)</Label>
              <Input
                id={`r-name-${i}`}
                value={a.name}
                maxLength={120}
                disabled={!editable}
                onChange={(e) => set(i, { name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label>
                Estados de destino{" "}
                {a.ufs.length ? `(${a.ufs.join(", ")})` : "(todos)"}
              </Label>
              <div className="flex flex-wrap gap-1">
                {UF_LIST.map((uf) => {
                  const on = a.ufs.includes(uf);
                  return (
                    <button
                      key={uf}
                      type="button"
                      disabled={!editable}
                      onClick={() =>
                        set(i, {
                          ufs: on
                            ? a.ufs.filter((x) => x !== uf)
                            : [...a.ufs, uf],
                        })
                      }
                      className={`w-9 rounded border py-0.5 text-xs ${on ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground"}`}
                    >
                      {uf}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`r-cities-${i}`}>Cidades (opcional)</Label>
              <Input
                id={`r-cities-${i}`}
                placeholder="Ex.: Belém/PA — vazio = todas as cidades dos estados"
                value={a.cities.join(", ")}
                disabled={!editable}
                onChange={(e) =>
                  set(i, {
                    cities: e.target.value
                      .split(",")
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label>
                Filiais de origem {a.unitIds.length ? "" : "(todas)"}
              </Label>
              <div className="flex flex-wrap gap-1">
                {units.map((u) => {
                  const on = a.unitIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      disabled={!editable}
                      onClick={() =>
                        set(i, {
                          unitIds: on
                            ? a.unitIds.filter((x) => x !== u.id)
                            : [...a.unitIds, u.id],
                        })
                      }
                      className={`rounded border px-2 py-0.5 text-xs ${on ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground"}`}
                    >
                      {u.name}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor={`r-notes-${i}`}>
                Observação (aparece na cotação)
              </Label>
              <Input
                id={`r-notes-${i}`}
                value={a.notes ?? ""}
                maxLength={500}
                disabled={!editable}
                onChange={(e) => set(i, { notes: e.target.value || null })}
              />
            </div>
          </CardContent>
        </Card>
      ))}
      {draft && (
        <p className="text-sm text-amber-700 dark:text-amber-300">
          Há mudanças não salvas no redespacho.
        </p>
      )}
    </div>
  );
}
