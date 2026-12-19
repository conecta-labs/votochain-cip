# VotoChain CIP — Anexo de Integración Blockchain (Carril 3)

> **Versión de interfaz: `1.0.0`** (congelada para el MVP).
> Responsable: Carril 3 — Solidity + Hardhat. Fuente de verdad del código: `contracts/`.
> Este anexo es la referencia técnica del contrato para `frontend/` y `backend/`; el contrato común
> de los tres carriles es [`INTEGRACION.md`](INTEGRACION.md) y la guía de operación local es
> [`../contracts/README.md`](../contracts/README.md).
> Cualquier cambio de ABI, eventos o errores debe notificarse a los otros carriles y actualizar
> `contracts/exports/abi/*.json`, `contracts/exports/deployments/localhost.json`, los tests y este documento.

Estado de la entrega:

- Contratos compilados y probados localmente (47 tests).
- Despliegue local reproducible en Hardhat (`chainId 31337`) + seed demo publicados en `contracts/exports/`.
- **No** se ha desplegado en testnet ni VPS. La configuración de testnet está preparada por variables
  de entorno y protegida con confirmación explícita.
- No se modificó `frontend/`, `backend/` ni `deploy/`.

---

## 1. Resumen rápido (TL;DR)

| Elemento | Valor local |
|---|---|
| Red | Hardhat local (`localhost`) |
| chainId | `31337` (`0x7a69`) |
| RPC | `http://127.0.0.1:8545` |
| `VotoChainCredential` (SBT ERC-721 + ERC-5192) | `0x5FbDB2315678afecb367f032d93F642f64180aa3` (bloque 1) |
| `VotoChainElection` (proceso electoral) | `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` (bloque 2) |
| ABI electoral | `contracts/exports/abi/VotoChainElection.json` |
| ABI credencial | `contracts/exports/abi/VotoChainCredential.json` |
| Manifiesto de despliegue | `contracts/exports/deployments/localhost.json` |
| Escenario demo (UUIDs, cuentas, resultados) | `contracts/exports/demo-seed.json` |
| Guía de operación local | `contracts/README.md` |

Puntos clave para integrar:

1. **Formato del ABI exportado**: objeto JSON con `abi` (array), además de `contractName`, `abiVersion`,
   `compiler`, `evmVersion`, `bytecode` y `deployedBytecode`. Se consume como `archivo.abi`.
2. **IDs**: `bytes32 = keccak256(utf8(uuid_publico))`. `bytes32(0)` está reservado para **voto en blanco**
   y para la jurisdicción **Nacional** (`jurisdictionId = 0`). Nunca usar `bytes32(0)` como ID real.
3. **Estados** (`uint8`): `0 = Preparacion`, `1 = Abierta`, `2 = Cerrada`. No existe `Proclamada`.
4. **Roles on-chain** (`AccessControl`):
   - `ADMIN_ELECTORAL_ROLE = keccak256("ADMIN_ELECTORAL")` (`0x8769b4...fab4`)
   - `CREDENTIAL_ISSUER_ROLE = keccak256("CREDENTIAL_ISSUER")` (`0x513397...a1c3`)
   - `DEFAULT_ADMIN_ROLE = 0x00...00` (administra roles; no ejecuta operaciones)
   - `MINTER_ROLE = keccak256("MINTER_ROLE")` en el SBT (solo lo tiene `VotoChainElection`)
   - `VOTANTE` no es rol de escritura: vota con su propia billetera si está en el padrón habilitado y
     tiene credencial SBT activa.
   - `PERSONERO/AUDITOR` no requiere rol: **todas las consultas son públicas** (`view`).
5. **Voto**: la billetera del votante llama directamente a
   `castVote(electionId, ballotId, optionId)` en `VotoChainElection`. El backend **no** recibe, firma ni
   retransmite selecciones. `optionId = bytes32(0)` es voto en blanco.
6. **Privacidad**: el voto es verificable pero **no secreto**. Eventos, calldata, estado y la relación
   billetera↔selección son públicos en la cadena. No se debe afirmar anonimato ni cifrado del voto.
7. **MetaMask obligatoria (EIP-1193)**: `window.ethereum` es la única billetera/firmante de la
   aplicación (vincular billetera, firmar challenge, votar, operaciones administrativas y paneles
   autenticados). Sin billeteras simuladas ni claves privadas en Angular/backend/repositorio. Ver §1.1.

---

## 1.1 MetaMask como única billetera/firmante (EIP-1193) — OBLIGATORIO

Requisito obligatorio del MVP (aplica a `frontend/` y `backend/`; Carril 3 aporta el contrato y esta
especificación de integración):

- **Única billetera/firmante**: MetaMask mediante EIP-1193 (`window.ethereum`). Prohibidas las
  billeteras simuladas, las cuentas "demo" locales dentro de Angular y cualquier clave privada en
  Angular, backend o repositorio. El backend nunca pide ni recibe clave privada, frase semilla ni
  `eth_sign` arbitrario: solo verifica firmas EIP-191 (`personal_sign`) del desafío de un solo uso y
  verifica recibos/eventos on-chain.
- **Operaciones que exigen MetaMask conectada y en la red correcta**: vincular billetera, firmar el
  challenge, votar (`castVote`), ejecutar acciones administrativas (firma de transacciones con el
  calldata devuelto por el backend o llamada directa al contrato) y operar paneles autenticados. El
  portal informativo puede ser público con CTA **"Conectar MetaMask"**; si el docente exige conexión
  desde el inicio, aplicar el gate también antes de entrar al portal.
- **Los scripts de `contracts/`** (`deploy.js`, `seed.js`) usan las cuentas de prueba de Hardhat como
  herramienta de despliegue/semilla local; **no** forman parte del flujo de la aplicación ni sustituyen
  a MetaMask en Angular/backend. Las claves de testnet viven solo en `contracts/.env` local y nunca se
  versionan.

### 1.1.1 Secuencia mínima EIP-1193

1. **Detectar `window.ethereum`**. Si no existe: aviso claro ("MetaMask no está instalada"), enlace de
   instalación `https://metamask.io/download/` y deshabilitar las acciones que requieran firma. No
   ofrecer billeteras simuladas como alternativa. Si la extensión está bloqueada o el proveedor no
   responde (`4100`, `4200`, error de inyección), mostrar aviso equivalente y permitir reintentar.
2. **Solicitar cuentas** con `eth_requestAccounts` (o `BrowserProvider.send("eth_requestAccounts", [])`
   / `getSigner()`). Manejar `4001` (conexión rechazada por el usuario) y `-32002` (solicitud ya
   pendiente: pedir al usuario abrir MetaMask).
3. **Consultar `eth_chainId`** y comparar con el `chainId` configurado:
   - Local Hardhat: `0x7a69` (`31337`).
   - Testnet: el definido por configuración/manifiesto (p. ej. Sepolia `0xaa36a7` = `11155111`).
4. **Red incorrecta**: solicitar cambio con
   `wallet_switchEthereumChain({ chainId })`; si MetaMask responde `4902` (red no agregada), llamar a
   `wallet_addEthereumChain` con la configuración de la red y volver a verificar `eth_chainId`:

   ```json
   {
     "chainId": "0x7a69",
     "chainName": "VotoChain Local (Hardhat)",
     "nativeCurrency": { "name": "Ether", "symbol": "ETH", "decimals": 18 },
     "rpcUrls": ["http://127.0.0.1:8545"],
     "blockExplorerUrls": []
   }
   ```

   Si el usuario rechaza el cambio/agregado (`4001`), mantener la UI bloqueada para escrituras, mostrar
   la red activa frente a la esperada y ofrecer reintentar. Nunca enviar transacciones en red incorrecta.
5. **Mostrar dirección y red activas** (dirección con checksum, nombre/chainId de red, indicador de
   conexión). Cualquier cuenta conectada puede leer; para escribir debe ser la cuenta autorizada
   (`ADMIN_ELECTORAL_ROLE` / `CREDENTIAL_ISSUER_ROLE`) o el votante con credencial activa.
6. **Escuchar eventos** del proveedor (y limpiar listeners al destruir el componente):
   - `accountsChanged`: actualizar dirección, signer y contratos; invalidar firmas/formularios
     pendientes y volver a evaluar rol/credencial/habilitación. Un array vacío equivale a desconexión.
   - `chainChanged`: actualizar `chainId`, recargar estado/roles/resultados y bloquear escrituras hasta
     que la red sea la esperada; nunca reutilizar una firma o challenge de otra red.
   - `disconnect`: marcar sesión de billetera desconectada y volver al CTA "Conectar MetaMask".
     (MetaMask puede no emitir `disconnect` al bloquearse; manejar también `4900`/`4901` y
     `visibilitychange` si se desea.)
7. **Firma del challenge** (vinculación de billetera): el backend devuelve `message` en
   `POST /api/v1/wallet/challenge`; el frontend pide `personal_sign` con el mensaje **exacto** y la
   dirección conectada (`params: [message, address]` o `signer.signMessage(message)`), y envía
   `{challenge_id, address, signature}` a `/wallet/verify`. Nunca usar `eth_sign`; nunca reutilizar un
   challenge ni una firma; TTL y un solo uso los valida el backend. Si el usuario rechaza la firma
   (`4001` / `ACTION_REJECTED`), informar "firma cancelada" sin consumir el challenge.
