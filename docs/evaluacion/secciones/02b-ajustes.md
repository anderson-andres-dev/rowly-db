# Rowly DB · Ajustes, segunda pasada

Probé la interfaz por primera vez en una pantalla virtual de 1280 × 800, con PostgreSQL local. Dejé Rowly en español, con el tema Rowly en modo Sistema, y restauré las preferencias del editor y el atajo que modifiqué (156, 169, 171, 173).

## 1. Probado

| Tarea | Resultado | Intentos | Captura |
|---|---|---|---|
| Cambiar idioma | ok | Inglés → francés → español. El diálogo cambió en el acto. | 002–004, 016, 171 |
| Aplicar Claro, Oscuro y Sistema y comparar contraste | ok | Apliqué cinco paletas. Los títulos y las etiquetas principales se leían en Rowly, DataGrip, Gruvbox, Dracula y Nord. El texto secundario destacaba menos en Gruvbox oscuro. Evaluación visual. | 006–013, 167–169 |
| Cambiar formato SQL | con fricción | Espacios de 2 frente a tabulador de 4. Una consulta de 59 caracteres quedó en cuatro líneas con el límite en 57 y en una con el límite en 60. Verifiqué la alineación de `AS` y `ON`. La opción de mayúsculas se comportó de forma distinta al escribir y al formatear. | 092, 108, 117, 119–127, 142–154 |
| Cambiar autocompletado | ok | Con «Tab» activado recorrí dos sugerencias y acepté con Enter. Desactivado, Tab aceptó la primera. «Siempre» añadió alias y «Nunca» lo omitió. | 089, 108, 112–113, 159–161 |
| Recorrer y buscar atajos | ok | Revisé toda la lista, incluidos General, Editor y Resultados. Busqué «formatear» con ratón y teclado. | 018–030, 172–173 |
| Reasignar, provocar conflicto y restaurar | con fricción | Cambié Formatear SQL de Ctrl+L a Ctrl+Alt+L, luego a Ctrl+R. Apareció el conflicto con Reemplazar. Restauré Ctrl+L y comprobé que volvía a formatear. | 031–035, 092 |
| Buscar agente de IA | con fricción | «Pedir a la IA» y Ctrl+Shift+A abrieron el mismo selector. No encontré configuración del agente en Ajustes. | 093–097 |
| Buscar fuentes, escala y restablecimiento | no encontrado | No encontré fuente, escala ni restablecimiento general. Sí encontré el de todos los atajos y probé el del ancho SQL. | 017, 026, 049, 097, 123–124 |
| Recorrer Ajustes solo con teclado | con fricción | Abrí con Ctrl+coma y Espacio, cambié de sección con flechas, recorrí controles con Tab y Mayús+Tab, cambié una opción y salí con Esc. No pulsé Enter sobre los botones de ventana. | 037–055, 058–061, 171–175 |

## 2. Problemas

| ID | Tipo · severidad | Qué pasa y cómo reproducirlo | Captura | Propuesta mínima · esfuerzo |
|---|---|---|---|---|
| A1 | DEFECTO · media | Desactiva «Palabras clave en mayúsculas», escribe `select 1;` y pulsa Ctrl+L. El editor conserva las minúsculas al escribir y el formateador las convierte. Lo reproduje con dos consultas. | 108, 116–117, 150–154 | Aplica la preferencia también al formatear. **M** |
| A2 | OPORTUNIDAD · media | Asigna Ctrl+R a Formatear SQL. La fila muestra la combinación duplicada y el aviso, sin ofrecer una decisión antes del cambio. | 033–035 | Conserva la combinación anterior hasta que elijas cancelar o sustituir la asignación existente. **M** |
| A3 | OPORTUNIDAD · baja | Baja por la lista de atajos. El título queda visible y el buscador sale de pantalla. Para buscar con el ratón tuve que volver arriba. | 018–019, 026–029 | Mantén el buscador junto al título. **S** |
| A4 | OPORTUNIDAD · baja | En General, pasa con Tab desde «Planas». Hay un paso sin indicador visible antes de volver a la barra lateral. La captura virtual solo permite juzgar el indicador visible. | 040–044 | Haz visible el foco en cada parada del diálogo. **S** |

## 3. Te falta

- Encontrar y configurar el agente desde Ajustes. El selector está en la consola (093–097).
- Elegir la fuente y su tamaño para SQL, y ajustar la escala de la interfaz (017, 049, 097).
- Restablecer preferencias por sección. Encontré controles para atajos y para el ancho SQL (026, 123–124).

## 4. Textos

| Actual → propuesta | Captura |
|---|---|
| «Tamaño» → «Tamaño de sangría» | 017 |
| «Navegar sugerencias con Tab» → «Tab recorre las sugerencias». Añade «Si lo desactivas, Tab acepta la sugerencia seleccionada». | 017, 112–113, 159–161 |
| «Pulsa la combinación · Esc cancela» → «Pulsa la combinación. Para cancelar, pulsa Esc». | 031 |
| «Choca con “Reemplazar”» → «Ctrl+R ya se usa para Reemplazar». | 034 |
| «Pedir a la IA» → «Elegir un agente» mientras esa acción abra el selector. | 093–095 |

## 5. Fortalezas a preservar

Las miniaturas dan personalidad a las paletas y el cambio inmediato permite compararlas. Conserva el aviso de que Nord sigue oscuro incluso en Claro (007–011, 167). El buscador de atajos conserva la categoría del resultado y la restauración individual facilita probar combinaciones (030–035).

## 6. Notas

| Dimensión | Nota y evidencia |
|---|---|
| Descubrimiento | **7/10.** Las secciones son claras. El agente se descubre desde la consola (097, 093). |
| Inteligencia percibida | **8/10.** Sugiere tablas del esquema e inserta alias según la preferencia (112–113, 159–161). |
| Visual | **8/10.** Las paletas tienen personalidad y mantienen la jerarquía del diálogo (007–011). |
| Lenguaje | **7/10.** El aviso de Nord explica el resultado. «Tamaño» pierde precisión (167, 017). |
| Fluidez | **8/10.** Idioma y apariencia cambian en el mismo diálogo (003–004, 009–010). |
| Consistencia | **6/10.** La preferencia de mayúsculas diverge entre escritura y formato (150–154). |
| Accesibilidad | **7/10.** Flechas y Tab permiten operar Ajustes, con un paso sin foco visible (040–050). |

## 7. Seguridad e integridad

No observé pérdida de datos ni confirmaciones engañosas. El cambio sin confirmación que observé fue la asignación duplicada de Ctrl+R. Verifiqué la restauración de Ctrl+L al reabrir Ajustes (034–035, 173). Dejé creada la conexión local con la contraseña configurada para guardarse hasta reiniciar. Solo ejecuté `SELECT 1`, que devolvió `1` (081–083, 162).