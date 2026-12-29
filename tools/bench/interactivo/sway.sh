#!/usr/bin/env bash
# Compositor propio, sin pantalla, con la GPU y su propia sesion.
P=${ROWLY_PERF:-$HOME/.cache/rowly-perf}
mkdir -p $P/run $P/hl/home; chmod 700 $P/run
exec env -i HOME=$P/hl/home USER=$USER PATH=$PATH LANG=es_EC.UTF-8 XDG_RUNTIME_DIR=$P/run \
  WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDER_DRM_DEVICE=/dev/dri/renderD128 WLR_RENDERER=gles2 \
  dbus-run-session -- sway -c "$(realpath "$(dirname "$0")")/sway.conf" -d
