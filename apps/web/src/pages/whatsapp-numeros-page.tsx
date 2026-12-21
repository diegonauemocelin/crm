import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangleIcon,
  HistoryIcon,
  Loader2Icon,
  PencilIcon,
  PlugIcon,
  PlusIcon,
  QrCodeIcon,
  SmartphoneIcon,
  Trash2Icon,
  UnplugIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ReplyFileField, saveReplyFile } from "@/components/chat/organizar";
import { isDirty, useCloseGuard, useConfirm } from "@/components/confirm";
import { MultiSelect } from "@/components/multi-select";
import {
  EmptyState,
  ErrorState,
  formatDateTime,
  InlineError,
  PageHeader,
  TableSkeleton,
} from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { formatPhone, namesOf, useOptions } from "@/lib/atendimento";
import { useAuth } from "@/lib/auth";
import { FILIAL_COLOR_CLASS, type FilialRule, useFiliais } from "@/lib/filiais";
import { cn } from "@/lib/utils";
import type { BusinessDay, BusinessHours } from "@/lib/horario";

type Status = "CONECTADO" | "CONECTANDO" | "DESCONECTADO";
interface WaNumber {
  id: string;
  name: string;
  phone: string | null;
  profileName: string | null;
  status: Status;
  statusReason: string | null;
  unitId: string | null;
  sellerIds: string[];
  /** Logins que usam o número (com o escopo "Próprios", só eles veem as conversas). */
  userIds: string[];
  splitAttendance?: boolean;
  /** Atendente que recebe todos os clientes novos (atendimento dividido). */
  defaultUserId?: string | null;
  createRecords: boolean;
  signMessages: boolean;
  /** ATENDIMENTO (chat) ou MONITORAMENTO (só a direção acompanha; fora do chat). */
  purpose?: "ATENDIMENTO" | "MONITORAMENTO";
  /** Importar mensagens do aparelho ao ler o QR Code (período em dias) e o andamento da última importação. */
  importHistory?: boolean;
  importHistoryDays?: number;
  historyStatus?: "AGUARDANDO" | "IMPORTANDO" | "CONCLUIDO" | null;
  historyCount?: number;
  historyStats?: {
    pedacos: number;
    recebidas: number;
    grupos: number;
    foraDaJanela: number;
    ignoradas: number;
    jaNoCrm: number;
    gravadas: number;
  } | null;
  historyStartedAt?: string | null;
  historyFinishedAt?: string | null;
  connectedAt: string | null;
  disconnectedAt: string | null;
}
interface ListData {
  users: { id: string; name: string }[];
  numbers: WaNumber[];
  limits: {
    maxNumbers: number;
    maxConnected: number;
    connected: number;
    registered: number;
  };
  service: {
    configured: boolean;
    online: boolean;
    version: string | null;
    error: string | null;
  };
}
interface QrData {
  status: Status;
  qr: string | null;
  phone: string | null;
  profileName: string | null;
  statusReason: string | null;
}

const STATUS: Record<Status, { label: string; className: string }> = {
  CONECTADO: {
    label: "Conectado",
    className:
      "border-transparent bg-[#006300]/12 text-[#006300] dark:bg-[#0ca30c]/15 dark:text-[#0ca30c]",
  },
  CONECTANDO: {
    label: "Aguardando o QR Code",
    className:
      "border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-300",
  },
  DESCONECTADO: {
    label: "Desconectado",
    className: "border-transparent bg-muted text-muted-foreground",
  },
};
const NONE = "__none__";
const IMPORT_DAYS = [2, 7, 15, 30] as const;
const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/** O que o WhatsApp mandou na importação (para entender um total baixo ou zero). */
function HistoryStatsLine({ n }: { n: WaNumber }) {
  const st = n.historyStats;
  if (!st)
    return n.historyStatus === "CONCLUIDO" && !(n.historyCount ?? 0) ? (
      <p className="text-xs text-muted-foreground">
        O WhatsApp não mandou mensagens do celular nesta conexão.
      </p>
    ) : null;
  return (
    <p className="text-xs text-muted-foreground">
      Recebidas do celular: {plural(st.recebidas, "mensagem", "mensagens")} em{" "}
      {plural(st.pedacos, "pedaço", "pedaços")} · de grupo {st.grupos} · fora do
      período {st.foraDaJanela} · já no CRM {st.jaNoCrm} · não lidas pelo CRM{" "}
      {st.ignoradas}
    </p>
  );
}

/** Andamento da importação do histórico do aparelho, no cartão do número. */
function HistoryProgress({ n }: { n: WaNumber }) {
  if (n.historyStatus === "IMPORTANDO")
    return (
      <>
        <p
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
          role="status"
        >
          <Loader2Icon className="size-3.5 animate-spin" /> Importando
          histórico: {plural(n.historyCount ?? 0, "mensagem", "mensagens")}
        </p>
        <HistoryStatsLine n={n} />
      </>
    );
  if (n.historyStatus === "AGUARDANDO" && n.status !== "DESCONECTADO")
    return (
      <p className="text-xs text-muted-foreground">
        Importar mensagens do aparelho: o histórico chega depois que o celular
        ler o QR Code.
      </p>
    );
  if (n.historyStatus === "CONCLUIDO")
    return (
      <>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <HistoryIcon className="size-3.5 shrink-0" />
          Histórico importado:{" "}
          {plural(n.historyCount ?? 0, "mensagem", "mensagens")}
          {n.historyFinishedAt
            ? ` · terminou ${formatDateTime(n.historyFinishedAt)}`
            : ""}
        </p>
        <HistoryStatsLine n={n} />
      </>
    );
  if (n.importHistory)
    return (
      <p className="text-xs text-muted-foreground">
        Importar mensagens do aparelho ligado ({n.importHistoryDays ?? 15}{" "}
        dias): vale na próxima leitura do QR Code.
      </p>
    );
  return null;
}

