# Área de trabajo y panel del agente

**Estado:** implementado en la rama `feat/area-de-trabajo`, pendiente de aceptación. **Fecha:** 2026-12-28.

**Referencia visual:** [maqueta interactiva](mockups/agente-panel/index.html).

## Propósito

El usuario trabaja con el agente sobre lo que tiene en pantalla, incluido el resultado de su propia consulta, sin cambiar de lugar. La interfaz se mantiene compacta, con pocas líneas, y conserva la identidad de Rowly DB.

La maqueta define la intención. En la aplicación se usan los componentes y tokens reales, por lo que habrá diferencias de detalle; la disposición, la jerarquía y el comportamiento aquí descritos se conservan.

Este documento sustituye en [Interfaz y flujo](14-interfaz-y-flujo.md) el lugar de los resultados del agente y de la terminal.

## Disposición

| Zona | Decisión |
|---|---|
| Barra de título | Explorador, regreso, conexión, botón del agente, ajustes y ventana en una sola fila, sobre el marco. |
| Superficies | Explorador, editor, panel inferior y agente empiezan a la misma altura, redondeados y separados por tono y espacio. La cuadrícula conserva sus líneas. |
| Pestañas de consola | Dentro de la tarjeta del editor, como píldoras; la elegida con el tinte del acento (referencia: DataGrip). |
| Pestañas inferiores | Resultados y terminales en una fila, suaves, con fondo en la activa. |
| Nueva terminal | `+` después de la última pestaña. Al desbordar queda fijo al final, con `»` para la lista; las pestañas pasan por debajo. |
| Tablas del explorador | Se abren en el panel inferior. |
| Tema | El oscuro actual, sin cambios. El botón principal usa un turquesa profundo con texto claro. |

La disposición se inspira en DataGrip 2026 (superficies separadas y árbol con filas redondeadas), con colores e iconos propios.

## Cuadrícula

### Acciones

Todas las acciones están a la vista, en bloques sólidos separados como las tarjetas. A la izquierda va lo que cambia las filas: agregar y eliminar, deshacer y rehacer, revisar y aplicar. A la derecha, buscar y filtros, copiar (con el formato vigente) y exportar, fijar y volver a ejecutar. Cada botón lleva su nombre si hay ancho. Al faltar, se retiran primero los nombres y después las acciones menos usadas, que pasan al menú `···`; el menú solo existe en ese caso. El cálculo está en `results/toolbarFit.ts`.

La búsqueda no ocupa sitio hasta usarla: se abre dentro de la barra, hacia el espacio libre, y resalta las coincidencias.

### Aspecto

La tabla ocupa todo el ancho. La cabecera va sobre un tono propio, con un icono según el tipo de columna (clave, número, texto o fecha) y los números alineados a la derecha. La cabecera y los números de fila marcan todas las columnas y filas que abarca la selección; la fila de la celda activa lleva además un tono propio. Las barras de desplazamiento son finas, con los tokens `--scrollbar-thumb`.

### Menú de columna y tooltips

El menú de columna reúne en la cabecera el nombre, el tipo y dos iconos de orden según el tipo. Debajo, una fila contiene la casilla general, el buscador y el número de valores; con ocho valores o menos se omite. La lista muestra el número de filas de cada valor con una barra proporcional, salvo cuando todos los valores son únicos. El menú se abre bajo el encabezado o, si no hay espacio, encima. Un valor cortado se lee completo en un tooltip al costado del menú; con un menú abierto, los elementos externos no muestran tooltip. Los tooltips de la cuadrícula muestran el tipo de la columna, la condición del filtro o el valor anterior, el nuevo y el autor de un cambio pendiente. El menú de celda encabeza con la columna y el valor.

Los conteos corresponden a las filas cargadas en la página.

El panel tiene dos filas: las pestañas y las acciones del resultado. Al revisar cambios, la segunda muestra el regreso y la elección entre filas y SQL.

