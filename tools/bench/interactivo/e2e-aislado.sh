#!/usr/bin/env bash
# Cada pasada con su sesion, su llavero y sus datos: nada del usuario.
P=${ROWLY_PERF:-$HOME/.cache/rowly-perf}; unset WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
export E2E_MYSQL_PORT=43306 E2E_PG_PORT=45432 E2E_MYSQL_CLI=$P/bin/mysql E2E_SCENARIOS=${ESC:-consoles} GDK_BACKEND=x11
for x in ${CUALES:-punta punta2 punta3 develop}; do
  b=rowly-punta; [ $x = develop ] && b=rowly-develop
  h=$(mktemp -d ${TMPDIR:-/tmp}/rp-$x-XXXX); mkdir -p $h/run $h/data/keyrings $h/config $h/cache; chmod 700 $h/run
  (HOME=$h XDG_RUNTIME_DIR=$h/run XDG_DATA_HOME=$h/data XDG_CONFIG_HOME=$h/config XDG_CACHE_HOME=$h/cache timeout ${TOPE:-1500} xvfb-run -a -s "-screen 0 1400x900x24" dbus-run-session -- bash -c "printf rowly | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1; exec node $P/e2e/$x/resources.mjs --app $P/bin/$b" > $P/logs/e2e-$x.log 2>&1
   for p in $(pgrep gnome-keyring); do tr '\0' '\n' < /proc/$p/environ 2>/dev/null | grep -qx "HOME=$h" && kill $p; done) &
  sleep 3
done; wait
grep -E 'heap vivo|CRECIO|FALLO|^ok|crecio|no se cumplio' $P/logs/e2e-*.log | cut -c40-330
