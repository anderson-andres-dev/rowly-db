# Acciones y contexto del workspace

## Propósito

Definir las herramientas que el agente puede solicitar, el contexto que puede consultar y la forma de reutilizar el estado real del workspace.

## Alcance

Este spec cubre acciones de interfaz, contexto de ventana, conexión, catálogo y artefacto activo. La ejecución SQL y la salida de filas se definen en specs separados.

## Base verificada

- `app/src/lib/workspace/commands.ts:3-12` es el registro central de comandos de teclado y sus textos se resuelven por i18n.
- Sus handlers no reciben argumentos y devuelven `boolean` o `void` en `app/src/lib/workspace/commands.ts:111-140`. No es un registro de herramientas de agente.
- `openTableConsole` reutiliza una pestaña de tabla existente en `app/src/lib/stores/queryConsoles.ts:706-724`.
- Crear, activar y rellenar consolas ya tiene dueños en `app/src/lib/stores/queryConsoles.ts:635-678`.
- El estado de resultados y confirmaciones es transitorio en `app/src/lib/stores/queryConsoles.ts:65-77`.

## Contrato

- Cada acción tiene ID estable, esquema de entrada, esquema de salida, dueño, nivel de autorización, efectos, reversibilidad, timeout y errores tipados.
- Una acción llama al caso de uso que ya posee la operación. No invoca un handler de teclado ni modifica un store ajeno.
- El contexto se lee bajo demanda desde sus dueños. No se mantiene una copia mutable para el agente.
- Toda solicitud incluye sesión, ventana y, cuando aplica, generación de conexión y revisión del artefacto.
- Los identificadores enviados por el agente se validan contra el estado de esa ventana.
- Las acciones de interfaz no ejecutan SQL de forma implícita, salvo el comportamiento local ya definido por el caso de uso de una pestaña de tabla. Ninguna fila resultante vuelve a MCP sin consentimiento.
- Preferencias persistentes y atajos quedan fuera del MVP.

## Diseño

### Registro de acciones

El registro de agente es una capa nueva bajo `app/src/lib/agent/`. Mantiene contratos asíncronos y tipados. `workspace/commands.ts` conserva su función de teclado.

Cada definición declara:

- Nombre y versión del contrato.
- Entrada y salida serializables.
- Caso de uso dueño.
- Estado requerido.
- Nivel `context`, `workspace`, `database`, `artifact` o `export`.
- Si el efecto es reversible y cómo se revierte.
- Si puede producir datos sujetos a consentimiento.
- Límite de tiempo y política ante una respuesta tardía.

### Acciones iniciales

F0 expone solo:

- `open_table(schema, table)`.

F1 agrega:

- `get_workspace_context()`.
- `describe_table(schema, table)`.
- `create_console(sql)`.
- `set_editor_sql(tabId, sql)`.
- `show_terminal()`.
- `focus_tab(tabId)`.

Decidido en F1: `focus_tab` cubre a `focus_console`, porque una consola es una pestaña y dos herramientas para lo mismo confunden al modelo. `describe_table` separa las columnas del contexto, que así cabe con catálogos grandes. `create_console` acepta el SQL para no necesitar dos llamadas.

El movimiento de mosaicos se agrega solo después de extraer un caso de uso reversible de `Workspace.svelte`. F2 agrega `run_query`; `create_console` con SQL cubre `propose_query`. F3 y F4 agregan acciones de superficies y artefactos.

Los reportes expresivos agregan:

- `get_chart_catalog(subject)`: tipos de gráfico y guía del dominio.
- `begin_update(surfaceId, baseRevision, nodes)`: señala las piezas que van a cambiar. No modifica el reporte.
- `list_app_actions()` y `run_app_action(id)`: comandos de la ventana, con su disponibilidad.
- `open_settings(section, setting)` y `change_setting(id, value)`: ventana de Ajustes y sus valores.

El trabajo sobre filas agrega:

- `show_data(sql, label, tabId, newTab, after)`: un paso más en la grilla que se ve; con `newTab`, en otra pestaña. Solo lee.
- `mark_rows(tabId, where, label)`: resalta las filas que cumplen la condición. Sin condición, quita el resaltado.
- `propose_changes(tabId, where | rows, insert | set | delete)`: borrador en la grilla, acumulable, de hasta 500 filas. No escribe; aplica el usuario. Responde `applied`, `discarded`, `still_open` si el usuario vuelve a escribir, `rejected_by_database` con el error si la base no lo aceptó, o `incomplete` si faltan valores obligatorios. Con `more` no espera: falta otra parte del mismo pedido.
- `control_grid(tabId, action, column)`: página, columna a la vista, recarga, deshacer, rehacer y devolver lo último guardado, que confirma el usuario.
- `get_app_guide()`: cómo hace el usuario cada cosa a mano, con los textos y atajos de su ventana.
- `discard_changes(tabId)`: retira del borrador lo que puso el agente; lo que el usuario agregó o corrigió se queda.

