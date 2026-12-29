#!/usr/bin/env bash
# variant.sh <etiqueta> <escenarios> [args]: sirve dist/<etiqueta> en el puerto de desarrollo y mide.
P=${ROWLY_PERF:-$HOME/.cache/rowly-perf}; l=$1; o=$2; shift 2
node $(dirname "$0")/serve.mjs $P/dist/$l ${DEVPORT:-1420} & s=$!; sleep 0.4
touch $P/logs/.inicio; timeout ${LIMITE:-55} node $(dirname "$0")/perf.mjs --app $P/bin/${BIN:-rowly-dev} --label $l --only $o "$@" > $P/logs/v-$l.txt 2>&1; kill $s
grep -m1 FALLO -A6 $P/logs/v-$l.txt | cut -c1-400; [ -n "$(find $P/out -name "$l-$o-*" -newer $P/logs/.inicio)" ] && python3 $(dirname "$0")/show.py $o $l || echo "$l SIN MEDIDA NUEVA"
