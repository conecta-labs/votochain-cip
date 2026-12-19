# VotoChain CIP · Frontend (Carril 1)

Aplicación **Angular 22 standalone** con **TypeScript estricto**, **signals**, **OnPush**, **Tailwind CSS 4**, **`@conecta-labs/ui@^0.17.0`**, **Ethers v6** y **MetaMask / EIP-1193** para el MVP académico VotoChain CIP.

> Prototipo académico. No es una elección oficial del CIP, no usa datos reales de colegiados y **no ofrece anonimato fuerte del voto**: en una cadena EVM convencional la billetera emisora y la selección pueden correlacionarse públicamente. Los límites completos se muestran en la propia app (`/app/limites`).

## 1. Requisitos

- Node.js ≥ 22.22.3 (probado con Node 24.19 y npm 12.0.2).
- Acceso de lectura a GitHub Packages para `@conecta-labs/ui` (el repo **no** contiene tokens).
- Navegador con MetaMask para el flujo integrado de firma/transacción.

`.npmrc` del proyecto solo declara el registry:

```ini
@conecta-labs:registry=https://npm.pkg.github.com
```

El token (`read:packages`) debe estar fuera del repo: en tu `~/.npmrc` o como `NODE_AUTH_TOKEN` / `NPM_TOKEN` en el entorno o CI. Nunca lo escribas en `.npmrc`, `.env` ni archivos versionados.

## 2. Instalación y comandos

```powershell
cd frontend
npm install
npm start          # http://localhost:4200
npm test           # 11 archivos / 63 tests (Vitest + Angular unit-test)
npm run typecheck  # tsc app + spec sin emitir
npm run build      # build de producción en dist/frontend
```

Variables de entorno de build: **ninguna**. Toda la configuración es runtime y pública.

## 3. Configuración runtime (sin secretos)

`public/config.json` se carga antes del bootstrap (`provideRuntimeConfig` + `fetch('config.json', { cache: 'no-store' })`). No requiere rebuild para cambiar API, red o contrato.

```json
{
  "dataSource": "temporary-demo",
  "allowTemporaryDemo": true,
  "apiUrl": "http://localhost:8000/api/v1",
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

| Campo | Uso |
|---|---|
| `dataSource` | `"api"` (flujo integrado real) o `"temporary-demo"` (solo lectura para revisar UI mientras no esté publicado el backend/OpenAPI). |
| `allowTemporaryDemo` | Interruptor de seguridad: si es `false`, aunque `config.json` pida demo se fuerza `"api"` y se muestra aviso. |
| `apiUrl` | Base de FastAPI; el interceptor añade `Authorization: Bearer <JWT>` solo a esta URL. |
| `chain.chainId` / `chainName` | Red EVM esperada en MetaMask. |
| `chain.rpcUrl` | RPC de solo lectura para el contrato; las lecturas no dependen de la red activa en MetaMask. |
| `chain.contractAddress` | `VotoChainElection` (ABI v1.0.0). Obligatorio en `"api"`. |
| `chain.credentialContractAddress` | `VotoChainCredential` (SBT ERC-5192). Si se omite, se intenta resolver con `credentialContract()` del contrato electoral. |
| `chain.explorerBaseUrl` | Opcional (p. ej. `https://sepolia.etherscan.io`). Si está vacío no se muestran enlaces externos. |
| `chain.nativeCurrency` | Parámetros para `wallet_addEthereumChain` cuando MetaMask responde 4902. |

### Estado de la integración al entregar

