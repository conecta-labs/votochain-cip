# Integración del Frontend (Carril 1) con Backend y Contratos

Fecha: 2026-12-19. El Carril 3 publicó contratos/ABI v1.0.0 y el Carril 2 publicó backend FastAPI + PostgreSQL + `docs/openapi.yaml`. El frontend ya consume ambos contratos reales.

## 1. Estado de la integración

| Pieza | Estado | Fuente |
|---|---|---|
| Contratos + ABI v1.0.0 + manifiesto | Publicado y consumido | `contracts/exports/abi/*.json` copiados a `frontend/src/app/core/chain/abi/`; `contract.abi.ts` los importa |
| Backend FastAPI + OpenAPI | Publicado y consumido por el cliente HTTP | `docs/openapi.yaml`, `docs/INTEGRACION_BACKEND.md`, prefijo `/api/v1` (por defecto `http://localhost:8000/api/v1`) |
| Red local | `chainId 31337` (`0x7a69`), RPC `http://127.0.0.1:8545` | `contracts/exports/deployments/localhost.json` |
| Direcciones locales | `VotoChainElection 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` · `VotoChainCredential 0x5FbDB2315678afecb367f032d93F642f64180aa3` | `public/config.json` y `public/config.example.json` |
| `public/config.json` | `dataSource: "temporary-demo"` para revisión visual sin backend | Cambiar a `"api"` (o copiar `config.example.json`) para el flujo real |
| Adaptador temporal | Solo lectura, marcado en UI; no simula votos, hashes ni recibos | `src/app/core/temporary/` (a retirar cuando el entorno real esté siempre disponible) |

## 2. Flujo integrado real

### Autenticación y sesión

- `POST /api/v1/auth/login` `{email, password}` → `TokenResponse {access_token, token_type, expires_in, user}`; el JWT se guarda en memoria + `sessionStorage` (nunca `localStorage`) y el interceptor lo añade solo a `apiUrl`.
- `GET /api/v1/auth/me` devuelve `MeResponse {user, colegiado, wallet}`; el cliente extrae `user`.
- Errores del backend: sobre `{"error":{"code","message","details"}}`; `api-error.ts` conserva el `code` estable y muestra `message`. 401 limpia sesión y redirige a `/login?expired=1`.
- Roles: `ADMIN_ELECTORAL`, `VOTANTE`, `PERSONERO` (el frontend normaliza `PERSONERO` a su rol interno `PERSONERO_AUDITOR` y envía `PERSONERO` al crear usuarios). La autorización real la aplica FastAPI (rol leído de PostgreSQL) y el contrato (`AccessControl`).

### Gate MetaMask (obligatorio)

- `/app/conectar` es obligatorio para operar cualquier panel autenticado (`walletReadyGuard` + redirección del shell si se desconecta o cambia de red). El portal público muestra CTA **Conectar MetaMask**.
- Detecta `window.ethereum` (si falta: aviso + enlace a `https://metamask.io/download/`), `eth_requestAccounts`, `eth_chainId`, `wallet_switchEthereumChain` y `wallet_addEthereumChain` (4902), escucha `accountsChanged`, `chainChanged`, `disconnect`.
- Errores cubiertos: MetaMask no instalada, extensión bloqueada/no disponible, solicitud pendiente (`-32002`), conexión/firma rechazada (`4001`/`ACTION_REJECTED`), red incorrecta, cuenta cambiada, sin rol, sin credencial, transacción pendiente/confirmada/fallida/reemplazada, API caída.

### Vinculación de billetera

1. `POST /api/v1/wallet/challenge` `{address}` → `{challenge_id, address, nonce, message, expires_at, ttl_seconds}`.
2. El frontend valida expiración/dirección y firma el `message` exacto con MetaMask (`personal_sign`, EIP-191); nunca usa `eth_sign` ni claves privadas.
3. `POST /api/v1/wallet/verify` `{challenge_id, address, signature}` → `{user_id, wallet:{address,linked_at,status}, replaced_address, message}`; se actualiza `walletAddress` en la sesión.
4. Errores del backend (desafío usado/expirado, dirección en uso, cambio bloqueado por elección abierta o vínculo on-chain) se muestran tal cual llegan del sobre de error.

### Catálogo y panel del votante

