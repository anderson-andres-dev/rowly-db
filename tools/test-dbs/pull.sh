#!/usr/bin/env bash
# Descarga una imagen fijada por digest y escribe la referencia que quedo.
#   ./pull.sh public.ecr.aws/docker/library/mysql:8.4.11@sha256:...
# El registro publico limita las descargas anonimas ("toomanyrequests"): si
# falla, el espejo de Google tiene la misma imagen, y el digest la comprueba. Si
# fallan los dos, se reintenta con espera creciente.
set -euo pipefail
image=$1
mirror="mirror.gcr.io/library/${image##*/}"
[[ "$image" == *@sha256:* ]] || { echo "sin digest: $image" >&2; exit 1; }

for candidate in "$image" "$mirror"; do
  docker image inspect "$candidate" >/dev/null 2>&1 && { echo "$candidate"; exit; }
done
for attempt in 1 2 3 4 5 6; do
  for candidate in "$image" "$mirror"; do
    docker pull -q "$candidate" >/dev/null && { echo "$candidate"; exit; }
  done
  [ "$attempt" = 6 ] || sleep $((attempt * 20))
done
echo "no se pudo descargar $image" >&2
exit 1
