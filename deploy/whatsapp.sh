#!/usr/bin/env bash
# WhatsApp do CRM (Evolution API) na VPS.
#   sudo bash deploy/whatsapp.sh status                      -> situação, versão, memória e quedas das últimas 24 h
#   sudo bash deploy/whatsapp.sh reiniciar                   -> reinicia a Evolution: os números voltam sozinhos, sem QR Code
#   sudo bash deploy/whatsapp.sh ativar [--forcar]           -> gera as chaves, cria o banco e sobe a Evolution
#   sudo bash deploy/whatsapp.sh desativar                   -> para a Evolution (as sessões ficam guardadas)
#   sudo bash deploy/whatsapp.sh limite 40                   -> números conectados ao mesmo tempo (até 40; cada um usa ~150 MB)
#   sudo bash deploy/whatsapp.sh atualizar                   -> instala a versão estável mais nova da Evolution (só 2.x), com volta automática
#   sudo bash deploy/whatsapp.sh atualizacao-automatica ligar|desligar  -> confere toda semana (domingo, 4h)
#   sudo bash deploy/whatsapp.sh vigia ligar|desligar        -> a cada 2 min confere se a Evolution responde e reinicia sozinha
#                                                               quando ela não responde 2 vezes seguidas (o deploy.sh liga)
#
# A Evolution não publica porta nenhuma: só a API do CRM fala com ela, pela rede interna do Docker.

set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$RAIZ"
exigir_root
[ -f .env ] || fatal "Arquivo .env não encontrado. Rode primeiro deploy/instalar.sh."

IMAGEM="evoapicloud/evolution-api"
VERSAO_PADRAO="v2.3.7"
# Memória livre mínima para ligar (Evolution + Redis com 3 números conectados usam por volta de 400-600 MB).
MEMORIA_MINIMA_MB=700
CRON="/etc/cron.d/usaparts-crm-whatsapp"
CRON_VIGIA="/etc/cron.d/usaparts-crm-whatsapp-vigia"

memoria_livre_mb() { awk '/MemAvailable/ { printf "%d", $2 / 1024 }' /proc/meminfo; }

versao_rodando() {
  dc exec -T evolution node -e "fetch('http://127.0.0.1:8080/').then(r=>r.json()).then(j=>console.log(j.version||'')).catch(()=>process.exit(1))" 2>/dev/null || true
}

# O que a Evolution responde (ou por que não responde), para o status e para os erros.
diagnostico() {
  dc exec -T evolution node -e "fetch('http://127.0.0.1:8080/').then(async r=>console.log('HTTP '+r.status+' '+(await r.text()).slice(0,160))).catch(e=>console.log('sem resposta ('+(e.cause&&e.cause.code||e.message)+')'))" 2>/dev/null || echo "contêiner parado"
}

aguardar_evolution() {
  local _
  for _ in $(seq 1 60); do
    if [ -n "$(versao_rodando)" ]; then return 0; fi
    sleep 3
  done
  return 1
}

# A API lê as chaves e os limites do .env ao subir: recria só o contêiner dela.
recarregar_api() {
  info "Recarregando a API do CRM"
  dc up -d --no-deps --wait api
  aguardar_saude "$(env_get CRM_VERSION)"
}

cmd_status() {
  info "WhatsApp (Evolution API)"
  if whatsapp_ativo; then ok "Ligado no .env (COMPOSE_PROFILES=$(env_get COMPOSE_PROFILES))"; else aviso "Desligado (rode: sudo bash deploy/whatsapp.sh ativar)"; fi
  echo "  Versão configurada: $(env_get EVOLUTION_VERSION || true)"
  local v; v="$(versao_rodando)"
  if [ -n "$v" ]; then ok "Evolution respondendo, versão $v"; else aviso "Evolution não está respondendo: $(diagnostico)"; fi
  echo "  Limites: $(env_get WHATSAPP_MAX_NUMBERS || true) números cadastrados (padrão 40), $(env_get WHATSAPP_MAX_CONNECTED || true) conectados ao mesmo tempo (padrão 3)"
  echo "  Memória livre na VPS: $(memoria_livre_mb) MB"
  dc ps evolution evolution-redis 2>/dev/null || true
  diagnostico_quedas
  if [ -f "$CRON" ]; then ok "Atualização automática ligada (domingo, 4h)"; else echo "  Atualização automática: desligada"; fi
  if [ -f "$CRON_VIGIA" ]; then ok "Vigia ligado (reinicia a Evolution quando ela para de responder)"; else echo "  Vigia: desligado (ligue com: sudo bash deploy/whatsapp.sh vigia ligar)"; fi
  [ -f "$ESTADO/whatsapp-vigia.log" ] && { echo "  Últimos reinícios automáticos:"; grep -a "reiniciou\|não voltou" "$ESTADO/whatsapp-vigia.log" | tail -n 5 | sed 's/^/    /' || true; }
}

