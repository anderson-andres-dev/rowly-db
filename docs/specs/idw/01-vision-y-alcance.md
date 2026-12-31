# Visión y alcance

## Propósito

Definir el problema que resuelve IDW, el resultado esperado y los límites del MVP en Rowly DB.

## Alcance

IDW agrega una vía de operación por intención sobre capacidades que Rowly DB ya posee y sobre dos superficies nuevas: reportes dinámicos y explicaciones dinámicas. No reemplaza el editor SQL, el explorador, el grid, la terminal, el mosaico ni sus atajos.

El agente se ejecuta fuera del proceso de decisión de Rowly DB. Propone acciones mediante MCP. Rowly DB valida, autoriza y aplica cada acción sobre el estado real de la ventana.

## Contrato

- El usuario puede pedir un objetivo sin describir la secuencia de controles necesaria.
- El agente usa acciones tipadas. No accede al DOM, a stores, al conector ni a comandos Tauri arbitrarios.
- Una acción existente se reutiliza mediante su caso de uso. No se crea una ruta paralela para el agente.
- Una lectura SQL puede ejecutarse sin confirmación. La salida de filas hacia el proveedor se decide por separado.
- Toda modificación de datos, esquema o parámetros de la base requiere confirmación explícita en cualquier entorno.
- Los reportes y explicaciones se construyen con un catálogo cerrado de componentes. El único contenido libre es el bloque de dibujo aislado.
- Una vista temporal se descarta sin dejar estado persistente. Una vista guardada se convierte en un artefacto versionado.
- Rowly DB conserva el mismo comportamiento cuando IDW está desactivado o el CLI no está disponible.

## Diseño del producto

### Casos del MVP

- Abrir o enfocar una tabla, consola, pestaña o terminal.
- Preparar SQL en el editor sin ejecutarlo.
- Ejecutar lecturas y mostrar el resultado localmente.
- Solicitar confirmación para una modificación y ejecutar solo lo aprobado.
- Crear un reporte con métricas, tablas y gráficos declarativos.
- Crear una explicación de SQL, relaciones de catálogo o un flujo mediante diagramas declarativos.
- Modificar una superficie existente sin reconstruir lo que no cambió.
- Guardar, versionar y reejecutar un artefacto con parámetros nuevos.
- Exportar HTML autocontenido e imprimir mediante el sistema.

### Fuera del MVP

- Chat propio dentro de Rowly DB.
- Adaptadores internos para proveedores o custodia de sus tokens.
- Entrada o salida de voz.
- Tareas programadas o ejecución sin una sesión de usuario activa.
- Preferencias y atajos modificados por el agente.
- JavaScript generado por el modelo.
- HTML, CSS o SVG del modelo fuera del bloque de dibujo aislado.
- PDF automático y motores de navegador auxiliares.
- Instantáneas de filas persistidas por defecto.
- Control del sistema operativo, archivos generales o red arbitraria.

## Principios

### Autoridad de la aplicación

El agente decide qué acción solicitar. Rowly DB decide si la acción existe, si está permitida, cómo se ejecuta y cómo se presenta.

### Contexto mínimo

El agente recibe solo el contexto requerido para la tarea. Los valores de filas, secretos y SQL completo ajeno a la tarea no forman parte del contexto general.

### Cambio incremental

Las revisiones de una superficie se aplican como operaciones validadas sobre una versión base. Una revisión inválida no cambia la versión visible.

### Transparencia

La interfaz muestra progreso, solicitud pendiente, conexión afectada, SQL exacto cuando corresponde, límites y datos que saldrán de Rowly DB.

### Reversibilidad

Las acciones de interfaz deben poder revertirse cuando el caso de uso lo admita. Las modificaciones de base no se describen como reversibles. Su protección es la aprobación previa y el uso normal de transacciones cuando el driver y la sentencia lo permitan.

## Casos de error

- Si la intención es ambigua, la herramienta devuelve alternativas estructuradas o solicita una precisión. No elige una tabla por coincidencia débil.
- Si el CLI no existe o no tiene sesión iniciada, Rowly DB informa el problema y conserva el flujo manual.
- Si una acción no está disponible en el estado actual, falla sin mutar el workspace.
- Si el artefacto o la conexión cambian durante una operación, la respuesta obsoleta se descarta.
- Si el proveedor deja de responder, se revoca la sesión sin cerrar la ventana ni perder el trabajo manual.

## Pruebas

- Los casos manuales existentes funcionan con IDW desactivado.
- Una acción solicitada dos veces no duplica una pestaña que ya tiene semántica de reutilización.
- Una operación ambigua no produce cambios.
- Un reporte puede crearse, modificarse, guardarse y reejecutarse.
- Una explicación distingue hechos de catálogo, inferencias y datos simulados.
- Ninguna prueba del MVP ejecuta código generado por el modelo.

Los criterios completos están en [pruebas y aceptación](11-pruebas-y-aceptacion.md).

## Ficheros del repositorio que toca

La implementación afecta de forma gradual:

- `app/src-tauri/src/terminal.rs`, para la sesión de agente dedicada.
- `app/src-tauri/src/state.rs`, para sesiones y solicitudes vinculadas a ventana.
- Nuevos módulos backend de puente, ejecución SQL y artefactos.
- Nuevos módulos frontend `app/src/lib/agent/` y `app/src/lib/report/`.
- Casos de uso extraídos de `app/src/lib/components/Workspace.svelte`.
- `tools/architecture/model.json`, `tools/ci/areas.json` y `tests/inventory.json` al implementar cada fase.
- Mensajes de `app/src/lib/i18n/messages/` en los cinco idiomas de la app.

## Specs relacionados

- [Arquitectura](02-arquitectura.md).
- [Reportes y explicaciones dinámicas](08-reportes-y-explicaciones.md).
- [Fases](12-fases.md).