El pie es fijo y no tapa datos: a la izquierda la cantidad de filas, al centro la paginación (primera, anterior, rango, filas por página, siguiente, última) y a la derecha la selección, los cambios pendientes con deshacer, rehacer y «Revisar», y la codificación.

La cabecera de columnas es una banda que ocupa todo el ancho. Donde queda contenido fuera de la vista, el borde se desvanece (`scrollFade.ts`): con una máscara en las listas y con velos cortos en la cuadrícula, el editor, la Salida y los reportes. La celda activa se detiene fuera del desvanecido al moverse con el teclado.

El panel se desliza al abrirse y al plegarse, y con movimiento reducido cambia sin animación.

Todo desplazamiento comparte una curva y una duración (`--ease-out` y `--duration-move`, 240 ms; `motion.ts`). El botón de buscar del resultado se abre en campo y empuja a sus vecinos. La marca de la opción elegida viaja entre pestañas, segmentados y secciones de Ajustes. Las pestañas nuevas y las ramas de los árboles se abren paso; una rama con más de 80 elementos aparece sin animación.

### Uso manual

| Acción | Teclado o ratón |
|---|---|
| Moverse | Flechas, `Inicio`, `Fin`, `RePág`, `AvPág`; con `Ctrl`, hasta el borde |
| Editar | Escribir, `Intro`, `F2` o doble clic; `Intro` baja, `Tab` avanza, `Esc` cancela |
| Ordenar | Clic en el nombre de la columna |
| Filtrar | Flecha de la columna o clic derecho en la celda |
| Seleccionar filas | Clic en el número, con `Shift` o `Ctrl` |
| Anular o eliminar | `Supr` («Dejar en NULL»); `Ctrl+Supr` elimina la fila |
| Buscar y paginar | `Ctrl+F`, `Alt+←`, `Alt+→` |

### Revisión y aplicación

Las ediciones, filas nuevas y eliminaciones, del usuario o del agente, se acumulan sin escribirse. «Revisar» muestra la misma cuadrícula solo con las filas afectadas y todas sus columnas, por lo que no se elige cuál identifica la fila. La celda editada muestra el valor anterior tachado y el nuevo, y cada fila se puede quitar. La vista SQL presenta las sentencias con indentación y resaltado.

«Aplicar» abre un diálogo con conexión, entorno, tabla, número de filas nuevas, editadas y eliminadas, y el SQL exacto. Con eliminaciones, «Confirmar» se marca como destructivo y el foco empieza en «Cancelar».

## Consulta y cuadrícula

1. Filtrar u ordenar, por el usuario o por el agente, reescribe con `WHERE` y `ORDER BY` la sentencia que produjo la cuadrícula y marca las líneas cambiadas.
2. Cada sentencia modificada guarda su original y su posición.
3. «Restablecer» aparece junto al recuadro de la sentencia solo si está activa y fue modificada. Reemplaza únicamente ese rango y no descarta los cambios pendientes de filas.
4. Si el usuario edita a mano la sentencia, el original se descarta.
5. El agente conoce el restablecimiento o la aplicación de cambios en el siguiente mensaje del usuario, porque la aplicación no escribe en la conversación del CLI.

La sentencia se reescribe (`rewrite_select`, en `crates/engine/src/rewrite.rs`) solo si es un `SELECT` de una tabla, sin agrupar ni limitar. En los demás casos, y en consultas con parámetros, se filtra la cuadrícula y el texto no cambia. En columnas de texto, la igualdad escrita sigue la intercalación de la base.

## Panel del agente

