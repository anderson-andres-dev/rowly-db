# Alcance de Rowly DB 1.0.0

Estado: aprobado el 30 de diciembre de 2026. Situación revisada el 31 de diciembre de 2026.

Objetivo: una 1.0.0 completa, estable y equilibrada para MySQL, MariaDB y PostgreSQL, sin necesidad de otra herramienta para el trabajo diario.

## Funciones obligatorias

El número indica el orden de implementación. En «Referencia» figuran los competidores en los que la función se confirmó con las [fuentes](#fuentes); «Sin verificar» indica que no se comprobó en ninguna.

| # | Función | Estado actual | Referencia | Trabajo |
|---|---|---|---|---|
| 1 | Ver y editar procedimientos, funciones y disparadores | Hecho (#186): se abren en una pestaña y se aplican tras revisar el SQL | HeidiSQL, DataGrip | Medio |
| 2 | Ver y editar vistas | Hecho (#187): en la misma pestaña que las rutinas, también las materializadas | HeidiSQL | Medio |
| 3 | Renombrar, vaciar, duplicar y eliminar desde el árbol | Hecho (#188): desde el menú o con F2 y Supr, con el SQL a la vista | Sin verificar | Bajo |
| 4 | Buscar un objeto por nombre en toda la conexión | Hecho (#189): con Ctrl+P, en todos los schemas y conexiones del espacio | Sin verificar | Bajo |
| 5 | Túnel SSH (#131) | No existe | DBeaver, TablePlus, Beekeeper Studio | Medio |
| 6 | Certificado y clave de cliente para TLS | Solo el certificado de la autoridad | Sin verificar | Bajo |
| 7 | Conexión en modo de solo lectura | El entorno de producción pide confirmación | TablePlus | Bajo |
| 8 | Exportar e importar conexiones, sin contraseñas | No existe | Sin verificar | Bajo |
| 9 | Importar CSV a una tabla | No existe | DBeaver, TablePlus | Medio |
| 10 | Ir a la fila referenciada por una foreign key | No existe | DBeaver | Medio |
| 11 | Visor de valores largos, JSON y binarios | Solo ayuda emergente para JSON | Sin verificar | Medio |
| 12 | Vista de registro (#133) | Hecha, en `develop` (#162) | Sin verificar | Bajo |
| 13 | Exportar a Excel (#132) | No existe | Sin verificar | Medio |
| 14 | Confirmar y revertir transacciones con controles visibles | Solo escribiendo `BEGIN` y `COMMIT` | DBeaver | Medio |
| 15 | Ejecutar un archivo `.sql` grande sin abrirlo en el editor | No existe | Sin verificar | Medio |
| 16 | Sesiones activas, con cancelación y cierre | No existe | pgAdmin | Medio |
| 17 | Plan de ejecución visual | Solo la salida de `EXPLAIN` | DataGrip | Alto |
| 18 | Diagrama de tablas y relaciones | No existe | DataGrip, DBeaver, DbGate | Alto |

## Fuera de las obligatorias

| Función | Decisión | Motivo |
|---|---|---|
| Fragmentos de SQL reutilizables | Opcional | Entra si sobra margen |
| Respaldo y restauración con las herramientas del motor | Opcional | La terminal cubre la necesidad |
| Usuarios, roles y permisos | Después de la 1.0 | Coste alto y uso ocasional |
| Comparar datos y estructuras | Después de la 1.0 | Coste alto y uso ocasional |
| Constructor visual de consultas | No aplica | El agente y el autocompletado cubren la necesidad |
| Tareas programadas desde la aplicación | No aplica | Pertenecen al servidor |
| Colaboración en la nube | No aplica | El producto es local |
| Motores NoSQL u otros motores | No aplica | Se evalúan después de la 1.0 |

## Condiciones de estabilidad

La 1.0.0 no se publica mientras alguna quede sin cumplir.

| Condición | Situación |
|---|---|
| CI completo en verde sobre `develop` y `main` | Se repite antes de publicar |
| Pruebas contra servidores reales en todas las líneas de versión verificadas | Cubiertas por el CI completo |
| Pruebas de extremo a extremo de la aplicación | Se ejecutan en el CI, solo contra MySQL |
| Vigilancia y diseño de tablas probados a mano en los tres motores | Probado el 31 de diciembre: vigilancia y creación de tabla. Falta modificar una tabla existente desde la interfaz |
| Sin errores abiertos que pierdan datos o bloqueen el trabajo | Revisar #138 (sin reproducir) y #172 |
| Actualización desde 0.4.2 sin perder conexiones ni ajustes | Probada el 31 de diciembre: conexiones, consolas, tema y ancho se conservan |
| Consumo de memoria estable con resultados grandes y vigilancia prolongada | Vigilancia de 12 minutos sobre una tabla de 16 044 filas paginada: estable (app 188 MB; vista web de 267 a 277 MB). Falta una prueba de varias horas |
| PostgreSQL 13 retirado de las versiones verificadas | Hecho (#208) |

La firma de instaladores y los canales de distribución (#125 a #130) se tratan al final.

## Para retomar el trabajo

1. Terminar #172: quitar el pie del CLI y añadir la línea inicial.
2. Verificar en la app el [mapa de atajos](../atajos-de-teclado.md) (#212).
3. Seguir con la función 5 (#131), con su maqueta aprobada antes.

## Fuentes

Consulta del 30 de diciembre de 2026. Varias son de terceros y conviene confirmarlas en la documentación oficial antes de usar una comparación en público.

- DataGrip: [comparación de esquemas](https://www.jetbrains.com/help/datagrip/schema-comparison-and-migration.html), [novedades](https://www.jetbrains.com/datagrip/whatsnew/).
- DBeaver: [edición Community](https://github.com/dbeaver/dbeaver/wiki/Community-Edition), [modo de transacción](https://dbeaver.com/docs/team-edition/web/Auto-and-Manual-commit-modes/), [guía de usuario](https://dbeaver.com/doc/DBeaver_v_22_0.pdf).
- TablePlus: [notas de versión](https://releasebot.io/updates/tableplus), [conexiones](https://docs.tableplus.com/gui-tools/manage-connections).
- Beekeeper Studio y DbGate: [comparación](https://sourceforge.net/software/compare/Beekeeper-Studio-vs-DbGate/), [tabla de DbGate](https://www.dbgate.io/news/2026-08-19-database-tools-feature-comparison/).
- HeidiSQL, Navicat, pgAdmin y MySQL Workbench: [HeidiSQL y Navicat](https://sourceforge.net/software/compare/HeidiSQL-vs-Navicat-Premium/), [MySQL Workbench y pgAdmin](https://sourceforge.net/software/compare/MySQL-Workbench-vs-pgAdmin/).
