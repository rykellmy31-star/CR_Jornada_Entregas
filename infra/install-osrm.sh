#!/usr/bin/env bash
# CR Jornada: OSRM dedicado, sem alterar containers ou túnel existentes.
set -Eeuo pipefail
umask 077
export LC_ALL=C
ROOT=/opt/crj-osrm
HOST=rotas.crjornada.com
PORT=15001
NET=crj-osrm-net
OSRM=crj-osrm-router
PROXY=crj-osrm-proxy
IMAGE=ghcr.io/project-osrm/osrm-backend:latest
NGINX=nginx:stable-alpine
BBOX=-40.85,-17.80,-39.55,-16.55
PBF_URL=https://download.geofabrik.de/south-america/brazil/nordeste-latest.osm.pbf
ROUTE='/route/v1/driving/-40.3306,-17.1653;-40.3272,-17.1612?overview=false&radiuses=100;100'
die(){ echo "ERRO: $*" >&2; exit 1; }
[[ $EUID == 0 ]] || die "Execute com sudo."
command -v docker >/dev/null || die "Docker não encontrado; não alterei os serviços."
docker info >/dev/null 2>&1 || die "Docker indisponível."
command -v systemctl >/dev/null || die "Ubuntu com systemd necessário."
mkdir -p "$ROOT/data" "$ROOT/tunnel"
chmod 700 "$ROOT" "$ROOT/tunnel"
cd "$ROOT"
exec 9>"$ROOT/install.lock"
flock -n 9 || die "Outra instalação está em execução."
trap 'echo "Instalação interrompida na linha $LINENO. Os serviços existentes não foram modificados. Corrija o erro e execute novamente." >&2' ERR
for c in curl python3 openssl osmconvert; do
 if ! command -v "$c" >/dev/null; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends curl python3 openssl osmctools ca-certificates
  break
 fi
done
if [[ ! -f "$ROOT/data/prepared" ]]; then
 AVAIL=$(awk '/MemAvailable:/{print int($2/1024)}' /proc/meminfo)
 FREE=$(df -Pm "$ROOT" | awk 'NR==2{print $4}')
 [[ $AVAIL -ge 1700 ]] || die "RAM disponível: $AVAIL MiB; necessário pelo menos 1700 MiB para preparar com segurança. Não encerrarei outros serviços."
 [[ $FREE -ge 6000 ]] || die "Espaço livre insuficiente (mínimo 6 GB)."
 echo "Baixando dados reais do OpenStreetMap (Geofabrik Nordeste)..."
 curl --fail --location --retry 3 --connect-timeout 20 --output "$ROOT/data/nordeste.pbf.part" "$PBF_URL"
 mv "$ROOT/data/nordeste.pbf.part" "$ROOT/data/nordeste.pbf"
 echo "Recortando Itanhém e região..."
 systemd-run --wait --pipe --collect -p MemoryMax=1100M -p CPUQuota=100% -p Nice=15 \
  osmconvert "$ROOT/data/nordeste.pbf" -b="$BBOX" --complete-ways --hash-memory=320 -o="$ROOT/data/regiao.osm.pbf"
 test -s "$ROOT/data/regiao.osm.pbf"
 rm -f "$ROOT/data/nordeste.pbf"
 docker pull "$IMAGE"
 # Grava o ID exato para que todas as fases usem a mesma versão.
 docker image inspect --format '{{.Id}}' "$IMAGE" > "$ROOT/image-id"
 PIN=$(cat "$ROOT/image-id")
 for phase in extract partition customize; do
  echo "OSRM: $phase"
  args=()
  if [[ "$phase" == extract ]]; then args=(-p /opt/car.lua /data/regiao.osm.pbf); else args=(/data/regiao.osrm); fi
  docker run --rm --memory=1200m --memory-swap=1200m --cpus=1 --network=none \
   -v "$ROOT/data:/data" "$PIN" "osrm-$phase" --threads 1 "${args[@]}"
 done
 touch "$ROOT/data/prepared"