8. **Transacciones firmadas por MetaMask**:
   - **Administrativas/emisor**: el backend devuelve `call.contract_address`, `call.data`,
     `call.chain_id` (ver `docs/INTEGRACION_BACKEND.md`). El frontend envía
     `signer.sendTransaction({ to: call.contract_address, data: call.data })` (o
     `eth_sendTransaction` con `{ from, to, data }`) desde la cuenta autorizada conectada; obtiene
     `txHash` real y lo adjunta en `POST /api/v1/chain-operations/{id}/tx`. La operación pasa a
     `confirmed` solo cuando el backend verifica recibo + evento + red + contrato + `hasRole`.
   - **Voto**: el votante llama directamente al contrato desde su billetera:
     `new ethers.Contract(electionAddress, electionArtifact.abi, signer).castVote(electionId, ballotId, optionId)`.
     El backend nunca recibe ni firma la selección.
   - **Espera de recibo real**: usar `tx.wait()` / `provider.waitForTransaction(txHash, confirmaciones)`
     y/o el estado de la operación en el backend. **Nunca** mostrar una operación como confirmada antes
     del recibo (`receipt.status === 1`, evento/log del contrato correcto en el `chainId` correcto).
     Para votos y llamadas directas, validar además el evento esperado (`VoteCast`, etc.).

### 1.1.2 Estados de transacción a manejar explícitamente

| Estado | Cómo se detecta | Qué mostrar / hacer |
|---|---|---|
| `pending` | tx enviada, sin recibo aún; backend `status="pending"` | Hash real, spinner "pendiente"; no confirmar; permitir ver en explorador si existe. |
| `confirmed` | recibo con `status=1` + evento esperado + red/contrato correctos; backend `confirmed` | "Confirmado" con hash/bloque; actualizar estado/resultados desde cadena. |
| `failed` | recibo con `status=0` (revert) o error de estimación/envío; backend `failed` con `failure_code` | Mostrar error decodificado del contrato; no reintentar a ciegas (idempotencia/IDs deterministas). |
| `replaced` (speed-up / cancel) | ethers v6: `tx.wait()` lanza `TRANSACTION_REPLACED` con `error.receipt` y `error.reason` (`repriced`, `cancelled`, `replaced`) | Nunca marcar el hash original como confirmado; si es `repriced`/`replaced`, seguir el nuevo hash/recibo; si es `cancelled`, informar cancelación. Si el backend ya guardó el hash original, mostrar `failed`/reemplazo y no dar por confirmada la operación. |
| `dropped` / timeout | `tx.wait()` lanza `TIMEOUT` o el recibo no aparece | Mantener como pendiente/desconocido, verificar por hash; no reenviar sin control de nonce/idempotencia. |

### 1.1.3 Errores a manejar explícitamente

| Situación | Señal típica | Respuesta de UI |
|---|---|---|
| MetaMask no instalada | `window.ethereum === undefined` | Aviso + enlace de instalación; CTA deshabilitado. |
| Extensión bloqueada / proveedor no disponible | `4100`, `4200`, error de acceso a `window.ethereum` | Aviso claro y reintento; no usar otra billetera simulada. |
| Conexión rechazada | EIP-1193 `4001` en `eth_requestAccounts` | "Conexión cancelada"; permitir reintentar. |
| Solicitud ya pendiente | `-32002` | "Abre MetaMask para completar la solicitud pendiente". |
| Red incorrecta / no agregada | `eth_chainId` distinto; `4902` en `wallet_switchEthereumChain` | Mostrar red esperada vs. activa; ejecutar switch/add; bloquear escrituras. |
| Firma rechazada | `4001` / `ACTION_REJECTED` en `personal_sign` | "Firma cancelada"; el challenge sigue disponible hasta expirar. |
| Cuenta cambiada | evento `accountsChanged` | Actualizar dirección/signer; invalidar formularios; recalcular rol/credencial; si la nueva cuenta no tiene rol/credencial, mostrar "cuenta sin permiso" y no habilitar acciones. |
| Desconectado | `disconnect`, `4900`, `4901`, `accountsChanged([])` | Volver a estado desconectado y pedir "Conectar MetaMask". |
| Transacción rechazada por el usuario | `4001` / `ACTION_REJECTED` en `sendTransaction` | "Transacción cancelada"; no crear expectativa de confirmación. |
| Fondos insuficientes (testnet) | `-32000` / "insufficient funds" | Indicar saldo insuficiente y faucet de la testnet; en local usar cuentas Hardhat con 10000 ETH. |
| Nonce bajo / reemplazo | "nonce too low", "replacement transaction underpriced" | Refrescar estado; en local, tras reiniciar el nodo, borrar actividad de la cuenta en MetaMask. |
| Cuenta sin rol | pre-check `hasRole(ADMIN_ELECTORAL_ROLE, address)` / `hasRole(CREDENTIAL_ISSUER_ROLE, address)` falso; revert `AccessControlUnauthorizedAccount(address,bytes32)` (selector en el ABI) | "Tu cuenta no tiene permiso para esta operación"; no habilitar botones; permitir cambiar de cuenta en MetaMask. |
| Cuenta sin credencial / deshabilitada / revocada | `getVoterIdByWallet` = `0`; `canVote` = `false`; revert `NoCredentialForWallet`, `CredentialNotValid`, `VoterNotEnabled` | Explicar motivo (sin credencial, revocada, deshabilitada o sin jurisdicción) y no mostrar cédula como votable. |
| Doble voto | revert `AlreadyVoted(electionId,voterId,ballotId)` | "Ya emitiste tu voto en esta cédula"; mostrar estado confirmado previo si existe. |
| Elección no abierta / cerrada | revert `ElectionNotOpen(electionId,currentState)` | Mostrar estado real de la cadena y deshabilitar voto/acciones. |
| Opción inválida | revert `OptionNotFound(electionId,ballotId,optionId)` | Refrescar cédula/opciones desde el contrato. |
| Revert genérico / datos | `ethers.interface.parseError(error.data)` devuelve `errorName`/`args` | Mapear con la tabla de errores (§10) y mostrar mensaje legible; si no se puede decodificar, mensaje genérico con hash. |

### 1.1.4 Demo local: importar cuentas de prueba de Hardhat en MetaMask

1. En `contracts/`, ejecutar `npm run node` (Hardhat imprime las cuentas #0..#19 con sus claves privadas).
2. En MetaMask: **Agregar red manualmente** con RPC `http://127.0.0.1:8545`, chainId `31337`
   (`0x7a69`), símbolo `ETH` (o aceptar el `wallet_addEthereumChain` propuesto por la app).
3. **Importar cuenta** con la clave privada de la cuenta #0 (admin/emisor) y/o #1..#6 (votantes según
   el escenario demo; ver `contracts/README.md` §3 y `contracts/exports/demo-seed.json`).
4. Esas claves son **solo de prueba local** (conocidas públicamente, sin valor): nunca se usan en
   testnet/mainnet ni en producción, nunca se versionan en el repositorio y Angular/backend no deben
   pedirlas ni almacenarlas. En testnet, las claves/fondos de prueba los aporta el propietario
   directamente en MetaMask.
5. Si se reinicia el nodo Hardhat: volver a ejecutar `npm run deploy:local && npm run seed:local` y, en
   MetaMask, **Configuración → Avanzado → Borrar actividad de la cuenta** para limpiar nonces locales.

---

## 2. Artefactos publicados y manifiesto

### 2.1 Archivos

```text
contracts/exports/
├── abi/
│   ├── VotoChainElection.json      # ABI + bytecode (interfaz electoral)
│   └── VotoChainCredential.json    # ABI + bytecode (SBT ERC-721/ERC-5192)
├── deployments/
│   └── localhost.json              # chainId, direcciones, bloques, tx hashes, roles
└── demo-seed.json                  # escenario demo reproducible (UUIDs, ids bytes32, cuentas, votos, resultados)
```

`contracts/exports/abi/<Contrato>.json` tiene esta forma:

```json
{
  "contractName": "VotoChainElection",
  "sourceName": "contracts/VotoChainElection.sol",
  "abiVersion": "1.0.0",
  "compiler": "0.8.28",
  "evmVersion": "cancun",
  "abi": [ /* entradas function, event, error, constructor */ ],
  "bytecode": "0x...",
  "deployedBytecode": "0x..."
}
```

- **Frontend (ethers v6)**: `import electionArtifact from '../../contracts/exports/abi/VotoChainElection.json';`
  y `new ethers.Contract(address, electionArtifact.abi, signer)`.
- **Backend Python**: su cargador `app/chain/abi.py` ya acepta `{"abi": [...]}`; apuntar
  `CONTRACT_ABI_PATH` a `../contracts/exports/abi/VotoChainElection.json` (relativo a `backend/` al
  ejecutar desde ahí) o copiar el export a `backend/abi/`.
- `abiVersion` se incluye también en el manifiesto y en `demo-seed.json`.
- El ABI incluye eventos y errores personalizados (`type: "event"` / `type: "error"`), por lo que
  ethers puede decodificar `errorName`/`args` de revertidos y logs.

### 2.2 Manifiesto `deployments/localhost.json`

