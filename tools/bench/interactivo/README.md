# Medidor interactivo

Herramienta de trabajo, no forma parte de la CI. Lanza la app real en un compositor sin pantalla, con su propio HOME y llavero, la maneja por el inspector de WebKit y mide cuadros, pausas y esperas. Todo lo que genera va a `ROWLY_PERF` (por defecto `~/.cache/rowly-perf`). Los servidores son contenedores desechables con clave `rowly`, solo en `127.0.0.1`.

Necesita Linux, Docker, Node, Python 3, `sway`, `wtype`, `grim` y `dbus-run-session`.

```sh
D=$PWD/tools/bench/interactivo; P=${ROWLY_PERF:-$HOME/.cache/rowly-perf}
$D/preparar.sh                       # contenedores, datos y proxies de 40 ms (43406 y 45532)
$D/sway.sh > $P/logs/sway.log 2>&1 & # compositor; su socket debe ser wayland-1

# Backend que lee la interfaz de localhost:1420. Repetir solo si cambia Rust.
(cd app/src-tauri && CARGO_TARGET_DIR=$P/target-dev CARGO_PROFILE_RELEASE_LTO=off cargo build --release)
cp $P/target-dev/release/khipu-desktop $P/bin/rowly-punta
# Interfaz. Una carpeta por variante.
(cd app && npx vite build --minify false) && cp -r app/build $P/dist/punta

BIN=rowly-punta LIMITE=80 $D/v2.sh punta grid    # el detalle, en $P/logs/v-punta.txt
```

Escenarios (el segundo argumento de `v2.sh`): cada método de `perf.mjs`. Los más usados: `grid`, `type`, `arbol`, `conectar`, `consulta`, `pegar`, `ocultas`, `chorro` (terminal), `resalte`, `foco`, `cinco` (con `--conexiones`), `ddl`, `exportar`, `salto`, `arranque`. `altas.sh <bin> <filas>` mide guardar altas y usa `dist/fin`.

Para comparar con `develop`: un `git worktree` con su propio `CARGO_TARGET_DIR` (`build.sh <worktree> <nombre>` compila la app entera). Una medida a la vez, sin nada más compilando, y varias pasadas. Pinta por software: los cuadros no son los de una GPU.

`e2e-aislado.sh` y `roundtrips.rs` son de apoyo: el primero espera copias de las pruebas e2e en `$P/e2e/<variante>`; el segundo cuenta los viajes de cada driver.
