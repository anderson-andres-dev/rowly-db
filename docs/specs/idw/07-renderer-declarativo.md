# Renderer declarativo y catálogo de componentes

## Propósito

Definir cómo Rowly DB representa superficies generadas sin ejecutar código del modelo.

## Alcance

Este spec cubre esquema, validación, catálogo, tokens, composición, diagramas, accesibilidad, límites y patches. El significado de reportes y explicaciones se define en el spec vecino.

## Base verificada

- Rowly DB resuelve Svelte 5.57.1 en `docs/map/STACK.md:68`.
- No existe todavía una dependencia de gráficos en `app/package.json:17-48`. El MVP agrega Apache ECharts 6.1.0 (Apache-2.0).
- Los tokens semánticos, de espacio, radio, movimiento y tipografía existen en `app/src/lib/styles/tokens.css:26-114`.
- `DataGrid` virtualiza filas y limita el DOM a lo visible más un margen en `app/src/lib/components/results/DataGrid.svelte:148-165`.
- La app tiene una CSP estricta desde F1. Aun así, el MVP no ejecuta JavaScript del modelo y aísla su marcado.

## Contrato

- El modelo produce una definición de datos. No produce Svelte, JavaScript ni nombres de componentes importables. Solo el nodo `drawing` contiene marcado: SVG y su CSS.
- Solo se montan tipos registrados y propiedades conocidas.
- La definición completa se valida antes de cambiar la superficie visible.
- Las piezas usan tokens y variantes semánticas. El modelo no elige sus colores, fuentes ni posiciones.
- Dentro de `drawing` el modelo dispone libremente, con los colores y la fuente de Rowly DB.
- Cada control reutiliza una única pieza compartida. El renderer no clona botones, campos, tablas ni diálogos.
- Todos los controles son operables por teclado, tienen foco visible y respetan movimiento reducido y contraste.
- El trabajo es proporcional a lo visible. Los límites de nodos, profundidad, texto, filas, categorías y puntos se aplican antes de montar.
- Una definición inválida conserva la última versión válida.
- La shell del renderer no agrega separadores ni títulos de sección. Un título del contenido es un nodo semántico del artefacto.

## Diseño

### Sobre del documento

Toda superficie incluye:

- `schemaVersion`.
- `surfaceId`.
- `kind`, con valor `report` o `explanation` en el MVP.
- `revision`.
- Nodo raíz.
- Referencias a datasets y evidencias.
- Parámetros y acciones del host permitidas.

Los nodos tienen ID estable, tipo cerrado y propiedades tipadas. Las referencias usan IDs, no índices de arrays.

### Catálogo inicial

El catálogo es el de la [maqueta](mockups/index.html). No se agregan piezas sin pantalla.

| Nodo | Contenido |
|---|---|
| `metric` | Cifra protagonista con variación |
| `figures` | Cifras secundarias |
| `barList` | Ranking con barra, marca de comparación y «más» |
| `stackedBar` | Partes de un total con leyenda |
| `lineChart` | Serie con el punto del periodo activo |
| `chart` | Uno de los 46 tipos de `app/src/lib/report/charts/catalog.ts`, con el papel de cada columna |
| `ideaSteps` | Pasos ilustrados de una idea |
| `querySteps` | Cláusulas de una consulta |
| `code` | SQL bajo demanda |
| `notice` | Estado en la pieza, con una acción del host |
| `drawing` | Marcado aislado |

Los parámetros declarados (mes, ciudad, comparar) generan controles compartidos. Cambiarlos vuelve a ejecutar lecturas sin llamar al agente. Nunca ejecuta escrituras.

La disposición es una retícula de 12 columnas (`app/src/lib/report/layout.ts`). El agente decide contenido y orden, y puede pedir un ancho semántico: `third`, `half`, `twoThirds` o `full`. Rowly DB completa cada fila.

### Gráficos

Un solo adaptador importa Apache ECharts, con renderizado SVG y en un trozo diferido que se descarga con el primer gráfico. El modelo entrega series y semántica en el contrato de Rowly DB, nunca opciones de ECharts. El tema sale de los tokens. Las listas, barras apiladas y pasos son componentes propios.

Una serie usa un solo tono. Varias series usan la paleta categórica del tema, cuyo contraste comprueba `palettes.test.ts`.

`get_chart_catalog` recibe el tema del reporte y devuelve las preguntas habituales de ese dominio y los tipos que las responden (`charts/guide.ts`). Así un reporte de asistencia no repite la forma de uno de ventas.

### Bloque de dibujo

Permite al agente dibujar lo que las piezas no cubren.

