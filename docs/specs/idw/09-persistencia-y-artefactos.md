# Persistencia y artefactos

## Propósito

Definir cómo se guardan artefactos, versiones, ejecuciones y auditoría sin convertir filas o secretos en persistencia implícita.

## Alcance

Este spec cubre almacenamiento local, escritura atómica, índices, cuotas, migraciones, concurrencia, recuperación y borrado. No define la estructura visual del artefacto.

## Base verificada

- Rowly DB ya resuelve `app_data_dir` y guarda textos grandes fuera de `localStorage` en `app/src-tauri/src/services/console_texts.rs:22-34`.
- Ese servicio escribe primero un temporal y luego renombra en `app/src-tauri/src/services/console_texts.rs:43-57`.
- Los perfiles y el historial usan `localStorage` en `app/src/lib/stores/connectionProfiles.ts:107-133` y `app/src/lib/stores/queryHistory.ts:43-75`.
- Los resultados de consulta no se persisten en el store de consolas, según `app/src/lib/stores/queryConsoles.ts:73-77`.

Lo que se decidió al implementarlo está en [Decisiones de F4](13-riesgos-y-preguntas-abiertas.md#decisiones-de-f4).

## Contrato

- Un servicio Rust es el único dueño de la persistencia de artefactos.
- Los WebViews no escriben archivos de artefacto ni mantienen índices independientes.
- Cada versión guardada es inmutable.
- La ejecución y la exportación son registros separados de la versión.
- No se guardan credenciales, tokens ni capacidades MCP.
- No se guardan filas por defecto.
- Cada escritura usa temporal, sincronización necesaria y reemplazo atómico cuando la plataforma lo permita.
- El índice se puede reconstruir desde manifests y versiones.
- Los formatos tienen versión y migración explícita.
- Cuotas y límites se comprueban antes de escribir.
- Un fallo de persistencia no corrompe la última versión válida.

## Diseño

### Almacén

El MVP usa JSON versionado bajo una carpeta `idw` de `app_data_dir`. La disposición propuesta es:

- Un manifest por artefacto.
- Un archivo inmutable por versión.
- Un registro separado por ejecución.
- Metadatos de exportación separados.
- Un índice reconstruible usado para listar y buscar por nombre.
- Un registro de operaciones sin valores de filas por defecto.

La estructura exacta de carpetas es interna y puede cambiar mediante migración. No forma parte del contrato MCP ni del esquema del renderer.

### Manifest

El manifest conserva identidad, tipo, nombre, versión de formato, versión actual, referencia de conexión, fechas y estado. No duplica la definición completa de cada versión.

### Versiones

Una versión contiene la definición validada, parámetros, datasets, esquema del renderer, resumen de cambio y procedencia. Guardar una modificación crea un número nuevo. Nunca reescribe una versión anterior.

### Ejecuciones

Una ejecución registra versión, parámetros efectivos, conexión sin secretos, inicio, fin, estado, columnas, conteos, truncamiento y errores normalizados. Los resultados completos no se conservan por defecto.

**Abierta:** retención, cifrado y borrado seguro si una fase futura permite instantáneas de filas. Esa capacidad no se activa con un campo opcional sin su propio flujo de consentimiento.

### Concurrencia

El servicio serializa escrituras por artefacto. Guardar exige la versión base. Si otra ventana guardó antes, se devuelve conflicto y ninguna definición se sobrescribe. Las lecturas pueden ser concurrentes sobre archivos inmutables.

### Índice y recuperación

El índice es una optimización. Si falta o está corrupto, se reconstruye leyendo manifests válidos dentro de una cuota de trabajo. Un manifest corrupto se aísla y se informa. No bloquea la carga de artefactos sanos.

Al iniciar, el servicio elimina temporales incompletos que no correspondan a una recuperación válida. Una migración se prueba sobre una copia y no elimina el formato anterior hasta completar.

### Cuotas

Se limitan tamaño de definición, versiones por artefacto, ejecuciones retenidas, cantidad total y espacio total. Los valores están en las decisiones de F4. El índice y las listas se cargan de forma paginada o acotada. Abrir la app no analiza todas las definiciones completas.

### Borrado

Eliminar un artefacto requiere una acción explícita. La operación comprueba que no exista una exportación en curso. Va a la papelera del sistema, como los archivos SQL.

## Casos de error

- Corte durante escritura o rename.
- Disco lleno, permiso denegado o ruta no disponible.
- Manifest, versión o índice corrupto.
- Versión de formato futura o migración fallida.
- Conflicto de versión entre ventanas.
- Cuota excedida.
- Referencia a versión o ejecución ausente.
- Borrado mientras existe una operación activa.

Los errores no eliminan la última versión válida ni impiden usar el resto de Rowly DB.

## Pruebas

- Corte en cada paso de escritura y recuperación al reiniciar.
- Índice ausente o corrupto se reconstruye.
- Manifest corrupto se aísla sin perder otros artefactos.
- Migración hacia delante, rechazo de versión futura y rollback de fallo.
- Dos ventanas guardan desde la misma base y una recibe conflicto.
- Cuotas con 1 000 artefactos sintéticos y muchas versiones.
- Ningún archivo contiene credenciales, capacidad MCP o filas por defecto.
- Reejecutar agrega una ejecución y no modifica la versión.
- Recursos en reposo no crecen con artefactos que no se abren.

## Ficheros del repositorio que toca

- Nuevo `app/src-tauri/src/services/artifacts.rs`.
- Nuevo `app/src-tauri/src/commands/artifacts.rs`.
- `app/src-tauri/src/services/mod.rs`, `commands/mod.rs` y `lib.rs`.
- Un store frontend y su adaptador IPC bajo `app/src/lib/report/`.
- `app/src/lib/backend.test.ts` para los dueños de IPC.
- `tests/inventory.json` para cada archivo de prueba nuevo.

`app/src-tauri/src/services/console_texts.rs` sirve como patrón de `app_data_dir` y rename atómico. No se convierte en almacén de artefactos.

## Specs relacionados

- [Reportes y explicaciones dinámicas](08-reportes-y-explicaciones.md).
- [Privacidad y salida de datos](06-privacidad-y-salida-de-datos.md).
- [Exportación](10-exportacion.md).