- Es un panel, no una pestaña, y no tapa la cuadrícula.
- El botón de la barra de título y `Ctrl+Shift+A` lo muestran u ocultan. Sin agente elegido muestra un icono genérico; después, el logo del elegido.
- Sin agente elegido, el panel muestra los agentes disponibles como fichas con su logo y, bajo «Próximamente», los aún no integrados (OpenCode, Gemini CLI, DeepSeek, Kimi, Qwen Code y Copilot CLI) atenuados y deshabilitados. El contenido de cada ficha va centrado; «Iniciar sesión» es una etiqueta neutra. En la maqueta, los logos nuevos proceden de `@lobehub/icons-static-svg` (licencia MIT del paquete; las marcas requieren permiso de sus titulares).
- El selector de la cabecera lista los agentes disponibles con su logo, el modelo o «Iniciar sesión» y la marca del actual; debajo, los logos de los próximos, deshabilitados.
- El icono genérico es un bot (`bot-message-square`), neutro, sin color de acento.
- Posiciones: derecha, abajo o izquierda. Valor inicial: derecha desde 1100 px de ancho de ventana y abajo por debajo. La elección del usuario prevalece y persiste.
- El ancho se ajusta arrastrando el borde (300 a 560 px en la maqueta), también persistente.
- Ocultar el panel no detiene al agente. El botón marca con un punto fijo que está trabajando o que hay cambios por revisar.
- Por dentro es la terminal de Claude Code o Codex. No hay chat propio.

La cabecera ocupa una fila: logo y nombre del agente con su selector, porcentaje de uso y `···` para mover el panel.

No se añaden textos que expliquen lo evidente; la interfaz comunica con estados y controles.

## Trabajo sobre lo visible

1. El contexto que recibe el agente incluye la cuadrícula a la vista, sea de una tabla, de una pestaña de datos o del resultado de una consulta, con las filas seleccionadas. Sin permiso no recibe filas.
2. Un pedido sobre lo visible filtra, marca o propone cambios en esa misma cuadrícula, sin mostrar en ella el texto del pedido.
3. Los cambios de datos quedan en borrador y los aplica el usuario.
4. Ante dos destinos posibles, el agente pregunta.

## Explorador

- Superficie propia, con las acciones actuales en la cabecera: abrir, expandir o contraer, actualizar y ocultar.
- Conexión con punto verde de conectada y selector «1 de N».
- Carpetas con conteo. Cada tabla se despliega con columnas, tipos y clave primaria.
- Fila redondeada al pasar el cursor, con botón de fijar; fila resaltada para la tabla que está a la vista.
- Un clic despliega la tabla y doble clic la abre.
- A media pantalla, la maqueta lo muestra oculto.

## Superficies flotantes

En `floating.js` de la maqueta. Los tooltips llevan solo nombre, atajo y, en un control apagado, el motivo. Los menús son de una línea por opción. Todos comparten una base (`.ui-menu` en `styles/controls.css`): icono a la izquierda, nombre, dato o atajo a la derecha y marca de la opción elegida al final; cabecera y separadores ocupan todo el ancho. Un valor propio se escribe en la última fila y se aplica con `Enter`. En el menú de filas por página, la chincheta fija el tamaño predeterminado. Flechas, `Inicio`, `Fin` y `Esc` operan los menús. Animación de 150 ms, nula con movimiento reducido.

El formulario de conexión encabeza con las iniciales, el color, el motor, el entorno y la dirección, actualizados al editar. Todos los campos van en un solo panel, en tres bloques separados por espacio: identidad, servidor y acceso. Los campos cortos (color, grupo, puerto y guardado de la contraseña) comparten la columna derecha. El color de la conexión tiñe el marco completo. El entorno se muestra en toda la aplicación como un icono con su nombre en el tooltip.

En el tema Rowly, los neutros comparten un matiz y suben de claridad en pasos regulares; los estados y la sintaxis comparten claridad y saturación. `--accent` se reserva para iconos, bordes y texto, y `--accent-solid` para los rellenos con texto encima. Los modales usan `--surface-modal`. En claro, la escala va del marco gris a los paneles laterales (`--surface-side`), al editor y los resultados, y a los menús y modales, que son lo más claro.

Los iconos tienen un trazo de 1,25 px a cualquier tamaño, y de 1,65 px en marcas pequeñas y avisos (`iconStroke.ts`). Miden 12 px como indicador, 14 px junto a texto y 16 px solos.