Los Carriles 2 y 3 **ya publicaron** en `origin/main`:
- Contratos + ABI v1.0.0 + manifiesto + seed (`contracts/exports/`, `docs/INTEGRACION*.md`).
- Backend FastAPI + PostgreSQL + `docs/openapi.yaml` + `docs/INTEGRACION_BACKEND.md`.
- El frontend **consume el ABI final** (copiado a `frontend/src/app/core/chain/abi/`) y el **OpenAPI real** (`/api/v1`): auth, catálogo, participación, wallet (`/wallet/challenge`, `/wallet/verify`), padrón (`/admin/elections/{id}/roll`), operaciones on-chain (`/admin/elections/{id}/operations` → firma de `call.data` con MetaMask → `/chain-operations/{id}/tx` → `/verify`), eventos y operaciones de auditoría.

Sin embargo, `public/config.json` arranca en **`temporary-demo`** para que la interfaz sea navegable y revisable sin levantar PostgreSQL/Hardhat/API:

- El banner ámbar **“Modo demostración temporal”** aparece en login y en todas las pantallas internas; las cifras demo están marcadas y **no hay hashes, votos, credenciales ni recibos confirmados simulados**.
- Todos los botones de escritura (vincular billetera, emitir voto, abrir/cerrar elección, emitir/revocar credencial, crear usuarios/elecciones/cédulas/listas) están deshabilitados o responden `DEMO_READ_ONLY`; no se simula éxito.
- Para el **flujo integrado real**: copia `public/config.example.json` sobre `public/config.json` (`dataSource: "api"`, `allowTemporaryDemo: false`, direcciones locales ya cargadas), levanta Hardhat + contratos + seed, PostgreSQL/seed y FastAPI. El gate MetaMask sigue siendo obligatorio. Ver [`docs/INTEGRACION-FRONTEND.md`](docs/INTEGRACION-FRONTEND.md).

## 3.1 MetaMask obligatorio (EIP-1193)

MetaMask es la **única billetera/firmante** de la app. No hay billeteras simuladas, claves privadas ni firmantes locales en Angular, backend ni repo. La app detecta `window.ethereum`, y para **operar cualquier panel autenticado** exige MetaMask conectada y en la red configurada (`chainId`, por defecto Hardhat local `31337`).

Secuencia implementada:

1. `Login` autentica contra FastAPI (o acceso demo temporal) y, si la billetera no está lista, redirige a `/app/conectar?returnUrl=...`.
2. `/app/conectar` es el gate obligatorio: si `window.ethereum` no existe, muestra aviso claro con enlace oficial de instalación (`https://metamask.io/download/`); si existe, el botón **Conectar MetaMask** ejecuta `eth_requestAccounts`.
3. Se consulta `eth_chainId`. Si no coincide con `config.chain.chainId`, se muestra **Cambiar a <red>** que ejecuta `wallet_switchEthereumChain`; si MetaMask responde `4902` (red desconocida), ejecuta `wallet_addEthereumChain` con RPC, nombre, moneda y explorador opcional de `config.json`.
4. Se muestran dirección y red activas. Al quedar conectada y en la red correcta se navega automáticamente al destino.
5. Se escuchan `accountsChanged`, `chainChanged` y `disconnect`: si la billetera se desconecta o cambia a una red incorrecta dentro de un panel, el shell redirige de nuevo a `/app/conectar`. Si cambia la cuenta, se muestra alerta explícita y se bloquean las operaciones que exigen coincidencia con la billetera vinculada.
6. `voto-wallet-connect` permite conectar/desconectar (desconexión local; MetaMask no permite revocación remota), cambiar de red y firmar el desafío de vinculación con `personal_sign`; el voto y las acciones administrativas se envían firmadas por MetaMask y esperan el recibo real.
7. Errores explícitos cubiertos: MetaMask no instalado, extensión bloqueada/no disponible, solicitud pendiente (`-32002`), conexión rechazada (`4001`), firma rechazada (`ACTION_REJECTED`/`4001`), red incorrecta, cuenta cambiada, cuenta sin rol (`403`/`NotAuthorized`), credencial revocada/no válida, transacción pendiente/confirmada/fallida/reemplazada (`TRANSACTION_REPLACED`), API caída.

