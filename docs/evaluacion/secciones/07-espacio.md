## 1. Probado

Evalué Rowly DB 0.4.2 en una pantalla virtual de 1280 × 800, con las dos bases locales de prueba. Los números corresponden a las capturas de la sesión.

| Tarea | Resultado | Intentos | Captura |
|---|---|---|---|
| Crear, renombrar y cambiar de consola | ok | `Ctrl+N`, `+`, `Ctrl+Shift+R`, `Ctrl+Tab` y `Ctrl+1` | 007–013, 024, 033 |
| Reordenar pestañas | con fricción | Probé `Ctrl+Shift+Re Pág` y busqué «mover». Funcionó al arrastrar | 011–012, 136 |
| Cerrar y recuperar | con fricción | `Ctrl+W` cerró el archivo guardado. Cancelar conservó el borrador. Reabrí el SQL desde disco, sin encontrar cómo recuperar una consola cerrada | 032, 039–044, 077–079 |
| Crear carpeta, guardar y reabrir SQL | con fricción | Guardé `Ventas.sql` e `Inventario.sql`. Abrí la carpeta con `Alt+A` en el selector y reabrí desde el árbol | 035–044, 053–058, 100–115, 145–146 |
| Buscar archivos y texto | ok | `Ctrl+F` encontró el nombre en el selector y texto dentro de ambos SQL | 045–046, 059–064 |
| Crear mosaico, redimensionar y reunir paneles | ok | `Ctrl+Alt+M`, `Enter` y `Shift+Enter`. Arrastré ambos divisores y reuní grupos con `Ctrl+Alt+W` | 023–029, 080–081 |
| Ocultar y mostrar el explorador | ok | `Ctrl+E` en ambos sentidos | 023, 082 |
| Usar la terminal local | ok | Abrí con `Ctrl+T`, ejecuté `printf` y abrí y cerré otra sesión con atajos | 065–069, 082 |
| Abrir terminal conectada | falló | `Ctrl+Shift+D` en ambos motores. Rowly informó que faltaban los clientes en el `PATH` del entorno | 067, 086 |
| Encontrar la ayuda de atajos | ok | Ajustes → Atajos y hoja buscable con `Ctrl+Shift+?` | 015–019, 029–032 |
| Encontrar la paleta de comandos | no encontrado | Probé `Ctrl+Shift+P`, `Ctrl+P` y busqué «paleta» y «comando» en Atajos | 004, 030, 134, 138 |
| Volver a la conexión y comprobar el estado | con fricción | Cambié de motor y volví. También salí a Conexiones y reentré. No encontré cómo relanzar Rowly desde su ventana | 082–092, 126–131 |

## 2. Problemas

| ID | Tipo · severidad | Qué pasa y cómo reproducirlo | Captura | Propuesta mínima | Esfuerzo |
|---|---|---|---|---|---|
| P1 | DEFECTO · media | Desde la terminal, pulsa `Ctrl+N` y escribe `select`. La pestaña nueva queda seleccionada, pero las letras aparecen en el prompt. No ejecuté esa línea | 139–141 | Enfoca el editor al crear la consola | S |
| P2 | OPORTUNIDAD · media | Abre una carpeta y escribe «Inventario» en el filtro del Explorador. Aparece «Sin coincidencias» mientras `Inventario.sql` sigue visible debajo | 115, 120 | Identifica el filtro como exclusivo de la base de datos | S |
| P3 | OPORTUNIDAD · media | En **Abrir carpeta**, selecciona la carpeta. A 1280 × 800 no vi el botón de confirmación. `Enter` navegó a la carpeta y `Alt+A` confirmó. El recorte puede depender de la pantalla virtual y del gestor de ventanas | 108–115 | Mantén la acción de confirmar dentro del área visible | M |
| P4 | OPORTUNIDAD · baja | Abre el selector de mosaico. Las instrucciones se parten en varias líneas y «Ctrl de toda el área» deja el efecto ambiguo | 023 | Usa una fila por acción con el atajo completo | S |

## 3. Te falta

No encontré estas capacidades durante la prueba:

- Reabrir una consola recién cerrada, incluido su borrador (032, 039–044).
- Ejecutar acciones desde una paleta de comandos (004, 030, 134, 138).
- Buscar contenido en toda la carpeta SQL de una vez (046, 064, 120–122).
- Reordenar pestañas o ajustar divisores con el teclado (011–012, 027, 080, 136).

## 4. Textos

| Actual → propuesta | Captura |
|---|---|
| «Filtrar objetos...» → «Filtrar objetos de la base de datos» | 119–120 |
| «Ocultar panel de tablas» → «Mostrar u ocultar el explorador» | 017, 023, 082 |
| «Consola nueva» / «Nueva consola SQL» → «Nueva consola SQL» en ambos lugares | 018, 023 |
| «Juntar grupos» → «Unir grupos de pestañas» | 019, 081 |
| «No se encontró mariadb, mysql en el PATH» → «No se encontró `mariadb` ni `mysql` en el PATH». Conserva la instrucción de instalar el cliente | 086 |

## 5. Fortalezas a preservar

- El mosaico permite elegir una consola existente y colocarla a la derecha o debajo con el teclado. Los divisores responden al arrastre (023, 026–028, 080).
- El turquesa da identidad y señala la pestaña seleccionada. El icono distingue archivos de consolas y el punto avisa de cambios pendientes (077, 148).
- La hoja de atajos admite búsqueda y personalización. El aviso de cierre destaca el riesgo y enfoca **Cancelar** al abrirse (029–032, 078).

## 6. Notas

| Dimensión | Nota y evidencia |
|---|---|
| Descubrimiento | **6/10.** El menú de pestaña enseña atajos. Encontré el mosaico en Ajustes (006, 019). |
| Inteligencia percibida | **8/10.** Guardar propone el nombre de la consola con `.sql` (035). |
| Visual | **7/10.** La pestaña seleccionada se distingue y la leyenda del mosaico tiene poca jerarquía (023, 148). |
| Lenguaje | **7/10.** El cierre explica el riesgo. «Panel de tablas» describe solo parte del explorador (017, 078, 115). |
| Fluidez | **7/10.** Dividir y reunir resulta ágil. El foco interrumpe la escritura inmediata (026–028, 081, 139–141). |
| Consistencia | **7/10.** Los iconos de consola y archivo se mantienen. La misma acción de crear cambia de nombre (006, 018, 023, 148). |
| Accesibilidad | **6/10.** Pude navegar por zonas y usar la terminal con teclado. El foco al crear una consola y la confirmación del selector dificultaron el recorrido (065–066, 108–115, 139–141). |

## 7. Seguridad e integridad

No observé pérdida de SQL, cambios en las bases ni confirmaciones engañosas. **Cancelar** conservó el borrador y ambos archivos reabrieron con su consulta original (044, 062, 078–079, 146). Al volver a PostgreSQL dentro de Rowly se conservaron las pestañas, el mosaico, la carpeta y el borrador. La terminal se abrió con un historial nuevo (126–131).

**Reinicio completo sin verificar.** Dejé abiertos `Ventas.sql`, `Inventario.sql` y, en el panel derecho, `consola_1` con `SELECT 707 AS borrador_cierre;` sin guardar ni ejecutar (148).