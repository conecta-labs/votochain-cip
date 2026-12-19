# QA visual y de interacción — VotoChain CIP Frontend

Fecha: 2026-12-19. Navegador: Chrome headless vía Playwright Core (script temporal fuera del repo). Build evaluado: **producción** (`npm run build`, servida estáticamente con fallback SPA) y también dev-server.

> Nota: este documento cubre el QA visual en modo `temporary-demo` (sin backend). La prueba funcional contra Hardhat + contratos v1.0.0 + PostgreSQL/FastAPI + seed y el stack Docker Compose + Nginx con MetaMask EIP-1193 firmando de verdad está en [`E2E-INTEGRACION.md`](E2E-INTEGRACION.md) (84 aserciones).

## Resultado

- **21/21 vistas medidas sin overflow horizontal**: `documentElement.scrollWidth === clientWidth`, `body.scrollWidth === clientWidth`, `window.scrollX` máximo = 0.
- **0 errores de consola / pageerror** en el recorrido completo.
- Viewports: **1440×900** y **390×844**.
- El arnés de QA inyecta un doble EIP-1193 **solo en el contexto de Playwright** (no en la app) para simular MetaMask con cuenta `0x2222…2222` y chainId `31337`; inicialmente sin autorizar (`eth_accounts` vacío) para verificar el gate `/app/conectar` y luego tras `eth_requestAccounts`.
- En modo `temporary-demo` (sin backend/ABI) la app es de solo lectura: la cédula permite seleccionar y abrir el modal de confirmación, pero el botón de emisión está deshabilitado y no se generan comprobantes/hashes simulados.

## Capturas

| Vista | 1440 | 390 |
|---|---|---|
| Portal electoral | `01-portal-1440.png` | `13-portal-390.png` |
| Login | `02-login-1440.png` | `14-login-390.png` |
| Gate MetaMask `/app/conectar` | `03-gate-1440.png` | `15-gate-390.png` |
| Panel del votante | `04-votante-1440.png` | `16-votante-390.png` |
| Cédula digital | `05-cedula-1440.png` | `17-cedula-390.png` |
| Modal confirmación de voto | `06-modal-1440.png` | `18-modal-390.png` |
| Admin · Elecciones | `07-admin-elecciones-1440.png` | `19-admin-390.png` |
| Admin · Cédulas y listas | `08-admin-cedulas-1440.png` | — |
| Admin · Padrón y credenciales | `09-admin-padron-1440.png` | `20-admin-padron-390.png` |
| Admin · Usuarios | `10-admin-usuarios-1440.png` | — |
| Admin · Modal nuevo usuario | `11-admin-form-1440.png` | — |
| Auditoría y resultados | `12-auditoria-1440.png` | `21-auditoria-390.png` |

Detalle numérico por vista: [`qa-results.json`](qa/qa-results.json).

## Recorridos verificados

> Actualización (misma fecha): las vistas de administración (Usuarios con columna **Acciones**) y auditoría (sección **Bitácora administrativa**) se volvieron a medir tras integrar `GET /jurisdictions`, `PATCH /admin/users/{id}`, `DELETE /admin/users/{id}/wallet` y `GET /audit/log`: **21/21 OK, 0 overflow, 0 errores de consola** (`qa-results.json` actualizado).

1. Portal → Login → login demo Votante → redirección forzada a `/app/conectar` (MetaMask sin autorizar) → clic **Conectar MetaMask** → redirección automática a `/app/votante`.
2. Panel del votante: credencial SBT demo marcada, billetera conectada/vinculada, progreso 1/3 (Nacional ya votada en datos demo), cédulas disponibles para Departamental y Capítulo.
3. Cédula Departamental: `ui-choice-group` con listas y voto en blanco; selección de lista; modal de confirmación con advertencia de irrevocabilidad/no anonimato y check de confirmación; botón de emisión deshabilitado en modo demo; cierre de modal.
4. Logout → login Admin → gate resuelto por reconexión silenciosa → Administración (Elecciones, Cédulas y listas, Padrón y credenciales, Usuarios) → modal de Nuevo usuario.
5. Logout → login Personero/Auditor → Auditoría y resultados con KPIs, gráfico ECharts de barras horizontales, desglose por opción, eventos con etiqueta `Sin tx · demo` y tabla móvil.
6. Las mismas rutas críticas en 390 px (portal, login, gate, panel, cédula, modal, admin, padrón, auditoría).

## Observaciones de UI corregidas durante el QA

- Enlace de tarjeta de cédula en panel del votante: se reemplazó el clic de `ui-card [interactive]` (que no emitía al pulsar contenido interno) por un enlace nativo superpuesto, manteniendo accesibilidad de teclado.
- Tabla de elecciones en 1440: se ajustaron anchos mínimos para que la columna **Acciones** quede visible sin scroll horizontal interno.
- ECharts en dev-server: se registraron explícitamente los módulos usados por el gráfico (barras, grid, tooltip, leyenda, título, ARIA, renderers) para evitar el chunk dinámico duplicado de Vite; el gráfico renderiza en dev y producción.
- Subtítulos de KPIs y etiquetas del gráfico acortados para evitar truncados en 1440/390.
