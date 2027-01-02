# Arquitectura

[English](ARCHITECTURE.md) · **Español**

Rowly DB es la app. Khipu es su motor, por eso los crates se llaman `khipu-*`.

Este documento explica cómo está construido Rowly DB y dónde puede vivir cada tipo de código. Las obligaciones de calidad del SQL (qué probar y en qué versiones) están en [SQL_ENGINE.es.md](../SQL_ENGINE.es.md); añadir o cambiar un motor de base de datos, en [ENGINE_GUIDE.es.md](../ENGINE_GUIDE.es.md).

## La idea

El núcleo (`khipu-engine`) parsea SQL, lo clasifica antes de ejecutarlo, mantiene el catálogo del esquema y arma sugerencias sin saber nada de Tauri, de Svelte, de un driver ni de una base de datos concreta. Todo lo que cambia de una base a otra se **declara** en un único sitio por motor, y el código compartido se lo pregunta:

- las reglas SQL de un motor, en su `EngineDefinition` (Rust) y en su perfil (TypeScript);
- lo que cambia entre versiones del servidor, como **datos** en `support/<engine>.json`;
- el protocolo de red, en un driver que implementa `DbConnector`.

El código compartido nunca compara nombres de motor. Lo exigen tests (ver [Fronteras que se comprueban solas](#fronteras-que-se-comprueban-solas)).

## Cinco cosas que no son lo mismo

| Concepto | Qué es | Dónde vive | Ejemplo |
| :--- | :--- | :--- | :--- |
| **Motor** | La identidad que elige un perfil de conexión, con sus reglas SQL | `Dialect` (`crates/engine/src/lib.rs`), id `mysql` / `mariadb` / `postgres` | `Dialect::MariaDb` |
| **Dialecto** (reglas SQL) | Cómo escribe y lee SQL el motor: parser, comillas, cadenas, comentarios, cuerpos de rutinas, lo que el guard tiene que saber | `EngineDefinition` (`crates/engine/src/dialects/<engine>.rs`) y `SqlProfile` (`app/src/lib/engines/<engine>.ts`) | MariaDB reutiliza el parser MySQL de sqlparser, pero tiene su propia definición: también ejecuta `/*M! … */` y tiene sus propias líneas |
| **Driver de protocolo** | Transporte, TLS, tipos, consultas al catálogo | Un crate en `crates/drivers/<protocolo>` que implementa `DbConnector` | `khipu-driver-mysql` sirve a MySQL y a MariaDB |
| **Versión exacta del servidor** | Lo que informa el servidor conectado | `ServerIdentity` (`crates/driver-core`): el motor que el driver *detectó* y los números de su versión | `11.8.9-MariaDB` → motor `mariadb`, `[11, 8, 9]` |
| **Línea de comportamiento** | Un rango de versiones que se comportan igual para Rowly DB | Una `line` de `support/<engine>.json`, elegida por `EngineLines::effective` | `11.7` (MariaDB 11.7 en adelante) |

**MariaDB no es MySQL.** Comparten protocolo, así que comparten driver. No comparten motor: MariaDB tiene su propia variante de `Dialect`, su `EngineDefinition`, su perfil, sus líneas, sus versiones verificadas y sus fixtures de línea (`tests/sql/mariadb/`); reutiliza el corpus común de MySQL solo donde un test demuestra que aplica. Compartir un parser o un protocolo nunca autoriza a compartir reglas del guard, comillas, introspección ni capacidades sin tests.

El motor del perfil y el motor detectado pueden no coincidir (un perfil «MySQL» que apunta a un servidor MariaDB). `ConnectionEngineContext` guarda los dos: la línea sale del motor detectado, y el análisis la aplica solo cuando ambos son el mismo motor (`engine_context.rs`).

## Capas y dependencias

Quién puede depender de quién. El grafo **se genera desde el código** con `tools/architecture/graph.mjs`: cada flecha es un `use`, un `mod`, un `include_str!`, un import o una llamada de Tauri reales. La herramienta falla en CI si aparece una flecha que `tools/architecture/model.json` no permite, así que este dibujo no puede separarse del código.

Azul es código compartido, naranja es código de un motor, verde son datos versionados, gris son pruebas y herramientas. Una flecha punteada lee datos.

<!-- generated: dependencies (tools/architecture/graph.mjs) -->
```mermaid
flowchart TB
  subgraph Frontend
    frontend["Frontend (Svelte)"]:::common
    profiles["Engine profiles (app/src/lib/engines)"]:::engine
  end
  subgraph Backend
    backend["Tauri backend (app/src-tauri)"]:::common
    registry["Driver registry (drivers.rs)"]:::engine
  end
  subgraph Core
    engine["Engine core (khipu-engine)"]:::common
    definitions["EngineDefinition per engine (dialects/)"]:::engine
    lsp["khipu-lsp (stub)"]:::common
  end
  subgraph Drivers
    driver_core["Driver contract (khipu-driver-core)"]:::common
    ssh_tunnel["SSH tunnel (khipu-ssh-tunnel)"]:::common
    driver_mysql["MySQL protocol driver (MySQL, MariaDB)"]:::engine
    driver_postgres["PostgreSQL protocol driver"]:::engine
  end
  subgraph Data
    line_data[("support/*.json (version lines)")]:::data
    test_servers[("tools/test-dbs/lines.json (test servers, verified)")]:::data
    vendor[("tools/support/vendor-support.json (vendor dates)")]:::data
    contract[("tests/engines/contract.json")]:::data
    corpus[("tests/sql (corpus, coverage.json)")]:::data
  end
  backend --> driver_core
  backend --> engine
  backend --> registry
  backend --> ssh_tunnel
  backend --> test_servers
  backend --> vendor
  definitions -.->|reads| line_data
  driver_mysql --> driver_core
  driver_mysql --> engine
  driver_postgres --> driver_core
  driver_postgres --> engine
  engine --> definitions
  engine -.->|reads| line_data
  frontend -.->|IPC| backend
  frontend --> profiles
  profiles --> frontend
  profiles -.->|reads| line_data
  registry --> driver_core
  registry --> driver_mysql
  registry --> driver_postgres
  registry --> engine
  classDef common fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
  classDef engine fill:#ffedd5,stroke:#c2410c,color:#0f172a
  classDef data fill:#dcfce7,stroke:#15803d,color:#0f172a
  classDef infra fill:#e5e7eb,stroke:#4b5563,color:#0f172a
```
<!-- /generated: dependencies -->

<!-- generated: infrastructure (tools/architecture/graph.mjs) -->
| Tests and tooling | Depend on |
| :--- | :--- |
| Real-server harness (crates/server-tests) | Driver contract (khipu-driver-core); Engine core (khipu-engine); Matrix, evidence, packs, inventory (tools/); MySQL protocol driver (MySQL, MariaDB); PostgreSQL protocol driver; SSH tunnel (khipu-ssh-tunnel); support/*.json (version lines); tests/sql (corpus, coverage.json); tools/test-dbs/lines.json (test servers, verified) |
| Matrix, evidence, packs, inventory (tools/) | Frontend (Svelte); support/*.json (version lines); tests/engines/contract.json; tests/sql (corpus, coverage.json); tools/support/vendor-support.json (vendor dates); tools/test-dbs/lines.json (test servers, verified) |
| CI (.github/workflows) | Matrix, evidence, packs, inventory (tools/); Real-server harness (crates/server-tests); support/*.json (version lines); tests/engines/contract.json; tests/sql (corpus, coverage.json); tools/test-dbs/lines.json (test servers, verified) |
<!-- /generated: infrastructure -->

Reglas que muestra el grafo:

1. **El código compartido llega a un motor solo por su registro.** `Dialect::definition()` (el único `match` sobre motores del núcleo), `DatabaseKind` y la fábrica de drivers en `app/src-tauri/src/drivers.rs` (el único archivo del backend que nombra un driver concreto), y `ENGINES` / `connectionDrivers` en el frontend.
2. **El núcleo no depende de nada nuestro.** `khipu-engine` no conoce ningún driver, ni siquiera `driver-core`. `khipu-driver-core` tampoco depende de nada.
3. **Los drivers leen el núcleo solo por los datos de línea** (`khipu_engine::lines`: desde qué versión existe cada capacidad del catálogo), nunca por reglas del guard.
4. **El frontend habla con el backend solo mediante comandos de Tauri**, cada uno con un único módulo dueño (`app/src/lib/backend.test.ts`).
5. **Los datos versionados se leen, no se copian.** Cada definición incrusta `support/<engine>.json` y cada perfil lo importa; el backend incrusta `tools/test-dbs/lines.json` y `tools/support/vendor-support.json` para mostrar la verificación y el soporte del fabricante.

No hay un grafo objetivo distinto de este: la estructura de dependencias ya coincide con el diseño buscado. La deuda que queda está dentro de las cajas, no entre ellas (ver [Límites conocidos](#límites-conocidos)).

## Cómo fluye el SQL

Generado desde el mismo modelo. Cada caja apunta a un símbolo real (`anchor` en `model.json`), y la herramienta falla si desaparece.

<!-- generated: sql-flow (tools/architecture/graph.mjs) -->
```mermaid
flowchart TB
  subgraph path_user["SQL the user writes"]
    user["SQL the user writes"]:::common
    split["splitter (frontend)"]:::common
    analyze["analyzer: diagnostics only, never a gate"]:::common
    guard["guard: classify_sql_with (session mode)"]:::common
    confirm["user confirmation if destructive or production write"]:::common
    rewrite["rewrite to sort / page / count (sqlparser AST)"]:::common
    guard2["guard again on the rewritten text + same strings"]:::common
  end
  subgraph path_run["Execution on the console connection"]
    console["DbConnector on the window's ConsoleConnection"]:::common
    prepare["driver prepares before running (defense in depth)"]:::engine
  end
  subgraph path_generated["SQL Rowly DB generates from the catalog"]
    grid["grid changes (Rowly-generated, not user text)"]:::common
    generated["editing::build_change_statements: table and full primary key from the catalog"]:::common
    pool["pool, one transaction (execute_in_transaction)"]:::common
  end
  subgraph path_fixed["Fixed SQL of a definition or driver"]
    constant["fixed SQL of a definition or driver (sql_mode, cancel, session defaults)"]:::engine
  end
  subgraph path_introspection["Introspection"]
    introspect["introspection queries (driver, per protocol)"]:::engine
    model["SchemaObjects (driver-core model)"]:::common
    catalog["SchemaCatalog (engine) and explorer"]:::common
    complete["autocomplete: inserts text into the editor"]:::common
  end
  server["database server"]:::infra
  user -->|"statements"| split
  split -.->|"while typing"| analyze
  split -->|"execute_query"| guard
  guard -->|"RequiresConfirmation"| confirm
  confirm -->|"confirmed: classified again"| guard
  guard -->|"NotDestructive"| rewrite
  rewrite -->|"rewritten text"| guard2
  guard2 -->|"accepted"| console
  guard2 -->|"rejected: the original text"| console
  guard -->|"not pageable: the original text"| console
  console --> prepare
  prepare --> server
  grid -->|"apply_result_changes"| generated
  catalog -->|"table and key must exist"| generated
  generated -->|"production: confirmed by the user"| pool
  pool --> server
  constant -->|"no user text"| server
  server --> introspect
  introspect --> model
  model -->|"services/catalog.rs"| catalog
  catalog --> complete
  catalog -.->|"names (A6)"| analyze
  complete -.->|"becomes user SQL"| user
  classDef common fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
  classDef engine fill:#ffedd5,stroke:#c2410c,color:#0f172a
  classDef data fill:#dcfce7,stroke:#15803d,color:#0f172a
  classDef infra fill:#e5e7eb,stroke:#4b5563,color:#0f172a
  linkStyle 1,21,22 stroke:#6b7280,stroke-dasharray:4
  linkStyle 8 stroke:#15803d
```
<!-- /generated: sql-flow -->

Se lee como tres caminos:

**El SQL que escribe el usuario** (el editor, el historial, una pestaña de tabla, un filtro, una sugerencia una vez insertada). El frontend divide la consola en sentencias; el analizador solo dibuja diagnósticos y nunca decide nada. La ejecución va al backend, donde decide el **guard** (`classify_sql_with`, con el modo de la sesión): rechaza, pide confirmación (sentencias destructivas, toda escritura en producción; el backend vuelve a clasificar el texto confirmado) o acepta. Para filtrar con el embudo de una columna, ordenar, paginar o contar, el backend **reescribe** la sentencia aceptada (`khipu_engine::pagination`). Lo que llega al servidor es ese texto reescrito, así que tiene que leerse de vuelta con las mismas cadenas y volver a pasar el guard; si no, corre el texto original. El filtro del embudo envuelve la sentencia (`SELECT * FROM (…) WHERE …`) y compara cada columna por los bytes del texto que se ve, así `abc` nunca se lleva a `ABC`; sus valores vienen de la base y se escriben como literales con la regla de escape de la sesión. Si el backend no puede filtrar (la sentencia no se pagina, se repiten nombres de columna o el servidor rechaza el filtro), el grid filtra las filas cargadas. Nada transformado después del guard se ejecuta sin ese segundo control. Después el driver lo ejecuta en la conexión de consola de la ventana, y antes lo prepara: una defensa en profundidad en la que el guard no se apoya (SQL_ENGINE §8).

**El SQL que Rowly DB genera desde el catálogo.** Aplicar cambios del grid no ejecuta texto del usuario, así que no pasa por el guard. `editing::build_change_statements` escribe el `UPDATE`/`INSERT`/`DELETE` solo para una tabla del catálogo cargado, por su clave primaria completa, con las comillas del motor y las reglas de literales de la sesión; en producción, o si borra filas, solo tras la confirmación del usuario; en el pool, en una transacción. Un `UPDATE` exige además que las columnas editadas sigan con lo que mostraba la grilla (`RowUpdate::was`, en los tipos que se comparan exactos con su texto): si otra sesión las cambió, no se escribe nada y se avisa al usuario. Un `DELETE` exige lo mismo de toda la fila visible (`RowDelete::was`).

**El SQL fijo de una definición o de un driver.** Leer el modo de la sesión (`sql_mode_query`), cancelar, los valores por defecto de la sesión y las consultas al catálogo son constantes de su dueño, sin texto del usuario.

**La introspección** va en sentido contrario: cada driver consulta el catálogo de su servidor con las capacidades de su línea y llena el modelo compartido `SchemaObjects`; el backend lo convierte en el `SchemaCatalog` del núcleo (`services/catalog.rs`), que alimenta el autocompletado y la comprobación de nombres. Lo que inserta el autocompletado pasa a ser SQL del usuario.

## Dónde puede vivir el código de un motor

| Regla | Dueño |
| :--- | :--- |
| Identidad del motor y registro | `Dialect`, `ALL`, `definition()` en `crates/engine/src/lib.rs` |
| Parser, comillas, cadenas, comentarios, cuerpos de rutinas, reglas del SQL generado, lo que el guard tiene que saber | Su `EngineDefinition`. Un mecanismo que necesita un motor pasa a ser un campo de la definición, que usa el código compartido; nunca un `if` sobre el motor |
| Lo que cambia entre versiones (capacidades, palabras reservadas, sintaxis eliminada) | Datos en `support/<engine>.json`. Nunca código |
| Protocolo, TLS, tipos de columna, consultas al catálogo | El driver de su protocolo |
| Perfil de conexión, logo, puerto por defecto | `app/src/lib/connections.ts` |
| Perfil del editor (léxico, comillas, errores, funciones integradas) | `app/src/lib/engines/<engine>.ts`; `tests/engines/contract.json` fija lo que tiene que coincidir con Rust |
| Perfil → motor → driver en el backend | `app/src-tauri/src/drivers.rs` |
| Servidores de prueba y versiones verificadas | `tools/test-dbs/lines.json`, con el corpus en `tests/sql/<engine>/` |
| Fechas de soporte del fabricante | `tools/support/vendor-support.json` (solo se muestran) |

Todos los drivers se compilan dentro de la app. No hay features de Cargo para dejar uno fuera.

## Fuentes de verdad

Cada dato tiene un dueño. Donde una copia es inevitable, un test la mantiene igual.

| Concepto | Dueño (fuente) | Consumidores | Copias y su protección |
| :--- | :--- | :--- | :--- |
| Ids de motor | `Dialect::ALL` | backend, drivers, tests | `DatabaseKind`, `Engine` (server-tests), `ConnectionDriver` y `ENGINES` (frontend), `tests/engines/contract.json`: un test compara cada uno con `Dialect::ALL` |
| Versión exacta | El servidor, leído por su driver (`ServerIdentity`) | `ConnectionEngineContext` | ninguna |
| Línea, revisión, capacidades, palabras reservadas, sintaxis eliminada | `support/<engine>.json`, parseado por `khipu_engine::lines` | drivers (capacidades), analizador (sintaxis eliminada), SQL generado y perfiles del frontend (reservadas), contexto (línea, revisión) | Ids de línea en `lines.json` (`crates/engine/tests/lines.rs`); un paquete descargado reemplaza una línea solo con una revisión mayor |
| Piso de compatibilidad | `COMPATIBILITY_FLOOR_*` en el `version.rs` de cada driver | el aviso del explorador | Igual al inicio de la primera línea (`the_floor_is_where_the_first_line_starts`) |
| Estado de soporte del fabricante | `tools/support/vendor-support.json` | contexto | `tools/test-dbs/window.mjs` aplica la misma regla de ventana en CI |
| Versiones verificadas | `verified` en `tools/test-dbs/lines.json`, fijadas por digest | contexto («verificada»), la matriz (`sql-engine.yml`), la evidencia | Las imágenes de `e2e.yml`, `resources.yml` y `docker-compose.yml` se comparan con ella (`crates/server-tests`) |
| Cobertura de cada fila S/A/G/D | `tests/sql/coverage.json` | `tools/inventory/coverage.mjs` | Cada test contra servidor real tiene que probar una fila |
| Dependencias | `Cargo.lock`, `app/package-lock.json` | builds | `tools/inventory/dependencies.mjs`: solo crates.io y registry.npmjs.org |

## Fronteras que se comprueban solas

| Regla | Test |
| :--- | :--- |
| El núcleo no nombra ni compara motores | `ningun_modulo_del_nucleo_compara_motores` (`crates/engine/src/lib.rs`) |
| El backend nombra motores solo en su registro | `solo_el_registro_nombra_un_motor_concreto` (`app/src-tauri/src/drivers.rs`) |
| El frontend nombra motores solo en sus perfiles y en el registro de conexiones | `solo el perfil y el registro de conexiones nombran un motor concreto` (`app/src/lib/engines/contract.test.ts`) |
| El frontend nunca deduce una línea ni una versión | `el frontend no deduce linea ni version` (mismo archivo) |
| Un motor nuevo no puede caer en silencio en las pruebas de otro | Cada `match` sobre `Engine` de `crates/server-tests` es exhaustivo |
| Los drivers no comparan versiones por su cuenta | `no_known_consumer_declares_versioned_behavior_by_itself_again` (`crates/engine/tests/lines.rs`) |
| Los paquetes nunca llegan al guard | `k_the_guard_reads_no_line_data` (`app/src-tauri/src/support.rs`) |
| Un solo camino para ejecutar SQL, un dueño por comando | `app/src/lib/workspace/executionSession.test.ts`, `app/src/lib/backend.test.ts` |
| El grafo de dependencias coincide con el permitido | `tools/architecture/graph.mjs --check` |
| Solo versiones publicadas de las dependencias | `tools/inventory/dependencies.mjs` |

## Reglas de la app

1. **Un dueño por cada pieza de estado.** La conexión, el catálogo, la ejecución, las pestañas y el documento del editor viven en lapsos distintos. Un módulo lee el estado de otro mediante su interfaz; no guarda una segunda copia mutable.
2. **Un solo camino para ejecutar SQL.** Editor, historial, tabla y paginación pasan por la misma clasificación, confirmación y ejecución. La UI nunca decide si una sentencia es segura: lo decide el guard del backend.
3. **Las dependencias apuntan en un sentido:** componentes Svelte → casos de uso → stores y contratos del dominio → adaptadores de Tauri y SQL.
4. **Trabajo proporcional a lo visible.** El grid es una ventana virtual; el editor analiza lo que cambia. Abrir pestañas o dejar la app abierta no multiplica listeners, cachés ni consultas.
5. **Los costos opcionales los paga quien los activa.** Sin una extensión activa no se carga su código, no arranca ningún worker y no se consulta ningún store.
6. **Preguntar solo cuando importa.** Una confirmación aparece si algo se pierde sin vuelta, si otra cosa puede dejar de funcionar o si la conexión es de producción. Lo demás se hace directo y, si se puede, se deshace. Una acción pregunta como mucho una vez, y ese aviso (`ConfirmDialog.svelte`) dice todo lo que está en juego.

### Backend (`app/src-tauri/src`)

| Ruta | Qué hace |
| :--- | :--- |
| `lib.rs` | Arma la app y registra los comandos. Nada más. |
| `drivers.rs` | El registro de motores del backend: perfil → `Dialect` → driver. |
| `state.rs` | `AppState`: las conexiones que cada ventana tiene abiertas (`Connections`), un `ActiveConnection` cada una, con su conector, la sesión SQL de cada consola, su catálogo compartido (`Arc<SchemaCatalog>`, que solo se reconstruye cuando cambian los schemas) y las consultas que se pueden cancelar, cada una con el conector donde corre. Cada pedido nombra su conexión (`Wanted`), y `connection_of` lo rechaza si la ventana no la tiene abierta. El agente solo usa la conexión con la que se abrió la ventana. |
| `engine_context.rs` | El contexto de motor de cada conexión, armado una vez al conectar: conexión (se conserva al recargar la misma base, es nueva en cualquier otra), generación, motor, servidor detectado, modo de la sesión, línea efectiva y su revisión, `schemaEpoch`, soporte del fabricante y verificación. El frontend lo recibe de solo lectura. |
| `support.rs` | Paquetes de soporte de versiones (SQL_ENGINE §11): índice y paquetes firmados, instalación atómica, quitar y desactivar, y las líneas activas de cada motor. Red solo cuando el usuario lo pide. |
| `commands/` | Un archivo por dominio (`query`, `catalog`, `connection`, `files`, `results`). Cada comando adapta sus argumentos y llama a lo que ya existe; nunca repite el guard, el catálogo ni los pools. |
| `services/` | Lo que hacen los comandos, sin Tauri: el catálogo del núcleo, los textos de consola, los archivos `.sql`, exportar y editar resultados. |
| `terminal.rs` | La terminal integrada: es dueño de cada PTY y su shell (ver [Terminal integrada](#terminal-integrada)). |

### Frontend (`app/src/lib`)

| Ruta | Qué hace |
| :--- | :--- |
| `workspace/` | La sesión de ejecución (preparar, confirmar, ejecutar, cancelar, registrar), las pestañas de resultados, los cambios del grid, guardar y cerrar consolas, el registro de comandos y los parámetros. |
| `editor/` | Todo lo de CodeMirror: configuración, análisis mientras se escribe, diagnósticos, comandos, autocompletado, contexto del cursor, comentarios, formato. El análisis no depende del DOM. |
| `results/` | El grid: ventana virtual, selección, búsqueda, orden, filtros, portapapeles, tipos de celda y edición. |
| `connections/` | Los errores y la identidad de una conexión, su prueba y el árbol del explorador. |
| `engines/` | El perfil de cada motor y `engineForContext`, que le aplica el modo de la sesión y las reservadas de la línea. |
| `stores/` | Estado compartido, cada uno con un dueño: conexión y catálogo (`connection.ts`), consolas (`queryConsoles.ts`), borradores del grid (`resultEdits.ts`), historial, ajustes. |
| `terminal.ts`, `components/Terminal.svelte`, `components/TerminalSession.svelte` | La terminal (sus sesiones y cada shell con su xterm) y su IPC; se cargan la primera vez que se abre. |

`SqlEditor.svelte` y `Workspace.svelte` solo componen: montan lo que dan estas carpetas y traducen eventos.

### Quién es dueño de cada estado

| Estado | Dueño | Se invalida |
| :--- | :--- | :--- |
| Conexión | `ActiveConnection` en el backend; `stores/connection.ts` en el frontend | Al volver a la lista (`disconnect`) o cerrar la ventana |
| Túneles SSH: los guardados | `stores/sshTunnels.ts`; mientras se edita una conexión, su copia en `connections/tunnelDrafts.svelte.ts` | Al guardar el formulario |
| Túneles SSH: los abiertos | `ActiveConnection.tunnel` en el backend | Con la última conexión que lo usa |
| Motor, versión y modo | `ConnectionEngineContext` | Nunca cambia: reconectar crea una generación nueva |
| Líneas activas y paquetes de soporte | `support.rs` (`Dialect::activate_lines`); `stores/supportPackages.ts` los llama (por ahora sin pantalla) | Al instalar, quitar o desactivar; cada conexión conserva las que tomó al conectar |
| Catálogo | `ActiveConnection.catalog`; `catalogTables` y `databaseExplorer` en el frontend | Cada cambio de esquema sube `schemaEpoch` |
| Caché del análisis | `editor/analysisSession.ts`, una a la vez | Otra generación, `schemaEpoch`, motor o conjunto de tablas que crea el documento; `analyze_sql` rechaza pedidos hechos con otro contexto |
| Consolas y su texto | `stores/queryConsoles.ts` | Al cerrar la consola |
| Grupos de consolas | `stores/consoleMosaic.ts`, por conexión | Al cerrar la consola o juntar su grupo; al montar se acomodan las que ya no existen |
| Grupos del resultado | `Workspace.svelte`, en memoria por consola | Al cerrar sus pestañas, la consola o la app |
| Borradores del grid | `stores/resultEdits.ts` | Al aplicar, revertir o cerrar la pestaña |
| Agente de IA: sesión, capacidad y acciones pendientes | `AppState.agents` en el backend | Con su sesión de terminal |
| Agente de IA: reportes y explicaciones abiertos | `lib/report/surfaces.ts` | Con su pestaña |
| Agente de IA: reportes y explicaciones guardados | `services/artifacts.rs`, en `idw/reports` | Cuando el usuario lo mueve a la papelera |
| Agente de IA: lo que puede hacer sin preguntar (compartir información, modificar datos) | `AppState.agents.permissions`, en `idw/permissions.json` | Cuando el usuario lo quita en Ajustes |
| Terminal: PTY y shell | `AppState.terminals` en el backend; el buffer de la salida es el de xterm | Al cerrar la sesión, `exit` en el shell, cerrar la ventana o salir de la app |

Cada comando del backend tiene un único módulo del frontend que lo invoca, fijado por `app/src/lib/backend.test.ts`: el SQL solo se ejecuta desde `queryExecution.ts` (al que solo llama `workspace/executionSession.ts`). Un comando nuevo entra en esa tabla con su dueño. `app/src-tauri/src/lib.rs` comprueba que lo registrado es exactamente lo que invoca el frontend.

### Recursos

Lo que se repite no deja nada atrás: 300 reconexiones alternando motores, 300 ciclos de abrir, ejecutar y cerrar consolas con cambio de tema, la terminal en el lugar del grid (sin consola, al cambiar de consola, con `Alt+F12` y con varias sesiones), 300 ciclos de abrir y cerrar una sesión (cada shell recogido y el backend de vuelta a sus hilos), reposo con una conexión abierta y con 1, 5 y 10 sesiones, y 50 MB de salida en la terminal más `yes` durante 30 s con la interfaz respondiendo y la memoria acotada. `app/tests/e2e/resources.mjs` lo comprueba con el heap vivo de JavaScript, el backend y el DOM, un job por escenario: en cada PR que toca lo que un escenario ejercita (`tools/ci/areas.json`), y todos cada noche sobre `develop` y en cada release ([tools/bench/README.es.md](../tools/bench/README.es.md#ciclos-de-recursos)).

### Grupos de pestañas en mosaico: consolas y resultado

El editor y el resultado usan el mismo sistema, como los grupos de VS Code dentro de un mosaico tipo i3: cada hoja del árbol (`workspace/mosaic.ts`) es un grupo con su fila de carpetas (`tabs.css`) y debajo la pestaña elegida. Los grupos (`workspace/tabGroups.ts`, sin DOM) dicen en qué grupo vive cada pestaña y cuál se ve; la mecánica común (divisores, arrastrar y soltar, vista previa) es `components/MosaicArea.svelte`. Ninguna hoja suma barras propias: la fila de carpetas de cada grupo la nombra, y la del grupo sin foco va en gris (el acento marca solo el foco).

- **Editor.** Cada grupo tiene sus consolas y archivos, con todo lo de una consola: cambios sin guardar, renombrar, su menú, guardar o descartar al cerrar y un `+` que crea una consola en ese grupo. La consola activa es la elegida del grupo enfocado y las nuevas entran en él. Los grupos se guardan por conexión (`stores/consoleMosaic.ts`). Cada editor va en un bloque con clave por consola: al pasar a otra del grupo, el que se va guarda su texto en la suya.
- **Resultado.** El de abajo es de `resultConsole`: la consola activa si es SQL; con una tabla enfocada, la última SQL que tuvo el foco. Las pestañas de tabla y de datos de la conexión comparten esa fila con los resultados de `resultConsole` y se dividen en grupos igual que ellos; se conservan al cambiar de consola y, sin ninguna, ocupan toda la fila. Ejecutar agrega el resultado al grupo enfocado. La Salida y la Terminal no entran en el mosaico: la Salida es siempre la primera del grupo de arriba a la izquierda y la Terminal la última del de arriba a la derecha; abierta, ocupa todo el resultado debajo de las filas de arriba (tiene sus propias sesiones, `terminalBelowStrips`) y no se vuelve a montar. Los grupos del resultado viven en memoria, por consola, como sus pestañas.
- **Reglas comunes.** Cada pestaña vive en un solo grupo; un grupo sin pestañas se va y su hermano ocupa el lugar; la elegida que se cierra deja su lugar a otra de su grupo. Cada hoja va con posición absoluta en una lista plana con clave por id: reacomodar no vuelve a montar editores ni grids. Las hojas se deslizan solo cuando cambia la forma del árbol, nunca al redimensionar: en WebKitGTK una transición de `left`/`width` al mover un divisor dejaba una franja sin repintar. Las claves del resultado pueden coincidir con ids de consola: toda búsqueda de una hoja se hace dentro de su área.
- **Ratón, como las pestañas del navegador.** Lo tomado se despega y una copia sigue al puntero desde donde se lo agarró (`dragGhost.ts`); al soltar se asienta y, sin destino o con `Esc`, vuelve a su lugar. Una pestaña se saca de su fila al alejarse en vertical o al salir por los lados (`reorderable` con `detach`, `reorder.ts`). Al soltarla: en la fila o el centro de un grupo entra en él; en el tercio de un borde, crea un grupo de ese lado (en un grupo ancho mandan izquierda y derecha; en uno alto, arriba y abajo); pegado al borde exterior, parte el área entera. Lo resaltado es el rectángulo real en el árbol resultante. Los divisores se arrastran o se mueven con las flechas.
- **Una sola barra de desplazamiento.** El desplazamiento es nativo; `scrollbars.ts` dibuja el indicador sobre el panel que está bajo el puntero, con un solo juego de oyentes por ventana. Está oculto, fino o, junto al borde, ancho, y cada paso espera un instante: cruzar un panel no enciende nada. Un panel con partes fijas indica dónde empieza la barra con `--scrollbar-top` y `--scrollbar-left`. La terminal (xterm) conserva la suya, con el mismo aspecto (`styles/scrollbars.css`), donde también están los divisores de paneles (`.panel-divider`).
- **Bordes que se desvanecen.** Donde sigue el contenido, el borde se desvanece en vez de cortarlo. `lib/scrollFade.ts` enmascara las listas (`scrollFade`) y pone velos cortos sobre las superficies grandes (`edgeFade`: cuadrícula, editor, Salida, reportes), sin tocar lo que se desplaza.
- **Como una app, no una página** (`styles/native.css`). Con el ratón no se selecciona nada salvo lo que es texto para leer o copiar: campos, el texto del editor (no sus números de línea), los bloques de SQL, la Salida y los mensajes de un diagnóstico (`.selectable`). La Salida va en una fila por entrada, así que se selecciona de una a otra como texto corrido, con la hora; arriba a la derecha flota copiar las últimas N líneas (20, 50 —por defecto—, 100, otra cantidad o todas; se recuerda, `results/outputCopy.ts`). Mientras se arrastra, nada se selecciona en la ventana (`:root.dragging`). Imágenes y enlaces no se arrastran.
- **Teclado; el foco decide el área.** `Ctrl+Shift+M` abre `TilePicker` con lo que no se ve (en el editor, también una consola nueva): pasa a un grupo nuevo, `Enter` a la derecha y `Shift+Enter` debajo; con `Ctrl`, de toda el área. `Ctrl+Shift+F10` junta el grupo enfocado con su hermano. `Ctrl+Tab` recorre las pestañas del grupo enfocado. `F6` y `Shift+F6` recorren todo lo visible: zonas, grupos y panel del agente (`data-focus-part`). `Ctrl+Shift+PageUp/PageDown` mueve la pestaña en su fila y, desde el borde, al grupo vecino. Si lo que tenía el foco desaparece, `recoverFocus` lo devuelve a la zona. `menuKey.ts` abre con la tecla Menú o `Shift+F10` el mismo menú que el clic derecho. Los saltos directos son `Ctrl+Shift+E` al explorador, `Alt+4` a archivos, `Ctrl+Shift+J` al editor y `Ctrl+Shift+G` a resultados. Como en el navegador, `Ctrl` sostenido con `Tab`, `Tab`… avanza y `Ctrl+Shift+Tab` retrocede: medido con el teclado real en WebKitGTK, Shift+Tab llega con `key` "Unidentified" (se lee su `code`, `eventKey` en `stores/shortcuts.ts`) y sus repeticiones, sin Ctrl ni Shift, así que `keybindings.ts` sigue los modificadores físicos por `code` (valen 3 s sin pulsaciones y se sueltan al perder la ventana). Partir nunca deja un grupo bajo su mínimo en píxeles (`MosaicArea.fits`); en un grupo angosto la fila de pestañas se desplaza, con `»` (`AllTabsButton.svelte`) para la lista completa, y la barra del resultado se compacta (`@container`).

### El túnel SSH

Lo abre `crates/ssh-tunnel`, con `russh`, sin saber de Tauri ni de ningún motor: entra a un servidor o a una cadena de ellos, escucha en `127.0.0.1` y lleva cada conexión hasta la base. Para el driver es un servidor local más; TLS va por dentro, de punta a punta.

- **Vida.** Una `ActiveConnection` guarda su `Tunnel`; las que van por el mismo camino lo comparten. Al soltar la última se cierran la sesión SSH y el puerto. Una sesión cortada se abre de nuevo con la siguiente conexión, y la sentencia que corría lo dice (`query.tunnelCut`): nunca se repite sola.
- **Huella.** Se compara con el `known_hosts` del usuario. Una desconocida falla con la clave que vio; la interfaz pregunta una vez (`connections/hostTrust.ts`), la anota y lo intenta otra vez. Una que cambió se rechaza siempre, con la línea donde está la anterior.
- **«Verificar CA y host».** Los drivers comparan el certificado con el host al que se conectan, así que este modo va por un socket Unix privado y conserva el nombre real. Windows no lo tiene: ahí se rechaza, nunca se relaja.
- **Lo que se guarda.** Los túneles son una lista propia (`stores/sshTunnels.ts`) y un perfil nombra uno, así que varios lo comparten. Contraseñas y frases van al llavero del sistema, nunca a esa lista. `~/.ssh/config` completa lo que el túnel deja vacío; `ProxyCommand` no se ejecuta.
- **Pruebas.** Un servidor SSH dentro de las pruebas del crate, y `crates/server-tests/tests/tunnel.rs` contra el de verdad de `tools/test-dbs`.

### Terminal integrada

Una sesión de la terminal es la shell del usuario o el cliente del motor ya conectado (`psql`, `mysql`). El CLI de un agente de IA y su inicio de sesión corren igual en su propio panel (ver [El agente de IA](#el-agente-de-ia)). Las dos primeras son trabajo propio del usuario, fuera del camino del SQL: no pasan por el guard y solo les llega lo que teclea. La contraseña de la base va solo a la sesión del cliente, en el entorno de ese proceso; la shell y el agente nunca la reciben. Sin contraseña guardada, el cliente la pide en la terminal (`CliClient.ask_password`).

- **Dueño.** `terminal.rs` es dueño de cada PTY y su shell (`portable-pty`); el frontend solo conoce un id, y el id pertenece a la ventana que lo abrió: otra ventana no puede escribirle, cambiarle el tamaño, confirmarle salida ni cerrarla. Comandos: `create_terminal`, `write_terminal`, `resize_terminal`, `ack_terminal`, `close_terminal`. La salida viaja en bytes por un `Channel` y el código de salida por otro; xterm decodifica el UTF-8 de forma incremental, así que un carácter partido entre dos lecturas llega entero.
- **Ciclo de vida.** Cada terminal tiene dos hilos dormidos en llamadas bloqueantes, sin sondeos: el lector (`read` → salida) y el que espera (`wait` → quita la sesión → salida del shell). Esperar aparte de leer recoge siempre el shell, aunque un proceso separado deje el PTY abierto o ConPTY no dé fin de lectura. Cerrar manda primero `SIGHUP` (en Windows, `TerminateProcess`), espera hasta 500 ms y solo después suelta el PTY: al soltarse, el writer de portable-pty manda un salto de línea y un EOF, que ejecutarían lo que quedó escrito en el prompt. Una ventana destruida cierra sus terminales; `RunEvent::Exit` las cierra todas, porque con `panic = "abort"` no corre ningún `Drop` del estado. El shell es líder de sesión y el cuelgue llega a sus trabajos; lo que el usuario separó a propósito (`nohup`, `disown`, `setsid`) sobrevive. portable-pty cierra en el hijo los descriptores heredados: el shell no recibe los sockets de base de datos de Rowly.
- **Control de flujo.** El frontend confirma lo que xterm ya procesó de a 64 KiB; el lector se detiene con 1 MiB sin confirmar, el PTY se llena y el kernel frena al programa que escribe. Sin esto, `yes` hacía crecer el backend unos 80 MB/s y, al pasar xterm de 50 MB pendientes, la terminal quedaba parada para siempre.
- **Shell y entorno.** Linux y macOS: `$SHELL` si es ejecutable, si no el de passwd, si no `/bin/sh`, como shell de login. Windows: `pwsh.exe`, si no `powershell.exe` (los dos con `-NoLogo`), si no `%ComSpec%`. El entorno es el de la app más `TERM=xterm-256color` y `COLORTERM=truecolor`; `WEBKIT_DISABLE_DMABUF_RENDERER` se quita solo si la puso Rowly. Dentro de una AppImage, AppRun apunta `PYTHONHOME`, `LD_LIBRARY_PATH`, `GTK_PATH`, `PATH`… a la carpeta montada de la app (con eso `python3` no arrancaba): de cada variable se quitan esas entradas y, si no queda ninguna, la variable. Arranca en la carpeta SQL del perfil o en `HOME`.
- **Una sola fila con los resultados.** La terminal es de la ventana, no de una consola, y comparte la fila de abajo con los datos: Salida, los resultados, las terminales abiertas y un `+` que abre el cliente del motor o uno de los shells instalados (`terminal_shells`: bash, zsh, fish y nu, o pwsh, powershell y cmd en Windows; primero el del usuario). La interfaz envía solo el nombre y el backend acepta únicamente los de esa lista. Elegir una terminal tapa el panel inferior; los datos quedan montados debajo y al volver están tal como se dejaron (grupos, pestaña elegida, scroll). Con una terminal a la vista, su fila muestra primero las pestañas del resultado (`StripTab.svelte`), y `Alt+F12` alterna entre los dos. Sigue a la vista al cambiar de consola y funciona sin ninguna abierta; ejecutar desde el editor vuelve a los datos. Las sesiones se renombran con doble clic, `F2` o `Ctrl+Shift+R` y `×` cierra solo esa; cerrar la última vuelve a los datos. Un cliente de la base que falla al conectar conserva su pestaña, para poder leer el motivo. Con el foco dentro, `TERMINAL_COMMANDS` limita lo que recibe Rowly. `Ctrl+Shift+J` devuelve el foco al editor y `Alt+F12` oculta la terminal. El [mapa de atajos](specs/atajos-de-teclado.md) enumera las teclas de sesión y las combinaciones que conserva la shell. Están apiladas en el mismo lugar y solo cambia cuál se ve (`visibility`), así que cambiar de sesión no re-mide ni re-pinta xterm. `Terminal.svelte` (y con él xterm) se carga la primera vez que se abre, así que el arranque no lo lleva ni se crea un shell. Cada sesión (`TerminalSession.svelte`) es un shell con su xterm; las ocultas siguen vivas, sin timers. Ningún store guarda la salida: el buffer es el de xterm, con 5000 líneas de scrollback (unos 7 MB llenas a 120 columnas); los colores salen de `editorPalette`, el cursor no parpadea y el cambio de tamaño llega al backend solo si cambian columnas o filas.

Las sesiones de terminal usan los mismos `TabGroups` y `MosaicArea` que las consolas: cada grupo conserva su selección y solo el enfocado recibe el teclado. `Terminal.svelte` mantiene una lista estable de sesiones, ordenada por sus IDs inmutables; `sessionMount.ts` traslada su DOM al cuerpo del grupo sin remontar xterm ni reiniciar el PTY. El cierre reduce el espacio de la pestaña antes de liberar la sesión. Ctrl+Shift+M separa, Ctrl+Shift+F10 reúne y Ctrl+Tab recorre el grupo enfocado.

### El agente de IA

El agente es el CLI oficial (Claude Code o Codex) en una sesión de la terminal. Rowly no tiene chat, modelo ni proveedor propios: es el servidor MCP con el que habla el CLI, y el trabajo aparece en las pestañas de Rowly.

- **Sesión.** `services/agent_bridge.rs` es dueño de cada sesión: un servidor MCP (HTTP con streaming, `rmcp`) en `127.0.0.1` con un puerto que elige el sistema, y una capacidad aleatoria de 256 bits. El CLI la recibe en `ROWLY_AGENT_TOKEN`; los argumentos solo nombran la variable y Rowly guarda su huella. Se rechazan las peticiones con `Origin`, con otro `Host` o con otra capacidad. Sin sesiones no hay listener, tareas ni canales. La sesión termina con su terminal (el CLI sale, se cierra la pestaña o la ventana, se sale de la app): la capacidad deja de servir y lo pendiente se resuelve.
- **Ventana y conexión.** Rust ata la sesión a la ventana que la abrió, y cada acción a las conexiones abiertas en ella en ese momento. En un espacio con varias conexiones cada llamada nombra la suya con `connection` (`state::WindowConnections::target`): sin ella la respuesta es `which_connection`, y la consola con el foco nunca decide. Una pestaña o un reporte conservan la conexión con la que trabajan (`lib/agent/target.ts`), y el agente no abre una sin conectar. Una acción va a esa ventana por un `Channel` y espera una sola respuesta (`complete_agent_request`); la tardía, la repetida, la ajena o la de una conexión que se cerró o cambió se descarta. Las confirmaciones muestran la conexión sobre la que actúan.
- **Qué puede hacer el CLI.** `services/agent_launch.rs` lo arranca en una carpeta vacía de la app, sin shell, archivos ni red propios: Claude Code con `--tools ""` y `--strict-mcp-config`; Codex con esas funciones apagadas, sandbox de solo lectura y los demás servidores MCP del usuario desactivados. Los permisos son de Rowly, no del CLI. El programa se busca con el PATH de la shell de inicio del usuario, porque una app abierta desde el escritorio no lo hereda. Su estado es lo que dice su propio comando (`claude auth status`, `codex login status`): Rowly nunca lee sus credenciales.
- **Archivos del espacio.** `list_files`, `read_file` y `propose_file` (`services/agent_files.rs`) alcanzan solo los `.sql` de la carpeta abierta en el espacio, que la ventana le dice a Rust (`set_window_folder`). Las rutas son relativas y se comprueban en disco: nada que suba, sea absoluto u oculto, o siga un enlace hacia fuera. Necesita el permiso de compartir información. Una propuesta se abre en una pestaña, sin guardar: nada se escribe hasta que el usuario guarde, y una pestaña con cambios sin guardar no se pisa. Los archivos de más de 256 KB se rechazan; `idw/audit.jsonl` guarda tamaños, nunca rutas ni contenido.
- **Herramientas.** `services/agent_tools.rs` las lista: nombre, esquema y validación estricta. Las que tocan la interfaz son acciones de `app/src/lib/agent/actions.ts`, se comprueban otra vez contra el estado de la ventana y llaman al caso de uso que ya posee la operación. Los errores llevan un código estable y si vale la pena repetir. Una acción nunca le quita el foco a la terminal, y el SQL que un agente escribe en una consola es una edición que el usuario puede deshacer.
- **Su panel.** `AgentPanel.svelte` es una tarjeta del área de trabajo, a la derecha, abajo o a la izquierda; el lado y el tamaño se conservan (`stores/agentPanel.ts`) y, mientras el usuario no elija, en una ventana angosta va abajo. Lo muestra el botón de la barra de título o `Ctrl+Shift+A`, y ocultarlo no detiene al agente. `AgentChooser.svelte` muestra el estado real de cada CLI, y elegir uno hace lo que falta (`lib/agent/tasks.ts`): abrirlo, iniciar sesión con su propio comando, o dejar escrito en una terminal el instalador oficial o `doctor`. Rowly nunca pulsa Enter en esos.
- **Ejecutar SQL.** `run_query` (`services/agent_query.rs`) pasa por el mismo servicio que el editor, `services/query_execution.rs`; el origen cambia la política, no el camino. Decide el motor (`proposed_sql.rs`): una sola sentencia, sus valores `:nombre` escritos como literales con tipo, y es lectura o modificación. Corre en una conexión propia que se cierra al terminar: ni ve ni toca la sesión de la consola. Una lectura corre en una transacción de solo lectura que siempre se deshace; si por dentro llama a una función que escribe, falla y se pide como modificación. Los límites están en un solo lugar (`AGENT_LIMITS`): 30 segundos, 500 filas, 4 MB. Una lectura no abre nada en la ventana: es para el agente, y lo que el usuario debe ver llega con `show_data` o en un reporte. Una modificación aprobada muestra su resultado en una consola; paginarlo, ordenarlo, contarlo o exportarlo después corre igual (`isolated`), nunca en la sesión de la consola.
- **Modificar datos.** Hay dos permisos, que se piden una sola vez, valen para todos los agentes y se cambian en Ajustes: compartir información y modificar datos. El segundo cubre lo corriente (`ordinary_change`); lo que elimina o vacía, y todo lo que modifica producción, se pregunta siempre. Esa aprobación es un ticket que crea y guarda Rust: lleva la huella del SQL exacto, la ventana, la generación de la conexión y los límites, dura dos minutos y se gasta al usarla. Ni el agente ni la ventana la ven. El diálogo dice a cuántas filas alcanza, si se puede contar. El desenlace llega siempre a la Salida, aunque la sesión se cierre; si la conexión se rompe tras enviarla, se dice que no se sabe.
- **Enviar filas.** El agente recibe columnas, tipos y conteos. Las filas solo salen con el permiso de compartir información (`services/agent_privacy.rs`). Como mucho 100 filas y 64 KB cada vez. De un error de la base el agente recibe el código, una explicación de Rowly y los nombres que él había escrito: el texto del servidor puede citar valores de las filas. `idw/audit.jsonl`, en la carpeta de datos de la app, registra qué se pidió y qué se decidió, sin SQL ni valores.
- **Reportes y explicaciones.** `create_report` y `create_explanation` mandan una definición, nunca código: `services/report_schema.json` es a la vez el esquema de la herramienta y lo que comprueba `validate.ts`, entero y antes de que cambie nada a la vista. `lib/report/surfaces.ts` es dueño de los abiertos: definición, revisión, valores de los parámetros, datos e historial. Cada dataset es un `SELECT` que ejecuta Rowly por el mismo servicio, siempre como lectura aislada (`services/report_query.rs`), así que cambiar el mes o la ciudad no llama al agente. Lo que se ve cambia solo cuando la carga termina entera; si falla o se detiene, quedan los datos anteriores con un aviso. `update_report` parte de una revisión y aplica todas sus operaciones o ninguna; deshacer vuelve con los datos ya leídos. El agente recibe conteos, nunca filas ni un valor que el usuario eligió de la base. La conclusión del agente (`finding`) y las notas de su criterio van bajo el título y en lo exportado; la conclusión queda atada a los valores de los filtros con que se escribió: con otros se oculta, y desaparece si cambia un dataset. Un nombre conserva su color en todos los gráficos (`tones.ts`). Tocar un valor aplica el filtro que lo ofrece o, si no hay ninguno, escribe una referencia en la terminal del agente. Un reporte abierto dura lo que su pestaña; lo que permanece es lo que el usuario guarda.
- **Reportes guardados.** `services/artifacts.rs` es dueño de `idw/reports`: una carpeta por reporte, un archivo por versión que nunca se reescribe y un manifest que se puede rehacer a partir de ellos. Una versión guarda la definición y lo elegido, nunca filas: al abrirla se vuelve a leer la base. Guardar indica la versión de la que parte, así que dos ventanas no se pisan. Cada ejecución y cada exportación queda anotada al lado, solo con conteos.
- **Exportación.** `lib/report/export.ts` convierte lo que se ve en una sola página estática: todo texto escapado, todo dibujo como imagen, sin scripts y con una CSP que bloquea la red. El archivo HTML y el diálogo de impresión del sistema (que también guarda PDF) usan esa misma página.
- **Dibujos.** El modelo nunca escribe scripts, y marcado solo en un `drawing`: SVG reescrito desde una lista permitida (`lib/report/drawing.ts`), con los colores del tema, dentro de un `iframe` con `sandbox` vacío y su propia CSP. Los gráficos pasan por un solo adaptador a Apache ECharts (`lib/report/chart.ts`), que se carga con el primero.
- **Textos de un reporte.** Presentan y no explican: título y `subtitle`, un título por sección con un `caption` opcional, y `notes` al pie. `finding` se reserva para un juicio que el usuario pidió. Los límites para el agente (`assertTexts` en `validate.ts`) son más cortos que los del esquema, que también lee los reportes guardados antes.
- **Actuar sobre una sección.** Cada pieza tiene un botón para preguntar al agente por ella y otro para dibujarla con otro gráfico. `lib/report/swap.ts` ofrece solo lo que sus datos permiten; el cambio no consulta nada, no llama al agente y se puede deshacer.
- **Elegir gráficos.** El agente nombra uno de 46 tipos y qué columna cumple cada papel, nunca opciones de ECharts. `lib/report/charts/catalog.ts` guarda qué responde, qué necesita y qué límites tiene cada tipo; `guide.ts` relaciona un tema (ventas, asistencia, inventario...) con sus preguntas habituales y los gráficos que las responden. `get_chart_catalog` entrega ambos, y el validador lee el mismo catálogo. `lib/report/layout.ts` coloca las piezas en 12 columnas, en el orden del agente, que puede pedir un ancho, nunca una posición.
- **Cambios a la vista.** `begin_update` dice qué piezas van a cambiar antes de que el agente trabaje en ellas: el indicador de carga cubre esas piezas, guarda el lugar de una nueva, o cubre la página si no se nombra ninguna. No cambia nada, se quita solo si el agente se detiene, y Escape lo cancela.
- **Manejar la app.** `lib/agent/appActions.ts` da al agente los comandos del registro de teclado y los ajustes, con `list_app_actions`, `run_app_action`, `open_settings` y `change_setting`. No guarda estado: cada cosa se lee y se cambia en su dueño. Lo que exige una decisión abre su diálogo y espera al usuario; lo que envía cambios a la base queda en manos del usuario (`user_only`).
- **Trabajar con las filas.** `show_data` ejecuta una lectura en Rust y transforma la grilla que se ve: la pestaña de una tabla pasa a ser de datos sin cambiar de lugar (`turnIntoData`; vuelve a ser tabla al reabrir la app), y solo `newTab` abre otra. Cada llamada es un paso de `lib/data/liveData.ts` al que el usuario puede volver. Mientras corre la lectura, la grilla se atenúa bajo un cargador y el paso ya figura en el recorrido (`AgentEvent::Reading`). Después `lib/data/transition.ts` compara los dos resultados y `lib/data/motion.ts` decide cómo mostrarlo por lo que cambió, nunca por lo que diga el agente: si al menos la mitad de las filas a la vista ya estaba, las que salen se desvanecen y el resto viaja a su sitio; una columna que se mueve, entra o sale hace que las demás le den paso; las filas y las columnas que cambian a la vez se mueven unas después de otras; un orden nuevo cuyas filas casi no se veían no se sigue; y si casi todo es otro, las filas nuevas reemplazan al cargador sin más. Ordenar, filtrar y recargar a mano pasan por lo mismo. `lib/results/gridStage.ts` mueve tiras copiadas de lo que se ve sobre un cuerpo que ya cambió, así que cualquier tecla o clic la termina, y nada se mueve con movimiento reducido. Las columnas nuevas quedan señaladas hasta el paso siguiente. `mark_rows` resalta las filas que cumplen una condición: la base la evalúa sobre la consulta de la grilla y `lib/data/liveSql.ts` encuentra esas filas por su clave. El agente recibe conteos, nunca filas. No hay un modo que activar: las instrucciones del servidor le dicen al agente que elija entre un reporte y las filas, y que pregunte cuando el pedido es ambiguo, con la herramienta de preguntas de su CLI (la única integrada que conserva).
- **Cambiar filas.** `propose_changes` agrega, edita o borra filas en un borrador que vive en el mismo store que las ediciones del usuario, así que deshacer y validar es lo mismo; las llamadas se acumulan. Los valores nuevos de filas guardadas se calculan con un `SELECT`. No escribe nada. Un borrador del agente siempre pasa por una confirmación, con su conexión, su entorno y el SQL a un clic, antes de aplicarse, sea o no producción, y solo lo aplica el usuario. La llamada espera esa decisión y se la dice al agente, pero termina en cuanto el usuario escribe en su terminal, para no retener la conversación. Las partes de un mismo pedido van con `more`, y el usuario decide una sola vez. Si la base rechaza el borrador, la llamada responde con ese error y el borrador sigue. El agente solo puede quitar lo que él puso en el borrador: lo que el usuario agregó o corrigió se queda. `focus` nombra la columna de la que trata el paso, y la grilla la deja a la vista. Deshacer y rehacer un borrador conserva su autor, así que se revisa igual, y la respuesta tras guardar dice cuántas filas había cambiado el usuario. Si el usuario volvió a otro paso, el siguiente `show_data` responde `grid_moved` en vez de partir de filas que ya no ve. `run_query` responde `preview_first` a un `UPDATE` o `DELETE` que se podía mostrar así.
- **Enseñar.** `get_app_guide` (`lib/agent/guide.ts`) dice cómo se hace cada cosa a mano, con los nombres de los botones y los atajos de esa ventana. Las instrucciones le piden al agente usarla con quien está perdido, o pide algo imposible o poco sensato.
- **Qué ve.** `lib/agent/context.ts`: el nombre de la conexión, su entorno, motor y base, las tablas visibles, las pestañas abiertas y el SQL de la consola activa. Nunca filas, comentarios, servidor, usuario, rutas de archivos, filtros, historial ni el SQL de otras consolas.

La app tiene una CSP estricta (`tauri.conf.json`): solo sus propios scripts, ningún origen remoto. Los estilos admiten los que van en línea, que necesitan Svelte, CodeMirror y xterm. `tauri dev` carga la página desde Vite, sin ella.

Comprobado con Claude Code 2.1.357 y Codex 0.180.0.

## `khipu-lsp`

`crates/engine-lsp` es un **esqueleto**: responde a `initialize` y `shutdown`, no anuncia capacidades y devuelve una lista de completado vacía. Todavía no llama al núcleo (solo depende del crate). El núcleo está hecho para correr fuera de la app, pero hoy no hay un servidor de lenguaje que funcione.

## Los grafos de este repositorio

- **El grafo de arquitectura de arriba** es el canónico: generado desde el código, comprobado en CI, con la parte semántica (dominios, flechas permitidas, anclas del flujo SQL) en `tools/architecture/model.json`. Cambia el modelo cuando cambie el diseño; nunca edites los bloques generados.
- **`graphify-out/`** es un grafo fino de símbolos (miles de nodos) para explorar el código: `graphify query "<pregunta>"`, `graphify path "A" "B"`. No se versiona: constrúyelo con `graphify update .` (AST, sin LLM para el código) o toma el artefacto del workflow `Graph`. No es evidencia de CI: la herramienta no forma parte del build, sus aristas de llamada se resuelven por nombre, así que te llevan al código pero no demuestran una dependencia (un grafo anterior a esta reorganización mostraba `driver-postgres → driver-mysql`, que ningún código hace), no ve archivos de datos ni el flujo en ejecución, y su frescura es el commit que registra (`built_at_commit`). Úsalo para encontrar código; usa este documento y su grafo generado para conocer las reglas.
- **`docs/map/FEATURES.md` y `tools/orient/`** responden lo que pide una tarea: dónde vive esto y qué lo protege. El catálogo es la clave `features` de `model.json`, FEATURES.md se genera de él y `node tools/orient/orient.mjs "<tarea>"` convierte la descripción de una tarea en una tarjeta pequeña ([tools/orient/README.es.md](../tools/orient/README.es.md)). Graphify es un extra opcional de eso, no su fuente.

## Límites conocidos

Lo que la arquitectura todavía no decide. Cada uno es un hueco deliberado, no una invitación a rodearlo:

- **Motores embebidos.** `ConnectionConfig` (`crates/driver-core`) supone un servidor de red: host, puerto, usuario, contraseña y TLS. Lo mismo el formulario de conexión, los perfiles guardados y `TlsStatus`. Un motor sin proceso servidor (SQLite) necesita una decisión de arquitectura antes de su driver; ver [ENGINE_GUIDE.es.md](../ENGINE_GUIDE.es.md#motores-embebidos).
- **`Capability` es un enum cerrado** (`crates/engine/src/lines.rs`): una capacidad nueva del catálogo es un cambio del núcleo.
- **Código de mecanismo con nombre de motor.** Algunas funciones compartidas de `diagnostics.rs` y `execution_guard.rs` se llaman `mysql_*` / `postgres_*`; se activan por mecanismo (`RoutineBodies::Block`, `Quoted`, `select_into_variable_lists`), no por motor. Un tercer motor con otro mecanismo añade una variante, no una rama.
- **Las palabras reservadas base** viven en una lista compartida de `crates/engine/src/editing.rs` y en cada perfil de TypeScript; entre ellas solo se comparten los datos de línea.