fi
PIN=$(cat "$ROOT/image-id")
docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
if ! docker container inspect "$OSRM" >/dev/null 2>&1; then
 docker run -d --name "$OSRM" --restart unless-stopped --network "$NET" \
  --memory=512m --memory-swap=512m --cpus=1 --log-opt max-size=5m --log-opt max-file=2 \
  -v "$ROOT/data:/data:ro" "$PIN" osrm-routed --algorithm mld --threads 1 /data/regiao.osrm >/dev/null
else docker start "$OSRM" >/dev/null; fi
[[ -s "$ROOT/api.key" ]] || openssl rand -hex 32 > "$ROOT/api.key"
KEY=$(cat "$ROOT/api.key")
[[ "$KEY" =~ ^[0-9a-f]{64}$ ]] || die "Chave local inválida."
# Nginx permite apenas GET de roteamento, sem logar coordenadas nem credenciais.
cat > "$ROOT/nginx.conf" <<EOF
worker_processes 1;
events { worker_connections 128; }
http {
 access_log off;
 error_log /dev/stderr warn;
 server_tokens off;
 map \$http_authorization \$authorized {
  default 0;
  "Bearer $KEY" 1;
 }
 limit_req_zone \$server_name zone=route_rate:1m rate=10r/s;
 server {
  listen 8080;
  location /route/v1/driving/ {
   if (\$authorized = 0) { return 401; }
   if (\$request_method != GET) { return 405; }
   limit_req zone=route_rate burst=30 nodelay;
   limit_req_status 429;
   proxy_connect_timeout 3s;
   proxy_read_timeout 10s;
   proxy_pass http://$OSRM:5000;
  }
  location / { return 404; }
 }
}
EOF
if ! docker container inspect "$PROXY" >/dev/null 2>&1; then
 if ss -H -ltn "sport = :$PORT" | grep -q .; then die "Porta $PORT ocupada; não alterei o serviço existente."; fi
 docker pull "$NGINX"
 docker run -d --name "$PROXY" --restart unless-stopped --network "$NET" \
  --memory=96m --memory-swap=96m --cpus=.5 --log-opt max-size=5m --log-opt max-file=2 \
  -p "127.0.0.1:$PORT:8080" -v "$ROOT/nginx.conf:/etc/nginx/nginx.conf:ro" "$NGINX" >/dev/null
