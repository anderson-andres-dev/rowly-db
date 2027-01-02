# Atajos de teclado de Rowly DB

Toda la aplicación se usa sin mouse, de la primera conexión al trabajo diario. Lo que hace el puntero tiene su tecla.

El foco real o el último clic eligen la zona y la fila de pestañas. Las acciones de SQL y datos siguen principalmente a DataGrip. Archivos, pestañas y paneles siguen principalmente a VS Code. Cada reasignación se conserva por identificador y tiene prioridad sobre las teclas de fábrica, incluidos sus alias.

## Mapa de fábrica

| Acción | Tecla | Alias | Referencia |
|---|---|---|---|
| Enfocar explorador / archivos. Otra vez en el explorador lo oculta | Ctrl+Shift+E / Alt+4 | Alt+1 para el explorador | VS Code / DataGrip |
| Enfocar editor / resultados | Ctrl+Shift+J / Ctrl+Shift+G | | Rowly |
| Ir a la parte siguiente / anterior: zonas, grupos y agente | F6 / Shift+F6 | | VS Code |
| Pestaña siguiente / anterior | Ctrl+Tab / Ctrl+Shift+Tab | Ctrl+PageDown / Ctrl+PageUp | VS Code, DataGrip |
| Mover la pestaña a la izquierda / derecha, también al grupo vecino | Ctrl+Shift+PageUp / Ctrl+Shift+PageDown | | VS Code |
| Pestaña 1 a 9 de la fila | Ctrl+1 a Ctrl+9 | | Rowly |
| Mostrar u ocultar barra lateral | Ctrl+Shift+B | | Rowly |
| Mostrar, enfocar u ocultar terminal | Alt+F12 | Ctrl+&#96;, Ctrl+Ñ en teclado español | DataGrip / VS Code |
| Buscar objeto | Ctrl+P | | Rowly, acceso rápido de VS Code |
| Actualizar el resultado o el explorador, según el foco | F5 | | Escritorio |
| Abrir espacios recientes | Ctrl+E | | DataGrip |
| Buscar en la zona | Ctrl+F | | Ambos |
| Siguiente / anterior coincidencia en editor o resultados | F3 / Shift+F3 | | Ambos |
| Reemplazar en editor | Ctrl+R | Ctrl+H | DataGrip / VS Code |
| Hoja de atajos | Ctrl+Shift+? | F1 | Rowly |
| Ajustes | Ctrl+, | | VS Code |
| Elegir conexión | Ctrl+Shift+O | | Rowly |
| Nueva consola o archivo según foco. En el inicio, nueva conexión | Ctrl+N | | VS Code |
| Abrir SQL / guardar / guardar como / cerrar pestaña | Ctrl+O / Ctrl+S / Ctrl+Shift+S / Ctrl+W | Ctrl+F4 para cerrar | VS Code |
| Renombrar consola, archivo o sesión | Ctrl+Shift+R | F2 en los árboles | Rowly |
| Dividir / reunir grupo | Ctrl+Shift+M / Ctrl+Shift+F10 | | Rowly |
| Crear / cerrar sesión de terminal enfocada | Ctrl+Shift+T / Ctrl+Shift+W | | Terminales de escritorio |
| Abrir terminal de la base / panel del agente | Ctrl+Shift+D / Ctrl+Shift+A | | Rowly |
| Abrir menú | F10 | | Escritorio |
| Ejecutar sentencia o selección / ejecutar todo | Ctrl+Enter / Ctrl+Shift+Enter | | DataGrip / Rowly |
| Detener consulta o conteo | Ctrl+F2 | Esc mientras corre | DataGrip / Rowly |
| Historial SQL | Ctrl+Shift+H | | Rowly |
| Formatear SQL | Ctrl+Shift+I | Alt+Shift+F, Ctrl+L | VS Code Linux y Windows / Rowly |
| Siguiente / anterior error | F2 / Shift+F2 | F8 / Shift+F8 | DataGrip / VS Code |
| Detalle de error / corrección rápida | Ctrl+F1 / Alt+Enter | Ctrl+. para corrección | DataGrip / VS Code |
| Ver definición bajo el cursor | Ctrl+B | F12 | DataGrip / VS Code |
| Seleccionar todo el SQL | Ctrl+A | | Ambos |
| Deshacer / rehacer en SQL | Ctrl+Z / Ctrl+Shift+Z | Ctrl+Y para rehacer | Ambos / VS Code |
| Comentar línea | Ctrl+/ | Ctrl+Shift+/ (Ctrl+Shift+7 en español) | Ambos |
| Duplicar línea / duplicar encima | Ctrl+D / Alt+Shift+D | | DataGrip / Rowly |
| Borrar línea | Ctrl+Shift+K | | VS Code |
| Subir / bajar línea | Alt+Shift+↑ / Alt+Shift+↓ | Alt+↑ / Alt+↓ | DataGrip / VS Code |
| Seleccionar siguiente aparición del texto | Alt+J | | DataGrip |
| Seleccionar todas las apariciones del texto | Ctrl+Shift+L | Ctrl+Alt+Shift+J | VS Code / DataGrip |
| Añadir cursor arriba / abajo | Alt+Shift+PageUp / Alt+Shift+PageDown | | Rowly |
| Ir a línea | Ctrl+G | | Ambos |
| Añadir fila / marcar filas para eliminar | Alt+Insert / Ctrl+Delete | Ctrl+I para añadir | DataGrip / Rowly |
| Deshacer / rehacer cambios del resultado | Ctrl+Z / Ctrl+Shift+Z | Ctrl+Y para rehacer | Rowly / VS Code |
| Aplicar cambios del resultado | Ctrl+Enter | Ctrl+S si hay cambios | DataGrip / Rowly |
| Abrir vista de registro, enfocarla y cerrarla | Shift+Enter | Ctrl+Shift+Enter | DataGrip / Rowly |
| Página siguiente / anterior de resultados | Alt+PageDown / Alt+PageUp | | Rowly |