# Por que os números caem: reinícios e falta de memória do contêiner e erros de conexão no log.
diagnostico_quedas() {
  local id quedas
  id="$(dc ps -q evolution 2>/dev/null || true)"
  [ -n "$id" ] || return 0
  info "Quedas da conexão"
  if dc exec -T evolution grep -q "crm-patch" node_modules/baileys/lib/Socket/messages-recv.js 2>/dev/null; then
    ok "Correção do recebimento (avisos de Status do WhatsApp) aplicada"
  else
    aviso "Correção do recebimento (avisos de Status) não aplicada: rode o deploy (sudo bash deploy/deploy.sh)"
  fi
  docker inspect -f '  Contêiner no ar desde {{.State.StartedAt}} · reinícios: {{.RestartCount}} · parou por falta de memória: {{.State.OOMKilled}}' "$id" 2>/dev/null || true
  docker stats --no-stream --format '  Memória da Evolution agora: {{.MemUsage}} ({{.MemPerc}})' "$id" 2>/dev/null || true
  quedas="$(dc logs --no-log-prefix --since 24h evolution 2>/dev/null | grep -ciE 'connection closed|stream errored|connection lost|restart required|timed out' || true)"
  echo "  Erros de conexão no log nas últimas 24 h: ${quedas:-0}"
  if [ "${quedas:-0}" -gt 0 ]; then
    echo "  Últimos:"
    dc logs --no-log-prefix --since 24h evolution 2>/dev/null | grep -iE 'connection closed|stream errored|connection lost|restart required|timed out' | tail -8 | cut -c1-220 | sed 's/^/    /' || true
  fi
}

cmd_reiniciar() {
  whatsapp_ativo || fatal "O WhatsApp não está ligado."
  info "Reiniciando a Evolution (as sessões ficam guardadas: os números reconectam sem QR Code)"
  dc restart evolution
  aguardar_evolution || fatal "A Evolution não respondeu: $(diagnostico). Veja: docker compose logs --tail 80 evolution"
  registrar "whatsapp-reiniciado" "$(versao_rodando)"
  ok "Evolution no ar de novo. Em 1 ou 2 minutos os números aparecem conectados no CRM; o que pedir QR Code, conecte em Configurações › Números de WhatsApp."
}

cmd_ativar() {
  local forcar="${1:-}"
  local livre; livre="$(memoria_livre_mb)"
  if [ "$livre" -lt "$MEMORIA_MINIMA_MB" ] && [ "$forcar" != "--forcar" ]; then
    fatal "Só ${livre} MB livres (mínimo ${MEMORIA_MINIMA_MB} MB). Ligar agora pode deixar o CRM e os outros sistemas lentos. Aumente a memória da VPS ou use --forcar por sua conta."
  fi
  info "Preparando as chaves (ficam só no .env do servidor)"
  [ -n "$(env_get EVOLUTION_API_KEY)" ] || env_set EVOLUTION_API_KEY "$(openssl rand -hex 32)"
  [ -n "$(env_get EVOLUTION_WEBHOOK_SECRET)" ] || env_set EVOLUTION_WEBHOOK_SECRET "$(openssl rand -hex 24)"
  [ -n "$(env_get EVOLUTION_VERSION)" ] || env_set EVOLUTION_VERSION "$VERSAO_PADRAO"
  [ -n "$(env_get WHATSAPP_MAX_NUMBERS)" ] || env_set WHATSAPP_MAX_NUMBERS 40
  [ -n "$(env_get WHATSAPP_MAX_CONNECTED)" ] || env_set WHATSAPP_MAX_CONNECTED 3
  chmod 600 .env
  local perfis; perfis="$(env_get COMPOSE_PROFILES)"
  if ! whatsapp_ativo; then env_set COMPOSE_PROFILES "${perfis:+$perfis,}whatsapp"; fi

  dc up -d --wait db
  garantir_banco_evolution
  info "Baixando e subindo a Evolution $(env_get EVOLUTION_VERSION)"
  dc pull --quiet evolution evolution-redis
  dc up -d evolution-redis evolution
  aguardar_evolution || fatal "A Evolution não respondeu: $(diagnostico). Veja também: docker compose logs --tail 80 evolution"
  ok "Evolution respondendo, versão $(versao_rodando)"
  recarregar_api
  registrar "whatsapp-ativado" "$(env_get EVOLUTION_VERSION)"
  ok "WhatsApp ligado. Cadastre e conecte os números no CRM: Atendimento → Números de WhatsApp."
}

