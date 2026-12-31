# Intent-Driven Workspace

**Estado:** MVP implementado (F0 a F4), pendiente de que se acepte. Lo vigente ya está en su documento dueño: [ARCHITECTURE](../../ARCHITECTURE.md#the-ai-agent) y [SQL_ENGINE](../../../SQL_ENGINE.md) (regla S8).

**Fecha de referencia:** 2026-12-22.

Esta carpeta especifica Intent-Driven Workspace (IDW) para Rowly DB. IDW permite que el CLI oficial de Claude o Codex opere capacidades acotadas de la aplicación mediante un servidor MCP local. Rowly DB conserva la autoridad sobre el estado, la seguridad SQL, la salida de datos y la representación visual.

La documentación es una nota temporal de diseño en español, según [CONTRIBUTING](../../../CONTRIBUTING.md#style). No define todavía una API pública estable.

## Alcance del MVP

El MVP comprende las fases F0 a F4:

- Un puente local entre el CLI oficial y la ventana que inició la sesión.
- Contexto mínimo y acciones tipadas sobre el workspace existente.
- Ejecución de lecturas sin confirmación y confirmación obligatoria para cualquier modificación.
- Consentimiento separado para enviar filas al proveedor de IA.
- Reportes dinámicos y explicaciones dinámicas mediante componentes declarativos de Rowly DB, con gráficos y un bloque de dibujo aislado.
- La interfaz de la [maqueta](mockups/index.html), en cinco idiomas.
- Artefactos versionados, reejecución con parámetros, HTML autocontenido e impresión mediante el sistema.

El MVP no incluye chat propio, voz, automatización programada, JavaScript generado por el modelo, PDF automático, control general del sistema operativo ni acceso directo del agente a credenciales o conectores.

## Orden de lectura

Para implementar: [IMPLEMENTAR.md](IMPLEMENTAR.md).

1. [Visión y alcance](01-vision-y-alcance.md).
2. [Arquitectura](02-arquitectura.md).
3. [Puente entre agente y aplicación](03-puente-agente-aplicacion.md).
4. [Acciones y contexto](04-acciones-y-contexto.md).
5. [Seguridad SQL](05-seguridad-sql.md).
6. [Privacidad y salida de datos](06-privacidad-y-salida-de-datos.md).
7. [Renderer declarativo](07-renderer-declarativo.md).
8. [Reportes y explicaciones dinámicas](08-reportes-y-explicaciones.md).
9. [Persistencia y artefactos](09-persistencia-y-artefactos.md).
10. [Exportación](10-exportacion.md).
11. [Pruebas y criterios de aceptación](11-pruebas-y-aceptacion.md).
12. [Fases](12-fases.md).
13. [Riesgos y preguntas abiertas](13-riesgos-y-preguntas-abiertas.md).
14. [Interfaz y flujo](14-interfaz-y-flujo.md), con [maqueta navegable](mockups/index.html).
15. [Área de trabajo y panel del agente](15-area-de-trabajo-y-agente.md), implementado y pendiente de aceptación, con [maqueta interactiva](mockups/agente-panel/index.html).
16. [Espacios de trabajo](17-espacios-de-trabajo.md), aprobado, con el menú y la fase 1 implementados, [relevo](18-relevo-espacios.md) y [maqueta interactiva](mockups/espacio-de-trabajo/index.html).

Cada spec temático contiene propósito, alcance, contrato, diseño, casos de error, pruebas, impacto previsto en el repositorio y enlaces a los temas vecinos.

## Decisiones tomadas

- El agente ejecuta sin preguntar solo el SQL que el backend clasifica como lectura. Toda escritura, DDL o cambio de parámetros de la base requiere confirmación en cualquier entorno.
- La política SQL se aplica en el backend. El modelo no clasifica su propio riesgo ni puede declarar una operación como confirmada.
- Sin consentimiento para compartir filas, MCP devuelve solo metadatos permitidos, columnas y conteos.
- El consentimiento para filas dura una sesión por defecto. Puede recordarse solo para una conexión concreta. No existe consentimiento global.
- El MVP ofrece reportes y explicaciones dinámicas mediante componentes declarativos de Rowly DB sobre sus tokens de diseño.
- El modelo no entrega JavaScript. Las piezas del reporte son declarativas. HTML, CSS y SVG solo se aceptan en el bloque de dibujo aislado de [07](07-renderer-declarativo.md).
- Los gráficos usan Apache ECharts detrás de un contrato propio de Rowly DB.
- La maqueta es el producto visual final del MVP.
- HTML se exporta como documento autocontenido. PDF se obtiene con el diálogo de impresión del sistema.
- Rowly DB inicia el CLI oficial instalado por el usuario. No lee ni copia tokens del proveedor.
- Rowly DB debe conservar todas sus funciones cuando no hay agente, CLI o red disponible.
- Se acepta elevar el MSRV del workspace. `Cargo.toml:16` declara Rust 1.85 y la publicación consultada de [`rmcp`](https://crates.io/crates/rmcp) declara Rust 1.88.

## Lo que sigue abierto

- **Sin verificar en Windows y macOS:** arranque de los CLI, aislamiento del bloque de dibujo en WebView2 y WKWebView, e impresión.
- **Estabilidad de los CLI.** Comprobado en Linux con Claude Code 2.1.357 y Codex 0.180.0. Codex solo arranca si se puede limitar a las herramientas de Rowly.
- **Instantáneas de filas.** Si algún día se guardan resultados, hacen falta retención, cifrado y consentimiento propios.

Lo demás se decidió al implementar: [decisiones de cada fase](13-riesgos-y-preguntas-abiertas.md).

## Glosario

- **Agente:** el CLI oficial de Claude o Codex que el usuario ejecuta dentro de la terminal integrada.
- **Artefacto:** definición guardable de un reporte o explicación. No es una exportación ni una ejecución.
- **Broker:** servicio Rust que posee sesiones MCP, capacidades efímeras y solicitudes pendientes.
- **Capacidad efímera:** secreto aleatorio y revocable que autoriza una sola sesión local. No es un token del proveedor.
- **Ejecución:** resultado de aplicar una versión de artefacto a parámetros y a una conexión concreta.
- **Explicación dinámica:** vista declarativa temporal o guardable que explica SQL, datos, relaciones o flujos.
- **Generación de conexión:** identificador monotónico que cambia al reconectar o al cambiar el contexto de sesión.
- **Renderer:** código Svelte que valida una definición y la representa con componentes de Rowly DB.
- **Ticket de aprobación:** autorización de un solo uso ligada al SQL exacto y al contexto que el usuario revisó.

## Reglas transversales

- Un solo dueño por comando IPC y por pieza de estado.
- Un solo camino para clasificar, confirmar y ejecutar SQL.
- El código común no compara nombres de motores.
- El trabajo y los recursos son proporcionales a lo visible.
- Los controles se reutilizan. No se crea una segunda implementación visual del mismo control.
- La interfaz es operable por teclado y conserva el foco tras cada acción.
- La shell de IDW no agrega líneas decorativas ni títulos de sección. Los títulos que pertenezcan al contenido de un reporte se tratan como contenido.
- Todo texto visible pasa por i18n en español, inglés, portugués de Brasil, francés y alemán.
- El nombre visible es Rowly DB. Khipu se limita a crates, identificadores y claves internas existentes.

## Vida de estos documentos

Estos specs son un plan temporal. Antes de cerrar cada fase, las APIs, garantías y límites implementados deben pasar a su fuente permanente:

- La arquitectura y los dueños pasan a `docs/ARCHITECTURE.md` y su par en español.
- Las reglas de análisis y ejecución SQL pasan a `SQL_ENGINE.md` y su par en español.
- El flujo de contribución pasa a `CONTRIBUTING.md` y su par en español cuando corresponda.
- La feature, las áreas de CI y cada prueba pasan a `tools/architecture/model.json`, `tools/ci/areas.json` y `tests/inventory.json` mediante sus generadores.

Al aceptar F4, esta carpeta se elimina cuando todos los contratos vigentes estén en sus documentos dueños y las decisiones pendientes tengan issue o spec propio. F5 no prolonga por sí sola la vida de esta carpeta. Si se prioriza, debe tener una especificación de seguridad separada.