El portal público (`/`) sigue siendo informativo y ofrece el CTA **Conectar MetaMask** en la cabecera (abre el panel de billetera/red); no exige conexión para leer su contenido.

### Importar cuentas de prueba de Hardhat en MetaMask (solo demo local)

Las claves de prueba de Hardhat son **públicas y exclusivamente para desarrollo local**; nunca uses claves reales ni las destines a fondos reales ni las escribas en el repo, backend o archivos de configuración.

1. En `contracts/` (Carril 3), ejecuta `npm install` y luego `npm run node`. Hardhat imprime 20 cuentas de prueba con su clave privada y el mnemonic de desarrollo (solo red local `31337`).
2. En otra terminal, dentro de `contracts/`, ejecuta `npm run deploy:local` y `npm run seed:local` (o `npm run demo:local`). El manifiesto queda en `contracts/exports/deployments/localhost.json` y el escenario en `contracts/exports/demo-seed.json`. Las direcciones locales deterministas ya están en `public/config.example.json`: `VotoChainElection 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`, `VotoChainCredential 0x5FbDB2315678afecb367f032d93F642f64180aa3`.
3. En MetaMask añade la red local: nombre `VotoChain Local (Hardhat)`, RPC `http://127.0.0.1:8545`, chainId `31337` (`0x7a69`), símbolo `ETH` (la app también puede agregarla automáticamente si `wallet_switchEthereumChain` devuelve `4902` y `config.chain` coincide).
4. En MetaMask elige **Importar cuenta** y pega una de las claves privadas de prueba impresas por `hardhat node` (solo para esta red local). La cuenta #0 concentra en la demo local los roles de despliegue, `ADMIN_ELECTORAL_ROLE` y `CREDENTIAL_ISSUER_ROLE`; las cuentas #1..#6 son votantes del seed (la #1 no tiene votos previos y sirve para la demo en vivo). Revisa `contracts/README.md` §3 para el detalle de cuentas y votos precargados.
5. Copia `public/config.example.json` sobre `public/config.json` (`dataSource: "api"`, `allowTemporaryDemo: false`). El frontend nunca conoce ni solicita las claves privadas: solo recibe la cuenta y las firmas desde MetaMask. Si reinicias el nodo Hardhat, vuelve a ejecutar `deploy:local` + `seed:local` y borra la actividad de la cuenta en MetaMask (nonces locales).

Para testnet, define `chain.chainId`, `chainName`, `rpcUrl`, `contractAddress` y `explorerBaseUrl` en `config.json` e importa en MetaMask una cuenta de prueba financiada solo con ETH de testnet. En producción se usaría una billetera autorizada real; este MVP no es apto para elecciones reales.

### Cómo retirar el adaptador temporal en la integración final

1. El ABI v1.0.0 ya está copiado en `src/app/core/chain/abi/`. Si el contrato cambia, reemplazar esos JSON desde `contracts/exports/abi/` y ajustar `contract.service.ts`, `electoral-operations.service.ts`, `contract-error.ts` y sus tests.
2. Cambiar `public/config.json` a `"dataSource": "api"`, `allowTemporaryDemo: false` y verificar direcciones/red.
3. En `src/app/app.config.ts`, eliminar las factories que eligen `Temporary*` y registrar directamente `HttpAuthGateway`, `HttpElectoralApi` y `ContractService`.
4. Eliminar `src/app/core/temporary/`, `src/app/core/temporary/temporary-adapters.spec.ts`, el bloque de acceso rápido demo en `login.page.*` y el `app-demo-mode-banner` de las plantillas.
5. Si el entorno integrado pasa a ser permanente, eliminar el modo demo y las referencias a `Temporary*`. El backend/OpenAPI ya están publicados; cualquier cambio de contrato/API debe reflejarse en `HttpElectoralApi`, `api.mappers.ts`, `contract.service.ts` y tests. Correr `npm test`, `npm run build` y QA E2E contra API/contrato reales.

