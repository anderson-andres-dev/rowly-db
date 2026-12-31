# Rowly DB · Explorador, esquemas y creación

Evaluación de primera sesión, solo desde la interfaz, con PostgreSQL y MariaDB locales. La pantalla virtual de 1280 × 800 pudo acentuar los recortes. Las capturas no permiten valorar con fiabilidad la suavidad de las animaciones.

## 1. Probado

| Tarea | Resultado | Intentos | Captura |
|---|---|---|---|
| Explorar tablas, columnas, claves e índices | ok | Expandí `pedidos` en ambos motores y abrí la cuadrícula en PostgreSQL | 005–013, 240–242 |
| Inspeccionar vista y función | con fricción | Doble clic abrió `ventas_por_mes`. Consulté la definición de `reponer` por SQL | 021–024, 213, 217 |
| Entender relaciones | con fricción | Al pasar el puntero confirmé `pedidos → clientes` y `pedido_items → pedidos` y `productos` | 011, 018–019 |
| Buscar un objeto | ok | `pedid` dejó visible `pedidos` en MariaDB | 035 |
| Crear `eval_db` | con fricción | Probé el árbol y «Nueva». Por SQL, MariaDB denegó el permiso y PostgreSQL la creó. Abrí una conexión específica | 031, 047, 055–060, 082 |
| Crear esquema y tabla con clave foránea | con fricción | Probé clic derecho en el árbol. Por SQL creé `eval_esquema`, `eval_padre` y `eval_hija` | 084–108 |
| Añadir y renombrar columna e índice | con fricción | Probé árbol y cuadrícula. Añadí `nota`, la renombré a `observacion`, y creé y renombré el índice por SQL | 107–116, 121, 125, 129, 141 |
| Actualizar explorador y cuadrícula tras DDL | falló | El árbol se actualizó solo. La cuadrícula quedó desfasada y falló al recargar y reabrir | 090–092, 125, 130–131, 150–151 |
| Ver definición y buscar diagrama | con fricción | Obtuve las definiciones de vista y función por SQL en PostgreSQL y el DDL de tabla en MariaDB. Diagrama **no encontrado** en el árbol, la pestaña ni la búsqueda de atajos | 107–113, 217, 221, 228, 232–234, 248 |
| Cancelar y eliminar objetos propios | con fricción | Probé clic derecho y Supr. Por SQL cancelé el borrado de columna y tabla, luego eliminé columna, índice, tablas, esquema y base | 133–147, 162–192, 204–209 |

## 2. Problemas

| ID | Tipo y severidad | Qué pasa y cómo reproducirlo | Propuesta mínima | Esfuerzo |
|---|---|---|---|---|
| E1 | DEFECTO, alta | Abre una tabla PostgreSQL, añade y renombra una columna por SQL y vuelve a la cuadrícula. Conserva los encabezados anteriores. Al recargar y reabrir aparece `[0A000] cached plan must not change result type` (121–131, 149–151). | Invalida el plan y vuelve a cargar columnas y filas tras el cambio. | M |
| E2 | OPORTUNIDAD, media | Haz clic derecho en raíz, esquema, tabla o índice. Solo vi selección. «Nueva» abre el alta de una conexión (059–060, 084–086, 100, 107, 133). | Añade acciones contextuales que preparen SQL revisable para el objeto seleccionado. | M |
| E3 | OPORTUNIDAD, media | Expande las claves foráneas de `pedido_items`. Sus nombres se recortan y hay que pasar el puntero sobre cada una para distinguir sus destinos (017–019). | Muestra tabla y columna destino en la ficha del objeto, accesible también con teclado. | M |
| E4 | DEFECTO, baja | Ejecuta un `DROP TABLE` con dos tablas propias. El aviso dice «la tabla» aunque el SQL muestra ambas (185). | Indica cuántas tablas se eliminarán y conserva la vista previa del SQL. | S |

## 3. Te falta

No encontré estas capacidades en las rutas probadas:

- Crear, modificar y eliminar objetos desde el árbol, ni abrir `eval_db` desde la conexión ya activa a `tienda` (056–060, 084–110, 133–143).
- Ver o copiar el DDL directamente desde el objeto y abrir un diagrama de relaciones (107–115, 211–217, 228–234, 248).

## 4. Textos

| Actual | Propuesta | Captura |
|---|---|---|
| «1 de 3» | «Esquemas visibles (1 de 3)» | 027 |
| `tables`, `columns`, `keys`, `foreign keys`, `indexes`, `views`, `routines` | «Tablas», «Columnas», «Claves», «Claves foráneas», «Índices», «Vistas», «Rutinas» | 013, 021 |
| «DROP TABLE: elimina la tabla y sus datos.» para dos tablas | «Se eliminarán estas 2 tablas y sus datos.» | 185 |
| «Selecciona una conexión para abrirla.» | Quitar. Las filas ya ofrecen el acceso. | 001 |

## 5. Fortalezas a preservar

- La jerarquía del árbol, los recuentos y los iconos de clave primaria y foránea permiten escanear la estructura (010, 013, 108).
- Las confirmaciones muestran la sentencia, destacan la acción destructiva y dan el foco inicial a «Cancelar» (162, 176, 204).

## 6. Notas

| Dimensión | Nota y evidencia |
|---|---|
| Descubrimiento | **5/10.** El filtro es visible. El selector de esquemas se presenta como un recuento (027, 035). |
| Inteligencia percibida | **7/10.** El árbol incorporó cambios de estructura automáticamente (121–129). |
| Visual | **7/10.** La selección turquesa y los iconos de claves hacen legible la jerarquía (010–013). |
| Lenguaje | **5/10.** Las categorías del árbol siguen en inglés con la interfaz en español (021, 154). |
| Fluidez | **6/10.** El filtro respondió de inmediato. La cuadrícula interrumpió el flujo tras el DDL (035, 150). |
| Consistencia | **6/10.** Ambos motores comparten la estructura visual. `DROP INDEX` se ejecutó directamente y `DROP COLUMN` pidió confirmación (013, 147, 162, 240). |
| Accesibilidad | **6/10.** Las flechas recorren el árbol. Los destinos de las claves los descubrí con el puntero (018–019, 153). |

## 7. Seguridad e integridad

No observé pérdida imprevista. Verifiqué por SQL que la columna y la tabla seguían presentes tras cancelar con Escape y con «Cancelar», respectivamente (162–167, 176–181). `DROP INDEX` sí eliminó el índice de prueba sin diálogo adicional (147, 153). El aviso para dos tablas describió una en singular, aunque mostró ambas en la sentencia (185). Solo eliminé objetos que creé y verifiqué que `eval_db` ya no figuraba en el catálogo de PostgreSQL (209).