```json
{
  "abiVersion": "1.0.0",
  "network": "localhost",
  "chainId": 31337,
  "rpcUrl": "http://127.0.0.1:8545",
  "deployedAt": "2026-12-19T...Z",
  "deployer": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "contracts": {
    "VotoChainCredential": { "address": "0x5FbD...0aa3", "deploymentBlock": 1, "transactionHash": "0x..." },
    "VotoChainElection":   { "address": "0xe7f1...0512", "deploymentBlock": 2, "transactionHash": "0x..." }
  },
  "roles": {
    "DEFAULT_ADMIN_ROLE": "0x0000...0000",
    "ADMIN_ELECTORAL_ROLE": "0x8769b49b596cc7ed580cb6e4a7f5aa9c6127fb3b0562428cb28109a1074afab4",
    "CREDENTIAL_ISSUER_ROLE": "0x5133975c38b830510f2f2cd682e844d90f1cbedf9b784fbcfeabdd6264e7a1c3",
    "MINTER_ROLE": "0x9f2df0fed2c77648de5860a4cc508cd0818c85b8b8a1ab4ceeef8d981c8956a6"
  },
  "roleHolders": {
    "defaultAdmin": "0xf39F...2266",
    "adminElectoral": "0xf39F...2266",
    "credentialIssuer": "0xf39F...2266",
    "credentialMinter": "0xe7f1...0512"
  },
  "setupTransactions": [ /* grantRole MINTER_ROLE, ADMIN_ELECTORAL_ROLE, CREDENTIAL_ISSUER_ROLE */ ]
}
```