`run_query` rechaza con `preview_first` un `UPDATE` o `DELETE` de una tabla. El argumento `skipPreview` lo permite cuando la grilla no puede mostrarlo; la confirmación del usuario se mantiene.

Las acciones marcadas `asksUser` abren su diálogo y la decisión queda en manos del usuario. Las que envían cambios a la base responden `user_only`.

### Contexto mínimo

`get_workspace_context` puede devolver:

- IDs, tipos y títulos visibles de pestañas.
- Pestaña, consola, panel y zona de foco activos.
- Perfil de conexión activo, motor, base, esquema y generación.
- Tabla seleccionada y metadatos estructurales solicitados.
- ID, tipo y revisión del artefacto activo.
- ID de la pieza seleccionada, para que «esto» tenga destino.
- Pasos, SQL del paso actual y conteo de filas resaltadas, seleccionadas y con cambios sin aplicar de una pestaña de datos.
- Capacidades disponibles en el estado actual.

No devuelve:

- Contraseñas, tokens, cadenas de conexión completas ni rutas privadas.
- Filas o valores de celdas.
- Historial de consultas.
- SQL completo de otras consolas.
- Contenido de archivos no activos.
- Estado interno no necesario para seleccionar una acción.

Una herramienta específica puede pedir contexto adicional. Debe declarar su propósito y aplicar la política de privacidad antes de responder.

### Ambigüedad

Las herramientas reciben identificadores explícitos. Si el nombre solicitado existe en varios esquemas, la herramienta devuelve candidatos con esquema y tipo. No aplica una regla silenciosa. `describe_table` agrega las tablas de nombre parecido (`similarTables`). El agente pregunta en la terminal, con una sola pregunta y sus opciones, cuando dudan la tabla, la unión, la condición o la intención (ver un reporte o trabajar con las filas).

### Interfaz

Las acciones conservan el patrón de teclado existente:

- El foco termina en el control o contenido creado.
- Escape cancela un diálogo o solicitud pendiente.
- Los controles se operan sin ratón.
- La shell no agrega líneas decorativas ni encabezados de sección.
- Los textos visibles se incorporan a los catálogos de i18n en los cinco idiomas de la app.

## Casos de error

- Acción desconocida o versión incompatible.
- Entrada que no cumple el esquema.
- ID que pertenece a otra ventana o perfil.
- Estado requerido ausente.
- Tabla, pestaña o consola eliminada antes de ejecutar.
- Generación de conexión o revisión de artefacto obsoleta.
- Operación no reversible solicitada como reversible.
- Timeout o cancelación durante el caso de uso.

Un error estructurado indica código, mensaje traducible y si el agente puede reintentar. No expone stack, secretos ni valores de filas.

## Pruebas

- Validación de entrada y salida para cada acción.
- Una tabla abierta dos veces produce una sola pestaña y la enfoca.
- IDs de otra ventana se rechazan.
- `set_editor_sql` invalida confirmaciones anteriores y no ejecuta.
- Contexto mínimo sin contraseñas, filas, historial ni SQL ajeno.
- Respuesta duplicada, tardía o para una generación anterior no muta estado.
- Foco y teclado después de abrir, crear o mostrar cada superficie.
- Las acciones opcionales no cargan recursos sin una sesión activa.

## Ficheros del repositorio que toca

- Nuevos `app/src/lib/agent/actions.ts`, `context.ts` y pruebas.
- Casos de uso extraídos de `app/src/lib/components/Workspace.svelte`.
- `app/src/lib/stores/queryConsoles.ts` y sus pruebas.
- Stores de conexión, mosaico, foco y artefactos mediante sus interfaces.
- `app/src/lib/workspace/commands.ts`, solo para conservar la separación y probar que no se usa como API del agente.
- `app/src/lib/i18n/messages/` en los cinco idiomas de la app.
- El puente backend definido en [puente entre agente y aplicación](03-puente-agente-aplicacion.md).

## Specs relacionados

- [Puente entre agente y aplicación](03-puente-agente-aplicacion.md).
- [Seguridad SQL](05-seguridad-sql.md).
- [Renderer declarativo](07-renderer-declarativo.md).
