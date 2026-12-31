# Crear y modificar tablas

**Estado:** fases 1 y 2 implementadas. Maqueta: [mockup/index.html](mockup/index.html), con los estilos reales de la app (necesita `app/node_modules`).

Nota temporal de diseño. Lo que se apruebe pasa a sus documentos dueños al implementarse.

## Entradas

- Clic derecho en la conexión o en un schema: «Nueva tabla».
- Clic derecho en una tabla: «Modificar tabla».

Son el mismo formulario. En «Modificar» llega lleno y el SQL contiene solo lo que cambió.

## Formulario

Un modal, el mismo para crear y modificar.

- **Cabecera:** una línea, `schema.tabla`; el nombre se edita ahí mismo. En producción, la confirmación de aplicar lo dice, como en la revisión de datos.
- **Tarjeta de edición:** pestañas Columnas, Foreign keys, Indexes y Opciones (`COMMENT`, `ENGINE`, `COLLATE`); a la derecha de la misma barra, mover, quitar, deshacer y rehacer.
- **Panel derecho:** sin `select`. Las opciones cortas están a la vista, las listas largas tienen buscador, la foreign key es un botón hasta que se crea y en un index las columnas se marcan en orden. Lo que aparece se abre con una animación corta.
- **Columnas** como la grilla de resultados: nombre con la llave de clave primaria, tipo, `NOT NULL`, `DEFAULT` y `REFERENCES`.
- **Hoja de propiedades** de lo seleccionado, etiqueta y control en columnas fijas, por grupos: valor (`AUTO_INCREMENT` o `IDENTITY`, `UNSIGNED`, `DEFAULT`), foreign key (`REFERENCES`, columna, `ON DELETE`, `ON UPDATE`) y otros (`COMMENT`, `COLLATE`). Solo lo que aplica al motor y al tipo.
- Tipos: lista que se filtra al escribir; el tamaño queda seleccionado.
- Foreign keys: se crean eligiendo `REFERENCES`; la columna nueva copia el tipo referenciado y una incompatibilidad se señala ahí mismo.
- SQL abajo, de solo lectura, con alto ajustable.
- Cambios pendientes con los colores de la grilla. Antes de aplicar, una revisión; si falla, el error del servidor y qué sentencias se aplicaron.
- Teclado: `Enter` baja o agrega una columna, flechas entre filas, `Alt+Insert` agrega, `Alt+Delete` quita, `Alt+↑↓` mueve, `Ctrl+Z`, `Ctrl+S` revisa.

## Textos

Lo que es del motor no se traduce, en ningún idioma: `DEFAULT`, `NOT NULL`, `UNSIGNED`, `REFERENCES`, `ON DELETE`, `COMMENT`, foreign key, index y los nombres de las operaciones. El resto es breve y técnico; la interfaz no explica.

## Decisiones sobre el estudio de competidores

Base: un estudio de DataGrip, TablePlus, DBeaver, Beekeeper, Navicat, pgAdmin y Workbench (diciembre de 2026).

| Se adopta | De |
|---|---|
| Cuadrícula con inspector | Navicat |
| Edición directa y cambios pendientes | TablePlus |
| Relación desde la columna, con parejas y tipos comparados | pgAdmin (pedido abierto), DBeaver |
| SQL visible mientras se edita | DataGrip |

Se descarta el árbol de objetos de DataGrip (más clics para comparar columnas) y el SQL editable (formulario y SQL podrían contradecirse).
Se pospone: `CHECK`, columnas generadas, índices parciales o funcionales, diagramas y particiones. Lo que el formulario no edita se conserva.

## Qué cambia según el motor

Regla: el formulario no conoce motores. Cada motor declara capacidades y el formulario muestra lo que declaran.
**Al agregar un motor o una línea de versión, esta tabla es la lista de preguntas que hay que responder.**

Comprobado contra MySQL 8.4.11, MariaDB 11.8.9 y PostgreSQL 18.6. Las líneas anteriores no se han probado.

