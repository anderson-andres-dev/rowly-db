# Espacios de trabajo

**Estado:** aprobado el 2026-12-28. Implementados el menú de la aplicación y las fases 1 a 4, pendientes de aceptación. Continuación en el [relevo](18-relevo-espacios.md). **Fecha:** 2026-12-28.

**Referencia visual:** [maqueta interactiva](mockups/espacio-de-trabajo/index.html), con datos de ejemplo.

## Propósito

Una ventana de Rowly DB trabaja hoy con una sola conexión. Un trabajo real suele usar varias: desarrollo y producción del mismo sistema, o dos bases que se comparan. El espacio de trabajo reúne en una ventana las conexiones, las consultas y la carpeta de ese trabajo, y es también el alcance del agente.

Quien usa una sola conexión no recibe pasos nuevos ni controles adicionales.

## Conceptos

| Concepto | Definición |
|---|---|
| Espacio | Nombre, conexiones asociadas, carpeta opcional, consolas y distribución. Una ventana muestra un espacio. |
| Conexión | Perfil global, con su color y su entorno. Puede pertenecer a varios espacios. |
| Consola | SQL sin archivo o archivo `.sql` abierto. Tiene siempre una conexión de destino. |
| Carpeta | Directorio real del disco. El usuario decide su estructura y Rowly DB no la modifica por su cuenta. |

«Espacio» es el nombre visible en español. No se usa «proyecto»: en DataGrip y DBeaver designa un contenedor que hay que preparar antes de trabajar.

## Referencias

