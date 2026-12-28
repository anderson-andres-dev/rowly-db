## 1. Probado

Probé las conexiones locales preconfiguradas a 1280 × 800. En el informe, `#` identifica la captura.

| Tarea | Resultado | Intentos | Captura |
|---|---|---|---|
| Abrir tablas y contar filas | ok | 3 tablas. PostgreSQL: 200.000 eventos y 2.400 pedidos. MariaDB: 900 pedidos | #6, #62, #124 |
| Paginar y elegir tamaño | ok | 2 avances, con ratón y teclado, y 1 apertura del menú | #8–9, #138 |
| Ordenar por `id` | con fricción | 2 clics en el nombre seleccionaron la columna. 2 clics en la flecha ordenaron en ambos sentidos | #11–12, #25–26 |
| Filtrar por condición y por valores | ok | 2 pruebas: `tipo = compra` y 141 pedidos cancelados | #21, #144–147 |
| Buscar dentro de la página | con fricción | 2 búsquedas. Resalté y aislé coincidencias. Al abrir la búsqueda en `pedidos`, reapareció `compra` con el filtrado activo | #15–16, #66–67 |
| Redimensionar y ocultar columnas | con fricción | 4 arrastres, 1 efectivo. No encontré cómo ocultarlas tras probar encabezados, menú de pestaña y atajos | #29, #37, #59, #64–65, #125, #134, #141 |
| Seleccionar celdas y resumir | ok | 2 rangos, por arrastre y teclado. En MariaDB, 3 importes dieron suma 282,00 y promedio 94,00 | #95, #137 |
| Inspeccionar registro, NULL, JSON y texto largo | con fricción | Probé clic derecho, doble clic y Enter. No encontré vista de registro. Vi `NULL` en la cuadrícula, JSON estructurado en la previa y la nota completa al pegarla | #38–39, #44, #67–70, #84, #126–127 |
| Copiar en varios formatos | ok | 3 copias verificadas al pegar en el editor: nota completa, fila JSON y rango CSV | #84, #91, #99 |
| Exportar a la carpeta personal | con fricción | 3 guardados. Rowly informó 200.000 filas en `rowly-eval-eventos.csv`, 2.400 en `rowly-eval-pedidos.json` y 3 en `rowly-eval-ventas.md`, con sus rutas | #56, #78, #114 |
| Crear gráfico o informe sin IA | ok | 1 informe SQL de ventas, pedidos pagados y clientes distintos por canal, exportado a Markdown. No encontré gráfico en la barra ni en los menús del resultado | #102, #104–108, #114, #155 |

## 2. Problemas

| ID | Tipo | Severidad | Qué pasa y cómo reproducirlo | Captura | Propuesta mínima | Esfuerzo |
|---|---|---|---|---|---|---|
| R1 | OPORTUNIDAD | alta | Busca una nota en `pedidos`, activa «Filtrar filas» y exporta a JSON. Ves 16 coincidencias, pero el archivo abarca 2.400 filas. El filtro por columna sí se refleja en la previa | #67, #72, #78, #149 | Indica el alcance y el total antes de guardar. Ofrece exportar las coincidencias | M |
| R2 | DEFECTO | media | Activa «Filtrar filas» con `compra` en `eventos_web`. Abre `pedidos` y pulsa Ctrl+F. Se reutilizan texto y casilla, y la cuadrícula queda vacía | #16, #66 | Conserva la búsqueda por pestaña | M |
| R3 | OPORTUNIDAD | media | Abre una tabla. «Sin resultados» ocupa un panel grande debajo de una cuadrícula poblada. Puedes recuperar espacio arrastrando el divisor | #4, #118, #121 | Colapsa el panel vacío al abrir tablas | S |
| R4 | OPORTUNIDAD | media | Busca una nota larga y haz doble clic. Se abre la edición en línea y la nota sigue recortada | #67–70 | Abre un visor de solo lectura con ajuste de línea | M |
| R5 | OPORTUNIDAD | baja | Selecciona la columna `id` en la segunda página de eventos. El pie corta «Promedi…» a 1280 px | #11 | Permite desplegar el resumen completo | S |
| R6 | DEFECTO | media | Abre el selector de archivo. Los botones quedan fuera de la captura. Enter permitió continuar. El recorte puede depender de la pantalla virtual a 1280 × 800 | #47–48, #52 | Mantén visibles las acciones del selector en ese tamaño | M |

## 3. Te falta

No encontré cómo ocultar y volver a mostrar columnas, abrir una vista de registro de solo lectura ni generar un gráfico desde el resultado. Tampoco encontré una opción para exportar solo las coincidencias de la búsqueda de página. #72, #125–127, #134, #141, #155.

## 4. Textos

| Actual → propuesta | Captura |
|---|---|
| «Todas» + «hasta 10.000» → «Hasta 10.000 filas» | #9 |
| «Filtrar filas» → «Mostrar solo coincidencias de esta página» | #16 |
| «Clic para contar el total (ejecuta SELECT COUNT(*) FROM ...)» → «Clic para contar todas las filas» | #123 |
| «Se exportan todas las filas de la consulta, no solo la página visible.» → «El archivo incluye todas las páginas de la consulta. La búsqueda en la página se excluye.» | #72 |
| «Sin resultados» → quitar al abrir una tabla con datos | #4 |

## 5. Fortalezas a preservar

- El filtro por valores muestra frecuencias y actualiza el total. #144–147.
- `NULL` se distingue en la cuadrícula y el JSON conserva tipos y estructura en la previa. #44.
- La exportación confirma recuento y ruta. #56, #78, #114.

## 6. Notas

| Dimensión | Evidencia |
|---|---|
| Descubrimiento · 6/10 | La acción de contar parece parte del paginador. #123 |
| Inteligencia percibida · 8/10 | Frecuencias por valor y resumen inmediato de selección. #137, #144 |
| Visual · 7/10 | Selección clara, con demasiado espacio inicial para el panel vacío. #4, #95 |
| Lenguaje · 7/10 | «Todas» promete más que su límite. #9 |
| Fluidez · 8/10 | La página siguiente respondió al atajo y mostró 9 ms. #138 |
| Consistencia · 6/10 | Dos controles de filtrado tienen distinto alcance al exportar. #72, #149 |
| Accesibilidad · 6/10 | Funcionaron selección y paginación por teclado. El pie recortó el resumen. #11, #137–138 |

## 7. Seguridad e integridad

No observé pérdida de datos ni cambios de base sin confirmar. Ejecuté consultas de lectura, salí de los editores de celda sin aplicar cambios y verifiqué los recuentos y destinos anunciados por Rowly desde la interfaz. La confirmación JSON informó 2.400 filas pese a las 16 coincidencias visibles, el riesgo de alcance de R1. #57, #70, #78, #102, #114.