| Capacidad | MySQL | MariaDB | PostgreSQL |
|---|---|---|---|
| Posición de una columna | `AFTER`, `FIRST` | Igual | Solo al crear |
| Autoincremental | Entero, una por tabla, primera de una clave | Igual | `IDENTITY` en `smallint`, `integer`, `bigint`; sin `DEFAULT` |
| `UNSIGNED`, `ENGINE` | Sí | Sí | No |
| Comentarios | `COMMENT` en la definición | Igual | `COMMENT ON` |
| PK sobre `text` o `json` | No | `text` no | `json` no |
| Index sobre `text` o `json` | No | Sí | `json` no, `jsonb` sí |
| `DEFAULT` literal en `text`, `json` | Solo como `(expr)` | Sí | Sí |
| `DEFAULT` expression | Entre paréntesis, salvo `CURRENT_TIMESTAMP` en `timestamp` y `datetime` | Sin paréntesis | Sin paréntesis |
| Destino de una foreign key | `PRIMARY KEY` o `UNIQUE` completa | Igual | Igual |
| Tipos de una foreign key | Mismo tipo, signo y collation; el largo de texto puede variar | Igual | Misma familia |
| `SET NULL` sobre `NOT NULL` | Error al definir | Igual | Se acepta y falla al ejecutar |
| Index de la foreign key | Se crea solo y no se puede quitar | Igual | No se crea |
| Quitar y volver a crear una foreign key con el mismo nombre | Dos sentencias | Igual | Una |
| Acciones referenciales | `RESTRICT`, `CASCADE`, `SET NULL`, `NO ACTION` | Igual | Además `SET DEFAULT` |
| Cambiar una columna | `MODIFY` o `CHANGE` repiten la definición | Igual | Un `ALTER COLUMN` por atributo |
| Cambiar de familia de tipo | Conversión implícita | Igual | `USING` |
| DDL en transacción | No | No | Sí |

`MyISAM` acepta una foreign key y la descarta sin avisar: el formulario la bloquea.

Lo que el motor rechazaría por la definición se bloquea antes de enviar. Lo que depende de los datos (`NOT NULL` con filas en
`NULL`, una conversión de tipo que no cabe) solo lo puede decir el servidor.

## Arquitectura

- El borrador de tabla es neutro: columnas con un id estable y su nombre original, claves e índices.
- El backend genera el SQL a partir de (tabla original, borrador, dialecto). La UI no arma sentencias.
- Las diferencias son datos del motor: capacidades en la definición del dialecto y en `support/<motor>.json` por línea.
- Nada se ejecuta sin la revisión; producción pide confirmación en el backend. Borrar una columna (fase 2) también.
- La transacción manda el texto tal cual: un `;` en lo que se escribe libre (tipo, Expression) bloquea la creación.
- Sin transacciones de DDL, un fallo a mitad indica qué sentencias sí se aplicaron y recarga el catálogo.

## Riesgo principal

En MySQL y MariaDB, `MODIFY` y `CHANGE` borran lo que no se repite: collation, `ON UPDATE`, comentario, expresión generada.
La introspección actual no lee todo eso. Antes de «Modificar» hay que ampliarla y probarla contra servidores reales:
crear la tabla, cambiar un atributo y comprobar que el resto queda igual.

## Fases

1. Nueva tabla: columnas, clave primaria, claves foráneas, índices, SQL y aplicar.
2. Modificar tabla.
3. `CHECK`, claves únicas compuestas y opciones de tabla.

## Estado

- Fase 1 (Nueva tabla) y fase 2 (Modificar tabla) implementadas: `crates/engine/src/table_design.rs` y su carpeta (`read.rs` lee la tabla, `alter.rs` genera los cambios), comandos `load_table_design`, `design_table` y `apply_table_design`, diseñador en `app/src/lib/components/tableDesigner/`.
- Verificadas con `crates/server-tests/tests/table_design.rs` contra MySQL 8.4.11, MariaDB 11.8.9 y PostgreSQL 18.6: leer y no tocar no genera sentencias, y cambiar conserva lo no tocado.
- Antes de aplicar se vuelve a leer la tabla; si cambió en el servidor, no se ejecuta nada.
- Se puede quitar pero no cambiar: columnas generadas, invisibles o con `CHECK` propio, `GENERATED ALWAYS`, indexes con prefijo, expresión, parciales u opciones propias (opclass, `fillfactor`, `NULLS NOT DISTINCT`) y foreign keys diferibles, `MATCH FULL` o `SET NULL (columnas)`.
- En MySQL y MariaDB una foreign key a la propia tabla se vuelve a crear en una sentencia aparte.
- En MySQL y MariaDB un fallo a mitad deja aplicadas las sentencias anteriores; se indica cuántas.
- Huecos: MySQL anterior a 8.0.13 no admite `DEFAULT` con expresión y el formulario no lo distingue; la collation de las columnas referenciadas no se lee del catálogo; con `sql_mode=ANSI_QUOTES` la tabla no se puede leer.
