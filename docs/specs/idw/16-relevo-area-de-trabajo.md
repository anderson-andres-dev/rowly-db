# Relevo: rediseño del área de trabajo

## Encargo

Implementar en la app real de Rowly DB (Tauri 2 y Svelte) el diseño aprobado, en apariencia y en funcionamiento. Lo implementado hasta ahora se considera **visualmente inaceptable** por el usuario: la prioridad es el acabado, no la cantidad de funciones.

Palabras del usuario: «haz que la aplicación luzca así, luzca y funcione así». El resultado puede variar respecto de la maqueta solo para mejorar. Lo que la maqueta no cubre (por ejemplo, dos cuadrículas enfrentadas) se diseña con el mismo lenguaje. Ante un conflicto se decide por la mejor opción; si no es claro, se pregunta de forma breve y específica.

Responder en español, con «tú».

## Fuentes

| Fuente | Contenido |
|---|---|
| `docs/specs/idw/16-relevo-mensajes.md` | Todos los mensajes del usuario, textuales y en orden. Leer completo. Sin versionar. |
| `docs/specs/idw/15-area-de-trabajo-y-agente.md` | Especificación vigente. |
| `docs/specs/idw/mockups/agente-panel/` | Maqueta interactiva aprobada. Se sirve con `python3 -I -m http.server 8813 --bind 127.0.0.1 --directory docs/specs/idw/mockups/agente-panel`. |
| `.claude/skills/rowly-ui-discipline` | Reglas de interfaz. Cargar antes de diseñar. |
| `AGENTS.md` | Mapa del repositorio. Empezar cada cambio con `start` de `rowly-orient`. |
| Captura oficial de DataGrip | `https://resources.jetbrains.com/help/img/idea/2026.3/db_ui_main_elements_dark.png`. Descargarla y mirarla. |

## Correcciones pendientes, en este orden

### 1. Colores

El usuario había ordenado: «El tono déjalo como está actual, el modo oscuro está perfecto así, no lo toques». La implementación lo cambió y el usuario lo reclamó. Restaurar los tonos de `5bdf63c` (comparar con `git diff 5bdf63c -- app/src`):

| Elemento | Original | Cambio a revisar |
|---|---|---|
| Barra de título | `var(--topbar-background)` | `var(--frame)` |
| `.shell` y `.main` | `var(--surface)` | `var(--frame)` |
| Huecos del mosaico | línea `var(--border)` | `var(--frame)` |
| Barra de resultados y pie | `var(--surface)` | `var(--surface-content)` |
| Botón primario (toda la app) | `var(--accent)` | `var(--action-primary)` |

`--frame` es un token nuevo (7 % de texto sobre `--surface`) que aclara el marco. El botón verde oscuro `#1D6E65` sí está en la especificación, porque el usuario rechazó el texto negro sobre turquesa. Verificar con el usuario antes de dejarlo global.

### 2. Cortes en las uniones

El usuario envió dos recortes de las esquinas superiores de las tarjetas. Causa probable, sin verificar: `.topbar::before` en `app/src/routes/+layout.svelte` pinta el degradado del color de la conexión solo dentro de la barra, y termina en una línea horizontal dura donde empiezan las tarjetas y los huecos. En DataGrip el degradado se desvanece de forma continua sobre el marco, sin borde. «Esta es para todos»: revisar **todas** las esquinas y uniones (explorador, editor, panel inferior, mosaicos, terminal, ventana), con capturas ampliadas y con una conexión que tenga color asignado.

### 3. Diseño general

El usuario pidió copiar prácticamente el diseño de DataGrip (islas redondeadas, marco continuo, pestañas en píldora dentro de cada isla). La primera versión con pestañas en la barra de título se rechazó por fea y se eliminó, aunque en la maqueta le gustaba. Comparar lado a lado con la captura de DataGrip: espaciado, altura de cabeceras, radios, grosor de líneas, peso tipográfico y estados.

