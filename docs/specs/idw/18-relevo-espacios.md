# Relevo: espacios de trabajo

Estado al 2026-12-28. La especificación vigente es [17-espacios-de-trabajo.md](17-espacios-de-trabajo.md).

## Estado

Rama `feat/area-de-trabajo`, sin pull request. El destino es `develop`.

| Entrega | Estado |
|---|---|
| Rediseño del área de trabajo ([relevo anterior](16-relevo-area-de-trabajo.md)) | Implementado, pendiente de aceptación |
| Menú de la aplicación | Implementado |
| Fase 1, destino explícito | Implementada |
| Fase 2, varias conexiones y sesión por consola | Siguiente |
| Fases 3 y 4 | Pendientes |

## Fase 1

- `ConnectionEngineContext.connection` identifica la conexión. Se conserva al recargar la misma base y cambia al ir a otra. `generation` también cambia con el modo de la sesión y al recargar.
- `state::connection_of` y `with_connection` son el acceso a la conexión pedida. Reciben un `Wanted` y rechazan otra conexión con `query.connectionChanged`.
- Cada consulta en curso guarda su conector (`state::Running`), de modo que cancelar llega al servidor donde corre.
- En la interfaz, `QueryExecutionState.connection` es la conexión que dio el resultado. La llevan también la confirmación pendiente, la vista previa de cambios y cada paso de datos.
- Un resultado de otra base se puede leer, pero no paginar, contar, exportar ni editar. Una pestaña de tabla se recarga en la base vigente.

Comprobado en la aplicación con PostgreSQL y dos bases con la misma tabla: tras cambiar de base se rechazaron paginar, contar, exportar, aplicar y borrar, y ambas conservaron sus datos.

## Fase 2

1. `AppState::connections` pasa de una conexión por ventana a varias. La búsqueda por ventana e identificador ya está en `connection_of`. Siguen usando solo la ventana: `follow_console`, `database_explorer`, `set_visible_schemas` al terminar, `disconnect`, `connect` y el cierre de la ventana.
2. La sesión SQL pasa de una por conector (`crates/driver-core/src/console.rs`) a una por consola, con su propio modo de sesión. Leer antes `SQL_ENGINE.md`, decisión D9.
3. `stores/connection.ts` pasa de una conexión activa a la conexión de la consola activa.
4. Explorador con varias raíces y selector de destino, según la maqueta `mockups/espacio-de-trabajo/`.
5. El agente sigue con una sola conexión, indicada en su panel.

Verificación requerida: dos servidores reales con tablas de igual nombre, sin que una operación llegue al otro.

## Pendiente

- Pruebas de extremo a extremo: no se han ejecutado en esta rama.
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
