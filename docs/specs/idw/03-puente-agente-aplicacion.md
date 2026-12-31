# Puente entre agente y aplicación

## Propósito

Especificar cómo el CLI oficial del usuario se conecta a Rowly DB, cómo se vincula una sesión a una ventana y cómo se revocan sus capacidades.

## Alcance

Este spec cubre el proceso de agente, el transporte MCP local, la autenticación por capacidad efímera, el vínculo con ventana y conexión, el `Channel` de Tauri y el ciclo de vida. No cubre el contenido de las acciones ni la política SQL.

## Base verificada

- La terminal actual solo inicia un shell o un cliente de base en `app/src-tauri/src/terminal.rs:185-237` y `app/src-tauri/src/terminal.rs:477-523`.
- La preparación del proceso parte del entorno de la aplicación en `app/src-tauri/src/terminal.rs:252-286`.
- La salida y el cierre de terminal ya usan dos `Channel` en `app/src-tauri/src/terminal.rs:477-520`.
- Cada terminal pertenece a una ventana y se cierra con ella en `app/src-tauri/src/terminal.rs:456-475`.
- El cierre de ventana elimina su conexión y sus terminales en `app/src-tauri/src/lib.rs:46-59`.

## Contrato

- Rowly DB inicia únicamente un CLI oficial instalado por el usuario.
- El CLI usa su autenticación oficial. Rowly DB no lee, copia, convierte ni persiste tokens del proveedor.
- La sesión de agente es un tipo explícito. No se inyecta la capacidad MCP en un shell general ni en una terminal de cliente SQL.
- Cada sesión queda ligada en Rust a la ventana que la creó. La herramienta MCP no puede elegir otra ventana.
- Cada solicitud que depende de una conexión queda ligada a su ID estable y a su generación actual.
- La capacidad MCP es aleatoria, exclusiva de una sesión, no persistente y revocable.
- La capacidad no aparece en argumentos, logs, mensajes de error ni resultados de herramientas.
- Cerrar el CLI, la terminal, la ventana, la conexión o la aplicación revoca la capacidad y resuelve las solicitudes pendientes con error.
- El agente no recibe contraseñas de base, credenciales del sistema ni handles internos de Tauri.

## Diseño

### Inicio de sesión

1. La ventana solicita una sesión de agente dedicada.
2. Rust captura la etiqueta de ventana y, si existe, el perfil y la generación de conexión.
3. El broker crea un ID interno, una capacidad aleatoria, un puerto local aleatorio y un `Channel` para la sesión.
4. Rowly DB inicia `claude` o `codex` con configuración MCP temporal.
5. La URL y la capacidad se entregan al proceso mediante configuración y variables de entorno específicas de esa sesión.
6. El broker espera el handshake antes de mostrar la sesión como disponible.

**No verificado:** flags de arranque, versiones mínimas y estabilidad futura de la configuración temporal de cada CLI. F0 debe fijar una matriz soportada y un smoke test por CLI.

### Transporte de F0

- HTTP MCP escucha en `127.0.0.1` con puerto asignado por el sistema.
- Cada solicitud exige la capacidad de la sesión.
- No se habilita CORS ni escucha en interfaces externas.
- Se valida método, tipo de contenido, tamaño, esquema y timeout antes de crear una solicitud interna.
- El listener vive solo mientras exista al menos una sesión que lo necesite.

El transporte posterior a F0 queda abierto. Un proxy local por proceso puede reducir la superficie de red, pero debe conservar soporte en Linux, macOS y Windows.

### Enrutamiento a la ventana

El broker crea una solicitud con ID de correlación, nombre de acción, argumentos ya validados, sesión, ventana y generación. El `Channel` de la sesión la entrega al registro frontend. El frontend ejecuta el caso de uso y responde mediante un único comando IPC de finalización. Rust acepta solo una respuesta para una solicitud pendiente de esa misma sesión.

No se usa un evento global. Una ventana no puede suscribirse al canal de otra.

### Ciclo de vida

Los estados mínimos son `starting`, `ready`, `closing` y `closed`. Cada solicitud está en `pending`, `completed`, `cancelled`, `timedOut` o `failed`. Los estados terminales no aceptan nuevas transiciones.

La revocación realiza estas acciones:

- Invalida la capacidad.
- Rechaza solicitudes nuevas.
- Cancela o marca como fallidas las solicitudes pendientes.
- Cierra el `Channel`.
- Detiene el proceso cuando el cierre fue iniciado por Rowly DB.
- Libera el registro de sesión aunque el proceso no termine correctamente.

## Casos de error

- CLI ausente, versión no soportada o login faltante.
- Puerto local no disponible.
- Capacidad ausente, incorrecta, expirada o revocada.
- Handshake incompatible con la versión MCP soportada.
- Solicitud duplicada, tardía o con cuerpo excesivo.
- Ventana destruida o conexión reconectada durante una acción.
- Proceso que termina sin cerrar el transporte.
- Frontend que no responde antes del timeout.

Todos los fallos cierran solo la sesión afectada. Los mensajes visibles pasan por i18n y no incluyen secretos.

## Pruebas

- Cliente MCP falso para CI, sin login ni red del proveedor.
- Capacidad A no opera la ventana B.
- Una capacidad revocada no puede reutilizarse.
- El cierre del proceso y de la ventana revoca solicitudes pendientes.
- Una reconexión invalida acciones creadas con la generación anterior.
- Solicitudes duplicadas y respuestas tardías se ignoran.
- La capacidad no aparece en argv, logs ni resultados.
- El proceso de agente no recibe la contraseña usada por una terminal de base.
- Smoke manual versionado para Claude y Codex.

## Ficheros del repositorio que toca

- `app/src-tauri/src/terminal.rs`.
- `app/src-tauri/src/state.rs`.
- `app/src-tauri/src/lib.rs`.
- Nuevos `app/src-tauri/src/services/agent_bridge.rs` y `commands/agent.rs`.
- Nuevos `app/src/lib/agent/bridge.ts` y sus pruebas.
- `app/src/lib/backend.test.ts`.
- `app/src-tauri/capabilities/` y `app/src-tauri/tauri.conf.json` si F1 separa capacidades o activa CSP.
- `Cargo.toml`, `Cargo.lock`, `app/src-tauri/Cargo.toml` y el stack generado.

## Specs relacionados

- [Arquitectura](02-arquitectura.md).
- [Acciones y contexto](04-acciones-y-contexto.md).
- [Privacidad y salida de datos](06-privacidad-y-salida-de-datos.md).
