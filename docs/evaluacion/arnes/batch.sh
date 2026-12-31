#!/usr/bin/env bash
# batch.sh "carril:etiqueta:prompt" ...  -> cada una parte del perfil plantilla
H=$(cd "$(dirname "$0")" && pwd); export E=${ROWLY_EVAL:-$HOME/rowly-eval}; cd $H
for j in "$@"; do IFS=: read -r l label p <<<"$j"
  ( ./app.sh stop $l; rm -rf $E/lanes/$l; mkdir -p $E/lanes; cp -a $E/template $E/lanes/$l; rm -f $E/lanes/$l/*.pid; ./app.sh start $l; ./eval.sh $l $label $p >/dev/null; echo "fin $label" ) &
  sleep 5
done
wait