cmd_desativar() {
  info "Parando a Evolution (as sessões ficam guardadas para quando ligar de novo)"
  dc stop evolution evolution-redis || true
  env_set COMPOSE_PROFILES "$(env_get COMPOSE_PROFILES | tr ',' '\n' | { grep -vx whatsapp || true; } | paste -sd, -)"
  recarregar_api
  registrar "whatsapp-desativado" "-"
  ok "WhatsApp desligado."
}

cmd_limite() {
  local n="${1:-}"
  [[ "$n" =~ ^[0-9]+$ ]] && [ "$n" -ge 1 ] && [ "$n" -le 40 ] || fatal "Informe de 1 a 40. Ex.: sudo bash deploy/whatsapp.sh limite 40"
  if [ "$n" -gt 3 ]; then
    aviso "Cada número conectado usa memória. Com $n conectados, recomendo a VPS com 4 GB ou mais (livre agora: $(memoria_livre_mb) MB)."
    [ "$n" -le 5 ] || env_set EVOLUTION_MEMORY "$((n * 150 + 200))m"
  fi
  env_set WHATSAPP_MAX_CONNECTED "$n"
  # Cadastrados nunca abaixo dos conectados.
  local cad; cad="$(env_get WHATSAPP_MAX_NUMBERS)"
  [[ "$cad" =~ ^[0-9]+$ ]] && [ "$cad" -ge "$n" ] || env_set WHATSAPP_MAX_NUMBERS "$(( n > 40 ? n : 40 ))"
  [ "$n" -le 5 ] || { info "Reiniciando a Evolution com a memória nova ($(env_get EVOLUTION_MEMORY))"; dc up -d evolution; }
  recarregar_api
  ok "Limite de números conectados ao mesmo tempo: $n."
}

# Versão estável mais nova da série 2.x no Docker Hub (sem "latest", "beta", "rc"...).
versao_mais_nova() {
  curl -fsS --max-time 20 "https://hub.docker.com/v2/namespaces/evoapicloud/repositories/evolution-api/tags?page_size=100&ordering=last_updated" \
    | grep -oE '"name": *"v2\.[0-9]+\.[0-9]+"' | grep -oE 'v2\.[0-9]+\.[0-9]+' | sort -V | tail -1
}

cmd_atualizar() {
  whatsapp_ativo || fatal "O WhatsApp não está ligado."
  local atual nova
  atual="$(env_get EVOLUTION_VERSION)"; atual="${atual:-$VERSAO_PADRAO}"
  nova="$(versao_mais_nova || true)"
  [ -n "$nova" ] || fatal "Não consegui consultar as versões no Docker Hub."
  if [ "$(printf '%s\n%s\n' "$atual" "$nova" | sort -V | tail -1)" = "$atual" ]; then
    ok "Evolution já está na versão estável mais nova ($atual)."
    return 0
  fi
  info "Atualizando a Evolution: $atual -> $nova"
  env_set EVOLUTION_VERSION "$nova"
  if dc pull --quiet evolution && dc up -d evolution && aguardar_evolution; then
    registrar "whatsapp-atualizado" "$nova"
    docker image prune -f --filter "reference=$IMAGEM" >/dev/null 2>&1 || true
    ok "Evolution $nova no ar."
  else
    erro "A versão $nova não respondeu. Voltando para $atual."
    env_set EVOLUTION_VERSION "$atual"
    dc up -d evolution
    aguardar_evolution && ok "Versão $atual restaurada." || erro "A versão $atual também não respondeu. Veja: docker compose logs --tail 80 evolution"
    registrar "whatsapp-atualizacao-falhou" "$nova"
    exit 1
  fi
}

