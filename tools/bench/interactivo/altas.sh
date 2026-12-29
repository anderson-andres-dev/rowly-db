#!/usr/bin/env bash
# altas.sh <bin> <n>
P=${ROWLY_PERF:-$HOME/.cache/rowly-perf}; T="DROP TABLE IF EXISTS altas_perf; CREATE TABLE altas_perf (id INT PRIMARY KEY, n VARCHAR(40))"
docker exec rowlyperf-mysql mysql -uroot -prowly perf -e "$T" 2>/dev/null; docker exec rowlyperf-pg psql -qU postgres -c "DROP TABLE IF EXISTS altas_perf" -c "CREATE TABLE altas_perf (id INT PRIMARY KEY, n VARCHAR(40))" 2>/dev/null
BIN=$1 LIMITE=100 $(dirname "$0")/v2.sh fin altas --n $2 --solo "$3" >/dev/null; grep -E 'ALTAS|FALLO' $P/logs/v-fin.txt | cut -c1-200
