# Fases de implementación

## Propósito

Ordenar el trabajo de F0 a F5 con compuertas, entregables y criterios de cierre.

## Alcance

F0 a F4 forman el MVP. F5 es opcional y queda fuera del MVP. Cada fase se implementa en una rama creada desde `develop` y se integra mediante un PR hacia `develop`.

## Contrato

- Cada fase tiene un objetivo verificable y no adelanta la siguiente para completar una demo.
- Las compuertas de seguridad bloquean las capacidades que dependen de ellas.
- Cada PR registra feature, áreas de CI, IPC, i18n y pruebas según las reglas del repositorio.
- Una fase actualiza la documentación permanente antes de cerrarse.
- Un prototipo desechable no se convierte en código de producción sin pasar por el diseño y las pruebas de la fase estable.
- La aplicación sigue siendo completa sin agente en todas las fases.

## Compuertas globales

- No se expone ejecución SQL al agente antes del ticket ligado al SQL exacto.
- No se devuelve ninguna fila antes de implementar consentimiento y límites.
- No se congela el formato del renderer antes de comparar A2UI con un formato propio.
- No se admite JavaScript generado. El bloque `drawing` no se habilita sin pasar las pruebas de aislamiento de [07](07-renderer-declarativo.md).
- No se promete PDF automático en el MVP.

## F0: prototipo desechable del puente

### Objetivo

Demostrar CLI oficial, MCP local, capacidad efímera, vínculo con ventana y `open_table`, sin SQL MCP ni filas.

### Alcance

- Sesión de agente dedicada en la terminal.
- Listener HTTP en loopback con puerto aleatorio.
- Token aleatorio por sesión.
- `Channel` dirigido a la ventana de origen.
- Herramienta `open_table` que devuelve estado e ID, nunca filas.
- Un CLI primero y smoke separado del segundo.
- Evaluación y aumento del MSRV para `rmcp` publicado.

### Cierre

- Una tabla se abre o enfoca una sola vez en la ventana de origen.
- Otra ventana no cambia.
- Cerrar CLI o ventana revoca la capacidad.
- Cliente MCP falso pasa en CI.
- Se documentan las versiones y el mecanismo de inicio probados.

Estimación relativa de la fuente revisada: 1 unidad. Incluir el segundo CLI puede sumar entre 0,5 y 1 unidad.

## F1: broker estable, contexto y workspace

### Objetivo

Convertir el circuito en un broker con ciclo de vida estable y acciones de workspace reutilizables.

### Alcance

- Registro de sesiones y solicitudes pendientes.
- Vínculo con ventana y generación de conexión.
- Contexto mínimo.
- `describe_table`, `create_console`, `set_editor_sql`, `show_terminal` y `focus_tab`.
- Casos de uso extraídos de `Workspace.svelte`.
- Respuesta única por solicitud, cancelación y timeout.
- Revisión de CSP y capabilities por ventana.
- Textos visibles en los cinco idiomas de la app.

No incluye ejecución SQL, preferencias ni atajos.

### Cierre

- Claude y Codex operan acciones soportadas en una ventana concreta.
- IDs, respuestas y generaciones de otra ventana se rechazan.
- El contexto no contiene secretos, filas ni SQL ajeno.
- Sin sesión de agente no hay coste de runtime medible.

Estimación relativa: entre 2 y 3 unidades.

## F2: SQL seguro y privacidad

### Objetivo

Exponer propuesta y ejecución SQL mediante el camino único, con aprobación exacta y consentimiento de salida.

### Alcance

- Extracción de `services/query_execution.rs`.
- `propose_query` antes de `run_query`.
- Política de lectura automática y confirmación de toda modificación.
- Ticket de un solo uso ligado a SQL exacto y contexto.
- Parámetros tipados sin expresiones.
- Timeout, cancelación, límite de filas y límite de bytes.
- Consentimiento por sesión y persistente por conexión.
- Auditoría local sin valores por defecto.

### Cierre

- No existe acceso directo al conector para ejecutar SQL de usuario fuera del servicio único.
- Ninguna modificación corre sin aprobación exacta.
- Ninguna fila sale sin consentimiento válido.
- Las propiedades se prueban en MySQL, MariaDB y PostgreSQL.

