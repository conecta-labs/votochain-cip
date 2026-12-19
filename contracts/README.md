# VotoChain CIP — Contratos (Carril 3: Solidity + Hardhat)

Núcleo electoral verificable del MVP académico **VotoChain CIP** (Colegio de Ingenieros del Perú — datos
ficticios). Implementa credencial electoral intransferible (Soulbound Token ERC-721 + ERC-5192),
configuración de elección/cédulas/listas, padrón con ventana de cambios, emisión/revocación/reemplazo
de billetera, apertura/cierre, voto único por elector y cédula (incluido voto en blanco), conteo y
consultas públicas de auditoría.

> **Interfaz v1.0.0** congelada para el MVP. Contrato común de integración:
> [`../docs/INTEGRACION.md`](../docs/INTEGRACION.md); anexo técnico del contrato y requisito MetaMask
> EIP-1193: [`../docs/INTEGRACION_BLOCKCHAIN.md`](../docs/INTEGRACION_BLOCKCHAIN.md).
> Estado: compilado, desplegado y probado **solo en local (Hardhat 31337)**. **No** se desplegó en
> testnet ni VPS. No se modificaron `frontend/`, `backend/` ni `deploy/`.
> **MetaMask es la única billetera/firmante del MVP** (EIP-1193, `window.ethereum`); ver §3.

---

## 1. Contratos y archivos

```text
contracts/
├── contracts/
│   ├── interfaces/
│   │   └── IERC5192.sol              # Interfaz ERC-5192 (locked, Locked/Unlocked)
│   ├── VotoChainCredential.sol       # SBT ERC-721 + ERC-5192 + AccessControl (MINTER_ROLE)
│   └── VotoChainElection.sol         # Proceso electoral, padrón, credenciales, voto y escrutinio
├── scripts/
│   ├── demo-scenario.js              # UUIDs, listas, votantes y votos demo reproducibles
│   ├── deploy.js                     # Despliegue + roles + manifiesto + export ABI
│   ├── seed.js                       # Escenario demo (3 cédulas, 6 votantes, credenciales, votos)
│   ├── export.js                     # Exporta ABI a exports/abi/
│   └── lib/{ids.js, export-abis.js}
├── test/
│   ├── VotoChainCredential.test.js   # 5 tests SBT / ERC-5192
│   ├── VotoChainElection.test.js     # 36 tests de reglas electorales
│   ├── Exports.test.js               # 6 tests de ABI, manifiesto y seed
│   └── helpers.js
├── exports/
│   ├── abi/VotoChainElection.json    # ABI + bytecode (formato { contractName, abi, ... })
│   ├── abi/VotoChainCredential.json
│   ├── deployments/localhost.json    # chainId 31337, direcciones, bloque, tx, roles
│   └── demo-seed.json                # UUIDs ↔ bytes32, cuentas, votos y resultados del seed
├── hardhat.config.js
├── package.json
├── .env.example                      # Variables para testnet (sin secretos reales)
└── .gitignore
```

Dependencias: `hardhat@2.x`, `@nomicfoundation/hardhat-toolbox` (ethers v6 + Chai), `@openzeppelin/contracts@5.7`
(`ERC721`, `AccessControl`, `ERC165`). Solidity `0.8.28`, optimizador 200 runs, EVM **Cancun**
(OpenZeppelin 5.7 usa `MCOPY`). Tamaños desplegados: `VotoChainCredential` 5,491 bytes;
`VotoChainElection` 17,489 bytes (límite EIP-170: 24,576).

### Por qué dos contratos

- `VotoChainCredential`: token ERC-721 intransferible (override de `_update` bloquea transferencias y
  `approve`/`setApprovalForAll` revierten), interfaz ERC-5192 (`locked` siempre `true`, evento `Locked`
  al acuñar), `tokenURI` vacío (sin PII), quema/revocación y reacuñación con `tokenId` determinista.
