# VotoChain CIP — Despliegue web (Docker Compose + Nginx)

Configuración de desarrollo/despliegue para **frontend Angular + API FastAPI + PostgreSQL**.
No se ejecutó ningún despliegue real en VPS ni testnet: requiere que el propietario confirme
dominio, accesos, certificados, red y financiamiento de gas. Tampoco se guardan secretos,
claves privadas ni certificados en el repositorio.

## Archivos

| Archivo | Uso |
|---|---|
| `docker-compose.yml` | `db` (PostgreSQL interno) · `migrate` · `api` · `frontend` (Nginx) · perfiles `seed` y `worker` |
| `frontend.Dockerfile` | Build multi-stage Angular (`frontend/`, Carril 1) → Nginx con `nginx/frontend.conf` |
| `nginx/frontend.conf` | Sirve la SPA, cabeceras de seguridad y proxy `/api/` → `api:8000` |
| `nginx/nginx.conf` | Referencia de gateway TLS para VPS (no usado por defecto) |
| `.env.example` | Variables de Compose; copiar a `.env` y completar secretos reales |

## Topología

```text
Internet / usuario
      │  HTTP :${HTTP_PORT} (o 443 con TLS en el proxy del host/VPS)
      ▼
┌─────────────────────┐        red interna Compose (backend)        ┌──────────────────────┐
│ frontend (Nginx)    │  /api/ ───────────────────────────────────▶ │ api (FastAPI :8000)  │
│ SPA Angular + proxy │                                            │ worker embebido      │
└─────────────────────┘                                            └──────────┬───────────┘
                                                                              │ asyncpg :5432
                                                                   ┌──────────▼───────────┐
                                                                   │ db (PostgreSQL 16)   │
                                                                   │ SIN puertos al host  │
                                                                   └──────────────────────┘
```

- `db` **no publica puertos** (`expose` interno únicamente). No agregar `ports: "5432:5432"`.
- `api` tampoco publica puertos al host: solo lo alcanza el contenedor `frontend` por la red
  interna. El tráfico externo entra por Nginx.
- `migrate` aplica `alembic upgrade head` antes de levantar `api`.
- `seed` es un perfil optativo (`--profile seed`) para cargar datos demo; no corre por defecto.
- `worker` es un perfil optativo (`--profile worker`) para separar la sincronización on-chain
  cuando `RUN_INLINE_WORKER=false`.
- Postgres usa volumen persistente `pgdata`.

## Puesta en marcha (desarrollo / demo local)

Requisitos: Docker con Compose v2, carpeta `frontend/` del Carril 1 con `npm run build`
(para el build del frontend), y opcionalmente red Hardhat/contrato del Carril 3.

```bash
# Desde la raíz del monorepo
cp deploy/.env.example deploy/.env
# Editar deploy/.env:
#   POSTGRES_PASSWORD, JWT_SECRET (>=32 caracteres aleatorios), CORS_ORIGINS
#   CHAIN_RPC_URL, CHAIN_ID, CONTRACT_ADDRESS, CHAIN_ADMIN_ROLE segun la red

# 1) Base de datos, migraciones, API y frontend + Nginx
docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build

# 2) Datos demo (idempotente; perfil "seed")
docker compose --env-file deploy/.env -f deploy/docker-compose.yml --profile seed run --rm seed

# 3) Verificación
curl http://localhost:${HTTP_PORT:-8080}/api/v1/health
docker compose --env-file deploy/.env -f deploy/docker-compose.yml ps
```

- Frontend: `http://localhost:${HTTP_PORT:-8080}`
- API a través de Nginx: `http://localhost:${HTTP_PORT:-8080}/api/v1/...`
- Swagger directo a la API (solo si `DOCS_ENABLED=true` y el puerto 8000 está expuesto o vía
  túnel interno): no se publica por defecto.
- Si aún no existe `frontend/` (Carril 1), se puede levantar solo el backend:
  ```bash
  docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build db migrate api
  docker compose --env-file deploy/.env -f deploy/docker-compose.yml --profile seed run --rm seed
  ```

Para detener: `docker compose --env-file deploy/.env -f deploy/docker-compose.yml down`
(agregar `-v` solo si se quiere borrar el volumen de PostgreSQL).

## Variables de entorno de Compose (`deploy/.env`)

Todas están documentadas en `.env.example`. Claves relevantes:

| Variable | Uso |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Credenciales internas de PostgreSQL (obligatorias; sin default de contraseña) |
| `JWT_SECRET` | Secreto HMAC del JWT (obligatorio; en `ENVIRONMENT=production` ≥ 32 caracteres y distinto del default local) |
| `ENVIRONMENT`, `DOCS_ENABLED` | `production` y `false` por defecto en Compose |
| `HTTP_PORT` | Puerto público de Nginx (default `8080`) |
| `CORS_ORIGINS` | Lista JSON de orígenes del frontend |
| `CHAIN_RPC_URL`, `CHAIN_ID`, `CONTRACT_ADDRESS`, `CHAIN_ADMIN_ROLE`, `CHAIN_CREDENTIAL_ISSUER_ROLE` | Configuración externa de red/contrato y roles `ADMIN_ELECTORAL_ROLE` / `CREDENTIAL_ISSUER_ROLE` (sin claves privadas). `.env.example` apunta al despliegue local `VotoChainElection=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`; el ABI final v1.0.0 está en `backend/abi/VotoChainElection.json` |
| `CHAIN_REQUIRED_CONFIRMATIONS`, `CHAIN_MAX_ATTEMPTS`, `CHAIN_RETRY_*`, `CHAIN_SYNC_*` | Política de verificación/reintentos/sincronización |
| `RUN_INLINE_WORKER` | `true` (worker en API) o `false` (usar perfil `worker`) |
| `SEED_ADMIN_PASSWORD`, `SEED_PERSONERO_PASSWORD`, `SEED_VOTANTE_PASSWORD` | Solo perfil `seed`; obligatorias si `ENVIRONMENT=production` |
| `FRONTEND_DIR` | Directorio del frontend en el monorepo (default `frontend`) |

