# Seguridad SQL

## Propósito

Definir un único flujo de propuesta, clasificación, aprobación y ejecución para SQL solicitado por el agente.

## Alcance

Este spec cubre lecturas, modificaciones, scripts, parámetros, tickets de aprobación, límites, cancelación y timeout. La decisión de enviar filas al proveedor se cubre en [privacidad y salida de datos](06-privacidad-y-salida-de-datos.md).

## Base verificada

- El backend clasifica antes de ejecutar en `app/src-tauri/src/commands/query.rs:135-164`.
- `confirmed_statement` contiene una clasificación, no el SQL exacto ni su hash, en `app/src-tauri/src/commands/query.rs:91-99` y `app/src-tauri/src/commands/query.rs:148-153`.
- El límite actual es 500 filas por defecto y 10 000 como máximo en `app/src-tauri/src/commands/query.rs:14-19`.
- La ejecución llama al conector directamente desde el comando en `app/src-tauri/src/commands/query.rs:206-223`.
- El guard actual confirma toda escritura solo en producción. Fuera de producción, una escritura con condición puede resultar no destructiva, según `crates/engine/src/execution_guard.rs:130-149`, `crates/engine/src/execution_guard.rs:905-959` y su prueba en `crates/engine/src/execution_guard.rs:1366-1369`.
- El diálogo actual recibe conteo y entorno, pero no SQL exacto, en `app/src/lib/components/ExecutionGuard.svelte:7-14` y `app/src/lib/components/ExecutionGuard.svelte:63-76`.
- El frontend tiene un único flujo de ejecución en `app/src/lib/workspace/executionSession.ts:1-15` y `app/src/lib/queryExecution.ts:17-36`.
- Los parámetros actuales pueden aceptar expresiones SQL en `app/src/lib/workspace/parameters.ts:155-169` y `app/src/lib/workspace/parameters.ts:235-248`.

## Contrato

- El backend es la única autoridad para clasificar SQL.
- Una lectura que el guard de agente clasifique como no modificadora se ejecuta sin confirmación.
- Modificar datos requiere un permiso, que se pide una vez y se quita en Ajustes. Cubre lo corriente. Eliminar, vaciar, modificar sin `WHERE`, lo que no se sabe qué hace y todo cambio en producción se confirman siempre.
- El entorno de conexión puede aumentar controles. Nunca reduce la política del agente.
- El agente no puede enviar `confirmed_statement`, un booleano de confirmación ni un ticket canjeable.
- La aprobación se liga al SQL exacto, a la sesión, a la ventana, a la conexión, a su generación, a los límites y a la política de salida mostrada.
- El ticket es de un solo uso, expira y solo la UI de la ventana vinculada puede canjearlo.
- El comando Tauri manual y MCP llaman al mismo servicio Rust de ejecución.
- Cada SQL final, incluida la sustitución de parámetros y cualquier reescritura, vuelve a pasar por el guard antes de llegar al driver.
- Una lectura sin permiso de compartir puede ejecutarse y mostrarse localmente. MCP recibe cero filas.

## Diseño

### Servicio único

La lógica de `commands/query.rs` se extrae a `services/query_execution.rs`. Los comandos Tauri adaptan argumentos. El broker MCP adapta herramientas. Ninguno repite clasificación, conexión, paginación, cancelación ni preparación del driver.

El servicio acepta un origen `manual` o `agent`, pero no crea dos caminos. El origen selecciona una política más estricta para el agente: cualquier sentencia que no sea de solo lectura exige el permiso de modificar datos o una aprobación.

### Herramientas

`propose_query` no existe como herramienta aparte: `create_console` con su SQL hace lo mismo y no ejecuta.

`run_query` recibe SQL, parámetros tipados, límites solicitados y una referencia de sesión. El backend limita los valores solicitados antes de clasificar.

### Flujo de lectura

1. Se valida sesión, ventana y generación.
2. Se materializan solo literales tipados.
3. El guard clasifica el SQL final.
4. Si es lectura, se ejecuta con timeout, cancelación, límite de filas y límite de bytes.
5. El resultado local sigue el flujo normal del workspace.
6. La respuesta MCP aplica la política de salida de datos.

### Flujo de modificación

1. Se realizan las validaciones y la clasificación.
2. Rust crea una solicitud pendiente y muestra el diálogo en la ventana vinculada.
3. El diálogo muestra alcance, conexión, entorno y SQL exacto. El plazo aparece en los últimos 30 segundos.
4. Si el usuario cancela, la solicitud termina sin ejecutar.
5. Si confirma, Rust crea y canjea una aprobación de un solo uso contra la solicitud guardada.
6. El servicio vuelve a validar contexto, ticket y SQL antes de ejecutar.