- `VotoChainElection`: lógica electoral; es el **único** `MINTER_ROLE` del SBT en el despliegue. Los
  emisores autorizados pasan por `issueCredential` / `revokeCredential` / `replaceWallet`, de modo que
  registro de credencial, token y padrón no se desincronizan. Separa `ADMIN_ELECTORAL_ROLE` de
  `CREDENTIAL_ISSUER_ROLE`.

---

## 2. Inicio rápido (local, sin claves ni secretos)

Requisitos: Node.js 18+ (probado con 24) y npm. No se necesitan fondos ni claves privadas: Hardhat usa
cuentas de prueba deterministas solo para `chainId 31337`.

```powershell
cd contracts
npm install
npm run compile
npm test
```

Levantar la demo local (tres terminales o dos pasos):

```powershell
# Terminal 1 (dejar corriendo): nodo Hardhat en http://127.0.0.1:8545, chainId 31337
npm run node

# Terminal 2: desplegar + sembrar escenario demo
npm run deploy:local
npm run seed:local
# o en un solo comando: npm run demo:local
```

Cada vez que se reinicia el nodo hay que repetir `deploy:local` y `seed:local` (el nodo es en memoria).
Las direcciones locales son deterministas en un nodo nuevo.

### Direcciones locales publicadas

| Contrato | Dirección | Bloque de despliegue |
|---|---|---|
| `VotoChainCredential` | `0x5FbDB2315678afecb367f032d93F642f64180aa3` | 1 |
| `VotoChainElection` | `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` | 2 |

Manifiesto completo (chainId, tx hashes, roles, role holders): `exports/deployments/localhost.json`.
ABI: `exports/abi/VotoChainElection.json` y `exports/abi/VotoChainCredential.json` (objetos JSON con
`.abi`). Escenario demo: `exports/demo-seed.json`.

---

## 3. MetaMask (EIP-1193) — única billetera/firmante del MVP

Requisito obligatorio de la aplicación: Angular usa **MetaMask como única billetera/firmante** mediante
EIP-1193 (`window.ethereum`). No se usan billeteras simuladas ni claves privadas en Angular, backend
ni en el repositorio. Los scripts de `contracts/` usan las cuentas de prueba de Hardhat solo como
herramienta local de despliegue/seed; el flujo de la app (vincular billetera, firmar challenge, votar,
acciones administrativas y paneles autenticados) siempre pasa por MetaMask conectada a la red correcta.
La especificación completa de secuencia, eventos y errores está en
[`../docs/INTEGRACION_BLOCKCHAIN.md`](../docs/INTEGRACION_BLOCKCHAIN.md) §1.1 y
[`../docs/INTEGRACION.md`](../docs/INTEGRACION.md).

Resumen de integración para el frontend/backend:

- Detectar `window.ethereum`; si no existe, aviso claro + enlace de instalación
  (`https://metamask.io/download/`), sin alternativa simulada.
- `eth_requestAccounts` → consultar `eth_chainId` → si no coincide con `0x7a69` (31337), solicitar
  `wallet_switchEthereumChain` y, si responde `4902`, `wallet_addEthereumChain` con los datos de la red
  local (ver más abajo) o de la testnet configurada. Mostrar dirección y red activas.
- Escuchar `accountsChanged`, `chainChanged` y `disconnect`; invalidar firmas/formularios y recalcular
  rol/credencial al cambiar de cuenta o red.
- Firmar el challenge de un solo uso con `personal_sign` (nunca `eth_sign`) y enviar la firma al
  backend; las transacciones administrativas las firma la cuenta autorizada en MetaMask con el
  `call.data` del backend; el voto lo envía directamente la billetera del votante con `castVote`.
- Esperar siempre el **recibo real** (`receipt.status === 1` + evento/red/contrato correctos) antes de
  mostrar "confirmado". Manejar `pending`, `confirmed`, `failed`, `replaced`/cancelada
  (`TRANSACTION_REPLACED` en ethers v6) y timeout/dropped.