- Las direcciones locales son deterministas en un nodo Hardhat nuevo (cuenta #0, nonces 0 y 1).
- En la demo local la cuenta #0 concentra `DEFAULT_ADMIN_ROLE`, `ADMIN_ELECTORAL_ROLE` y
  `CREDENTIAL_ISSUER_ROLE` para simplificar MetaMask. El contrato permite separar roles y los tests
  cubren la separación (`admin` sin rol emisor no emite; `issuer` sin rol admin no configura).
- En una testnet se pueden asignar `ADMIN_ELECTORAL_ADDRESS` y `CREDENTIAL_ISSUER_ADDRESS` distintos;
  el manifiesto de red se genera en `contracts/exports/deployments/<red>.json` (ignorado por git para
  redes externas).

Para el backend local:

```env
CHAIN_RPC_URL=http://127.0.0.1:8545
CHAIN_ID=31337
CONTRACT_ADDRESS=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
CONTRACT_ABI_PATH=../contracts/exports/abi/VotoChainElection.json
# CHAIN_ADMIN_ROLE vacio usa keccak256("ADMIN_ELECTORAL"), que coincide con ADMIN_ELECTORAL_ROLE del contrato.
```

> **Aviso de conciliación con Carril 2**: `backend/abi/VotoChainElectoral.json` es un ABI provisional
> (`"status": "baseline-propuesta-carril-2"`) con nombres en español que **no** coincide con el contrato
> final. Ver sección 12 para el mapeo completo y los cambios necesarios en el backend. Carril 3 no
> modificó archivos de `backend/`.

---

## 3. Modelo de datos, IDs y jurisdicciones

### 3.1 Identificadores

| Concepto | Tipo on-chain | Origen off-chain |
|---|---|---|
| Elección | `bytes32 electionId` | UUID público de `elections` |
| Cédula | `bytes32 ballotId` | UUID público de cédulas/ballots |
| Opción/lista | `bytes32 optionId` | UUID público de listas/opciones |
| Votante (identidad electoral estable) | `bytes32 voterId` | UUID público del colegiado/participante |
| Departamento | `bytes32 departmentId` | UUID público de departamento demo |
| Capítulo | `bytes32 chapterId` | UUID público de capítulo demo |
| Voto en blanco | `bytes32(0)` | constante, nunca es un ID |

Regla de conversión (única en todos los carriles):

```text
bytes32 = "0x" + keccak256(utf8(uuid_publico))   # UUID en minúsculas
```

- Helper JS: `contracts/scripts/lib/ids.js` → `uuidToId(uuid)`.
- Backend ya implementa la misma regla en `backend/app/core/chain_ids.py` (`bytes32_from_public_id`).
- **Nunca** almacenar DNI, nombre, correo, ni hash simple de datos personales en cadena. Los UUID son
  aleatorios/públicos. En cadena solo viajan IDs, direcciones, nombres de elección/cédula/lista y
  conteos. El SBT no tiene URI ni metadatos (`tokenURI` devuelve `""`).

### 3.2 Cédulas (`Ballot`) y jurisdicción

```solidity
enum BallotScope { Nacional, Departamental, Capitulo } // 0, 1, 2
```

| Ámbito | `scope` | `jurisdictionId` | Aplica a votantes cuyo... |
|---|---|---|---|
| Consejo Nacional | `0` | `bytes32(0)` (obligatorio) | (todos los registrados) |
| Consejo Departamental / Asamblea | `1` | `departmentId` (≠ 0, obligatorio) | `voter.departmentId == ballot.jurisdictionId` |
| Capítulo | `2` | `chapterId` (≠ 0, obligatorio) | `voter.chapterId == ballot.jurisdictionId` |

- Cada cédula tiene sus propias opciones/listas (`optionId` por cédula) y admite voto en blanco implícito
  (`bytes32(0)`), que se cuenta en `Ballot.blankVotes`, no como opción.
- Un votante puede votar **una vez por cédula que le aplique** (p. ej., Nacional + Departamental +
  Capítulo si su departamento y capítulo coinciden con los de las cédulas).
- El nombre de la lista no incluye número separado: el número/nombre se guarda en `Option.name`
  (p. ej. `"Lista 1 - Ingeniería Digital"`), definido por el backend al configurar.
- Límites: `MAX_BALLOTS_PER_ELECTION = 16`, `MAX_OPTIONS_PER_BALLOT = 64`,
  `MAX_NAME_LENGTH = 96` bytes UTF-8, `MAX_PAGE_SIZE = 100` (paginación de votantes).
- **Consistencia de jurisdicciones**: el contrato solo compara igualdad entre `Ballot.jurisdictionId`
  y `Voter.departmentId` (Departamental) o `Voter.chapterId` (Capítulo). Ambos lados deben derivarse
  con la misma regla. Son válidas:
  - `keccak256(utf8(uuid_departamento))` / `keccak256(utf8(uuid_capitulo))` (regla usada por el seed
    demo y `contracts/exports/demo-seed.json`), o
  - `keccak256(utf8(codigo_publico))`, p. ej. `LIMA`, `CAP_LIMA_CENTRO` (regla de
    `backend/app/core/chain_ids.py::bytes32_from_jurisdiction_code`).
  `bytes32(0)` como `jurisdictionId` solo es válido en cédulas Nacionales; `departmentId` y `chapterId`
  de un votante y la jurisdicción de cédulas Departamental/Capítulo deben ser distintos de cero y
  coincidir exactamente entre `createBallot` y `registerVoter`.

### 3.3 Identidad estable y token SBT

- El voto se registra por `(electionId, voterId, ballotId)` en `_hasVoted`, **no** por `tokenId` ni por
  billetera. Revocar y reemitir o reemplazar billetera en Preparación nunca crea una segunda identidad.
- `tokenId` del SBT es determinista: `uint256(keccak256(abi.encode(electionId, voterId)))`. Si la
  credencial se quema, puede volver a acuñarse con el mismo `tokenId` en otra billetera.
- `VotoChainElection` mantiene el registro `CredentialRecord` por `(electionId, voterId)` y el mapeo
  inverso `_walletToVoter[electionId][wallet]` solo para credenciales **activas**.
- Una billetera solo puede tener una credencial activa por elección; un votante solo puede tener una
  credencial activa por elección.

---

## 4. Roles y permisos

| Rol | Hash / origen | Quién firma | Operaciones |
|---|---|---|---|
| `DEFAULT_ADMIN_ROLE` | `0x00...00` (AccessControl) | Gobernanza / despliegue | `grantRole`, `revokeRole`, `renounceRole` en ambos contratos. No ejecuta operaciones electorales por sí solo. |
| `ADMIN_ELECTORAL_ROLE` | `keccak256("ADMIN_ELECTORAL")` | Cuenta autorizada (MetaMask admin / backend firmante) | `createElection`, `createBallot`, `addOption`, `registerVoter`, `setVoterEnabled`, `setVoterJurisdiction` (solo Preparación); `openElection`, `closeElection`. |
| `CREDENTIAL_ISSUER_ROLE` | `keccak256("CREDENTIAL_ISSUER")` | Cuenta emisora autorizada | `issueCredential`, `revokeCredential`, `replaceWallet`. |
| `MINTER_ROLE` (SBT) | `keccak256("MINTER_ROLE")` | Solo el contrato `VotoChainElection` | `mint`, `revoke` del SBT. Ninguna EOA lo tiene en el despliegue. |
| `VOTANTE` | No es rol on-chain | Billetera del votante | Único escritor posible: `castVote`. No puede configurar nada. |
| `PERSONERO` / `AUDITOR` | No requiere rol on-chain | Cualquiera (backend aplica auth de su lado) | Solo lecturas públicas (`view`). No existe función de escritura para auditor. |

- El backend debe mapear sus roles `ADMIN_ELECTORAL` → cuenta con `ADMIN_ELECTORAL_ROLE` (y emisor si
  aplica), `VOTANTE` → billetera del colegiado con credencial activa, `PERSONERO` → solo consulta.
- La cadena no confía en roles enviados por el frontend: cada transacción se valida contra
  `msg.sender` y `AccessControl`.
- Errores de autorización: `AccessControlUnauthorizedAccount(address account, bytes32 neededRole)`.
- Para consultar roles: `hasRole(bytes32 role, address account)`; los hashes se leen con
  `ADMIN_ELECTORAL_ROLE()`, `CREDENTIAL_ISSUER_ROLE()`, `MINTER_ROLE()` o del manifiesto.

---

## 5. Estados y reglas de ciclo de vida

### 5.1 Estados

```solidity
enum ElectionState { Preparacion, Abierta, Cerrada } // 0, 1, 2
```

Transiciones permitidas (únicas):

```text
Preparacion (0) --openElection--> Abierta (1) --closeElection--> Cerrada (2)
```

- No se puede reabrir una elección cerrada. No existe estado `Proclamada`.
- La cadena es la fuente de verdad de estado, habilitación, credencial y conteo. El backend debe leer
  `getElectionState(electionId)` (o `getElection`) para estado autoritativo y no asumir estado por su BD.
- `openElection` exige: al menos 1 cédula, al menos 1 votante registrado y al menos 1 opción en cada cédula.

### 5.2 Reglas por operación y estado

| Operación | Preparacion (0) | Abierta (1) | Cerrada (2) | Error si no aplica |
|---|---|---|---|---|
| `createElection` | Sí (global, cualquier momento) | Sí | Sí | — |
| `createBallot`, `addOption` | Sí | No | No | `ElectionNotInPreparation` |
| `registerVoter`, `setVoterEnabled`, `setVoterJurisdiction` | Sí | No | No | `ElectionNotInPreparation` |
| `issueCredential` (emisión/reemisión) | Sí | No | No | `ElectionNotInPreparation` |
| `replaceWallet` | Sí | No | No | `ElectionNotInPreparation` |
| `revokeCredential` | Sí | Sí | No | `RevocationNotAllowed` |
| `openElection` | Sí (si cumple requisitos) | No | No | `ElectionNotInPreparation` / `NoBallots` / `NoVoters` / `BallotHasNoOptions` |
| `closeElection` | No | Sí | No | `ElectionNotOpen` |
| `castVote` | No | Sí | No | `ElectionNotOpen` |

### 5.3 Reglas de credencial y billetera (decisión documentada)

- **Emisión**: solo en Preparación; votante registrado y **habilitado**; billetera ≠ 0; sin credencial
  activa previa para el votante ni para la billetera en esa elección.
- **Revocación**: permitida en Preparación y Abierta; prohibida en Cerrada. Quema el SBT, limpia
  `wallet → voterId` y marca `active = false`. **No** borra el padrón ni `hasVoted`. Si ocurre en
  Abierta, el votante no puede volver a votar (no se permite reemitir hasta Preparación, y ya no se
  vuelve a Preparación), pero los votos ya emitidos se conservan.
- **Reemplazo de billetera**: solo en **Preparación** (`replaceWallet`). Quema el SBT anterior y acuña
  uno nuevo al mismo `tokenId` en la nueva billetera; incrementa `issuanceCount`; emite
  `CredentialRevoked` + `CredentialIssued` + `WalletReplaced`. Bloqueado en Abierta y Cerrada para
  evitar doble voto o sustitución durante la votación.
- **Recuperación**: si un votante pierde su billetera durante Abierta/Cerrada, **no** hay recuperación
  en este MVP (limitación explícita). El backend puede mantener su regla más estricta de no reemplazar
  billeteras con credencial on-chain; el contrato solo permite el reemplazo en Preparación.
- **Deshabilitar votante**: solo en Preparación (`setVoterEnabled(false)`). No revoca la credencial; el
  voto exige `enabled == true` **y** credencial activa. Un votante deshabilitado con credencial activa
  falla con `VoterNotEnabled`.

---

## 6. Flujos de escritura (quién firma qué)

### 6.1 Configuración y apertura (Preparación)

Cada paso es una transacción firmada por la cuenta autorizada (MetaMask o firmante controlado). El
backend puede construir el calldata, pero **no** debe guardar claves privadas; en local/testnet la firma
la billetera autorizada.

1. `ADMIN_ELECTORAL` → `createElection(electionId, name)` → evento `ElectionCreated`.
2. `ADMIN_ELECTORAL` → `createBallot(electionId, ballotId, name, scope, jurisdictionId)` × N (3 cédulas)
   → `BallotCreated`.
3. `ADMIN_ELECTORAL` → `addOption(electionId, ballotId, optionId, name)` × opciones → `OptionAdded`.
4. `ADMIN_ELECTORAL` → `registerVoter(electionId, voterId, departmentId, chapterId)` × votantes →
   `VoterRegistered` (queda `enabled = true`).
5. Opcional en Preparación: `setVoterEnabled(electionId, voterId, false)` →
   `VoterEnabledChanged`; `setVoterJurisdiction(...)` → `VoterJurisdictionUpdated`.
6. `CREDENTIAL_ISSUER` → `issueCredential(electionId, voterId, wallet)` → `CredentialIssued`
   (+ eventos del SBT: `Locked`, `CredentialMinted`, `Transfer(0, wallet, tokenId)`).
7. `ADMIN_ELECTORAL` → `openElection(electionId)` → `ElectionOpened`.
8. Votantes → `castVote(...)` desde su billetera (sección 6.3).
9. `ADMIN_ELECTORAL` → `closeElection(electionId)` → `ElectionClosed`.

### 6.2 Emisión / revocación / reemplazo

- Emitir: `issueCredential(electionId, voterId, wallet)` (solo emisor, solo Preparación).
- Revocar: `revokeCredential(electionId, voterId)` (solo emisor, Preparación/Abierta).
- Reemplazar billetera (Preparación): `replaceWallet(electionId, voterId, newWallet)`.
- Reemitir tras revocación en Preparación: volver a llamar `issueCredential(electionId, voterId, wallet)`
  (misma identidad `voterId`, mismo `tokenId`, `issuanceCount` incrementa).

### 6.3 Voto (billetera del votante → contrato)

```solidity
function castVote(bytes32 electionId, bytes32 ballotId, bytes32 optionId) external;
```

- `msg.sender` es la billetera del votante. No se envía `voterId` ni firma del backend.
- `optionId = bytes32(0)` → voto en blanco.
- Validaciones en orden: elección existe y está `Abierta` → cédula existe → billetera con credencial
  activa (`NoCredentialForWallet`) → votante habilitado (`VoterNotEnabled`) → credencial coherente y
  confirmada por el SBT (`CredentialNotValid`) → no haber votado ya en esa cédula (`AlreadyVoted`) →
  jurisdicción (`VoterNotInJurisdiction`) → opción existe (`OptionNotFound`) o es blanco.
- Efectos: marca `hasVoted`, incrementa `Ballot.totalVotes`, `Election.totalVotesCast`, `blankVotes` o
  `Option.votes`, y emite `VoteCast(electionId, ballotId, voterId, optionId)`.
- El frontend debe esperar el recibo (`status = 1`) antes de mostrar el voto como confirmado y manejar
  estados `pendiente / confirmado / fallido` con el `txHash`.
- **El backend no recibe ni almacena la selección del votante.** Puede indexar eventos públicos como
  proyección no autoritativa con `txHash + logIndex` y control de red/contrato, respetando su política
  de privacidad (no asociar selección a identidad/sesión/IP en su BD).

### 6.4 Confirmación y sincronización (responsabilidad del backend/frontend)

- Una operación administrativa o de credencial se considera confirmada solo tras recibo con
  `status == 1` y log emitido por la dirección del contrato correcto en el `chainId` correcto.
- `VoteCast` no lo produce el backend: lo emite la transacción del votante; el backend solo lo indexa
  para auditoría/participación si corresponde.
- Reintentos idempotentes: los IDs son deterministas; reintentar una operación ya aplicada revierte
  (p. ej. `ElectionAlreadyExists`, `VoterAlreadyRegistered`, `CredentialAlreadyActive`,
  `AlreadyVoted`), lo que permite reconciliar sin duplicar.

---

## 7. Referencia de funciones — `VotoChainElection`

> Tipos de enum en ABI: `uint8`. `bytes32` en JSON-RPC/ethers: hex de 64 dígitos con `0x`.

### 7.1 Escritura administrativa (`ADMIN_ELECTORAL_ROLE`)

| Función | Parámetros | Retorno | Notas |
|---|---|---|---|
| `createElection` | `bytes32 electionId, string name` | — | ID ≠ 0, nombre 1..96 bytes, no existente. |
| `createBallot` | `bytes32 electionId, bytes32 ballotId, string name, uint8 scope, bytes32 jurisdictionId` | — | `scope` 0/1/2; Nacional ⇒ `jurisdictionId = 0`; otros ⇒ ≠ 0. Máx. 16 cédulas. |
| `addOption` | `bytes32 electionId, bytes32 ballotId, bytes32 optionId, string name` | — | `optionId` ≠ 0 (0 = blanco); máx. 64 por cédula. |
| `registerVoter` | `bytes32 electionId, bytes32 voterId, bytes32 departmentId, bytes32 chapterId` | — | Todos ≠ 0; queda `enabled = true`. |
| `setVoterEnabled` | `bytes32 electionId, bytes32 voterId, bool enabled` | — | Solo Preparación. |
| `setVoterJurisdiction` | `bytes32 electionId, bytes32 voterId, bytes32 departmentId, bytes32 chapterId` | — | Solo Preparación. |
| `openElection` | `bytes32 electionId` | — | Preparación → Abierta. |
| `closeElection` | `bytes32 electionId` | — | Abierta → Cerrada. |

### 7.2 Escritura de credenciales (`CREDENTIAL_ISSUER_ROLE`)

| Función | Parámetros | Retorno | Notas |
|---|---|---|---|
| `issueCredential` | `bytes32 electionId, bytes32 voterId, address wallet` | — | Solo Preparación; votante habilitado; sin credencial activa previa. |
| `revokeCredential` | `bytes32 electionId, bytes32 voterId` | — | Preparación o Abierta; quema el SBT. |
| `replaceWallet` | `bytes32 electionId, bytes32 voterId, address newWallet` | — | Solo Preparación; quema y reacuña en `newWallet`. |

### 7.3 Voto (cualquier billetera con credencial activa)

| Función | Parámetros | Retorno | Notas |
|---|---|---|---|
| `castVote` | `bytes32 electionId, bytes32 ballotId, bytes32 optionId` | — | `optionId = 0` voto en blanco. Un voto por elector y cédula. |

### 7.4 Consultas públicas (`view`; sin roles)

Todas las consultas son accesibles para votantes, personeros y auditores. Varias revierten con
`ElectionNotFound` / `BallotNotFound` / `VoterNotFound` si el recurso no existe; las vistas marcadas
como "segura" devuelven valor neutro.

| Función | Retorno | Descripción |
|---|---|---|
| `credentialContract()` | `address` | Dirección del SBT. |
| `ADMIN_ELECTORAL_ROLE()` | `bytes32` | Hash del rol admin electoral. |
| `CREDENTIAL_ISSUER_ROLE()` | `bytes32` | Hash del rol emisor. |
| `DEFAULT_ADMIN_ROLE()` | `bytes32` | `0x00...00`. |
| `MAX_BALLOTS_PER_ELECTION()` | `uint256` | 16. |
| `MAX_OPTIONS_PER_BALLOT()` | `uint256` | 64. |
| `MAX_NAME_LENGTH()` | `uint256` | 96. |
| `MAX_PAGE_SIZE()` | `uint256` | 100. |
| `electionExists(bytes32 electionId)` | `bool` | Segura; `false` si no existe. |
| `getElection(bytes32 electionId)` | `Election` (tupla, ver 7.5) | Revierte `ElectionNotFound`. |
| `getElectionState(bytes32 electionId)` | `uint8` (0/1/2) | Revierte `ElectionNotFound`. |
| `getBallots(bytes32 electionId)` | `Ballot[]` | Orden de creación; incluye `totalVotes` y `blankVotes`. |
| `getBallot(bytes32 electionId, bytes32 ballotId)` | `Ballot` | Revierte `BallotNotFound`. |
| `getOptions(bytes32 electionId, bytes32 ballotId)` | `Option[]` | Orden de creación; incluye `votes`. |
| `getOption(bytes32 electionId, bytes32 ballotId, bytes32 optionId)` | `Option` | Revierte `OptionNotFound` (también para `optionId = 0`). |
| `getBallotTally(bytes32 electionId, bytes32 ballotId)` | `(uint64 totalVotes, uint64 blankVotes, bytes32[] optionIds, uint64[] optionVotes)` | Escrutinio plano de la cédula. |
| `getBallotTotalVotes(bytes32 electionId, bytes32 ballotId)` | `uint64` | Total incluido blanco. |
| `getBallotBlankVotes(bytes32 electionId, bytes32 ballotId)` | `uint64` | Votos en blanco. |
| `getOptionVotes(bytes32 electionId, bytes32 ballotId, bytes32 optionId)` | `uint64` | Votos de una opción válida; revierte `OptionNotFound` / `BallotNotFound`. |
| `getVoter(bytes32 electionId, bytes32 voterId)` | `Voter` (tupla) | Revierte `VoterNotFound`. |
| `getVoterIds(bytes32 electionId, uint256 offset, uint256 limit)` | `bytes32[]` | Paginado; `limit` 1..100 o `InvalidPageSize`. |
| `getCredential(bytes32 electionId, bytes32 voterId)` | `CredentialRecord` (tupla) | Ceros si nunca se emitió; `active` indica vigencia. |
| `getVoterIdByWallet(bytes32 electionId, address wallet)` | `bytes32` | Solo credencial activa; `0` si no hay vínculo. |
| `hasVoted(bytes32 electionId, bytes32 voterId, bytes32 ballotId)` | `bool` | Segura; `false` si no existe el registro. |
| `isVoterRegistered(bytes32 electionId, bytes32 voterId)` | `bool` | Segura. |
| `isVoterEnabled(bytes32 electionId, bytes32 voterId)` | `bool` | Segura (`registered && enabled`). |
| `hasValidCredential(bytes32 electionId, bytes32 voterId)` | `bool` | Segura; registro activo **y** SBT válido para la billetera. |
| `canVote(bytes32 electionId, address wallet, bytes32 ballotId)` | `bool` | Segura; `true` solo si la billetera puede votar ahora en esa cédula. Consolida estado, credencial, habilitación, jurisdicción y voto previo. |

### 7.5 Composición de tuplas devueltas

- **`Election`** (`getElection`):
  `(bytes32 electionId, string name, uint8 state, bool exists, uint64 createdAt, uint64 openedAt, uint64 closedAt, uint32 ballotCount, uint32 voterCount, uint32 totalVotesCast)`
- **`Ballot`** (`getBallot`, elemento de `getBallots`):
  `(bytes32 ballotId, string name, uint8 scope, bytes32 jurisdictionId, bool exists, uint32 optionCount, uint64 totalVotes, uint64 blankVotes)`
- **`Option`** (`getOption`, elemento de `getOptions`):
  `(bytes32 optionId, string name, bool exists, uint64 votes)`
- **`Voter`** (`getVoter`):
  `(bytes32 voterId, bytes32 departmentId, bytes32 chapterId, bool registered, bool enabled, uint64 registeredAt, uint64 updatedAt)`
- **`CredentialRecord`** (`getCredential`):
  `(address wallet, uint256 tokenId, bool active, uint64 issuedAt, uint64 revokedAt, uint32 issuanceCount)`

En ethers v6 se accede por nombre (`info.state`, `ballot.totalVotes`, etc.) o por índice.

---

## 8. Referencia de funciones — `VotoChainCredential` (SBT)

| Función | Quién | Descripción |
|---|---|---|
| `mint(address to, bytes32 electionId, bytes32 voterId) → uint256 tokenId` | `MINTER_ROLE` (solo `VotoChainElection`) | Acuña con `tokenIdFor(electionId, voterId)`; emite `Locked`, `CredentialMinted`, `Transfer(0,to,tokenId)`. |
| `revoke(uint256 tokenId)` | `MINTER_ROLE` | Quema la credencial; emite `CredentialBurned`, `Transfer(from,0,tokenId)`. |
| `locked(uint256 tokenId) → bool` | Público | ERC-5192: `true` mientras exista; revierte `ERC721NonexistentToken` si no existe o fue quemado. |
| `tokenIdFor(bytes32 electionId, bytes32 voterId) → uint256` | Público (pure) | `uint256(keccak256(abi.encode(electionId, voterId)))`. |
| `isValid(uint256 tokenId) → bool` | Público | Existe y `active == true`. |
| `isValidFor(uint256 tokenId, address account) → bool` | Público | Válido y `ownerOf(tokenId) == account`. |
| `credentialOf(uint256 tokenId) → (bytes32 electionId, bytes32 voterId, uint64 issuedAt, bool active)` | Público | Historial mínimo; tras quemar conserva IDs con `active = false`. |
| `activeCredentialCount() → uint256` | Público | Credenciales activas actuales. |
| `tokenURI(uint256 tokenId) → string` | Público | Devuelve `""`; revierte si el token no existe. Sin PII. |
| `approve`, `setApprovalForAll` | — | Deshabilitadas: revierten `ApprovalsDisabled`. |
| `transferFrom`, `safeTransferFrom` (ambas sobrecargas) | — | Bloqueadas: revierten `CredentialNotTransferable(tokenId)` si el token existe. |
| `ownerOf`, `balanceOf`, `name` (`"VotoChain Credential"`), `symbol` (`"VCHC"`), `supportsInterface` | Público | ERC-721 + ERC-165 + ERC-5192 (`0xb45a3c0e`) + AccessControl (`0x7965db0b`). |
| `hasRole`, `grantRole`, `revokeRole`, `renounceRole`, `getRoleAdmin` | AccessControl | `DEFAULT_ADMIN_ROLE` administra `MINTER_ROLE`. |
| `MINTER_ROLE()`, `DEFAULT_ADMIN_ROLE()` | Público | Hashes de rol. |

El SBT es **intransferible de forma permanente**: `_update` revierte cualquier transferencia entre
cuentas no nulas; solo permite `mint` (`from == 0`) y `burn` (`to == 0`). `Locked(tokenId)` se emite en
cada acuñación; `Unlocked` se declara en la interfaz ERC-5192 pero nunca se emite.

---

## 9. Eventos (auditoría)

Todos los eventos están en el ABI y no contienen datos personales. `indexed` se indica con `*`.

### 9.1 `VotoChainElection`

| Evento | Firma (topic0 = keccak de la firma) | Cuándo |
|---|---|---|
| `ElectionCreated` | `ElectionCreated(bytes32* electionId, string name)` | `createElection` |
| `BallotCreated` | `BallotCreated(bytes32* electionId, bytes32* ballotId, uint8 scope, bytes32* jurisdictionId, string name)` | `createBallot` |
| `OptionAdded` | `OptionAdded(bytes32* electionId, bytes32* ballotId, bytes32* optionId, string name)` | `addOption` |
| `VoterRegistered` | `VoterRegistered(bytes32* electionId, bytes32* voterId, bytes32 departmentId, bytes32 chapterId)` | `registerVoter` |
| `VoterEnabledChanged` | `VoterEnabledChanged(bytes32* electionId, bytes32* voterId, bool enabled)` | `setVoterEnabled` |
| `VoterJurisdictionUpdated` | `VoterJurisdictionUpdated(bytes32* electionId, bytes32* voterId, bytes32 departmentId, bytes32 chapterId)` | `setVoterJurisdiction` |
| `CredentialIssued` | `CredentialIssued(bytes32* electionId, bytes32* voterId, address* wallet, uint256 tokenId, uint32 issuanceCount)` | `issueCredential` / `replaceWallet` |
| `CredentialRevoked` | `CredentialRevoked(bytes32* electionId, bytes32* voterId, address* wallet, uint256 tokenId)` | `revokeCredential` / `replaceWallet` |
| `WalletReplaced` | `WalletReplaced(bytes32* electionId, bytes32* voterId, address* oldWallet, address newWallet, uint256 tokenId)` | `replaceWallet` |
| `ElectionOpened` | `ElectionOpened(bytes32* electionId, uint64 openedAt)` | `openElection` |
| `ElectionClosed` | `ElectionClosed(bytes32* electionId, uint64 closedAt)` | `closeElection` |
| `VoteCast` | `VoteCast(bytes32* electionId, bytes32* ballotId, bytes32* voterId, bytes32 optionId)` | `castVote` (`optionId = 0` ⇒ blanco) |

`replaceWallet` emite `CredentialRevoked` (billetera anterior) + `CredentialIssued` (nueva billetera,
`issuanceCount` incrementado) + `WalletReplaced`. `issueCredential` tras una revocación emite
`CredentialIssued` con `issuanceCount = 2, 3, ...`.

### 9.2 `VotoChainCredential`

| Evento | Firma | Cuándo |
|---|---|---|
| `Locked` | `Locked(uint256 tokenId)` | Cada `mint` (ERC-5192) |
| `Unlocked` | `Unlocked(uint256 tokenId)` | Declarado ERC-5192; nunca emitido |
| `CredentialMinted` | `CredentialMinted(uint256* tokenId, bytes32* electionId, bytes32* voterId, address to, uint64 issuedAt)` | `mint` |
| `CredentialBurned` | `CredentialBurned(uint256* tokenId, bytes32* electionId, bytes32* voterId, address from)` | `revoke` |
| `Transfer` | ERC-721: `Transfer(address* from, address* to, uint256* tokenId)` | `mint` (from = 0) y `revoke` (to = 0) únicamente |
| `Approval`, `ApprovalForAll` | ERC-721 | Declarados; nunca emitidos (aprobaciones deshabilitadas) |
| `RoleGranted`, `RoleRevoked`, `RoleAdminChanged` | AccessControl | Gestión de roles en ambos contratos |

Nota de auditoría: los eventos permiten reconstruir configuración, padrón, credenciales, apertura,
cierre y votos. **No** otorgan secreto electoral: `VoteCast` incluye `voterId` y `optionId`, y la
transacción revela `msg.sender` (billetera). Un indexador debe tratar los eventos como proyección no
autoritativa y verificar red/contrato/`txHash + logIndex`.

---

## 10. Errores personalizados y manejo en frontend/backend

Los errores están en el ABI; con ethers v6 se obtiene `errorName` y `args` desde el `data` del revert
(`interface.parseError`). En JSON-RPC se puede mapear el selector de 4 bytes contra el ABI.

### 10.1 `VotoChainElection`

| Error | Causa típica | Mensaje sugerido UI |
|---|---|---|
| `ElectionNotFound(bytes32 electionId)` | Elección no creada | La elección no existe en la cadena. |
| `ElectionAlreadyExists(bytes32 electionId)` | ID duplicado | La elección ya fue registrada. |
| `ElectionNotInPreparation(bytes32 electionId, uint8 currentState)` | Configuración/padrón/emisión/reemplazo fuera de Preparación | La elección ya no está en preparación; esta operación está bloqueada. |
| `ElectionNotOpen(bytes32 electionId, uint8 currentState)` | Votar/cerrar fuera de Abierta | La elección no está abierta. |
| `RevocationNotAllowed(bytes32 electionId, uint8 currentState)` | Revocar en Cerrada | No se puede revocar una credencial con la elección cerrada. |
| `NoBallots(bytes32)`, `NoVoters(bytes32)`, `BallotHasNoOptions(bytes32,bytes32)` | Requisitos de apertura | Configure cédulas, opciones y votantes antes de abrir. |
| `TooManyBallots(bytes32)`, `TooManyOptions(bytes32,bytes32)` | Límite 16 cédulas / 64 opciones | Se alcanzó el máximo permitido. |
| `BallotAlreadyExists`, `BallotNotFound` | Cédula duplicada/inexistente | Cédula inválida. |
| `OptionAlreadyExists`, `OptionNotFound` | Opción duplicada/inexistente/de otra cédula | Opción de voto inválida. |
| `VoterAlreadyRegistered`, `VoterNotFound` | Padrón | Participante no registrado o ya registrado. |
| `VoterNotEnabled(bytes32,bytes32)` | Votante deshabilitado | Tu habilitación está desactivada. |
| `VoterNotInJurisdiction(bytes32,bytes32,bytes32)` | Cédula no aplica a su departamento/capítulo | Esta cédula no corresponde a tu jurisdicción. |
| `CredentialAlreadyActive(bytes32,bytes32)` | Emitir con credencial activa | El votante ya tiene credencial activa. |
| `NoActiveCredential(bytes32,bytes32)` | Revocar/reemplazar sin credencial activa | El votante no tiene credencial activa. |
| `WalletAlreadyCredentialed(bytes32,address)` | Billetera ya vinculada a otro votante | La billetera ya está vinculada a otra identidad. |
| `NoCredentialForWallet(bytes32,address)` | Votar sin credencial activa | Esta billetera no tiene una credencial electoral activa. |
| `CredentialNotValid(bytes32,bytes32)` | SBT no coincide/inactivo | La credencial no es válida; contacta al emisor. |
| `SameWallet()` | Reemplazo a la misma billetera | La nueva billetera debe ser distinta. |
| `AlreadyVoted(bytes32,bytes32,bytes32)` | Doble voto en la misma cédula | Ya emitiste tu voto en esta cédula. |
| `InvalidElectionId`, `InvalidBallotId`, `InvalidVoterId`, `InvalidOptionId`, `InvalidWallet`, `InvalidVoterJurisdiction`, `InvalidJurisdictionForScope(uint8,bytes32)`, `InvalidName`, `InvalidPageSize(uint256)` | Validación de datos | Datos inválidos. |
| `AccessControlUnauthorizedAccount(address,bytes32)` | Falta de rol | Tu cuenta no tiene permiso para esta operación. |

### 10.2 `VotoChainCredential`

| Error | Causa |
|---|---|
| `CredentialNotTransferable(uint256 tokenId)` | Intento de transferencia de un SBT. |
| `ApprovalsDisabled()` | `approve` o `setApprovalForAll`. |
| `InvalidCredentialData()` | `mint` con dirección cero o IDs cero. |
| `CredentialAlreadyMinted(uint256 tokenId)` | `mint` de un token existente. |
| `CredentialNotActive(uint256 tokenId)` | `revoke` de credencial ya inactiva. |
| `ERC721NonexistentToken(uint256 tokenId)` | `ownerOf`/`locked`/`tokenURI`/`revoke` de token inexistente o quemado. |
| `AccessControlUnauthorizedAccount(address,bytes32)` | Falta de rol (`MINTER_ROLE`, etc.). |

---

## 11. Recetas de lectura para frontend/backend

### 11.1 Estado y credencial de la billetera conectada

```ts
const info = await election.getElection(electionId);       // info.state (0|1|2)
const voterId = await election.getVoterIdByWallet(electionId, wallet); // bytes32(0) si no hay credencial activa
const voter = voterId !== ZeroHash ? await election.getVoter(electionId, voterId) : null;
const credential = voterId !== ZeroHash ? await election.getCredential(electionId, voterId) : null;
const sbtTokenId = credential?.tokenId;
const sbtValid = sbtTokenId ? await credentialContract.isValidFor(sbtTokenId, wallet) : false;
```

- `voterId` en la sesión/BD del backend es la identidad electoral; no depende de la billetera. Si la
  credencial fue revocada, `getVoterIdByWallet` devuelve `0`, pero `getVoter`/`getCredential` siguen
  funcionando con `voterId` para mostrar el historial.
- Para saber si puede votar en una cédula concreta, usar `canVote(electionId, wallet, ballotId)` (la
  cadena evalúa todas las reglas). Para explicar el motivo del rechazo, consultar `getElection`,
  `getVoter`, `getCredential`, `hasVoted` y `getBallot`.

### 11.2 Resultados y auditoría

- Totales por cédula: `getBallots(electionId)` (incluye `totalVotes`, `blankVotes`) o
  `getBallotTally(electionId, ballotId)`.
- Nombres de listas + votos: `getOptions(electionId, ballotId)` o `getBallotTally`.
- Vistas planas para RPC/backend: `getBallotTotalVotes`, `getBallotBlankVotes`, `getOptionVotes`.
- Totales globales: `getElection(electionId).totalVotesCast`.
- Participación: `hasVoted` por votante y cédula; `voterCount` y `totalVotesCast` en `Election`.
- Evidencia: `VoteCast` / eventos de configuración con `txHash`, `blockNumber` y `logIndex`; en el
  frontend usar `ethers` `queryFilter` o `receipt.logs`.
- **Los resultados parciales son públicos en cadena durante la votación.** Ocultarlos en la UI no los
  oculta en la blockchain.

### 11.3 Envío de voto desde Angular (ethers v6, ejemplo)

```ts
// election: ethers.Contract conectado a signer de MetaMask (chainId 31337)
const tx = await election.castVote(electionId, ballotId, optionIdOrZero);
const receipt = await tx.wait(); // mostrar "pendiente" hasta aquí; confirmar si receipt.status === 1
```

- Manejar rechazo del usuario (`ACTION_REJECTED`), red incorrecta y errores personalizados con
  `election.interface.parseError(error.data)`.
- No mostrar el voto como confirmado antes del recibo. El comprobante es evidencia de inclusión, no un
  voto secreto.

---

## 12. Conciliación con el ABI provisional del Carril 2 (backend)

El backend actual fue construido contra un ABI provisional (`backend/abi/VotoChainElectoral.json`,
`"status": "baseline-propuesta-carril-2"`). El ABI definitivo es el de `contracts/exports/abi/`. Esta es
la correspondencia y los cambios que el Carril 2 debe aplicar (Carril 3 no tocó `backend/`):

### 12.1 Funciones

| Provisional (backend) | Definitivo (contrato) | Notas del cambio |
|---|---|---|
| `registrarEleccion(bytes32,string)` | `createElection(bytes32,string)` | Mismo calldata salvo nombre de función. |
| `registrarCedula(bytes32,bytes32,string,uint8)` | `createBallot(bytes32,bytes32,string,uint8,bytes32)` | **Nuevo parámetro `jurisdictionId`**: `0` para Nacional; `departmentId` o `chapterId` (bytes32) para Departamental/Capítulo. |
| `registrarLista(bytes32,bytes32,bytes32,string,uint16,bytes32)` | `addOption(bytes32,bytes32,bytes32,string)` | Desaparecen `numero` y `jurisdictionId`: la jurisdicción vive en la cédula y el número/nombre en `name`. |
| `habilitarParticipante(bytes32,bytes32,bytes32,address,bytes32)` | 1) `registerVoter(bytes32 electionId, bytes32 voterId, bytes32 departmentId, bytes32 chapterId)` (ADMIN) y 2) `issueCredential(bytes32 electionId, bytes32 voterId, address wallet)` (ISSUER) | Ya **no** hay habilitación por cédula ni billetera dentro del padrón. La elegibilidad por cédula se deriva de `departmentId`/`chapterId` + alcance/jurisdicción de la cédula. Son dos transacciones (posiblemente dos firmantes). |
| `setVoterEnabled(electionId, voterId, enabled)` | (nueva) | Deshabilitar/habilitar en Preparación sin tocar credencial. |
| `emitirCredencial(bytes32,bytes32,address)` | `issueCredential(bytes32,bytes32,address)` | Mismo calldata; no devuelve `tokenId` como retorno de tx (se obtiene de `getCredential` o del evento `CredentialIssued`). |
| `revocarCredencial(bytes32,bytes32)` | `revokeCredential(bytes32,bytes32)` | Mismo calldata. |
| — | `replaceWallet(bytes32,bytes32,address)` | Nuevo; solo Preparación. El backend puede exponerlo solo en Preparación o mantener su política restrictiva actual. |
| `abrirEleccion(bytes32)` | `openElection(bytes32)` | Mismo calldata. |
| `cerrarEleccion(bytes32)` | `closeElection(bytes32)` | Mismo calldata. |
| `estadoEleccion(bytes32) → uint8` | `getElectionState(bytes32) → uint8` | Mismo retorno (0/1/2). |
| `estaHabilitado(electionId, ballotId, participantId) → bool` | `canVote(electionId, wallet, ballotId) → bool` (o `isVoterEnabled` + `hasValidCredential`) | `canVote` recibe la billetera y valida estado Abierta, credencial SBT, habilitación, jurisdicción y voto previo. |
| `credencialValida(electionId, participantId) → bool` | `hasValidCredential(electionId, voterId) → bool` | Verifica registro activo y SBT válido para la billetera. |
| `conteoPorLista(electionId, ballotId, listId) → uint256` | `getOptionVotes(electionId, ballotId, optionId) → uint64` | Salida única escalar (compatible con el decodificador actual). |
| `conteoEnBlanco(electionId, ballotId) → uint256` | `getBallotBlankVotes(electionId, ballotId) → uint64` | Salida única escalar. |
| `totalVotosCedula(electionId, ballotId) → uint256` | `getBallotTotalVotes(electionId, ballotId) → uint64` | Salida única escalar. |
| `hasRole(bytes32,address) → bool` | `hasRole(bytes32,address) → bool` | Igual (AccessControl). `keccak256("ADMIN_ELECTORAL")` coincide. |

