## 1. Probado

Primera sesión como desarrollador backend, desde la interfaz a 1280 × 800. Usé PostgreSQL para la prueba principal y MariaDB para contrastar la ejecución por lotes y la protección de cambios masivos. Los números corresponden a las capturas de `04-editor`.

| Tarea | Resultado | Intentos | Captura |
|---|---|---|---|
| Consulta simple | ok | `SELECT` literal y consulta a `clientes` | 013, 034 |
| JOIN, CTE, agregados y ventana | con fricción | Ranking con `COUNT`, `SUM` y `DENSE_RANK`; retiré un `)` sobrante y repetí | 052–053 |
| Sentencia, selección y todo | ok | `Ctrl+Enter` con cursor y selección; `Ctrl+Shift+Enter` sin selección en MariaDB | 017–019, 115 |
| Autocompletado | ok | `Ctrl+Espacio` para tabla y columna por alias; `Enter` aceptó | 042, 151–153 |
| Diagnóstico y recuperación | ok | `SELEC` señalado antes de ejecutar, error de sintaxis y división por cero; `Alt+Enter` corrigió `SELEC` y pude ejecutar | 045–049, 146–148 |
| Formatear y comentar | ok | `Ctrl+L` y ejecución posterior; `Ctrl+/` comentó y descomentó | 033–034, 186–187 |
| Buscar y reemplazar | ok | `Ctrl+F`, reemplazo global y apertura del panel con `Ctrl+R` | 098, 103, 138 |
| Parámetros | ok | `:cliente` pidió un entero; introduje `1` y devolvió el ID | 056, 058 |
| Cancelar `pg_sleep(20)` | con fricción | Botón y `Escape` detuvieron la consulta; ambas veces se abrió otra sesión | 062–063, 165–170 |
| Historial | con fricción | `Ctrl+H`, filtro, inserción con `Enter` y reejecución con `Ctrl+Enter` | 021, 106–107, 201–202 |
| Cambios sin `WHERE` | ok | Cancelé dos `UPDATE` en PostgreSQL y un `DELETE` en MariaDB | 068–076, 118–126, 190–198 |
| `BEGIN` / `ROLLBACK` | ok | Creé y leí una tabla temporal dentro de la transacción; comprobé su ausencia tras revertir | 079–091 |
| Plan de ejecución | ok | `EXPLAIN` devolvió un `Index Scan` en la cuadrícula | 094 |

## 2. Problemas

| ID | Tipo · severidad | Qué pasa y cómo reproducirlo | Captura | Propuesta mínima · esfuerzo |
|---|---|---|---|---|
| SQL-1 | DEFECTO · alta | Crea una tabla temporal, inicia `BEGIN`, ejecuta `pg_sleep(20)` y pulsa `Escape`. La consulta se detiene y la tabla temporal desaparece; el aviso llega después. | 159–170 | Conserva la sesión al cancelar. Si debes reiniciarla, explica la pérdida de estado antes de hacerlo. L |
| SQL-2 | DEFECTO · media | Ejecuta un `SELECT`, reemplázalo por otro sin ejecutarlo y pasa el ratón por la marca verde. Sigue diciendo «Ejecutada correctamente» sobre el SQL editado. | 148–152 | Invalida la marca y el tiempo cuando cambie la sentencia. S |
| SQL-3 | DEFECTO · media | Abre Buscar/Reemplazar y luego el historial o el selector de conexión. La barra de búsqueda tapa parte de ambos. | 106, 108 | Coloca los paneles emergentes por encima del editor. S |
| SQL-4 | DEFECTO · baja | Abre una consola con `Ctrl+N` y escribe. Queda vacía hasta hacer clic en el editor. Lo vi en el entorno virtual; el foco puede depender del gestor de ventanas. | 171–184 | Enfoca el editor al crear la consola. S |
| SQL-5 | OPORTUNIDAD · media | En la consola inicial, Terminal e IA tienen acceso visible. Encontré los mandos de ejecución en Ajustes y por teclado. | 003, 007, 133 | Añade «Ejecutar» junto al SQL, con el alcance y el atajo visibles. M |
| SQL-6 | OPORTUNIDAD · baja | Escribe `SELECT (` y pulsa `Enter`, escribe `1`, pulsa `Enter` y escribe `);`. Queda un segundo cierre en la línea siguiente. También ocurrió en el CTE. | 052, 184–185 | Reutiliza el cierre automático al cerrar el bloque manualmente. M |

## 3. Te falta

- No encontré una acción contextual para generar el plan ni una vista en árbol. Sí obtuve el plan textual con `EXPLAIN`. (094, 179, 203)
- No encontré un indicador persistente de transacción activa tras `BEGIN`. (079, 085)
- No encontré `Ctrl+/` al buscar «comentar» en Atajos, aunque funciona. (181, 186–187)

## 4. Textos

| Actual | Propuesta | Captura |
|---|---|---|
| «Completa los valores para ejecutar.» | Quitar. El título, el campo y «Ejecutar» bastan. | 056 |
| «Confirmar ejecución» en `DELETE` | «¿Eliminar todas las filas de `pedidos`?» Conserva la advertencia y la vista previa SQL. | 121 |
| «La sesión de la consola se perdió y se abrió otra…» | «Se canceló la consulta y se abrió una sesión nueva. Se perdieron los ajustes `SET`, las variables y las tablas temporales. Si había una transacción abierta, se revirtió.» | 166 |

## 5. Fortalezas a preservar

- El autocompletado entiende el alias y muestra el tipo. La corrección de sintaxis se aplica en el sitio. (147, 151–153)
- La confirmación muestra la sentencia exacta y enfoca «Cancelar». (121–122, 193–194)

## 6. Notas

| Dimensión | Nota y evidencia |
|---|---|
| Descubrimiento | **6/10.** Los mandos principales se ven en Ajustes. (133–135) |
| Inteligencia percibida | **8/10.** Resolvió `p.cli` como `cliente_id`. (151) |
| Visual | **7/10.** El borde turquesa distingue la sentencia activa y la cuadrícula tiene su propio espacio. (017) |
| Lenguaje | **7/10.** El aviso masivo es concreto; el error de sintaxis mezcla español e inglés. (046, 121) |
| Fluidez | **7/10.** El indicador animado muestra que la consulta sigue activa y ofrece cancelación. (062, 165) |
| Consistencia | **6/10.** Dos pestañas del mismo lote se llaman «Resultado». (019) |
| Accesibilidad | **7/10.** Pude cancelar por teclado con foco visible. (121–122) |

## 7. Seguridad e integridad

No observé cambios persistentes sin confirmar ni confirmaciones engañosas. Tras cancelar, PostgreSQL conservó las 2400 filas y la huella de su contenido y versiones (`xmin`); MariaDB conservó 900 filas y la suma de IDs de 405450. `ROLLBACK` eliminó la tabla temporal de prueba. Cancelar la consulta larga sí provocó pérdida de estado de sesión, verificada con otra tabla temporal. (085–091, 118–126, 162–170, 190–198)