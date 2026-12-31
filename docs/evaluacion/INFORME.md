# Rowly DB: evaluación de experiencia

Versión 0.4.2, rama `develop` (`2b3b9c5`). Evaluó Codex desde la interfaz, sin ver el código. Claude coordinó y verificó los hallazgos graves.

## 1. Diagnóstico

Rowly se siente como una herramienta seria y con identidad. El agente con MCP es lo más fuerte. Antes de publicar hay que cerrar tres fallos: dos pierden trabajo y uno rompe la cuadrícula. Lo demás es pulido y algunas capacidades que un cliente SQL suele tener.

**Recomendación: no publicar todavía.** Con B1, B2 y B3 resueltos, sí.

## 2. Puntuación: 7,2 / 10

| Dimensión | Peso | Nota | Evidencia |
|---|---|---|---|
| Usabilidad y descubrimiento | 20% | 6,3 | El árbol no tiene acciones, ejecutar solo se ve en atajos, el mosaico está escondido |
| Inteligencia percibida | 20% | 7,8 | Autocompleta por alias, traduce errores de claves, el agente conserva el contexto |
| Experiencia visual | 15% | 7,4 | Paletas, iconos y confirmaciones con buena jerarquía. Hay paneles vacíos grandes |
| Lenguaje | 15% | 6,6 | Categorías del árbol y terminal en inglés, «Tamaño», «Rompe el enlace» |
| Fluidez | 10% | 7,3 | Respuestas inmediatas. El foco no siempre queda donde se escribe |
| Versatilidad del MCP | 10% | 9,0 | Informes, cuadrículas, ajustes y escrituras con revisión |
| Consistencia y accesibilidad | 10% | 6,5 | Cerrar pestaña protege y cerrar ventana no. Hay pasos sin foco visible |

Las notas promedian las sesiones por sección. Son juicio de un agente, no de personas.

## 3. Bloqueantes

**Actualización 2026-12-28:** B1, B2 y B3 corregidos en el PR #170 y comprobados en la app. La puntuación y el texto de abajo describen la versión anterior. El estado está en [RELEVO.md](RELEVO.md).

### B1. Cerrar la ventana descarta las ediciones pendientes sin avisar
Edita una celda, pulsa Enter y cierra con la X. Confirmado en el código: las ediciones no se guardan (`stores/resultEdits.ts:16`) y `closeWindow` no las revisa (`routes/+layout.svelte:175`). Cerrar una pestaña sí avisa.
**Arreglo:** pedir confirmación si hay pendientes en cualquier conexión. Esfuerzo S a M. Incluye Alt+F4 y el cierre del sistema.

![antes de cerrar](img/b1-antes-de-cerrar.png)

### B2. Cancelar una consulta abre otra sesión y se pierde la transacción
`BEGIN`, tabla temporal, `SELECT pg_sleep(20)`, Escape. La tabla temporal desaparece y el aviso llega después. PostgreSQL permite cancelar sin perder la sesión.
**Arreglo:** conservar la sesión. Si no se puede, avisar antes. Esfuerzo M a L.

![sesión perdida](img/b2-sesion-perdida.png)

### B3. Tras cambiar columnas, la cuadrícula de PostgreSQL queda rota
Abre una tabla, añade o renombra una columna y recarga: `[0A000] cached plan must not change result type`.
**Arreglo:** invalidar el plan preparado y volver a leer las columnas. Esfuerzo M.

![cached plan](img/b3-cached-plan.png)

**Seguridad en lo demás:** ninguna escritura sin confirmar entre las probadas, los `SELECT` coincidieron con los lotes revisados, el agente respetó el rechazo y no mostró claves.

## 4. Caminos por sección

`S`, `M`, `L` es el esfuerzo. «Falta» es lo que se esperaba y no existe o no se descubrió.

### 4.1 Primer uso y conexiones
**Probado:** alta, prueba, errores, edición, borrado y cambio entre PostgreSQL y MariaDB.

| Arreglar | Esfuerzo |
|---|---|
| Alta: «Conexión correcta» sigue visible tras cambiar el puerto | S |
| Media: Escape descarta los cambios del formulario sin avisar | S |
| Media: el panel del error tapa la contraseña que vas a corregir | M |
| Media: pasos sin foco visible con Mayús+Tab | S |
| Baja: el destino se trunca en la cuadrícula de conexiones | S |

**Falta:** duplicar conexión; ver el modo SSL sin desplegar (en «Automático» puede conectar sin cifrar).

