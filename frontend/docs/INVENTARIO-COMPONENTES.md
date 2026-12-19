# Inventario de componentes — VotoChain CIP (Carril 1)

Fecha: 2026-12-19. Kit inspeccionado: `conecta-ui` (`@conecta-labs/ui@0.17.0`, publicado en GitHub Packages). No se modificó el kit ni se crearon componentes genéricos allí.

## 1. Reutilizados directamente del kit (sin duplicar)

| Componente / directiva del kit | Selector | Ruta en el kit (`projects/ui/src/lib/...`) | Uso en VotoChain |
|---|---|---|---|
| `UiAppShellComponent` | `ui-app-shell` | `app-shell/` | Layout autenticado con sidebar, navbar, logout y perfil. |
| `UiSidebarComponent` / `UiSidebarNavListComponent` | `ui-sidebar`, `ui-sidebar-nav-list` | `sidebar/` | Navegación por rol vía `ui-app-shell`. |
| `UiButtonComponent` | `ui-button` | `button/` | CTAs, acciones de cadena, modales y formularios. |
| `UiBadgeComponent` | `ui-badge` | `badge/` | Estados de elección, cédula, padrón, credencial, operación, eventos. |
| `UiAlertComponent` | `ui-alert` | `alert/` | Bloqueos, advertencias de anonimato, modo demo, errores de API/wallet. |
| `UiCardComponent` | `ui-card` | `card/` | Tarjetas de cédulas, portal, límites. |
| `UiCopyButtonComponent` | `ui-copy-button` | `copy-button/` | **Pedido explícito**: copiar hashes, direcciones de billetera/contrato, billeteras del padrón. |
| `UiChoiceGroupComponent` | `ui-choice-group` | `choice-group/` | **Pedido explícito**: elegir lista o voto en blanco por cédula; tipo de cédula en admin. |
| `UiCheckboxComponent` | `ui-checkbox` | `form/checkbox.component.ts` | Confirmación explícita antes de firmar el voto. |
| `UiInputComponent` | `ui-input` | `form/input.component.ts` | Login y formularios de administración. |
| `UiFormFieldComponent` / `UiFormGridComponent` | `ui-form-field`, `ui-form-grid` | `form/` | Labels, hints, errores, grillas de formularios. |
| `UiRadioGroupComponent` | `ui-radio-group` | `form/radio-group.component.ts` | Selección de rol al crear usuario. |
| `UiSearchableSelectComponent` | `ui-searchable-select` | `searchable-select/` | Selector de elección en admin, votante y auditoría. |
| `UiModalComponent` | `ui-modal` | `modal/` | Confirmación de voto, acciones de cadena, alta de entidades, perfil y panel de billetera. |
| `UiPageHeaderComponent` | `ui-page-header` | `page-header/` | Cabeceras de panel, cédula, comprobante, admin, auditoría y límites. |
| `UiEmptyStateComponent` | `ui-empty-state` | `empty-state/` | Estados vacíos y de error con reintento. |
| `UiKpiCardComponent` | `ui-kpi-card` | `kpi-card/` | KPIs de participación, votos emitidos, electores y estado. |
| `UiProgressComponent` | `ui-progress` | `progress/` | Progreso de cédulas y porcentajes por opción. |
| `UiSpinnerComponent` | `ui-spinner` | `spinner/` | Carga de recibo y estados en curso. |
| `UiSkeletonComponent` | `ui-skeleton` | `skeleton/` | Carga de paneles y tablas. |
| `UiTabsComponent` | `ui-tabs` | `tabs/` | Pestañas de administración y de cédulas en auditoría. |
| `UiTableComponent` | `ui-table` | `table/` | Elecciones, listas, padrón, usuarios, eventos y sincronizaciones. |
| `UiTableCellDirective` | `[uiTableCell]` | `table/table-cell.directive.ts` | Celdas personalizadas de tablas. |
| `UiTableMobileCardDirective` | `[uiTableMobileCard]` | `table/table-mobile-card.directive.ts` | Tarjetas móviles sin overflow en tablas. |
| `UiDescriptionListComponent` | `ui-description-list` | `description-list/` | Detalle de comprobante, confirmación de voto y perfil. |
| `UiToastHostComponent` / `UiToastService` | `ui-toast-host` | `toast/` | Feedback global de login, acciones y errores. |
| `UiIconComponent` | `ui-icon` | `icon/` | Iconografía Lucide (solo nombres presentes en el catálogo del kit). |
| `UiChartComponent` (+ `barChartOptions`) | `ui-chart` | `chart/` (entrypoint `@conecta-labs/ui/chart`) | Gráfico de barras horizontal de resultados por cédula (ECharts lazy). |
| `UI_STATUS_MAPS` | token | `status-badge/` | Mapa de estados `electoral` y `credencial` provisto en `app.config.ts`. |

### Observación de uso del kit (sin modificarlo)

- `ui-card` con `[interactive]="true"` no emitió `cardClick` al hacer clic sobre texto interno (su `isNestedInteractive` usa `closest('[role="button"]')` y el propio host tiene `role="button"`). Para no tocar el kit, en el panel del votante la tarjeta de cédula se envuelve con un enlace nativo superpuesto (`<a [routerLink]>` con `absolute inset-0`) y `ui-card` queda presentacional. Reportado para el mantenimiento del kit.

## 2. Adaptados en la app (composición, no fork del kit)