> En local con red Hardhat en el host, `host.docker.internal` funciona en Docker Desktop
> (Windows/macOS). En Linux, usar `--add-host=host.docker.internal:host-gateway` o la IP del
> host / URL RPC de testnet. En testnet/VPS se configura únicamente por entorno.

## Sincronización separada (opcional)

Por defecto la API ejecuta el worker embebido (`RUN_INLINE_WORKER=true`). Para separarlo:

```env
RUN_INLINE_WORKER=false
```

```bash
docker compose --env-file deploy/.env -f deploy/docker-compose.yml --profile worker up -d worker
```

El worker verifica operaciones pendientes, refresca el estado on-chain de elecciones y escanea
logs hacia la proyección local de auditoría (`chain_events`). Ver
`../docs/INTEGRACION_BACKEND.md`.

## VPS / producción (procedimiento sugerido, NO ejecutado)

Solo tras confirmación del propietario (dominio, DNS, acceso SSH, certificados, red/testnet):

1. **Preparar entorno**: Docker Engine + Compose v2 en el VPS; usuario no root para desplegar;
   firewall (ufw/nftables) permitiendo solo 22/80/443 (o el puerto elegido). **No abrir 5432 ni
   8000**.
2. **Clonar el repo** en el VPS y crear `deploy/.env` con secretos propios:
   - `POSTGRES_PASSWORD` y `JWT_SECRET` aleatorios (`openssl rand -hex 32`).
   - `ENVIRONMENT=production`, `DOCS_ENABLED=false`.
   - `CORS_ORIGINS` con el dominio real.
   - `CHAIN_RPC_URL`/`CHAIN_ID`/`CONTRACT_ADDRESS` del despliegue acordado con el Carril 3.
3. **TLS**: opción recomendada, proxy reverso del host (Caddy/nginx + Let's Encrypt) o
   `nginx/nginx.conf` como gateway TLS montando certificados reales fuera del repo; redirigir
   80 → 443 y proxy 443 → `127.0.0.1:${HTTP_PORT}` (o al servicio `frontend`). Añadir HSTS.
   Alternativa: publicar `frontend` solo en `127.0.0.1:${HTTP_PORT}` si el TLS termina en el host.
4. **Levantar** con `docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build`
   y, si corresponde a la demo académica, cargar el seed con claves explícitas:
   `--profile seed run --rm seed`.
5. **Operación**: `pg_dump` programado del volumen `pgdata`, logs de Docker, monitoreo del
   healthcheck `/api/v1/health`, rotación de secretos, backups cifrados fuera del VPS. No
   versionar `deploy/.env`, certificados ni volcados.
6. **Rollback**: fijar imágenes/commit, `alembic downgrade` solo si se probó la migración
   inversa, restaurar dump si fuera necesario.

Checklist mínimo antes de exponer:

- [ ] `POSTGRES_PASSWORD` y `JWT_SECRET` propios, no los placeholders de `.env.example`.
- [ ] PostgreSQL sin `ports:` públicos (verificar `docker compose ps` / `ss -lntp`).
- [ ] API no publicada directamente; solo Nginx.
- [ ] HTTPS activo con certificado válido y redirección 80→443.
- [ ] `DOCS_ENABLED=false` en producción.
- [ ] `CONTRACT_ADDRESS`/`CHAIN_ID`/ABI reales del Carril 3 verificados (si no, la API queda en
      503 para operaciones/resultados pero sigue sirviendo auth y metadata).
- [ ] Copias de seguridad de PostgreSQL y prueba de restauración.
- [ ] Sin claves privadas, mnemónicos, `.env` ni certificados en Git.

## Notas de seguridad y alcance

- No se afirma anonimato electoral: en EVM convencional votante y selección pueden
  correlacionarse en cadena.
- El backend no almacena votos ni conteos; PostgreSQL es metadata/identidad/proyección.
- La cuenta `ADMIN_ELECTORAL` firma las transacciones administrativas con **MetaMask**
  (EIP-1193, `window.ethereum`), única billetera/firmante del MVP; sus claves nunca pasan por
  el backend ni por el repositorio. Tampoco se usan billeteras simuladas. Para la demo local,
  las cuentas de prueba se importan en MetaMask desde las claves de prueba que imprime
  `npx hardhat node` (solo red local 31337; nunca en producción ni versionadas). Flujo y
  errores EIP-1193 en `../docs/INTEGRACION_BACKEND.md`.
- El contrato (ABI final v1.0.0), su dirección y `chainId` están tomados de
  `contracts/exports/` (Carril 3). Si se despliega en otra red/contrato, actualizar las
  variables de entorno; para testnet el ABI no cambia salvo nueva versión publicada (ver
  `../docs/INTEGRACION.md`).
