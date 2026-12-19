# VotoChain CIP — Backend (FastAPI + PostgreSQL)

Carril 2 del proyecto académico **VotoChain CIP**. Implementa autenticación real, identidad
de colegiados ficticios, metadata electoral, padrón (intención + proyección verificada),
vinculación segura de billetera y verificación de operaciones on-chain contra el contrato
**ABI v1.0.0** del Carril 3 (`contracts/exports/abi/VotoChainElection.json`).

> **El backend NO es un sistema de votación.** No existe ningún endpoint para emitir votos,
> no se recibe ni almacena la selección del votante y PostgreSQL no guarda votos ni conteos.
> El voto sale de la billetera del votante (MetaMask) directamente al Smart Contract y los
> resultados oficiales se leen en vivo del contrato. En un MVP EVM convencional la dirección
> y la selección pueden correlacionarse en cadena: **no se afirma anonimato electoral**.

## Stack

- Python 3.12, FastAPI, Pydantic v2 + pydantic-settings
- SQLAlchemy 2 async + asyncpg + Alembic (PostgreSQL 16; SQLite solo en pruebas)
- PyJWT (HS256), Argon2id (`argon2-cffi`) para contraseñas
- `httpx` (JSON-RPC), `eth-account` (recuperación `personal_sign`), `eth-abi`/`eth-utils` (ABI, keccak)
- pytest + httpx ASGITransport + aiosqlite (78 pruebas)

## Estructura

```text
backend/
  app/
    main.py                 # FastAPI, CORS, manejadores de error, lifespan del worker
    api/deps.py             # sesión DB, cliente de cadena, JWT, roles server-side
    api/v1/                 # health, auth, catalog, wallet, admin_*, operations, audit
    core/                   # config, errors, security, ids, chain_ids, time
    db/                     # Base + UTCDateTime, engine/session
    models/                 # SQLAlchemy (sin tablas/columnas de voto)
    schemas/                # Pydantic request/response
    services/               # auth, wallet, election, operation, sync, results, audit
    chain/                  # cliente JSON-RPC + ABI + errores de cadena
    workers/chain_sync.py   # verificación de pendientes, refresco de estado, escaneo de logs
    scripts/                # seed_demo.py, export_openapi.py
  abi/VotoChainElection.json  # copia exacta del ABI final v1.0.0 exportado por Carril 3
  migrations/               # Alembic (0001_initial)
  tests/                    # 78 pruebas automatizadas
  Dockerfile
  .env.example
```

## Configuración por variables de entorno

Copia `backend/.env.example` como `backend/.env`. Nunca versiones `.env` ni secretos reales.
En `ENVIRONMENT=production` el arranque exige `JWT_SECRET` propio de al menos 32 caracteres
(no el valor por defecto de desarrollo).

