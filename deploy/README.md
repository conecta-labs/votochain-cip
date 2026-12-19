# VotoChain CIP — Despliegue web (Docker Compose + Nginx + Dokploy)

Configuración de desarrollo/despliegue para **frontend Angular + API FastAPI + PostgreSQL**.
No se guardan secretos, claves privadas, tokens ni certificados en el repositorio. El
despliegue real en VPS/testnet requiere autorización y accesos del propietario.

## Archivos

| Archivo | Uso |
|---|---|
| `docker-compose.yml` | `db` (PostgreSQL interno, sin puertos públicos) · `migrate` · `api` · `frontend` (Nginx) · perfiles `seed` y `worker` |
| `frontend.Dockerfile` | Build multi-stage Angular (`frontend/`) → Nginx; recibe `NPM_TOKEN` como build arg |
| `docker-entrypoint.d/30-votochain-nginx.sh` | Renderiza la plantilla Nginx con `API_UPSTREAM` y ejecuta `nginx -t` |
| `docker-entrypoint.d/40-votochain-config.sh` | Genera `/usr/share/nginx/html/config.json` en runtime desde variables `APP_*` |
| `nginx/frontend.conf` | Plantilla Nginx: SPA, cabeceras de seguridad, proxy dinámico `/api/` → `${API_UPSTREAM}` |
| `nginx/nginx.conf` | Referencia de gateway TLS para VPS (no usado por defecto) |
| `.env.example` | Variables de Compose; copiar a `.env` y completar secretos reales |

## Topología Compose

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

- `db` **no publica puertos** (`expose` interno únicamente).
- `api` tampoco publica puertos: solo lo alcanza `frontend` por la red interna.
- `migrate` aplica `alembic upgrade head` antes de `api` (migración validada sobre PostgreSQL 16).
- `seed` es un perfil optativo (`--profile seed`) para datos demo; no corre por defecto.
- `worker` es un perfil optativo (`--profile worker`) con `RUN_INLINE_WORKER=false`.
- `frontend` publica `${HTTP_PORT:-8080}:80` solo para desarrollo; en producción va detrás de TLS.

## Puesta en marcha local (Docker Compose)

Requisitos: Docker con Compose v2 y un **PAT clásico de GitHub con scope `read:packages`**
(para descargar `@conecta-labs/ui` de GitHub Packages durante el build del frontend).

```bash
# Desde la raíz del monorepo
cp deploy/.env.example deploy/.env
# Editar deploy/.env:
#   NPM_TOKEN=<PAT read:packages>          (solo build; no versionar)
#   POSTGRES_PASSWORD, JWT_SECRET, CORS_ORIGINS
#   CHAIN_RPC_URL, CHAIN_ID, CONTRACT_ADDRESS, CREDENTIAL_CONTRACT_ADDRESS, APP_CHAIN_RPC_URL
#   SEED_*_PASSWORD si vas a ejecutar el seed demo

docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build
docker compose --env-file deploy/.env -f deploy/docker-compose.yml --profile seed run --rm seed
curl http://localhost:${HTTP_PORT:-8080}/api/v1/health
```

- Frontend: `http://localhost:${HTTP_PORT:-8080}`; `GET /config.json` se genera en runtime.
- API vía Nginx: `http://localhost:${HTTP_PORT:-8080}/api/v1/...` (el proxy usa `API_UPSTREAM=http://api:8000`).
- Swagger directo a la API solo si `DOCS_ENABLED=true` y accedes al puerto 8000 por túnel interno.
- Si aún no hay `frontend/` o no quieres construirlo: `docker compose ... up -d --build db migrate api`.

> Validado localmente en este entorno: build de la imagen frontend con `NPM_TOKEN`, arranque
> completo de Compose, migración y seed sobre PostgreSQL 16 limpio, healthcheck, `config.json`
> runtime, login admin y listado de elecciones a través del proxy Nginx.

