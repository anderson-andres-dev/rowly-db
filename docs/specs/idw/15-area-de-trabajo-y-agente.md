# Área de trabajo y panel del agente

**Estado:** diseño en iteración, sin implementar. **Fecha:** 2026-12-28.

**Referencia visual:** [maqueta interactiva](mockups/agente-panel/index.html).

## Propósito

El usuario trabaja con el agente sobre lo que tiene en pantalla, incluido el resultado de su propia consulta, sin cambiar de lugar. La interfaz se mantiene compacta, con pocas líneas, y conserva la identidad de Rowly DB.

La maqueta define la intención. En la aplicación se usan los componentes y tokens reales, por lo que habrá diferencias de detalle; la disposición, la jerarquía y el comportamiento aquí descritos se conservan.

Al implementarse, este documento sustituye en [Interfaz y flujo](14-interfaz-y-flujo.md) el lugar de los resultados del agente y de la terminal.

## Disposición

| Zona | Decisión |
|---|---|
| Superficies | Explorador, consola, panel inferior y agente son superficies redondeadas, separadas por tono y espacio, sin líneas entre zonas. La cuadrícula conserva sus líneas. |
| Pestañas de consola | Estilo actual de Rowly: contorno de acento, unidas al editor. |
| Pestañas inferiores | Suaves, con fondo en la activa, dentro de su superficie. |
| Panel inferior | Una sola fila: resultados, separador, terminales y `+`. Sin vistas que se alternen ni botón de regreso. |
| Tablas del explorador | Se abren en el panel inferior, junto a los resultados de consultas. |
| Barra de la cuadrícula | Sin cambios respecto de la aplicación actual. |
| Barra de estado | Muestra los pasos de un resultado transformado, por ejemplo `clientes > solo Cuenca`. |

La disposición se inspira en DataGrip 2026 (superficies separadas y árbol con filas redondeadas), con colores e iconos propios.

## Panel del agente

- Es un panel, no una pestaña, y no tapa la cuadrícula.
- El botón `IA` y `Ctrl+Shift+A` lo muestran u ocultan, igual que el explorador. No tiene botón de cerrar propio.
- Posiciones: derecha, abajo o izquierda. Valor inicial: derecha desde 1100 px de ancho de ventana y abajo por debajo. La elección del usuario prevalece y persiste entre sesiones.
- El ancho se ajusta arrastrando el borde (300 a 560 px en la maqueta), también persistente.
- Ocultar el panel no detiene al agente. El botón `IA` marca con un punto fijo que está trabajando o que hay cambios por revisar.
- El punto no parpadea ni hay animaciones de «pensando».
- Por dentro es la terminal de Claude Code o Codex. No hay chat propio.

La cabecera ocupa una fila: logo y nombre del agente con su selector, porcentaje de uso y `···` para mover el panel. No muestra una etiqueta de contexto: con muchas tablas no aporta.

## Trabajo sobre lo visible

1. El contexto que recibe el agente incluye la cuadrícula a la vista, sea de una tabla, de una pestaña de datos o del resultado de una consulta, con las filas seleccionadas. Sin permiso no recibe filas.
2. Un pedido sobre lo visible filtra, marca o propone cambios en esa misma cuadrícula, con pasos que permiten volver.
3. El SQL de la consola no cambia salvo que el usuario lo pida.
4. Los cambios de datos quedan en borrador y los aplica el usuario.
5. Ante dos destinos posibles, el agente pregunta.

Estado actual del código: `hasOwnGrid` (`app/src/lib/stores/queryConsoles.ts`) limita estas acciones a pestañas de tabla y de datos. `gridTab` (`app/src/lib/data/liveData.ts`) responde `not_a_grid` ante el resultado de una consola, y `rowsOf` (`app/src/lib/agent/context.ts`) no lo incluye en el contexto. Es la parte de mayor tamaño del cambio.

## Explorador

- Superficie propia, con las acciones actuales en la cabecera: abrir, expandir o contraer, actualizar y ocultar.
- Conexión con punto verde de conectada y selector «1 de N».
- Carpetas con conteo. Cada tabla se despliega con columnas, tipos y clave primaria.
- Fila redondeada al pasar el cursor, con botón de fijar; fila resaltada para la tabla que está a la vista.
- Un clic despliega la tabla y doble clic la abre.
- A media pantalla, la maqueta lo muestra oculto.

## Superficies flotantes

Tres piezas con la misma anatomía (cabecera, cuerpo y pie opcional), en `floating.js` de la maqueta:

| Pieza | Responde | Comportamiento |
|---|---|---|
| Tooltip | Qué hace y con qué tecla | Aparece a los 450 ms; inmediato al pasar entre controles vecinos. Un control apagado explica el motivo. |
| Ficha | Qué es un objeto | Aparece al detener el cursor, admite que el puntero entre y se fija con clic. |
| Menú | Qué se puede elegir | Icono, nombre, descripción, atajo y marca del valor actual. Flechas, `Inicio`, `Fin` y `Esc`, que devuelve el foco. |

Animación de 150 ms desde el punto de origen, sin animación con movimiento reducido.

| Elemento | Contenido |
|---|---|
| Porcentaje de uso | Sesión y semana con hora de renovación, modelo y contexto usado. Ámbar desde 70%. |
| Selector de agente | Estado de cada uno e «Iniciar sesión» si falta. |
| Mover el agente | Tres dibujos de la pantalla y el atajo para ocultar. |
| `+` | Base de datos (`Ctrl+Shift+D`) y terminales (`Ctrl+Shift+T`) con su ruta. Sin agentes, que viven en su panel. |
| Copiar como | Cantidad de filas, muestra de cada formato y confirmación «Copiado». |
| Nombre de la conexión | Conexiones con motor y host; producción en rojo. |
| Abrir archivo o carpeta | Las dos opciones con su descripción. |
| Ficha de tabla | Columnas, tipos y relaciones. |
| Clic derecho en una tabla | Abrir datos, consultar en la consola, copiar nombre, fijar y preguntar a la IA. |
| Pestaña de resultado y pasos | SQL, filas y tiempo. |
| Marca de sentencia ejecutada | SQL, filas, tiempo y antigüedad. |
| Revisar cambios | El `UPDATE` pendiente. |

## Funciones nuevas

La maqueta simula sus datos y respuestas. Las siguientes funciones no son solo estilo:

- El agente sobre el resultado de una consulta.
- Fila única de resultados y terminales.
- Panel del agente con tres posiciones.
- Menú contextual y ficha de las tablas.
- Muestras en «Copiar como» y antigüedad en la marca de ejecución.
- Elegir `bash`, `zsh` o `fish`: hoy solo se abre la terminal del sistema y se requiere un cambio en el backend.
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
| Explorador | `src/lib/components/SchemaTree.svelte` |
| Flotantes | `src/lib/tooltip.ts`, `src/lib/styles/tooltip.css` |
| Trabajo sobre lo visible | `src/lib/agent/context.ts`, `src/lib/data/liveData.ts`, `src-tauri/src/services/agent_tools.rs` |
| Uso y estado del agente | `src-tauri/src/services/agent_launch.rs` |

La numeración de la primera terminal de base de datos, que hoy aparece como «Base de datos (2)», se corrige junto con la fila inferior.

## Pendiente

- Cambios adicionales de diseño que pida el usuario.
- Permiso de los logos o sustitución por un icono neutro.
- Revisión de la maqueta en tema claro y con textos en alemán.
- Ajuste por uso real de los tiempos de aparición de tooltips y fichas.