export function Numbers() {
  const { can } = useAuth();
  const q = useQuery({
    queryKey: ["whatsapp-numeros"],
    queryFn: () => api.get<ListData>("/whatsapp/numeros"),
    refetchInterval: 30_000,
  });
  const options = useOptions();
  const names = namesOf(options.data);
  const [editing, setEditing] = useState<WaNumber | "novo" | null>(null);
  const [connecting, setConnecting] = useState<{
    number: WaNumber;
    fresh?: boolean;
  } | null>(null);
  const confirm = useConfirm();
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: ({
      n,
      kind,
    }: {
      n: WaNumber;
      kind: "desconectar" | "excluir";
    }) =>
      kind === "desconectar"
        ? api.post(`/whatsapp/numeros/${n.id}/desconectar`)
        : api.delete(`/whatsapp/numeros/${n.id}`),
    onSuccess: (_r, { kind }) => {
      void qc.invalidateQueries({ queryKey: ["whatsapp-numeros"] });
      toast.success(
        kind === "desconectar"
          ? "Número desconectado. A vaga de conexão foi liberada."
          : "Número excluído.",
      );
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const ask = async (n: WaNumber, kind: "desconectar" | "excluir") => {
    const ok = await confirm(
      kind === "desconectar"
        ? {
            title: `Desconectar o número “${n.name}”?`,
            description:
              "O CRM para de receber e enviar mensagens por este número. Para voltar, será preciso ler o QR Code de novo. O WhatsApp no celular continua funcionando normalmente.",
            confirmLabel: "Desconectar número",
          }
        : {
            title: `Excluir o número “${n.name}”?`,
            description:
              "O número sai do CRM e a conexão com o celular é encerrada. Para usar de novo, cadastre e conecte outra vez. Não dá para desfazer.",
            confirmLabel: "Excluir número",
          },
    );
    if (ok) run.mutate({ n, kind });
  };
  // Sessão caída que ainda aparece conectada (ou troca de aparelho): encerra a sessão e mostra um QR Code novo.
  const askFresh = async (n: WaNumber) => {
    const ok = await confirm({
      title: `Gerar um QR Code novo para “${n.name}”?`,
      description:
        "A conexão atual é encerrada e o número só volta a enviar e receber depois de ler o QR Code novo no celular. Use quando o número aparece conectado, mas as mensagens não saem.",
      confirmLabel: "Gerar QR Code novo",
    });
    if (ok) setConnecting({ number: n, fresh: true });
  };
  const d = q.data;
  const full = !!d && d.limits.registered >= d.limits.maxNumbers;
  const slotsFull = !!d && d.limits.connected >= d.limits.maxConnected;
  return (
    <div>
      <PageHeader
        title="Números de WhatsApp"
        description="Números da empresa ligados ao CRM pela leitura do QR Code no WhatsApp Business do celular."
        actions={
          can("whatsapp", "create") && (
            <Button
              onClick={() => setEditing("novo")}
              disabled={!d || full}
              title={
                full ? "Limite de números cadastrados atingido" : undefined
              }
            >
              <PlusIcon /> Cadastrar número
            </Button>
          )
        }
      />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {d && (
        <div className="space-y-4">
          {!d.service.configured ? (
            <Notice>
              O WhatsApp ainda não foi ligado no servidor. Quem cuida da VPS
              roda: sudo bash deploy/whatsapp.sh ativar
            </Notice>
          ) : !d.service.online ? (
            <Notice>
              O serviço de WhatsApp não está respondendo. {d.service.error}
            </Notice>
          ) : null}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Count
              label="Números cadastrados"
              value={`${d.limits.registered} de ${d.limits.maxNumbers}`}
            />
            <Count
              label="Conectados agora"
              value={`${d.limits.connected} de ${d.limits.maxConnected}`}
              hint={
                slotsFull ? "Para conectar outro, desconecte um." : undefined
              }
            />
            <Count
              label="Serviço"
              value={
                d.service.online
                  ? `Ativo${d.service.version ? ` · v${d.service.version}` : ""}`
                  : d.service.configured
                    ? "Sem resposta"
                    : "Desligado"
              }
            />
          </div>
          {d.numbers.length === 0 ? (
            <EmptyState
              icon={SmartphoneIcon}
              title="Nenhum número cadastrado"
              description="Cadastre um por vendedor ou setor (ex.: Vendas Paraná)."
              action={
                can("whatsapp", "create") && (
                  <Button onClick={() => setEditing("novo")} disabled={full}>
                    <PlusIcon /> Cadastrar número
                  </Button>
                )
              }
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {d.numbers.map((n) => (
                <Card key={n.id}>
                  <CardHeader className="flex flex-row items-start justify-between gap-3">
                    <div className="min-w-0">
                      <CardTitle className="truncate text-base">
                        {n.name}
                      </CardTitle>
                      <CardDescription className="flex items-center gap-1.5">
                        <SmartphoneIcon className="size-3.5" />
                        {n.phone
                          ? formatPhone(n.phone)
                          : "Número aparece depois de conectar"}
                        {n.profileName ? ` · ${n.profileName}` : ""}
                      </CardDescription>
                    </div>
                    <span className="flex shrink-0 flex-wrap justify-end gap-1">
                      {n.purpose === "MONITORAMENTO" && (
                        <Badge variant="secondary">Monitoramento</Badge>
                      )}
                      <Badge
                        variant="outline"
                        className={STATUS[n.status].className}
                      >
                        {STATUS[n.status].label}
                      </Badge>
                    </span>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <p className="text-muted-foreground">
                      {n.unitId ? `${names.get(n.unitId) ?? "Unidade"} · ` : ""}
                      {n.sellerIds.length
                        ? n.sellerIds
                            .map((id) => names.get(id) ?? "—")
                            .join(", ")
                        : "Sem vendedor definido"}
                    </p>
                    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                      <UsersIcon className="mt-0.5 size-3.5 shrink-0" />
                      {n.userIds?.length
                        ? `Usam: ${n.userIds.map((id) => d?.users.find((u) => u.id === id)?.name ?? "usuário removido").join(", ")}`
                        : "Nenhum usuário ligado (só quem vê todas as conversas)"}
                      {n.splitAttendance
                        ? ` · atendimento dividido${n.defaultUserId ? ` · clientes novos para ${d?.users.find((u) => u.id === n.defaultUserId)?.name ?? "usuário removido"}` : ""}`
                        : ""}
                    </p>
                    {n.status === "CONECTADO" && n.connectedAt && (
                      <p className="text-xs text-muted-foreground">
                        Conectado desde {formatDateTime(n.connectedAt)}
                      </p>
                    )}
                    <HistoryProgress n={n} />
                    {n.status === "CONECTADO" &&
                      n.statusReason?.startsWith("Pode estar sem receber") && (
                        <p
                          role="alert"
                          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-900 dark:text-amber-200"
                        >
                          {n.statusReason}
                        </p>
                      )}
                    {n.status === "DESCONECTADO" && n.statusReason && (
                      <p className="text-xs text-muted-foreground">
                        {n.statusReason}
                        {n.disconnectedAt
                          ? ` · ${formatDateTime(n.disconnectedAt)}`
                          : ""}
                      </p>
                    )}
                    {can("whatsapp", "edit") && (
                      <div className="flex flex-wrap gap-2">
                        {n.status === "CONECTADO" ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void ask(n, "desconectar")}
                              disabled={run.isPending}
                            >
                              <UnplugIcon /> Desconectar
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void askFresh(n)}
                              disabled={run.isPending || !d.service.online}
                            >
                              <QrCodeIcon /> Novo QR Code
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() => setConnecting({ number: n })}
                            disabled={
                              !d.service.online ||
                              (n.status !== "CONECTANDO" && slotsFull)
                            }
                            title={
                              slotsFull && n.status !== "CONECTANDO"
                                ? `Limite de ${d.limits.maxConnected} conectados ao mesmo tempo`
                                : undefined
                            }
                          >
                            <PlugIcon />{" "}
                            {n.status === "CONECTANDO"
                              ? "Mostrar QR Code"
                              : "Conectar"}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditing(n)}
                        >
                          <PencilIcon /> Editar
                        </Button>
                        {can("whatsapp", "delete") && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void ask(n, "excluir")}
                            disabled={run.isPending}
                            aria-label={`Excluir número ${n.name}`}
                          >
                            <Trash2Icon />
                          </Button>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Use os números só para conversas com clientes (responder quem
            chamou). Envio em massa por aqui pode fazer o WhatsApp bloquear o
            número.
          </p>
          <AgendaLink />
          <TranscricaoCard editable={can("whatsapp", "edit")} />
          <FiliaisCard editable={can("whatsapp", "edit")} />
        </div>
      )}
      {editing && (
        <NumberDialog
          number={editing === "novo" ? null : editing}
          users={d?.users ?? []}
          onClose={() => setEditing(null)}
        />
      )}
      {connecting && (
        <ConnectDialog
          number={connecting.number}
          fresh={connecting.fresh}
          onClose={() => setConnecting(null)}
        />
      )}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <AlertTriangleIcon className="size-4 shrink-0 text-amber-600" />
      <span>{children}</span>
    </p>
  );
}

function Count({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="space-y-1 px-4">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold tracking-tight">{value}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

function NumberDialog({
  number,
  users,
  onClose,
}: {
  number: WaNumber | null;
  users: { id: string; name: string }[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const options = useOptions();
  const [name, setName] = useState(number?.name ?? "");
  const [unitId, setUnitId] = useState<string | null>(number?.unitId ?? null);
  const [sellerIds, setSellerIds] = useState<string[]>(number?.sellerIds ?? []);
  const [userIds, setUserIds] = useState<string[]>(number?.userIds ?? []);
  const [split, setSplit] = useState(number?.splitAttendance ?? false);
  const [defaultUserId, setDefaultUserId] = useState<string | null>(
    number?.defaultUserId ?? null,
  );
  const [createRecords, setCreateRecords] = useState(
    number?.createRecords ?? true,
  );
  const [signMessages, setSignMessages] = useState(
    number?.signMessages ?? true,
  );
  const [purpose, setPurpose] = useState<"ATENDIMENTO" | "MONITORAMENTO">(
    number?.purpose ?? "ATENDIMENTO",
  );
  const [importHistory, setImportHistory] = useState(
    number?.importHistory ?? false,
  );
  const [importHistoryDays, setImportHistoryDays] = useState(
    number?.importHistoryDays ?? 15,
  );
  const monitor = purpose === "MONITORAMENTO";
  const [error, setError] = useState<string | null>(null);
  const current = {
    name,
    unitId,
    sellerIds,
    userIds,
    split,
    defaultUserId,
    createRecords,
    signMessages,
    purpose,
    importHistory,
    importHistoryDays,
  };
  const [initial] = useState(current);
  const guard = useCloseGuard(isDirty(initial, current), onClose, "o número");
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        unitId,
        sellerIds,
        userIds,
        splitAttendance: split && !monitor,
        defaultUserId:
          !monitor && split && defaultUserId && userIds.includes(defaultUserId)
            ? defaultUserId
            : null,
        createRecords,
        signMessages,
        purpose,
        importHistory,
        importHistoryDays,
      };
      return number
        ? api.put(`/whatsapp/numeros/${number.id}`, body)
        : api.post("/whatsapp/numeros", body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["whatsapp-numeros"] });
      toast.success(
        number
          ? "Número atualizado."
          : "Número cadastrado. Agora clique em Conectar e leia o QR Code.",
      );
      onClose();
    },
    onError: (err) => setError(errorMessage(err)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && void guard()}>
      <DialogContent className="flex max-h-[92vh] flex-col sm:max-w-4xl">
        <form
          className="flex min-h-0 flex-1 flex-col gap-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setError(null);
            save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {number ? "Editar número" : "Cadastrar número"}
            </DialogTitle>
            <DialogDescription>
              O número do WhatsApp é preenchido sozinho quando o celular ler o
              QR Code.
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-4 grid min-h-0 flex-1 gap-4 overflow-y-auto px-4 py-1 md:grid-cols-2 md:gap-6">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="wa-n-name" required>
                  Nome
                </Label>
                <Input
                  id="wa-n-name"
                  required
                  minLength={2}
                  maxLength={80}
                  placeholder="Ex.: Vendas Paraná"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                />
              </div>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">
                  Este número é de
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      [
                        "ATENDIMENTO",
                        "Atendimento",
                        "Aparece no chat: a equipe conversa por ele, com robô, pré-venda e mensagens automáticas.",
                      ],
                      [
                        "MONITORAMENTO",
                        "Monitoramento",
                        "Não aparece no chat. A direção acompanha no painel do WhatsApp e em Monitorar conversas (só leitura).",
                      ],
                    ] as const
                  ).map(([v, t, desc]) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={purpose === v}
                      onClick={() => setPurpose(v)}
                      className={cn(
                        "min-h-11 rounded-md border p-3 text-left text-sm transition-colors",
                        purpose === v
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "hover:bg-muted",
                      )}
                    >
                      <span className="block font-medium">{t}</span>
                      <span className="block text-xs text-muted-foreground">
                        {desc}
                      </span>
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="space-y-1.5">
                <Label htmlFor="wa-n-unit">Unidade</Label>
                <Select
                  value={unitId ?? NONE}
                  onValueChange={(v) => setUnitId(v === NONE ? null : v)}
                >
                  <SelectTrigger id="wa-n-unit" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sem unidade</SelectItem>
                    {options.data?.units.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-n-sellers">
                  Vendedores que atendem por este número
                </Label>
                <MultiSelect
                  id="wa-n-sellers"
                  items={options.data?.sellers ?? []}
                  value={sellerIds}
                  onChange={setSellerIds}
                  placeholder="Selecione os vendedores"
                />
                <p className="text-xs text-muted-foreground">
                  Com um vendedor só, os contatos novos vão para a fila dele.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-n-users">
                  Usuários que usam este número
                </Label>
                <MultiSelect
                  id="wa-n-users"
                  items={users}
                  value={userIds}
                  onChange={setUserIds}
                  placeholder="Selecione os usuários"
                />
                <p className="text-xs text-muted-foreground">
                  Quem tem a permissão Chat WhatsApp como “Próprios” só vê os
                  números ligados a ele (ou ao vendedor dele). Administrador e
                  Gestor comercial veem todos.
                </p>
              </div>
            </div>
            <div className="space-y-3">
              <p className="text-sm font-medium">Como o número funciona</p>
              {!monitor && (
                <div className="space-y-3 rounded-md border p-3 text-sm">
                  <label className="flex items-start justify-between gap-3">
                    <span>
                      Atendimento dividido entre os usuários
                      <span className="block text-xs text-muted-foreground">
                        Cada cliente fica com um atendente: os outros do número
                        não leem a conversa, a não ser que sejam adicionados
                        como participantes. Clientes novos vão para o atendente
                        padrão (abaixo) ou entram na fila até alguém assumir (ou
                        responder). Conversas com colegas, fornecedores e outros
                        ficam visíveis para todos.
                      </span>
                    </span>
                    <Switch checked={split} onCheckedChange={setSplit} />
                  </label>
                  {split && (
                    <div className="space-y-1.5 border-t pt-3">
                      <Label
                        htmlFor="wa-n-default"
                        className="text-xs font-medium"
                      >
                        Atendente que recebe os clientes novos
                      </Label>
                      <Select
                        value={
                          defaultUserId && userIds.includes(defaultUserId)
                            ? defaultUserId
                            : NONE
                        }
                        onValueChange={(v) =>
                          setDefaultUserId(v === NONE ? null : v)
                        }
                      >
                        <SelectTrigger id="wa-n-default" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>
                            Ninguém: os clientes novos entram na fila
                          </SelectItem>
                          {users
                            .filter((u) => userIds.includes(u.id))
                            .map((u) => (
                              <SelectItem key={u.id} value={u.id}>
                                {u.name}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground">
                        Todo cliente que chamar sem atendente vai direto para
                        esta pessoa. Ela pode transferir ou adicionar outros
                        atendentes do número como participantes.
                      </p>
                    </div>
                  )}
                  {split && (
                    <p className="border-t pt-3 text-xs text-muted-foreground">
                      Setores (Vendas, Pós-venda, Financeiro...), quem atende em
                      cada um e os gestores ficam em{" "}
                      <Link
                        to="/configuracoes?secao=setores"
                        className="font-medium text-foreground underline underline-offset-4"
                      >
                        Configurações → Setores e equipes
                      </Link>
                      .
                    </p>
                  )}
                </div>
              )}
              {!monitor && (
                <>
                  <label className="flex items-start justify-between gap-3 rounded-md border p-3 text-sm">
                    <span>
                      Este número abre pré-venda
                      <span className="block text-xs text-muted-foreground">
                        Desligue em números que não são de venda (ex.:
                        financeiro). O histórico no lead segue as regras do
                        WhatsApp, abaixo na página.
                      </span>
                    </span>
                    <Switch
                      checked={createRecords}
                      onCheckedChange={setCreateRecords}
                    />
                  </label>
                  <label className="flex items-start justify-between gap-3 rounded-md border p-3 text-sm">
                    <span>
                      Assinar as mensagens enviadas pelo CRM
                      <span className="block text-xs text-muted-foreground">
                        Começam com o nome de quem enviou (ex.: *Diego:*), para
                        o cliente saber com quem fala.
                      </span>
                    </span>
                    <Switch
                      checked={signMessages}
                      onCheckedChange={setSignMessages}
                    />
                  </label>
                </>
              )}
              <div className="space-y-3 rounded-md border p-3 text-sm">
                <label className="flex items-start justify-between gap-3">
                  <span>
                    Importar mensagens do aparelho
                    <span className="block text-xs text-muted-foreground">
                      Traz para o CRM as conversas que já estão no celular, do
                      período escolhido, com a data e a hora originais. Nenhuma
                      mensagem automática é enviada e não abre lead nem
                      pré-venda.
                    </span>
                  </span>
                  <Switch
                    checked={importHistory}
                    onCheckedChange={setImportHistory}
                    aria-label="Importar mensagens do aparelho"
                  />
                </label>
                {importHistory && (
                  <div className="space-y-2 border-t pt-3">
                    <Label
                      htmlFor="wa-n-history-days"
                      className="text-xs font-medium"
                    >
                      Período
                    </Label>
                    <Select
                      value={String(importHistoryDays)}
                      onValueChange={(v) => setImportHistoryDays(Number(v))}
                    >
                      <SelectTrigger id="wa-n-history-days" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {IMPORT_DAYS.map((d) => (
                          <SelectItem key={d} value={String(d)}>
                            Últimos {d} dias
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      O WhatsApp só manda o histórico no momento em que o número
                      é conectado pelo QR Code. Se este número já está
                      conectado, é preciso clicar em Desconectar e depois em
                      Conectar, lendo o QR Code de novo. As conversas ficam só
                      neste número (não se misturam com as de outros números).
                      Mensagens com mais de 2 dias entram como registro: não
                      contam como não lidas nem no tempo de espera.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => void guard()}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={save.isPending}>
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Pede a conexão e mostra o QR Code, consultando a cada 3 s até o celular ler. */
function ConnectDialog({
  number,
  fresh,
  onClose,
}: {
  number: WaNumber;
  fresh?: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: () =>
      api.post<QrData>(
        `/whatsapp/numeros/${number.id}/conectar${fresh ? "?novo=1" : ""}`,
      ),
    onError: (err) => setError(errorMessage(err)),
    onSettled: () =>
      void qc.invalidateQueries({ queryKey: ["whatsapp-numeros"] }),
  });
  // Só começa uma vez ao abrir.
  // Um pedido só, mesmo com o efeito rodando duas vezes (cada pedido de QR Code novo troca a sessão).
  const started = useRef(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start.mutate();
  }, []);
  const poll = useQuery({
    queryKey: ["whatsapp-qr", number.id],
    queryFn: () => api.get<QrData>(`/whatsapp/numeros/${number.id}/qr`),
    enabled: start.isSuccess,
    // Não guarda a resposta depois de fechar: o "Conectado" de uma leitura anterior fecharia o diálogo na hora.
    gcTime: 0,
    refetchInterval: (q) =>
      q.state.data?.status === "CONECTANDO" || !q.state.data ? 3000 : false,
  });
  const data = poll.data ?? start.data;
  useEffect(() => {
    if (data?.status === "CONECTADO") {
      toast.success(
        `Conectado${data.phone ? `: ${formatPhone(data.phone)}` : ""}.`,
      );
      void qc.invalidateQueries({ queryKey: ["whatsapp-numeros"] });
      onClose();
    }
  }, [data?.status, data?.phone, onClose, qc]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Conectar {number.name}</DialogTitle>
          <DialogDescription>
            No celular, abra o WhatsApp Business → toque nos três pontinhos (ou
            em Configurações) → Aparelhos conectados. Se o CRM ainda aparecer na
            lista, desconecte-o primeiro. Depois toque em Conectar um aparelho e
            aponte para o QR Code.
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-72 items-center justify-center">
          {error ? (
            <p className="text-sm text-destructive">{error}</p>
          ) : data?.qr ? (
            <img
              src={data.qr}
              alt="QR Code para conectar o WhatsApp"
              className="size-64 rounded-md border bg-white p-2"
            />
          ) : data?.status === "DESCONECTADO" ? (
            <p className="text-center text-sm text-muted-foreground">
              {data.statusReason ?? "A conexão foi cancelada."} Feche e tente de
              novo.
            </p>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" /> Gerando o QR Code…
            </p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          O QR Code se renova sozinho. Sem leitura em 3 minutos, a conexão é
          cancelada e libera a vaga.
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface QuickReply {
  id: string;
  title: string;
  text: string;
  fileName?: string | null;
  files?: { id: string; name: string }[];
}

/** Respostas rápidas do chat. {nome} vira o primeiro nome do cliente e {vendedor} o de quem envia. */
export function QuickReplies({ editable }: { editable: boolean }) {
  const qc = useQueryClient();
  // Aqui ficam só as padrão da empresa; as pessoais cada usuário cria no próprio chat.
  const list = useQuery({
    queryKey: ["chat-respostas-admin"],
    queryFn: () =>
      api
        .get<(QuickReply & { standard?: boolean })[]>("/chat/respostas")
        .then((r) => r.filter((x) => x.standard !== false)),
  });
  const [editing, setEditing] = useState<QuickReply | "nova" | null>(null);
  const confirm = useConfirm();
  const remove = async (r: QuickReply) => {
    if (
      await confirm({
        title: `Excluir a resposta rápida “${r.title}”?`,
        description: "Ela some do chat de todos. Não dá para desfazer.",
        confirmLabel: "Excluir resposta rápida",
      })
    )
      del.mutate(r.id);
  };
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/chat/respostas/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["chat-respostas-admin"] });
      toast.success("Resposta excluída.");
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Respostas rápidas</CardTitle>
          <CardDescription>
            Textos prontos para todos no chat (botão do raio). Cada usuário
            também pode criar as suas no próprio chat. Use {"{nome}"} para o
            primeiro nome do cliente e {"{vendedor}"} para o de quem envia.
          </CardDescription>
        </div>
        {editable && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setEditing("nova")}
          >
            <PlusIcon /> Nova
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {list.error && !list.data ? (
          <InlineError error={list.error} onRetry={() => void list.refetch()} />
        ) : (list.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhuma resposta cadastrada.
          </p>
        ) : (
          <ul className="divide-y rounded-md border">
            {list.data!.map((r) => (
              <li
                key={r.id}
                className="flex items-start gap-3 px-3 py-2 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{r.title}</p>
                  <p className="line-clamp-2 text-xs whitespace-pre-line text-muted-foreground">
                    {r.text}
                  </p>
                  {r.fileName && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      📎 {r.fileName}
                    </p>
                  )}
                </div>
                {editable && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditing(r)}
                      aria-label={`Editar resposta rápida ${r.title}`}
                    >
                      <PencilIcon />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void remove(r)}
                      disabled={del.isPending}
                      aria-label={`Excluir resposta rápida ${r.title}`}
                    >
                      <Trash2Icon />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {editing && (
        <QuickReplyDialog
          reply={editing === "nova" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

function QuickReplyDialog({
  reply,
  onClose,
}: {
  reply: QuickReply | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(reply?.title ?? "");
  const [text, setText] = useState(reply?.text ?? "");
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<File[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [initial] = useState({ title, text });
  const guard = useCloseGuard(
    isDirty(initial, { title, text }) ||
      picked.length > 0 ||
      removed.length > 0,
    onClose,
    "a resposta",
  );
  const save = useMutation({
    mutationFn: async () => {
      const saved = await (reply
        ? api.put<{ id: string }>(`/chat/respostas/${reply.id}`, {
            title,
            text,
          })
        : api.post<{ id: string }>("/chat/respostas", {
            title,
            text,
            standard: true,
          }));
      await saveReplyFile(saved.id, picked, removed);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["chat-respostas-admin"] });
      void qc.invalidateQueries({ queryKey: ["chat-respostas"] });
      toast.success("Resposta salva.");
      onClose();
    },
    onError: (err) => setError(errorMessage(err)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && void guard()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setError(null);
            save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {reply ? "Editar resposta rápida" : "Nova resposta rápida"}
            </DialogTitle>
            <DialogDescription>
              Ex.: Olá {"{nome}"}, aqui é o {"{vendedor}"}. Como posso ajudar?
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="qr-title" required>
              Título
            </Label>
            <Input
              id="qr-title"
              required
              maxLength={60}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="qr-text" required>
              Texto
            </Label>
            <Textarea
              id="qr-text"
              required
              rows={5}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Arquivos (opcional, até 3)</Label>
            <ReplyFileField
              current={reply?.files}
              picked={picked}
              removed={removed}
              onPick={setPicked}
              onRemove={setRemoved}
            />
            <p className="text-xs text-muted-foreground">
              Catálogo em PDF, tabela, foto ou vídeo (até 64 MB cada). Vão
              juntos, na ordem, com o texto como legenda do primeiro.
            </p>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => void guard()}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={save.isPending}>
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface WaRules {
  newContact: "LEAD_E_PREVENDA" | "SO_LEAD" | "NADA";
  knownLead: "HISTORICO_E_PREVENDA" | "SO_HISTORICO";
  reopenDays: number;
  yellowMinutes?: number;
  redMinutes?: number;
  businessHours?: BusinessHours;
  away?: {
    enabled: boolean;
    text: string;
    cooldownHours: number;
    numberIds?: string[];
  };
  retention?: {
    enabled: boolean;
    clientMonths: number;
    otherMonths: number;
    mediaMonths: number;
  };
  close?: { enabled: boolean; text: string };
}
const WEEKDAYS = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
];
const NEW_CONTACT: Record<WaRules["newContact"], string> = {
  LEAD_E_PREVENDA: "Vira lead (com o histórico da conversa) e abre pré-venda",
  SO_LEAD: "Vira lead com o histórico da conversa, sem pré-venda",
  NADA: 'Fica só no chat, "A classificar" (o operador marca se for venda)',
};
const KNOWN_LEAD: Record<WaRules["knownLead"], string> = {
  HISTORICO_E_PREVENDA:
    "Entra no histórico do lead e abre pré-venda nova depois do prazo sem conversa",
  SO_HISTORICO: "Só entra no histórico do lead",
};

/** Prazo de guarda das conversas (LGPD): passado o prazo, o CRM apaga sozinho (uma vez por dia). */
function RetentionSettings({
  form,
  set,
  editable,
}: {
  form: WaRules;
  set: <K extends keyof WaRules>(k: K, v: WaRules[K]) => void;
  editable: boolean;
}) {
  const r = form.retention ?? {
    enabled: true,
    clientMonths: 60,
    otherMonths: 24,
    mediaMonths: 12,
  };
  const num = (k: "clientMonths" | "otherMonths" | "mediaMonths", v: string) =>
    set("retention", { ...r, [k]: Number(v) });
  return (
    <div className="space-y-3 rounded-md border p-3">
      <label className="flex items-center justify-between gap-3">
        <span>
          <span className="block text-sm font-medium">
            Prazo de guarda das conversas (LGPD)
          </span>
          <span className="block text-xs text-muted-foreground">
            A LGPD (Lei 13.709/2018, arts. 15 e 16) manda apagar os dados quando
            a finalidade acaba, permitindo guardar o necessário para cumprir a
            lei e se defender (art. 7º, VI). Passado o prazo, o CRM apaga
            sozinho, uma vez por dia, e registra na auditoria.
          </span>
        </span>
        <Switch
          checked={r.enabled}
          onCheckedChange={(v) => set("retention", { ...r, enabled: v })}
          disabled={!editable}
          aria-label="Apagar conversas pelo prazo de guarda"
        />
      </label>
      {r.enabled && (
        <div className="grid gap-2 text-sm sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="ret-client">Clientes (meses)</Label>
            <Input
              id="ret-client"
              type="number"
              min={6}
              max={120}
              className="h-8 w-24"
              value={r.clientMonths}
              onChange={(e) => num("clientMonths", e.target.value)}
              disabled={!editable}
            />
            <p className="text-xs text-muted-foreground">
              Padrão 60 (5 anos): prazo do Código de Defesa do Consumidor (art.
              27) para reclamações.
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ret-other">
              Colegas, fornecedores e outros (meses)
            </Label>
            <Input
              id="ret-other"
              type="number"
              min={3}
              max={120}
              className="h-8 w-24"
              value={r.otherMonths}
              onChange={(e) => num("otherMonths", e.target.value)}
              disabled={!editable}
            />
            <p className="text-xs text-muted-foreground">Padrão 24 (2 anos).</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ret-media">
              Fotos, áudios e documentos (meses)
            </Label>
            <Input
              id="ret-media"
              type="number"
              min={1}
              max={120}
              className="h-8 w-24"
              value={r.mediaMonths}
              onChange={(e) => num("mediaMonths", e.target.value)}
              disabled={!editable}
            />
            <p className="text-xs text-muted-foreground">
              Padrão 12. O arquivo sai antes; o texto da conversa fica até o
              prazo dela.
            </p>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Pedido do próprio cliente para apagar os dados (art. 18): use
        “Anonimizar” na ficha do lead. As conversas e os arquivos dele saem na
        hora.
      </p>
    </div>
  );
}

/** Horário comercial (pausa os avisos de "sem resposta") e a mensagem automática para quem chama fora dele. */
function HoursAndAway({
  form,
  set,
  editable,
}: {
  form: WaRules;
  set: <K extends keyof WaRules>(k: K, v: WaRules[K]) => void;
  editable: boolean;
}) {
  const hours = form.businessHours ?? {
    enabled: false,
    days: [null, null, null, null, null, null, null],
  };
  const away = form.away ?? { enabled: false, text: "", cooldownHours: 12 };
  const numbers = useQuery({
    queryKey: ["whatsapp-numeros"],
    queryFn: () => api.get<ListData>("/whatsapp/numeros"),
  });
  const picked = away.numberIds ?? [];
  const toggleNumber = (id: string, on: boolean) =>
    set("away", {
      ...away,
      numberIds: on ? [...picked, id] : picked.filter((x) => x !== id),
    });
  const setDay = (i: number, v: BusinessDay | null) =>
    set("businessHours", {
      ...hours,
      days: hours.days.map((d, k) => (k === i ? v : d)),
    });
  return (
    <div className="space-y-3 rounded-md border p-3">
      <label className="flex items-center justify-between gap-3">
        <span>
          <span className="block text-sm font-medium">Horário comercial</span>
          <span className="block text-xs text-muted-foreground">
            Horário de Brasília. Fora dele (inclusive no almoço), o tempo de
            espera do cliente, os prazos da pré-venda e da pós-venda e a
            mensagem depois do repasse param de contar, e pode sair a mensagem
            de ausência.
          </span>
        </span>
        <Switch
          checked={hours.enabled}
          onCheckedChange={(v) =>
            set("businessHours", { ...hours, enabled: v })
          }
          disabled={!editable}
          aria-label="Usar horário comercial"
        />
      </label>
      {hours.enabled && (
        <div className="grid gap-1.5 xl:grid-cols-2">
          {WEEKDAYS.map((name, i) => {
            const d = hours.days[i] ?? null;
            return (
              <div
                key={name}
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <Switch
                  checked={!!d}
                  onCheckedChange={(v) =>
                    setDay(i, v ? { start: "08:00", end: "18:00" } : null)
                  }
                  disabled={!editable}
                  aria-label={name + " aberto"}
                />
                <span className="w-16">{name}</span>
                {d ? (
                  <>
                    <Input
                      type="time"
                      className="h-8 w-24"
                      value={d.start}
                      onChange={(e) =>
                        setDay(i, { ...d, start: e.target.value })
                      }
                      disabled={!editable}
                      aria-label={name + ": abre"}
                    />
                    <span className="text-muted-foreground">às</span>
                    <Input
                      type="time"
                      className="h-8 w-24"
                      value={d.end}
                      onChange={(e) => setDay(i, { ...d, end: e.target.value })}
                      disabled={!editable}
                      aria-label={name + ": fecha"}
                    />
                    {d.pauseStart ? (
                      <span className="flex items-center gap-1">
                        <span className="text-muted-foreground">almoço</span>
                        <Input
                          type="time"
                          className="h-8 w-24"
                          value={d.pauseStart}
                          onChange={(e) =>
                            setDay(i, { ...d, pauseStart: e.target.value })
                          }
                          disabled={!editable}
                          aria-label={name + ": início do almoço"}
                        />
                        <span className="text-muted-foreground">às</span>
                        <Input
                          type="time"
                          className="h-8 w-24"
                          value={d.pauseEnd ?? ""}
                          onChange={(e) =>
                            setDay(i, { ...d, pauseEnd: e.target.value })
                          }
                          disabled={!editable}
                          aria-label={name + ": fim do almoço"}
                        />
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          onClick={() =>
                            setDay(i, { start: d.start, end: d.end })
                          }
                          disabled={!editable}
                          aria-label={name + ": tirar o almoço"}
                          title="Tirar o almoço"
                        >
                          <XIcon />
                        </Button>
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          setDay(i, {
                            ...d,
                            pauseStart: "12:00",
                            pauseEnd: "13:30",
                          })
                        }
                        disabled={!editable}
                      >
                        + almoço
                      </Button>
                    )}
                  </>
                ) : (
                  <span className="text-muted-foreground">fechado</span>
                )}
              </div>
            );
          })}
        </div>
      )}
      <label className="flex items-center justify-between gap-3 border-t pt-3">
        <span>
          <span className="block text-sm font-medium">
            Mensagem de ausência
          </span>
          <span className="block text-xs text-muted-foreground">
            Resposta automática para cliente que chama fora do horário
            comercial. Não conta como atendimento: a conversa continua
            aguardando resposta.
          </span>
        </span>
        <Switch
          checked={away.enabled}
          onCheckedChange={(v) => set("away", { ...away, enabled: v })}
          disabled={!editable || !hours.enabled}
          aria-label="Enviar mensagem de ausência"
        />
      </label>
      {!hours.enabled && (
        <p className="text-xs text-muted-foreground">
          Ligue o horário comercial para usar a mensagem de ausência.
        </p>
      )}
      {hours.enabled && away.enabled && (
        <div className="space-y-2">
          <Textarea
            rows={3}
            maxLength={1000}
            value={away.text}
            onChange={(e) => set("away", { ...away, text: e.target.value })}
            disabled={!editable}
            aria-label="Texto da mensagem de ausência"
          />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>Enviar de novo para o mesmo contato só depois de</span>
            <Input
              type="number"
              min={1}
              max={168}
              className="h-8 w-20"
              value={away.cooldownHours}
              onChange={(e) =>
                set("away", { ...away, cooldownHours: Number(e.target.value) })
              }
              disabled={!editable}
              aria-label="Horas entre mensagens de ausência"
            />
            <span>horas</span>
          </div>
          {(numbers.data?.numbers.length ?? 0) > 1 && (
            <div className="space-y-1.5 rounded-md border p-2">
              <p className="text-sm font-medium">Em quais números enviar</p>
              <p className="text-xs text-muted-foreground">
                Nenhum marcado: envia em todos. Marque só os números que têm
                horário de atendimento; os outros não mandam a mensagem de
                ausência.
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {numbers.data!.numbers.map((n) => (
                  <label key={n.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={picked.includes(n.id)}
                      onCheckedChange={(c) => toggleNumber(n.id, c === true)}
                      disabled={!editable}
                    />
                    {n.name}
                    {n.phone ? (
                      <span className="text-xs text-muted-foreground">
                        {n.phone}
                      </span>
                    ) : null}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Finalizar atendimento: mensagem de encerramento que vai para o cliente (quem finaliza pode não enviar na hora). */
function CloseMessage({
  form,
  set,
  editable,
}: {
  form: WaRules;
  set: <K extends keyof WaRules>(k: K, v: WaRules[K]) => void;
  editable: boolean;
}) {
  const close = form.close ?? { enabled: true, text: "" };
  return (
    <div className="space-y-2 border-t pt-3">
      <label className="flex items-center justify-between gap-3">
        <span>
          <span className="block text-sm font-medium">
            Mensagem ao finalizar o atendimento
          </span>
          <span className="block text-xs text-muted-foreground">
            Enviada quando o atendente clica em Finalizar no chat (ele pode
            desmarcar na hora). A conversa sai dele e da fila; se o cliente
            chamar de novo, começa outro atendimento.
          </span>
        </span>
        <Switch
          checked={close.enabled}
          onCheckedChange={(v) => set("close", { ...close, enabled: v })}
          disabled={!editable}
          aria-label="Enviar mensagem ao finalizar"
        />
      </label>
      {close.enabled && (
        <Textarea
          rows={3}
          maxLength={1000}
          value={close.text}
          onChange={(e) => set("close", { ...close, text: e.target.value })}
          disabled={!editable}
          aria-label="Texto da mensagem de encerramento"
        />
      )}
    </div>
  );
}

/** O que cada conversa gera, sem o operador precisar fazer nada. */
export function Rules({ editable }: { editable: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["whatsapp-regras"],
    queryFn: () => api.get<WaRules>("/whatsapp/regras"),
  });
  const [form, setForm] = useState<WaRules | null>(null);
  useEffect(() => {
    if (q.data) setForm(q.data);
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put<WaRules>("/whatsapp/regras", { ...form! }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["whatsapp-regras"] });
      toast.success("Regras salvas. Valem para as próximas mensagens.");
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  if (!form)
    return q.error ? (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} />
    ) : null;
  const set = <K extends keyof WaRules>(k: K, v: WaRules[K]) =>
    setForm((f) => (f ? { ...f, [k]: v } : f));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Regras do WhatsApp</CardTitle>
        <CardDescription>
          O CRM decide sozinho o que cada conversa gera; o operador só atende.
          Contatos da empresa (lista abaixo) nunca viram lead nem pré-venda.
          Grupos ficam de fora.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="wr-new">Quando chama um contato novo</Label>
            <Select
              value={form.newContact}
              onValueChange={(v) =>
                set("newContact", v as WaRules["newContact"])
              }
              disabled={!editable}
            >
              <SelectTrigger id="wr-new" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(NEW_CONTACT) as WaRules["newContact"][]).map(
                  (k) => (
                    <SelectItem key={k} value={k}>
                      {NEW_CONTACT[k]}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wr-known">Quando chama quem já é lead</Label>
            <Select
              value={form.knownLead}
              onValueChange={(v) => set("knownLead", v as WaRules["knownLead"])}
              disabled={!editable}
            >
              <SelectTrigger id="wr-known" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(KNOWN_LEAD) as WaRules["knownLead"][]).map(
                  (k) => (
                    <SelectItem key={k} value={k}>
                      {KNOWN_LEAD[k]}
                    </SelectItem>
                  ),
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wr-days">
              Dias sem conversa para abrir um novo atendimento
            </Label>
            <Input
              id="wr-days"
              type="number"
              min={1}
              max={90}
              className="w-28"
              value={form.reopenDays}
              onChange={(e) => set("reopenDays", Number(e.target.value))}
              disabled={!editable}
            />
          </div>
        </div>
        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">
            Cores do tempo sem resposta no chat
          </p>
          <p className="text-xs text-muted-foreground">
            Contadas desde a última mensagem do cliente sem resposta (tempo
            corrido).
          </p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[#16a34a]" /> verde até
            </span>
            <Input
              aria-label="Minutos até ficar amarelo"
              type="number"
              min={1}
              max={1440}
              className="h-8 w-20"
              value={form.yellowMinutes ?? 15}
              onChange={(e) => set("yellowMinutes", Number(e.target.value))}
              disabled={!editable}
            />
            <span className="inline-flex items-center gap-1.5">
              min · <span className="size-2.5 rounded-full bg-[#eab308]" />{" "}
              amarelo até
            </span>
            <Input
              aria-label="Minutos até ficar vermelho"
              type="number"
              min={2}
              max={2880}
              className="h-8 w-20"
              value={form.redMinutes ?? 60}
              onChange={(e) => set("redMinutes", Number(e.target.value))}
              disabled={!editable}
            />
            <span className="inline-flex items-center gap-1.5">
              min · <span className="size-2.5 rounded-full bg-[#dc2626]" />{" "}
              vermelho depois
            </span>
          </div>
        </div>
        <HoursAndAway form={form} set={set} editable={editable} />
        <CloseMessage form={form} set={set} editable={editable} />
        <RetentionSettings form={form} set={set} editable={editable} />
        <p className="text-xs text-muted-foreground">
          A pré-venda só abre em números marcados com “Este número abre
          pré-venda” e quando é o cliente que chama (não quando a empresa inicia
          a conversa).
        </p>
        {editable && (
          <Button
            size="sm"
            onClick={() => save.mutate()}
            disabled={save.isPending}
          >
            Salvar regras
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/** Colegas, fornecedores e outros contatos: ficam na Agenda de contatos (Atendimento e Vendas). */
function AgendaLink() {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle className="text-base">Contatos da empresa</CardTitle>
          <CardDescription>
            Colegas, fornecedores e outros que não são de venda (sem lead e sem
            pré-venda), e clientes marcados à mão. Ficam na Agenda de contatos,
            com importação do celular e do WhatsApp conectado.
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" asChild>
          <Link to="/agenda">Abrir a agenda</Link>
        </Button>
      </CardHeader>
    </Card>
  );
}

/** Transcrição automática dos áudios recebidos (Gemini, plano gratuito do Google). */
function TranscricaoCard({ editable }: { editable: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["chat-transcricao"],
    queryFn: () =>
      api.get<{ enabled: boolean; hasKey: boolean }>("/chat/transcricao"),
  });
  const save = useMutation({
    mutationFn: (ativa: boolean) => api.put("/chat/transcricao", { ativa }),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: ["chat-transcricao"] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle className="text-base">
            Transcrever os áudios sozinho
          </CardTitle>
          <CardDescription>
            Os áudios que os clientes mandam viram texto embaixo do áudio, sem
            precisar clicar em Transcrever (que continua valendo para qualquer
            áudio). Usa o Gemini do Google, com a chave já cadastrada. No plano
            gratuito, o Google pode usar o conteúdo enviado para melhorar os
            produtos dele: ligue se a empresa concorda.
          </CardDescription>
          {q.data && !q.data.hasKey && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
              Falta a chave do Gemini (Marketplaces › Assistente ML ›
              Configurações ou e-mail marketing).
            </p>
          )}
        </div>
        <Switch
          checked={!!q.data?.enabled}
          disabled={!editable || !q.data || save.isPending}
          onCheckedChange={(v) => save.mutate(v)}
          aria-label="Transcrever os áudios sozinho"
        />
      </CardHeader>
    </Card>
  );
}

const COLOR_LABEL: Record<string, string> = {
  azul: "Azul",
  verde: "Verde",
  laranja: "Laranja",
  roxo: "Roxo",
  rosa: "Rosa",
  ciano: "Ciano",
};

/** Filial sugerida pelo DDD: o chat mostra um selo colorido ao lado do número do contato (só sinaliza, não transfere). */
function FiliaisCard({ editable }: { editable: boolean }) {
  const qc = useQueryClient();
  const q = useFiliais();
  const [rows, setRows] = useState<
    { name: string; ddds: string; color: string }[] | null
  >(null);
  const list =
    rows ??
    (q.data?.rules ?? []).map((r) => ({
      name: r.name,
      ddds: r.ddds.join(", "),
      color: r.color,
    }));
  const colors = q.data?.colors ?? Object.keys(COLOR_LABEL);
  const save = useMutation({
    mutationFn: () =>
      api.put<{ rules: FilialRule[] }>("/chat/filiais", {
        regras: list.map((r) => ({
          name: r.name,
          ddds: r.ddds,
          color: r.color,
        })),
      }),
    onSuccess: (data) => {
      qc.setQueryData(["chat-filiais"], data);
      setRows(null);
      toast.success("Filiais salvas.");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const edit = (
    i: number,
    patch: Partial<{ name: string; ddds: string; color: string }>,
  ) => setRows(list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Filial sugerida pelo DDD</CardTitle>
        <CardDescription>
          No chat, ao lado do número do contato, aparece um selo colorido com a
          filial que atende aquela região (ex.: DDD 41 a 46, Filial Cascavel).
          Só sinaliza: a conversa continua com quem está atendendo. DDD sem
          filial não mostra nada.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {list.map((r, i) => (
          <div
            key={i}
            className="grid gap-2 sm:grid-cols-[1fr_1.4fr_9rem_auto] sm:items-end"
          >
            <div className="space-y-1">
              <Label htmlFor={`fil-nome-${i}`} className="text-xs">
                Filial
              </Label>
              <Input
                id={`fil-nome-${i}`}
                value={r.name}
                disabled={!editable}
                maxLength={60}
                onChange={(e) => edit(i, { name: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`fil-ddd-${i}`} className="text-xs">
                DDDs (separados por vírgula)
              </Label>
              <Input
                id={`fil-ddd-${i}`}
                value={r.ddds}
                disabled={!editable}
                inputMode="numeric"
                onChange={(e) => edit(i, { ddds: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Cor</Label>
              <Select
                value={r.color}
                disabled={!editable}
                onValueChange={(v) => edit(i, { color: v })}
              >
                <SelectTrigger aria-label="Cor do selo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {colors.map((c) => (
                    <SelectItem key={c} value={c}>
                      <span
                        className={cn(
                          "rounded-full border px-2 text-xs",
                          FILIAL_COLOR_CLASS[c],
                        )}
                      >
                        {COLOR_LABEL[c] ?? c}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {editable && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remover ${r.name || "filial"}`}
                onClick={() => setRows(list.filter((_, j) => j !== i))}
              >
                <Trash2Icon />
              </Button>
            )}
          </div>
        ))}
        {!list.length && (
          <p className="text-sm text-muted-foreground">
            Nenhuma filial: o chat não mostra o selo.
          </p>
        )}
        {editable && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={list.length >= 20}
              onClick={() =>
                setRows([
                  ...list,
                  {
                    name: "",
                    ddds: "",
                    color: colors[list.length % colors.length] ?? "azul",
                  },
                ])
              }
            >
              <PlusIcon /> Adicionar filial
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!rows || save.isPending}
              onClick={() => save.mutate()}
            >
              {save.isPending && <Loader2Icon className="animate-spin" />}{" "}
              Salvar
            </Button>
            {rows && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRows(null)}
              >
                Desfazer
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
