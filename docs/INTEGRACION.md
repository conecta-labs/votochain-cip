# VotoChain CIP — Contrato de integración (Frontend · Backend · Blockchain)

> **Estado:** documento común conciliado entre carriles. La interfaz blockchain está en
> **v1.0.0** (congelada para el MVP) y publicada en `contracts/exports/`.
> Cualquier cambio de ABI, eventos, API o reglas debe notificarse a los tres carriles y reflejarse en
> este documento, [`openapi.yaml`](openapi.yaml), [`INTEGRACION_BACKEND.md`](INTEGRACION_BACKEND.md),
> [`INTEGRACION_BLOCKCHAIN.md`](INTEGRACION_BLOCKCHAIN.md) y `contracts/exports/`.

Documentos de referencia:

| Documento | Contenido |
|---|---|
| [`INTEGRACION.md`](INTEGRACION.md) | Este documento: acuerdos comunes de los tres carriles. |
| [`INTEGRACION_BLOCKCHAIN.md`](INTEGRACION_BLOCKCHAIN.md) | Anexo Carril 3: ABI final, tuplas, eventos, errores, MetaMask EIP-1193 (§1.1), conciliación con el baseline del backend (§12), testnet. |
| [`INTEGRACION_BACKEND.md`](INTEGRACION_BACKEND.md) | Anexo Carril 2: auth, vinculación de billetera, operaciones on-chain, sync y worker. |
| [`openapi.yaml`](openapi.yaml) | Esquema máquina-legible de la API FastAPI (`/api/v1`). |
| [`../contracts/README.md`](../contracts/README.md) | Operación local: deploy, seed, MetaMask 31337, cuentas de prueba, tests y limitaciones. |

---

## 0. Requisito obligatorio: MetaMask como única billetera/firmante (EIP-1193)

- **Única billetera/firmante del MVP:** MetaMask mediante EIP-1193 (`window.ethereum`). No se usan
  billeteras simuladas ni cuentas "demo" locales en Angular, ni claves privadas en Angular, backend o
  repositorio. El backend nunca pide ni recibe clave privada, frase semilla ni `eth_sign` arbitrario.
- **Operaciones que exigen MetaMask conectada y en la red correcta:** vincular billetera, firmar el
  challenge de un solo uso (`personal_sign` / EIP-191), votar (`castVote`), ejecutar acciones
  administrativas/de emisor (firma de transacciones con el calldata devuelto por el backend) y operar
  paneles autenticados. El portal informativo puede ser público con CTA **"Conectar MetaMask"**; si el
  docente exige conexión desde el inicio, aplicar el gate también antes de entrar al portal.
- **Secuencia mínima:**
  1. Detectar `window.ethereum`; si no existe, aviso claro y enlace de instalación
     (`https://metamask.io/download/`), sin ofrecer billeteras simuladas.
  2. `eth_requestAccounts` (manejar conexión rechazada `4001` y solicitud pendiente `-32002`).
  3. Consultar `eth_chainId`; si no coincide con la red configurada (local Hardhat `0x7a69` = 31337 o
     testnet por configuración), solicitar `wallet_switchEthereumChain` y, si responde `4902`,
     `wallet_addEthereumChain` con los datos de la red. Bloquear escrituras mientras la red sea
     incorrecta.
  4. Mostrar dirección y red activas; escuchar `accountsChanged`, `chainChanged` y desconexión
     (`disconnect`, `4900`/`4901`), invalidando firmas/formularios y recalculando rol/credencial.
  5. Firmar el challenge exacto con MetaMask (`personal_sign`, un solo uso, TTL corto) y enviarlo al
     backend (`POST /api/v1/wallet/verify`).
  6. Las transacciones se envían firmadas por MetaMask y se espera el **recibo real** antes de mostrar
     "confirmado"; para operaciones administrativas, el backend verifica recibo + evento + red +
     contrato + rol antes de marcarlas `confirmed`.