| Variable | Default local | Descripción |
|---|---|---|
| `ENVIRONMENT` | `local` | `local` \| `test` \| `production` |
| `DOCS_ENABLED` | `true` | Swagger `/docs` y `/openapi.json` |
| `DATABASE_URL` | `postgresql+asyncpg://votochain:votochain@localhost:5433/votochain` | Cadena de conexión async |
| `CORS_ORIGINS` | `["http://localhost:4200","http://127.0.0.1:4200"]` | Lista JSON o separada por comas |
| `JWT_SECRET` | placeholder local | Firma JWT (obligatorio cambiarlo en producción) |
| `JWT_ALGORITHM` | `HS256` | Algoritmo JWT |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `60` | Expiración del access token |
| `WALLET_CHALLENGE_TTL_SECONDS` | `300` | TTL del desafío `personal_sign` (15–900) |
| `CHAIN_RPC_URL` | `http://127.0.0.1:8545` | Nodo JSON-RPC (Hardhat local o testnet) |
| `CHAIN_ID` | `31337` | chainId esperado; se valida contra `eth_chainId` |
| `CONTRACT_ADDRESS` | vacío en código; `.env.example` usa `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` | `VotoChainElection`; vacío ⇒ endpoints on-chain 503 |
| `CONTRACT_ABI_PATH` | `abi/VotoChainElection.json` | ABI final v1.0.0 (artefacto `{"abi":[...]}`) |
| `CHAIN_ADMIN_ROLE` | `keccak256("ADMIN_ELECTORAL")` = `0x8769b4…fab4` | `ADMIN_ELECTORAL_ROLE`: configuración, padrón, apertura/cierre |
| `CHAIN_CREDENTIAL_ISSUER_ROLE` | `keccak256("CREDENTIAL_ISSUER")` = `0x513397…a1c3` | `CREDENTIAL_ISSUER_ROLE`: emitir/revocar credenciales |
| `CHAIN_REQUIRED_CONFIRMATIONS` | `1` | Confirmaciones mínimas antes de `confirmed` |
| `CHAIN_REQUEST_TIMEOUT_SECONDS` | `10` | Timeout HTTP del RPC |
| `CHAIN_SYNC_ENABLED` | `true` | Activa el worker de sincronización |
| `CHAIN_SYNC_INTERVAL_SECONDS` | `5` | Intervalo entre ciclos |
| `CHAIN_MAX_ATTEMPTS` | `20` | Máximo de intentos por operación pendiente |
| `CHAIN_RETRY_BASE_SECONDS` / `CHAIN_RETRY_MAX_SECONDS` | `2` / `60` | Backoff exponencial (2,4,8,… tope) |
| `CHAIN_EVENT_SCAN_ENABLED` | `true` | Escaneo incremental de logs hacia `chain_events` |
| `RUN_INLINE_WORKER` | `true` | Worker embebido en el proceso API; `false` ⇒ `python -m app.workers.chain_sync` |
| `CHAIN_EXPLORER_BASE_URL` | vacío | URL base opcional para enlaces de evidencia |
| `SEED_ADMIN_PASSWORD` / `SEED_PERSONERO_PASSWORD` / `SEED_VOTANTE_PASSWORD` | vacío | Claves del seed demo; en producción son obligatorias si se ejecuta |

