#!/usr/bin/env bash
# Cadastra a TodoBrasil nos Fretes (transportadora de redespacho + tabela "saída Guarulhos/SP", proposta 0001/2026),
# para conferir e publicar depois em Logística e Fretes › Tabelas. Só Usaparts. Ver docs/TODOBRASIL.md.
#   sudo bash deploy/todobrasil.sh --simular                -> só mostra o que faria (não grava nada)
#   sudo bash deploy/todobrasil.sh --cnpj 00000000000000    -> grava (o CNPJ só é exigido se a TodoBrasil ainda não existe)
#   opções: --razao-social "TODOBRASIL ... LTDA"   --empresa <id> (só se o CRM tiver mais de uma empresa)
#
# Pode rodar de novo: não duplica (troca as regras do rascunho pelas do CSV). A tabela fica em RASCUNHO e não entra nas
# cotações até alguém publicar a versão.

set -euo pipefail
source "$(dirname "$0")/lib.sh"
exigir_root
cd "$RAIZ"

CSV="$RAIZ/apps/api/scripts/dados/todobrasil-guarulhos-0001-2026.csv"
SCRIPT=dist/fretes/cadastrar-todobrasil.js
SIMULAR=0
for a in "$@"; do [ "$a" = "--simular" ] && SIMULAR=1; done

[ -f .env ] || fatal "Rode no CRM instalado (não encontrei o .env em $RAIZ)."
[ -f "$CSV" ] || fatal "Não encontrei a tabela da TodoBrasil ($CSV). Atualize o CRM para a versão que traz o cadastro (deploy/deploy.sh)."
dc ps --status running --services 2>/dev/null | grep -qx db || fatal "O banco do CRM não está rodando. Nada foi alterado."
dc run --rm -T --no-deps --entrypoint test api -f "$SCRIPT" || fatal "A versão instalada do CRM ainda não tem o cadastro da TodoBrasil. Atualize com deploy/deploy.sh e rode de novo."

if [ "$SIMULAR" = "0" ]; then
  info "1/2 Backup do CRM antes de mexer"
  dc run --rm --no-deps -e BACKUP_SO_BANCO=1 backup /usr/local/bin/backup.sh || fatal "O backup do CRM falhou. Nada foi alterado."
  info "2/2 Cadastro da TodoBrasil"
else
  info "Simulação do cadastro da TodoBrasil (nada é gravado)"
fi
dc run --rm -T --no-deps api node "$SCRIPT" "$@" < "$CSV"
if [ "$SIMULAR" = "0" ]; then
  ok "Pronto. Confira em Logística e Fretes › Tabelas › \"TodoBrasil — saída Guarulhos/SP (proposta 0001/2026)\" e publique a versão quando estiver certa."
fi