- **Manejo explícito de errores:** MetaMask no instalado, extensión bloqueada, conexión rechazada
  (`4001`), solicitud pendiente (`-32002`), red incorrecta/no agregada (`4902`), firma rechazada
  (`4001` / `ACTION_REJECTED`), cuenta cambiada, transacción pendiente/confirmada/fallida/reemplazada
  (`TRANSACTION_REPLACED` en ethers v6: speed-up o cancelación) o dropped/timeout, cuenta sin rol
  (`AccessControlUnauthorizedAccount`), cuenta sin credencial/deshabilitada/revocada
  (`NoCredentialForWallet`, `CredentialNotValid`, `VoterNotEnabled`), doble voto (`AlreadyVoted`),
  elección no abierta/cerrada (`ElectionNotOpen`), opción inválida (`OptionNotFound`).
- **Demo local:** las cuentas de prueba de Hardhat se importan en MetaMask como "Cuenta importada"
  usando las claves que imprime `npm run node`; son claves de prueba públicas **solo para la red local
  31337**, nunca se usan en testnet/mainnet ni en producción, no se versionan y Angular/backend no
  deben pedirlas ni almacenarlas. En testnet, claves y fondos de prueba los aporta el propietario
  directamente en MetaMask.
- **Detalle normativo completo (flujo, eventos, estados de transacción, tabla de errores, parámetros
  `wallet_addEthereumChain`):** [`INTEGRACION_BLOCKCHAIN.md`](INTEGRACION_BLOCKCHAIN.md) §1.1.

---

## 1. Convenciones generales

- **API base:** `/api/v1` (ej. `http://localhost:8080/api/v1` detrás del Nginx del frontend).
- **Formato de error único:**
  ```json
  {"error": {"code": "CODIGO_ESTABLE", "message": "texto legible", "details": null}}
  ```
- **Autenticación:** `Authorization: Bearer <access_token>` (JWT HS256 con `exp`, `iat`, `sub`,
  `role`, `type=access`, `jti`). El rol efectivo se lee de PostgreSQL en cada petición; el claim
  `role` del token es informativo y no otorga permisos por sí solo.
- **Roles:** `ADMIN_ELECTORAL`, `VOTANTE`, `PERSONERO` (personero/auditor). Sin otros roles.
- **CORS:** orígenes explícitos por `CORS_ORIGINS`; sin cookies, sin credenciales en CORS.
- **Sin secretos en repositorio:** ni claves privadas, ni mnemónicos, ni `.env` versionados. La cuenta
  `ADMIN_ELECTORAL` firma las transacciones administrativas con MetaMask; el emisor de credenciales
  (`CREDENTIAL_ISSUER_ROLE`) también firma con MetaMask (puede ser la misma cuenta en la demo local).
- **Sin voto en el backend:** el backend no recibe, almacena ni firma selecciones electorales; el voto
  lo envía la billetera del votante directamente al contrato.

---

## 2. Identificadores públicos y mapeo on-chain

| Entidad | ID público (PostgreSQL/API) | On-chain (`bytes32`) |
|---|---|---|
| Elección | UUIDv4 aleatorio (`elections.id`) | `electionId = keccak256(utf8(id))` |
| Cédula | UUIDv4 (`ballots.id`) | `ballotId = keccak256(utf8(id))` |
| Lista/opción | UUIDv4 (`lists.id`) | `optionId = keccak256(utf8(id))` |
| Participante | UUIDv4 = `colegiados.id` | `voterId = keccak256(utf8(id))` |
| Departamento / Capítulo | UUID o código público | `keccak256(utf8(uuid))` o `keccak256(utf8(codigo_publico))` de forma **consistente** entre cédula y votante |
| Voto en blanco | — (no es lista) | `bytes32(0)` (`0x00…00`, 32 bytes) |
| Jurisdicción Nacional | — | `bytes32(0)` solo como `jurisdictionId` de cédula Nacional |

- Regla general: `bytes32 = "0x" + keccak256(utf8(uuid_publico))` (UUID en minúsculas). Helpers:
  `contracts/scripts/lib/ids.js` (JS) y `backend/app/core/chain_ids.py` (Python).
