import { Routes } from '@angular/router';
import { authGuard, guestGuard, roleGuard, roleHomeGuard } from './core/auth/auth.guards';
import { walletReadyGuard } from './core/wallet/wallet-ready.guard';

export const routes: Routes = [
  {
    path: '',
    title: 'VotoChain CIP · Portal electoral',
    loadComponent: () => import('./features/portal/portal.page').then((m) => m.PortalPage),
  },
  {
    path: 'login',
    title: 'Ingresar · VotoChain CIP',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage),
  },
  {
    path: 'forbidden',
    title: 'Acceso restringido · VotoChain CIP',
    loadComponent: () => import('./features/status/forbidden.page').then((m) => m.ForbiddenPage),
  },
  {
    path: 'app',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/app-shell/app-shell.page').then((m) => m.AppShellPage),
    children: [
      {
        path: 'conectar',
        title: 'Conectar MetaMask · VotoChain CIP',
        loadComponent: () =>
          import('./features/wallet-gate/wallet-gate.page').then((m) => m.WalletGatePage),
      },
      {
        path: '',
        canActivateChild: [walletReadyGuard],
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'inicio' },
          { path: 'inicio', canActivate: [roleHomeGuard], children: [] },
          {
            path: 'votante',
            title: 'Panel del votante · VotoChain CIP',
            canActivate: [roleGuard(['VOTANTE'])],
            loadComponent: () =>
              import('./features/voter/voter-dashboard.page').then((m) => m.VoterDashboardPage),
          },
          {
            path: 'votante/cedula/:ballotId',
            title: 'Cédula digital · VotoChain CIP',
            canActivate: [roleGuard(['VOTANTE'])],
            loadComponent: () => import('./features/voter/ballot.page').then((m) => m.BallotPage),
          },
          {
            path: 'votante/comprobante/:operationId',
            title: 'Comprobante electoral · VotoChain CIP',
            canActivate: [roleGuard(['VOTANTE'])],
            loadComponent: () => import('./features/voter/receipt.page').then((m) => m.ReceiptPage),
          },
          {
            path: 'admin',
            title: 'Gestión electoral · VotoChain CIP',
            canActivate: [roleGuard(['ADMIN_ELECTORAL'])],
            loadComponent: () => import('./features/admin/admin.page').then((m) => m.AdminPage),
          },
          {
            path: 'auditoria',
            title: 'Auditoría y resultados · VotoChain CIP',
            canActivate: [roleGuard(['ADMIN_ELECTORAL', 'PERSONERO_AUDITOR'])],
            loadComponent: () => import('./features/audit/audit.page').then((m) => m.AuditPage),
          },
          {
            path: 'limites',
            title: 'Límites del MVP · VotoChain CIP',
            loadComponent: () => import('./features/limits/limits.page').then((m) => m.LimitsPage),
          },
          { path: '**', redirectTo: 'inicio' },
        ],
      },
    ],
  },
  {
    path: '**',
    title: 'Página no encontrada · VotoChain CIP',
    loadComponent: () => import('./features/status/not-found.page').then((m) => m.NotFoundPage),
  },
];