> **Jurisdicciones con el mapeo actual del backend**: si el backend mantiene
> `bytes32_from_jurisdiction_code(code)` (`keccak256(utf8(codigo))`), debe pasar ese mismo bytes32 como
> `jurisdictionId` en `createBallot` (cédulas Departamental/Capítulo) y como `departmentId`/`chapterId`
> en `registerVoter`; `bytes32(0)` se usa únicamente como `jurisdictionId` de la cédula Nacional y nunca
> como `departmentId`/`chapterId` de un votante. El seed demo usa UUIDs hasheados; mezclar ambas reglas
> haría que un votante no coincida con su cédula.

### 12.2 Eventos

| Provisional (backend) | Definitivo | Argumentos |
|---|---|---|
| `EleccionRegistrada` | `ElectionCreated` | `electionId*`, `name` |
| `CedulaRegistrada` | `BallotCreated` | `electionId*`, `ballotId*`, `scope` (uint8), `jurisdictionId*`, `name` |
| `ListaRegistrada` | `OptionAdded` | `electionId*`, `ballotId*`, `optionId*`, `name` |
| `ParticipanteHabilitado` | `VoterRegistered` (+ `VoterEnabledChanged`, `CredentialIssued`) | `VoterRegistered(electionId*, voterId*, departmentId, chapterId)`; la habilitación por cédula ya no existe como evento |
| `CredencialEmitida` | `CredentialIssued` | `electionId*`, `voterId*`, `wallet*`, `tokenId` (uint256), `issuanceCount` (uint32) |
| `CredencialRevocada` | `CredentialRevoked` | `electionId*`, `voterId*`, `wallet*`, `tokenId` |
| — | `WalletReplaced` | `electionId*`, `voterId*`, `oldWallet*`, `newWallet`, `tokenId` |
| `EleccionAbierta` | `ElectionOpened` | `electionId*`, `openedAt` (uint64) |
| `EleccionCerrada` | `ElectionClosed` | `electionId*`, `closedAt` (uint64) |
| `VotoEmitido` | `VoteCast` | `electionId*`, `ballotId*`, `voterId*`, `optionId` (bytes32; `0x0` = blanco). No incluye `wallet`; `tx.from` es la billetera. |

