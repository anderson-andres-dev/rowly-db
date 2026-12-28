# Base de desarrollo

Una tienda ficticia para probar la app a mano. Aparte de `tools/test-dbs`, que es de las pruebas automáticas.

```bash
docker compose -f tools/dev-db/docker-compose.yml up -d      # carga en el primer arranque
docker compose -f tools/dev-db/docker-compose.yml down -v    # borra, para volver a cargar
```

| Motor | Host | Puerto | Base | Usuario / clave |
|---|---|---|---|---|
| PostgreSQL 18.6 | 127.0.0.1 | 55440 | `tienda` | `rowly` / `rowly` |
| MariaDB 11.8 | 127.0.0.1 | 33310 | `tienda` | `rowly` / `rowly` |

Las fechas son relativas al día del primer arranque. Los contenedores vuelven a arrancar con Docker.