## Estado del código

Rama `feat/area-de-trabajo`, sin push. Base de la comparación: `5bdf63c`.

Hecho, pendiente de pulido:

- Tarjetas redondeadas con 6 px de separación (`--frame-gap`, `--card-radius` en `tokens.css`).
- Pestañas en píldora (`styles/tabs.css`). Se eliminó `TabOutline.svelte`, el estilo de carpeta.
- Editor dividido: cada parte es una tarjeta (`MosaicArea.svelte`).
- Barra de la cuadrícula con agregar, quitar, buscar, copiar y `···` con fijado persistente (`ResultActions.svelte`, `stores/gridSettings.ts`).
- Pie con cambios pendientes, deshacer, rehacer y «Revisar».
- Iconos por tipo de columna y números a la derecha (`results/columnKind.ts`).

Falta:

1. Menús de columna y de celda, tooltips y búsqueda dentro de la barra.
2. Revisión de cambios sobre la misma cuadrícula y modal de confirmación. «Revisar» abre todavía la pantalla anterior.
3. Uso del agente en su panel. El panel (derecha, abajo o izquierda), el botón bot, las fichas y la fila inferior única ya están hechos, igual que los colores, los cortes y las tarjetas.
4. Agente sobre resultados de consultas, reescritura de `WHERE` y `ORDER BY` con «Restablecer», terminales bash, zsh y fish.

## Decisiones cerradas

- La especificación 15 recoge tooltips, menús, textos y comportamiento de la cuadrícula. Se mantiene salvo en lo indicado aquí.
- Textos cortos, sin explicaciones, sin guiones medios ni puntos medios. Nada con aspecto de interfaz generada por IA.
- Sin chat propio. El agente es la terminal del CLI. Con suscripción no se puede hacer chat propio.
- «Poner NULL» se rechazó: se usa «Dejar en NULL».
- El icono neutro del agente es el bot, no un logo ni destellos.

## Verificación

- `cd app && npm run check` y `npx vitest run`: sin errores (1673 pruebas, 1 omitida). Tras esa corrida de `vitest` solo hubo dos ajustes de estilo antes de `3c7b1f7`. `largeDocuments.test.ts` tiene una prueba de tiempo intermitente. Las pruebas de extremo a extremo no se han ejecutado.
- `node tools/orient/features.mjs --check`, `node tools/inventory/tests.mjs --check`, `node tools/architecture/graph.mjs --check`.
- La app de desarrollo del usuario (`npm run tauri dev`, sin variables `CLAUDE*`) usa datos reales, incluida una conexión de producción. No enviarle teclas ni acciones.
- Para capturas se usa una segunda instancia aislada: `target/debug/khipu-desktop` con `env -i`, `HOME` y `XDG_*` propios, `GDK_BACKEND=x11`, `WEBKIT_INSPECTOR_HTTP_SERVER=127.0.0.1:9477`, `xvfb-run` y `dbus-run-session` con un bus sin servicios. Se maneja con `app/tests/e2e/inspector.mjs` y se captura con `import -window root`. Base de ejemplo: `tools/test-dbs/up.sh mysql` (`rowly`/`rowly`, puerto 33306, `sakila`).
- Tras varias escrituras seguidas, Vite puede servir un componente a medio compilar (pantalla o cuadrícula en blanco). Se corrige con `touch` sobre el archivo y recarga.
- Reiniciar `tauri dev` tras cambiar `Workspace.svelte`, atajos o Rust.

## Repositorio

- Commits sin línea `Co-Authored-By` (preferencia del usuario). Cinco commits anteriores de la rama sí la tienen y el usuario no ha decidido si se quita.
- Sin push ni pull request sin que se pida. El destino es `develop`. Usar la cuenta `anderson-andres-dev`.
- No tocar `.impeccable/`, `app/src-tauri/Ingresos y egresos.html` ni `docs/specs/idw/mockups/terminal-lanzador/`.