| Pieza | Selector / ruta en VotoChain | Adaptación |
|---|---|---|
| Marca | `app-brand-mark` · `src/app/shared/components/brand-mark/` | Logo SVG propio de VotoChain para superficies claras/oscuras; el kit recibe `logoUrl`/`logoUrlOnDark` en `UiShellBrand`. |
| Avatar / perfil | `ui-app-shell` + `ui-modal` + `ui-description-list` | Perfil de sesión y logout en modal; sin componente de perfil genérico nuevo. |
| Tabla de eventos/auditoría | `ui-table` con `uiTableCell` + `uiTableMobileCard` | Plantillas de celda con `ui-badge`, `ui-copy-button` y enlace a explorador opcional. |
| Formulario de acción de cadena | `ui-modal` + `voto-tx-status` | Composición modal → confirmación → estado de transacción real; no se creó un “form modal” genérico. |
| Panel de billetera en navbar | `app-wallet-menu` + `ui-modal` + `voto-wallet-connect` | Reutiliza el conector de billetera dentro de un modal abierto desde el indicador del shell. |
| Artefactos de contrato | `src/app/core/chain/abi/VotoChainElection.json`, `VotoChainCredential.json` + `contract.abi.ts` | Copia literal de `contracts/exports/abi/*.json` (ABI v1.0.0, Carril 3); se importan como JSON y se usan con Ethers v6. No se editó el kit ni los contratos. |

## 3. Componentes específicos de VotoChain creados en `frontend/`

| Componente / página | Selector | Ruta | Rol |
|---|---|---|---|
| Banner de modo demo | `app-demo-mode-banner` | `src/app/shared/components/demo-mode-banner/` | Marca explícitamente el adaptador temporal de solo lectura. |
| Indicador de billetera en navbar | `app-wallet-menu` | `src/app/shared/components/wallet-menu/` | Estado de cuenta/red y apertura del conector. |
| Conector / vinculación de billetera | `voto-wallet-connect` | `src/app/shared/components/voto-wallet-connect/` | EIP-1193, cambio de red, desafío firmado, errores y bloqueo de reemplazo. |
| Estado de transacción | `voto-tx-status` | `src/app/shared/components/voto-tx-status/` | Fases firma/pendiente/confirmada/fallida/rechazada, hash, bloque, logIndex, explorador opcional. |
| Estado de credencial SBT | `voto-credential-status` | `src/app/shared/components/voto-credential-status/` | Credencial intransferible, padrón, habilitación, billetera y motivo de bloqueo. |
| Comprobante electoral | `voto-receipt-card` | `src/app/shared/components/voto-receipt-card/` | Hash, bloque, logIndex, evidencia y advertencia de no anonimato. |
| Portal electoral | `app-portal-page` | `src/app/features/portal/` | Landing institucional, tres cédulas, proceso, transparencia y límites. |
| Login | `app-login-page` | `src/app/features/auth/` | Login JWT real; acceso rápido demo solo en modo temporal. |
| Shell autenticado | `app-shell-page` | `src/app/layout/app-shell/` | `ui-app-shell`, navegación por rol, perfil, logout y redirección al gate si se desconecta MetaMask o cambia a red incorrecta. |
| Gate MetaMask | `app-wallet-gate-page` | `src/app/features/wallet-gate/` | Pantalla obligatoria `/app/conectar`: MetaMask instalada/conectada + red configurada; enlace oficial de instalación y secuencia explicada. |
| Panel del votante | `app-voter-dashboard-page` | `src/app/features/voter/voter-dashboard.page.*` | Credencial, billetera, progreso 3 cédulas. |
| Cédula digital | `app-ballot-page` | `src/app/features/voter/ballot.page.*` | `ui-choice-group`, modal de confirmación, doble envío bloqueado. |
| Comprobante (página) | `app-receipt-page` | `src/app/features/voter/receipt.page.*` | Carga desde tracker, estados pendiente/fallido/confirmado. |
| Gestión electoral | `app-admin-page` | `src/app/features/admin/admin.page.*` | Elecciones, cédulas/listas, padrón/credenciales, usuarios. |
| Auditoría y resultados | `app-audit-page` | `src/app/features/audit/audit.page.*` | KPIs, gráfico, desglose, eventos y sincronizaciones. |
| Límites del MVP | `app-limits-page` | `src/app/features/limits/limits-page.ts` | Transparencia de alcance y no anonimato. |
| Acceso restringido / 404 | `app-forbidden-page`, `app-not-found-page` | `src/app/features/status/` | Errores de navegación. |

## 4. Faltantes / aportes al kit

- No se identificaron faltantes genéricos bloqueantes: `ui-copy-button` y `ui-choice-group` (0.17.0) cubren copiar hashes/direcciones y seleccionar lista/voto en blanco.
- Los faltantes son de dominio electoral/blockchain y se mantienen en la app: conector de billetera con desafío, estado de transacción, credencial SBT, comprobante y vistas de administración/auditoría. No se acoplaron al kit.
- Aporte sugerido al kit (no realizado): corregir `UiCardComponent.isNestedInteractive` para que el clic en contenido interno de una tarjeta interactiva emita `cardClick` (excluir el propio host del `closest('[role="button"]')`), y añadir test de regresión.
- Dependencias instaladas según guía: `@conecta-labs/ui@^0.17.0`, peers `@angular/aria`, `@angular/cdk`, `@lucide/angular`, más `ethers@^6.18.0`, `echarts@^6.1.0` y `ngx-echarts@^22.0.0` para el entrypoint de gráficos.