| Producto | Qué se adopta | Qué se evita |
|---|---|---|
| [DataGrip](https://www.jetbrains.com/help/datagrip/working-with-projects.html) | Conexiones, consultas y carpeta en un mismo conjunto. Destino visible en cada consola. | Dos comportamientos según el tipo de consola: la [consola](https://www.jetbrains.com/help/datagrip/query-consoles.html) está atada a su fuente y el [archivo](https://www.jetbrains.com/help/datagrip/query-files.html) puede cambiarla. |
| [VS Code](https://code.visualstudio.com/docs/editing/workspaces/workspaces) | Abrir una carpeta basta para trabajar. El espacio existe sin que haya que guardarlo. | Guardar un archivo de espacio como paso necesario. |
| [TablePlus](https://tableplus.com/docs/gui-tools/code-review-and-safemode/safe-mode) | Nivel de protección según la conexión. | Avisos que no cubren las consultas de agentes. |

DataGrip es el modelo más cercano. JetBrains retiró las consolas en 2025 y las recuperó en 2026.1, donde [conviven con los archivos](https://www.jetbrains.com/datagrip/whatsnew/2026-1/); por ese motivo se conservan las consolas rápidas sin archivo.

## Crear y abrir

La pantalla inicial muestra los espacios recientes, una pestaña con todas las conexiones y tres acciones:

| Acción | Resultado |
|---|---|
| Nueva conexión | El formulario actual. Al conectar se abre un espacio con esa conexión y su nombre, sin preguntar nada más. |
| Abrir carpeta | Un espacio con el nombre de la carpeta. Si ya existe uno para ella, se abre ese. |
| Nuevo espacio | Un diálogo con nombre, carpeta opcional y conexiones. |

Elegir una conexión de la lista abre su espacio propio o lo crea. Si pertenece a varios, se abre el usado más recientemente.

Al abrir un espacio se restauran las consolas y se conecta solo la conexión de la consola activa. Las demás se conectan al desplegarlas o al ejecutar en ellas. Un espacio ya abierto no se abre dos veces: se enfoca su ventana.

## Conexiones en el explorador

Cada conexión es una raíz del árbol, con su motor sobre su color. El `+` de la cabecera ofrece las conexiones guardadas que aún no están en el espacio y «Nueva conexión…». Sustituye al selector de conexión de la barra superior.

El menú contextual de la raíz contiene conectar, desconectar, editar, elegir base y quitar del espacio. Quitar no elimina el perfil ni su contraseña, y advierte si hay consolas que lo usan.

Las tablas se abren contra la conexión de su raíz. Con una sola conexión, las pestañas no llevan marca y el selector de destino no se muestra, salvo en producción.

## Destino de una consola

El selector situado junto a «Ejecutar» muestra la conexión y permite cambiarla; `Ctrl+Shift+O`, que hoy cambia la conexión de la ventana, abre este selector. Producción lleva además su icono y un fondo de peligro.

- Una consola nueva hereda la conexión de la consola activa. Un archivo conserva la última que usó; la primera vez toma la de la consola activa.
- El destino cambia solo por una acción del usuario sobre ese selector. Mover el foco, seleccionar en el árbol o cambiar de pestaña no lo altera.
- Cambiar el destino conserva el SQL, recalcula autocompletado y diagnóstico, e invalida cualquier confirmación pendiente.
- Los resultados anteriores conservan el nombre de su conexión. Paginar, filtrar, contar, exportar, editar y volver a ejecutar un resultado usa la conexión de ese resultado.
- El cambio se bloquea durante una ejecución o con una transacción abierta. La consola indica la causa; no se confirma ni se revierte nada de forma automática.
- La confirmación de escritura muestra conexión, entorno, servidor y SQL exacto.

### Sesión SQL

Todas las consolas de una ventana comparten hoy una sesión (`crates/driver-core/src/console.rs`): un `BEGIN` o una tabla temporal de una afecta a las otras. Pasa a haber una sesión por consola, abierta en la primera ejecución. Es un cambio observable para quien reparte una transacción entre dos consolas, por lo que debe constar en las notas de la versión.

## Archivos

La sección «Archivos» muestra la carpeta del espacio y sustituye a la carpeta por perfil. Sin carpeta, queda solo la cabecera con la acción de abrir una. Las consolas sin archivo se guardan en los datos de la aplicación.

Rowly DB no escribe en la carpeta archivos propios. El espacio no contiene contraseñas en ningún caso; estas permanecen en el almacén del sistema.

## Menú de la aplicación

El menú se integra en la barra de título existente, seguido del nombre del espacio, que abre los demás. Cabe completo a 900 px; en alemán, la traducción medida, queda espacio libre.

| Menú | Contenido |
|---|---|
| Archivo | Nueva consola, Nueva conexión, Nueva ventana, Abrir archivo, Abrir carpeta, Guardar, Guardar como, Cambiar de conexión, Cerrar conexión, Ajustes, Salir |
| Editar | Deshacer, Rehacer, Buscar, Reemplazar, Dar formato |
| Ver | Explorador, Terminal, Agente, Historial, Dividir editor |
| Ejecutar | Sentencia, Todo el archivo, Cancelar |
| Ayuda | Atajos de teclado, Novedades y actualizaciones, Informar de un problema |

Cada entrada invoca un comando de `app/src/lib/workspace/commands.ts` y muestra su atajo vigente, incluido el personalizado. El menú no implementa acciones propias; su contenido está en `app/src/lib/workspace/appMenu.ts`. Una entrada que no aplica se muestra apagada. `F10` lo abre y se recorre con flechas, Entrar y Escape; al cerrarse, el foco vuelve a su origen.

«Buscar», «Deshacer» y «Rehacer» actúan donde estaba el foco. «Guardar» guarda la consola aunque el foco estuviera en el resultado: aplicar cambios a la base queda en su propio botón. «Nueva conexión» añade la conexión al espacio de la ventana.

Con los espacios se añaden «Nuevo espacio», «Abrir reciente», «Conexión de la consola» y «Cerrar espacio», que sustituye a «Cerrar conexión».

## Agente

El agente pertenece al espacio y a su ventana. Conserva la terminal y no añade un chat.

- **Destino.** Cada operación nombra su conexión. Si el pedido es ambiguo, el agente pregunta; no toma la consola que tenga el foco.
- **Filas.** El permiso sigue siendo por conexión, con los valores no, sesión y siempre. No existe un permiso para todo el espacio.
- **Escrituras.** Cada una requiere confirmación, según [Seguridad SQL](05-seguridad-sql.md). Autorizar filas no autoriza escrituras.
- **Conexiones nuevas.** Una conexión añadida al espacio empieza sin permiso de filas.
- **Archivos.** El agente lee y propone archivos mediante herramientas de Rowly DB, limitadas a la carpeta del espacio y con permiso aparte. Sus cambios se abren sin guardar y el usuario decide.

El CLI continúa ejecutándose en una carpeta aislada, sin shell ni archivos propios. Iniciarlo en la carpeta del usuario permitiría leer exportaciones con las mismas filas que protege el permiso, y anularía lo establecido en [Privacidad y salida de datos](06-privacidad-y-salida-de-datos.md).

## Modelo de datos

```json
{
  "version": 1,
  "id": "uuid",
  "name": "Tienda",
  "folder": "/ruta/opcional",
  "connections": ["profileId"],
  "lastOpenedAt": 0
}
```

La definición y la distribución se guardan en los datos de la aplicación, en un archivo por espacio escrito por el backend de forma atómica. Los perfiles siguen siendo globales y se referencian por `profileId`. Consolas, mosaico, fijados y expansión del árbol pasan a depender del espacio; historial, base elegida, esquemas visibles y permisos siguen dependiendo del perfil.

Compartir un espacio dentro de su carpeta queda fuera de esta propuesta: exigiría resolver perfiles ausentes en otro equipo.

## Backend

`AppState` asocia hoy cada etiqueta de ventana con una conexión. Pasa a asociar la ventana con sus conexiones abiertas, cada una con su conector, catálogo y generación. Desde la fase 1, todo comando que toca una base recibe la conexión explícita y el backend la rechaza si la ventana está en otra.

La conexión tiene un identificador propio, distinto de la generación: se conserva al recargar la misma base y cambia al ir a otra. Los resultados, las confirmaciones pendientes y las vistas previas guardan el suyo. El análisis, los reportes y el agente exigen además la misma generación. Una consulta en curso guarda su conector, con el que se cancela.

En `app/src-tauri/src/state.rs`, `Wanted` es un parámetro obligatorio de `connection_of`, de modo que una llamada sin destino no compila.

## Migración

1. Se copian los valores originales antes de transformarlos.
2. Se crea un espacio por perfil con consolas, carpeta, mosaico o fijados. Los demás perfiles obtienen el suyo al abrirse.
3. Se verifica que cada consola, texto guardado en disco y referencia exista en el resultado. Si falta algo, la aplicación continúa con los datos anteriores e informa.
4. La migración puede repetirse sin duplicar espacios.

La copia permite volver a la versión anterior con el estado previo a la migración. Lo creado después no se representa en esa versión y debe guardarse como archivo. Los grupos de perfiles se conservan y no se convierten en espacios.

## Fases

| Fase | Entrega | Verificación |
|---|---|---|
| 1. Destino explícito | Sin cambios visibles. Cada operación lleva su conexión. | Pruebas de los ocho puntos anteriores, reconexión y confirmación tardía. |
| 2. Varias conexiones | Explorador con varias raíces, selector de destino y sesión por consola. | Dos servidores reales con tablas de igual nombre: ninguna operación llega al otro. |
| 3. Espacios | Pantalla inicial, espacios, carpeta y migración. | Migración con datos de la versión publicada, corte durante el guardado y vuelta atrás. |
| 4. Agente en el espacio | Destino por operación, permisos por conexión y archivos. | Permisos cruzados entre conexiones, ventanas y rutas fuera de la carpeta. |

El menú de la aplicación no depende de los espacios. Entre las fases 2 y 3, las conexiones añadidas a una ventana no se conservan al cerrarla. El agente trabaja con todas las conexiones abiertas del espacio y nombra la de cada operación.

## Cuando algo falla o cambia

- Un espacio con trabajo abre sin esperar a sus conexiones. La que no responde muestra el error en su raíz, con reintento. Solo un espacio de una conexión sin estrenar espera a que conecte.
- Una carpeta se abre sin ninguna conexión. Cuando tiene una sola, las consolas sin destino son de ella, también si es de producción.
- El destino de un `.sql` se recuerda por espacio desde que se abre. Si esa conexión ya no está, no toma otra.
- Quitar una conexión es definitivo: sus consolas quedan sin destino, sus tablas y resultados se cierran y se avisa de los cambios sin aplicar.
- Dos pestañas de igual nombre y distinta conexión dicen el entorno o el nombre.
- Antes de guardar un `.sql` que cambió en disco se pregunta.

## Recientes

- La lista muestra solo el nombre del espacio y cuántas conexiones tiene; a su lado, el elegido con su carpeta, sus conexiones en vertical y «Abrir».
- Flechas recorren, Enter abre, Tab pasa al detalle. Con el ratón, un clic elige y dos abren.
- El buscador filtra por nombre.

## Criterios de aceptación

- Abrir una conexión guardada requiere los mismos pasos que hoy.
- Ninguna operación usa una conexión distinta de la que muestra su consola o su resultado.
- Desconectar una base no interrumpe las consolas de otra.
- Producción se reconoce en el explorador, el selector y la confirmación sin depender del color.
- Todo el recorrido se completa con teclado, a 900 × 600, en tema claro y oscuro y en los cinco idiomas.

## Riesgos

- Una sesión por consola aumenta las conexiones simultáneas y puede alcanzar el límite del servidor. Se abren al ejecutar y se cierran con la consola.
- Dos conexiones con el mismo color se distinguen solo por el nombre. El formulario puede advertirlo al elegir el color.
- Cargar el catálogo de varias conexiones consume memoria. Se carga al conectar cada una y se libera al desconectar.

## Decisiones tomadas

1. El nombre visible es «espacio».
2. Cada consola tiene su propia sesión SQL.
3. El menú de la aplicación se publica primero, seguido de la fase 1.