- **Jurisdicciones:** el contrato solo compara igualdad entre `Ballot.jurisdictionId` y
  `Voter.departmentId` (Departamental) o `Voter.chapterId` (Capítulo). El backend que use
  `bytes32_from_jurisdiction_code` debe pasar **el mismo** bytes32 (keccak del código, p. ej. `LIMA`,
  `CAP_LIMA_CENTRO`) en `createBallot` y en `registerVoter`; `bytes32(0)` se usa únicamente como
  `jurisdictionId` de la cédula Nacional y nunca como `departmentId`/`chapterId` de un votante. El seed
  demo usa UUIDs hasheados. No mezclar reglas entre ambos lados.
- Nunca se envía a cadena DNI, nombre, correo, código CIP ni hash simple de ellos. Los DNI `0000000X`,
  nombres y jurisdicciones son ficticios. El SBT no tiene URI ni metadatos (`tokenURI` devuelve `""`).
- `scope` de cédula como `uint8`: `0 = Nacional`, `1 = Departamental`, `2 = Capitulo`.

---

## 3. Estados, fuente de verdad y sincronización

Estados de elección en el contrato (`uint8`): `Preparacion (0) → Abierta (1) → Cerrada (2)`, sin
retorno, sin reapertura y **sin estado `Proclamada`**. Transiciones: `openElection` (Preparación →
Abierta; exige ≥ 1 cédula, ≥ 1 votante registrado y ≥ 1 opción por cédula) y `closeElection` (Abierta →
Cerrada).

| Concepto | Fuente de verdad | Uso en PostgreSQL/API |
|---|---|---|
| Estado de elección | Contrato (`getElectionState(electionId)` → `uint8`) | `elections.chain_status` = caché de la última lectura; `GET .../status` devuelve `source:"chain"` o `source:"cache", stale:true` si el RPC falla |
| Registro/habilitación del votante | Contrato (`isVoterRegistered`, `isVoterEnabled`) | Proyección tras confirmar `VoterRegistered` / `VoterEnabledChanged` |
| Credencial / elegibilidad para votar | Contrato/SBT (`hasValidCredential`, `getCredential`, `canVote(electionId, wallet, ballotId)`) | `roll_entries.credential_status` y proyección de habilitación tras confirmar emisión/revocación |
| Conteo / resultados | Contrato (`getBallotTally`, `getOptionVotes`, `getBallotBlankVotes`, `getBallotTotalVotes`) | **No se almacenan**; `GET .../results` hace `eth_call` en vivo (503 si no hay cadena) |
| Metadatos, identidad, padrón (intención) | PostgreSQL | CRUD administrativo |
| Eventos de auditoría | Contrato (logs) | `chain_events` = proyección local **no autoritativa** con `tx_hash + log_index + block_number` |

Estados de sincronización de operaciones: `pending` → `confirmed` | `failed` (reintentos idempotentes
con backoff; ver `INTEGRACION_BACKEND.md`). Una operación solo se marca `confirmed` tras recibo con
`status == 1`, evento esperado del contrato correcto, `chainId` correcto, confirmaciones suficientes y
verificación de rol. Nunca mostrar habilitación, credencial, acción administrativa ni voto como
confirmados antes del recibo real.

---

## 4. Interfaz blockchain final (ABI v1.0.0, Carril 3)

### 4.1 Artefactos y dirección local

| Elemento | Valor |
|---|---|
| `VotoChainCredential` (SBT ERC-721 + ERC-5192) | `0x5FbDB2315678afecb367f032d93F642f64180aa3` (bloque 1) |
| `VotoChainElection` (proceso electoral) | `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` (bloque 2) |
| Red local | Hardhat `localhost`, chainId `31337` (`0x7a69`), RPC `http://127.0.0.1:8545` |
| ABI | `contracts/exports/abi/VotoChainElection.json`, `contracts/exports/abi/VotoChainCredential.json` (objetos con `.abi`) |
| Manifiesto | `contracts/exports/deployments/localhost.json` |
| Escenario demo | `contracts/exports/demo-seed.json` (UUID ↔ bytes32, cuentas, votos y resultados) |