## Variables de entorno de Compose (`deploy/.env`)

| Variable | Uso |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Credenciales internas de PostgreSQL (obligatorias) |
| `JWT_SECRET` | Secreto HMAC del JWT (obligatorio; ≥32 caracteres aleatorios en producción) |
| `ENVIRONMENT`, `DOCS_ENABLED` | `production` y `false` por defecto en Compose |
| `HTTP_PORT` | Puerto público de Nginx (default `8080`) |
| `CORS_ORIGINS` | Lista JSON de orígenes del frontend |
| `NPM_TOKEN` | PAT de GitHub `read:packages`; **solo build arg** del frontend (no se hornea en la imagen final) |
| `CHAIN_RPC_URL`, `CHAIN_ID`, `CONTRACT_ADDRESS` | Red/contrato que usa el **backend** (servidor) |
| `CHAIN_ADMIN_ROLE`, `CHAIN_CREDENTIAL_ISSUER_ROLE` | Roles on-chain; vacío = `keccak256("ADMIN_ELECTORAL")` / `keccak256("CREDENTIAL_ISSUER")` |
| `CHAIN_REQUIRED_CONFIRMATIONS`, `CHAIN_MAX_ATTEMPTS`, `CHAIN_RETRY_*`, `CHAIN_SYNC_*` | Verificación/reintentos/sincronización |
| `RUN_INLINE_WORKER` | `true` (worker en API) o `false` (perfil `worker`) |
| `SEED_ADMIN_PASSWORD`, `SEED_PERSONERO_PASSWORD`, `SEED_VOTANTE_PASSWORD` | Solo perfil `seed` (obligatorias con `ENVIRONMENT=production`; ≥8 caracteres) |
| `APP_DATA_SOURCE`, `APP_ALLOW_TEMPORARY_DEMO`, `APP_API_URL` | Config runtime del frontend (`config.json`) |
| `APP_CHAIN_RPC_URL` | RPC que usará **MetaMask en el navegador** (no `host.docker.internal`) |
| `CREDENTIAL_CONTRACT_ADDRESS` | `VotoChainCredential` (SBT) para `config.json` |
| `CHAIN_NAME`, `CHAIN_EXPLORER_BASE_URL` | Metadatos de red para `config.json` |
| `FRONTEND_DIR` | Directorio del frontend en el monorepo (default `frontend`) |

## Configuración runtime del frontend (`config.json`)

`deploy/frontend.Dockerfile` no depende de `frontend/public/config.json` para producción: al
arrancar, `40-votochain-config.sh` escribe `/usr/share/nginx/html/config.json` con:

```json
{
  "dataSource": "api",
  "allowTemporaryDemo": false,
  "apiUrl": "/api/v1",
  "chain": {
    "chainId": 31337,
    "chainName": "VotoChain Local (Hardhat)",
    "rpcUrl": "http://127.0.0.1:8545",
    "contractAddress": "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
    "credentialContractAddress": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    "explorerBaseUrl": "",
    "nativeCurrency": { "name": "Ether", "symbol": "ETH", "decimals": 18 }
  }
}
```

Valores configurables con `APP_DATA_SOURCE`, `APP_ALLOW_TEMPORARY_DEMO`, `APP_API_URL`,
`APP_CHAIN_ID`, `APP_CHAIN_NAME`, `APP_CHAIN_RPC_URL`, `APP_CHAIN_CONTRACT_ADDRESS`,
`APP_CHAIN_CREDENTIAL_CONTRACT_ADDRESS`, `APP_CHAIN_EXPLORER_BASE_URL`. Si no se define nada,
el contenedor arranca en modo `api` (no `temporary-demo`) con valores locales de Hardhat.

El proxy `/api/` usa `API_UPSTREAM` (default `http://api:8000`). Nginx usa `proxy_pass` con
variable + `resolver 127.0.0.11`, así que no falla al arrancar si el host aún no resuelve y
funciona tanto con `api` (Compose) como con `block-api`/nombre de contenedor (Dokploy).

