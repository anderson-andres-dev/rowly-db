# Relevo: evaluación previa al lanzamiento

Escrito el 2026-12-28 para continuar desde otra PC.

**Al agente que retoma:** lee este archivo, verifica lo que dice contra GitHub y el código, y cuenta al usuario qué coincide y qué no. No implementes nada sin su aprobación.

## Estado

| Qué | Dónde | Estado al escribir |
|---|---|---|
| Tres fallos bloqueantes corregidos | PR #170, rama `fix/bloqueantes-evaluacion` | Abierto, sin fusionar. CI con fallos de infraestructura, relanzado (ver abajo) |
| Base de desarrollo | PR #171, rama `chore/dev-db` | Abierto. CI falló por descargas (ver abajo) |
| Panel del agente | Issue #172, rama `docs/mockup-panel-agente` | Maqueta propuesta, sin aprobar ni implementar |
| Informe y arnés | esta carpeta, rama `docs/relevo-evaluacion` | PR de documentos hacia `develop` |

Los fallos de CI vistos en #170 y #171 eran ajenos al código: `error from registry: Data limit exceeded` (public.ecr.aws), un `503` al descargar Sakila/Pagila y GitHub sin asignar máquina macOS. Si siguen en rojo, lee el registro para confirmar la causa y relanza solo los fallidos: `gh run rerun <id> --failed`.

## Qué verificar

1. `gh pr checks 170` y `gh pr checks 171`: todo en verde antes de fusionar. La fusión la decide el usuario.
2. #170: lee el diff. Con `tools/test-dbs/up.sh`, corre `cargo test -p rowly-server-tests --test contract -- --ignored --test-threads=1` (18 pruebas).
3. #170: `cd app && npx vitest run src/lib/stores/resultEdits.test.ts`.
4. En la app: editar una celda sin aplicar y cerrar la ventana (debe preguntar); `BEGIN`, `SELECT pg_sleep(20)`, Escape, `ROLLBACK` (debe funcionar); `ALTER TABLE` y repetir la consulta.

## Qué falta

- **Sin cubrir por #170:** el diálogo al reiniciar tras actualizar y el cierre con Alt+F4 no se probaron en la app; reiniciar no revisa otras ventanas; exportar todavía descarta la sesión si el servidor da error (ya anotado en `SQL_ENGINE.md`).
- **Del informe:** todo lo que no es B1, B2 o B3 sigue pendiente. Ver [INFORME.md](INFORME.md), secciones 4 y 6.
- **#172:** esperar la aprobación de la maqueta. Antes, comprobar qué del pie de Codex y Claude se puede desactivar.
- **Sin probar en la evaluación:** Windows, macOS, TLS real, actualización, lector de pantalla, terminal conectada, el agente con Claude.

## Valoración de Claude

Con el agente incluido, 7 de 10 (diseño 7,5, UI 7,5, UX 6,5). Solo como cliente SQL, 6,5: unos 7,5 para desarrollo diario y 5 para administrar bases. Lo primero para subirla sería el túnel SSH (#131). Es un juicio, no una medición ni una comparación lado a lado.

## Preparar la otra PC

```bash
git fetch && git switch docs/relevo-evaluacion   # o develop, si ya se fusionó
docker compose -f tools/dev-db/docker-compose.yml up -d   # requiere la rama chore/dev-db o #171 fusionado
cd app && npm ci && npx tauri build --debug --no-bundle
```

Conexiones: PostgreSQL `127.0.0.1:55440`, MariaDB `127.0.0.1:33310`, base `tienda`, usuario y clave `rowly`.

Antes de #171 fusionado, trae solo la carpeta: `git checkout origin/chore/dev-db -- tools/dev-db`.

## Repetir la evaluación por interfaz

Linux con `Xvfb`, `xdotool`, ImageMagick, `gnome-keyring`, node y `codex` con sesión iniciada. No requiere privilegios si ya están instalados.

```bash
cd docs/evaluacion/arnes
./app.sh start 1 clean && ./eval.sh 1 01-conexiones s01.md   # crea las conexiones
./app.sh stop 1 && cp -a ~/rowly-eval/lanes/1 ~/rowly-eval/template
./batch.sh 1:03-explorador:s03.md 2:04-editor:s04.md          # secciones desde la plantilla
./mcp.sh 3 08a-mcp-informes s08a.md                           # fase del agente
```

Las salidas van a `~/rowly-eval` (variable `ROWLY_EVAL`). Codex corre sin shell y solo ve la pantalla. `mcp.sh` enlaza `~/.codex/auth.json` dentro de esa carpeta: bórrala al terminar.

## Lo que no viajó

Las capturas originales (unas 100 MB) y los registros siguen en la PC donde se evaluó. Aquí están las seleccionadas, con las rutas personales tapadas. Los números de captura de `secciones/` se refieren a las originales.

## Cómo trabajar con el usuario

Español con «tú», respuestas cortas, commits sin línea de coautoría. Ramas desde `develop` y PR hacia `develop`.
