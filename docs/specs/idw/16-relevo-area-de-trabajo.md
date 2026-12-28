# Relevo: rediseño del área de trabajo

## Encargo

Implementar en la app real de Rowly DB (Tauri 2 y Svelte) el diseño aprobado, en apariencia y en funcionamiento. La prioridad del usuario es el acabado, no la cantidad de funciones.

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

## Estado del código

Rama `feat/area-de-trabajo`, sin push. La especificación 15 está implementada:

| Área | Commit |
|---|---|
| Marco continuo, fila inferior única y panel del agente | `26e5910` |
| Menús de columna y de celda, «Copiar como» y búsqueda en la barra | `4731a41` |
| Revisión sobre la cuadrícula y diálogo de aplicar | `a109fce` |
| Uso del plan, aviso de cambios y próximos agentes | `f98fe6f` |
| Filtro y orden escritos en la sentencia, y agente sobre resultados | `9ebc73e` |
| Elección del shell y lista de pestañas | `5657270` |
| Tablas en la fila inferior, menú y ficha del explorador | `4bc83dc` |
| Barras de desplazamiento únicas, iconos por tipo de pestaña, acciones fijadas en orden y lecturas del agente sin pestañas | el siguiente a `0607185` |

Los tonos originales de la aplicación se conservan. El degradado de la conexión continúa sobre el marco, sin borde bajo la barra de título.

Pendiente:

1. Aceptación del usuario.
2. Pruebas de extremo a extremo.
3. Permiso de los logos de los agentes.

Limitaciones:

- Las tablas ya no entran en los grupos del editor. Se dividen en el panel inferior.
- Los clientes de MySQL y MariaDB preguntan la contraseña cuando no hay una guardada, aunque la cuenta no tenga.

## Decisiones cerradas

- La especificación 15 recoge tooltips, menús, textos y comportamiento de la cuadrícula. Se mantiene salvo en lo indicado aquí.
- Textos cortos, sin explicaciones, sin guiones medios ni puntos medios. Nada con aspecto de interfaz generada por IA.
- Sin chat propio. El agente es la terminal del CLI. Con suscripción no se puede hacer chat propio.
- «Poner NULL» se rechazó: se usa «Dejar en NULL».
- El icono neutro del agente es el bot, no un logo ni destellos.

## Verificación

- `cd app && npm run check` y `npx vitest run`: sin errores (1701 pruebas, 1 omitida). `khipu-desktop --lib` pasa 142 pruebas y `khipu-engine --lib`, 126. `largeDocuments.test.ts` tiene una prueba de tiempo intermitente. Las pruebas de extremo a extremo no se han ejecutado.
- `node tools/orient/features.mjs --check`, `node tools/inventory/tests.mjs --check`, `node tools/architecture/graph.mjs --check`.
- La app de desarrollo del usuario (`npm run tauri dev`, sin variables `CLAUDE*`) usa datos reales, incluida una conexión de producción. No enviarle teclas ni acciones.
- Para capturas se usa una segunda instancia aislada: `target/debug/khipu-desktop` con `env -i`, `HOME` y `XDG_*` propios, `GDK_BACKEND=x11`, `WEBKIT_INSPECTOR_HTTP_SERVER=127.0.0.1:9477`, `xvfb-run` y `dbus-run-session` con un bus sin servicios. Se maneja con `app/tests/e2e/inspector.mjs` y se captura con `import -window root`. Base de ejemplo: `tools/test-dbs/up.sh mysql` (`rowly`/`rowly`, puerto 33306, `sakila`).
- Tras varias escrituras seguidas, Vite puede servir un componente a medio compilar (pantalla o cuadrícula en blanco). Se corrige con `touch` sobre el archivo y recarga.
- Reiniciar `tauri dev` tras cambiar `Workspace.svelte`, atajos o Rust.

## Repositorio

- Commits sin línea `Co-Authored-By` (preferencia del usuario). Cinco commits anteriores de la rama sí la tienen y el usuario no ha decidido si se quita.
- Sin push ni pull request sin que se pida. El destino es `develop`. Usar la cuenta `anderson-andres-dev`.
- No tocar `.impeccable/`, `app/src-tauri/Ingresos y egresos.html` ni `docs/specs/idw/mockups/terminal-lanzador/`.