![éxito obsoleto](img/a1-exito-obsoleto.png)

### 4.2 Ajustes
**Probado:** idiomas, claro, oscuro, sistema, cinco paletas, formato, autocompletado, atajos con conflicto, actualizaciones.

| Arreglar | Esfuerzo |
|---|---|
| Media: con «mayúsculas» desactivado, Ctrl+L igual convierte a mayúsculas | M |
| Media: un atajo duplicado se asigna antes de que decidas | M |
| Baja: el buscador de atajos se va con el desplazamiento | S |
| Baja: el historial de versiones tiene un desplazamiento dentro de otro | M |

**Falta:** tamaño y fuente del editor; escala de la interfaz; restablecer por sección; una sección del agente de IA con sus permisos.

### 4.3 Explorador y crear base de datos
**Probado:** tablas, claves, vistas, funciones, filtro, `CREATE DATABASE`, esquema, tabla, índice y borrado.

| Arreglar | Esfuerzo |
|---|---|
| Alta: B3 | M |
| Media: los destinos de las claves foráneas solo se leen con el puntero | M |
| Media: categorías en inglés (`tables`, `columns`, `views`) | S |
| Baja: borrar dos tablas avisa «la tabla» en singular | S |

**Falta:**
- Crear base de datos, esquema o tabla desde la interfaz. Hoy todo es SQL.
- Menú contextual en el árbol: ver DDL, copiar nombre, preparar `ALTER` o `DROP` revisable.
- Cambiar a la base recién creada sin dar de alta otra conexión.
- Diagrama de relaciones.

`DROP INDEX` no pide confirmación. Es deliberado en el guard; decide si lo mantienes.

### 4.4 Editor SQL
**Probado:** joins, CTE, ventanas, autocompletado, diagnósticos, formato, buscar, parámetros, cancelar, historial, guard, transacciones, `EXPLAIN`.

| Arreglar | Esfuerzo |
|---|---|
| Alta: B2 | M a L |
| Media: la marca «Ejecutada correctamente» se queda sobre SQL ya editado | S |
| Media: la barra de buscar tapa el historial y el selector de conexión | S |
| Baja: Ctrl+N no siempre deja el foco en el editor | S |
| Baja: al escribir `)` a mano queda un cierre repetido | M |

**Falta:** botón «Ejecutar» visible; indicador de transacción abierta; `Ctrl+/` en la lista de atajos; plan de ejecución como vista.

![buscar tapa](img/a3-buscar-tapa.png)

### 4.5 Resultados y exportación
**Probado:** 200 000 filas, orden, filtros, paginado, selección con sumas, copia, exportación a CSV, JSON y Markdown.

| Arreglar | Esfuerzo |
|---|---|
| Alta: ves 16 coincidencias de la búsqueda y exportas 2 400 filas. El diálogo lo explica en letra pequeña | M |
| Media: la búsqueda se arrastra de una pestaña a otra y vacía la cuadrícula | M |
| Media: panel «Sin resultados» grande al abrir una tabla | S |
| Media: un texto largo no se puede leer completo | M |
| Baja: el resumen de selección se corta a 1280 px | S |

**Falta:** ocultar columnas; vista de registro; visor de texto y JSON; gráfico desde un resultado sin IA; exportar solo lo filtrado.

![alcance de exportar](img/a2-exportar-alcance.png)

### 4.6 Edición de datos
**Probado:** editar, `NULL`, insertar, borrar, revisar SQL, deshacer, violaciones de restricciones, vistas y joins.

| Arreglar | Esfuerzo |
|---|---|
| Crítica: B1 | S a M |
| Media: dos botones guardan, uno revisa y otro aplica directo, y no se distinguen | S |
| Baja: otra pestaña de la misma tabla queda desactualizada | M |
| Baja: deja marcar `NULL` en columnas que no lo admiten | S |

**Falta:** duplicar fila.

### 4.7 Pestañas, archivos y terminal
**Probado:** consolas, archivos, mosaico, atajos, terminal local, reinicio.

| Arreglar | Esfuerzo |
|---|---|
| Media: tras Ctrl+N desde la terminal, lo que escribes va al prompt | S |
| Media: «Filtrar objetos» no filtra archivos y no lo dice | S |
| Baja: la ayuda del mosaico es difícil de leer | S |

**Falta:** reabrir una consola cerrada; paleta de comandos; buscar en toda la carpeta; reordenar pestañas y divisores con teclado.

