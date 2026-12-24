# Privacidad y salida de datos

## Propósito

Definir qué información puede salir de Rowly DB hacia el CLI y el proveedor de IA, con qué consentimiento y bajo qué límites.

## Alcance

Este spec cubre respuestas MCP, contexto, filas, columnas, errores, consentimientos, auditoría y persistencia de preferencias. No regula archivos de exportación local, que no se envían al proveedor.

## Base verificada

- Los resultados y confirmaciones actuales no se persisten en `app/src/lib/stores/queryConsoles.ts:65-77`.
- Los perfiles guardan identidad y entorno en `localStorage`, sin campo de contraseña, en `app/src/lib/stores/connectionProfiles.ts:8-30` y `app/src/lib/stores/connectionProfiles.ts:107-133`.
- El historial sí persiste SQL por perfil y aplica cuotas en `app/src/lib/stores/queryHistory.ts:4-28` y `app/src/lib/stores/queryHistory.ts:43-75`. No forma parte del contexto automático del agente.
- El backend actual puede devolver errores de base como texto. El adaptador MCP necesita una política propia para no convertirlos en una vía de salida no autorizada.

## Contrato

- Sin consentimiento para filas, ninguna respuesta MCP contiene valores de celdas.
- Sin consentimiento, el agente puede recibir metadatos estructurales permitidos, nombres y tipos de columnas, conteos, estado, truncamiento y tiempos.
- Los comentarios de esquema, mensajes libres de la base y otros textos controlados por datos no se consideran metadatos seguros por defecto.
- Contraseñas, tokens, secretos, cadenas completas de conexión y rutas privadas nunca se envían.
- El consentimiento por defecto dura la sesión de agente actual.
- El usuario puede recordar el consentimiento solo para una conexión concreta. No existe opción global.
- Un consentimiento persistente se puede consultar y revocar desde la conexión.
- La política se aplica en Rust antes de serializar la respuesta MCP.
- Consentir filas no autoriza modificar la base. Aprobar SQL no autoriza enviar filas.
- Los datos autorizados siguen sujetos a límites de filas, bytes y columnas.

## Diseño

### Clases de datos

Se distinguen cuatro clases:

- **Estructura permitida:** motor, base, esquema, tabla, columna, tipo, nulabilidad, claves, relaciones declaradas y conteos.
- **Contenido protegido:** valores de celdas, muestras, comentarios, mensajes libres, parámetros efectivos y fragmentos de resultados.
- **Contexto de trabajo:** IDs, títulos, SQL propuesto por el propio agente, revisión del artefacto y estado de ejecución.
- **Secretos prohibidos:** credenciales, tokens, capacidad MCP, material de claves y valores del almacén de credenciales.

El SQL que ya existía en otra consola no se incluye como contexto general. Una herramienta de explicación puede solicitar el SQL activo con una acción explícita y visible.

### Consentimiento de sesión

La primera herramienta que intente devolver contenido protegido muestra:

- CLI que originó la sesión.
- Conexión y entorno.
- Columnas seleccionadas.
- Cantidad máxima de filas y bytes.
- Vista previa local del alcance, sin enviarla todavía.
- Opción para permitir una vez durante la sesión.
- Opción para recordar solo en esa conexión.
- Opción para cancelar.

El diálogo sigue la pantalla `rows` de la maqueta. Muestra una pregunta, una frase con la conexión y el destino, y la casilla «No volver a preguntar en esta conexión». Las columnas y filas exactas se abren con «Ver qué se comparte». El permiso se revoca desde el modal de agente, pantalla `revoke`.

La concesión de sesión se liga al ID de sesión y a la identidad de conexión. Termina al cerrar el CLI, la ventana o la aplicación. Una reconexión invalida solicitudes pendientes, aunque el consentimiento de la misma sesión pueda volver a evaluarse contra la identidad actual.

### Consentimiento persistente por conexión

El permiso persistente se liga al ID estable del perfil y a una huella no secreta de motor, host, puerto y base. Editar ese destino exige consentimiento nuevo. El servicio Rust de privacidad es el único dueño del permiso. El frontend solo lo consulta y lo cambia mediante IPC.

No se crea una preferencia global ni un valor predeterminado para perfiles nuevos.

### Respuesta sin filas

Una respuesta mínima de consulta contiene:

- Estado de ejecución.
- Nombres y tipos de columnas.
- Cantidad obtenida o conocida.
- Indicador de truncamiento.
- Duración y código de error normalizado, si corresponde.

No contiene arrays vacíos que sugieran que no hubo datos cuando en realidad fueron retenidos. Debe indicar `rowsShared: false` o un campo equivalente.

### Respuesta con filas

El usuario o la herramienta selecciona columnas. Rust recorta filas y bytes antes de serializar. La respuesta informa el alcance efectivo y si se omitieron columnas o filas.

Los valores se tratan como datos no confiables. No se concatenan con instrucciones del sistema ni se interpretan como acciones. El renderer escapa texto y el agente recibe una estructura separada de las instrucciones de herramienta.

### Auditoría

Se registra localmente:

- Sesión, herramienta y conexión.
- Tipo de dato solicitado.
- Columnas y cantidades, sin valores por defecto.
- Decisión de consentimiento.
- Límites y resultado.
- Marca de tiempo y causa de revocación.

La auditoría no guarda capacidad MCP, credenciales ni filas.

## Casos de error

- Consentimiento ausente, revocado o de otra conexión.
- Solicitud que intenta ampliar columnas, filas o bytes después de la aprobación.
- Perfil editado después de guardar el consentimiento.
- Error de base que incluye valores sensibles.
- Resultado con tipos no serializables o bytes excesivos.
- Datos que contienen instrucciones, HTML o secuencias de control.
- Fallo al guardar o leer el consentimiento persistente.

Ante cualquier duda de alcance, la respuesta contiene cero valores y explica que se requiere consentimiento nuevo.

## Pruebas

- Datos canario prueban que sin permiso salen cero valores.
- Metadatos y conteos siguen disponibles sin filas.
- El permiso de sesión termina con la sesión y no sirve en otra ventana.
- El permiso persistente sirve solo para la conexión exacta y se puede revocar.
- No existe clave ni UI de consentimiento global.
- Cambiar destino del perfil invalida el permiso persistente.
- Límites se aplican antes de serializar.
- Comentarios, errores y valores con prompt injection permanecen como datos y no activan acciones.
- Logs y auditoría no contienen secretos ni valores.

## Ficheros del repositorio que toca

- Nuevo servicio Rust de política y consentimiento, bajo `app/src-tauri/src/services/`.
- Nuevos comandos IPC con un dueño frontend único.
- `app/src-tauri/src/state.rs` para concesiones de sesión.
- Nuevo diálogo Svelte de consentimiento y su caso de uso.
- Persistencia local por conexión bajo `app_data_dir`.
- `app/src/lib/stores/connectionProfiles.ts`, solo para obtener la identidad estable y detectar cambios de destino.
- Mensajes i18n en los cinco idiomas de la app.
- Pruebas del puente MCP y del servicio SQL.

## Specs relacionados

- [Seguridad SQL](05-seguridad-sql.md).
- [Persistencia y artefactos](09-persistencia-y-artefactos.md).
- [Riesgos y preguntas abiertas](13-riesgos-y-preguntas-abiertas.md).