Para el backend local: `CONTRACT_ADDRESS=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`,
`CONTRACT_ABI_PATH=../contracts/exports/abi/VotoChainElection.json` (relativo a `backend/` al ejecutar
desde ahí) o copiar el export a `backend/abi/`. `CHAIN_ADMIN_ROLE` vacío ya usa
`keccak256("ADMIN_ELECTORAL")`, que coincide con el contrato.

Roles on-chain (`AccessControl`):

| Rol | Hash | Uso |
|---|---|---|
| `DEFAULT_ADMIN_ROLE` | `0x00…00` | Administra roles; no ejecuta operaciones electorales |
| `ADMIN_ELECTORAL_ROLE` | `keccak256("ADMIN_ELECTORAL")` = `0x8769b4…fab4` | Configuración, padrón (Preparación), apertura y cierre |
| `CREDENTIAL_ISSUER_ROLE` | `keccak256("CREDENTIAL_ISSUER")` = `0x513397…a1c3` | Emisión, revocación y reemplazo de billetera |
| `MINTER_ROLE` (SBT) | `keccak256("MINTER_ROLE")` = `0x9f2df0…95a6` | Solo lo tiene `VotoChainElection` |

`VOTANTE` no es rol de escritura: solo puede llamar a `castVote` desde su billetera con padrón
habilitado y credencial SBT activa. `PERSONERO/AUDITOR` no requiere rol: todas las consultas son
públicas (`view`).

### 4.2 Operaciones de escritura

```solidity
// ADMIN_ELECTORAL_ROLE (configuracion/padron solo en Preparacion)
createElection(bytes32 electionId, string name)
createBallot(bytes32 electionId, bytes32 ballotId, string name, uint8 scope, bytes32 jurisdictionId)
addOption(bytes32 electionId, bytes32 ballotId, bytes32 optionId, string name)
registerVoter(bytes32 electionId, bytes32 voterId, bytes32 departmentId, bytes32 chapterId)
setVoterEnabled(bytes32 electionId, bytes32 voterId, bool enabled)
setVoterJurisdiction(bytes32 electionId, bytes32 voterId, bytes32 departmentId, bytes32 chapterId)
openElection(bytes32 electionId)
closeElection(bytes32 electionId)

// CREDENTIAL_ISSUER_ROLE
issueCredential(bytes32 electionId, bytes32 voterId, address wallet)   // solo Preparacion
revokeCredential(bytes32 electionId, bytes32 voterId)                  // Preparacion o Abierta
replaceWallet(bytes32 electionId, bytes32 voterId, address newWallet)  // solo Preparacion

// VOTANTE (msg.sender = billetera del votante; optionId = bytes32(0) => voto en blanco)
castVote(bytes32 electionId, bytes32 ballotId, bytes32 optionId)
```

### 4.3 Consultas públicas y eventos

Consultas principales (detalle de tuplas y todas las vistas en el anexo §7):

- `getElection(electionId)`, `getElectionState(electionId)`, `electionExists(electionId)`
- `getBallots(electionId)`, `getBallot(electionId, ballotId)`, `getOptions(electionId, ballotId)`,
  `getOption(electionId, ballotId, optionId)`, `getBallotTally(electionId, ballotId)`
- Vistas planas de salida única: `getOptionVotes(electionId, ballotId, optionId)`,
  `getBallotBlankVotes(electionId, ballotId)`, `getBallotTotalVotes(electionId, ballotId)`
- Padrón/credencial: `getVoter(electionId, voterId)`, `getVoterIds(electionId, offset, limit)`,
  `getCredential(electionId, voterId)`, `getVoterIdByWallet(electionId, wallet)`,
  `isVoterRegistered`, `isVoterEnabled`, `hasValidCredential`, `hasVoted`,
  `canVote(electionId, wallet, ballotId)`
- SBT: `locked(tokenId)`, `isValid`, `isValidFor`, `credentialOf`, `tokenIdFor`

