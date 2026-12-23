# Arquitectura

## Propósito

Definir los límites, dependencias y dueños de estado de IDW dentro de Svelte 5, Tauri 2 y el workspace Rust de Rowly DB.

## Alcance

La arquitectura cubre el CLI oficial, el servidor MCP local, el broker Rust, el canal dirigido a una ventana, el registro de acciones Svelte, la ejecución SQL única, el renderer y la persistencia local.

## Base verificada

- El frontend habla con el backend solo mediante comandos Tauri y cada comando tiene un dueño único, según `docs/ARCHITECTURE.md:33-110` y `app/src/lib/backend.test.ts:55-124`.
- El backend mantiene una conexión activa por etiqueta de ventana en `app/src-tauri/src/state.rs:342-359`.
- `app/src-tauri/src/lib.rs:62-107` registra todos los comandos Tauri.
- Svelte 5.57.1 y Tauri 2.11.6 son las versiones resueltas en `docs/map/STACK.md:27` y `docs/map/STACK.md:68`.
- El workspace declara Rust 1.85 en `Cargo.toml:13-17`. La publicación consultada de `rmcp` declara un mínimo de Rust 1.88.

## Contrato

- Las dependencias siguen esta dirección: componentes Svelte, casos de uso, stores y contratos, adaptadores Tauri, servicios Rust, guard y drivers.
- El broker no ejecuta lógica de interfaz ni duplica stores del frontend.
- El frontend no decide si un SQL es lectura o modificación.
- El backend no reconstruye el estado de pestañas que ya pertenece al frontend.
- El mismo servicio de ejecución atiende al flujo manual y al agente.
- El código común no contiene ramas por MySQL, MariaDB o PostgreSQL.
- El agente no es necesario para iniciar, conectar, editar, ejecutar, explorar o exportar mediante los flujos existentes.
- Cada recurso opcional se crea al iniciar una sesión de agente y se libera al terminarla.

## Diseño

### Capas

1. El CLI oficial interpreta la intención y llama herramientas MCP.
2. El broker Rust autentica la capacidad efímera y resuelve la sesión, ventana y generación de conexión.
3. Un `Channel` de Tauri entrega solicitudes de interfaz a la ventana de origen.
4. El registro Svelte valida la acción y llama un caso de uso dueño del estado.
5. Las acciones SQL entran en el servicio único de ejecución, que aplica guard, aprobación, límites y política de salida.
6. El renderer valida definiciones declarativas y monta componentes Svelte de Rowly DB. Los gráficos pasan por un adaptador a ECharts. Un bloque de dibujo se monta aislado.
7. El servicio Rust de artefactos persiste definiciones y ejecuciones bajo `app_data_dir`.

### Dueños de estado

- El broker Rust posee sesiones, capacidades, vínculo con ventana, generación, solicitudes pendientes y timeouts.
- `AppState` conserva la conexión activa y las consultas cancelables por ventana.
- Los stores Svelte conservan pestañas, consolas, mosaicos, foco y selección.
- El servicio de ejecución posee el ciclo clasificar, aprobar, ejecutar y cancelar.
- El servicio de privacidad posee consentimientos de sesión y consentimientos persistentes por conexión.
- El store de artefactos del frontend posee solo la vista cargada. El servicio Rust posee la persistencia.
- El renderer posee el árbol validado de la superficie montada. No posee una segunda copia mutable del artefacto.

### Fronteras

El broker expone herramientas de dominio, no comandos Tauri genéricos. El registro de acciones de agente es distinto de `workspace/commands.ts`, que sigue siendo el registro de teclado. El renderer recibe datos y definiciones validadas. Nunca recibe componentes Svelte ni código ejecutable del modelo. El marcado de un bloque de dibujo se limpia y se aísla según [07](07-renderer-declarativo.md).

### MSRV y SDK MCP

F0 debe elegir una versión publicada de `rmcp`, registrar su versión resuelta en el stack y elevar `workspace.package.rust-version` al mínimo requerido. La decisión de producto permite el aumento de 1.85 a 1.88 como mínimo. El cambio debe probar todo el workspace y las toolchains de CI.

La versión exacta de `rmcp` se fija al implementar F0. No se permiten dependencias git, forks ni parches locales.

### Estado opcional y rendimiento

Sin sesión de agente no hay listener MCP, `Channel`, proceso adicional, timer de broker, renderer ni lectura del almacén de artefactos. Una superficie oculta no ejecuta consultas ni mantiene listeners por cada pestaña. Las tablas y diagramas procesan solo el contenido visible o un conjunto acotado.

## Casos de error

- Una solicitud para otra ventana se rechaza en Rust antes de llegar al frontend.
- Una generación de conexión obsoleta invalida la solicitud y cualquier aprobación asociada.
- Una respuesta tardía no cambia stores ni artefactos.
- Un error del renderer conserva la última versión válida.
- Un fallo del almacén no impide usar la conexión, el editor ni el grid.
- Un fallo del CLI revoca solo su sesión y sus solicitudes pendientes.

## Pruebas

- Pruebas de límites entre capas y de dueño único por comando.
- Dos ventanas con conexiones distintas no comparten acciones, contexto ni consentimientos de sesión.
- Cerrar ventana, terminal, conexión o aplicación libera recursos y revoca capacidades.
- El flujo manual y el flujo del agente llegan al mismo servicio SQL.
- La app sin agente conserva línea base de arranque, memoria, listeners y red.
- `node tools/architecture/graph.mjs --check` y el inventario de tests pasan en cada fase.

## Ficheros del repositorio que toca

- `Cargo.toml`, `Cargo.lock` y `app/src-tauri/Cargo.toml` en F0.
- `docs/map/STACK.md` mediante su generador cuando cambien dependencias.
- `app/src-tauri/src/lib.rs`, `state.rs`, `terminal.rs`, `commands/` y `services/`.
- `app/src/lib/agent/`, `app/src/lib/report/`, stores y casos de uso del workspace.
- `app/src/lib/backend.test.ts` para fijar el dueño de cada IPC nuevo.
- `tools/architecture/model.json` y `tools/ci/areas.json` al implementar la feature.

## Specs relacionados

- [Puente entre agente y aplicación](03-puente-agente-aplicacion.md).
- [Acciones y contexto](04-acciones-y-contexto.md).
- [Seguridad SQL](05-seguridad-sql.md).
