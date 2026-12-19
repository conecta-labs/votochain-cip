import { Injectable, inject } from '@angular/core';
import { AuthSessionStore } from '../auth/auth-session.store';
import { AuthGateway } from '../auth/auth.gateway';
import { AuthSession, LoginCredentials } from '../auth/auth.models';
import { AppError } from '../errors/app-error';
import { User } from '../models/electoral.models';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, DEMO_USERS, demoAuthSession } from './demo-data';

/**
 * ADAPTADOR TEMPORAL SOLO PARA MODO DEMO (sin backend).
 * Permite recorrer la interfaz con cuentas ficticias; no valida contraseñas
 * reales ni sustituye el login JWT de FastAPI.
 */
@Injectable({ providedIn: 'root' })
export class TemporaryAuthGateway extends AuthGateway {
  private readonly store = inject(AuthSessionStore);

  async login(credentials: LoginCredentials): Promise<AuthSession> {
    const email = credentials.email.trim().toLowerCase();
    const account = DEMO_ACCOUNTS[email];
    if (!account || credentials.password !== DEMO_PASSWORD) {
      throw new AppError(
        'LOGIN_FAILED',
        'Credenciales demo inválidas. Usa una de las cuentas de demostración mostradas en pantalla.',
        401,
      );
    }
    return demoAuthSession(account.userId);
  }

  async me(): Promise<User> {
    const user = this.store.user();
    if (!user) throw new AppError('UNAUTHENTICATED', 'No hay sesión demo activa.', 401);
    return DEMO_USERS.find((item) => item.id === user.id) ?? user;
  }
}
