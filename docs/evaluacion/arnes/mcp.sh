#!/usr/bin/env bash
# mcp.sh carril etiqueta prompt  -> perfil plantilla con Codex disponible dentro de la app
H=$(cd "$(dirname "$0")" && pwd); E=${ROWLY_EVAL:-$HOME/rowly-eval}; NODE=$(dirname "$(command -v node)")
mkdir -p $E/codex-inapp; ln -sf $HOME/.codex/auth.json $E/codex-inapp/auth.json
cd $H; ./app.sh stop $1; rm -rf $E/lanes/$1; cp -a $E/template $E/lanes/$1; rm -f $E/lanes/$1/*.pid
printf 'export PATH=%s:/usr/bin:/bin\n' "$NODE" > $E/lanes/$1/home/.profile; cp $E/lanes/$1/home/.profile $E/lanes/$1/home/.bash_profile; cp $E/lanes/$1/home/.profile $E/lanes/$1/home/.bashrc
APP_PATH="$NODE:/usr/bin:/bin" APP_EXTRA_ENV="CODEX_HOME=$E/codex-inapp" ./app.sh start $1
./eval.sh $1 $2 $3 >/dev/null; echo "fin $2"
