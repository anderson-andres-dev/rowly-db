# Reportes y explicaciones dinámicas

## Propósito

Definir el modelo funcional de las dos superficies generativas del MVP, su edición incremental y su reejecución.

## Alcance

Este spec cubre definiciones, datasets, parámetros, revisiones, ejecuciones, procedencia y comportamiento dinámico. La persistencia física y la exportación se especifican por separado.

## Contrato

- Un reporte y una explicación son artefactos declarativos, no código ni capturas de pantalla.
- La definición, la versión, la ejecución y la exportación son entidades distintas.
- Cada revisión guardada es inmutable.
- Reejecutar crea una ejecución nueva y no modifica la revisión.
- Los componentes referencian datasets por ID. No ejecutan SQL.
- Los parámetros son tipados y se convierten en literales mediante el servicio SQL.
- Una modificación conversacional parte de una revisión base y conserva los nodos no afectados.
- Cada afirmación de una explicación se clasifica como verificada, inferida o simulada. La interfaz marca lo inferido y lo simulado.
- La última versión válida permanece visible mientras se prepara una actualización.
- Las superficies temporales no se persisten hasta que el usuario las guarda.

## Diseño

### Definición común

Un artefacto contiene:

- ID, tipo y nombre.
- Versión de esquema.
- Revisión actual.
- Parámetros declarados.
- Datasets y sus bindings.
- Árbol de componentes.
- Procedencia y advertencias.
- Fechas y referencia estable de conexión, sin secretos.

La estructura exacta depende de la decisión A2UI o formato propio. Estos campos son requisitos de dominio, no una elección de transporte.

### Reporte

Un reporte combina:

- Parámetros como periodo, zona horaria, filtros y agrupación.
- Datasets basados en consultas revisables.
- Métricas, texto, tablas y gráficos.
- Estado de truncamiento y frescura de cada dataset.

La definición guarda la consulta o plantilla necesaria para reejecutar, pero no guarda filas por defecto. El usuario puede abrir el SQL propuesto en el editor antes de guardar.

### Explicación

Una explicación puede representar:

- Etapas, filtros, joins y agregaciones de una consulta.
- Relaciones de catálogo entre tablas.
- Comparación de resultados o periodos.
- Flujo conceptual con pasos y decisiones.

Cada nodo o afirmación enlaza su procedencia cuando existe. Una relación declarada por clave foránea es verificada. Una relación deducida por nombres es inferida. Un ejemplo inventado para explicar un flujo es simulado.

Las explicaciones usan `ideaSteps`, `querySteps` o `drawing`, según [07](07-renderer-declarativo.md). Si la consulta explicada cambia, la vista se marca como desactualizada.

### Datasets

Cada dataset declara:

- ID estable.
- Consulta o referencia de consulta.
- Parámetros y tipos.
- Columnas esperadas.
- Límites de filas y bytes.
- Zona horaria y reglas de nulos.
- Procedencia de conexión y revisión de esquema conocida.

La ejecución valida columnas reales contra las esperadas. Los bindings de componentes se resuelven solo después de esa validación.

### Edición incremental

1. El agente recibe ID y revisión activa.
2. Propone operaciones sobre IDs estables.
3. Rowly DB valida `baseVersion`, esquema, límites y referencias.
4. Si la operación necesita datos nuevos, crea o actualiza datasets antes de publicar la revisión.
5. La revisión se aplica de forma atómica.
6. El usuario puede deshacer o guardar.

Una edición temporal puede crear revisiones de trabajo. Solo una acción explícita crea una versión persistente.

### Reejecución

1. Se carga una versión inmutable.
2. Se solicitan y validan parámetros.
3. Cada consulta pasa por el servicio SQL y su política de confirmación.
4. Se crea una ejecución separada.
5. Se validan columnas y schema drift.
6. Se actualizan componentes con datos nuevos.
7. Se conserva la versión del artefacto.

Si la consulta ahora exige confirmación, la versión guardada no la evita. Si falta consentimiento para compartir filas, el reporte local puede ejecutarse, pero la respuesta al agente contiene solo lo autorizado.

### Actualización progresiva

Los datasets pueden completar en distinto orden. Cada actualización incluye artefacto, revisión, ejecución y dataset. Un resultado de otra revisión se descarta. La superficie muestra progreso sin borrar datos anteriores hasta que exista una sustitución válida.

## Casos de error

- Parámetro ausente, inválido o con zona horaria ambigua.
- Dataset con SQL no válido o que ahora requiere una aprobación nueva.
- Columnas eliminadas, renombradas o con tipo incompatible.
- Patch contra una revisión anterior.
- Referencia a dataset, columna o componente inexistente.
- Explicación que presenta una inferencia como hecho.
- Resultado truncado que el componente intenta presentar como completo.
- Dos ventanas intentan guardar desde la misma versión.

Los errores quedan asociados al dataset o revisión. Un fallo parcial no convierte una revisión incompleta en versión guardada.

## Pruebas

- Crear reporte, agregar comparación y cambiar un gráfico sin perder el resto.
- Crear explicación SQL y diagrama de relaciones con procedencia.
- Diferenciar relación verificada, inferida y simulada.
- Patch atómico y conflicto de revisión.
- Reejecutar con parámetros crea una ejecución nueva y conserva la versión.
- Schema drift por columna ausente, extra y tipo cambiado.
- Zona horaria y nulos producen resultados deterministas.
- Resultado truncado se marca en tabla, métrica y gráfico.
- Una superficie temporal no deja archivos al cerrarse.
- Guardar, cerrar y reabrir conserva la definición, no una imagen.

## Ficheros del repositorio que toca

- Dominio nuevo bajo `app/src/lib/report/`.
- Componentes declarativos definidos en [renderer](07-renderer-declarativo.md).
- Nuevos stores de artefacto y ejecución con un dueño explícito.
- Nuevas acciones de agente para crear, actualizar, guardar y reejecutar.
- Servicio SQL y parámetros tipados de [seguridad SQL](05-seguridad-sql.md).
- Servicio Rust de artefactos definido en [persistencia](09-persistencia-y-artefactos.md).
- Casos de uso del workspace para pestañas de artefacto.

## Specs relacionados

- [Renderer declarativo](07-renderer-declarativo.md).
- [Persistencia y artefactos](09-persistencia-y-artefactos.md).
- [Exportación](10-exportacion.md).
