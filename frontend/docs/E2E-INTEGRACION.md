# E2E de integración real — VotoChain CIP Frontend (Carril 1)

Fecha: 2026-12-19. Prueba ejecutada con el stack completo real levantado con Docker Compose:

| Componente | Detalle |
|---|---|
| Cadena | Hardhat local `chainId 31337` (`http://127.0.0.1:8545`) |
| Contratos | ABI v1.0.0 desplegados con `npm run deploy:local`: `VotoChainCredential 0x5FbDB2315678afecb367f032d93F642f64180aa3`, `VotoChainElection 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` |
| Backend | `docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build` (PostgreSQL 16 + migración + FastAPI + worker embebido) |
| Frontend | Contenedor `frontend` (build Angular en Docker + Nginx) en `http://127.0.0.1:8080`; `config.json` generado en runtime con `apiUrl: /api/v1` (proxy Nginx → `api:8000`) |
| Datos | `--profile seed run --rm seed` (`python -m app.scripts.seed_demo`) |
| Navegador | Chrome headless vía Playwright Core + puente EIP-1193 en el arnés (firma real con cuentas de prueba Hardhat #0..#3; las claves solo viven en el script temporal fuera del repo) |

El arnés E2E inyecta un puente **EIP-1193** solo en el contexto de Playwright. El puente implementa `eth_requestAccounts`, `eth_chainId`, `personal_sign` (EIP-191 real con `ethers.Wallet`) y `eth_sendTransaction` (firma y envía con cuentas de prueba Hardhat #0 admin/emisor, #1 votante1, #2 personero y #3 votante2), y reenvía las lecturas al RPC local. La app sigue usando exclusivamente `window.ethereum`. **Las claves de prueba Hardhat solo viven en el script temporal fuera del repo; no están en el repositorio.**

## Resultado

- **84 aserciones en verde, 39 pasos registrados.**
- **0 `pageerror`**; en la corrida se registró 1 mensaje de consola de red (`Failed to load resource: 409`) producido intencionalmente por la prueba negativa de revocación bloqueada; la UI mostró el error del backend y el arnés ya lo clasifica como `expectedHttpConsole` (el JSON de evidencia conserva el volcado previo al filtro).
- Reporte: [`qa/e2e/e2e-report.json`](qa/e2e/e2e-report.json).
- Capturas: [`qa/e2e/`](qa/e2e/).

| Captura | Evidencia |
|---|---|
| `01-admin-final.png` | Administración con operaciones confirmadas |
| `02-votante-vinculado.png` | Panel del votante con billetera vinculada por desafío firmado |
| `03-admin-padron-sbt.png` | Padrón con credencial SBT emitida y verificada on-chain |
| `04-cedula-nacional.png` | Cédula Consejo Nacional abierta para votar |
| `05-comprobante.png` | Comprobante con `txHash`, bloque, `logIndex`, evento `VoteCast` verificado y aviso de no anonimato |
| `05b-cedula-ya-votada.png` | Cédula ya votada en una sesión nueva: sin botón de emisión (doble voto bloqueado en UI) |
| `06-auditoria.png` | Auditoría del personero: resultados, eventos, operaciones confirmadas y **bitácora administrativa** |

## Recorrido verificado (corrida completa)

1. **Salud**: `/api/v1/health` vía Nginx OK con cadena alcanzable y contrato presente; RPC `chainId 31337`; logins API admin, votante1, votante2 y personero.
2. **Gate MetaMask**: login admin → `/app/conectar` → **Conectar MetaMask** → `/app/admin`.
3. **Operaciones administrativas por backend + MetaMask** (cada una abrió modal, firmó el `call.data` real y esperó recibo + verificación del backend):
   - `REGISTRAR_ELECCION` (1), `REGISTRAR_CEDULA` (3), `REGISTRAR_LISTA` (7), `HABILITAR_PARTICIPANTE` (1), `EMITIR_CREDENCIAL` (1), `ABRIR_ELECCION` (1), `CERRAR_ELECCION` (1).
   - Backend: **15/15 operaciones `confirmed`** con `tx_hash` real; `electionExists=true`, `isVoterRegistered=true`, `hasValidCredential=true`, estado on-chain `1 → 2`.
4. **Vinculación de billetera**: votante1 → gate → panel → **Firmar y vincular billetera** → `POST /wallet/challenge` + `personal_sign` real + `POST /wallet/verify` → billetera `0x7099…79C8` (cuenta Hardhat #1); `getVoterIdByWallet` = `keccak256(uuid votante1)`.
5. **Usuarios — nuevas acciones cubiertas**:
   - **Revocar billetera (éxito)**: votante2 vincula su cuenta Hardhat #3 y el admin revoca el vínculo desde la pestaña **Usuarios**; `DELETE /admin/users/{id}/wallet` responde OK, `GET /wallet/status` queda `wallet=null` y la fila desaparece del botón.
   - **Editar usuario (`PATCH /admin/users/{id}`)**: el admin abre **Editar** en votante6, cambia nombre y estado a `INACTIVO`, guarda y la API devuelve `full_name="Votante Demo 6 Editado"`, `status="INACTIVO"` (luego se restaura por API).
   - **Revocar billetera bloqueada**: con elección abierta/vínculo on-chain, intentar revocar la billetera de votante1 devuelve `409` y el modal muestra el mensaje del backend (*No se pudo revocar la billetera…*).
6. **Jurisdicciones**: los formularios de cédula y usuario cargan las jurisdicciones reales de `GET /jurisdictions` (selector `ui-searchable-select` de departamento/capítulo/ámbito), no texto libre.
7. **Voto directo**: cédula **Consejo Nacional** → **Lista 1 - Ingeniería Digital** → modal + checkbox → `castVote` firmado por la cuenta #1 (sin backend) → comprobante `txHash 0x21cb44a67e308383f1de27989e6132475e07b7fa3120c79e3a4c00a36d7daa43`, `status=1`, `VoteCast` verificado y aviso de no anonimato.
   - Contrato: `hasVoted=true`; `getBallotTally` = `[1, 0, 0]` y `blankVotes=0`.
   - Backend: ninguna operación de voto; `/results` responde `authoritative=true, source=smart_contract`, total Consejo Nacional 1, Lista 1 = 1.
8. **Doble voto**: una segunda sesión del votante (sin comprobante local) muestra la cédula como votada sin enlace **Abrir cédula**; **Ver estado** muestra *Ya emitiste tu voto en esta cédula* y no ofrece botón de emisión.
9. **Cierre**: admin cierra la elección; el panel del votante refleja *La elección está cerrada*.
10. **Auditoría (personero)**: worker indexa `ElectionCreated`, `BallotCreated` (3), `OptionAdded` (7), `VoterRegistered`, `CredentialIssued`, `ElectionOpened`, `VoteCast`, `ElectionClosed`; `VoteCast` indexado **sin `voterId` ni wallet** (`args = {electionId, ballotId, optionId, es_blanco}`).
11. **Bitácora administrativa (`GET /audit/log`)**: la UI muestra la sección **Bitácora administrativa** (tabla paginada) y la API contiene `DEMO_SEEDED`, `USER_UPDATED`, `WALLET_LINKED`, `WALLET_REVOKED`, `OPERATION_CREATED`, `OPERATION_CONFIRMED`; el arnés verifica que no haya claves sensibles (contraseñas, tokens, firmas, selección).

## Migración PostgreSQL y Docker Compose

El bug de migración detectado en la primera prueba (FK `parent_code → jurisdictions.code` sin restricción única previa) quedó **corregido en el commit `c897e89`** (`sa.UniqueConstraint('code')` antes de la FK + prueba de regresión en `backend/tests/test_migrations.py`). En esta validación la migración corrió dentro del contenedor `migrate` sobre un PostgreSQL limpio y el backend arrancó healthy. `deploy/frontend.Dockerfile` también quedó actualizado en ese commit: build con `NPM_TOKEN` (build arg, no se hornea en runtime) y `config.json` generado por `deploy/docker-entrypoint.d/40-votochain-config.sh`. Se agregó `.dockerignore` en la raíz para excluir `node_modules`, `dist` y artefactos locales del contexto de build.

## Extensión MetaMask real — avance y límite de automatización

Se intentó además la prueba con la extensión oficial **MetaMask 13.61.1** (paquete `metamask-chrome-13.61.1.zip`) en navegador Chromium automatizado:

- La extensión se carga, completa el onboarding importando la frase semilla de prueba de Hardhat (cuenta `0xf39Fd…92266`) y se desbloquea con contraseña.
- En la página de la app inyecta `window.ethereum` con `isMetaMask=true`; al llamar `eth_requestAccounts` abre `notification.html` y el flujo de desbloqueo de la extensión.
- **Limitación:** bajo Playwright/Edge automatizado el popup de aprobación de conexión no llegó a renderizar (quedó en *Cargando…*) y la solicitud terminó en `4001 User rejected`; Chrome for Testing descargado tampoco pudo lanzarse por un archivo corrupto en la extracción. Por tanto la **aprobación manual de conexión/firma/transacción con la extensión real en un navegador normal sigue siendo una verificación manual recomendada**; no se afirma como automatizada.

## Observaciones menores

- En Administración, con la elección semilla aún sin registrar en cadena, la UI muestra el aviso *Lectura on-chain incompleta: La elección no existe en la cadena* hasta pulsar **Registrar en cadena**. Es esperable, pero el texto puede suavizarse.
- `public/config.json` del repo sigue en `temporary-demo` para navegación sin infraestructura; el contenedor Docker genera su propio `config.json` en runtime con `apiUrl: /api/v1`.
