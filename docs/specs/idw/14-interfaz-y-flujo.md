# Interfaz y flujo del agente

**Estado:** aprobado para el MVP. Sin implementación.

## Propósito

Definir cómo se ve y cómo se recorre IDW. La [maqueta](mockups/index.html) es el producto visual final. Este documento explica lo que una captura no dice.

## Contrato

- El usuario escribe en la terminal integrada. No hay chat ni botones de continuación.
- El resultado sale en una pestaña del área superior. La terminal ocupa el panel inferior.
- Abrir o actualizar un resultado no quita el foco del teclado a la terminal.
- Modificar un reporte actualiza su pestaña. La vista anterior sigue visible durante la carga y ante un fallo.
- Un reporte no pide permiso de filas. Rowly DB lo dibuja con datos locales.
- El permiso de filas aparece solo cuando el agente necesita leer valores.
- Enter nunca envía filas ni ejecuta una escritura del agente por defecto.

## Recorrido

```mermaid
flowchart TD
    A[Elegir agente] -->|Sin sesión| L[Login del CLI] --> B
    A -->|Listo| B[Pedir en la terminal]
    B -->|Destino ambiguo| B
    B --> C[Crear: loader grande y entrada en ola] --> R[Reporte]
    R -->|Mes, ciudad, comparar| R
    R -->|El agente ajusta una pieza| R
    R -->|Seleccionar y decir esto| B
    R -->|Fallo, cancelado, sin datos, sin conexión, parcial| R
    R -->|Ver SQL, guardar, exportar| R
    B -->|Explicar| X[Idea, consulta o desactualizada]
    B -->|Leer valores| P[Permiso de filas: enviar, negar, revocar]
    B -->|Modificar| W[Confirmar SQL exacto] --> V[Aplicada o caducada]
```

## Principios

- Poco texto. El estado se expresa en la pieza, con forma, color y movimiento, más una frase corta.
- Un eje: cabecera, cifras y gráficos comparten margen. Sin franjas ni separadores.
- Un protagonista por vista.
- Las revisiones visuales usan también la fuente del usuario, JetBrains Mono.

## Reporte

Orden: cifra protagonista y cifras menores, tendencia, ranking y ciudades en dos columnas. Bajo 720 px del área pasa a una columna. Ancho máximo 1040 px.

Cabecera: título a la izquierda; aviso, parámetros, comparar y acciones a la derecha. Mientras trabaja, el loader pequeño aparece junto al título y Deshacer pasa a Detener.

Clic o Enter en una pieza la selecciona y pone su nombre en la terminal. La pieza que el agente modifica se ilumina.

## Estados en la pieza

| Caso | Cómo se expresa |
|---|---|
| Falla el cambio de mes | Aviso con reintentar junto al selector. La cifra dice de qué mes es. |
| Cancelado | Aviso con reintentar. |
| Sin conexión | Aviso con la hora de los datos. |
| Parcial | Barra de avance y «100 de 1.240 filas» en la cifra. |
| Sin datos | Icono, frase y una acción, en el lugar del reporte. |
| Explicación vieja | El dibujo se atenúa y aparece «Explicar de nuevo». |
| Permiso caducado | El SQL se atenúa y aparece «Pedir otra vez». |
| Guardado | El icono de guardar pasa a una marca con «Guardado». |

## Loader

Puntos en círculo con una onda, según [la referencia](referencias/loader-reporte.html). 12 px (tres puntos) en una pestaña no visible, 16 px junto al título y 56 px al crear una superficie. Uno por operación.

## Movimiento

| Qué | Duración | Curva |
|---|---|---|
| Entrada de piezas, 70 ms entre protagonista y apoyo | 420 ms | `cubic-bezier(.3,1.25,.5,1)` |
| Barras y apiladas al cambiar datos | 500 ms | `cubic-bezier(.23,1,.32,1)` |
| Atenuar la vista anterior | 220 ms | la misma |
| Diálogo | 260 ms | la de entrada |
| Gráfico | 800 ms al entrar, 500 ms al cambiar | `cubicOut` |

Con movimiento reducido no hay animación. Nada se anima por una acción repetida de teclado.

`Ctrl+S` guarda, `Ctrl+Z` deshace una revisión, `Esc` detiene o cierra y `Ctrl+Shift+A` abre el modal de agente.

## Libertad del agente

Decide qué contar, en qué orden y qué destacar. Rowly DB coloca y adapta. Lo que las piezas no cubren va en el bloque de dibujo de [07](07-renderer-declarativo.md).

## Auditoría de los siete mockups

La puntuación de Nielsen de la revisión independiente fue 18 de 40.

| Gravedad | Pantalla | Problema | Cambio |
|---|---|---|---|
| P0 | 6 | Dice «este año» y el SQL no filtra fechas. | El SQL del reporte filtra el año. |
| P0 | 5 | Enter envía filas. No se puede deshacer. | Foco en «No enviar». |
| P0 | 5 | Pide filas para dibujar un reporte local. | El permiso queda solo para análisis. |
| P1 | 7 | Agrupa por nombre y «infiere» repetidos sin tener filas. | La advertencia sale del catálogo: `name` no es único. |
| P1 | 4 | No muestra el efecto. No usa el diálogo de cambios de la app. | Efecto, conexión y la carcasa de revisión existente. |
| P1 | 5 | El permiso recordado no se puede revocar a la vista. | Acción en el menú del agente y fila en Ajustes. |
| P1 | 1 | «Otro equipo» mezcla un escenario con un agente. | Estados propios en el menú. |
| P1 | 2 | Un diálogo repite el login que hace el CLI. | Se elimina. |
| P2 | 3, 6, 7 | Botones «Siguiente», texto de prototipo, «Volver al inicio». | Se eliminan. |
| P2 | 6 | Tres tarjetas, tres botones y formatos `8.450` y `2,319`. | Cifras sin caja, iconos y un formato por idioma. |
| P2 | 7 | Cuatro tarjetas con «Verificado» repetido y «Ojo». | Secuencia vertical. La advertencia va en su paso. |
| P2 | Todas | La carcasa no es la de la app. | Topbar, explorador y pestañas reales. |

## Pruebas

Las 26 pantallas se capturaron en Chrome con JetBrains Mono. Los clics principales se probaron con un navegador automatizado. Claro y alemán a 900 px se revisaron en el reporte.

Sin probar: teclado completo, lector de pantalla, animaciones a simple vista, WebKitGTK, otros temas y alto contraste.

## Decisiones abiertas

Delegadas en quien implemente: [IMPLEMENTAR.md](IMPLEMENTAR.md#decisiones-delegadas).

## Specs relacionados

- [Acciones y contexto](04-acciones-y-contexto.md).
- [Privacidad y salida de datos](06-privacidad-y-salida-de-datos.md).
- [Renderer declarativo](07-renderer-declarativo.md).
