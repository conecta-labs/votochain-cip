import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { RuntimeConfigService } from '../config/runtime-config.service';
import { AuthSessionStore } from '../auth/auth-session.store';

/** Añade el JWT solo a solicitudes dirigidas a la API configurada. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const runtime = inject(RuntimeConfigService);
  const store = inject(AuthSessionStore);
  const apiBase = runtime.apiUrl();
  const token = store.token();
  if (!token || !apiBase || !req.url.startsWith(apiBase)) {
    return next(req);
  }
  return next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }));
};