cmd_auto() {
  case "${1:-}" in
    ligar)
      printf '%s\n' "# Atualização semanal da Evolution API (WhatsApp do CRM). Criado por deploy/whatsapp.sh." \
        "0 4 * * 0 root bash $RAIZ/deploy/whatsapp.sh atualizar >> $ESTADO/whatsapp-atualizacao.log 2>&1" > "$CRON"
      chmod 644 "$CRON"
      ok "Atualização automática ligada: domingo às 4h (log em $ESTADO/whatsapp-atualizacao.log)."
      ;;
    desligar)
      rm -f "$CRON"
      ok "Atualização automática desligada."
      ;;
    *) fatal "Use: atualizacao-automatica ligar | desligar" ;;
  esac
}

# Vigia (roda pelo cron a cada 2 min): a Evolution não respondeu 2 vezes seguidas → reinicia, no máximo 1 vez a cada
# 15 minutos (se não voltar, o CRM avisa por e-mail e no celular; aí é olhar o status e o raio-x).
cmd_vigiar() {
  whatsapp_ativo || exit 0
  exec 9>"$ESTADO/whatsapp-vigia.lock"
  flock -n 9 || exit 0
  local falhas_arq="$ESTADO/whatsapp-vigia.falhas" ultimo_arq="$ESTADO/whatsapp-vigia.ultimo" agora falhas ultimo
  agora="$(date +%s)"
  if [ -n "$(versao_rodando)" ]; then rm -f "$falhas_arq"; exit 0; fi
  falhas=$(( $(cat "$falhas_arq" 2>/dev/null || echo 0) + 1 ))
  echo "$falhas" > "$falhas_arq"
  echo "$(date -Iseconds) sem resposta ($falhas): $(diagnostico) · memória livre $(memoria_livre_mb) MB"
  [ "$falhas" -ge 2 ] || exit 0
  ultimo="$(cat "$ultimo_arq" 2>/dev/null || echo 0)"
  if [ $(( agora - ultimo )) -lt 900 ]; then echo "$(date -Iseconds) aguardando: reiniciou há menos de 15 min"; exit 0; fi
  echo "$agora" > "$ultimo_arq"
  dc restart evolution >/dev/null 2>&1 || dc up -d evolution >/dev/null 2>&1 || true
  if aguardar_evolution; then
    rm -f "$falhas_arq"
    registrar "whatsapp-reiniciado-vigia" "$(versao_rodando)"
    echo "$(date -Iseconds) reiniciou: Evolution no ar de novo"
  else
    echo "$(date -Iseconds) não voltou depois de reiniciar: $(diagnostico)"
  fi
}

cmd_vigia() {
  case "${1:-}" in
    ligar)
      printf '%s\n' "# Vigia da Evolution API (WhatsApp do CRM): reinicia quando para de responder. Criado por deploy/whatsapp.sh." \
        "*/2 * * * * root bash $RAIZ/deploy/whatsapp.sh vigiar >> $ESTADO/whatsapp-vigia.log 2>&1" > "$CRON_VIGIA"
      chmod 644 "$CRON_VIGIA"
      rm -f "$ESTADO/whatsapp-vigia.desligado"
      ok "Vigia ligado: confere a cada 2 minutos (log em $ESTADO/whatsapp-vigia.log)."
      ;;
    desligar)
      rm -f "$CRON_VIGIA"
      touch "$ESTADO/whatsapp-vigia.desligado"
      ok "Vigia desligado."
      ;;
    *) fatal "Use: vigia ligar | desligar" ;;
  esac
}

case "${1:-status}" in
  status) cmd_status ;;
  ativar) cmd_ativar "${2:-}" ;;
  desativar) cmd_desativar ;;
  limite) cmd_limite "${2:-}" ;;
  atualizar) cmd_atualizar ;;
  reiniciar) cmd_reiniciar ;;
  atualizacao-automatica) cmd_auto "${2:-}" ;;
  vigia) cmd_vigia "${2:-}" ;;
  vigiar) cmd_vigiar ;;
  *) fatal "Comando desconhecido: $1 (use status, reiniciar, ativar, desativar, limite, atualizar, atualizacao-automatica ou vigia)" ;;
esac