La terminal conectada no se pudo probar: no hay `psql` ni `mariadb` instalados. El mensaje lo explicó bien.

### 4.8 Agente de IA (MCP)
**Probado:** las nueve peticiones de ejemplo, ambigüedad, cambio a mitad, filtros y marcas, tema, borrado rechazado, subida de precio verificada, permisos denegados, recuperar un informe. Cifras contrastadas con SQL.

| Arreglar | Origen | Esfuerzo |
|---|---|---|
| Media: la comparación muestra dos filas de indicadores sin fechas | Modelo | S |
| Media: tarjeta sin decimales (1.433.560 frente a 1.433.560,10) y sin decir qué incluye | Interfaz | S |
| Media: la serie mensual exige pasar el puntero para leer importes | Interfaz | M |
| Media: tras «Revisar» y «Cancelar», la propuesta sigue pendiente y confunde | Interfaz | S |
| Media: al pedir una conexión nueva, indica una ruta que ahí no existe | Modelo | S |
| Baja: el panel no cambia de tema hasta reabrirlo | Interfaz | M |
| Baja: fallo visible de `update_report` antes de recuperarse | MCP | S |

**Falta:** historial de versiones de informes; retomar la conversación; abrir el formulario de conexión; saber qué ajustes puede cambiar el agente (el de números de línea no existe).

![comparación sin fechas](img/a4-comparacion-sin-fechas.png)
![panel en tema oscuro](img/a5-panel-oscuro.png)

## 5. Fortalezas que conviene conservar

- Confirmaciones con la sentencia exacta y el foco en «Cancelar».
- Revisión de cambios con valor anterior y nuevo.
- Diagnósticos de conexión con pasos para recuperarte.
- El agente muestra su trabajo en la cuadrícula y pide permiso antes de compartir datos.
- Al reiniciar vuelven consolas, mosaico y borradores.
- Paletas con personalidad y turquesa consistente para foco y selección.

![sesión restaurada](img/f1-restaura-sesion.png)

## 6. Prioridad por impacto y esfuerzo

1. **Antes de publicar:** B1, B3, B2.
2. **Impacto alto, esfuerzo bajo:** éxito obsoleto de conexión, marca de ejecución obsoleta, alcance de la exportación, categorías en español, foco en Ctrl+N, mayúsculas al formatear, fechas en la comparación.
3. **Impacto alto, esfuerzo medio:** menú contextual del árbol, botón «Ejecutar», visor de registro y texto, duplicar fila y conexión, tamaño de fuente.
4. **Después:** crear objetos desde la interfaz, diagrama, paleta de comandos, historial de informes.

## 7. Textos

| Ahora | Propuesta | Tipo |
|---|---|---|
| `tables`, `columns`, `views` | Tablas, Columnas, Vistas | Defecto |
| Ask Codex to do anything | No se controla desde Rowly (es del CLI). Añade una indicación propia en español | Oportunidad |
| Tamaño | Tamaño de sangría | Defecto |
| Schema | Esquema | Defecto |
| Todas (hasta 10.000) | Hasta 10.000 filas | Defecto |
| Filtrar filas | Solo coincidencias de esta página | Oportunidad |
| Rompe el enlace con otra tabla | La categoría indicada no existe | Oportunidad |
| Devolver | Restaurar | Preferencia |
| Juntar grupos | Unir grupos | Preferencia |
| Canal: sin filtro | Canal: todos | Preferencia |
| Conecta una base de datos para comenzar | Quitar | Preferencia |

## 8. Limitaciones

- Pantalla virtual de 1280 × 800, sin gestor de ventanas ni aceleración. No se valoran animaciones. El selector de archivos recortado se atribuye a ese entorno.
- **Agent KWin no se usó:** necesita instalar `kwin` con privilegios. Se usó Xvfb con `xdotool` y un MCP propio. `computer-use-linux` se descartó porque actúa sobre tu escritorio.
- Los perfiles fueron sesiones de Codex, no personas. El agente dentro de la app también fue Codex; con Claude puede cambiar.
- Sin probar: Windows, macOS, TLS real, instalar una actualización, lector de pantalla, clientes de terminal.
- Hallazgos medios y bajos verificados solo por el evaluador, con su captura.

## Detalle

- Informes por sección: [secciones/](secciones/).
- Capturas seleccionadas: [img/](img/). Las originales no se subieron.
- Arnés para repetir: [arnes/](arnes/).
