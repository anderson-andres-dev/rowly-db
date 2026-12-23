# Exportación

## Propósito

Definir la exportación de artefactos a HTML autocontenido y el flujo de impresión del sistema para obtener PDF.

## Alcance

Este spec cubre serialización estática, estilos de impresión, archivos, procedencia y compatibilidad de plataforma. No cubre la exportación tabular existente ni PDF automático.

## Base verificada

- Tauri 2.11.6 es la versión resuelta en `docs/map/STACK.md:27`.
- En esa versión, la API Rust `WebviewWindow::print()` solo funciona con `wry` en macOS, mientras `window.print()` abre el diálogo en todas las plataformas, según la [documentación de Tauri 2.11.6](https://docs.rs/tauri/2.11.6/tauri/webview/struct.WebviewWindow.html#method.print).
- La exportación actual reejecuta la consulta y transmite filas a un archivo tabular en `app/src-tauri/src/services/export.rs:1-7`. Sus formatos y responsabilidades no corresponden a artefactos.
- El diálogo de guardado ya está permitido por la capability actual en `app/src-tauri/capabilities/default.json:9-20`.

Lo que se decidió al implementarlo está en [Decisiones de F4](13-riesgos-y-preguntas-abiertas.md#decisiones-de-f4).

## Contrato

- Una exportación se liga a una versión de artefacto y a una ejecución concreta.
- HTML es un archivo autocontenido, estático y sin JavaScript.
- El HTML no realiza peticiones de red ni referencia recursos externos.
- Todo texto y dato se escapa según su contexto.
- Los gráficos se serializan como SVG generado por Rowly DB. Un bloque `drawing` se exporta solo tras la misma limpieza que se aplica al montarlo.
- Los estilos derivan de tokens y de una hoja de impresión controlada por Rowly DB.
- PDF se obtiene mediante una vista de impresión y el diálogo del sistema.
- El MVP no promete crear un archivo PDF de forma automática.
- La exportación de artefactos usa un servicio propio y no altera la exportación tabular existente.

## Diseño

### HTML autocontenido

El exportador recibe una revisión validada y una ejecución finalizada. Produce:

- Metadatos mínimos de título, versión y fecha.
- CSS estático de Rowly DB para pantalla e impresión.
- Texto y tablas escapados.
- SVG inline para gráficos y diagramas.
- Indicadores visibles de truncamiento, inferencias y datos simulados.
- Procedencia sin credenciales ni cadenas privadas de conexión.

No incluye scripts, formularios activos, enlaces `file:`, iframes, handlers de eventos ni contenido remoto. La exportación conserva el contenido visible, pero no los controles interactivos del workspace.

### Guardado de HTML

El usuario elige una ruta mediante el diálogo nativo. Rust valida extensión, crea un temporal y renombra. Un archivo existente solo se reemplaza después de la confirmación normal del diálogo de plataforma.

### Impresión y PDF

Rowly DB abre una vista dedicada con la versión y ejecución elegidas. La vista carga solo recursos empaquetados y llama `window.print()` tras completar fuentes, tablas y SVG. El usuario selecciona impresora o guardar como PDF en el diálogo del sistema.

La hoja de impresión define márgenes, saltos, encabezado mínimo, repetición de cabecera de tabla y comportamiento de bloques que no deben partirse. El resultado se prueba en WebKitGTK, WebView2 y WKWebView.

### Registro

El registro de exportación conserva formato, artefacto, versión, ejecución, fecha, estado y referencia local de archivo cuando corresponda. No guarda una segunda copia de los datos.

## Casos de error

- Ejecución incompleta, revisión inexistente o datos truncados no reconocidos.
- Ruta inválida, extensión incorrecta, permiso denegado o disco lleno.
- Texto que intenta cerrar etiquetas o inyectar atributos.
- SVG excesivo o componente sin representación estática.
- Fuente no disponible o carga incompleta antes de imprimir.
- Diálogo cancelado por el usuario.
- Diferencias de paginación entre plataformas.

Cancelar no crea un registro exitoso ni deja temporales. Un componente sin exportador impide la exportación y señala el componente, en lugar de omitirlo silenciosamente.

## Pruebas

- HTML sin scripts, red, recursos externos ni markup sin escapar.
- XSS con texto, nombres de columnas, errores y valores adversariales.
- Documento autocontenido que abre sin Rowly DB y sin red.
- Tabla ancha, varias páginas, SVG, tema claro y contenido truncado.
- Vista de impresión y diálogo en Linux, Windows y macOS.
- Cancelación, ruta inválida, disco lleno y escritura interrumpida.
- La exportación corresponde a la versión y ejecución elegidas aunque el artefacto cambie después.
- La exportación tabular existente conserva sus pruebas y comportamiento.

## Ficheros del repositorio que toca

- Nuevo servicio de exportación de artefactos bajo `app/src-tauri/src/services/`.
- Nuevos comando y dueño frontend para guardar HTML.
- Ruta o ventana Svelte dedicada a impresión.
- Serializadores estáticos junto al catálogo del renderer.
- `app/src-tauri/capabilities/` si la ventana de impresión necesita una capability separada.
- `app/src-tauri/src/services/export.rs` no se amplía con formatos de artefacto. Se mantiene como dueño de exportación tabular.
- Pruebas E2E y snapshots de impresión por plataforma.

## Specs relacionados

- [Renderer declarativo](07-renderer-declarativo.md).
- [Persistencia y artefactos](09-persistencia-y-artefactos.md).
- [Fases](12-fases.md).
