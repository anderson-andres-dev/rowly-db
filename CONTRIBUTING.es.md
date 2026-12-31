# Contribuir

[English](CONTRIBUTING.md) · **Español**

Gracias por ayudar. El proyecto es joven y muchas decisiones de diseño siguen abiertas, así que si vas a hacer algo grande, abre antes un issue y lo conversamos.

## Nombres

Rowly DB es el producto. Khipu es el nombre interno de su motor, y por eso los crates, identificadores y claves de configuración empiezan con `khipu`. No los cambies. Todo lo que ve el usuario dice Rowly DB.

## El stack

Rowly DB es una app [Tauri 2](https://v2.tauri.app/): un backend en Rust y un frontend en WebView. El frontend es Svelte 5 con SvelteKit y Vite, TypeScript, CodeMirror 6 para el editor y xterm.js para la terminal. Los drivers de MySQL, MariaDB y PostgreSQL usan sqlx. Las versiones exactas y dónde leer su documentación están en [docs/map/STACK.md](docs/map/STACK.md).

El workspace de Rust se divide en tres: `crates/engine` (parser, guarda y dialectos, sin Tauri ni drivers), `crates/drivers/*` (un crate por base de datos, sobre `crates/driver-core`) y `app/src-tauri` (la carcasa de escritorio y los comandos IPC). El código de Svelte está en `app/src/lib`. En [ARCHITECTURE.es.md](docs/ARCHITECTURE.es.md) está cómo encajan las piezas y dónde va cada tipo de cambio.

## Primeros pasos

Instala las herramientas, luego los paquetes del sistema para tu SO y después ejecuta la app.

Necesitas Rust 1.85+ ([rustup](https://rustup.rs/)) y Node.js 20.19+ con npm. `app/package-lock.json` está versionado: usa `npm install`, no otro gestor de paquetes.

### Paquetes del sistema

Tauri dibuja la ventana con el WebView del sistema, así que necesita algunas librerías nativas. La lista oficial para cada SO son los [requisitos de Tauri](https://v2.tauri.app/start/prerequisites/); esta es la versión corta.

**Linux** (WebKitGTK 4.1 y GTK 3):

```bash
# Debian, Ubuntu
sudo apt install build-essential curl wget file libssl-dev libgtk-3-dev \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev patchelf

# Fedora
sudo dnf install @development-tools curl wget file openssl-devel gtk3-devel \
  webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel libxdo-devel patchelf

# Arch
sudo pacman -S --needed base-devel curl wget file openssl gtk3 webkit2gtk-4.1 \
  libappindicator-gtk3 librsvg xdotool patchelf
```

La CI instala `libappindicator3-dev` en lugar del paquete de Ayatana porque su runner de Ubuntu todavía lo trae; en una distribución actual usa las líneas de arriba.

**macOS:** las Xcode Command Line Tools, con `xcode-select --install`. No hace falta nada más.

**Windows:** las [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) con la carga de trabajo "Desarrollo para el escritorio con C++", y Rust con la toolchain MSVC (`rustup default stable-msvc`). El runtime WebView2 viene con Windows 10 (1803 y posteriores) y Windows 11; si el tuyo no lo tiene, instala el [runtime Evergreen](https://developer.microsoft.com/microsoft-edge/webview2/).

### Ejecutarla

```bash
cargo build
cd app
npm install
npm run tauri dev
```

La primera compilación construye todo el workspace y tarda varios minutos.

### Por dónde empezar

Los issues con la etiqueta [`good first issue`](https://github.com/anderson-andres-dev/rowly-db/labels/good%20first%20issue) son pequeños y autocontenidos; los de [`help wanted`](https://github.com/anderson-andres-dev/rowly-db/labels/help%20wanted) están abiertos a cualquiera. Si quieres tomar uno, dilo en el issue. Para algo más grande, abre primero un issue o inicia un hilo en las [discusiones](https://github.com/anderson-andres-dev/rowly-db/discussions), como se dice arriba.

Si tocas un motor, un driver, SQL generado, análisis o ejecución, lee primero [SQL_ENGINE.es.md](SQL_ENGINE.es.md). Es el contrato permanente de calidad: matriz S/A/G/D, versiones, pruebas reales, compuertas y huecos conocidos. Añadir o cambiar un motor de base de datos, una línea de versión o una versión verificada sigue [ENGINE_GUIDE.es.md](ENGINE_GUIDE.es.md). Las notas de diseño son planes de trabajo y no sustituyen a ninguno de los dos.

## Flujo de trabajo

`main` guarda las versiones publicadas y `develop` es donde se integra el trabajo. Ninguna acepta push directo.

1. Crea una rama desde `develop` con el nombre `feature/<nombre>`.
2. Abre un pull request hacia `develop`.
3. Espera a que pase el check `CI gate`. El CI corre lo que toca tu cambio; el plan está en el resumen del job `Plan`.
4. Cuando está revisado y probado en la app, se fusiona.

Antes de abrir el pull request, ejecuta:

```bash
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cd app && npm run check && npm test && npm run build
cd .. && node tools/inventory/tests.mjs --check
node tools/inventory/coverage.mjs           # cada fila de SQL_ENGINE §6 respondida para cada motor
node tools/inventory/dependencies.mjs       # solo versiones publicadas de las dependencias
node tools/inventory/status.mjs             # el estado generado de README y SQL_ENGINE al día
node tools/architecture/graph.mjs --check   # dependencias permitidas y grafo de arquitectura al día
node tools/orient/features.mjs --check      # catálogo, reglas y playbooks válidos; mapa, router, skills y docs/map/* al día
node tools/orient/stack.mjs --check         # docs/map/STACK.md coincide con los lockfiles
node tools/orient/eval.mjs --check          # orient no empeoró respecto a tests/orient/orient.json (la tolerancia está dentro)
```

Los bloques entre marcadores `<!-- generated: … -->` los escriben esas herramientas; nunca los edites a mano. `status.mjs --write` y `graph.mjs --write` los regeneran. `graphify-out/` es el grafo de símbolos opcional para explorar. No se versiona: constrúyelo con `graphify update .` si tienes [graphify](https://github.com/Graphify-Labs/graphify) (`graphifyy` en PyPI) instalado, o baja el artefacto `graphify-out` del workflow `Graph`, que lo reconstruye desde `develop`. Los agentes parten de [AGENTS.md](AGENTS.md); para cambiar lo que se les dice (funcionalidades, reglas, playbooks), edita `tools/architecture/model.json` y corre `node tools/orient/features.mjs --write` ([docs/AI.es.md](docs/AI.es.md#cambiar-el-toolkit)); tras cambiar dependencias, `node tools/orient/stack.mjs --write`.

El CI corre la misma compuerta con Rust 1.90 (`.github/workflows/rust.yml`, en los paquetes que toca un cambio y los que dependen de ellos; ver `tools/ci/README.es.md`); un clippy local más nuevo puede no ver un aviso que la 1.90 sí marca, así que `cargo +1.90 clippy --workspace --all-targets -- -D warnings` lo reproduce tal cual. Cada archivo de test necesita una entrada en `tests/inventory.json` con su dueño, la propiedad que protege, su riesgo, su compuerta y una decisión; el `--check` falla hasta que la tenga.

El workflow **E2E** compila la app y la maneja en Linux/WebKitGTK contra un MySQL y un PostgreSQL desechables. `app/tests/e2e/run.mjs` usa el teclado con `tauri-driver`: conectar, ejecutar con Ctrl+Enter, confirmar y cancelar una sentencia destructiva, la confirmación de producción en la consola y en el grid, contar el total y el texto de la consola tras reiniciar. Necesita `WebKitWebDriver`, así que normalmente solo corre en el CI. `app/tests/e2e/resources.mjs` abre la app con el inspector de WebKit y comprueba que reconectar, abrir y cerrar consolas y el reposo no dejan memoria, editores ni trabajo detrás; corre también en local con `xvfb-run` ([tools/bench/README.es.md](tools/bench/README.es.md#ciclos-de-recursos)). Windows/WebView2 y macOS/WKWebView siguen siendo humo manual antes de una release.

El código nuevo va en la carpeta de su dominio ([docs/ARCHITECTURE.es.md](docs/ARCHITECTURE.es.md#reglas-de-la-app)): `workspace/`, `editor/`, `results/` o `connections/` en el frontend; `commands/` adapta y `services/` hace en el backend. Su test va junto al código. Un comando nuevo del backend se registra en `lib.rs` y entra con su único módulo dueño en `app/src/lib/backend.test.ts`.

## Pruebas contra una base real

`cargo test --workspace` no necesita ninguna base de datos. Las pruebas que sí la necesitan están marcadas con `#[ignore]` y corren contra los servidores de `tools/test-dbs` (MySQL, MariaDB y PostgreSQL con las bases de ejemplo Sakila / Pagila), un contenedor por versión exacta, fijado por digest en `tools/test-dbs/lines.json`:

```bash
tools/test-dbs/up.sh                       # o una versión verificada: tools/test-dbs/up.sh postgres=14.24
cargo test -p rowly-server-tests -- --ignored --test-threads=1
```

`safety` prueba el guard, `analysis` el divisor de sentencias y el analizador, `generated` el SQL que escribe la app; `contract` prueba los drivers por la API que usa la app: resultados, truncado, errores, sesión, introspección y TLS (lo que ofrece cada imagen es el `tls` de su versión en `lines.json`). Antes de ejecutar, el harness comprueba que el servidor es la versión que declara `lines.json`. Lo que una versión no tiene cuenta como N/A solo si el servidor lo rechaza. Ver `tools/test-dbs/README.es.md`.

`tools/test-dbs/lines.sh` comprueba los límites de las líneas de versión. El CI corre todo esto en cada PR de motor, en cada versión exacta verificada de los motores afectados (`.github/workflows/sql-engine.yml`); los comandos y las reglas están en [SQL_ENGINE.es.md, §7](SQL_ENGINE.es.md#7-compuertas). No anuncies una versión como verificada sin su evidencia completa.

Los paquetes de soporte de versión (SQL_ENGINE.es.md, §11) salen de `support/` con `node tools/support/publish.mjs --out <dir> --evidence <artefactos real-* y lines-* de sql-engine.yml, del mismo commit>`, con la clave de firma de las actualizaciones en `TAURI_SIGNING_PRIVATE_KEY`; la herramienta se niega sin evidencia completa. Los fixtures de prueba se regeneran con `node tests/support/fixtures.mjs` y están firmados con `tests/support/test-key`, una clave solo de prueba.

Al preparar una release, comprueba las fechas de soporte en los avisos oficiales de cada fabricante y después ejecuta `python3 tools/support/vendor-support.py` desde la raíz. El script usa `endoflife.date` como listado y aplica excepciones oficiales cuando hay discrepancias. Revisa el diff de `tools/support/vendor-support.json` y corre `node tools/inventory/status.mjs --write`, que regenera SQL_ENGINE §5.3 a partir de él.

La ventana de soporte avanza con el calendario: 90 días antes de que una versión verificada salga de ella, `tools/test-dbs/window.mjs` avisa en el CI (sin fallar), y la release no se publica mientras siga en `verified` pasada la fecha. Entonces pásala de `verified` a `retired` en `tools/test-dbs/lines.json`, con `until` y `evidence` (commit y corrida de su última evidencia verde de `sql-engine.yml`); su línea se queda y sigue conectando, como dice SQL_ENGINE §5.2. Regenera el estado con `node tools/inventory/status.mjs --write`.

## Agregar un motor de base de datos

Sigue [ENGINE_GUIDE.es.md](ENGINE_GUIDE.es.md). Empieza por la plantilla, que registra el motor, y desde ahí el compilador y los tests nombran cada paso pendiente:

```bash
node tools/engine/new.mjs <id> --like <mysql|mariadb|postgres>
```

Una integración sin la matriz completa queda como experimental, no como soporte verificado (SQL_ENGINE §4).

## Publicar una versión

Para mantenedores.

1. Sube la versión en `Cargo.toml`, `app/package.json` y `app/src-tauri/tauri.conf.json`, junto con sus lockfiles.
2. Abre un pull request de `develop` a `main` y fusiónalo cuando pase `CI gate`.
3. Etiqueta el commit fusionado:

   ```bash
   git switch main
   git pull --ff-only
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

El tag lanza `release.yml`, que compila y firma los instaladores de cada sistema, el `latest.json` que la app lee para actualizarse y un PKGBUILD listo para AUR. El tag tiene que coincidir con la versión de `tauri.conf.json`. Un tag como `v0.3.0-rc.1` publica una versión preliminar.

Nunca borres una release. La app permite volver a cualquier versión publicada.

Las actualizaciones se firman con la clave guardada en los secrets `TAURI_SIGNING_PRIVATE_KEY` y `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Si esa clave se pierde, las copias instaladas rechazan todas las actualizaciones siguientes, así que guarda un respaldo.

### Novedad de la versión

Antes del tag, decide si la versión tiene una novedad que contar. Si la tiene, adjunta `highlight.json` (y su imagen, si hay) a la release de GitHub; el aviso de actualización de la app instalada la muestra. Sin él, el aviso es el clásico «vX.Y.Z disponible».

- Formato: [`docs/release/highlight.example.json`](docs/release/highlight.example.json). `format` es `1`; `title` es obligatorio; `badge`, hasta cuatro `items`, `image` e `imageAlt` son opcionales. Cada texto es un mapa por idioma (`es`, `en`, `pt-BR`, `fr`, `de`) y debe incluir `en`, que es el de respaldo.
- Iconos de los `items`: `sparkles`, `database`, `table`, `pencil`, `eye`, `shield-check`, `zap`, `keyboard`, `search`, `history`, `file-code`, `palette`, `undo`, `check`, `rocket`, `wand`. Uno desconocido muestra `sparkles`.
- Arte: cada novedad lleva su propia `image`, un nombre de archivo plano junto a `highlight.json`, PNG, WebP o JPEG, hasta 1,5 MB. Se dibuja apaisada, de 1600 x 640 px, con el motivo en el centro: Ajustes recorta los costados y funde el borde superior con el panel, y el aviso de actualización la muestra entera. Sin imagen, la app dibuja un paisaje propio de esa versión (`app/src/lib/releaseArt.ts`).
- El workflow de release publica `docs/release/<tag>.json` como `highlight.json`, junto con la imagen que nombra, tomada de `docs/release/`.
- La app revisa el archivo y ante cualquier error muestra el aviso clásico (`app/src-tauri/src/release_highlight.rs`); sus tests validan el ejemplo.

## Sitio web

La web vive en `site/`: HTML, CSS y JavaScript sin dependencias, en inglés en `site/index.html` y en español en `site/es/index.html`. Mantén las dos al día. Las páginas de comunidad (`/community/` y `/es/comunidad/`) se generan desde `site/_community/`: las plantillas de layout, hub y área, y `community.json` con los textos de cada idioma y la configuración de Giscus. Las páginas son plantillas: `.github/scripts/render-site.py` rellena `{{version}}` y `{{site}}` con la última release publicada y la dirección del sitio (la variable `SITE_URL` del repositorio; sin ella, la de GitHub Pages), y `{{engines}}` con las versiones verificadas del bloque de motores del README. GitHub Pages la vuelve a publicar con cada push a `main` que toque `site/` y después de cada Release. Para verla en local, ejecuta `SITE_URL=https://localhost/ python3 .github/scripts/render-site.py _site && python3 -m http.server --directory _site`. Las capturas están en `site/assets/img/shots/`, en claro y en oscuro y en inglés y español, tomadas de la app real con datos de ejemplo por [`tools/site-shots`](tools/site-shots/README.es.md).

## Estilo

- Commits cortos en imperativo, en español o inglés.
- Solo versiones publicadas de las dependencias: ni forks, ni ramas o commits sin publicar, ni parches propios (`tools/inventory/dependencies.mjs` falla con ellos). Lo que falta upstream queda como hueco documentado en SQL_ENGINE.es.md, §9.
- Nada de abstracciones antes de necesitarlas. Si un motor necesita algo que `DbConnector` no cubre, plantéalo antes en un issue.
- La documentación pública se escribe en inglés con una copia en español en `*.es.md`. Mantén las dos al día. Las notas temporales de diseño están en español.
