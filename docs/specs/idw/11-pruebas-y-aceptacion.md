# Pruebas y criterios de aceptación

## Propósito

Definir las pruebas que permiten cerrar cada fase y los criterios funcionales del MVP.

## Alcance

Este spec cubre pruebas unitarias, integración, servidor real, E2E, seguridad, recursos, plataformas y regresión. No sustituye `tests/inventory.json` ni los gates de CI.

## Base verificada

- Cada comando IPC tiene un dueño fijado por `app/src/lib/backend.test.ts:55-124`.
- El flujo único de SQL tiene riesgo P0 y gate de PR en `tests/inventory.json:2461-2491`.
- El guard tiene riesgo P0 y pruebas de unidad en `tests/inventory.json:3056-3075`.
- La terminal tiene pruebas de aislamiento entre ventanas, cierre y flujo de bytes en `tests/inventory.json:328-341`.
- `DataGrid` y los stores de consolas ya tienen pruebas registradas. Las pruebas nuevas deben declarar dueño, propiedad, riesgo y gate.

## Contrato

- Cada test nuevo se registra en `tests/inventory.json`.
- Cada comando IPC nuevo se registra en `app/src/lib/backend.test.ts` con un solo dueño.
- Los tests de seguridad prueban propiedades negativas, no solo el caso exitoso.
- CI usa un cliente MCP falso. Los logins reales se limitan a smoke tests manuales versionados.
- La clasificación SQL se prueba en MySQL, MariaDB y PostgreSQL cuando la propiedad depende del servidor.
- La interfaz se prueba por teclado y foco, además de clic.
- Las pruebas de recursos comparan con la app sin agente.
- Ninguna prueba registra capacidades, credenciales ni filas sensibles.
- Una fase no cierra con pruebas omitidas para su compuerta principal.

## Diseño de pruebas

### Contratos puros

- Esquemas MCP de entrada y salida.
- Validación de contexto y acciones.
- Clasificación de privacidad.
- Parámetros tipados y literales por motor.
- Esquema del renderer, límites y patches.
- Migraciones y formatos de artefactos.
- Serialización HTML y escapado.

### Backend Rust

- Sesión, capacidad, ventana y generación.
- Revocación, timeout y solicitudes pendientes.
- Ticket SQL exacto, uso único y expiración.
- Límites de filas y bytes antes de serializar.
- Consentimiento de sesión y por conexión.
- Escritura atómica, recuperación e índice.
- Cancelación real de consultas.

### Frontend Svelte y TypeScript

- Registro de acciones y dueño de cada caso de uso.
- Foco, teclado, cancelación y mensajes i18n.
- Contexto mínimo.
- Renderer por componente.
- Conflictos de revisión, deshacer y rehacer.
- Vista de impresión y estados de exportación.

### Integración con servidor real

- Lecturas sin confirmación.
- Escrituras, DDL y cambios de parámetros de la base con confirmación en todos los entornos.
- Timeout y cancelación bajo carga.
- Tipos de parámetros y valores nulos.
- Schema drift y metadatos de los tres motores.
- Resultados truncados y errores normalizados.

### E2E de aplicación real

- Dos ventanas, dos conexiones y dos sesiones de agente.
- Cierre del CLI, terminal, ventana y aplicación.
- Crear, modificar, guardar, reabrir y reejecutar un artefacto.
- Consentir filas por sesión y por conexión, luego revocar.
- Exportar HTML e imprimir en los tres WebViews.
- Operar los flujos manuales sin agente instalado.

### Recursos y rendimiento

- Línea base sin listener, proceso, timer ni store de IDW.
- Cientos de acciones de foco y pestaña sin listeners acumulados.
- Reportes ocultos sin consultas ni repintado continuo.
- Tabla grande virtualizada.
- Límite de nodos, puntos y texto aplicado antes del montaje.
- Cierre de sesiones sin procesos o canales vivos.

## Pruebas