No se almacenan claves privadas ni mnemónicos. La cuenta `ADMIN_ELECTORAL_ROLE` y la cuenta
`CREDENTIAL_ISSUER_ROLE` (en la demo local suele ser la misma cuenta Hardhat #0) firman con
MetaMask el calldata que devuelve la API.

### MetaMask como única billetera/firmante del MVP (obligatorio)

La única billetera/firmante es **MetaMask** vía EIP-1193 (`window.ethereum`): firma del
desafío con `personal_sign` y envío de transacciones administrativas firmadas por la cuenta
con el rol requerido (`ADMIN_ELECTORAL_ROLE` o `CREDENTIAL_ISSUER_ROLE`). No se usan
billeteras simuladas ni claves privadas en Angular, backend, pruebas ni repositorio. Las
pruebas del backend generan claves efímeras en memoria (`eth_account.Account.create()`).

Para la demo local, el Carril 1/Carril 3 documentan cómo importar en MetaMask las cuentas de
prueba que imprime `npm run node` en `contracts/` (solo red local 31337; claves solo de
prueba, nunca en producción ni versionadas). Detalle operativo y manejo de errores EIP-1193
en [`../docs/INTEGRACION_BACKEND.md`](../docs/INTEGRACION_BACKEND.md) (sección MetaMask).

## Puesta en marcha local

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate    Linux/macOS: source .venv/bin/activate
pip install -e ".[dev]"
cp .env.example .env
# Editar .env: JWT_SECRET y DATABASE_URL

# PostgreSQL solo para desarrollo local (sin exponerlo públicamente)
docker run --name votochain-db -d \
  -e POSTGRES_USER=votochain -e POSTGRES_PASSWORD=votochain -e POSTGRES_DB=votochain \
  -p 127.0.0.1:5433:5432 postgres:16-alpine

alembic upgrade head
python -m app.scripts.seed_demo

uvicorn app.main:app --reload --port 8000
```

- API: `http://localhost:8000/api/v1`
- Swagger: `http://localhost:8000/docs` (si `DOCS_ENABLED=true`)
- Healthcheck: `GET http://localhost:8000/api/v1/health`
- OpenAPI versionado: regenerar con `python -m app.scripts.export_openapi` → `../docs/openapi.yaml`

Para la demo on-chain local se levanta la red/contrato del Carril 3 (`contracts/README.md`:
`npm run node`, `npm run deploy:local`). El ABI ya está copiado en `backend/abi/VotoChainElection.json`;
si el Carril 3 publica una nueva versión, reemplazar esa copia y regenerar/ajustar pruebas.

### Docker solo para la API + PostgreSQL

Desde la raíz del monorepo (requiere `deploy/.env` con secretos propios):

```bash
cp deploy/.env.example deploy/.env   # completar POSTGRES_PASSWORD, JWT_SECRET, etc.
docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d db migrate api --build
docker compose --env-file deploy/.env -f deploy/docker-compose.yml --profile seed run --rm seed
```

Guía completa de despliegue (frontend + Nginx + TLS, sin exponer PostgreSQL):
[`../deploy/README.md`](../deploy/README.md).

## Seed demo reproducible (alineado a `contracts/exports/demo-seed.json`)

`python -m app.scripts.seed_demo` es **idempotente** y solo crea datos ficticios con los UUID
públicos del escenario demo del Carril 3:

| Cuenta | Rol | Contraseña demo (solo `ENVIRONMENT != production`) |
|---|---|---|
| `admin@votochain.demo` | `ADMIN_ELECTORAL` | `DemoAdmin2026!` |
| `personero@votochain.demo` | `PERSONERO` (personero/auditor) | `DemoPersonero2026!` |
| `votante1@votochain.demo` | `VOTANTE` (Lima / Lima Centro) | `DemoVotante2026!` |
| `votante2@votochain.demo` | `VOTANTE` (Lima / Lima Centro) | `DemoVotante2026!` |
| `votante3@votochain.demo` | `VOTANTE` (Lima / Lima Norte) | `DemoVotante2026!` |
| `votante4@votochain.demo` | `VOTANTE` (Arequipa / Arequipa Sur) | `DemoVotante2026!` |
| `votante5@votochain.demo` | `VOTANTE` (Lima / Lima Centro) | `DemoVotante2026!` |
| `votante6@votochain.demo` | `VOTANTE` (Arequipa / Arequipa Sur) | `DemoVotante2026!` |

Datos creados (contadores de la primera corrida):

- **6 jurisdicciones** (`jurisdictions`): Nacional + departamentos `LIMA` (`a0000000-…-0001`) y
  `AREQUIPA` (`…-0002`) + capítulos `CAP_LIMA_CENTRO` (`c0000000-…-0001`), `CAP_LIMA_NORTE`
  (`…-0002`) y `CAP_AREQUIPA_SUR` (`…-0003`). Su `chain_jurisdiction_id` =
  `keccak256(utf8(uuid))` coincide con `demo-seed.json`.
- **6 colegiados ficticios** con UUID de participante `f0000000-…-0001..0006`, DNI ficticios
  `00000001..00000006` y códigos `CIP-DEMO-0001..0000006`.
- **1 elección** `e1000000-0000-4000-8000-000000000001` — *Elecciones Generales CIP 2026 (Demo)*
  (`chain_election_id = 0x8583f498…dced6f`), en `Preparacion` y **sin registrar en cadena**.
- **3 cédulas** (`b0000000-…-0001..0003`): Consejo Nacional (Nacional, 3 opciones),
  Consejo Departamental - Lima (Departamental, 2 opciones) y Capítulo - Lima Centro
  (Capítulo, 2 opciones). **7 listas/opciones** (`0100…/0200…/0300…`) con 14 candidatos ficticios.
- **6 registros de padrón** con elegibilidades **solo para las cédulas aplicables a su
  jurisdicción** (13 filas): Lima/Lima Centro → 3; Lima/Lima Norte → 2; Arequipa/Arequipa Sur → 1
  (solo Nacional). Todas `NO_HABILITADA` y credencial `NO_EMITIDA`.

**No crea** vínculos de billetera, credenciales emitidas, operaciones on-chain, votos ni
conteos. El seed on-chain del Carril 3 (`demo-seed.json`) precarga votos/credenciales para su
propia demo; PostgreSQL no replica esos votos (el backend nunca almacena selecciones). Para el
flujo en vivo completo se parte de la red local desplegada sin `seed:local` (o se ejecuta el
flujo administrativo desde el frontend con MetaMask).

En `ENVIRONMENT=production` el seed se niega a usar contraseñas por defecto: exige
`SEED_ADMIN_PASSWORD`, `SEED_PERSONERO_PASSWORD` y `SEED_VOTANTE_PASSWORD`.

## Pruebas

```bash
cd backend
pytest -q          # 78 pruebas (SQLite en memoria + FakeChainClient + MockTransport RPC)
ruff check app tests
```

Cobertura funcional (ver nombres en `tests/`):

- `test_auth.py`: login Argon2id, JWT con expiración, `/auth/me`, token vencido/inválido, usuario inactivo.
- `test_authz.py`: 401/403 por rol server-side, claim de rol falsificado ignorado.
- `test_wallet_linking.py`: desafío de un solo uso, expirado, reutilizado, firma inválida, dirección duplicada entre identidades (incluso tras revocación), reemplazo permitido, bloqueo por elección abierta (fuente cadena) o vínculo on-chain, fail-closed si RPC cae.
- `test_admin_metadata.py`: usuarios/colegiados ficticios, jurisdicciones con `chain_jurisdiction_id`, elecciones, cédulas (jurisdicción en la cédula), listas, padrón, bloqueos de metadata, elegibilidad por jurisdicción.
- `test_operations.py`: idempotencia, pending→confirmed→failed, verificación de recibo/evento/chainId/contrato/rol (ADMIN vs CREDENTIAL_ISSUER), confirmaciones, proyección y reversión, `registerVoter` + `issueCredential` + `revokeCredential` + reemisión, apertura/cierre y bloqueos.
- `test_sync_audit.py`: worker (reintentos y refresco de estado), escaneo incremental idempotente de logs, proyección `VoteCast` sin `voterId`/wallet, bitácora saneada.
- `test_results.py`: resultados siempre leídos del contrato (`getElectionState`, `getOptionVotes`, `getBallotBlankVotes`, `getBallotTotalVotes`); sin cadena ⇒ 503 sin fallback; estado cae a caché marcada `stale`.
- `test_no_vote_storage.py`: no existen tablas/columnas/rutas/schemas de voto o selección; sanitizador de auditoría.
- `test_chain_ids.py`: `bytes32 = keccak256(utf8(uuid))`, `bytes32(0)`, alineación con `demo-seed.json`, IDs no derivados de datos personales.
- `test_chain_client.py`: ABI final v1.0.0, selectores, decodificación de logs, JSON-RPC simulado, errores y validación de settings.
- `test_migrations.py`: `alembic upgrade head` / `downgrade base` sobre SQLite, ejecución del seed CLI, conteos alineados y DDL PostgreSQL con `UNIQUE (code)` en `jurisdictions` (necesario para la FK `parent_code`). La migración y el seed también se validaron contra PostgreSQL 16 real en Docker Compose.
- `test_seed.py` / `test_health.py`: seed idempotente, contraseñas demo, ausencia de claves privadas, healthcheck.

## Endpoints (prefijo `/api/v1`)

Contrato detallado, ejemplos y códigos de error: [`../docs/openapi.yaml`](../docs/openapi.yaml).

| Método y ruta | Rol | Uso |
|---|---|---|
| `GET /health` | público | DB + estado informativo de cadena |
| `POST /auth/login`, `GET /auth/me` | público / autenticado | Login JWT y perfil |
| `GET /jurisdictions`, `GET /elections`, `GET /elections/{id}` | autenticado | Catálogo y metadata |
| `GET /elections/{id}/status` | autenticado | Estado on-chain (`getElectionState`; `cache` + `stale` si RPC falla) |
| `GET /elections/{id}/results` | autenticado | Conteo en vivo del contrato (503 si no hay cadena) |
| `GET /elections/{id}/audit/events` | ADMIN / PERSONERO | Proyección local no autoritativa de logs |
| `GET /me/elections/{id}/participation` | VOTANTE | Padrón, credencial, billetera y cédulas aplicables |
| `POST /wallet/challenge`, `/wallet/verify`, `GET /wallet/status` | autenticado | Vinculación de billetera |
| `GET/POST /admin/jurisdictions`, `GET/POST /admin/users`, `GET/PATCH /admin/users/{id}`, `DELETE /admin/users/{id}/wallet` | ADMIN_ELECTORAL | Usuarios, colegiados y revocación de billetera |
| `POST/PATCH /admin/elections...`, `POST/PATCH /admin/ballots...`, `POST/PATCH /admin/lists...`, `GET/POST /admin/elections/{id}/roll` | ADMIN_ELECTORAL | Metadata, listas y padrón |
| `POST /admin/elections/{id}/operations` | ADMIN_ELECTORAL | Prepara operación y devuelve `call` (calldata ABI final) |
| `GET /chain-operations`, `GET /chain-operations/{id}` | ADMIN / PERSONERO | Consulta de operaciones |
| `POST /chain-operations/{id}/tx`, `/verify`, `/retry` | ADMIN_ELECTORAL | Adjuntar txHash, verificar, reintentar fallidas |
| `GET /audit/log` | ADMIN / PERSONERO | Bitácora administrativa saneada |

Errores uniformes: `{"error":{"code":"CODIGO_ESTABLE","message":"...","details":{...}|null}}`.

## Operaciones on-chain (ABI final v1.0.0)

| `operation_type` (API) | Función del contrato | Rol del firmante (`tx.from`) | Evento verificado | Efecto al confirmar |
|---|---|---|---|---|
| `REGISTRAR_ELECCION` | `createElection(electionId, name)` | `ADMIN_ELECTORAL_ROLE` | `ElectionCreated` | `elections.chain_registered=true` |
| `REGISTRAR_CEDULA` | `createBallot(electionId, ballotId, name, scope, jurisdictionId)` | `ADMIN_ELECTORAL_ROLE` | `BallotCreated` | `ballots.chain_registered=true` |
| `REGISTRAR_LISTA` | `addOption(electionId, ballotId, optionId, name)` | `ADMIN_ELECTORAL_ROLE` | `OptionAdded` | `lists.chain_registered=true` |
| `HABILITAR_PARTICIPANTE` | `registerVoter(electionId, voterId, departmentId, chapterId)` | `ADMIN_ELECTORAL_ROLE` | `VoterRegistered` | `roll.chain_registered=true`; elegibilidades aplicables `HABILITADA` |
| `EMITIR_CREDENCIAL` | `issueCredential(electionId, voterId, wallet)` | `CREDENTIAL_ISSUER_ROLE` | `CredentialIssued` | `credential_status=EMITIDA`, `tokenId`, wallet |
| `REVOCAR_CREDENCIAL` | `revokeCredential(electionId, voterId)` | `CREDENTIAL_ISSUER_ROLE` | `CredentialRevoked` | `credential_status=REVOCADA` |
| `ABRIR_ELECCION` | `openElection(electionId)` | `ADMIN_ELECTORAL_ROLE` | `ElectionOpened` | `chain_status=Abierta` |
| `CERRAR_ELECCION` | `closeElection(electionId)` | `ADMIN_ELECTORAL_ROLE` | `ElectionClosed` | `chain_status=Cerrada` |

- `HABILITAR_PARTICIPANTE` solo requiere `participant_id` (sin `ballot_id` ni billetera). El
  `departmentId`/`chapterId` se derivan de la jurisdicción del colegiado
  (`chain_jurisdiction_id = keccak256(utf8(uuid))`). El padrón por cédula ya no existe en el
  contrato: la aplicabilidad se deriva de la jurisdicción de la cédula y del votante.
- `EMITIR_CREDENCIAL` exige que `registerVoter` esté confirmado en la proyección y una
  billetera activa; en Preparación se permite reemitir tras revocar (el contrato incrementa
  `issuanceCount`; la API refleja el nuevo `tokenId`).
- `REVOCAR_CREDENCIAL` se permite en Preparación o Abierta (no en Cerrada).
- `ABRIR_ELECCION` pre-valida en la proyección: al menos una cédula con opciones y un votante
  registrado en cadena, y ninguna operación `pending` (`409 ELECTION_NOT_READY` /
  `PENDING_OPERATIONS_EXIST`). El contrato sigue siendo la autoridad final.
- **77 → 78 pruebas** tras la conciliación con el frontend: `REGISTRAR_LISTA` acepta
  `ballot_id` opcional si coincide con la cédula de la lista (el frontend envía ambos) y los
  códigos de capítulo `LIMA_CENTRO`/`LIMA_NORTE`/`AREQUIPA_SUR` se resuelven a los canónicos
  `CAP_*` del seed.
- El contrato también expone `setVoterEnabled`, `setVoterJurisdiction` y `replaceWallet`; el
  backend no crea operaciones para ellas en este MVP (mantiene su política restrictiva de
  reemplazo de billetera). Sus eventos se indexan si aparecen en logs del contrato.

## Resultados, eventos y sincronización

- `GET /elections/{id}/results` llama en vivo a `getElectionState`, `getOptionVotes`,
  `getBallotBlankVotes` y `getBallotTotalVotes`. Sin cadena ⇒ `503`, sin fallback local.
- `VoteCast` se proyecta en `chain_events` **solo** con `electionId`, `ballotId`, `optionId`
  y `es_blanco` (`optionId == bytes32(0)`), más `tx_hash`, `log_index`, `block_number`.
  Se descartan `voterId` y cualquier vínculo con usuarios/colegiados. La proyección nunca
  alimenta resultados.
- `pending → confirmed | failed`. Una operación solo se confirma si `eth_chainId` coincide,
  el recibo existe con `status=1`, `to` es el contrato electoral, hay confirmaciones
  suficientes, el log del contrato contiene el evento final esperado con los IDs esperados y
  `hasRole(rolRequerido, tx.from)` es verdadero. Reintentos con backoff; al agotar
  `CHAIN_MAX_ATTEMPTS` pasa a `failed` y revierte la proyección. Confirmar es idempotente.

Detalle completo de flujos, reglas y dependencias:
[`../docs/INTEGRACION_BACKEND.md`](../docs/INTEGRACION_BACKEND.md) y contrato común conciliado:
[`../docs/INTEGRACION.md`](../docs/INTEGRACION.md).

## Estado de integración y pendientes

1. **ABI/contrato del Carril 3 (resuelto):** `backend/abi/VotoChainElection.json` es copia del
   export final v1.0.0; funciones, eventos, roles, vistas y UUID del seed están alineados con
   `contracts/exports/` y `docs/INTEGRACION.md` §4.4 / `docs/INTEGRACION_BLOCKCHAIN.md` §12.
2. **Frontend (Carril 1):** debe consumir `call.data`/`call.contract_address` y firmar con
   MetaMask desde la cuenta con el rol requerido, adjuntar el `txHash` real y votar directo al
   contrato (`castVote`). `deploy/frontend.Dockerfile` asume `frontend/` con `npm run build`.
3. **Infraestructura (validado localmente):** migración y seed probados contra PostgreSQL 16 real; `docker compose up -d --build` levanta db + migrate + api + frontend, y a través de Nginx funcionan `/api/v1/health`, login, `/elections` y `/config.json` runtime. El build de la imagen frontend se validó con un token real de GitHub Packages (`NPM_TOKEN`). Pendiente: despliegue en VPS/Dokploy y prueba con MetaMask real.
4. **Alcance:** sin anonimato fuerte, ZKP, cifrado de votos, recuperación segura de billetera
   ni integración con el padrón oficial del CIP.
