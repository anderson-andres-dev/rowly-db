---
name: rowly-ui-discipline
description: Reglas obligatorias de interfaz de Rowly DB. Úsala al diseñar, revisar o implementar cualquier interfaz de la app de escritorio, en especial reportes, visualizaciones, explicaciones, el agente de IA, permisos y diálogos. Use it for any Rowly DB UI design, review or implementation.
---

# Disciplina de interfaz de Rowly DB

Las skills externas son auxiliares. Ante un conflicto mandan, en este orden: la seguridad, los requisitos del producto, la identidad actual de Rowly y estas reglas.

Varias skills externas suponen otro producto (tokens `--sds-*`, software de protección de datos, React). Ignora esos supuestos.

## Fuente de verdad

- Tokens: `app/src/lib/styles/tokens.css`.
- Controles: `app/src/lib/styles/buttons.css`, `controls.css`, `tabs.css`, `tooltip.css`, `alert-dialog.css`, `review-dialog.css`, `native.css`.
- Temas: `app/src/lib/theming/palettes.ts` y `theme.ts`.
- Componentes: `app/src/lib/components/`.
- Teclado y foco: `app/src/lib/workspace/commands.ts`, `keybindings.ts`, `focusZones.ts`.
- Textos: `app/src/lib/i18n/messages/`.
- `DESIGN.md` y `PRODUCT.md` de la raíz describen la web. No son autoridad para la app.

Lee el archivo antes de afirmar un valor.

## Sistema de diseño

- Reutiliza botones, campos, `Select`, `Checkbox`, diálogos, pestañas, menús, tooltips, iconos Lucide y atajos existentes.
- Solo tokens semánticos. No inventes colores, tipografías, radios, sombras, espaciados ni componentes duplicados.
- Valores actuales: espacio 4, 8, 12, 16, 20 y 24 px. Radio 6 px en controles, 8 px en menús, 12 px en diálogos. Movimiento 150 ms en color y respuesta, 200 ms en lo que se desplaza (`motion.ts`), cero con movimiento reducido. Lo que se repite todo el tiempo o se hace con el teclado (cambiar de pestaña) no anima el contenido.
- Conserva todos los temas y sus variantes. One Dark, Dracula y Nord no tienen claro.
- Cinco idiomas: español, inglés, portugués de Brasil, francés y alemán. Ningún texto visible dentro de un componente.
- Foco visible, todo operable por teclado, contraste AA. El color nunca es la única señal.
- Densidad de escritorio. No es un dashboard web ni una landing.

## Jerarquía y composición

- Jerarquía con espacio, alineación, tamaño, contraste y agrupación. No con bordes.
- Un foco visual por región. Una acción primaria por vista o diálogo.
- No conviertas cada cifra, paso o concepto en tarjeta.
- Cada tarjeta, línea, separador, título, badge o acento necesita una función verificable.
- Sin subtítulos ni etiquetas que repitan lo visible.
- Sin píldoras indiscriminadas, contenedores anidados, títulos gigantes ni gradientes decorativos.
- Muestra lo necesario para operar. El detalle queda bajo demanda.
- Quitar es quitar: no dejes oculto lo que se elimina.

## Textos

- Antes de reescribir, decide si el texto se puede eliminar.
- Sin rayas, guiones medios ni puntos medios como separadores decorativos.
- Sin emojis, eslóganes, exclamaciones ni tono complaciente.
- No expliques lo evidente ni decisiones internas.
- Botones con acción concreta. Estados breves. Errores con causa y solución.
- No ocultes lo necesario para autorizar, entender datos o evitar errores.

## Agente y flujo

- No hay chat propio. El usuario escribe en la terminal integrada y el resultado sale en pestañas existentes.
- No hay modos, asistentes por pasos ni botones «Siguiente».
- El agente no ocupa ni bloquea la app. La terminal sigue disponible.
- Estado real del CLI: conectado, sin sesión, no instalado o no disponible.
- El login lo hace el CLI. Rowly no guarda credenciales del proveedor.
- Cada instrucción lleva conexión, esquema, pestaña activa e id del recurso. Cambiar de pestaña no cambia el destino de una operación en curso.
- Si hay varios destinos posibles, se pregunta breve.

## Reportes y explicaciones

- El modelo entrega una especificación validada. Nunca JavaScript. HTML, CSS y SVG solo en el bloque de dibujo aislado de `docs/specs/idw/07-renderer-declarativo.md`.
- La maqueta `docs/specs/idw/mockups/index.html` es la referencia visual del agente, sus reportes y explicaciones.
- Modificar actualiza el mismo reporte. No crea pestañas nuevas.
- Cambio visual: reutiliza datos. Cambio de criterio: reejecuta.
- La vista anterior sigue visible durante la carga y ante un fallo. La carga se marca solo en la región afectada.
- Deshacer recupera una revisión del reporte. No revierte SQL ejecutado.
- SQL, filtros y gráficos deben coincidir. No prometas un filtro que la consulta no tiene.
- Datos de ejemplo se identifican. Un resultado parcial se indica.
- Encabezado: título, filtros vigentes y acciones compactas. El gráfico o la tabla es el centro.
- Advertencias junto al problema, con su evidencia bajo demanda.

## Seguridad y permisos

La simplificación visual no debilita las protecciones.

- El CLI se lanza sin shell, archivos ni red propios. Verifica las restricciones reales de cada CLI.
- Un `SELECT` puede tener efectos. No asumas que es inocuo.
- El agente modifica datos con un permiso que se pide una vez. Eliminar, vaciar y todo cambio en producción se confirman siempre, con conexión, entorno y efecto conocido; el SQL exacto, plegado. Aprobación de un solo uso, ligada al SQL y al contexto, con vencimiento. Se revalida antes de ejecutar.
- Ninguna acción destructiva viene preseleccionada.
- Compartir información es un permiso aparte, para todos los agentes. Los dos se quitan en Ajustes y el agente no puede cambiarlos.
- No prometas garantías que la implementación no demuestra.

## Antes de dar por bueno un mockup

- Se reconoce Rowly: explorador, pestañas, terminal y teclado.
- Están los estados: sin sesión, carga, actualización, error, cancelado, sin datos, permisos y confirmaciones.
- Probado con ventana estrecha, claro y oscuro, movimiento reducido, foco, contraste y textos largos en alemán.
- Revisado en capturas reales, no solo en el código.
- Declara decisiones pendientes y riesgos.