La implementación debe cubrir todos los grupos anteriores con pruebas dirigidas. Las propiedades de autorización, privacidad, aislamiento y aprobación exacta son obligatorias en CI. Los smoke tests con un CLI real complementan, pero no sustituyen, al cliente MCP falso ni a las pruebas deterministas.

## Criterios de aceptación por capacidad

### Puente

- Abrir `public.cobros` crea o activa una sola pestaña en la ventana de origen.
- Otra ventana no cambia.
- Cerrar el CLI invalida la misma capacidad.
- Una reconexión invalida solicitudes de la generación anterior.

### Contexto y acciones

- El agente puede crear y enfocar una consola, escribir SQL y mostrar la terminal.
- El contexto no contiene credenciales, filas, historial ni SQL ajeno.
- Una referencia ambigua no ejecuta una acción.
- El foco queda en un lugar predecible y operable por teclado.

### SQL

- Una lectura se ejecuta sin confirmación.
- Toda modificación pide confirmación en local, desarrollo y producción.
- El diálogo muestra el SQL exacto y el contexto afectado.
- Cambiar un byte, límite, parámetro, ventana o generación invalida la aprobación.
- No existe llamada directa al conector para ejecutar SQL de usuario fuera del servicio único.

### Privacidad

- Sin consentimiento, la respuesta MCP contiene cero valores de filas.
- El resultado local puede seguir mostrándose.
- El consentimiento de sesión no sobrevive al cierre.
- El consentimiento persistente se limita a la conexión exacta y se puede revocar.
- No existe consentimiento global.

### Renderer

- Una definición válida monta componentes nativos de Rowly DB.
- Una definición inválida no cambia la superficie.
- Solo `drawing` monta marcado del modelo, aislado y sin ejecutar código.
- Cada pantalla coincide con la maqueta en oscuro, claro, 900 px, alemán y JetBrains Mono.
- Todos los controles funcionan por teclado y respetan los temas.

### Artefactos

- Guardar crea una versión inmutable.
- Reejecutar crea una ejecución nueva sin alterar la versión.
- Cerrar y reabrir recupera la definición, no una imagen.
- Una escritura interrumpida conserva la versión anterior.

### Exportación

- HTML abre sin red, no contiene JavaScript y corresponde a la ejecución elegida.
- Imprimir abre el diálogo del sistema en Linux, Windows y macOS.
- Cancelar no deja un archivo parcial ni un registro exitoso.

## Casos de error que deben probarse

- Capacidad incorrecta, revocada y reproducida.
- Respuesta duplicada o tardía.
- SQL alterado, ticket vencido y replay.
- Consentimiento ausente o para otra conexión.
- Datos canario y prompt injection en filas, comentarios y errores.
- Patch obsoleto, referencia rota y límite excedido.
- Disco lleno, corrupción, migración fallida y conflicto entre ventanas.
- XSS y contenido excesivo en HTML.
- Timeout y cancelación que no responde.

## Comprobaciones de repositorio

Al implementar una fase se ejecutan, como mínimo:

- Tests dirigidos que indique el playbook de cada cambio.
- `cd app && npm run check`.
- `cd app && npx vitest run src/lib/backend.test.ts`.
- Tests Rust de los servicios y crates afectados.
- `node tools/inventory/tests.mjs --check`.
- `node tools/orient/features.mjs --check`.
- `node tools/architecture/graph.mjs --check`.
- `node tools/inventory/dependencies.mjs` cuando cambien dependencias.

La matriz real de CI se define en `tools/ci/areas.json`. No se codifica una segunda copia en este spec.

## Ficheros del repositorio que toca

- Pruebas junto a cada módulo nuevo en Rust, TypeScript y Svelte.
- `crates/server-tests/` para propiedades dependientes del servidor.
- `app/tests/e2e/` para aplicación real, recursos e impresión.
- `tests/inventory.json`.
- `app/src/lib/backend.test.ts`.
- `tools/ci/areas.json` y workflows solo si el plan de áreas demuestra que falta un gate.

## Specs relacionados

- [Seguridad SQL](05-seguridad-sql.md).
- [Renderer declarativo](07-renderer-declarativo.md).
- [Fases](12-fases.md).
