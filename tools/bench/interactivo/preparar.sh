#!/usr/bin/env bash
# Bases desechables con sus datos y dos proxies de 40 ms. Se puede repetir.
set -euo pipefail
P=${ROWLY_PERF:-$HOME/.cache/rowly-perf}; D=$(realpath "$(dirname "$0")")
mkdir -p "$P"/{bin,dist,logs,out,run}; chmod 700 "$P/run"
docker start rowlyperf-mysql 2>/dev/null || docker run -d --name rowlyperf-mysql -e MYSQL_ROOT_PASSWORD=rowly -p 127.0.0.1:43306:3306 public.ecr.aws/docker/library/mysql:8.4.11
docker start rowlyperf-pg 2>/dev/null || docker run -d --name rowlyperf-pg -e POSTGRES_PASSWORD=rowly -p 127.0.0.1:45432:5432 postgres:18.6-alpine
until docker exec rowlyperf-mysql mysql -h127.0.0.1 -uroot -prowly -e 'SELECT 1' >/dev/null 2>&1; do sleep 1; done
zcat "$D/datos.sql.gz" | docker exec -i rowlyperf-mysql mysql -uroot -prowly
nohup node "$D/proxy.mjs" 43406 43306 40 > "$P/logs/proxy-mysql.log" 2>&1 &
nohup node "$D/proxy.mjs" 45532 45432 40 > "$P/logs/proxy-pg.log" 2>&1 &
echo "listo; falta el compositor: $D/sway.sh"