else docker start "$PROXY" >/dev/null; docker exec "$PROXY" nginx -s reload; fi
verify(){
 local url="$1" result
 result=$(curl -fsS --max-time 15 -H "Authorization: Bearer $KEY" "$url$ROUTE") || return 1
 printf '%s' "$result" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["code"]=="Ok"; r=d["routes"][0]; assert r["distance"]>0 and r["duration"]>0; print("Rota real: %.0f metros, %.0f segundos"%(r["distance"],r["duration"]))'
}
ok=0
for i in $(seq 1 15); do if verify "http://127.0.0.1:$PORT"; then ok=1; break; fi; sleep 2; done
[[ $ok == 1 ]] || die "Falha no teste local. Consulte docker logs $OSRM e docker logs $PROXY."
[[ $(curl -s --max-time 10 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT$ROUTE") == 401 ]] || die "Proteção da API falhou."
echo "OSRM local e autenticação validados."
# Não edita o túnel existente. Se houver certificado de conta, cria um túnel próprio.
CF=$(command -v cloudflared || true)
CERT=""
for path in /root/.cloudflared/cert.pem /etc/cloudflared/cert.pem "/home/${SUDO_USER:-root}/.cloudflared/cert.pem"; do
 if [[ -s "$path" ]]; then CERT="$path"; break; fi
done
auto_tunnel(){
 [[ -n "$CF" && -n "$CERT" ]] || return 1
 local uuid cred
 uuid=$("$CF" tunnel --origincert "$CERT" list --output json | python3 -c 'import sys,json; print(next((x["id"] for x in json.load(sys.stdin) if x.get("name")=="crj-osrm-rotas"),""))') || return 1
 if [[ -z "$uuid" ]]; then
  "$CF" tunnel --origincert "$CERT" create crj-osrm-rotas || return 1
  uuid=$("$CF" tunnel --origincert "$CERT" list --output json | python3 -c 'import sys,json; print(next(x["id"] for x in json.load(sys.stdin) if x.get("name")=="crj-osrm-rotas"))') || return 1
 fi
 [[ "$uuid" =~ ^[0-9a-f-]{36}$ ]] || return 1
 if [[ ! -s "$ROOT/tunnel/$uuid.json" ]]; then
  for cred in "$(dirname "$CERT")/$uuid.json" "/root/.cloudflared/$uuid.json" "/etc/cloudflared/$uuid.json"; do
   if [[ -s "$cred" ]]; then install -m 600 "$cred" "$ROOT/tunnel/$uuid.json"; break; fi
  done
 fi
 [[ -s "$ROOT/tunnel/$uuid.json" ]] || return 1
 "$CF" tunnel --origincert "$CERT" route dns "$uuid" "$HOST" || return 1
 cat > "$ROOT/tunnel/config.yml" <<EOF
tunnel: $uuid
credentials-file: $ROOT/tunnel/$uuid.json
ingress:
  - hostname: $HOST
    service: http://127.0.0.1:$PORT
  - service: http_status:404
EOF
 cat > /etc/systemd/system/crj-osrm-tunnel.service <<EOF
[Unit]
Description=CR Jornada OSRM Cloudflare Tunnel
After=network-online.target docker.service
Wants=network-online.target
[Service]
ExecStart=$CF tunnel --config $ROOT/tunnel/config.yml run
Restart=on-failure
RestartSec=5
[Install]
WantedBy=multi-user.target
EOF
 systemctl daemon-reload && systemctl enable --now crj-osrm-tunnel.service
}
if ! verify "https://$HOST" 2>/dev/null; then
 if auto_tunnel; then echo "Túnel dedicado iniciado."; else
  echo "Não foi possível autorizar automaticamente o novo domínio."
  echo "No Cloudflare Zero Trust crie um túnel dedicado, com rota pública:"
  echo "Hostname: $HOST | Serviço HTTP: 127.0.0.1:$PORT"
  echo "Copie somente o token do novo túnel (não envie para o chat)."
  if [[ -t 0 && ! -s "$ROOT/tunnel/token.env" ]]; then
   read -rsp "Cole o token do túnel aqui ou Enter para deixar apenas local: " TOKEN; echo
   if [[ -n "$TOKEN" ]]; then
    [[ "$TOKEN" =~ ^[A-Za-z0-9_+/=-]+$ ]] || die "Token inválido."
    printf 'TUNNEL_TOKEN=%s\n' "$TOKEN" > "$ROOT/tunnel/token.env"; unset TOKEN
   fi
  fi
  if [[ -s "$ROOT/tunnel/token.env" ]]; then
   if ! docker container inspect crj-osrm-tunnel >/dev/null 2>&1; then
    docker run -d --name crj-osrm-tunnel --restart unless-stopped --network host \
     --memory=128m --memory-swap=128m --log-opt max-size=5m --log-opt max-file=2 \
     --env-file "$ROOT/tunnel/token.env" cloudflare/cloudflared:latest tunnel --no-autoupdate run >/dev/null
   else docker start crj-osrm-tunnel >/dev/null; fi
  fi
 fi
fi
echo
echo "Provedor no painel: OSRM"
echo "URL: https://$HOST"
echo "Chave da API: $KEY"
echo "Chave armazenada em $ROOT/api.key (permissão 600). Não compartilhe."
if verify "https://$HOST" 2>/dev/null && [[ $(curl -s --max-time 10 -o /dev/null -w '%{http_code}' "https://$HOST$ROUTE") == 401 ]]; then
 echo "INSTALAÇÃO EXTERNA VALIDADA: configure o painel e teste a integração."
else
 echo "OSRM LOCAL VALIDADO, acesso externo ainda não validado. Revise o túnel/DNS e execute novamente."
 exit 2
fi
