# Riesgos y preguntas abiertas

## Propósito

Registrar los riesgos que pueden bloquear IDW, sus mitigaciones y las decisiones que todavía requieren resolución.

## Alcance

Este spec reúne incertidumbres transversales. No reabre las decisiones obligatorias del [índice](README.md#decisiones-tomadas).

## Contrato

- Un riesgo bloqueante tiene prototipo o prueba antes de habilitar la capacidad afectada.
- Una decisión abierta se resuelve en la fase que la necesita, no por anticipado.
- Una afirmación técnica no comprobada se marca como **No verificado**.
- Un resultado adverso puede reducir alcance o producir un `no go`.
- Ninguna decisión permite eludir guard, consentimiento, dueño único, i18n o aislamiento entre ventanas.

## Riesgos bloqueantes

### Aprobación reutilizable

El backend actual compara una clasificación, no el SQL exacto. Un llamador nuevo podría reutilizar una confirmación para otro texto de la misma clase.

Mitigación: ticket exacto de un solo uso y pruebas de modificación, replay, expiración, ventana y reconexión. Bloquea `run_query`.

### Salida de datos

Filas, comentarios y mensajes de error pueden contener datos sensibles o prompt injection.

Mitigación: cero valores por defecto, consentimiento separado, allowlist de metadatos, límites antes de serializar y datos canario. Bloquea cualquier respuesta MCP con filas.

### Sesión en ventana incorrecta

Una capacidad o respuesta mal correlacionada podría operar otra ventana o una conexión reconectada.

Mitigación: vínculo capturado en Rust, generación monotónica, `Channel` por sesión y pruebas con dos ventanas. Bloquea F1.

## Riesgos altos

### Compatibilidad del CLI

Los flags, versiones, planes y términos pueden cambiar.

Mitigación: matriz versionada, detección de ejecutable, cliente falso en CI y smoke manual por CLI. Rowly DB nunca manipula tokens del proveedor.

**No verificado:** versiones mínimas que se prometerán, flags estables a largo plazo y compatibilidad contractual de cada plan en la fecha de implementación.

### MSRV de `rmcp`

Verificado: `Cargo.toml:16` declara Rust 1.85. La publicación consultada de [`rmcp`](https://crates.io/crates/rmcp) declara Rust 1.88. El dueño acepta elevar el MSRV.

Mitigación: fijar una release publicada en F0, elevar toolchains y ejecutar todo el workspace. **Resuelta en F0:** `rmcp` 3.17.0 y Rust 1.88, solo en la app; el resto del workspace conserva su mínimo.

### HTML y JavaScript generado

La CSP era nula; F1 la activó, sin scripts en línea ni orígenes remotos. La capability por defecto permite WebViews, diálogos, portapapeles y apertura de URL en `app/src-tauri/capabilities/default.json:4-20`. Un iframe con scripts tampoco limita de forma fiable CPU y memoria.

Mitigación: el MVP no ejecuta JavaScript del modelo. HTML, CSS y SVG van solo en `drawing`, limpios y en un marco sin scripts, según [07](07-renderer-declarativo.md). JavaScript sigue en F5 con spec, CSP, capabilities mínimas y harness adversarial.

### SQL de lectura costoso

Una lectura puede ser cara, bloquear recursos o devolver demasiados datos aunque no modifique la base.

Mitigación: timeout real, cancelación, límites de filas y bytes, y presupuestos por herramienta. Los valores concretos están **Abiertos** para F2.

## Riesgos medios

### PDF entre plataformas

Tauri 2.11.6 no ofrece la misma API Rust de impresión en todos los sistemas. `window.print()` abre el diálogo, pero el resultado depende del WebView y del driver de impresión.

Mitigación: HTML autocontenido, vista de impresión y matriz real en Linux, Windows y macOS. PDF automático queda fuera del MVP.

### Concentración en `Workspace.svelte`

Parte de las operaciones de foco, terminal y mosaico vive dentro del componente grande.

Mitigación: extraer casos de uso pequeños al necesitarlos. No reescribir el workspace ni exponer handlers privados al agente.

### Escala y corrupción del almacén JSON

Archivos incompletos, índices corruptos o miles de artefactos pueden degradar el arranque.

Mitigación: versiones inmutables, rename atómico, índice reconstruible, cuotas y prueba con 1 000 artefactos. Los límites están **Abiertos**.

### Multiplicación de recursos

Varios reportes podrían multiplicar grids, listeners, consultas o memoria.

Mitigación: trabajo proporcional a lo visible, virtualización, superficies ocultas inactivas y pruebas de ciclos.

### Schema drift

Una versión guardada puede referenciar columnas que cambiaron.

Mitigación: validar columnas y tipos en cada ejecución. **Abierta:** permitir remapeo asistido o exigir una nueva versión manual.

## Decisiones abiertas

### Formato del renderer

**Resuelta en F3:** formato propio. Ver [Decisiones de F3](#decisiones-de-f3).

### Límites operativos

**Resuelta:** ver los límites en las decisiones de F2, F3 y F4.

### Ambigüedad de nombres

**Resuelta:** cuando un objeto existe en varios esquemas se devuelven candidatos y no se actúa. También si los nombres solo cambian en mayúsculas entre esquemas: elegir uno sería adivinar.

### Transporte posterior a F0

**Resuelta:** se conserva HTTP local autenticado. Funciona igual con ambos CLI, no necesita un binario más y la superficie es un puerto de `127.0.0.1` que exige una capacidad de 256 bits y muere con la sesión.

### Retención de filas

**Abierta:** si se permitirán instantáneas, por cuánto tiempo y con qué cifrado y borrado. El MVP no las persiste.

### Borrado de artefactos

**Abierta:** papelera recuperable o borrado definitivo. Debe alinearse con el comportamiento de archivos SQL.

### Layout de diagramas

**Resuelta en F3:** ninguno. Los pasos los coloca Rowly DB y lo demás se dibuja en `drawing`.

### Decisiones de F2

- **Conexión propia.** El SQL del agente corre en una conexión nueva que se cierra al terminar, no en la sesión de la consola: no puede confirmar ni abortar una transacción del usuario. A cambio, `BEGIN`, `SET` y `USE` no duran entre llamadas, y la herramienta lo dice.
- **Lectura demostrada.** Una lectura corre en una transacción de solo lectura. Si el servidor la rechaza porque modifica por dentro, se pide como modificación. Las funciones que esa transacción no frena (archivos, otras sesiones, otros servidores) están declaradas por motor en `side_effect_functions` y cuentan como modificación. Queda fuera una función propia escrita en un lenguaje sin restricciones que toque algo ajeno a la base.
- **Una sentencia por llamada.**
- **Errores.** El texto del servidor puede llevar valores de las filas, así que no sale. El agente recibe el código, una explicación de Rowly DB y los nombres que él mismo había escrito.
- **Volver a leer.** Paginar, ordenar, filtrar, contar o exportar un resultado del agente corre igual que la primera vez: conexión propia, solo lectura y mismos límites (la exportación no los tiene).
- **Modificación aprobada.** Se lee hasta el final para no deshacerla, y su desenlace llega siempre a la Salida, aunque la sesión se cierre. Si la conexión se rompe tras enviarla, se dice que no se sabe.
- **Límites.** 30 s, 500 filas y 4 MB en la app; 100 filas y 64 KB hacia el agente. El ticket dura 2 minutos y el diálogo caducado espera 1 más.
- **Efecto.** Se cuenta con la misma condición, en solo lectura y con 5 s de plazo. Si no se puede contar, se dice.
- **Dónde se ve.** El resultado sale en una pestaña de resultado del agente, que se va reemplazando, detrás de la terminal: no se le quita al usuario lo que está mirando.
- **Quitar el permiso.** Un solo botón para todos los agentes de esa conexión y para todas las ventanas.
- **Teclas de camino.** Los diálogos ignoran Intro, Espacio y Escape durante medio segundo, porque aparecen mientras se escribe en la terminal.

### Decisiones de F3

- **Aislamiento de `drawing` en WebKitGTK: pasa.** 28 ataques (scripts, eventos, navegación, formularios, `meta refresh`, SVG, CSS, fuentes, marcos y enlaces con clic) dentro de un `iframe` con `sandbox` vacío y CSP propia: ninguna petición a la red, ningún acceso a la app y ninguna navegación. En una página normal, 25 de ellos sí actuaban. WebView2 y WKWebView quedan sin verificar.
- **Formato propio, no A2UI.** A2UI llegó a 1.0 en 2026 y sus renderers publicados son para React, Angular, Lit, Flutter, SwiftUI y Compose, no para Svelte. Tampoco define datasets SQL, parámetros con tipo, revisiones ni procedencia. Habría que escribir el renderer y además extender el protocolo. El formato propio es un catálogo cerrado de ocho piezas con un solo esquema para la herramienta y para la ventana.
- **Lista plana.** Los nodos van en orden de importancia y Rowly DB los coloca. Sin árbol no hay ciclos ni profundidad que limitar.
- **`drawing` es solo SVG.** El spec permitía también HTML. Con SVG se comprueba antes de montar que ningún texto se corte, se encime o use un color sin contraste.
- **Parámetros.** Un mes, opciones (fijas o leídas de la base) y comparar con el mes anterior. Son los de la maqueta.
- **Límites.** 12 piezas, 8 datasets, 3 parámetros, 36 meses, 256 KB por definición, 500 filas por dataset, 3 lecturas a la vez, 20 pasos de historial y 300 elementos por dibujo.
- **Totales parciales.** Si no llegan todas las filas, Rowly DB cuenta cuántas hay, lo dice en la cifra y se lo dice al agente para que agregue en SQL.
- **Deshacer** incluye los cambios de parámetros del usuario: es un solo historial de lo que se vio. Vuelve con los datos leídos entonces.
- **Quién gana.** Si el usuario cambia un parámetro mientras el agente modifica, gana el usuario y el agente recibe un conflicto.
- **Señalar una pieza** pega su nombre en la terminal del agente. Se pega, no se teclea: un diálogo del CLI no lo toma por una respuesta. «Explicar de nuevo» deja escrita la petición y la envía el usuario.
- **Crear mientras se escribe.** Si el foco está en un editor, el reporte se crea detrás y su pestaña lo avisa.
- **Procedencia.** Lo que explica una consulta tiene que estar en su SQL tal cual; Rowly DB lo comprueba. Lo demás lo declara el agente como simulado o deducido.
- **Sin conexión** tarda hasta 10 s en saberse: es el plazo de conexión de la app.

### Decisiones de F4

- **Dónde se guardan.** `idw/reports/<id>/`, con `manifest.json`, `v<N>.json` y `uses.jsonl`. Cada versión lleva también los datos del manifest, así que este se puede rehacer.
- **Sin índice.** Listar lee solo los manifests. Con 1 000 reportes sintéticos la prueba completa, que también los crea, tarda milisegundos. Un índice aparte sería un segundo dueño.
- **Límites.** 2 MB por versión, 50 versiones por reporte, 1 000 reportes, 256 KB de registro (más el anterior) y 16 MB por HTML.
- **Borrar** manda la carpeta a la papelera del sistema, como los archivos SQL, con el título en el nombre. Al restaurarla vuelve a su sitio.
- **Conflicto.** Si otra ventana guardó antes, no se sobrescribe nada: se avisa, y guardar de nuevo crea una copia.
- **Un archivo dañado** no estorba a los demás. Se usa la última versión sana; si no hay ninguna, no aparece en la lista, o avisa al abrirlo, y su carpeta queda en disco. La lista no abre cada versión, así que puede mostrar el último título hasta que se abra.
- **Al abrir** se comprueba la definición como si viniera del agente y se vuelve a consultar. Un valor elegido que ya no existe vuelve al inicial.
- **Dónde se ven.** Bajo el explorador, solo los de esa conexión y solo si hay alguno. La maqueta no mostraba esta lista.
- **Al eliminar una conexión**, sus reportes van a la papelera y el diálogo lo dice.
- **Un reporte borrado en otra ventana** deja de decir «Guardado» en esta.
- **Cerrar sin guardar** no pregunta: un reporte es una vista de datos que se puede volver a pedir.
- **Exportar** toma lo que se ve, guardado o no. Va siempre en claro, con el nombre de la conexión, la fecha de lectura y la versión, si lo que se ve es lo guardado. Un reporte no lleva su SQL; la explicación de una consulta sí lleva los fragmentos que explica, porque son su contenido. Nunca host ni usuario.
- **Ranking largo.** El HTML trae el resto plegado; en papel queda «+N más».
- **Imprimir** usa `window.print()` en la misma ventana, con una hoja aparte que solo existe en papel. Una ventana dedicada necesitaría permisos propios. En macOS lo abre Tauri con el permiso `core:webview:allow-print`. El PDF lo crea el diálogo del sistema.
- **Registro de exportación.** Se anota junto al reporte guardado, sin la ruta del archivo: puede llevar nombres privados. Abrir el diálogo de impresión cuenta como impresión, porque el sistema no dice si se canceló.

## Contradicciones detectadas

### Concepto original y stack real

El concepto original propone React, componentes React y Playwright. Rowly DB usa Svelte 5, Vitest, Tauri 2 y su propio E2E. Estos specs sustituyen esa arquitectura por componentes Svelte y pruebas del repositorio.

### Orquestador interno y decisión de producto

El concepto original incluye adaptadores de proveedor y un orquestador dentro de la app. La decisión vigente usa el CLI oficial como agente y Rowly DB como servidor de capacidades. No se implementa un chat ni un proveedor interno.

### Confirmación documentada y código actual

La propiedad deseada exige aprobación del SQL exacto. El código actual compara `DestructiveStatement` en `app/src-tauri/src/commands/query.rs:148-153`. F2 debe corregirlo antes de exponer SQL por MCP.

### Política de escritura

El guard actual confirma toda escritura solo en producción y permite algunas escrituras fuera de producción, como prueba `crates/engine/src/execution_guard.rs:1366-1369`. La decisión de IDW exige confirmación de toda modificación en cualquier entorno.

### Terminal y credenciales

`docs/ARCHITECTURE.md:302-313` describe la terminal como trabajo manual y afirma que Rowly DB no escribe ni pasa credenciales. El código actual sí permite iniciar un cliente de base y pasar su contraseña en el entorno de ese proceso en `app/src-tauri/src/terminal.rs:193-231`. La sesión de agente debe ser un tercer tipo explícito y nunca recibir esa contraseña. La documentación permanente necesita corregirse al implementar F0.

### PDF del concepto y Tauri

El concepto trata PDF como salida directa. En Tauri 2.11.6 la API Rust de impresión no es uniforme. El MVP adopta diálogo del sistema mediante `window.print()` y no promete PDF automático.

## Casos de error

- Una decisión abierta se implementa sin registrar su criterio.
- Un riesgo bloqueante se acepta solo con una demo.
- Un límite queda infinito o depende del modelo.
- Un cambio de CLI o dependencia rompe la matriz soportada.
- La documentación temporal contradice una garantía ya migrada.

## Pruebas

- Cada riesgo bloqueante aparece como propiedad negativa en [pruebas y aceptación](11-pruebas-y-aceptacion.md).
- Los spikes de F0, F2, F3 y F5 publican mediciones y resultado `go` o `no go`.
- Las decisiones resueltas agregan tests, inventario y fuente permanente antes de cerrar su fase.
- La revisión final comprueba que no queden afirmaciones `No verificado` dentro de contratos implementados.

## Ficheros del repositorio que toca

Según la decisión o riesgo:

- `Cargo.toml`, `Cargo.lock` y stack generado.
- `app/src-tauri/src/terminal.rs`, `state.rs`, `commands/query.rs`, capabilities y configuración Tauri.
- `crates/engine/src/execution_guard.rs`.
- `app/src/lib/components/Workspace.svelte` mediante extracciones pequeñas.
- Nuevos módulos de agente, renderer y artefactos.
- Documentación permanente, mapas, CI e inventario al cerrar cada fase.

## Specs relacionados

- [Índice y decisiones](README.md).
- [Seguridad SQL](05-seguridad-sql.md).
- [Fases](12-fases.md).