- `GET /api/v1/elections` devuelve `ElectionSummaryOut[]`; `HttpElectoralApi.listElections()` pide el detalle `GET /api/v1/elections/{id}` de cada una para obtener `ballots[].lists[].candidates[]`.
- `GET /api/v1/me/elections/{id}/participation` → `ParticipationOut`: `participant_chain_id` (bytes32) se usa como `voterId` on-chain; `wallet.address` como billetera vinculada; cédulas con `eligibility_status !== NO_HABILITADA` como aplicables; `enrolled` como padron.
- El frontend lee la verdad on-chain con el ABI v1.0.0: `getElection`, `getElectionState`, `getVoterIdByWallet`, `getVoter`, `getCredential`, `hasValidCredential`, SBT `isValidFor(tokenId, wallet)`, `canVote`, `hasVoted`, `getBallotTally`.
- La UI muestra `registered`, `enabled`, `credentialValid`, `canVote` y `hasVoted` según el contrato. Si el backend proyecta una operación pendiente, el estado on-chain puede tardar en reflejarla hasta que el worker verifique; la UI no adelanta confirmaciones.

### Voto (directo de MetaMask al contrato)

1. El votante elige una lista o voto en blanco (`ui-choice-group`) en una cédula aplicable y confirma en modal.
2. Se envía `castVote(electionId, ballotId, optionId)` con `optionId = bytes32(0)` para blanco, firmado por la billetera del votante (no pasa por el backend).
3. Se espera el recibo real (`waitForTransaction(txHash, 1)`). Solo con `status === 1`, evento `VoteCast(electionId, ballotId, voterId, optionId)` en el recibo y `hasVoted(electionId, voterId, ballotId) === true` se marca `confirmed` y se genera el comprobante.
4. El comprobante muestra `txHash`, bloque, `logIndex`, `voterId` on-chain, billetera, contrato y la advertencia explícita de que **no es anónimo**.

### Administración y operaciones on-chain (flujo backend → MetaMask → backend)

El frontend ya no llama directamente a funciones administrativas del contrato. `ElectoralOperationsService` implementa el flujo acordado:

1. `POST /api/v1/admin/elections/{election_id}/operations` con `{operation_type, idempotency_key, ballot_id?, list_id?, participant_id?, reason?}` → `OperationOut` con `status: "pending"` y `call: {chain_id, contract_address, function, signature, args, data}`.
2. El frontend valida `call.chain_id === config.chain.chainId` y `call.contract_address === config.chain.contractAddress`; si no coinciden no firma.
3. Firma con MetaMask `signer.sendTransaction({to: call.contract_address, data: call.data})` (con `estimateGas` previo para detectar reverts/rol insuficiente).
4. `POST /api/v1/chain-operations/{operation_id}/tx` `{tx_hash}` adjunta el hash real.
5. Espera el recibo real (`status === 1`) y luego `POST /api/v1/chain-operations/{operation_id}/verify` + sondeo `GET /api/v1/chain-operations/{operation_id}`. Solo marca `confirmed` cuando el backend responde `status: "confirmed"`. Si el backend responde `failed`, muestra `failure_code`/`last_error`; si sigue `pending`, informa que la verificación está pendiente y **no** muestra confirmado.
6. Reintentos: se reutiliza el mismo `idempotency_key` mientras la operación siga pendiente (p. ej. firma rechazada); si tras recargar el backend responde `409 OPERATION_ALREADY_EXISTS`, el frontend busca la operación pendiente del mismo tipo/objetivo en `GET /chain-operations?election_id=...` y reutiliza su `call`. En recarga, `TransactionTrackerService` reconcilia operaciones admin consultando `GET /chain-operations/{id}`, no solo el recibo.

Operaciones implementadas por tipo (`OperationType`):

| Acción UI | `operation_type` | Campos objetivo | Evento/efecto backend |
|---|---|---|---|
| Registrar elección | `REGISTRAR_ELECCION` | — | `ElectionCreated` |
| Registrar cédula | `REGISTRAR_CEDULA` | `ballot_id` | `BallotCreated` |
| Agregar lista | `REGISTRAR_LISTA` | `ballot_id`, `list_id` | `OptionAdded` |
| Registrar votante en padrón | `HABILITAR_PARTICIPANTE` | `participant_id` | `VoterRegistered` |
| Emitir credencial SBT | `EMITIR_CREDENCIAL` | `participant_id` | `CredentialIssued` |
| Revocar credencial | `REVOCAR_CREDENCIAL` | `participant_id` (+ `reason` opcional) | `CredentialRevoked` |
| Abrir elección | `ABRIR_ELECCION` | — | `ElectionOpened` |
| Cerrar elección | `CERRAR_ELECCION` | — | `ElectionClosed` |

Metadatos y padrón:

