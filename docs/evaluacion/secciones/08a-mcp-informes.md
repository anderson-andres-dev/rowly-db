## 1. Probado

Primera sesión en Rowly DB con Codex y la tienda local PostgreSQL. Las siete peticiones se enviaron en lenguaje natural, en el orden indicado. Codex no mostró solicitudes de permiso. Los tiempos son aproximados y se cuentan desde el envío efectivo.

| Tarea | Resultado | Intentos | Captura |
|---|---|---:|---|
| Abrir el agente y elegir Codex | ok | 1 | 003–006 |
| Explorar la base | ok · 29 s | 1 | 007–009 |
| Ver ventas de seis meses | con fricción · 17 s · los importes aparecen al pasar el ratón | 1 | 011, 096–097 |
| Identificar los clientes con mayor facturación | ok · 16 s · ranking visible | 1, con Enter adicional | 013–016 |
| Generar el informe comercial | ok · 33 s · indicadores y filtro por canal | 1, con Enter adicional | 017–021, 080–082 |
| Cambiar la visualización | ok · 9 s · barras horizontales ordenadas por categoría | 1 | 024 |
| Comparar con el período anterior | con fricción · 39 s · las filas de indicadores quedan sin identificar | 1 | 027–028 |
| Simplificar el informe | ok · 16 s · títulos más cortos, barras horizontales y comparación conservada | 1 | 031, 045–047 |
| Guardar y reabrir | ok · guardado inmediato y reapertura desde el explorador | 1 | 034, 043–045 |
| Exportar HTML | ok · aviso de éxito y archivo de 50,8 kB visible en el selector | 1 | 035–038, 094 |
| Exportar PDF | con fricción · seleccioné `salida.pdf` y el diálogo se cerró sin confirmación visible. No verifiqué el archivo | 1 | 087–091 |
| Consultar historial de versiones | no encontrado · Deshacer funcionó en sesión y quedó inactivo al reabrir | 3 vías | 039–045, 085 |
| Contrastar cifras en la consola | ok · totales, recuentos y dos líderes del ranking | 1 sesión | 058, 068, 078 |

## 2. Problemas

| ID · Tipo · Severidad · Origen | Qué pasa y cómo lo reproduces | Captura | Propuesta mínima · Esfuerzo |
|---|---|---|---|
| P1 · DEFECTO · media · MODELO | Pide comparar y luego simplificar. Ves dos filas con los mismos cuatro rótulos y sin fechas. El gráfico titula el detalle «Noviembre 2026» también cuando muestra el valor anterior, cuyo mes queda implícito. | 028, 031, 091 | Rotula ambas filas con sus fechas y muestra el mes propio de cada serie. S |
| P2 · OPORTUNIDAD · media · INTERFAZ | Abre Codex. El panel muestra instrucciones de terminal en inglés y, a 1280×800, la conversación y el informe compiten por altura. Al plegarlo recuperas el gráfico. La pantalla virtual pudo acentuar el recorte. | 006, 031–032 | Localiza la entrada y conserva un estado del agente visible al plegar el panel. M |
| P3 · OPORTUNIDAD · media · MODELO | Abre la serie de seis meses. Puedes ver la tendencia, pero para leer un importe tienes que apuntar con el ratón. El gráfico carece de escala vertical visible. | 096–097 | Usa una escala visible y ofrece los seis valores en una tabla. M |
| P4 · OPORTUNIDAD · media · INTERFAZ | Guarda, deshaz, cierra y reabre. Recuperas la versión guardada, pero no encontré cómo consultar o recuperar versiones anteriores desde la barra ni el menú contextual. | 039–045, 085 | Añade «Historial de versiones» con fecha y restauración. L |
| P5 · OPORTUNIDAD · baja · INTERFAZ | Elige «Imprimir o PDF» y luego «Imprimir a un archivo». Al finalizar, el diálogo se cierra sin un estado visible del resultado. Puede depender del diálogo del sistema. | 087–091 | Muestra el resultado del guardado y el destino cuando el sistema los confirme. M |

## 3. Te falta

- Un historial de versiones guardadas que puedas consultar y restaurar. Encontré Deshacer durante la sesión. (039–045)
- Una tabla visible con los valores mensuales que puedas consultar sin apuntar al gráfico. (096–097)

## 4. Textos

| Actual | Propuesta | Captura |
|---|---|---|
| «Ask Codex to do anything» | «Pregunta a Codex sobre tus datos» | 006 |
| «Usa el importe de la vista ventas_por_mes.» | «Ventas brutas de pedidos pagados» | 011, 068, 072 |
| «Cuota de ventas · 10 clientes (%)» | «Porcentaje de ventas de los 10 clientes principales» | 047 |
| «Canal: sin filtro» | «Canal» como etiqueta y «Todos» como opción | 080–082 |
| «Reporte exportado» | «Informe HTML guardado» | 038 |

## 5. Fortalezas a preservar

- Cada análisis inicial abrió una pestaña propia. Las revisiones se aplicaron al informe activo y un indicador visual señaló la actualización. (009, 011, 016, 027–031)
- Codex marcó diciembre como parcial y ajustó el corte del período anterior. El filtro por canal recalculó ambos períodos y pude revertirlo. (011, 027–028, 080–084)

## 6. Notas

| Dimensión | Nota y evidencia |
|---|---|
| Descubrimiento | **7/10.** «Pedir a la IA» y el selector son claros. El historial quedó sin encontrar. (003–004, 041) |
| Inteligencia percibida | **8/10.** Conservó el contexto y ajustó el corte temporal. (024, 028, 031) |
| Visual | **8/10.** Jerarquía clara entre título, indicadores y gráficos. Faltan rótulos de período. (032) |
| Lenguaje | **6/10.** Mezcla español con inglés de terminal y nombres técnicos. (006, 011) |
| Fluidez | **7/10.** Respuestas de 9 a 39 s y dos envíos necesitaron otro Enter. (013–024, 028) |
| Consistencia | **7/10.** Se conserva la estructura, pero el filtro pierde su etiqueta al seleccionar web. (080–082) |
| Accesibilidad | **6/10.** Hay atajos visibles para guardar y deshacer. Los importes de la serie requieren el puntero. (033, 039, 096–097) |
| Versatilidad MCP | **9/10.** Exploró, creó y revisó informes interactivos en siete peticiones. (009–031) |

## 7. Seguridad e integridad

No observé pérdida de datos ni cambios en la base. Codex abrió y revisó informes sin pedir permisos. Guardé explícitamente y comprobé la reapertura y el HTML. (009–031, 034, 045, 094)

En SQL excluí cancelados y pendientes, mantuve las ventas brutas antes de devoluciones y conté aparte los pedidos devueltos. Con corte al inicio del 28, coincidieron **794.941,10 y 1.115 pedidos** frente a **471.032,60 y 658**. Incluir el día 28 cambiaba los totales. También coincidieron, al redondear, **Paula Navarro, 96.200,60**, y **Carla Ortiz, 91.499,10**. (028, 044, 058, 063, 068, 078)