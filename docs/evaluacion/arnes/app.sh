#!/usr/bin/env bash
# app.sh start|stop|restart CARRIL [clean]  -> Rowly DB en Xvfb :9CARRIL con perfil aislado
H=$(cd "$(dirname "$0")" && pwd); E=${ROWLY_EVAL:-$HOME/rowly-eval}; n=$2; D=:9$n; W=$E/lanes/$n
stop() { for f in $W/app.pid $W/x.pid; do [ -f $f ] && kill -- -"$(cat $f)" 2>/dev/null; rm -f $f; done; sleep 1; }
start() {
  [ "$1" = clean ] && rm -rf $W
  mkdir -p $W/home/consultas $W/config $W/data $W/cache
  setsid Xvfb $D -screen 0 1280x800x24 -nolisten tcp >$W/x.log 2>&1 </dev/null & echo $! > $W/x.pid; sleep 1
  cat > $W/bus.conf <<'X'
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen><policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>
X
  env -i PATH="${APP_PATH:-/usr/bin:/bin}" HOME=$W/home SHELL=/bin/bash TERM=xterm-256color USER=demo LANG=es_EC.UTF-8 \
    DISPLAY=$D GDK_BACKEND=x11 WEBKIT_DISABLE_COMPOSITING_MODE=1 XDG_CONFIG_HOME=$W/config XDG_DATA_HOME=$W/data XDG_CACHE_HOME=$W/cache \
    ${APP_EXTRA_ENV:-} setsid dbus-run-session --config-file=$W/bus.conf -- bash -c "echo -n demo | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1; exec ${ROWLY_BIN:-$H/../../../target/debug/rowly-db}" >$W/app.log 2>&1 </dev/null &
  echo $! > $W/app.pid; sleep 6; DISPLAY=$D python3 $H/xresize.py 1280 800; sleep 1
}
case $1 in start) stop; start $3 ;; stop) stop ;; restart) stop; start ;; esac
