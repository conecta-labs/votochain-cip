# VotoChain CIP — Backend (Carril 2): auth, wallet linking, operaciones on-chain y sync

Documento operativo del backend FastAPI + PostgreSQL, conciliado con el **ABI final v1.0.0**
del Carril 3 (`contracts/exports/abi/VotoChainElection.json`) y con
[`INTEGRACION.md`](INTEGRACION.md). Esquema máquina-legible: [`openapi.yaml`](openapi.yaml).

## 1. Límites de responsabilidad

- **No existe votación en el backend.** No hay endpoints para emitir votos, ni tablas/columnas
  para selección, ni se acepta `optionId`/candidato como voto. `test_no_vote_storage.py`
  verifica tablas, columnas, rutas y schemas OpenAPI.
- PostgreSQL guarda identidad ficticia, metadatos, padrón (intención + proyección verificada
  de registro/habilitación/credencial) e índices de auditoría. **No es autoridad** del conteo,
  del estado de elección ni de la credencial real: eso vive en el contrato.
- El backend no firma transacciones ni almacena claves privadas. Construye calldata ABI y
  verifica lo que ocurrió en cadena. La cuenta con `ADMIN_ELECTORAL_ROLE` o
  `CREDENTIAL_ISSUER_ROLE` (según la operación) firma con **MetaMask** (EIP-1193).
- No se afirma anonimato electoral: `VoteCast` incluye `voterId` y `optionId`, y la
  transacción revela `msg.sender`. El frontend no debe presentar el comprobante como secreto.

## 2. Formato de errores y autorización

Formato uniforme (también para 404/405/422 de FastAPI):

```json
{"error": {"code": "WALLET_CHALLENGE_ALREADY_USED", "message": "El desafio ya fue consumido y no puede reutilizarse", "details": null}}
```

Catálogo completo en `backend/app/core/errors.py`; los códigos y respuestas por endpoint están
en `openapi.yaml`.

- JWT: `Authorization: Bearer <token>`. `sub` = UUID de usuario; `type="access"`; `exp` e `iat`
  obligatorios. Se rechaza sin token (`401 AUTH_NOT_AUTHENTICATED`), token inválido/expirado
  (`401 AUTH_INVALID_TOKEN`) o usuario inactivo (`401 AUTH_USER_INACTIVE`).
- Dependencias de rol (`app/api/deps.py`): `AdminUser` (`ADMIN_ELECTORAL`), `AuditorUser`
  (`ADMIN_ELECTORAL` o `PERSONERO`), `VoterUser` (`VOTANTE`). El rol se lee de PostgreSQL en
  cada petición; un claim `role` falsificado en el JWT no concede permisos.
- Matriz de permisos:

| Recurso | Público | VOTANTE | PERSONERO | ADMIN_ELECTORAL |
|---|---|---|---|---|
| `GET /health`, `POST /auth/login` | ✓ | ✓ | ✓ | ✓ |
| `GET /auth/me`, catálogo (`/jurisdictions`, `/elections`, detalle, `/status`, `/results`) | — | ✓ | ✓ | ✓ |
| `GET /me/elections/{id}/participation` | — | ✓ | — | — |
| Wallet (`/wallet/challenge`, `/verify`, `/status`) | — | ✓ | ✓ | ✓ |
| `GET /elections/{id}/audit/events`, `GET /audit/log` | — | — | ✓ | ✓ |
| `GET /chain-operations`, `GET /chain-operations/{id}` | — | — | ✓ | ✓ |
| Todo `/admin/**`, crear operaciones, `/tx`, `/verify`, `/retry` | — | — | — | ✓ |

La autorización de escritura on-chain **en el contrato** es adicional y separada: el backend
acepta la operación a cualquier `ADMIN_ELECTORAL`, pero al verificar exige que `tx.from` tenga
el rol on-chain correspondiente (`hasRole`). En la demo local la cuenta Hardhat #0 tiene
`ADMIN_ELECTORAL_ROLE` y `CREDENTIAL_ISSUER_ROLE`; en producción pueden ser cuentas distintas.

## 3. Flujo de autenticación