Estimación relativa: entre 4 y 5 unidades.

## F3: renderer declarativo Svelte

### Objetivo

Montar superficies nativas desde una definición validada y aplicar cambios incrementales seguros.

### Alcance

- Decisión documentada entre A2UI, subconjunto o formato propio.
- Esquema versionado.
- El catálogo de [07](07-renderer-declarativo.md) con la interfaz de la maqueta.
- Adaptador a Apache ECharts, loader, avisos en la pieza y movimiento.
- Bloque `drawing` aislado, su validador y una skill para el agente.
- Patches atómicos con `baseVersion` e IDs estables.
- Accesibilidad, teclado, tokens y límites de recursos.

### Cierre

- Un documento válido crea una superficie nativa.
- Un documento inválido no cambia estado.
- No se ejecuta código del modelo.
- Ocultar y cerrar libera recursos.

Estimación relativa: entre 3 y 4 unidades.

## F4: reportes, explicaciones, persistencia y exportación

### Objetivo

Completar el MVP con artefactos versionados, reejecución, HTML e impresión.

### Alcance

- Reportes y explicaciones dinámicas.
- Procedencia verificada, inferida o simulada.
- Servicio JSON bajo `app_data_dir`.
- Manifests, versiones inmutables y ejecuciones separadas.
- Reejecución con parámetros y detección de schema drift.
- HTML autocontenido sin JavaScript.
- Vista de impresión y diálogo del sistema.
- Resultados no persistidos por defecto.

### Cierre

- Guardar, cerrar, abrir y reejecutar crea una ejecución nueva sin alterar la versión.
- Una explicación conserva procedencia y puede modificarse por patch.
- HTML abre sin red y corresponde a la ejecución elegida.
- Impresión funciona en Linux, Windows y macOS.
- Corrupción o escritura interrumpida conserva la última versión válida.

Estimación relativa: entre 4 y 6 unidades.

## F5: gates opcionales fuera del MVP

### Objetivo

Evaluar por separado superficies abiertas y PDF automático. No existe compromiso de implementarlas.

### Superficies abiertas

Requieren spec propia, CSP restrictiva, WebView o iframe sin capacidades Tauri, red bloqueada, protocolo mínimo, cuotas, watchdog, fuzz de mensajes y pruebas de CPU y memoria. Un sandbox de iframe por sí solo no constituye aislamiento suficiente.

### PDF automático

Requiere spike con una solución publicada y firmada, medición de tamaño, memoria, tiempo, actualizaciones y licencias. HTML e impresión manual siguen siendo el fallback.

### Cierre

La decisión es `go` o `no go` por cada gate. Una demo visual no basta. Si un bucle o presión de memoria puede bloquear la app, el gate se rechaza.

Estimación relativa de la fuente revisada: al menos entre 4 y 6 unidades por gate.

## Casos de error

- Una fase depende de una compuerta no cerrada.
- El prototipo usa una API de CLI no estable.
- El cambio rompe el flujo manual o añade coste en reposo.
- Una prueba de plataforma falla y se intenta declarar soporte parcial sin documentarlo.
- Un contrato implementado permanece solo en esta nota temporal.

En estos casos la fase no se cierra. Se reduce alcance, se rediseña o se registra una decisión explícita.

## Pruebas

Cada fase ejecuta sus criterios de [pruebas y aceptación](11-pruebas-y-aceptacion.md), los checks del playbook aplicable y el plan de áreas de CI. F2 y F4 requieren pruebas de aplicación real y de servidor real. F3 y F4 requieren pruebas de recursos y de los tres WebViews.

## Ficheros del repositorio que toca

El detalle por tema está en los specs anteriores. Además, cada fase implementada actualiza:

- `tools/architecture/model.json`.
- `tools/ci/areas.json`.
- `tests/inventory.json`.
- `app/src/lib/backend.test.ts` cuando agrega IPC.
- `app/src/lib/i18n/messages/` en los cinco idiomas de la app.
- Documentos permanentes y sus pares de idioma.

## Specs relacionados

- [Visión y alcance](01-vision-y-alcance.md).
- [Pruebas y aceptación](11-pruebas-y-aceptacion.md).
- [Riesgos y preguntas abiertas](13-riesgos-y-preguntas-abiertas.md).
