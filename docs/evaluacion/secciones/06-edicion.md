# Rowly DB · Edición de datos y cambios pendientes

Primera sesión, desde la interfaz a 1280 × 800. PG = PostgreSQL; MDB = MariaDB. Los números remiten a capturas.

## 1. Probado

| Tarea | Resultado | Intentos | Captura |
|---|---|---|---|
| Editar celdas e insertar filas | ok | 1 lote por motor | 29, 37, 164, 171 |
| Asignar `NULL` | ok | 3: correo en ambos motores; PG rechazó `NULL` en ciudad | 24, 164, 171, 242 |
| Duplicar fila | no encontrado | Menú contextual en ambos motores y búsqueda en Atajos | 39, 222, 285, 287 |
| Revisar pendientes y SQL | ok | 2 lotes por motor | 29, 48, 164, 181 |
| Deshacer un pendiente | ok | 1 por motor; quedó la otra edición | 78, 151 |
| Aplicar borrado y verificar con `SELECT` | ok | 1 fila de prueba por motor; también restauré los valores originales | 48, 52, 181, 185 |
| Aplicar una edición individual | con fricción | 1 por motor; guardado inmediato | 237–242, 271 |
| Deshacer después de guardar | ok | 1 en MDB, con revisión y `SELECT` | 277, 281 |
| Correo duplicado | ok | 1 por motor; ambos rechazaron el cambio | 95, 130, 137 |
| Precio negativo | ok en PG; no encontrado en MDB | 1 en PG; `tienda` de MDB carece de `productos` | 61, 68, 260 |
| Clave foránea | ok | 1 por motor: categoría inexistente en PG y cliente referenciado en MDB | 76, 110, 191, 204, 206 |
| Cerrar pestaña y recargar cuadrícula | ok | Ambas acciones en ambos motores; pidieron confirmación | 79, 82, 208, 210 |
| Cambiar conexión y volver | ok | 1 ida y vuelta por motor con pendientes conservados | 84, 86, 89, 217 |
| Cerrar la aplicación | falló | 1 en MDB; desapareció la ventana sin aviso visible | 293, 295 |
| Intentar editar vista y `JOIN` | ok | 1 vista y 1 `JOIN` por motor; solo lectura | 103, 110, 204, 225 |

## 2. Problemas

| ID | Tipo y severidad | Qué pasa y cómo reproducirlo | Captura | Propuesta mínima | Esfuerzo |
|---|---|---|---|---|---|
| E1 | DEFECTO · alta | Edita una celda, confirma con `Enter` y pulsa la X de la ventana. La ventana desaparece sin aviso visible, aunque cerrar la pestaña sí protege el pendiente. La pantalla negra puede deberse al entorno virtual. | 208, 293, 295 | Comprueba los pendientes de todas las conexiones antes de cerrar y permite cancelar. | M |
| E2 | OPORTUNIDAD · media | Edita una celda. El ojo abre la revisión y la flecha «Aplicar cambios» guarda directamente. El primer indicio de que se omitió la revisión es el aviso de guardado. | 237–242, 271 | Etiqueta las rutas «Revisar cambios» y «Aplicar directamente». | S |
| E3 | DEFECTO · baja | Borra una fila desde un resultado SQL y confirma. Vuelve a la pestaña de la misma tabla: conserva el conteo anterior hasta recargar. | 52, 95 | Marca esa cuadrícula como desactualizada tras guardar desde otra pestaña. | M |
| E4 | OPORTUNIDAD · baja | Pulsa `NULL` al editar `clientes.ciudad` en PG. La cuadrícula lo acepta como pendiente y recién al revisar avisa que la columna no lo admite. | 8, 24 | Deshabilita `NULL` en esa celda y explica el motivo ahí mismo. | S |

## 3. Te falta

- Duplicar una fila como borrador editable. No encontré la acción en la cuadrícula ni en Atajos (39, 222, 285, 287).
- Una advertencia o recuperación visible para los pendientes al cerrar la aplicación (293, 295). La recuperación quedó sin verificar.

## 4. Textos

| Actual | Propuesta | Captura |
|---|---|---|
| «¿Descartar cambios sin aplicar?» / «Se perderán los cambios pendientes.» | «¿Descartar los cambios pendientes?» / «Si descartas, perderás tus ediciones sin guardar.» | 79 |
| «Después de guardar no hay «Deshacer».» | «Después de aplicar este lote, no podrás deshacerlo.» | 164 |
| «Rompe el enlace con otra tabla.» | «La categoría indicada no existe.» Conserva el detalle técnico. | 76 |
| «¿Devolver los valores anteriores?» / «Devolver» | «¿Restaurar los valores anteriores?» / «Restaurar» | 273 |
| «80 filas · 5 columnas · 4 ms» | Separa el tiempo en el pie y quita los puntos medios. | 123 |

## 5. Fortalezas a preservar

- La revisión muestra valores anteriores y nuevos, identifica la fila y permite inspeccionar el SQL con sus condiciones sobre los valores previos (29, 164, 181).
- El borrado combina tachado, botón rojo y foco inicial en «Cancelar». La jerarquía distingue bien la acción irreversible (47, 180).
- El `JOIN` explica el bloqueo y te dirige a la tabla para editar (110).

## 6. Notas

| Dimensión | Nota y evidencia |
|---|---|
| Descubrimiento | **6/10.** El contador ayuda; el alcance de cada icono requiere explorar (237). |
| Inteligencia percibida | **8/10.** Traduce el error de clave foránea e identifica la tabla dependiente (206). |
| Visual | **8/10.** El modal y el tratamiento del borrado ordenan bien la atención (47). |
| Lenguaje | **7/10.** El aviso de clave foránea es concreto; «Rompe el enlace» es impreciso (76, 206). |
| Fluidez | **8/10.** `Tab` permite completar una fila nueva y el cambio de conexión conserva el trabajo (163, 217). |
| Consistencia | **7/10.** Ambos motores comparten el flujo; la X de la ventana y la de pestaña protegen distinto (208, 295). |
| Accesibilidad | **7/10.** Foco visible y tachado además del color; probé teclado y ratón (47, 287). |

## 7. Seguridad e integridad

Los `SELECT` coincidieron con los lotes revisados y confirmaron la restauración de los datos de prueba (37, 52, 171, 185, 251, 281). Los lotes fallidos por precio en PG y correo duplicado en MDB conservaron los pendientes y tampoco guardaron la edición válida (61, 68, 130, 137). Sí hubo guardado individual sin confirmación adicional en ambos motores (239, 242, 271). Tras cerrar la ventana no pude comprobar si el último borrador era recuperable (293, 295).