- `POST /api/v1/admin/users` con `{email, password, role, full_name, colegiado?}`; para `VOTANTE` se envía `colegiado: {full_name, fictional_dni, cip_code, department_code, chapter_code}`. Los códigos de departamento/capítulo son los del backend (seed: `LIMA`, `AREQUIPA`, `LIMA_CENTRO`, `LIMA_NORTE`, `AREQUIPA_SUR`).
- `GET /api/v1/admin/users` devuelve `UserAdminOut[]` con `colegiado.id` (= `voterId`/`participant_id` público) y `wallet`.
- `POST /api/v1/admin/elections` `{name, description, start_at, end_at}`; `POST /admin/elections/{id}/ballots` `{title, description, scope: NACIONAL|DEPARTAMENTAL|CAPITULO, jurisdiction_code}`; `POST /admin/ballots/{ballot_id}/lists` `{name, number, color, candidates:[{full_name, position}]}`.
- Padrón: `GET /api/v1/admin/elections/{id}/roll` (`RollListView`) y `POST .../roll` `{participant_id}`. La tabla de padrón del admin usa `roll` + estado de cadena; permite "Incluir en padrón" (API), "Registrar padrón on-chain" (`HABILITAR_PARTICIPANTE`), "Emitir SBT" (`EMITIR_CREDENCIAL`) y "Revocar SBT" (`REVOCAR_CREDENCIAL`). Las acciones de emisión quedan deshabilitadas fuera de `Preparacion` según la regla del contrato/backend.

### Auditoría

- `GET /api/v1/elections/{id}/audit/events` (`ChainEventPage`): el frontend mapea `event_name`, `tx_hash`, `log_index`, `block_number`, `contract_address`, `created_at` y `args`; muestra `Sin tx · demo` si no hay hash. No inventa resúmenes ni estados confirmados.
- Operaciones/sync: `GET /api/v1/chain-operations?election_id=...` mapea a la tabla de “Operaciones de sincronización” con `pending/confirmed/failed`, `tx_hash` y `failure_code/last_error`.
- Resultados y participación se leen directamente del contrato (`getBallotTally`, `getElection`) con el ABI v1.0.0; `Estado`, `voterCount` y `totalVotesCast` son la fuente de verdad. La participación mostrada es `totalVotesCast / (voterCount × ballotCount)` (marcas posibles).

## 3. Cómo levantar el flujo integrado local

1. Contratos: en `contracts/`, `npm install`, `npm run node` (terminal 1); en terminal 2 `npm run deploy:local` y `npm run seed:local` (o `npm run demo:local`). Opcional: `npm run seed:local` sobre el nodo; el backend usa el mismo escenario `exports/demo-seed.json`.
2. Backend: seguir `backend/README.md` (PostgreSQL en 5433, `DATABASE_URL`, migraciones, `python -m app.scripts.seed_demo`, `uvicorn app.main:app --port 8000`, CORS `http://localhost:4200`). El seed demo crea usuarios `admin@votochain.demo` / `personero@votochain.demo` / `votante1@...` con contraseñas de demo documentadas allí (solo entorno no productivo).
3. Frontend: `public/config.json` con `"dataSource": "api"`, `"allowTemporaryDemo": false`, `apiUrl: "http://localhost:8000/api/v1"`, direcciones locales y `chainId: 31337`. `npm start`.
4. Importar en MetaMask las cuentas de prueba de Hardhat (solo red local) y operar. El frontend nunca pide ni guarda claves privadas.

## 4. Pendientes/observaciones menores (no bloqueantes)

- `public/config.json` queda en `temporary-demo` para que el repo sea navegable sin infraestructura; para el flujo real usar `public/config.example.json` (`api`). Retirar `src/app/core/temporary/`, el acceso rápido demo y el banner cuando el entorno integrado sea el único modo.
- La UI ya consume `GET /jurisdictions` con `ui-searchable-select` para jurisdicción de cédula (departamento/capítulo según tipo) y departamento/capítulo de colegiados. No se muestra aún `POST /admin/jurisdictions` (alta de jurisdicciones desde UI); las jurisdicciones provienen del seed/backend.
- La pestaña **Usuarios** cubre alta, edición (`PATCH /admin/users/{id}`: nombre, estado ACTIVO/INACTIVO, contraseña opcional, jurisdicción si no está en padrón) y revocación de billetera (`DELETE /admin/users/{id}/wallet`) con manejo de `409` (elección abierta o vínculo on-chain). El rol y el correo no se editan en el MVP.
- La auditoría muestra la bitácora administrativa global (`GET /audit/log?limit=100`) con paginación local; no hay filtros por acción/entidad ni exportación en la UI (sí en la API).
- Si el contrato cambia de ABI, actualizar la copia `frontend/src/app/core/chain/abi/*.json` desde `contracts/exports/abi/` y correr `npm test`/`npm run build`.
