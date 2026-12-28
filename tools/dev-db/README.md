# Development database

A fictional shop to try the app by hand. Separate from `tools/test-dbs`, which belongs to the automated tests.

```bash
docker compose -f tools/dev-db/docker-compose.yml up -d      # load on first start
docker compose -f tools/dev-db/docker-compose.yml down -v    # erase, to load again
```

| Engine | Host | Port | Database | User / password |
|---|---|---|---|---|
| PostgreSQL 18.6 | 127.0.0.1 | 55440 | `tienda` | `rowly` / `rowly` |
| MariaDB 11.8 | 127.0.0.1 | 33310 | `tienda` | `rowly` / `rowly` |

Dates are relative to the day of the first start. The containers restart with Docker.
