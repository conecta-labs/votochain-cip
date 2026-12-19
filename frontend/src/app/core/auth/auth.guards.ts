import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { Role, homeForRole } from '../models/electoral.models';

export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.isAuthenticated()) return true;
  return router.createUrlTree(['/login'], {
    queryParams: state.url && state.url !== '/' ? { returnUrl: state.url } : {},
  });
};

export const guestGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.isAuthenticated()) return true;
  const role = auth.role();
  return router.parseUrl(role ? homeForRole(role) : '/');
};

export function roleGuard(allowed: readonly Role[]): CanActivateFn {
  return (_route, state) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    if (!auth.isAuthenticated()) {
      return router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
    }
    if (auth.hasRole(...allowed)) return true;
    return router.createUrlTree(['/forbidden']);
  };
}

/** Redirige `/app/inicio` al panel que corresponde al rol autenticado. */
export const roleHomeGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.isAuthenticated()) return router.createUrlTree(['/login']);
  const role = auth.role();
  return router.parseUrl(role ? homeForRole(role) : '/login');
};

/** Solo permite URLs internas de la app como destino de retorno. */
export function safeReturnUrl(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  try {
    const decoded = decodeURIComponent(raw);
    return decoded.startsWith('/app/') && !decoded.startsWith('//') ? decoded : fallback;
  } catch {
    return fallback;
  }
}
