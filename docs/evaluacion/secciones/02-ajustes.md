## 1. Probado

Evaluación parcial de Rowly DB v0.4.2 en una pantalla virtual de 1280 × 800. Durante la prueba de teclado activé **Close** con Enter. La ventana se cerró y la pantalla siguió negra tras la espera (27–30). Quedó pendiente volver a español.

| Tarea | Resultado | Intentos | Captura |
|---|---|---|---|
| Abrir Ajustes y localizar sus apartados | ok | Abrí desde el engranaje y visité los cinco apartados visibles. | 01–06 |
| Cambiar idioma y revisar traducción | con fricción | Español → inglés. El cambio se aplicó en General, la navegación y la pantalla inicial. No vi cortes en esas vistas. Quedaron pendientes el tercer idioma y el regreso a español. | 21–24, 28–30 |
| Cambiar el estilo de filas | ok | Elegí «Plain». Confirmé la selección en Ajustes. Quedó pendiente verla en una cuadrícula y comprobar si se conserva al reabrir. | 22–23 |
| Cambiar modo y paleta | con fricción | Localicé Sistema, Claro, Oscuro, ocho paletas y su buscador. Quedó pendiente aplicarlos y evaluar el contraste en oscuro. | 03 |
| Revisar comportamiento del editor SQL | con fricción | Localicé siete controles de formato y autocompletado. Quedó pendiente cambiarlos y comprobar su efecto. | 04 |
| Ver, buscar y cambiar atajos | con fricción | Vi los primeros atajos y localicé el buscador. Quedó pendiente usarlo, recorrer el resto y probar la reasignación. | 05 |
| Buscar actualizaciones y ver el historial | ok | Pulsé «Buscar». Pasó por «Buscando…» y volvió a «Estás al día». Llegué a la versión más antigua del historial. | 07–12 |
| Cambiar y revertir preferencias de actualización | ok | Invertí ambos interruptores, comprobé que se conservaron al reabrir Ajustes y los devolví al estado inicial. Persistencia tras reiniciar pendiente. | 13–19 |
| Navegar solo con teclado | con fricción | Escape cerró Ajustes y mostró el foco en el engranaje. Después, Mayús+Tab enfocó **Close** y Enter cerró la aplicación. | 15, 24, 27–30 |
| Localizar fuentes, escala, restablecimiento, paquetes de soporte y permisos de IA | no encontrado | Revisé los cinco apartados visibles. En Atajos solo inspeccioné el inicio de la lista. | 02–06, 12 |

## 2. Problemas

| ID | Tipo | Severidad | Qué pasa y cómo reproducirlo | Captura | Propuesta mínima | Esfuerzo |
|---|---|---|---|---|---|---|
| A1 | OPORTUNIDAD | media | Abre «Versiones anteriores» y desplaza la rueda debajo de la lista. Se mueve el panel exterior y sigues viendo las primeras versiones. Para llegar al final, desplaza dentro de la lista. | 07–08, 12 | Usa un solo desplazamiento para el historial y el panel. | M |
| A2 | OPORTUNIDAD | baja | En Editor SQL → Formato, «Tamaño» muestra un número sin nombrar qué mide. | 04 | Cambia la etiqueta a «Tamaño de sangría». | S |

## 3. Te falta

En los apartados revisados no encontré:

- Tamaño de texto, escala de interfaz ni fuente del editor (03–04).
- Restablecimiento de preferencias por apartado (02–06).
- Creación de paquetes de soporte y un lugar para revisar los permisos del agente de IA (02–06).

## 4. Textos

| Actual | Propuesta | Captura |
|---|---|---|
| Tamaño | Tamaño de sangría | 04 |
| Con franjas / Planas | Alternadas / Uniformes | 02 |
| Buscar | Buscar actualizaciones | 06 |

## 5. Fortalezas a preservar

El acento turquesa da identidad y permite reconocer la selección y el foco. Las muestras de color y la etiqueta «Solo oscuro» ayudan a elegir una paleta. El idioma cambia en el momento y «Buscando…» comunica que la acción está en curso (02–03, 10, 22, 27).

## 6. Notas provisionales

- **Descubrimiento 7/10.** Encontré Ajustes en el engranaje y los cinco apartados estaban a la vista (01–02).
- **Inteligencia percibida 7/10.** Las paletas anticipan su compatibilidad con el modo oscuro (03).
- **Visual 8/10.** La jerarquía, las muestras y el color de acento distinguen categorías y selección (03).
- **Lenguaje 7/10.** El inglés se leyó bien en las vistas probadas y «Tamaño» quedó ambiguo en español (04, 22–24).
- **Fluidez 7/10.** El idioma respondió de inmediato y el historial exigió desplazar en una zona específica (08, 12, 22).
- **Consistencia 8/10.** Los interruptores mantuvieron el mismo patrón visual en Editor SQL y Actualizaciones (04, 06).
- **Accesibilidad 6/10.** Vi un contorno de foco claro en el engranaje y en **Close**. Quedaron pendientes el recorrido completo y el contraste en oscuro (15, 27).

## 7. Seguridad e integridad

No observé pérdida de datos ni confirmaciones engañosas. No abrí conexiones ni ejecuté SQL (01, 24). Los cambios de idioma, estilo de filas y preferencias de actualización se aplicaron al seleccionarlos, sin confirmación adicional (13–14, 22–23). Revertí las dos preferencias de actualización. Tras el cierre quedaron pendientes restaurar el idioma y el estilo de filas (18–19, 27–30).