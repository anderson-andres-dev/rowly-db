# Relevo: espacios de trabajo

Estado al 2026-12-28. La especificación vigente es [17-espacios-de-trabajo.md](17-espacios-de-trabajo.md).

## Estado

Rama `feat/area-de-trabajo`, sin pull request. El destino es `develop`.

| Entrega | Estado |
|---|---|
| Rediseño del área de trabajo ([relevo anterior](16-relevo-area-de-trabajo.md)) | Implementado, pendiente de aceptación |
| Menú de la aplicación | Implementado |
| Fase 1, destino explícito | Implementada |
| Fase 2, varias conexiones y sesión por consola | Implementada, pendiente de aceptación |
| Fase 3, pantalla inicial, espacios, carpeta y migración | Implementada, pendiente de aceptación |
| Fase 4a, destino y permisos del agente | Implementada, pendiente de aceptación |
| Fase 4b, archivos del agente | Implementada, pendiente de aceptación |

## Fase 1

- `ConnectionEngineContext.connection` identifica la conexión. Se conserva al recargar la misma base y cambia al ir a otra. `generation` también cambia con el modo de la sesión y al recargar.
- `state::connection_of` y `with_connection` son el acceso a la conexión pedida. Reciben un `Wanted` y rechazan otra conexión con `query.connectionChanged`.
- Cada consulta en curso guarda su conector (`state::Running`), de modo que cancelar llega al servidor donde corre.
- En la interfaz, `QueryExecutionState.connection` es la conexión que dio el resultado. La llevan también la confirmación pendiente, la vista previa de cambios y cada paso de datos.
- Un resultado de otra base se puede leer, pero no paginar, contar, exportar ni editar. Una pestaña de tabla se recarga en la base vigente.

Comprobado en la aplicación con PostgreSQL y dos bases con la misma tabla: tras cambiar de base se rechazaron paginar, contar, exportar, aplicar y borrar, y ambas conservaron sus datos.

## Fase 2

- Una ventana tiene una conexión propia y las añadidas (`state::WindowConnections`). Las añadidas se guardan en el espacio y reaparecen sin conectar.
- Cada consola tiene su sesión SQL, que se abre al ejecutar y se suelta al cerrarla o cambiarla de conexión.
- La conexión propia de la ventana no se puede quitar del espacio.
- Las notas de la versión deben decir que las consolas ya no comparten sesión: variables, tablas temporales y transacciones son de cada una.

Comprobado en la aplicación con PostgreSQL y MariaDB con la misma tabla: consultas, edición en la cuadrícula, borrado, pestañas de tabla, transacción abierta, desconectar y quitar. `each_console_has_its_own_session` cubre las sesiones en los tres motores.

## Fase 3

- Un archivo por espacio en `spaces/` de los datos de la aplicación (`services/spaces.rs`), con escritura atómica. Uno dañado se aparta, no se pisa.
- El espacio de un perfil lleva su mismo id (`stores/spaces.ts`). Consolas, mosaico y carpeta no se reescriben, así que volver a la versión anterior no pierde datos y no hace falta copiarlos antes.
- Los fijados siguen siendo por conexión.
- La carpeta sigue en `sqlFolders`, con el id del espacio; el archivo del espacio no la repite.
- Inicio con «Recientes» y «Conexiones», «Nuevo espacio», «Abrir carpeta», nombre en la barra, «Abrir reciente», «Cerrar espacio» y una ventana por espacio.
- El espacio (consolas, carpeta, mosaico) y la conexión principal de la ventana van separados (`windowSpace` y `$connection.profileId`). En un espacio propio, la principal es la de su consola activa.
- En el espacio de un perfil se conecta ese perfil aunque la consola activa apunte a otro.
- Cada ventana adopta las consolas que guardan las demás (`adoptStored`). La carpeta, el mosaico y los fijados todavía se guardan enteros: la última ventana en escribir gana.
- Solo se quita desde el inicio un espacio propio; el de un perfil desaparece al borrar el perfil.

Comprobado en la aplicación con PostgreSQL y MariaDB desechables: crear y quitar espacios, abrir carpeta, cambiar de espacio sin duplicar la ventana, escribir en dos ventanas, menú, y el inicio a 900 px en alemán y tema claro. Sin probar: el corte durante el guardado y volver a la versión publicada.

## Fase 4a

- Cada operación del agente nombra su conexión si la ventana tiene más de una (`set_window_shared`); sin ella recibe `which_connection`. Sobre una pestaña manda la de la pestaña (`lib/agent/target.ts`).
- Las confirmaciones, el permiso de filas, las grillas, los reportes y los reportes guardados siguen esa conexión. El permiso se quita por conexión.
- El agente no conecta por su cuenta. Abrir un reporte guardado sí conecta la suya, porque lo pide el usuario.

Comprobado en la aplicación con PostgreSQL y MariaDB desechables y un CLI simulado que habla MCP: llamada sin conexión, lectura, permiso por conexión, escritura rechazada y aprobada solo en MariaDB, grillas, reporte guardado y reabierto. Sin probar: un CLI real y `create_console`.

## Fase 4b

- `list_files`, `read_file` y `propose_file` (`services/agent_files.rs`): solo `.sql` de la carpeta del espacio, con rutas relativas comprobadas en disco.
- Permiso propio por sesión y carpeta. No hay «siempre»; cerrar el agente lo quita.
- Una propuesta se abre sin guardar y no pisa cambios sin guardar.

Comprobado en la aplicación con el CLI simulado: negar y permitir, listar, leer, rechazo de un enlace y de `../`, proponer sobre un archivo y uno nuevo, guardar, y el diálogo en alemán y tema claro. Sin probar: Windows y macOS.

## Pendiente

- Pruebas de extremo a extremo: no se han ejecutado en esta rama.
- Sin probar en la aplicación: el agente con un CLI real.
- Desde el menú no se han probado los diálogos de archivo y carpeta, Guardar, el agente, Dividir editor ni el enlace para informar de un problema.
- Permiso de uso de los logos de los agentes.

## Condiciones de trabajo

- Respuestas en español, breves y con «tú». Textos de interfaz cortos, en cinco idiomas, sin guiones medios ni puntos medios.
- Commits sin línea `Co-Authored-By`. Sin push directo a `main` ni a `develop`. En GitHub se usa la cuenta `anderson-andres-dev`.
- La aplicación de desarrollo puede tener conexiones reales. Las pruebas se hacen en otra instancia, con bases desechables.
- El repositorio es público: sin capturas ni datos reales.
- Cargar `rowly-ui-discipline` antes de tocar la interfaz y empezar cada cambio con `start` de `rowly-orient`.

## Puesta en marcha

```bash
git fetch origin && git switch feat/area-de-trabajo && git pull
cd app && npm ci && npm run tauri dev
```

Comprobaciones: `npm run check` y `npx vitest run` en `app/`; `cargo test --lib` en `app/src-tauri/`; `node tools/inventory/tests.mjs --check`, `node tools/orient/features.mjs --check` y `node tools/architecture/graph.mjs --check` en la raíz.