### 12.3 Checklist concreto para Carril 2

1. `backend/.env.example` y `config.py`: `CONTRACT_ABI_PATH=../contracts/exports/abi/VotoChainElection.json`
   (o copiar `contracts/exports/abi/VotoChainElection.json` a `backend/abi/` y apuntar ahí) y
   `CONTRACT_ADDRESS=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` para local. Retirar el ABI provisional.
2. `backend/app/chain/client.py`: actualizar `required_functions`/`required_events` a los nombres
   definitivos; `get_election_status` debe llamar a `getElectionState`.
3. `backend/app/services/operation_service.py`: actualizar nombres/argumentos según 12.1. Para
   `registerVoter` + `issueCredential`, modelar dos operaciones (admin y emisor) o una operación
   compuesta con dos tx pendientes; el registro de votante ya no incluye billetera.
4. `backend/app/services/sync_service.py`: actualizar `OP_EVENT`/`KNOWN_EVENTS` y el mapeo de args según
   12.2. `WalletReplaced`, `VoterEnabledChanged`, `VoterJurisdictionUpdated` son eventos nuevos a
   indexar. Para `VoteCast`, aplicar la política de privacidad del backend: el evento on-chain contiene
   `voterId` y `optionId`; la proyección local debe guardar solo IDs públicos/`txHash + logIndex` y no
   exponer la selección asociada a identidad/sesión.