En la terminal pasan los atajos para mostrarla u ocultarla, volver al editor, recorrer las partes de la ventana, mostrar u ocultar el agente, cambiar a otra pestaña o elegirla por número, crear, cerrar y renombrar sesiones, dividir y reunir grupos y abrir la hoja de atajos. Ctrl+Shift+C/V copia y pega en xterm. La shell y los asistentes reciben Ctrl+T, Ctrl+W, Ctrl+Enter, Esc, Shift+Tab y las demás teclas de edición de terminal.

## Teclas de cada control

| Control | Acción y tecla | Referencia |
|---|---|---|
| Árboles del explorador y archivos | Flechas e Inicio/Fin recorren, expanden y pliegan. Enter abre o expande. F2 renombra y Delete inicia la eliminación. Escribir lleva a la fila que empieza así y Tab sale del árbol. En el explorador, Alt+P fija, Ctrl+Enter o F4 abre datos y Ctrl+F1 muestra la ficha. Desde el filtro, ↓ o Enter van a lo encontrado y Esc lo limpia. Ctrl+B abre el código de la vista y Ctrl+F6 el diseño de la tabla. | Escritorio / DataGrip / Rowly |
| Inicio | Flechas recorren las tarjetas, escribir busca, Enter abre, F2 edita y Delete elimina. | Rowly |
| Lo que tiene menú contextual | La tecla Menú o Shift+F10 lo abren. | Escritorio |
| Cuadrícula | Flechas, Inicio/Fin y PageUp/PageDown navegan. Ctrl salta al borde y Shift amplía. Espacio selecciona. Tab y Shift+Tab recorren celdas. Ctrl+C/V copia y pega. Enter, F2, F4, Backspace o texto inician edición. Delete pone NULL o DEFAULT o marca filas completas. Alt+↓ abre el filtro o avanza de registro si la ficha está a la vista y Alt+↑ vuelve al anterior. Alt+←/→ cambia el ancho de la columna y Alt+Shift+←/→ la mueve. En el filtro, flechas recorren los valores y → llega a «Solo». El menú de la celda también copia en otro formato y exporta. | Planillas / DataGrip / Rowly |
| Editor de celda y ficha | Enter, Shift+Enter, Tab y Shift+Tab confirman y desplazan en la grilla. Esc cancela y Ctrl+Shift+N pone NULL. Flechas e Inicio/Fin recorren campos de la ficha, PageUp/PageDown cambian de registro, Enter/F2/F4 o texto editan, Delete/Backspace limpian. Shift+Enter en el campo de la ficha añade un salto de línea. | Rowly / DataGrip |
| Barra de búsqueda | Enter y Shift+Enter recorren coincidencias. Esc cierra. En la búsqueda SQL, Ctrl+Shift+Enter inserta un salto de línea y Ctrl+Enter en reemplazo aplica a todas las coincidencias. | Ambos / Rowly |
| Entrada SQL | Ctrl+Espacio invoca o reintenta sugerencias. Flechas eligen, Enter acepta, Shift+Enter marca una sugerencia. Tab y Shift+Tab resuelven sugerencias, parámetros y sangría. Ctrl+M cambia Tab entre sangría y navegación. Esc simplifica la selección o cierra sugerencias y búsqueda. Shift+Enter inserta una línea fuera de la lista. Alt+A alterna el comentario de bloque. | CodeMirror / VS Code / Rowly |
| Navegación y estructura SQL | Alt+←/→ mueve por sintaxis y Shift amplía. Alt+L selecciona línea y Ctrl+I amplía por sintaxis. Ctrl+U y Alt+U deshacen y rehacen selección. Alt+I aplica sangría. Ctrl+Shift+F1 va al delimitador asociado. Ctrl+Shift+F3/F4 pliega o despliega el bloque y Ctrl+Shift+F11/F12 lo hace para todo. Las teclas de movimiento y edición de texto conservan sus funciones. | CodeMirror / Rowly |
| Diseñador de tablas | Alt+Insert agrega, Alt+Delete quita y Alt+↑/↓ reordena. Ctrl+Z deshace y Ctrl+Shift+Z rehace. Flechas y Enter recorren campos. En el tipo, Ctrl+↓ abre sugerencias, Enter acepta y Tab/Esc cierra. | DataGrip / Rowly |
| Menús, buscadores, historial y selectores | Flechas recorren, Inicio/Fin saltan donde aplica, Enter o Espacio activan, Esc cierra y Tab continúa. En historial, PageUp/PageDown avanzan por bloques y Ctrl+Enter reejecuta. En el selector de mosaico, Enter coloca a la derecha y Shift+Enter debajo, con Ctrl respecto al área entera. | Escritorio / Rowly |
| Diálogos, nombres y divisores | Tab y Shift+Tab recorren. Enter acepta y Esc cancela según el control. Las flechas eligen botones del diálogo, opciones o cambian el tamaño en un divisor enfocado. Esc vuelve de explorador, archivos o resultados al editor cuando el control no lo usa. | Escritorio / Rowly |