## Dokploy — despliegue con dos servicios (`block-api` + `block-web`)

Proyecto `Lab` → environment `production`. Crear además un **PostgreSQL** en Dokploy (o una
base `votochain` con usuario propio en un PostgreSQL existente) sin dominio ni puerto público.

### `block-api` (FastAPI)

| Campo Dokploy | Valor |
|---|---|
| Build Type | `Dockerfile` |
| Docker File | `backend/Dockerfile` |
| Docker Context Path | `backend` |
| Docker Build Stage | vacío (o `runtime`) |
| Puerto contenedor | `8000` |
| Dominio (opcional) | `api-votochain.<dominio>` → puerto `8000` (necesario si el frontend usará URL absoluta de API) |
| Pre-deploy / comando | `alembic upgrade head` |
| Healthcheck | `GET /api/v1/health` (puerto 8000) |

Variables de entorno mínimas:

```env
ENVIRONMENT=production
DOCS_ENABLED=false
DATABASE_URL=postgresql+asyncpg://votochain:<PASSWORD>@<HOST_INTERNO>:5432/votochain
JWT_SECRET=<openssl rand -hex 32>
CORS_ORIGINS=["https://<dominio-frontend>"]
CHAIN_RPC_URL=<RPC servidor>
CHAIN_ID=<chainId>
CONTRACT_ADDRESS=<VotoChainElection>
CHAIN_ADMIN_ROLE=
CHAIN_CREDENTIAL_ISSUER_ROLE=
CHAIN_REQUIRED_CONFIRMATIONS=1
RUN_INLINE_WORKER=true
SEED_ADMIN_PASSWORD=<clave demo >=8>
SEED_PERSONERO_PASSWORD=<clave demo >=8>
SEED_VOTANTE_PASSWORD=<clave demo >=8>
```

Tras el primer deploy, ejecutar una vez `python -m app.scripts.seed_demo` en la terminal del
contenedor. Sin `SEED_*` válidos el seed en producción falla a propósito.

### `block-web` (Angular + Nginx)

| Campo Dokploy | Valor |
|---|---|
| Build Type | `Dockerfile` |
| Docker File | `deploy/frontend.Dockerfile` |
| Docker Context Path | `.` (raíz del repo) |
| Docker Build Stage | vacío (o `runtime`) |
| Puerto contenedor | `80` |
| Dominio | `conectt.me` o `votochain.conectt.me` → puerto `80`, HTTPS Let's Encrypt |
| Build-time Arguments | `NPM_TOKEN=<PAT real read:packages>` (obligatorio) y `FRONTEND_DIR=frontend` (opcional) |

Variables de entorno de runtime (pestaña Environment):

```env
API_UPSTREAM=http://block-api:8000
APP_DATA_SOURCE=api
APP_ALLOW_TEMPORARY_DEMO=false
APP_API_URL=/api/v1
APP_CHAIN_ID=<chainId>
APP_CHAIN_NAME=<nombre de red>
APP_CHAIN_RPC_URL=<RPC público accesible desde el navegador>
APP_CHAIN_CONTRACT_ADDRESS=<VotoChainElection>
APP_CHAIN_CREDENTIAL_CONTRACT_ADDRESS=<VotoChainCredential>
APP_CHAIN_EXPLORER_BASE_URL=
```

- **`API_UPSTREAM`**: si `block-web` y `block-api` comparten red en Dokploy, usar
  `http://block-api:8000` (o el nombre real del contenedor de `block-api`). Si no resuelve,
  exponer `block-api` en un subdominio y usar `APP_API_URL=https://api-.../api/v1` con
  `CORS_ORIGINS` en `block-api` (el frontend llamará directo a la API; el proxy `/api/` queda
  sin uso). No poner barra final en `API_UPSTREAM`.