## 4. Rutas y roles

| Ruta | Acceso | Pantalla |
|---|---|---|
| `/` | Público | Portal electoral institucional |
| `/login` | Público (invitados) | Login real JWT + acceso rápido solo en modo demo |
| `/app/conectar` | Autenticado | Gate obligatorio MetaMask + red configurada |
| `/app/votante` | `VOTANTE` | Panel: credencial SBT, billetera, progreso de las 3 cédulas |
| `/app/votante/cedula/:ballotId?electionId=...` | `VOTANTE` | Cédula digital con `ui-choice-group`, confirmación modal y estado de transacción |
| `/app/votante/comprobante/:operationId` | `VOTANTE` | Comprobante verificable con hash/bloque/logIndex y advertencia de no anonimato |
| `/app/admin` | `ADMIN_ELECTORAL` | Elecciones, cédulas/listas, padrón/credenciales y usuarios |
| `/app/auditoria` | `ADMIN_ELECTORAL`, `PERSONERO_AUDITOR` | KPIs, resultados por cédula desde el contrato, gráfico, eventos y sincronizaciones |
| `/app/limites` | Autenticados | Límites y alcance del MVP |
| `/forbidden` | Público | Acceso no autorizado |

La UI **solo oculta/muestra** según el rol. La autorización real vive en FastAPI y en el contrato; el contrato no confía en roles enviados por el frontend.

## 5. Arquitectura de servicios

```text
src/app/core/
  config/       runtime-config.service (fetch config.json + validación)
  http/         api-client.service, auth.interceptor, api-error.interceptor, api-error
  auth/         auth.models, auth-session.store, auth.service, auth.gateway, auth.guards
  wallet/       wallet.service (EIP-1193), wallet-link.service (desafío firmado)
  chain/        contract.abi (ABI v1.0.0 importado), abi/*.json, contract.service (Ethers v6), contract-error, uuid-bytes32
  api/          electoral-api (contrato), http-electoral.api, api.mappers
  operations/   transaction-tracker.service, electoral-operations.service, tx.models
  temporary/    ADAPTADOR TEMPORAL de solo lectura (a eliminar en integración final)
src/app/shared/
  electoral-view.service.ts (compone API + cadena)
  components/   voto-wallet-connect, voto-tx-status, voto-credential-status, voto-receipt-card, wallet-menu, brand-mark, demo-mode-banner
src/app/features/
  portal, auth, voter, admin, audit, limits, status
src/app/layout/app-shell/
```

Decisiones clave:

- **IDs**: UUID público → `bytes32 = keccak256(utf8(uuid))`; voto en blanco = `bytes32(0)` (`ZeroHash`); `scope`: 0 Nacional / 1 Departamental / 2 Capítulo. Implementado y probado en `core/chain/uuid-bytes32.ts`.
- **Rutas y operaciones**: catálogo, `GET /me/elections/{id}/participation`, wallet (`/wallet/challenge`, `/wallet/verify`), jurisdicciones (`GET /jurisdictions`), usuarios (`GET/POST /admin/users`, `PATCH /admin/users/{id}`, `DELETE /admin/users/{id}/wallet`), padrón (`/admin/elections/{id}/roll`), operaciones (`/admin/elections/{id}/operations` → firma `call.data` con MetaMask → `/chain-operations/{id}/tx` → `/verify`), eventos (`/elections/{id}/audit/events`), operaciones de auditoría (`/chain-operations`) y bitácora administrativa (`/audit/log`, global, saneada). El voto va directo al contrato; el backend arma el calldata administrativo y verifica recibo + evento + rol antes de marcar `confirmed`. Los formularios de cédula y usuario usan `ui-searchable-select` alimentado por `GET /jurisdictions`; la pestaña Usuarios permite editar nombre/estado/contraseña/jurisdicción y revocar la billetera vinculada.
- **Contrato real (v1.0.0)**: `VotoChainElection` + SBT `VotoChainCredential`; lecturas `getElection`, `getVoterIdByWallet`, `getVoter`, `getCredential`, `hasValidCredential`, `isValidFor`, `canVote`, `hasVoted`, `getBallotTally`; voto `castVote` y `sendCall` con el calldata del backend. La confirmación del voto exige recibo `status === 1`, evento `VoteCast(electionId, ballotId, voterId, optionId)` y `hasVoted`.
- **Roles**: `ADMIN_ELECTORAL`, `VOTANTE`, `PERSONERO` (el frontend normaliza `PERSONERO` a su rol interno `PERSONERO_AUDITOR` y envía `PERSONERO` a la API). En cadena: `ADMIN_ELECTORAL_ROLE`, `CREDENTIAL_ISSUER_ROLE`, `MINTER_ROLE` (SBT). La UI solo oculta/muestra; FastAPI y el contrato validan la autorización real.
- **Sesión**: JWT en memoria + `sessionStorage` (se borra al cerrar la pestaña; nunca `localStorage`). El interceptor solo lo envía a `apiUrl`. Un 401 cierra sesión y redirige a `/login?expired=1`.
- **Billetera**: `eth_requestAccounts`, `eth_chainId`, `wallet_switchEthereumChain`, `wallet_addEthereumChain` (4902), `accountsChanged`, `chainChanged`, `disconnect`, `personal_sign` con verificación local de firma recuperada. No se piden ni almacenan claves privadas.
- **Vinculación**: `POST /wallet/challenge` → firma `personal_sign` del mensaje exacto → `POST /wallet/verify`. Desafío de un solo uso, con expiración validada y dirección ligada a la cuenta conectada. La UI bloquea reemplazar una billetera ya vinculada.
- **Voto**: sale de la billetera del votante directo al contrato con Ethers (`castVote`). El backend no recibe la selección. La página bloquea doble envío (`findActive` por `vote:electionId:ballotId`) y la máquina de estados es `signing → pending → confirmed | failed | rejected`.
- **Confirmación estricta**: una operación solo pasa a `confirmed` con recibo minado `status === 1`; para votos además se exige evento `VoteCast` con `txHash`/`logIndex` y `hasVoted === true` leído del contrato. Un recibo sin evidencia, status 0, transacción reemplazada/cancelada o error de red **no** se muestra como confirmado. Las operaciones pendientes se reconcilian tras recargar (`sessionStorage` + `waitForTransaction`).
- **Errores**: `AppError` con código/mensaje en español; errores de wallet (`4001`, `-32002`, `4902`, cuenta cambiada, firma inválida), API (`0/401/403/404/409/422/5xx`, `detail` FastAPI) y contrato (`AlreadyVoted`, `ElectionNotOpen`, `ElectionClosed`, `NotEligible`, `InvalidCredential`, `InvalidOption`, `InvalidBallot`, `NotAuthorized`, `TX_REPLACED`, etc.).
- **Resultados/auditoría**: totales y participación se leen de la cadena; la API solo aporta metadatos y proyección de eventos con `txHash + logIndex`. El explorador solo se enlaza si `explorerBaseUrl` está configurado.

## 6. Pruebas y QA