5. `backend/app/services/results_service.py`: usar las vistas planas de salida única
   (`getOptionVotes`, `getBallotBlankVotes`, `getBallotTotalVotes`) en lugar de los nombres provisionales.
6. `backend/app/services/wallet_service.py`: la vinculación de billetera sigue siendo off-chain con
   desafío firmado; para reflejar elegibilidad on-chain usar `canVote`/`hasValidCredential`. El
   reemplazo on-chain (`replaceWallet`) solo es posible en Preparación; el backend puede mantener su
   regla más estricta actual o habilitarlo en Preparación.
7. Datos demo: `contracts/exports/demo-seed.json` contiene los UUID públicos, bytes32, billeteras y
   resultados esperados para alinear el seed de PostgreSQL con la cadena (ver sección 13).

---

## 13. Escenario demo (`demo-seed.json`)

Generado por `npm run seed:local` contra el despliegue local. Contiene UUIDs fijos (públicos) que
backend/frontend pueden replicar en sus seeds/BD. Resumen:

- **Elección**: `e1000000-0000-4000-8000-000000000001` — "Elecciones Generales CIP 2026 (Demo)"
  (`electionId = 0x8583f4982775fe4f6e6f37da08b1d6d402381f6d160e42e16ba5419ea8dced6f`). Queda **Abierta**.
- **Departamentos**: Lima (`a0000000-0000-4000-8000-000000000001`),
  Arequipa (`a0000000-0000-4000-8000-000000000002`).
- **Capítulos**: Lima Centro (`c0000000-0000-4000-8000-000000000001`),
  Lima Norte (`c0000000-0000-4000-8000-000000000002`),
  Arequipa Sur (`c0000000-0000-4000-8000-000000000003`).