- **`NPM_TOKEN`**: crear un PAT clásico en GitHub → Developer settings → Tokens (classic) con
  scope `read:packages` (y SSO de la organización si aplica). Va **solo** en Build-time
  Arguments, nunca en el repo ni en Environment Settings.
- **`APP_CHAIN_RPC_URL`**: debe ser accesible desde el navegador del usuario (testnet pública o
  RPC público), no `127.0.0.1` salvo que la demo sea en la misma máquina.
- El frontend no necesita `JWT_SECRET`, `DATABASE_URL` ni variables del backend.

### Orden de despliegue recomendado en Dokploy

1. Crear PostgreSQL (o base `votochain`) y anotar host/puerto/credenciales internas.
2. Configurar `block-api` (env + pre-deploy `alembic upgrade head`) y desplegar; verificar
   `/api/v1/health`.
3. Ejecutar seed una vez si corresponde.
4. Configurar `block-web` (build args + env runtime + dominio puerto 80) y desplegar.
5. Verificar `https://<dominio>/config.json`, `https://<dominio>/` y
   `https://<dominio>/api/v1/health`.

## VPS / producción (procedimiento sugerido)

Solo tras confirmación del propietario (dominio, DNS, acceso SSH, certificados, red/testnet):

1. Docker Engine + Compose v2; firewall permitiendo solo 22/80/443 (NUNCA abrir 5432 ni 8000).
2. Crear `deploy/.env` con secretos propios (`openssl rand -hex 32` para `JWT_SECRET`,
   contraseña fuerte de Postgres y `NPM_TOKEN` solo durante el build).
3. TLS: proxy reverso del host (Caddy/Nginx + Let's Encrypt) o `nginx/nginx.conf` montando
   certificados reales fuera del repo; 80 → 443 y proxy al `frontend`.
4. `docker compose ... up -d --build db migrate api frontend`; seed solo para la demo.
5. Operación: `pg_dump` programado, backups cifrados fuera del VPS, monitoreo de
   `/api/v1/health`, rotación de secretos. No versionar `deploy/.env`, certificados ni volcados.
6. Rollback: fijar commit/imágenes, restaurar dump si fuese necesario.

Checklist mínimo antes de exponer:

- [ ] `JWT_SECRET` y `POSTGRES_PASSWORD` propios; `NPM_TOKEN` solo como build arg.
- [ ] PostgreSQL sin `ports:` públicos (verificar `docker compose ps` / `ss -lntp`).
- [ ] API no publicada directamente; solo Nginx/Traefik.
- [ ] HTTPS activo con certificado válido y redirección 80→443.
- [ ] `DOCS_ENABLED=false` en producción.
- [ ] `CONTRACT_ADDRESS`/`CREDENTIAL_CONTRACT_ADDRESS`/`CHAIN_ID`/`APP_CHAIN_RPC_URL` reales
      de la red acordada con el Carril 3 (si no, operaciones/resultados responden 503).
- [ ] `APP_DATA_SOURCE=api` y `APP_ALLOW_TEMPORARY_DEMO=false` en producción.
- [ ] Backups de PostgreSQL probados; sin claves privadas, tokens ni `.env` en Git.

## Notas de seguridad y alcance

- No se afirma anonimato electoral: en EVM convencional votante y selección pueden
  correlacionarse en cadena.
- El backend no almacena votos ni conteos; PostgreSQL es metadata/identidad/proyección.
- La cuenta `ADMIN_ELECTORAL_ROLE` y `CREDENTIAL_ISSUER_ROLE` firman con **MetaMask**
  (EIP-1193, `window.ethereum`), única billetera/firmante del MVP; sus claves nunca pasan por
  el backend ni por el repositorio. Tampoco se usan billeteras simuladas.
- El contrato (ABI final v1.0.0), su dirección y `chainId` están tomados de
  `contracts/exports/` (Carril 3). Si se despliega en otra red/contrato, actualizar las
  variables de entorno (ver `../docs/INTEGRACION.md`).