- Manejar errores: MetaMask no instalado, extensión bloqueada, conexión rechazada (`4001`), solicitud
  pendiente (`-32002`), red no agregada (`4902`), firma rechazada (`4001`/`ACTION_REJECTED`), cuenta
  cambiada, red incorrecta, cuenta sin rol (`hasRole` falso / `AccessControlUnauthorizedAccount`) o sin
  credencial (`NoCredentialForWallet`, `CredentialNotValid`, `VoterNotEnabled`), doble voto
  (`AlreadyVoted`), elección no abierta/cerrada (`ElectionNotOpen`), opción inválida (`OptionNotFound`).

### Conexión manual de MetaMask a Hardhat local

1. En MetaMask: **Redes → Agregar red → Agregar red manualmente**.
   - Nombre: `VotoChain Local (Hardhat)`
   - URL de RPC: `http://127.0.0.1:8545`
   - ID de cadena: `31337` (hex `0x7a69`)
   - Símbolo: `ETH`
   - URL del explorador: dejar vacío
2. Importar cuentas de prueba: al ejecutar `npm run node`, Hardhat imprime las cuentas #0..#19 con sus
   claves privadas. Son claves de prueba **públicas y solo para la red local 31337**; nunca se usan en
   testnet/mainnet ni en producción, no se versionan y Angular/backend no deben pedirlas ni
   almacenarlas. Importar en MetaMask ("Cuenta importada") la #0 (admin/emisor) y/o las #1..#6
   (votantes) según se necesite.
3. Si se reinicia el nodo (o la cuenta admin ya envió transacciones antes), en MetaMask:
   **Configuración → Avanzado → Borrar actividad de la cuenta** para limpiar nonces locales. Las
   direcciones de contrato solo son válidas tras `npm run deploy:local` en el nodo actual.

En testnet, las claves/fondos de prueba los aporta el propietario directamente en MetaMask; nunca se
escriben en el repositorio ni en Angular/backend.

### Cuentas de prueba (Hardhat por defecto)

| Cuenta | Dirección | Rol / uso en la demo | Habilitado / credencial | Votos precargados por el seed |
|---|---|---|---|---|
| #0 | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | Despliegue + `DEFAULT_ADMIN_ROLE` + `ADMIN_ELECTORAL_ROLE` + `CREDENTIAL_ISSUER_ROLE` | — | — |
| #1 | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | Votante 1 — Lima / Lima Centro | Sí / activa | Ninguno → ideal para demo en vivo (3 cédulas) |
| #2 | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | Votante 2 — Lima / Lima Centro | Sí / activa | Nacional L1, Departamental L1, Capítulo L2 |
| #3 | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | Votante 3 — Lima / Lima Norte | Sí / activa | Nacional L2, Departamental blanco (no le aplica Capítulo) |
| #4 | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | Votante 4 — Arequipa / Arequipa Sur | Sí / activa | Nacional blanco (solo le aplica Nacional) |
| #5 | `0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc` | Votante 5 — Lima / Lima Centro | **No** / activa | Ninguno → `VoterNotEnabled` al intentar votar |
| #6 | `0x976EA74026E726554dB657fA54763abd0C3a0aa9` | Votante 6 — Arequipa / Arequipa Sur | Sí / **sin credencial** | Ninguno → `NoCredentialForWallet` al intentar votar |

