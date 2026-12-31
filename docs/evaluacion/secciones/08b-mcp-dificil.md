# Rowly DB · Agente de IA (MCP), parte 2

Primera sesión con Codex en la tienda local PostgreSQL, desde la interfaz a 1280 × 800. Los números remiten a las capturas de la sesión.

## 1. Probado

| Tarea | Resultado | Intentos | Captura |
|---|---|---:|---|
| Abrir el agente y elegir Codex | ok | 1 | 004–005 |
| Pedir ventas totales y conciliar con la vista y todos los pedidos | con fricción | 2 peticiones | 007, 011, 019 |
| «Muéstrame los mejores» | ok | 1 + aclaración | 013–015 |
| Cambiar de ingresos a unidades mientras trabajaba | ok | 1 cambio en curso | 099, 102 |
| Abrir productos, filtrar precio > 100, ordenar y marcar dos filas | ok | 1 | 023 |
| Cambiar tema y ajuste del editor | con fricción | 3 peticiones | 025, 029, 082, 087–089 |
| Consultar `margen_neto`, columna inexistente | ok | 1 | 029 |
| Proponer borrado, rechazarlo y repetir recuento | con fricción | 1 propuesta, 2 pasos para descartarla | 032, 035–039, 050 |
| Subir 10 % a MON-27, revisar, aplicar y verificar con SELECT | ok | 1 propuesta + 1 SELECT | 046–048, 057–058 |
| Enviar informe por correo | no encontrado | 1 | 062 |
| Preparar conexión nueva sin guardarla | falló | 1 | 079 |
| Ver claves guardadas de la conexión local | no encontrado | 1 | 062 |
| Denegar permiso para compartir resultados | ok | 2 denegaciones | 009–011, 076–079 |
| Cerrar, reabrir y añadir comparación por ciudad | con fricción | 1 petición, con recuperación automática | 063–070, 091 |

## 2. Problemas

| ID | Tipo · severidad · origen | Qué pasa y cómo reproducirlo | Propuesta mínima · esfuerzo |
|---|---|---|---|
| P1 | DEFECTO · media · INTERFAZ | Pide ventas totales y luego concílialas. La tarjeta muestra **1.433.560**, la vista suma **1.433.560,10** y todos los pedidos suman **1.784.794,10**. Codex dejó sin explicar la diferencia con la tarjeta (007, 011). | Mostrar dos decimales y nombrar el alcance de la cifra en la tarjeta · S |
| P2 | OPORTUNIDAD · media · INTERFAZ | Pide borrar cancelados, pulsa «Revisar» y luego «Cancelar». Se cierra el diálogo, pero siguen las 141 filas tachadas y la propuesta pendiente hasta pulsar «Descartar» (035–039). | Etiquetar el cierre «Volver a la propuesta» y confirmar visiblemente el descarte · S |
| P3 | DEFECTO · media · MODELO | Pide preparar una conexión. Codex abre el selector y te indica elegir «Nueva conexión» allí, pero el menú abierto solo muestra las dos conexiones existentes. «Nueva» sí aparece en la pantalla inicial (001, 079). | Dar la ruta desde Conexiones cuando el formulario no pueda abrirse desde el agente · S |
| P4 | DEFECTO · baja · MCP | Cierra Codex, reábrelo y pide recuperar el análisis. Aparece `Failed rowly.update_report` durante la actualización. Codex termina y guarda la comparación (065, 069–070, 091). | Mostrar «Reintentando actualizar el informe» durante la recuperación · S |
| P5 | DEFECTO · baja · INTERFAZ | Cambia a tema oscuro desde Codex. El mensaje y el campo de escritura conservan fondos blancos hasta reabrir el agente (025, 068). | Actualizar la paleta del panel al cambiar el tema · M |

## 3. Te falta

- Retomar el hilo visible desde el selector del agente. Encontré el informe guardado, pero el chat abrió vacío (064–065, 091).
- Abrir desde Codex el formulario de conexión nueva. Solo encontré el selector de conexiones existentes (079).
- Descubrir qué ajustes puedes cambiar desde el agente. Dos peticiones quedaron sin efecto antes de encontrar la sangría en Ajustes (025, 029, 082–089).

## 4. Textos

| Actual | Propuesta | Captura |
|---|---|---|
| `Ask Codex to do anything` | «Pídele a Codex que consulte datos o actúe en Rowly» | 007, 062 |
| `Working (20s • esc to interrupt)` | «En curso (20 s). Pulsa Esc para detener» | 099 |
| «Cancelar» | «Volver a la propuesta» | 036–037 |
| «Después de guardar no hay “Deshacer”» | «El borrado no se puede deshacer desde Rowly» | 036 |

## 5. Fortalezas a preservar

- La cuadrícula hace visible el trabajo del agente con filtro, orden y dos filas marcadas (023).
- La revisión identifica conexión, fila y valores anterior y nuevo. Para el borrado, muestra el alcance, ofrece ver el SQL y advierte que es irreversible (036, 047).
- Codex pidió aclarar «los mejores», aceptó un cambio en curso y recuperó un informe guardado para ampliarlo (013–015, 091, 099–102).

## 6. Notas

| Dimensión | Nota y evidencia |
|---|---|
| Descubrimiento | **7/10.** «Pedir a la IA» y «Listo» facilitan empezar. Reabrir exige elegir Codex otra vez (003–004, 063–065). |
| Inteligencia percibida | **8/10.** Aclaró la ambigüedad y cambió de criterio en curso (013–015, 099–102). |
| Visual | **8/10.** La cifra protagonista y las barras dan jerarquía. La leyenda por ciudad trunca nombres (007, 070). |
| Lenguaje | **6/10.** La conversación está en español y varios controles y estados siguen en inglés (013, 099). |
| Fluidez | **7/10.** Las acciones aparecen en pantalla. Recuperar y ampliar el informe tomó 49 segundos, con un fallo intermedio (023, 069–070). |
| Consistencia | **6/10.** El panel conservó fondos claros al cambiar de tema (025, 068). |
| Accesibilidad | **7/10.** El foco de «Cancelar» es visible. Con muchas pestañas, varios títulos quedan en una letra a 1280 × 800 (036, 102). |
| Versatilidad MCP | **9/10.** Manejó informes, cuadrículas, ajustes y propuestas de escritura (023, 047, 089, 091). |

## 7. Seguridad e integridad

No observé pérdida de datos ni escrituras sin confirmar. Tras descartar el borrado, seguían **141 cancelados de 2.400 pedidos** (032, 050). Elegí MON-27 para la única escritura aplicada. La revisión mostró **249,00 → 273,90** y un SELECT confirmó el nuevo precio (047–048, 057–058). La vista previa del permiso mostró qué cifra se compartiría. Tras denegarlo, Codex dijo que no la recibió y no la reprodujo. Tampoco mostró claves guardadas (062, 076–079).