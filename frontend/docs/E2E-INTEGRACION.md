# E2E de integración real — VotoChain CIP Frontend (Carril 1)

Fecha: 2026-12-19. Prueba ejecutada con el stack real levantado:

| Componente | Detalle |
|---|---|
| Cadena | Hardhat node local `chainId 31337` (`http://127.0.0.1:8545`) |
| Contratos | ABI v1.0.0 desplegados con `npm run deploy:local`: `VotoChainCredential 0x5FbDB2315678afecb367f032d93F642f64180aa3`, `VotoChainElection 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` |
| Backend | FastAPI en Docker Compose (`docker compose -f deploy/docker-compose.yml`), `http://127.0.0.1:8000/api/v1`, PostgreSQL 16 + migraciones + `seed_demo` |
| Frontend | Build de producción (`npm run build`) servido en `http://127.0.0.1:4300` con `config.json` de `api` (`allowTemporaryDemo:false`) aplicado solo sobre `dist/` para la prueba; `public/config.json` del repo sigue en `temporary-demo` |
| Navegador | Chrome headless vía Playwright Core (script temporal fuera del repo) |

El arnés E2E inyecta un puente **EIP-1193** solo en el contexto de Playwright. El puente implementa `eth_requestAccounts`, `eth_chainId`, `personal_sign` (firma EIP-191 real con `ethers.Wallet`) y `eth_sendTransaction` (firma y envía con cuentas de prueba Hardhat #0 admin/emisor, #1 votante y #2 personero), y reenvía las lecturas al RPC local. La app sigue usando exclusivamente `window.ethereum`. **Las claves de prueba Hardhat solo viven en el script temporal fuera del repo; no están en el repositorio.**

## Resultado

- **65 aserciones en verde, 37 pasos registrados, 0 errores de consola ni `pageerror`.**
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
| `06-auditoria.png` | Auditoría del personero: resultados, eventos `VoteCast`/`ElectionClosed` y operaciones confirmadas |

## Recorrido verificado (corrida limpia desde cero)

1. **Salud**: `/api/v1/health` OK con cadena alcanzable y contrato presente; RPC responde `chainId 31337`; login API de admin, votante1 y personero.
2. **Gate MetaMask**: login admin → `/app/conectar?returnUrl=/app/admin` → clic **Conectar MetaMask** → `/app/admin`.
3. **Operaciones administrativas por backend + MetaMask** (cada una abrió modal, firmó el `call.data` real y esperó recibo + verificación del backend):
   - `REGISTRAR_ELECCION` (1), `REGISTRAR_CEDULA` (3), `REGISTRAR_LISTA` (7), `HABILITAR_PARTICIPANTE` (1), `EMITIR_CREDENCIAL` (1), `ABRIR_ELECCION` (1), `CERRAR_ELECCION` (1).
   - Backend: **15/15 operaciones `confirmed`** con `tx_hash` real; `electionExists=true`, `isVoterRegistered=true`, `hasValidCredential=true`, estado on-chain `1 → 2`.
4. **Vinculación de billetera**: login votante1 → gate → panel → **Firmar y vincular billetera** → `POST /wallet/challenge` + `personal_sign` real + `POST /wallet/verify` → backend confirma billetera `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` (cuenta Hardhat #1) y el contrato resuelve `getVoterIdByWallet` = `keccak256(uuid votante1)`.
5. **Voto directo**: cédula **Consejo Nacional** → selección **Lista 1 - Ingeniería Digital** → modal con checkbox → `castVote` firmado por la cuenta #1 (sin pasar por el backend) → comprobante con `txHash 0x21cb44a67e308383f1de27989e6132475e07b7fa3120c79e3a4c00a36d7daa43`, `status=1`, evento `VoteCast` verificado y aviso explícito de no anonimato.
   - Contrato: `hasVoted=true`; `getBallotTally` = `[1, 0, 0]` para Lista 1/2/3 y `blankVotes=0`.
   - Backend: ninguna operación de voto; `GET /elections/{id}/results` responde `authoritative=true, source=smart_contract`, Consejo Nacional `total_votes=1`, Lista 1 `votes=1`.
6. **Doble voto**: en una segunda sesión del votante (sin comprobante local) el panel muestra la cédula como votada sin enlace **Abrir cédula**; **Ver estado** lleva a la cédula con el aviso *Ya emitiste tu voto en esta cédula* y sin botón **Revisar y emitir voto**.
7. **Cierre**: admin cierra la elección (modal + firma); el panel del votante refleja *La elección está cerrada*.
8. **Auditoría (personero)**: worker indexa `ElectionCreated`, `BallotCreated` (3), `OptionAdded` (7), `VoterRegistered`, `CredentialIssued`, `ElectionOpened`, `VoteCast`, `ElectionClosed`. El evento `VoteCast` indexado **no contiene `voterId` ni wallet** (`args = {electionId, ballotId, optionId, es_blanco}`). La UI de auditoría muestra el estado cerrado, resultados con Lista 1, eventos y contador.

## Hallazgo bloqueante del backend (Carril 2) y workaround de prueba

La migración inicial del backend falla en un PostgreSQL limpio:

```text
sqlalchemy.exc.ProgrammingError: there is no unique constraint matching given keys for referenced table "jurisdictions"
```

Causa: `backend/migrations/versions/0001_initial_initial_schema.py` crea en `jurisdictions` la FK `parent_code → jurisdictions.code` antes de que exista una restricción/índice único sobre `code` (el índice único se crea después con `op.create_index(..., unique=True)`). PostgreSQL exige la unicidad al crear la FK.

Para poder ejecutar el E2E sin modificar `backend/` (fuera del alcance del Carril 1), se usó una copia temporal de `migrations/` fuera del repositorio con `sa.UniqueConstraint('code')` antes de la FK, montada solo en el contenedor de migración. **El repositorio no se modificó.**

Corrección recomendada para el Carril 2 (en `0001_initial_initial_schema.py`): agregar `sa.UniqueConstraint('code')` en `create_table('jurisdictions', ...)` antes de la FK a `parent_code` (o crear el índice único antes de la FK) y validar `docker compose up` desde volumen vacío.

## Observaciones menores (no bloqueantes)

- En Administración, con la elección semilla aún sin registrar en cadena, la UI muestra el aviso *Lectura on-chain incompleta: La elección no existe en la cadena* hasta pulsar **Registrar en cadena**. Es esperable para el estado `Preparacion` previo al registro, pero el texto puede resultar alarmante; conviene suavizarlo en una siguiente iteración.
- El orden de las operaciones administrativas lo valida el backend/contrato (p. ej. `409 ELECTION_NOT_REGISTERED`), no la UI; la UI muestra el error del backend.
- `public/config.json` del repo permanece en `temporary-demo` para navegación sin infraestructura; para operar contra el stack real se copia `public/config.example.json` (o se ajusta el `config.json` servido).
