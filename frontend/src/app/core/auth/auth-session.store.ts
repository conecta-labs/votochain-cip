import { Injectable, computed, signal } from '@angular/core';
import { AuthSession, isSessionExpired, parseAuthSession } from './auth.models';
import { Role, User } from '../models/electoral.models';

const STORAGE_KEY = 'votochain-cip.session.v1';

/**
 * Estado de sesión compartido entre AuthService y el interceptor HTTP.
 * El JWT se conserva en `sessionStorage` (se borra al cerrar la pestaña),
 * nunca en `localStorage`. No se almacenan claves privadas.
 */
@Injectable({ providedIn: 'root' })
export class AuthSessionStore {
  private readonly sessionState = signal<AuthSession | null>(this.restore());
  readonly session = this.sessionState.asReadonly();
  readonly token = computed(() => this.sessionState()?.accessToken ?? null);
  readonly user = computed<User | null>(() => this.sessionState()?.user ?? null);
  readonly role = computed<Role | null>(() => this.user()?.role ?? null);

  set(session: AuthSession): void {
    this.sessionState.set(session);
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Si el navegador bloquea sessionStorage, la sesión sigue en memoria.
    }
  }

  clear(): void {
    this.sessionState.set(null);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Sin almacenamiento disponible no hay nada que limpiar.
    }
  }

  private restore(): AuthSession | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = parseAuthSession(JSON.parse(raw) as unknown);
      if (isSessionExpired(parsed)) {
        sessionStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return parsed;
    } catch {
      try {
        sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignorar.
      }
      return null;
    }
  }
}