La pantalla de conexiones es un único panel sobre el marco. Ajustes y el formulario de conexión se construyen como el área de trabajo: un marco (`.ui-frame`) y paneles sólidos (`.ui-panel`, `.set-group`) con `--frame-gap` y `--card-radius`. En Ajustes, un panel de cada sección toma el alto restante: filas de ejemplo y el texto que copiarían en General, una muestra lisa por tema en Tema, vista previa del formato en Editor SQL y novedades de la versión con su arte en Actualizaciones, donde la lista de versiones es una segunda vista. La opción elegida de un control segmentado usa `--control-selected`. El alias de tabla es «Nunca» de fábrica. Atajos muestra un grupo a la vez en dos columnas; la búsqueda abarca todos los grupos.

En Ajustes, una elección entre pocas opciones usa el control segmentado, y el formato del editor se muestra con una vista previa que aplica el formateador real y marca el ancho de línea.

## Funciones nuevas

La maqueta simula sus datos y respuestas. Las siguientes funciones, ya implementadas, no son solo estilo:

- El agente sobre el resultado de una consulta.
- Fila única de resultados y terminales, y pestañas de consola dentro de la tarjeta del editor.
- Panel del agente con tres posiciones.
- Barra de la cuadrícula configurable.
- Revisión sobre la cuadrícula y diálogo de confirmación.
- Reescritura y restablecimiento de la sentencia.
- Menú contextual y ficha de las tablas.
- Elección del shell de una terminal nueva entre los instalados.
- Uso del plan y estado del agente en la cabecera.

## Integración con Claude Code y Codex

Verificado el 2026-12-28 en documentación oficial; puede cambiar y no constituye asesoría legal.

- Con suscripción, la vía admitida es el CLI sin modificar en una terminal, con inicio de sesión del propio usuario. Una interfaz propia sobre `stream-json` o Agent SDK exige API key salvo aprobación de Anthropic ([condiciones](https://code.claude.com/docs/en/legal-and-compliance)).
- Claude Code admite `--settings` con `statusLine` y hooks. `statusLine` entrega modelo, contexto usado y límites de sesión y semana, pero no el nombre del plan. El banner de inicio no se puede ocultar.
- En Codex no se confirmó que la aplicación pueda leer el uso: su cabecera va sin porcentaje.
- Los logos de Claude y OpenAI requieren permiso escrito (`marketing@anthropic.com`, `partnercomms@openai.com`). La aplicación ya los usa en `AgentLogo.svelte`.
- El logo de Codex se muestra sin el fondo blanco, con el símbolo `>_` transparente. Es una modificación de la marca que conviene incluir en la solicitud de permiso.

## Restricciones

- Textos en los cinco idiomas, en `app/src/lib/i18n/messages/`.
- Solo tokens semánticos y componentes existentes, en todos los temas.
- Toda función operable por teclado, con foco visible y contraste AA.
- La simplificación visual no reduce confirmaciones ni permisos.

## Código afectado

| Área | Archivos en `app/` |
|---|---|
| Disposición | `src/lib/components/Workspace.svelte` |
| Fila inferior | `src/lib/components/results/ResultPane.svelte`, `src/lib/components/Terminal.svelte` |
| Cuadrícula y revisión | `src/lib/components/results/DataGrid.svelte`, `ResultPager.svelte`, `TableFilters.svelte` |
| Explorador | `src/lib/components/SchemaTree.svelte` |
| Flotantes | `src/lib/tooltip.ts`, `src/lib/styles/tooltip.css` |
| Trabajo sobre lo visible | `src/lib/agent/context.ts`, `src/lib/data/liveData.ts`, `src-tauri/src/services/agent_tools.rs` |
| Uso y estado del agente | `src-tauri/src/services/agent_launch.rs` |

## Pendiente

- Cambios adicionales de diseño que pida el usuario.
- Permiso de los logos o sustitución por un icono neutro.
- Pruebas de extremo a extremo sobre la nueva disposición.
- Ajuste por uso real de los tiempos de aparición de tooltips y fichas.
