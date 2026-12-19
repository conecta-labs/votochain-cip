import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiClientService } from '../http/api-client.service';
import { AppError, toAppError } from '../errors/app-error';
import { Permission, Role, User, roleCan } from '../models/electoral.models';
import { AuthSessionStore } from './auth-session.store';
import { AuthGateway } from './auth.gateway';
import { isSessionExpired } from './auth.models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly gateway = inject(AuthGateway);
  private readonly store = inject(AuthSessionStore);
  private readonly apiClient = inject(ApiClientService);
  private readonly router = inject(Router);

  private readonly loadingState = signal(false);
  private readonly errorState = signal<AppError | null>(null);

  readonly user = this.store.user;
  readonly role = this.store.role;
  readonly token = this.store.token;
  readonly session = this.store.session;
  readonly loading = this.loadingState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly isAuthenticated = computed(() => {
    const session = this.session();
    if (!session) return false;
    return !isSessionExpired(session);
  });
  readonly isAdmin = computed(() => this.role() === 'ADMIN_ELECTORAL');
  readonly isVoter = computed(() => this.role() === 'VOTANTE');
  readonly isAuditor = computed(() => this.role() === 'PERSONERO_AUDITOR');

  constructor() {
    this.apiClient.setUnauthorizedHandler(() => this.expireSession());
  }

  async login(email: string, password: string): Promise<User> {
    this.loadingState.set(true);
    this.errorState.set(null);
    try {
      const session = await this.gateway.login({ email, password });
      if (isSessionExpired(session)) {
        throw new AppError('SESSION_EXPIRED', 'La sesión recibida ya expiró. Intenta iniciar sesión otra vez.');
      }
      this.store.set(session);
      return session.user;
    } catch (cause) {
      const error = toAppError(cause, 'LOGIN_FAILED', 'No se pudo iniciar sesión.');
      this.errorState.set(error);
      throw error;
    } finally {
      this.loadingState.set(false);
    }
  }

  logout(): void {
    this.store.clear();
    this.errorState.set(null);
  }

  clearError(): void {
    this.errorState.set(null);
  }

  hasRole(...roles: Role[]): boolean {
    const current = this.role();
    return current !== null && roles.includes(current);
  }

  canSee(permission?: Permission): boolean {
    return roleCan(this.role(), permission);
  }

  /** Actualiza el usuario en sesión tras una operación (p. ej. vinculación de billetera). */
  updateUser(patch: Partial<User>): void {
    const current = this.session();
    if (!current) return;
    this.store.set({ ...current, user: { ...current.user, ...patch } });
  }

  private expireSession(): void {
    this.store.clear();
    this.errorState.set(new AppError('SESSION_EXPIRED', 'Tu sesión expiró. Inicia sesión nuevamente.'));
    if (!this.router.url.startsWith('/login')) {
      void this.router.navigate(['/login'], { queryParams: { expired: '1' } });
    }
  }
}
