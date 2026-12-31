# Rowly DB · Primer uso y conexiones

Dejé **Tienda PostgreSQL** y **Tienda MariaDB** guardadas y operativas, con **Tienda PostgreSQL activa**. Volví a probar ambas con la contraseña guardada, sin reescribirla (capturas 075, 119, 122 y 127).

## 1. Probado

| Tarea | Resultado | Intentos | Captura |
|---|---|---:|---|
| Detectar campos vacíos y continuar | ok | 1 prueba con Nombre y Usuario vacíos | 007, 040 |
| Recuperar una contraseña incorrecta | con fricción | 2 pruebas, error y corrección | 027, 030, 032 |
| Recuperar un puerto incorrecto | con fricción | 2 pruebas, error y corrección | 034, 036, 040 |
| Probar y guardar PostgreSQL con clave | ok | 1 guardado tras la prueba correcta | 040, 044, 075 |
| Probar y guardar MariaDB con clave | ok | 1 prueba y 1 guardado | 062, 064, 122 |
| Completar el formulario solo con teclado | con fricción | 3 recorridos, 2 altas completadas | 003–010, 042–044, 048–064 |
| Revisar motores y SSL | ok | 3 motores revisados, 2 pruebas de modo SSL en la temporal | 002, 025, 060, 079, 098, 100 |
| Crear y renombrar la conexión temporal | ok | 1 alta y 1 edición | 102, 109–110 |
| Duplicar la conexión temporal | no encontrado | 3 vías exploradas, cuadrícula, lista y editor | 070–074, 104–106 |
| Borrar la conexión temporal | ok | 2 aperturas, cancelé y luego confirmé | 111–112, 119 |
| Cambiar entre motores | ok | 3 cambios desde el selector | 065–068, 125–127 |

El selector ofrece MySQL, MariaDB y PostgreSQL. Los tres formularios muestran un interruptor SSL y cuatro modos: Automático, Requerido, Verificar CA y Verificar CA y host. Inspeccioné MySQL en el formulario (002, 025, 060, 079).

## 2. Problemas

| ID | Tipo | Severidad | Qué pasa y cómo reproducirlo | Captura | Propuesta mínima | Esfuerzo |
|---|---|---|---|---|---|---|
| C1 | DEFECTO | alta | Prueba PostgreSQL en `55440` y cambia a `55441`. Sigue visible «Conexión correcta» hasta que repites la prueba y falla. | 032–036 | Invalida el resultado al cambiar parámetros de conexión. | S |
| C2 | DEFECTO | media | Cambia el nombre de la temporal en el editor y pulsa `Escape`. El diálogo se cierra y descarta el cambio sin aviso. | 116–117 | Pide confirmación al cerrar si hay cambios pendientes. | S |
| C3 | OPORTUNIDAD | media | Prueba con una contraseña incorrecta y vuelve al campo con `Mayús+Tab`. El panel del error sigue abierto sobre la contraseña mientras la corriges. | 027–030 | Muestra el diagnóstico sin cubrir los campos que puedes corregir. | M |
| C4 | DEFECTO | media | Desde Nombre, retrocede con `Mayús+Tab`. Hay pasos sin indicador visible antes de llegar a «Guardar y conectar». | 003–006 | Haz visible el foco en cada paso y revisa el recorrido circular del diálogo. | S |
| C5 | OPORTUNIDAD | baja | En cuadrícula, el destino de PostgreSQL se trunca. Al pasar el puntero aparecen Editar y Eliminar y queda aún menos espacio para el destino. En lista se ve completo. | 069–073 | Reserva espacio para las acciones y permite ver el destino completo. | S |

## 3. Te falta

- **Duplicar conexión.** No encontré la acción al pasar el puntero, hacer clic derecho o abrir el editor (070–074, 104–106).
- **Ver el modo SSL con las opciones plegadas.** En Automático solo vi el interruptor activo y la flecha. Mostrar «Automático» haría visible que puede conectar sin cifrar (024–025, 096).

## 4. Textos

| Actual | Propuesta | Captura |
|---|---|---|
| «Conecta una base de datos para comenzar.» | Quitar. «Nueva conexión» ya indica el siguiente paso. | 001 |
| «Schema» | «Esquema» | 040, 062 |
| «SSL no: el servidor no tiene TLS habilitado» | «Sin cifrado. El servidor no tiene TLS habilitado.» | 040 |
| «PostgreSQL · tienda@127.0.0.1» | «PostgreSQL en 127.0.0.1 (tienda)» | 065 |

## 5. Fortalezas a preservar

- La marca y los iconos de motor dan personalidad. El estado vacío tiene una acción dominante y las tarjetas combinan icono y nombre (001–002).
- Los diagnósticos dan destino, pasos de recuperación y detalle técnico. El éxito informa versión, latencia y cifrado negociado (027, 036, 040, 062).
- La confirmación de borrado nombra la conexión, explica qué se elimina y qué va a la papelera, y enfoca «Cancelar» (111–112).

## 6. Notas

- **Descubrimiento 7/10.** Crear y cambiar de conexión fue directo, mientras que las acciones de gestión aparecieron al pasar el puntero (001–002, 065, 069–073).
- **Inteligencia percibida 7/10.** Distingue credenciales, puerto y TLS, pero conserva un éxito obsoleto al editar el puerto (027, 034–036, 098).
- **Visual 7/10.** Buena jerarquía de acciones y motores. El diagnóstico compite por espacio con el formulario (002, 027).
- **Lenguaje 7/10.** Las instrucciones de recuperación son concretas y se cuela «Schema» en el resultado (036, 040).
- **Fluidez 8/10.** El selector cambió de motor y mostró el explorador correspondiente en cada intento. Evalué la interacción en pantalla virtual de 1280×800, sin medir animaciones (065–068, 125–127).
- **Consistencia 8/10.** Los tres motores comparten estructura y opciones SSL (025, 060, 079).
- **Accesibilidad 6/10.** Pude crear ambas conexiones con teclado dentro del formulario, con pasos de foco sin señal visible (003–006, 044, 064).

## 7. Seguridad e integridad

Hubo pérdida de **una edición sin guardar** al pulsar `Escape` y un **indicador de éxito engañoso** al cambiar el puerto (034, 116–117). No observé cambios sin confirmar en las conexiones guardadas. Verifiqué que cancelar el borrado conservó la temporal y que confirmarlo dejó solo las dos conexiones principales (111–112, 119). No ejecuté consultas de escritura. En modo Automático, PostgreSQL informó que estaba sin cifrar y MariaDB informó TLS 1.3 (075, 122).