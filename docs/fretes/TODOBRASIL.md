# TodoBrasil nos Fretes (proposta 0001/2026)

Só da Usaparts: **não levar ao SaaS** (dados, script e comando são da Usaparts).

A TodoBrasil faz o **2º trecho do redespacho**: a Usaparts entrega a carga no terminal dela em Guarulhos/SP, a partir
do Centro Logístico SP, e ela leva até o destino. O cadastro é feito por um script que roda uma vez na VPS e deixa
tudo pronto para conferir. **Nada muda nas cotações até alguém publicar a versão da tabela.**

## Comando na VPS

Depois de instalar a versão que traz o cadastro (`sudo bash deploy/deploy.sh`):

```bash
cd /opt/usaparts-crm
sudo bash deploy/todobrasil.sh --simular
sudo bash deploy/todobrasil.sh --cnpj <CNPJ da TodoBrasil, 14 dígitos> --razao-social "<razão social da proposta>"
```

- `--simular` só mostra o que seria feito (linhas lidas, regras, linhas rejeitadas, transportadora, tabela), sem gravar.
- O CNPJ só é exigido quando a TodoBrasil ainda não está cadastrada. Se já existir uma transportadora com o nome
  TodoBrasil (ou o CNPJ informado), ela é reaproveitada: só ganha "Faz redespacho" (e volta a ficar ativa).
- Antes de gravar, faz o backup do banco (o mesmo do deploy).
- Pode rodar de novo: não duplica. Troca as regras do rascunho pelas do CSV. Se a versão já foi publicada, cria um
  rascunho novo (a publicada segue valendo até publicar o novo).
- Mais de uma empresa no CRM: `--empresa <id>`.

## O que o script cria

| O quê | Como fica |
| --- | --- |
| Transportadora **TodoBrasil** | Guarulhos/SP, rodoviário. Faz redespacho (saindo do Centro Logístico SP); fora da cotação saindo das filiais; sem coleta na empresa (a Usaparts entrega no terminal); concilia os CT-es. |
| Tabela **TodoBrasil — saída Guarulhos/SP (proposta 0001/2026)** | Tabela de redespacho, em **RASCUNHO** (não entra nas cotações). Vigência: do dia do cadastro até 31/12/2027 (a confirmar). Observação com os pontos a confirmar. |
| Versão 1 (rascunho) | 3.754 regras, uma por cidade (CEP inicial e final, cidade, UF e prazo), lidas pela mesma leitura da importação de planilhas. |
| Centro Logístico SP | É a origem da tabela (Logística e Fretes › Redespacho). Se o endereço de SP tiver lista própria de tabelas, a da TodoBrasil entra nela. Sem endereço em SP, o script avisa. |

Cálculo (componentes da versão):

- **Frete peso** = o maior entre o frete mínimo e o peso taxado × frete por kg. Peso taxado = o maior entre o real e o
  cubado (300 kg/m³).
- **Ad valorem** = % da nota, mínimo R$ 5,66. **GRIS** = 0,18% da nota, mínimo R$ 2,50.
- **Pedágio** = R$ 6,50 por fração de 100 kg. **Despacho** = R$ 15,00 por envio.
- **ICMS** conforme a legislação (interestadual pela Resolução do Senado 22/1989, somado por dentro), como nas outras
  tabelas. A partir de 01/01/2027 a CBS e o IBS entram por fora, como nas outras tabelas.
- **Prazo** de cada cidade.
- Taxas eventuais (TAS, T-CPF, TDA, TRT, TDE) ficam desligadas: não entram na cotação automática.

Exemplo: Belo Horizonte (CEP 30130-000), 10 kg, nota de R$ 1.000: frete peso 127,05 + ad valorem 7,60 + GRIS 2,50 +
pedágio 6,50 + despacho 15,00 = 158,65; ICMS 12% = 21,63; total **R$ 180,28**, prazo 6 dias úteis.

## Para validar

1. Logística e Fretes › Tabelas › a tabela da TodoBrasil › versão 1: confira as regras e use **Simular**.
2. Confirme com a TodoBrasil os pontos da observação da tabela:
   - "Preço excedente TON" da proposta lido como **R$ por kg**;
   - prazo = o maior número da faixa da proposta (a relação de municípios é para origem Sete Lagoas/MG);
   - SP e o Sul (PR, SC, RS) ficaram de fora;
   - vigência.
3. Publique a versão: a tabela passa a ATIVA e entra nas cotações com redespacho.

Fora do cálculo automático: as taxas eventuais (TDA, TDE, TCE, TRT, TAG, reentrega, devolução, armazenagem) e o
acréscimo de 25% no frete peso para produtos químicos.

26 cidades entram só pelo nome e a UF, sem a faixa de CEP, porque a faixa da planilha estava repetida em outra cidade,
invertida ou englobava outro município (ex.: Jaci Paraná com a faixa de Rondônia inteira). A lista sai no resumo do
script (`cidadesSemFaixaDeCep`).

## Arquivos

- `apps/api/scripts/dados/todobrasil-guarulhos-0001-2026.csv`: a tabela (uma linha por cidade). Fica fora da imagem:
  o `deploy/todobrasil.sh` manda o arquivo pela entrada padrão.
- `apps/api/src/fretes/todobrasil.ts`: regras da proposta e leitura do CSV (testes em `apps/api/test/fretes-todobrasil.spec.ts`).
- `apps/api/src/fretes/cadastrar-todobrasil.ts`: o cadastro no banco (`node dist/fretes/cadastrar-todobrasil.js`).
- `deploy/todobrasil.sh`: o comando da VPS.