- **Cédulas**:
  - `nacional` (`b0000000-0000-4000-8000-000000000001`) — Consejo Nacional, ámbito Nacional, 3 listas.
  - `departamental_lima` (`b0000000-0000-4000-8000-000000000002`) — Consejo Departamental - Lima,
    ámbito Departamental, jurisdicción `departmentId` de Lima, 2 listas.
  - `capitulo_lima_centro` (`b0000000-0000-4000-8000-000000000003`) — Capítulo - Lima Centro, ámbito
    Capítulo, jurisdicción `chapterId` de Lima Centro, 2 listas.
- **Votantes** (cuentas Hardhat #1..#6):

| voterId (UUID) | Cuenta | Billetera | Departamento / Capítulo | Habilitado | Credencial | Votos precargados |
|---|---|---|---|---|---|---|
| `votante_1` `f0000000-...-0001` | #1 | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | Lima / Lima Centro | Sí | Activa | Ninguno (demo en vivo: 3 cédulas) |
| `votante_2` `...0002` | #2 | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | Lima / Lima Centro | Sí | Activa | Nacional L1, Departamental L1, Capítulo L2 |
| `votante_3` `...0003` | #3 | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | Lima / Lima Norte | Sí | Activa | Nacional L2, Departamental blanco |
| `votante_4` `...0004` | #4 | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | Arequipa / Arequipa Sur | Sí | Activa | Nacional blanco |
| `votante_5` `...0005` | #5 | `0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc` | Lima / Lima Centro | **No** | Activa | Ninguno (`VoterNotEnabled` al votar) |
| `votante_6` `...0006` | #6 | `0x976EA74026E726554dB657fA54763abd0C3a0aa9` | Arequipa / Arequipa Sur | Sí | **Sin emitir** | Ninguno (`NoCredentialForWallet` al votar) |

- **Resultados tras el seed** (6 votos precargados, verificados on-chain; `SEED_SKIP_VOTES=1` omite los
  votos y deja todo en cero):
  - Nacional: total 3 · blanco 1 · Lista 1 = 1 · Lista 2 = 1 · Lista 3 = 0.
  - Departamental Lima: total 2 · blanco 1 · Lista 1 = 1 · Lista 2 = 0.
  - Capítulo Lima Centro: total 1 · blanco 0 · Lista 1 = 0 · Lista 2 = 1.
  - Total general: 6 votos.
- `demo-seed.json` incluye `transactions` (pasos del seed con `hash` y `blockNumber`), `precastVotes`
  (con `txHash`) y `results` (lectura on-chain), útiles para la pantalla de auditoría.

---

## 14. Testnet EVM (preparado, **no desplegado**)

La configuración vive en `contracts/hardhat.config.js` y `contracts/.env.example`. **No** hay claves
privadas en el repositorio. Variables:

| Variable | Uso |
|---|---|
| `TESTNET_RPC_URL` | URL RPC de la testnet (proveedor o pública). |
| `TESTNET_CHAIN_ID` | chainId de la testnet (por defecto `11155111` Sepolia). |
| `TESTNET_DEPLOYER_PRIVATE_KEY` | Clave de la cuenta que firma el despliegue (solo en `.env` local, con fondos de prueba). |
| `ADMIN_ELECTORAL_ADDRESS` | Cuenta que recibe `ADMIN_ELECTORAL_ROLE` (por defecto, la desplegadora). |
| `CREDENTIAL_ISSUER_ADDRESS` | Cuenta que recibe `CREDENTIAL_ISSUER_ROLE` (por defecto, la desplegadora). |
| `CONFIRM_TESTNET_DEPLOY` | Debe ser exactamente `I_UNDERSTAND_DEPLOY_TO_TESTNET`; sin esto el script rechaza redes distintas de `localhost`/`hardhat`. |
| `SEED_VOTER_PRIVATE_KEYS` | Opcional (solo demo autorizada en testnet): 6 claves privadas de cuentas votante de prueba separadas por coma; nunca en el repo. |

Procedimiento cuando el propietario autorice (no ejecutado en esta entrega):

```powershell
cd contracts
Copy-Item .env.example .env   # completar variables reales solo en tu maquina
npm run compile
npm run deploy:testnet        # genera exports/deployments/testnet.json (ignorado por git) y actualiza ABI
```

Notas:

- El contrato se compila para EVM **Cancun** (`evmVersion: "cancun"`; OpenZeppelin 5.7 usa `MCOPY`).
  Verificar que la testnet destino soporte Cancun (Sepolia sí; la mayoría de testnets EVM actuales sí).
- Los manifiestos/seed de redes externas están en `.gitignore` para no publicar direcciones efímeras
  sin revisión. El ABI es el mismo en todas las redes.
- Para el backend en testnet: sobrescribir `CHAIN_RPC_URL`, `CHAIN_ID`, `CONTRACT_ADDRESS` y
  `CONTRACT_ABI_PATH` por entorno. `CHAIN_ADMIN_ROLE` puede quedar vacío.
- **No** se ha ejecutado ningún despliegue en testnet, VPS ni publicación de claves.

---

## 15. Seguridad, privacidad y alcance

### 15.1 Garantías del MVP (verificadas por tests)

- Control de acceso on-chain por roles; ninguna cuenta sin rol puede configurar, registrar, emitir,
  revocar, abrir ni cerrar. El contrato electoral es el único minter del SBT.
- SBT intransferible (ERC-721 + ERC-5192): transferencias y aprobaciones bloqueadas; solo el emisor
  autorizado (vía contrato electoral con `MINTER_ROLE`) acuña y revoca.
- Identidad electoral estable por `voterId`: el voto único se aplica por `(electionId, voterId, ballotId)`;
  revocar/reemitir o reemplazar billetera en Preparación no permite doble voto.
- Ventana de cambios: padrón, configuración y emisión/reemplazo de billetera solo en Preparación;
  revocación en Preparación/Abierta; en Cerrada no se revoca ni se vota.
- Validación completa en voto: elección abierta, cédula existente, billetera con credencial activa
  confirmada en el SBT, votante habilitado, jurisdicción, opción válida o blanco, voto único.
- Límites acotados (16 cédulas, 64 opciones, 100 por página) evitan bucles sin cota; bytecode desplegado
  de `VotoChainElection` = 17,489 bytes (≈ 17.1 KiB, < 24 KiB EIP-170).
- Sin PII en cadena: solo UUID hasheados, direcciones, nombres de elección/cédula/lista y conteos.
- Consultas de resultados/auditoría públicas para transparencia; sin escritura para votantes sobre
  configuración ni para auditores.

### 15.2 Limitaciones explícitas (no ocultar en la presentación)

- **Secreto electoral**: no existe. En una EVM convencional la transacción vincula billetera
  (`msg.sender`), `voterId` y `optionId`; el estado y los eventos `VoteCast` revelan la selección y
  permiten resultados parciales durante la votación. Ocultarlos en la UI no los oculta en la cadena.
- **No** hay pruebas de conocimiento cero, nullifiers anónimos, cifrado de votos hasta el cierre,
  descifrado distribuido, relayer, multifirma avanzada, ni red Hyperledger Besu con anclaje público.
  No afirmar que existen.
- **Identidad**: se basa en usuarios/datos de prueba; no hay integración con el padrón oficial del CIP
  ni prueba de que una persona física corresponda a un `voterId`.
- **Recuperación de billetera**: no implementada. En Abierta/Cerrada no se puede reemplazar billetera;
  si se pierde la clave durante la votación, el votante no puede votar (salvo que ya haya votado).
  Revocar en Abierta inutiliza la credencial para el resto de la elección (no se reemite).
- **Autoridades**: `ADMIN_ELECTORAL` y `CREDENTIAL_ISSUER` son cuentas privilegiadas (en local, la
  cuenta #0; en producción deberían separarse y protegerse). `DEFAULT_ADMIN_ROLE` puede reasignar roles;
  no hay timelock ni multisig. Un emisor comprometido puede revocar credenciales durante Abierta (no
  alterar votos ya emitidos ni crear votos).
- **Sin proclamación**: no hay estado `Proclamada` ni acta de proclamación; el cierre deja la elección en
  `Cerrada` y los resultados son los conteos on-chain.
- **Cancelación/reinicio**: no existe función para cancelar una elección abierta ni para reabrirla.
- **Escala**: pensado para demo académica; un bucle de apertura recorre como máximo 16 cédulas; las
  consultas de votantes son paginadas; no se indexan votantes on-chain salvo por IDs.
- **ABI/eventos**: cualquier cambio futuro debe coordinarse; los carriles 1 y 2 dependen de esta
  interfaz `1.0.0`.

---

## 16. Comandos útiles

```powershell
cd contracts
npm install
npm run compile          # hardhat compile
npm test                 # 47 tests (Hardhat + Chai)
npm run export           # regenera exports/abi/*.json
npm run node             # nodo local 127.0.0.1:8545 chainId 31337 (dejar corriendo)
# en otra terminal:
npm run deploy:local     # despliega, asigna roles, exporta ABI y deployments/localhost.json
npm run seed:local       # crea escenario demo, emite credenciales, abre y precarga 6 votos
# o ambos: npm run demo:local
$env:SEED_SKIP_VOTES="1"; npm run seed:local   # escenario sin votos precargados
```

Cada vez que se reinicia el nodo Hardhat hay que volver a ejecutar `npm run deploy:local` y
`npm run seed:local` (el estado en memoria se pierde; las direcciones locales se repiten).