El diálogo sigue las pantallas `write` y `expired` de la maqueta. La clase de operación se lee en el SQL a la vista. El foco inicial está en Cancelar.

El agente espera el resultado de la misma llamada o recibe un estado estructurado. Nunca recibe el secreto de aprobación.

### Ticket exacto

El ticket liga como mínimo:

- ID aleatorio y estado de uso.
- Hash del texto exacto que ejecutará el servicio.
- Sesión de agente y solicitud MCP.
- Etiqueta de ventana capturada por Rust.
- Perfil, conexión y generación.
- Clasificación y secuencia completa si es un script.
- Parámetros ya materializados.
- Timeout, límites de filas y bytes.
- Alcance de datos autorizado para la respuesta.
- Fecha de creación y caducidad.

El hash cubre los bytes después de la única normalización que aplique el ejecutor. El texto almacenado y el texto ejecutado deben coincidir. Cualquier cambio que altere los bytes ejecutados, los parámetros o los límites invalida la aprobación.

### Scripts

Un script se aprueba como una secuencia ordenada. El ticket cubre el texto completo y cada sentencia clasificada. Si cualquier sentencia cambia o el contexto caduca, no se ejecuta ninguna sentencia pendiente con la aprobación anterior.

### Parámetros

Los parámetros del agente y de los reportes usan tipos cerrados: texto, entero, decimal, booleano, fecha, hora, fecha y hora, y nulo. La app genera el literal con las reglas del motor. No se aceptan funciones, palabras clave, fragmentos SQL ni expresiones como valor.

### Límites y cancelación

Toda ejecución de agente tiene límites finitos de tiempo, filas y bytes. Los valores exactos están **Abiertos** y deben fijarse antes de F2. Alcanzar un límite produce un resultado truncado o cancelado explícito. El timeout debe activar la cancelación real del driver cuando esté disponible y no limitarse a dejar de esperar la respuesta.

## Casos de error

- SQL vacío, múltiple cuando se esperaba una sentencia o no analizable.
- Ticket usado, vencido, alterado o de otra sesión, ventana o generación.
- SQL, parámetros o límites distintos de lo aprobado.
- Desconexión o cambio de modo de sesión durante la espera.
- Timeout, cancelación fallida o driver que no termina.
- Resultado que supera filas o bytes permitidos.
- Parámetro no tipado o expresión SQL presentada como valor.
- Reescritura de paginación que no supera la segunda clasificación.

Los errores de base se muestran localmente. La respuesta MCP se normaliza para no filtrar valores no autorizados.

## Pruebas

- Lecturas representativas de cada motor se ejecutan sin confirmación.
- `INSERT`, `UPDATE`, `DELETE`, DDL y cambios de parámetros de la base piden confirmación en local, desarrollo y producción.
- SQL modificado, replay, expiración, otra ventana y reconexión invalidan el ticket.
- El agente no puede fabricar ni canjear una aprobación.
- Scripts alterados no reutilizan una aprobación parcial.
- Parámetros solo producen literales tipados.
- Timeout y cancelación se prueban bajo carga en MySQL, MariaDB y PostgreSQL.
- Límites de filas y bytes se aplican antes de serializar la respuesta MCP.
- Sin consentimiento se ejecuta la lectura, se muestra localmente y salen cero filas.
- `app/src/lib/workspace/executionSession.test.ts` sigue probando el único camino de ejecución.

## Ficheros del repositorio que toca

- `crates/engine/src/execution_guard.rs` y sus pruebas.
- `app/src-tauri/src/commands/query.rs`.
- Nuevo `app/src-tauri/src/services/query_execution.rs`.
- `app/src-tauri/src/state.rs` para tickets y cancelación.
- `app/src/lib/queryExecution.ts`.
- `app/src/lib/workspace/executionSession.ts` y su prueba P0 registrada en `tests/inventory.json:2461-2491`.
- `app/src/lib/components/ExecutionGuard.svelte`.
- Un módulo nuevo de parámetros literales para agente y reportes. No debe reutilizar expresiones libres de `workspace/parameters.ts`.
- Pruebas de servidor real en `crates/server-tests/`.

## Specs relacionados

- [Acciones y contexto](04-acciones-y-contexto.md).
- [Privacidad y salida de datos](06-privacidad-y-salida-de-datos.md).
- [Pruebas y aceptación](11-pruebas-y-aceptacion.md).