Eventos de `VotoChainElection`: `ElectionCreated`, `BallotCreated`, `OptionAdded`, `VoterRegistered`,
`VoterEnabledChanged`, `VoterJurisdictionUpdated`, `CredentialIssued`, `CredentialRevoked`,
`WalletReplaced`, `ElectionOpened`, `ElectionClosed`, `VoteCast(electionId, ballotId, voterId, optionId)`.
Eventos del SBT: `Locked` (ERC-5192), `CredentialMinted`, `CredentialBurned`, `Transfer` (solo
mint/burn). Firmas completas, errores personalizados y tabla de mensajes: anexo §9–§10.

> **Privacidad:** `VoteCast` incluye `voterId` y `optionId`, y la transacción revela `msg.sender`
> (billetera). El voto EVM convencional **no es secreto ni anónimo**; los resultados parciales son
> visibles on-chain aunque la UI los oculte. No afirmar lo contrario en la demo.

### 4.4 Conciliación con el ABI provisional del backend (baseline Carril 2)

El backend fue implementado contra un ABI provisional (`backend/abi/VotoChainElectoral.json`,
`"status": "baseline-propuesta-carril-2"`, nombres en español). **El ABI definitivo es el de
`contracts/exports/abi/`**; el backend debe adaptar `client.py`, `operation_service.py`,
`sync_service.py`, `results_service.py`, `.env.example` y su ABI. Mapeo resumido (detalle en anexo §12):

| Provisional (backend) | Definitivo (contrato) |
|---|---|
| `registrarEleccion(electionId, nombre)` | `createElection(electionId, name)` |
| `registrarCedula(electionId, ballotId, titulo, scope)` | `createBallot(electionId, ballotId, name, scope, jurisdictionId)` |
| `registrarLista(electionId, ballotId, listId, nombre, numero, jurisdictionId)` | `addOption(electionId, ballotId, optionId, name)` (sin `numero`/`jurisdictionId`; la jurisdicción vive en la cédula) |
| `habilitarParticipante(electionId, ballotId, participantId, wallet, jurisdictionId)` | `registerVoter(electionId, voterId, departmentId, chapterId)` (ADMIN) + `issueCredential(electionId, voterId, wallet)` (ISSUER); sin habilitación por cédula |
| `emitirCredencial(electionId, participantId, wallet)` | `issueCredential(electionId, voterId, wallet)` |
| `revocarCredencial(electionId, participantId)` | `revokeCredential(electionId, voterId)` |
| — | `replaceWallet(electionId, voterId, newWallet)` (solo Preparación), `setVoterEnabled`, `setVoterJurisdiction` |
| `abrirEleccion` / `cerrarEleccion` | `openElection` / `closeElection` |
| `estadoEleccion(electionId)` | `getElectionState(electionId)` |
| `estaHabilitado(electionId, ballotId, participantId)` | `canVote(electionId, wallet, ballotId)` (o `isVoterEnabled` + `hasValidCredential`) |
| `credencialValida(electionId, participantId)` | `hasValidCredential(electionId, voterId)` |
| `conteoPorLista(electionId, ballotId, listId)` | `getOptionVotes(electionId, ballotId, optionId)` |
| `conteoEnBlanco` / `totalVotosCedula` | `getBallotBlankVotes` / `getBallotTotalVotes` |

Eventos provisionales → finales: `EleccionRegistrada` → `ElectionCreated`; `CedulaRegistrada` →
`BallotCreated`; `ListaRegistrada` → `OptionAdded`; `ParticipanteHabilitado` → `VoterRegistered`
(+ `CredentialIssued`); `CredencialEmitida` → `CredentialIssued`; `CredencialRevocada` →
`CredentialRevoked`; `EleccionAbierta` → `ElectionOpened`; `EleccionCerrada` → `ElectionClosed`;
`VotoEmitido` → `VoteCast` (sin `wallet`; `tx.from` es la billetera). Nuevos: `WalletReplaced`,
`VoterEnabledChanged`, `VoterJurisdictionUpdated`.

Checklist de cambios del backend: anexo [`INTEGRACION_BLOCKCHAIN.md`](INTEGRACION_BLOCKCHAIN.md) §12.3.

---

## 5. Flujos de extremo a extremo