- `npm test`: **11 archivos / 63 tests** en verde (config runtime, roles/JWT, errores API, mappers de jurisdicciones/bitácora, UUID→bytes32, ABI v1.0.0 y errores de contrato, wallet EIP-1193, gate de billetera, máquina de estados de voto/admin con operaciones backend, adaptador temporal). Backend: **78/78 tests** en verde (incluye regresión de migración PostgreSQL).
- `npm run build`: build de producción OK (inicial ~1.46 MB raw / ~258 KB transfer; gráficos ECharts en chunk lazy de auditoría ~649 KB).
- QA visual con Chrome headless vía Playwright (script temporal fuera del repo, resultados en `docs/qa/qa-results.json` y capturas en `docs/qa/`): **21/21 vistas** a 1440×900 y 390×844 sin overflow horizontal (`docOverflow=0`) y 0 errores de consola en portal, login, gate `/app/conectar`, panel, cédula, modal, admin (elecciones, cédulas, padrón, usuarios, modal de usuario), y auditoría (incluye resultados, eventos, operaciones y bitácora). Para el QA se inyectó un doble EIP-1193 controlado **solo en el arnés de Playwright** (no en la app) para simular MetaMask conectada en chainId 31337; la app siempre usa `window.ethereum` real.
- **E2E de integración real** (`docs/E2E-INTEGRACION.md`, reporte y capturas en `docs/qa/e2e/`): ejecutado contra el stack completo **Docker Compose** (PostgreSQL + migración + FastAPI + frontend Angular/Nginx en `:8080` con `config.json` runtime `apiUrl=/api/v1`) + Hardhat + contratos v1.0.0 + seed. Un arnés Playwright con puente EIP-1193 que firma `personal_sign`/`eth_sendTransaction` reales con cuentas de prueba Hardhat (fuera del repo) recorrió: login admin → gate → 15 operaciones administrativas por backend/MetaMask → vinculación de billetera del votante → **edición de usuario (PATCH) y revocación de billetera (éxito y 409 bloqueado)** → voto directo al contrato → comprobante → bloqueo de doble voto → cierre → auditoría del personero con **bitácora administrativa**. **84 aserciones en verde**; voto `0x21cb44a6…d7daa43`, tally `[1,0,0]`, 15/15 operaciones `confirmed`, 16 eventos indexados sin `voterId` en `VoteCast`. El único mensaje de consola registrado es el `409` esperado de la prueba negativa de revocación.
- **Extensión MetaMask real**: se probó la extensión oficial 13.61.1 (onboarding con la frase de Hardhat, desbloqueo, inyección de `window.ethereum` y apertura de `notification.html`), pero el popup de aprobación de conexión no renderiza bajo el navegador automatizado (devuelve `4001`). La aprobación manual con la extensión real en un navegador normal queda como verificación manual recomendada; el E2E usa el puente EIP-1193 con firmas reales.
- **Migración PostgreSQL**: el fallo detectado en `0001_initial_initial_schema.py` quedó corregido en `c897e89` (`sa.UniqueConstraint('code')` antes de la FK + test de regresión) y el `docker compose` completo (incluido build frontend con `NPM_TOKEN` y `config.json` runtime) fue validado en esta iteración; se agregó `.dockerignore` en la raíz para excluir `node_modules`/`dist` del contexto de build.

## 7. Inventario, QA y contrato de integración

- [`docs/QA-VISUAL.md`](docs/QA-VISUAL.md) — resumen de QA visual 1440/390, capturas y resultados.
- [`docs/E2E-INTEGRACION.md`](docs/E2E-INTEGRACION.md) — E2E contra Hardhat + contratos + backend reales, evidencia y hallazgos.
- [`docs/INVENTARIO-COMPONENTES.md`](docs/INVENTARIO-COMPONENTES.md)
- [`docs/INTEGRACION-FRONTEND.md`](docs/INTEGRACION-FRONTEND.md) — endpoints FastAPI y ABI v1.0.0 consumidos, operaciones on-chain y adaptador temporal.

## 8. Seguridad y límites

- No hay claves privadas, tokens ni secretos en el repo. No se despliega nada desde el frontend.
- No se afirma anonimato electoral: el comprobante, la cédula, el portal y la pantalla de límites lo advierten explícitamente.
- Los datos de colegiados, listas y candidatos son ficticios; no hay integración con el padrón oficial del CIP.
- Este MVP no implementa cifrado del voto, ZKP, nullifiers anónimos, relayer, multifirma avanzada ni consorcio Hyperledger Besu.