- Cualquier cuenta sin rol (p. ej. #7 `0x14dC79964da2C08b23698B3D3cc7Ca32193d9955`) sirve como
  personero/auditor para consultas públicas (no puede escribir).
- En la demo local la cuenta #0 concentra los roles operativos para simplificar MetaMask; el contrato
  permite separarlos y los tests verifican que `ADMIN_ELECTORAL` no puede emitir/revocar sin
  `CREDENTIAL_ISSUER_ROLE` y viceversa.

---

## 4. Escenario demo (`npm run seed:local`)

Elección **"Elecciones Generales CIP 2026 (Demo)"** — UUID `e1000000-0000-4000-8000-000000000001`
(`electionId = 0x8583f4982775fe4f6e6f37da08b1d6d402381f6d160e42e16ba5419ea8dced6f`). Queda **Abierta**.

| Cédula | UUID | Ámbito | Jurisdicción | Listas (ficticias) |
|---|---|---|---|---|
| Consejo Nacional | `b0000000-0000-4000-8000-000000000001` | Nacional (0) | `bytes32(0)` | Lista 1 - Ingeniería Digital · Lista 2 - Renovación Gremial · Lista 3 - Unidad Colegiada |
| Consejo Departamental - Lima | `b0000000-0000-4000-8000-000000000002` | Departamental (1) | Departamento Lima (`a0000000-...-0001`) | Lista 1 - Lima Integra · Lista 2 - Lima Progresa |
| Capítulo - Lima Centro | `b0000000-0000-4000-8000-000000000003` | Capítulo (2) | Capítulo Lima Centro (`c0000000-...-0001`) | Lista 1 - Centro Unido · Lista 2 - Centro Técnico |

Jurisdicciones demo: departamentos Lima y Arequipa; capítulos Lima Centro, Lima Norte y Arequipa Sur.
Cada cédula admite voto en blanco (`bytes32(0)`).

Resultados tras el seed (6 votos precargados; verificados on-chain en `exports/demo-seed.json`):

| Cédula | Total | Blanco | Lista 1 | Lista 2 | Lista 3 |
|---|---|---|---|---|---|
| Nacional | 3 | 1 | 1 | 1 | 0 |
| Departamental Lima | 2 | 1 | 1 | 0 | — |
| Capítulo Lima Centro | 1 | 0 | 0 | 1 | — |

- Total general: 6 votos. La cuenta #1 (votante 1) no tiene votos previos: puede votar las 3 cédulas,
  reintentar doble voto (rechazado con `AlreadyVoted`), etc.
- `SEED_SKIP_VOTES=1 npm run seed:local` crea el escenario sin votos precargados (todo en cero).
- `exports/demo-seed.json` publica UUID ↔ bytes32, billeteras, credenciales (`tokenId`), votos con
  `txHash` y resultados, para alinear los seeds de PostgreSQL/Angular con la cadena.
- El seed falla si la elección ya existe (p. ej. si se ejecuta dos veces sin reiniciar/redesplegar).

---

## 5. Reglas implementadas

### Roles (`AccessControl`)

| Rol | Hash | Operaciones |
|---|---|---|
| `DEFAULT_ADMIN_ROLE` | `0x00...00` | `grantRole` / `revokeRole` / `renounceRole` en ambos contratos. No ejecuta operaciones electorales. |
| `ADMIN_ELECTORAL_ROLE` | `keccak256("ADMIN_ELECTORAL")` | `createElection`, `createBallot`, `addOption`, `registerVoter`, `setVoterEnabled`, `setVoterJurisdiction` (solo Preparación); `openElection`, `closeElection`. |
| `CREDENTIAL_ISSUER_ROLE` | `keccak256("CREDENTIAL_ISSUER")` | `issueCredential`, `revokeCredential`, `replaceWallet`. |
| `MINTER_ROLE` (SBT) | `keccak256("MINTER_ROLE")` | Solo `VotoChainElection` (asignado por `deploy.js`). |

- `VOTANTE`: sin rol on-chain; única escritura posible `castVote` desde su billetera con credencial activa
  y padrón habilitado. No puede configurar nada.
- `PERSONERO/AUDITOR`: sin rol; todas las consultas (`view`) son públicas. No hay escritura para auditor.

### Estados

`Preparacion (0) → Abierta (1) → Cerrada (2)`. Sin `Proclamada`. No se reabre una elección cerrada.
`openElection` exige ≥ 1 cédula, ≥ 1 votante registrado y ≥ 1 opción por cédula.

| Operación | Preparacion | Abierta | Cerrada |
|---|---|---|---|
| Configurar elección/cédula/opciones, padrón (`registerVoter`, `setVoterEnabled`, `setVoterJurisdiction`) | Sí | No | No |
| Emitir credencial (`issueCredential`) y reemplazar billetera (`replaceWallet`) | Sí | No | No |
| Revocar credencial (`revokeCredential`) | Sí | Sí | No |
| Abrir / cerrar | Abrir | Cerrar | — |
| Votar (`castVote`) | No | Sí | No |

### Decisión de reemplazo de billetera y revocación

- **Emisión y reemplazo de billetera solo en Preparación.** `replaceWallet` quema el SBT anterior y
  acuña uno nuevo con el mismo `tokenId` en la nueva billetera (`issuanceCount++`), limpiando el vínculo
  de la billetera anterior. En Abierta/Cerrada está bloqueado para impedir sustitución durante la
  votación.
- **Revocación permitida en Preparación y Abierta; prohibida en Cerrada.** Quema el SBT y limpia el
  vínculo billetera→votante. No borra `hasVoted` ni votos ya emitidos. Si se revoca en Abierta, no se
  puede reemitir ni reemplazar billetera hasta Preparación (a la que ya no se vuelve), por lo que esa
  identidad no puede emitir más votos en la elección.
- **Sin recuperación durante la votación**: si se pierde la billetera en Abierta/Cerrada no hay
  reemplazo en este MVP (limitación explícita).
- **Identidad estable**: el voto se registra por `(electionId, voterId, ballotId)`, nunca por
  `tokenId` ni billetera. Revocar/reemitir/reemplazar en Preparación no permite doble voto; los tests lo
  comprueban (incluida reemisión tras revocación y doble reemplazo).
- **Deshabilitar votante** (solo Preparación) no revoca la credencial; el voto exige habilitación **y**
  credencial activa.

### Validaciones del voto (`castVote(electionId, ballotId, optionId)`)

1. Elección existe y está `Abierta` (`ElectionNotFound` / `ElectionNotOpen`).
2. Cédula existe (`BallotNotFound`).
3. `msg.sender` tiene credencial activa vía `wallet → voterId` (`NoCredentialForWallet`).
4. Votante habilitado (`VoterNotEnabled`).
5. Registro de credencial activo, billetera coincide y el SBT confirma `isValidFor(tokenId, wallet)`
   (`CredentialNotValid`).
6. No haber votado ya en esa cédula (`AlreadyVoted`).
7. Jurisdicción: Nacional universal; Departamental por `departmentId`; Capítulo por `chapterId`
   (`VoterNotInJurisdiction`).
8. `optionId == 0` (blanco) o `optionId` existe en la cédula (`OptionNotFound`).

Límites: `MAX_BALLOTS_PER_ELECTION = 16`, `MAX_OPTIONS_PER_BALLOT = 64`, `MAX_NAME_LENGTH = 96` bytes,
`MAX_PAGE_SIZE = 100`. IDs `bytes32(0)` prohibidos salvo blanco/jurisdicción nacional. No hay bucles sin
cota (apertura ≤ 16 cédulas; consultas de resultados ≤ 64 opciones; padrón paginado).

### Eventos de auditoría (sin PII)

`VotoChainElection`: `ElectionCreated`, `BallotCreated`, `OptionAdded`, `VoterRegistered`,
`VoterEnabledChanged`, `VoterJurisdictionUpdated`, `CredentialIssued`, `CredentialRevoked`,
`WalletReplaced`, `ElectionOpened`, `ElectionClosed`, `VoteCast`.
`VotoChainCredential`: `Locked` (ERC-5192), `CredentialMinted`, `CredentialBurned`, `Transfer`
(solo mint/burn), `Unlocked` (declarado, nunca emitido), eventos ERC-721 de aprobación (nunca emitidos) y
eventos de `AccessControl`.

Firmas completas, parámetros, errores personalizados y recetas de lectura: `../docs/INTEGRACION.md`.

---

## 6. Scripts y exportaciones

| Comando | Qué hace |
|---|---|
| `npm run compile` | Compila contratos (`hardhat compile`). |
| `npm test` | Ejecuta los 47 tests (Hardhat + Chai). |
| `npm run node` | Nodo Hardhat local `127.0.0.1:8545`, chainId `31337`. |
| `npm run export` | Regenera `exports/abi/*.json` desde los artefactos. |
| `npm run deploy:local` | Despliega SBT y proceso; asigna `MINTER_ROLE` al proceso, `ADMIN_ELECTORAL_ROLE` y `CREDENTIAL_ISSUER_ROLE`; exporta ABI y escribe `exports/deployments/localhost.json`. |
| `npm run seed:local` | Crea elección, 3 cédulas, listas, 6 votantes, credenciales, deshabilita al votante 5, abre y precarga 6 votos; escribe `exports/demo-seed.json`. |
| `npm run demo:local` | `deploy:local` + `seed:local`. |
| `npm run deploy:testnet` | Despliegue a testnet (requiere `.env` y confirmación explícita; **no ejecutado**). |

`deploy.js` verifica que la red sea local; para cualquier otra exige
`CONFIRM_TESTNET_DEPLOY=I_UNDERSTAND_DEPLOY_TO_TESTNET` y `TESTNET_RPC_URL` +
`TESTNET_DEPLOYER_PRIVATE_KEY` en `contracts/.env` (ignorado por git). Ver `.env.example` y
`../docs/INTEGRACION.md` §14. **No hay claves privadas en el repositorio ni despliegues externos.**

---

## 7. Tests

```powershell
cd contracts
npm test
```

Resultado de la última ejecución: **47 passing** (≈ 40 s en Hardhat en memoria).

| Archivo | Cobertura |
|---|---|
| `test/VotoChainCredential.test.js` (5) | Metadatos/roles, `tokenId` determinista, `mint` solo `MINTER_ROLE`, `Locked`/ERC-5192 (`0xb45a3c0e`) y ERC-165, transferencias `transferFrom`/`safeTransferFrom` bloqueadas, aprobaciones deshabilitadas, revocación/quema, reacuñación con el mismo `tokenId`, `tokenURI` vacío. |
| `test/VotoChainElection.test.js` (36) | Acciones admin/emisor no autorizadas y separación de roles, lectura pública sin roles, validaciones y topes de configuración, padrón y paginación, requisitos de apertura/cierre y bloqueo de cambios, emisión/revocación/reemplazo de billetera (permitido y bloqueado por estado), reemisión sin doble voto, credencial revocada/inválida, votante deshabilitado, elección no abierta/cerrada, opción y jurisdicción inválidas, voto en blanco, doble voto (incluido blanco), conteo correcto por cédula/lista/blanco, conservación de resultados tras cierre, eventos de auditoría. |
| `test/Exports.test.js` (6) | `uuidToId`, ABI exportado == artefacto compilado, lista exacta de funciones/eventos/errores, manifiesto local (chainId, direcciones, bloques, hashes de rol), consistencia de `demo-seed.json` con UUIDs, cuentas, votos y resultados. |

`npm test` falla si los ABI de `exports/abi/` quedan desactualizados respecto a los contratos: ejecutar
`npm run export` (o `deploy:local`).

---

## 8. Seguridad, privacidad y limitaciones (MVP académico)

**Lo que sí garantiza el contrato**

- Permisos on-chain reales (`AccessControl`), sin confiar en roles del frontend.
- SBT intransferible ERC-721 + ERC-5192; único minter = contrato electoral; sin PII ni URI.
- Voto único por `(electionId, voterId, ballotId)`; inmune a reemisión/reemplazo en Preparación.
- Ventanas de cambio: configuración/padrón/emisión/reemplazo solo en Preparación; revocación en
  Preparación/Abierta; voto solo en Abierta; sin retirar habilitados ni cambiar billetera en Abierta.
- Conteo y estado consultables públicamente desde la cadena (fuente de verdad).

**Limitaciones que deben decirse explícitamente en la presentación**

- **El voto no es secreto ni anónimo.** En EVM la transacción revela `msg.sender` (billetera),
  `VoteCast` incluye `voterId` y `optionId`, y el estado/calldata permiten correlacionar votante y
  selección. Los resultados parciales son visibles on-chain aunque la UI los oculte.
- **No hay** ZK, nullifiers, cifrado del voto hasta el cierre, descifrado distribuido, relayer,
  multifirma avanzada ni Hyperledger Besu/anclaje público. Son trabajo futuro; no presentarlos como
  implementados.
- **Identidad de prueba**: no hay integración con el padrón oficial del CIP; los datos son ficticios.
- **Recuperación**: sin reemplazo de billetera en Abierta/Cerrada; revocar en Abierta deja al votante sin
  posibilidad de votar en las cédulas restantes.
- **Confianza**: `ADMIN_ELECTORAL` y `CREDENTIAL_ISSUER` (y `DEFAULT_ADMIN_ROLE`) son cuentas
  privilegiadas; no hay timelock/multisig. Un emisor comprometido puede revocar credenciales durante
  Abierta, pero no cambiar votos emitidos ni emitir votos.
- **Sin proclamación** ni cancelación/reapertura; la elección termina en `Cerrada`.
- **Red**: local Hardhat (`chainId 31337`); testnet EVM solo preparada por variables de entorno y sin
  desplegar. El bytecode compilado es Cancun (MCOPY); verificar compatibilidad de la testnet destino.
- **No es apto para elecciones reales.** Es un MVP académico.

---

## 9. Solución de problemas

| Síntoma | Causa / solución |
|---|---|
| `No existe exports/deployments/localhost.json` al ejecutar seed | Falta desplegar: `npm run deploy:local` con el nodo local corriendo. |
| `La eleccion demo ... ya existe` | El seed ya se ejecutó en ese nodo. Si se reinició el nodo, volver a ejecutar `npm run deploy:local` y luego `npm run seed:local`. |
| `chainId de la red no coincide con el manifiesto` | El nodo local no es el que se desplegó (reiniciado u otro puerto). Redesplegar. |
| `Ninguna cuenta firmante tiene ADMIN_ELECTORAL_ROLE` | El manifiesto se generó con otras cuentas (p. ej. `ADMIN_ELECTORAL_ADDRESS` distinto) o el nodo no usa las cuentas por defecto de Hardhat. |
| MetaMask: nonce incorrecto / transacción atascada | Reiniciar el nodo invalida el historial local de la cuenta: borrar actividad de la cuenta en MetaMask (solo red de prueba). |
| MetaMask: chainId incorrecto | Usar red personalizada con chainId `31337` y RPC `http://127.0.0.1:8545`. |
| `npm test` falla en `Exports.test.js` | Cambió un contrato y el ABI exportado quedó viejo: ejecutar `npm run export` y volver a probar. |
| Backend no reconoce funciones/eventos | Carril 2 debe alinear su ABI/config con `../docs/INTEGRACION.md` §12 (el ABI `backend/abi/VotoChainElectoral.json` es provisional). |

---

## 10. Referencias

- Contrato común de integración: [`../docs/INTEGRACION.md`](../docs/INTEGRACION.md)
- Anexo técnico blockchain (funciones, tuplas, eventos, errores, MetaMask EIP-1193, conciliación con
  backend, testnet): [`../docs/INTEGRACION_BLOCKCHAIN.md`](../docs/INTEGRACION_BLOCKCHAIN.md)
- ABI final: `exports/abi/VotoChainElection.json`, `exports/abi/VotoChainCredential.json`
- Manifiesto local: `exports/deployments/localhost.json`
- Escenario demo: `exports/demo-seed.json`
- Brief del carril: `VotoChain_Carril_3_Blockchain.md` (documento de trabajo del proyecto)
