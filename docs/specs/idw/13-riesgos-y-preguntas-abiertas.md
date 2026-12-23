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

**Abierta:** A2UI, subconjunto o formato propio. Se decide en F3 con seguridad, binding SQL, concurrencia, accesibilidad, exportación, coste y neutralidad de proveedor.

### Límites operativos

**Abierta:** timeout, filas, bytes, nodos, profundidad, puntos, categorías, versiones, artefactos y almacenamiento. Deben fijarse con mediciones antes de cerrar F2, F3 y F4.

### Ambigüedad de nombres

**Resuelta:** cuando un objeto existe en varios esquemas se devuelven candidatos y no se actúa. También si los nombres solo cambian en mayúsculas entre esquemas: elegir uno sería adivinar.

### Transporte posterior a F0

**Resuelta:** se conserva HTTP local autenticado. Funciona igual con ambos CLI, no necesita un binario más y la superficie es un puerto de `127.0.0.1` que exige una capacidad de 256 bits y muere con la sesión.

### Retención de filas

**Abierta:** si se permitirán instantáneas, por cuánto tiempo y con qué cifrado y borrado. El MVP no las persiste.

### Borrado de artefactos

**Abierta:** papelera recuperable o borrado definitivo. Debe alinearse con el comportamiento de archivos SQL.

### Layout de diagramas

**Abierta:** algoritmo propio o dependencia publicada. Debe cumplir límites, accesibilidad, exportación estática y coste en reposo.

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