- Se limpia antes de montar, con lista permitida de etiquetas, atributos y propiedades CSS. Sin scripts, eventos, formularios, enlaces, `meta`, ni URL externas.
- Se monta en un `iframe` con `sandbox` sin `allow-scripts` y CSP `default-src 'none'; style-src 'unsafe-inline'`.
- Recibe las variables de color y la fuente del tema. No recibe datos de filas.
- Tiene proporción fija, límite de tamaño y de nodos, y texto alternativo obligatorio.
- Un validador devuelve al agente cortes, choques y contraste insuficiente.
- Las animaciones son CSS y se apagan con movimiento reducido.

**No verificado:** antes de habilitarlo hay que probar en WebKitGTK, WebView2 y WKWebView que el marco no alcanza IPC, red ni navegación. Si no pasa, el MVP sale sin `drawing` y se informa al usuario.

### Diseño adaptable

El renderer elige variantes por espacio disponible. El modelo puede expresar prioridad y ancho semántico, pero no píxeles absolutos. En un espacio estrecho, el grid reduce columnas, los gráficos conservan etiquetas accesibles y los controles permanecen alcanzables por teclado.

### Validación

La validación ocurre en este orden:

1. Tamaño serializado.
2. Versión del esquema.
3. Forma y tipos.
4. Profundidad, cantidad de nodos y longitud de texto.
5. IDs únicos y referencias existentes.
6. Reglas de composición.
7. Referencias a datasets y acciones permitidas.
8. Límites específicos del componente.

Se rechazan propiedades desconocidas. No se corrige silenciosamente una definición del modelo.

### Cambios incrementales

Cada patch declara `baseVersion`. La aplicación lo valida y lo aplica de forma atómica. Se permiten operaciones sobre IDs y campos autorizados. Se rechazan rutas por índice frágil, cambios de esquema, referencias rotas y revisiones obsoletas.

Solo una revisión validada se vuelve visible y se puede guardar. Deshacer y rehacer mueven entre revisiones válidas.

### Formato A2UI o propio

**Resuelta:** esquema propio. La razón está en [Decisiones de F3](13-riesgos-y-preguntas-abiertas.md#decisiones-de-f3). Se comparó:

- Catálogo cerrado y validación estricta.
- Versionado y migración.
- Patches atómicos con control de concurrencia.
- Binding seguro a datasets SQL y parámetros tipados.
- Diagramas de explicación y procedencia.
- Accesibilidad, teclado y exportación estática.
- Coste de bundle, runtime y recursos en reposo.
- Neutralidad frente a Claude y Codex.
- Madurez, licencia y compatibilidad con el ciclo de releases de Rowly DB.

La decisión se documenta antes de congelar `schemaVersion: 1`.

## Casos de error

- Versión de esquema desconocida.
- Tipo o propiedad no registrada.
- Referencia rota, ciclo o ID duplicado.
- Profundidad, tamaño, filas, categorías o puntos por encima del límite.
- Acción de host no permitida.
- Patch para una revisión obsoleta.
- Componente que falla al montar o al medir.
- Dataset ausente, truncado o incompatible con el binding.

El renderer muestra un error simple y conserva la versión anterior. No muestra el JSON completo al usuario salvo en una herramienta de diagnóstico explícita.

## Pruebas

- Esquemas válidos e inválidos por cada componente.
- Fuzz de definiciones, referencias, profundidad y tamaños.
- Patch atómico, versión obsoleta, operación prohibida, deshacer y rehacer.
- Navegación completa por teclado, lector de pantalla, foco, contraste y movimiento reducido.
- Temas claro y oscuro sin valores visuales del modelo en las piezas.
- Marcado adversarial en `drawing`: scripts, eventos, URL, `meta refresh`, CSS de fuga y tamaños excesivos.
- Límites de puntos y categorías antes del montaje.
- Tabla grande con virtualización y recursos acotados.
- Ocultar, mostrar y cerrar superficies no deja listeners, timers ni nodos.
- Snapshot visual en Linux, Windows y macOS para un conjunto pequeño y estable.

## Ficheros del repositorio que toca

- Nuevos `app/src/lib/report/schema.ts`, `validate.ts` y `patch.ts`.
- Nuevo `app/src/lib/components/report/ReportSurface.svelte`.
- Componentes cerrados bajo `app/src/lib/components/report/`.
- `app/src/lib/styles/tokens.css`, solo si falta un token semántico reutilizable.
- `app/src/lib/components/results/DataGrid.svelte` y una pieza compartida extraída para tabla de solo lectura.
- Mensajes i18n y pruebas de componentes.
- `app/package.json` y `docs/map/STACK.md`, por Apache ECharts.

## Specs relacionados

- [Reportes y explicaciones dinámicas](08-reportes-y-explicaciones.md).
- [Exportación](10-exportacion.md).
- [Riesgos y preguntas abiertas](13-riesgos-y-preguntas-abiertas.md).