1. **Login** (`POST /api/v1/auth/login`) → JWT; `GET /api/v1/auth/me` devuelve usuario, colegiado y
   billetera activa. El acceso a paneles autenticados exige MetaMask conectada según el gate definido
   en §0.
2. **Vinculación de billetera** (VOTANTE u otro usuario autenticado): el frontend conecta MetaMask y
   envía la dirección a `POST /api/v1/wallet/challenge` → `message`; MetaMask firma con
   `personal_sign(message, address)` (EIP-191, mensaje exacto); `POST /api/v1/wallet/verify` con
   `{challenge_id, address, signature}` → vínculo activo. Desafío de un solo uso, TTL 300 s por
   defecto. Una dirección pertenece a una sola identidad; el reemplazo de billetera en backend se
   bloquea si hay una elección `Abierta` en cadena o si la identidad ya tiene elegibilidad/credencial
   on-chain o pendiente (recuperación fuera del MVP). Detalle en `INTEGRACION_BACKEND.md` §4.
3. **Metadatos (ADMIN)**: crear elección, 3 cédulas, listas/candidatos, incluir participantes en el
   padrón (`POST /admin/elections/{id}/roll`). Esta capa es PostgreSQL; todavía no toca la cadena.
4. **Operaciones on-chain**: `POST /admin/elections/{id}/operations` → `pending` + `call`
   (`to`, `data`, `function`, `args`, `signature`). El frontend envía la transacción con MetaMask desde
   la cuenta autorizada (`signer.sendTransaction({ to: call.contract_address, data: call.data })`) y
   adjunta el `txHash` real en `POST /chain-operations/{id}/tx`. La API/worker verifica recibo +
   evento + chainId + contrato + `hasRole(CHAIN_ADMIN_ROLE, tx.from)` (y para credenciales, el rol
   emisor correspondiente) y recién entonces marca `confirmed` y actualiza la proyección. En el ABI
   final, registrar un votante y emitir su credencial son dos operaciones: `registerVoter` (firmada por
   `ADMIN_ELECTORAL_ROLE`) e `issueCredential` (firmada por `CREDENTIAL_ISSUER_ROLE`; en la demo local
   la cuenta #0 tiene ambos roles). `wallet` ya no forma parte del registro de votante.
5. **Apertura**: operación `ABRIR_ELECCION` → `openElection` (sin operaciones `pending`; exige cédulas
   con opciones y votantes registrados). Con la elección `Abierta` se bloquean en el contrato los
   cambios de configuración, padrón, emisión y reemplazo de billetera; solo se permite revocar
   credenciales y votar.
6. **Votación (fuera del backend)**: el votante conecta MetaMask en el frontend y, por cada cédula que
   le aplica, envía `castVote(electionId, ballotId, optionId)` directamente al contrato
   (`optionId = bytes32(0)` para blanco). El frontend espera el recibo real y muestra el hash; el
   backend nunca ve ni almacena la selección. Un voto por elector y cédula; revocar/reemitir o
   reemplazar billetera en Preparación no permite doble voto.
7. **Resultados y auditoría**: `GET /elections/{id}/results` lee el contrato en vivo; el frontend
   también puede consultar `getBallotTally`/vistas planas directo al contrato. **Auditoría:**
   `GET /elections/{id}/audit/events` y `GET /audit/log` (ADMIN/PERSONERO). Los eventos del contrato
   son públicos y no autoritativos hasta verificar red/contrato/`txHash + logIndex`.
8. **Cierre**: operación `CERRAR_ELECCION` → `closeElection`; luego el contrato rechaza votos nuevos y
   revocaciones. Los resultados siguen leyéndose del contrato.

---

## 6. Variables de entorno y configuración compartida

Definidas en `backend/.env.example`, `deploy/.env.example` y `contracts/.env.example` (sin secretos
reales). Para el frontend, los datos de cadena necesarios para MetaMask (agregar/cambiar red, leer y
enviar transacciones directas al contrato, votar) deben venir por configuración de entorno/artefacto
(`chainId`, RPC URL, direcciones de `VotoChainElection` y `VotoChainCredential`, ABI exportado); no
deben contener claves privadas.

| Dato | Backend (`CHAIN_*`) | Frontend (config/entorno) | Contrato/Hardhat |
|---|---|---|---|
| Red | `CHAIN_ID=31337` local | `chainId` MetaMask `/ config` (`0x7a69`) | `chainId` de despliegue |
| RPC | `CHAIN_RPC_URL` | RPC para `wallet_addEthereumChain` | `http://127.0.0.1:8545` local |
| Contrato electoral | `CONTRACT_ADDRESS=0xe7f1…0512` | dirección de `VotoChainElection` | `exports/deployments/<red>.json` |
| Contrato credencial | — | dirección de `VotoChainCredential` | `exports/deployments/<red>.json` |
| Rol admin | `CHAIN_ADMIN_ROLE` (vacío ⇒ `keccak256("ADMIN_ELECTORAL")`) | cuenta autorizada en MetaMask | `ADMIN_ELECTORAL_ROLE` |
| ABI | `CONTRACT_ABI_PATH=../contracts/exports/abi/VotoChainElection.json` | `contracts/exports/abi/*.json` (`.abi`) | `contracts/artifacts/...` / `exports/abi/` |
| Escenario demo | seed PostgreSQL alineado a `contracts/exports/demo-seed.json` | UUIDs/IDs desde API y cadena | `exports/demo-seed.json` |

**Testnet (preparado, no desplegado):** variables en `contracts/.env.example`
(`TESTNET_RPC_URL`, `TESTNET_CHAIN_ID`, `TESTNET_DEPLOYER_PRIVATE_KEY`,
`ADMIN_ELECTORAL_ADDRESS`, `CREDENTIAL_ISSUER_ADDRESS`, `SEED_VOTER_PRIVATE_KEYS`) y guarda
`CONFIRM_TESTNET_DEPLOY=I_UNDERSTAND_DEPLOY_TO_TESTNET`. Solo en `.env` local ignorado por git; nunca
en el repositorio. El despliegue real en VPS/testnet queda condicionado a dominio, acceso y
autorización del propietario.

---

## 7. Estado de conciliación y pendientes

Resuelto por Carril 3:

- ABI final v1.0.0, addr local, chainId, hashes de rol, manifiesto, seed demo y tests publicados en
  `contracts/exports/` y `contracts/` (commit `445159f`, `origin/main`).
- Contrato con roles separados, estados `Preparacion/Abierta/Cerrada`, SBT ERC-5192, voto único por
  `(electionId, voterId, ballotId)`, voto en blanco, ventanas de cambios, eventos y errores.
- Requisito MetaMask EIP-1193 documentado en §0 y en `INTEGRACION_BLOCKCHAIN.md` §1.1.

Pendiente de otros carriles (sin cambios de Carril 3 en `backend/`, `frontend/` ni `deploy/`):

1. **Carril 2 (backend):** adaptar su ABI/cargador, `operation_service.py`, `sync_service.py`,
   `results_service.py` y `.env.example` al ABI final v1.0.0 (mapeo en §4.4 y anexo §12). Mantener
   `wallet` fuera del registro de votante; modelar `registerVoter` + `issueCredential`; usar
   `getElectionState` y las vistas planas; conservar la política de no almacenar selecciones.
2. **Carril 1 (frontend Angular):** implementar el gate y flujo MetaMask EIP-1193 completo (§0 y anexo
   §1.1), consumir `contracts/exports/abi/*.json` (`.abi`) y el manifiesto local, enviar `call.data`
   con MetaMask para operaciones administrativas y `castVote` directo para votar, manejar receipt
   real/estados de transacción/errores personalizados, y no usar billeteras simuladas ni claves.
3. **Integración final:** alinear seeds PostgreSQL/UI con `contracts/exports/demo-seed.json` o con los
   UUID que defina el equipo, manteniendo la regla de jurisdicciones consistente; validar el flujo
   completo de `INTEGRACION_BACKEND.md` §8 con MetaMask.
4. **Despliegue externo:** testnet/VPS solo con autorización del propietario y secretos en `.env`
   local; no hay claves privadas ni despliegues externos en el repositorio.