1. `POST /api/v1/auth/login` con `{email, password}` (email case-insensitive).
2. Se verifica Argon2id (`argon2-cffi`) y `users.status == ACTIVO`. Cualquier fallo → `401
   AUTH_INVALID_CREDENTIALS` (no se distingue correo inexistente, contraseña incorrecta o
   cuenta inactiva).
3. Se emite JWT HS256 con `exp = ahora + ACCESS_TOKEN_EXPIRE_MINUTES`, `iat`, `jti`, `sub`,
   `role`, `type="access"`. Respuesta: `access_token`, `token_type="bearer"`, `expires_in`,
   `user`. Se actualiza `last_login_at` y se registra auditoría `AUTH_LOGIN` (sin contraseña
   ni token).
4. `GET /api/v1/auth/me` → usuario, colegiado (si `VOTANTE`) y billetera activa (checksum).

No hay refresh token ni logout server-side en el MVP; el frontend descarta el token al expirar.
No se registran direcciones IP en la bitácora.

## 4. Vinculación de billetera (`personal_sign`)

### Reglas

- Desafío aleatorio (UUIDv4 + nonce 64 hex), ligado al usuario autenticado y a una dirección
  normalizada, TTL `WALLET_CHALLENGE_TTL_SECONDS` (300 s por defecto), **un solo uso**.
- Al crear un desafío nuevo se marcan como `REEMPLAZADO` los pendientes anteriores del usuario.
- Una dirección pertenece a **una sola identidad para siempre**: tabla `wallet_addresses`
  (PK `address`, `first_user_id`) + índices únicos parciales en `wallet_links` (`ACTIVA` por
  usuario y por dirección). Aunque el vínculo se revoque o reemplace, otra identidad no puede
  usar esa dirección; el mismo usuario sí puede volver a vincularla.
- **Reemplazo de billetera** (cuando el usuario ya tiene vínculo activo o al revocar desde
  admin) se bloquea si:
  1. existe una elección en estado `Abierta` según la cadena (`getElectionState` en vivo) — si
     el RPC falla para una elección registrada, se falla cerrado con `503 CHAIN_UNAVAILABLE`;
     `409 WALLET_CHANGE_BLOCKED_ELECTION_OPEN` si está abierta; o
  2. la identidad ya tiene habilitación/credencial on-chain o pendiente (`roll.chain_registered`
     o elegibilidad `HABILITADA/PENDIENTE`, o credencial `EMITIDA/PENDIENTE/REVOCACION_PENDIENTE`)
     → `409 WALLET_CHANGE_BLOCKED_CHAIN_BINDING`. La recuperación on-chain
     (`replaceWallet` del contrato, solo Preparación) queda fuera de la API en este MVP: el
     backend mantiene su política restrictiva y no expone esa operación.
- Primer vínculo (sin vínculo activo) no requiere verificar la ventana de elección.
- La auditoría registra `WALLET_CHALLENGE_CREATED`, `WALLET_LINKED`, `WALLET_REPLACED`,
  `WALLET_REVOKED`, `WALLET_CHALLENGE_REUSED_REJECTED`, `WALLET_CHALLENGE_EXPIRED_REJECTED`.
  No se guardan firmas ni se asocian a votos.

### Mensaje firmado (texto exacto devuelto en `message`)

```text
VotoChain CIP - Vinculacion de billetera
Usuario: <user_id UUID>
Direccion: <direccion EIP-55 checksum>
Nonce: <64 hex>
Emitido: <ISO-8601 UTC>
Expira: <ISO-8601 UTC>
Proposito: demostrar control de esta billetera. No es una transaccion ni un voto.
```

El frontend firma con MetaMask `personal_sign` (EIP-191, `encode_defunct(text=message)`).

### MetaMask como única billetera/firmante del MVP (EIP-1193) — obligatorio para el Carril 1

- **Única billetera**: `window.ethereum` (MetaMask). Prohibidas billeteras simuladas, cuentas
  "demo" locales o cualquier clave privada en Angular, backend o repositorio. El backend nunca
  pide ni recibe clave privada, frase semilla ni `eth_sign` arbitrario: solo verifica la firma
  EIP-191 (`personal_sign`) del mensaje de desafío.