## Cambios y reglas

- Se eliminó la capa de modificadores sostenidos. Los saltos directos y F6 pasan por el mismo despachador. WebKitGTK sigue recuperando los modificadores físicos y el código cuando se pierde el nombre de Shift+Tab.
- F6 reemplaza a las cuatro direcciones: una tecla recorre todo lo visible. Lo reasignado a derecha o abajo pasa a siguiente, y a izquierda o arriba, a anterior.
- El foco no se pierde: al conectar queda en el editor y, al cerrar algo, en la zona donde se estaba. A una zona se vuelve a su contenido, no al último botón de sus barras.
- Ctrl+B y F12 abren la definición. La barra lateral pasa a Ctrl+Shift+B. Ctrl+D duplica y Alt+J selecciona la siguiente aparición. Ctrl+Y rehace, también en SQL: en DataGrip borra la línea, y a quien espera rehacer le costaría lo que iba a recuperar. Alt+←/→ sigue disponible para navegar por sintaxis.
- Ctrl+E abre espacios recientes. El historial SQL pasa a Ctrl+Shift+H, Ctrl+H queda para reemplazar y Ctrl+F2 detiene consultas.
- Alt+F12 reemplaza Ctrl+T y libera esa combinación para la terminal. Ctrl+Shift+E enfoca el explorador y Shift+Enter abre la ficha. La paginación pasa a Alt+PageUp/Down y dividir o reunir grupos pasa a Ctrl+Shift+M/F10.
- Para una acción nueva, registra el comando y sus textos en los cinco idiomas. Comprueba tanto la zona como los controles que recibirían la misma tecla. Usa combinaciones de una pulsación accesibles con teclado español. Evita AltGr, teclas muertas, Super, teclas del sistema y Ctrl+Alt+letra como primario. La terminal solo recibe los comandos de su lista explícita. Los menús y tooltips de acciones reasignables muestran el atajo vigente.

[Teclas de DataGrip](https://www.jetbrains.com/help/datagrip/reference-keymap-win-default.html) · [Teclas de VS Code](https://code.visualstudio.com/docs/reference/default-keybindings)
