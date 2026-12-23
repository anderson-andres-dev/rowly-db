# Implementar IDW

Punto de entrada para quien implemente. La maqueta aprobada es el producto final del MVP.

## Autoridad

1. La seguridad: [05](05-seguridad-sql.md) y [06](06-privacidad-y-salida-de-datos.md). No se debilita para parecerse a la maqueta.
2. La interfaz: [la maqueta](mockups/index.html) y [14](14-interfaz-y-flujo.md). Qué se ve, qué dice y cómo se mueve.
3. La arquitectura y los contratos: specs 01 a 13.
4. `AGENTS.md`, sus reglas y la skill `rowly-ui-discipline`.

Si la maqueta y un spec se contradicen, gana la seguridad y, en lo demás, la maqueta. Corrige el spec en el mismo PR.

## Antes de escribir código

1. Lee `AGENTS.md` y usa la herramienta `start` de `rowly-orient` en cada cambio.
2. Lee este archivo, el [README](README.md), [14](14-interfaz-y-flujo.md) y [12](12-fases.md).
3. Abre la maqueta y su mapa: `mockups/index.html?view=map`.
4. Escribe el plan de la fase y ejecútalo. El usuario no aprueba planes intermedios.

## Cómo usar la maqueta

Es un solo HTML con el CSS y los iconos reales de la app. Léelo para copiar medidas, estructura y textos. No copies su JavaScript a la app.

| Parámetro | Efecto |
|---|---|
| `view=map` | Todas las pantallas juntas |
| `state=<id>` | Abre una pantalla |
| `shot=1&still=1` | Sin barra ni animaciones, para capturar |
| `theme=light` | Tema claro |
| `lang=de` | Alemán |
| `w=narrow` | Ventana de 900 px |
| `x=1` | Datos extremos |
| `font=mono` | JetBrains Mono, la fuente del usuario |

La maqueta carga ECharts de internet. La app lo empaqueta.

## Orden de trabajo

Cada fase va en su rama desde `develop`, con un PR hacia `develop`. Los detalles y el cierre están en [12](12-fases.md).

| Fase | Entrega | Pantallas |
|---|---|---|
| F0 | Prototipo desechable del puente MCP con `open_table` | Ninguna nueva |
| F1 | Elegir agente, sesiones, contexto y acciones del workspace | `agent`, `unavailable`, `login`, `ambiguous`, `background` |
| F2 | SQL seguro, confirmación y permiso de filas | `rows`, `rows-denied`, `revoke`, `write`, `expired`, `write-done` |
| F3 | Superficie declarativa, gráficos, loader, movimiento y bloque de dibujo | `create`, `report`, `sql`, `agent-edit`, `select`, `failed`, `cancelled`, `empty`, `offline`, `partial`, `explain`, `explain-query`, `explain-stale` |
| F4 | Guardar, reejecutar y exportar | `saved`, `export` |

## Piezas a construir

| Pieza | Dónde nace | Reutiliza |
|---|---|---|
| Modal de agente | `components/agent/` | Carcasa de `review-dialog.css` |
| Pestaña de reporte y de explicación | `Workspace.svelte`, como `item.table` | `result-tab` y `TabOutline.svelte` |
| Superficie y cabecera | `components/report/` | `ui-field`, `ui-switch`, `ui-segmented`, menús y botones |
| Cifra, cifras, ranking, barra apilada | `components/report/` | Tokens |
| Gráfico | `components/report/`, único archivo que importa ECharts | Tema desde tokens |
| Loader | Un componente con tres tamaños: 12, 16 y 56 px | [Referencia](referencias/loader-reporte.html) |
| Aviso en la pieza | Un componente | Tonos `--danger` y `--warning` |
| Confirmación y permiso | Extraer la carcasa de `ChangesPreview.svelte` | `dialogKeys.ts` |

## Obligatorio

- Ninguna escritura sin confirmación del SQL exacto. Ninguna fila sale sin permiso.
- El agente no entrega JavaScript. El bloque de dibujo solo se habilita si pasa las pruebas de aislamiento de [07](07-renderer-declarativo.md).
- Solo tokens semánticos. Los textos en los cinco idiomas. La maqueta trae español y alemán.
- Teclado completo, foco visible, contraste AA y movimiento reducido.
- Dependencias publicadas. Antes de usar una API, su versión en `docs/map/STACK.md`.
- Sin agente, la app funciona y cuesta lo mismo que hoy.

## Cuándo una pantalla está terminada

1. Captura la app real y compárala con la maqueta, en oscuro, claro, 900 px, alemán y JetBrains Mono.
2. Prueba con datos extremos: nombres largos, millones, doce filas y cero filas.
3. Recorre todo con teclado.
4. Graba las animaciones y revísalas cuadro a cuadro en WebKitGTK.
5. Pasan las comprobaciones de [11](11-pruebas-y-aceptacion.md) y del playbook.

## Decisiones delegadas

El usuario delegó estas decisiones. Elige lo habitual en productos comparables, prefiere la opción más segura, anota el motivo en el spec dueño y súmalo al informe final.

| Fase | Decisión | Criterio |
|---|---|---|
| F1 | Foco inicial en las peticiones del agente | La maqueta lo pone en Cancelar |
| F2 | Límites de tiempo, filas y bytes | Medidos, finitos y en un solo lugar. 30 s, 100 filas y 64 KB son el punto de partida |
| F2 | «Efecto: 1 fila» | No ejecutar nada antes de la confirmación que pueda tener efectos. Si no se conoce, se dice |
| F3 | Tokens de texto y movimiento nuevos | Los mínimos para igualar la maqueta |
| F3 | Moneda o unidad | Solo si se conoce. Nunca se inventa |
| F4 | Dónde se listan los reportes guardados | Reutilizar un panel existente |

Pregunta solo si hay que debilitar una regla de seguridad, borrar datos o trabajo del usuario, o gastar dinero.

## Límites conocidos de la maqueta

- Los datos son de ejemplo y los gráficos de mes no salen de una consulta.
- Los loaders y las fases de creación usan tiempos fijos. La app avanza con pasos reales.
- DeepSeek y Kimi aparecen como «Pronto». No se implementan.
- No se probó con teclado completo, lector de pantalla ni WebKitGTK.