- **Gate MetaMask**: el frontend detecta `window.ethereum` (si falta: aviso claro + enlace de
  instalación), solicita cuentas con `eth_requestAccounts`, consulta `eth_chainId`, y si la red
  no coincide con `CHAIN_ID` solicita `wallet_switchEthereumChain` / agregado con
  `wallet_addEthereumChain` (Hardhat local `0x7a69` = 31337 o testnet por configuración).
  Muestra dirección y red activas; escucha `accountsChanged`, `chainChanged` y desconexión.
  Vincular billetera, firmar el challenge, votar, operar como administrador/emisor y usar
  paneles autenticados exige MetaMask conectada; el portal informativo puede ser público con
  CTA "Conectar MetaMask" (o gate completo si el docente lo exige).
- **Firma del vínculo**: `personal_sign` sobre `challenge.message` tal cual lo devuelve
  `POST /api/v1/wallet/challenge`; el backend recupera la dirección con `eth-account` y exige
  que coincida con la dirección y el usuario del desafío (un solo uso, TTL corto).
- **Transacciones administrativas**: el backend devuelve `call.data`, `call.contract_address`
  y `call.chain_id`; el frontend envía `eth_sendTransaction` desde la cuenta conectada que
  tenga el rol requerido indicado en la operación (`ADMIN_ELECTORAL` o `CREDENTIAL_ISSUER`) y
  espera el recibo real antes de adjuntar el `tx_hash` en `POST /chain-operations/{id}/tx`.
  Nunca mostrar confirmado antes del recibo.
- **Errores a manejar en el frontend**: MetaMask no instalado, extensión bloqueada, conexión
  rechazada (`4001`), solicitud pendiente (`-32002`), red no agregada (`4902`), firma rechazada,
  cuenta cambiada, red incorrecta, transacción pendiente/confirmada/fallida/reemplazada,
  cuenta sin rol (`AccessControlUnauthorizedAccount`) o sin credencial/habilitación. El backend
  expone `pending/confirmed/failed`, `failure_code`, `last_error_code` y `tx_hash`.
- **Cuentas de prueba Hardhat (solo demo local)**: ejecutar `npm run node` en `contracts/`,
  copiar dirección y clave privada de prueba que imprime Hardhat (Account #0 para
  admin/emisor; #1..#6 para votantes), agregar la red `http://127.0.0.1:8545` con chainId
  `31337` en MetaMask e importar la cuenta como "Cuenta importada". Esas claves son **solo de
  prueba local**, nunca se usan en testnet/mainnet ni se versionan en el repositorio; el
  frontend no debe pedirlas ni almacenarlas. Las pruebas del backend generan claves efímeras en
  memoria (`eth_account.Account.create()`), sin claves privadas escritas en el código.

### Endpoints

- `POST /api/v1/wallet/challenge` (auth) `{address}` → `201 {challenge_id, address (checksum),
  nonce, message, expires_at, ttl_seconds}`.
  - `409 WALLET_ADDRESS_IN_USE`, `409 WALLET_ALREADY_LINKED`, `409 WALLET_CHANGE_BLOCKED_*`,
    `503 CHAIN_UNAVAILABLE`, `422 VALIDATION_ERROR`.
- `POST /api/v1/wallet/verify` (auth) `{challenge_id, address, signature}` → `200 {user_id,
  wallet:{address,linked_at,status:"ACTIVA"}, replaced_address|null, message}`.
  - `404 WALLET_CHALLENGE_NOT_FOUND` (no existe o es de otro usuario).
  - `409 WALLET_CHALLENGE_ALREADY_USED` (reutilizado; auditado), `409
    WALLET_CHALLENGE_EXPIRED` (expirado; se marca `EXPIRADO` y audita), `409
    WALLET_CHALLENGE_REPLACED`, `409 WALLET_ADDRESS_MISMATCH`.
  - `400 WALLET_SIGNATURE_INVALID` (firma malformada o recuperada ≠ dirección del desafío; no
    consume el desafío, se puede reintentar antes de expirar).
  - `409 WALLET_ADDRESS_IN_USE`, `409 WALLET_ALREADY_LINKED`,
    `409 WALLET_CHANGE_BLOCKED_*`, `503 CHAIN_UNAVAILABLE`.
  - Consumo atómico con `UPDATE ... WHERE status='PENDIENTE' AND expires_at > now`; solo una
    petición concurrente gana.
- `GET /api/v1/wallet/status` (auth) → `{wallet|null, pending_challenge|null,
  locked_for_changes, lock_reason}` con `lock_reason` ∈ `CHAIN_BINDING`, `ELECTION_OPEN`,
  `CHAIN_UNAVAILABLE`, `null`.
- `DELETE /api/v1/admin/users/{user_id}/wallet?reason=` (ADMIN) → revoca vínculo activo
  (`409 WALLET_CHANGE_BLOCKED_*` si aplica, `404 WALLET_NOT_LINKED`). No borra el registro de
  `wallet_addresses`: la dirección sigue perteneciendo a la misma identidad.

## 5. Operaciones on-chain y sincronización (ABI final v1.0.0)

### Tipos de operación (`POST /api/v1/admin/elections/{election_id}/operations`)

| `operation_type` | Campos objetivo | Función ABI final | Rol on-chain requerido (`tx.from`) | Evento esperado | Efecto al confirmar |
|---|---|---|---|---|---|
| `REGISTRAR_ELECCION` | — | `createElection(electionId, name)` | `ADMIN_ELECTORAL` | `ElectionCreated` | `elections.chain_registered=true`; cache `Preparacion` si era null |
| `REGISTRAR_CEDULA` | `ballot_id` | `createBallot(electionId, ballotId, name, scope, jurisdictionId)` | `ADMIN_ELECTORAL` | `BallotCreated` | `ballots.chain_registered=true` |
| `REGISTRAR_LISTA` | `list_id` | `addOption(electionId, ballotId, optionId, name)` | `ADMIN_ELECTORAL` | `OptionAdded` | `lists.chain_registered=true` |
| `HABILITAR_PARTICIPANTE` | `participant_id` | `registerVoter(electionId, voterId, departmentId, chapterId)` | `ADMIN_ELECTORAL` | `VoterRegistered` | `roll.chain_registered=true`; todas las elegibilidades aplicables `HABILITADA` |
| `EMITIR_CREDENCIAL` | `participant_id` | `issueCredential(electionId, voterId, wallet)` | `CREDENTIAL_ISSUER` | `CredentialIssued` | `credential_status=EMITIDA`, `tokenId`, wallet |
| `REVOCAR_CREDENCIAL` | `participant_id` (+ `reason` opcional) | `revokeCredential(electionId, voterId)` | `CREDENTIAL_ISSUER` | `CredentialRevoked` | `credential_status=REVOCADA` |
| `ABRIR_ELECCION` | — | `openElection(electionId)` | `ADMIN_ELECTORAL` | `ElectionOpened` | `chain_status=Abierta` |
| `CERRAR_ELECCION` | — | `closeElection(electionId)` | `ADMIN_ELECTORAL` | `ElectionClosed` | `chain_status=Cerrada` |

Notas de mapeo (ABI v1.0.0):
- `REGISTRAR_CEDULA` envía `jurisdictionId`: `bytes32(0)` para cédula Nacional; para
  Departamental/Capítulo es `jurisdiction.chain_jurisdiction_id = keccak256(utf8(uuid de la
  jurisdicción))`. La jurisdicción se define en la **cédula**; las listas/opciones la heredan.
- `REGISTRAR_LISTA` = `addOption`: argumentos `(electionId, ballotId, optionId, name)`; el
  `optionId` es `lists.chain_list_id = keccak256(utf8(list.id))`. No envía número ni
  jurisdicción (son metadatos PostgreSQL). El campo `ballot_id` es opcional en la petición
  (el frontend lo envía junto con `list_id`); si se envía debe coincidir con la cédula real
  de la lista o responde `422 OPERATION_TARGET_INVALID`.
- Alias de códigos de capítulo: el backend acepta `LIMA_CENTRO`/`LIMA_NORTE`/`AREQUIPA_SUR`
  y los resuelve a los códigos canónicos del seed `CAP_LIMA_CENTRO`/`CAP_LIMA_NORTE`/
  `CAP_AREQUIPA_SUR` (coincidiendo con los placeholders del frontend).
- `HABILITAR_PARTICIPANTE` = `registerVoter`: requiere solo `participant_id`; `participantId`
  = `keccak256(utf8(colegiado.id))`; `departmentId`/`chapterId` = `chain_jurisdiction_id` del
  departamento/capítulo del colegiado. **No incluye billetera ni cédula**. El alta deja al
  votante habilitado (`enabled=true`) en el contrato. Las elegibilidades del padrón local
  existen solo para las cédulas aplicables a su jurisdicción (Nacional siempre; Departamental
  si coincide su departamento; Capítulo si coincide su capítulo).
- `EMITIR_CREDENCIAL` = `issueCredential`: exige que `registerVoter` esté confirmado en la
  proyección (`roll.chain_registered`) y billetera activa (`409 WALLET_REQUIRED`). El
  `tokenId` se toma del evento `CredentialIssued`. En Preparación se permite **reemitir tras
  revocar** (el contrato incrementa `issuanceCount`); con credencial activa → `409
  CREDENTIAL_ALREADY_ISSUED`.
- `REVOCAR_CREDENCIAL` = `revokeCredential`: permitido en Preparación y Abierta (en Cerrada →
  `409 ELECTION_LOCKED`); exige credencial `EMITIDA`.
- `ABRIR_ELECCION`: Precondiciones backend: estado en vivo `Preparacion`, sin operaciones
  `pending` en la elección (`409 PENDING_OPERATIONS_EXIST`), al menos una cédula con opciones
  y al menos un votante registrado en cadena en la proyección (`409 ELECTION_NOT_READY`). El
  contrato sigue siendo la autoridad final.
- El contrato también expone `setVoterEnabled`, `setVoterJurisdiction` y `replaceWallet`; el
  backend no genera operaciones para ellas en este MVP. Sus eventos sí se indexan si aparecen
  en logs del contrato.

### Creación (`201`; replay idempotente `200`)

1. Si `(election_id, idempotency_key)` ya existe: mismo `request_hash` → `200` con
   `idempotent_replay=true`; distinto → `409 IDEMPOTENCY_KEY_CONFLICT`.
2. Requiere cadena configurada y `eth_chainId == CHAIN_ID`; si no → `503 CHAIN_NOT_CONFIGURED`
   / `503 CHAIN_ID_MISMATCH` / `503 CHAIN_UNAVAILABLE`. La elección queda ligada al
   `chain_id` + `contract_address` vigentes al crearse (snapshot; si el entorno cambia, esas
   elecciones quedan inoperables con `503 CHAIN_CONFIGURATION_ERROR`).
3. Reglas de estado con la cadena como verdad:
   - `REGISTRAR_ELECCION`: solo si `chain_registered=false` y el estado cacheado no es
     `Abierta`/`Cerrada`. No consulta `getElectionState` (el contrato aún no conoce la elección).
   - Resto de operaciones exige `election.chain_registered=true` (`409 ELECTION_NOT_REGISTERED`).
     `REGISTRAR_CEDULA`, `REGISTRAR_LISTA`, `HABILITAR_PARTICIPANTE` y `EMITIR_CREDENCIAL`
     exigen estado en vivo `Preparacion` (`409 ELECTION_LOCKED`).
     `REVOCAR_CREDENCIAL` exige `Preparacion` o `Abierta`; en `Cerrada` → `409 ELECTION_LOCKED`.
   - `ABRIR_ELECCION`: estado en vivo `Preparacion` + precondiciones anteriores; si ya
     `Abierta` → `409 ELECTION_ALREADY_OPEN`.
   - `CERRAR_ELECCION`: estado en vivo `Abierta` (`409 ELECTION_NOT_OPEN` si no; `409
     ELECTION_ALREADY_CLOSED` si ya cerrada).
4. Validaciones de objetivo: cédula/lista no registradas aún; participante en padrón
   (`404 ROLL_ENTRY_NOT_FOUND`), no registrado aún (`409 ELIGIBILITY_ALREADY_ENABLED`);
   credencial en estado adecuado (`409 CREDENTIAL_ALREADY_ISSUED` / `CREDENTIAL_NOT_ISSUABLE` /
   `CREDENTIAL_NOT_ISSUED`). Campos faltantes o sobrantes → `422 OPERATION_TARGET_INVALID`
   (`HABILITAR_PARTICIPANTE` ya no acepta `ballot_id`).
5. No se permite otra operación `pending` del mismo tipo y objetivo (`409
   OPERATION_ALREADY_EXISTS`).
6. Se codifica el calldata con el ABI final (`call.function`, `call.signature`, `call.args`,
   `call.data`, `call.contract_address`, `call.chain_id`). La operación nace `pending`.
   Proyección local pendiente (nunca confirmada): `HABILITAR` → elegibilidades `PENDIENTE`;
   `EMITIR` → credencial `PENDIENTE`; `REVOCAR` → `REVOCACION_PENDIENTE`. El estado previo se
   guarda en `payload` para revertir si falla. Auditoría `OPERATION_CREATED`.
7. El backend no envía la transacción. El frontend debe hacer `eth_sendTransaction` con
   `{from: cuentaConRol, to: call.contract_address, data: call.data}` en la red `chain_id` y
   luego `POST /chain-operations/{id}/tx` con `{tx_hash}`.

### Adjuntar txHash (`POST /api/v1/chain-operations/{id}/tx`, ADMIN)

- Valida formato `0x` + 64 hex (`422`). `tx_hash` es único global entre operaciones
  (`409 OPERATION_TX_ALREADY_USED`). Solo se adjunta a operaciones `pending`; si ya es final:
  mismo hash → `200` idempotente, otro → `409 OPERATION_ALREADY_FINAL`; si ya tenía otro hash →
  `409 OPERATION_TX_ALREADY_SET`.
- Registra `OPERATION_TX_ATTACHED` y dispara una verificación inmediata (mejor esfuerzo). Si
  el recibo aún no existe, la respuesta sigue `pending` con `last_error_code="TX_NOT_FOUND"` y
  `next_retry_at`.

### Verificación (`verify_operation`, también `POST .../verify` fuerza intento)

Una operación pasa a `confirmed` **solo si se cumple todo** (en este orden):

1. `eth_chainId` del RPC coincide con `CHAIN_ID` y con el `chain_id` de la operación.
2. Existe recibo (`eth_getTransactionReceipt`) y su `transactionHash` coincide con el de la
   operación (si no → `failed TX_HASH_MISMATCH`).
3. `receipt.status == 1` (si 0 → `failed TX_REVERTED`).
4. `receipt.to` == `contract_address` de la operación (si no → `failed TX_TARGET_MISMATCH`).
5. `confirmaciones = bloque_actual − receipt.blockNumber + 1 ≥ required_confirmations` (si no,
   `pending` con `AWAITING_CONFIRMATIONS`).
6. Se decodifican los logs del contrato con el ABI final y existe el evento esperado con los
   identificadores esperados (`electionId`, `ballotId`, `optionId`, `voterId`, `wallet`,
   `jurisdictionId`, `departmentId`, `chapterId` según el payload). Si no → `failed
   EVENT_NOT_FOUND`.
7. `hasRole(rolRequerido, receipt.from) == true`: `CREDENTIAL_ISSUER` (`0x513397…a1c3`) para
   `issueCredential`/`revokeCredential`; `ADMIN_ELECTORAL` (`0x8769b4…fab4`) para el resto. Si
   no → `failed EMITTER_NOT_AUTHORIZED`.

Solo entonces, en la misma transacción: `status="confirmed"`, `tx_from`, `block_number`,
`block_hash`, `log_index`, `event_name`, `confirmed_at`; se aplica la proyección del efecto;
se insertan los eventos del recibo en `chain_events` (idempotente por `chain_id + tx_hash +
log_index`); se registra `OPERATION_CONFIRMED` (rol `SYSTEM`). Verificar una operación final
es idempotente (no duplica eventos ni auditoría).

### Fallos y reintentos

- Fallo determinista (`TX_HASH_MISMATCH`, `TX_REVERTED`, `TX_TARGET_MISMATCH`,
  `EVENT_NOT_FOUND`, `EMITTER_NOT_AUTHORIZED`) → `failed` inmediato; `failure_code`,
  `failed_at`; se revierte la proyección al estado previo y se audita `OPERATION_FAILED`.
- Error transitorio (`CHAIN_UNAVAILABLE`, `CHAIN_ID_MISMATCH`, `TX_NOT_FOUND`,
  `AWAITING_CONFIRMATIONS`, `TX_FROM_MISSING`, timeout) → `attempts += 1`,
  `next_retry_at = now + min(retry_max, retry_base × 2^(attempts−1))`. Al alcanzar
  `max_attempts` → `failed` con el último código y reversión de proyección.
- `POST /api/v1/chain-operations/{id}/retry` (ADMIN, solo `failed`): reinicia contadores,
  vuelve a `pending` y re-verifica el mismo `tx_hash`. No reenvía ni firma transacciones.
  `409 OPERATION_NOT_RETRIABLE` si no está `failed`.

### Worker de sincronización

- Embebido en la API si `CHAIN_SYNC_ENABLED=true` y `RUN_INLINE_WORKER=true` (lifespan).
- Alternativa: `RUN_INLINE_WORKER=false` y `python -m app.workers.chain_sync` (perfil
  `worker` en Compose).
- Cada `CHAIN_SYNC_INTERVAL_SECONDS`:
  1. Toma hasta 20 operaciones `pending` con `tx_hash`, `next_retry_at <= now` y
     `attempts < max_attempts` (`FOR UPDATE SKIP LOCKED` en PostgreSQL) y las verifica,
     confirmando cada una por separado.
  2. Refresca `elections.chain_status` / `chain_status_synced_at` de las elecciones
     registradas consultando `getElectionState` (fuente de verdad).
  3. Si `CHAIN_EVENT_SCAN_ENABLED=true`, escanea logs del contrato por elección desde
     `chain_index_state.last_indexed_block + 1` hasta `latest − (required_confirmations − 1)`
     y guarda la proyección (solo eventos de esa elección). El índice avanza aunque no haya
     eventos nuevos.

## 6. Resultados, auditoría y proyección de eventos

- `GET /api/v1/elections/{id}/results` (cualquier autenticado): lee en vivo
  `getElectionState`, `getBallotBlankVotes`, `getBallotTotalVotes` por cédula y
  `getOptionVotes` por opción; devuelve `authoritative: true`, `source: "smart_contract"`,
  `block_number`, `read_at`.
  - `409 ELECTION_NOT_REGISTERED`; `503 CHAIN_NOT_CONFIGURED` / `CHAIN_CONFIGURATION_ERROR` /
    `CHAIN_UNAVAILABLE` si no se puede leer. **Nunca** hay fallback a totales locales.
- `GET /api/v1/elections/{id}/status`: `getElectionState` en vivo; si el RPC falla y hay último
  estado cacheado, responde `200` con `source:"cache"`, `stale:true` y `warning`; si nunca se
  conoció estado → error de cadena. Para elecciones no registradas → `409
  ELECTION_NOT_REGISTERED` (o caché si existe).
- `GET /api/v1/elections/{id}/audit/events` (ADMIN/PERSONERO): proyección `chain_events`
  ordenada por bloque/log descendente; filtros `event_name`, `limit`, `offset`. Respuesta con
  `authoritative: false`, `source: "proyeccion_local_de_eventos_onchain"` y nota explícita.
  - Para `VoteCast` el `args` almacenado contiene **solo** `electionId`, `ballotId`,
    `optionId` y `es_blanco` (`optionId == bytes32(0)`). Se descartan `voterId` y cualquier
    wallet. No hay FK ni join con `users`/`colegiados`.
  - `chain_events` guarda `chain_id`, `contract_address`, `tx_hash`, `log_index`,
    `block_number`, `block_hash`, `event_name`, `election_chain_id`, `ballot_chain_id`,
    `list_chain_id` (contiene `optionId` en `OptionAdded`/`VoteCast`), `args`. Único por
    `(chain_id, tx_hash, log_index)`. Eventos indexados: `ElectionCreated`, `BallotCreated`,
    `OptionAdded`, `VoterRegistered`, `VoterEnabledChanged`, `VoterJurisdictionUpdated`,
    `CredentialIssued`, `CredentialRevoked`, `WalletReplaced`, `ElectionOpened`,
    `ElectionClosed`, `VoteCast`.
- `GET /api/v1/audit/log` (ADMIN/PERSONERO): bitácora administrativa (`audit_logs`) con
  filtros `action`, `entity_type`, `election_id`, `limit`, `offset`. El sanitizador
  (`audit_service.py`) **rechaza** claves que contengan `selection/seleccion/selected/select/
  vote/voto/sufragio/candidate/candidato/choice/opcion/password/secret/jwt/signature`, entre
  otros fragmentos; nunca registra contraseñas, tokens, firmas, IPs ni cuerpos de petición.

## 7. Datos semilla, migración y alineación con el escenario demo

- `backend/.env.example` (ejecución directa) y `deploy/.env.example` (Compose) documentan todas
  las variables sin secretos reales; el ABI final está en `backend/abi/VotoChainElection.json`.
  `ENVIRONMENT=production` exige `JWT_SECRET` propio ≥ 32 caracteres; el seed demo en
  producción exige claves explícitas.
- Seed demo (`python -m app.scripts.seed_demo`): replica los UUID públicos de
  `contracts/exports/demo-seed.json` (elección `e1000000-…-0001`, 3 cédulas `b0000000-…-0001..3`,
  7 opciones `0100…/0200…/0300…`, 6 votantes `f0000000-…-0001..6`, departamentos/capítulos con
  UUID `a000…`/`c000…`), con nombres, DNI ficticios `00000001..6`, CIP-DEMO-000X y contraseñas
  demo documentadas. No crea billeteras, credenciales, operaciones ni votos. El seed on-chain
  del Carril 3 sí precarga votos/credenciales para su demo; PostgreSQL **no replica esos
  votos** (el backend nunca almacena selecciones) y la proyección local se obtiene del flujo
  de operaciones confirmadas. Para la demo en vivo se recomienda partir de una red local
  desplegada sin `seed:local`, o tener en cuenta que los paneles de padrón/credencial reflejan
  lo confirmado por el backend mientras resultados/estado se leen siempre de la cadena.
- Migración `0001_initial`: 16 tablas (`jurisdictions`, `users`, `colegiados`, `elections`,
  `ballots`, `lists`, `candidates`, `roll_entries`, `eligibilities`, `wallet_addresses`,
  `wallet_links`, `wallet_challenges`, `chain_operations`, `chain_events`, `chain_index_state`,
  `audit_logs`), exactamente las de `Base.metadata`, más `alembic_version`.
  `jurisdictions.code` lleva `UNIQUE (code)` dentro del mismo `CREATE TABLE` para que
  PostgreSQL acepte la FK autorreferente `parent_code -> jurisdictions.code` en un volumen limpio
  (SQLite lo toleraba; corregido tras el E2E del Carril 1). Migración y seed validados contra
  PostgreSQL 16 real y Docker Compose completo.

## 8. Estado de integración y pendientes

1. **Carril 3 — blockchain (conciliado):** ABI final v1.0.0 copiado a
   `backend/abi/VotoChainElection.json`; operaciones, eventos, roles, vistas, dirección local
   (`0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`, chainId 31337) y UUID del seed alineados a
   `contracts/exports/` y a este documento. Si el contrato cambia de versión, actualizar ABI,
   `operation_service.py`/`sync_service.py`/`results_service.py`, pruebas y este anexo.
2. **Carril 1 — frontend:** implementado en `frontend/` (Angular + Conecta UI + MetaMask EIP-1193) y con evidencia E2E local contra Hardhat + backend/PostgreSQL; su `public/config.json` sigue en `temporary-demo` para `ng serve`, pero la imagen Docker genera `/config.json` en runtime (`APP_*`, por defecto `api`). Pendiente: prueba con la extensión MetaMask real y el despliegue en Dokploy.
3. **Infraestructura (validado localmente):** migración y seed probados contra PostgreSQL 16 real; `deploy/docker-compose.yml` levanta db + migrate + api + frontend y, a través de Nginx, responden `/api/v1/health`, login admin y `/elections`; `GET /config.json` se genera en runtime y el proxy `/api/` usa `API_UPSTREAM` con resolver Docker. El build de `deploy/frontend.Dockerfile` se validó con `NPM_TOKEN` real. No se desplegó en VPS/Dokploy ni testnet. Cualquier despliegue externo requiere autorización y secretos del
   propietario.
