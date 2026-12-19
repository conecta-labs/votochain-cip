import { Injectable, inject } from '@angular/core';
import { ApiClientService } from '../http/api-client.service';
import { AuthSession, LoginCredentials, parseAuthSession, parseUser } from './auth.models';
import { User } from '../models/electoral.models';

/** Contrato de autenticación. La implementación temporal solo existe en modo demo. */
export abstract class AuthGateway {
  abstract login(credentials: LoginCredentials): Promise<AuthSession>;
  abstract me(): Promise<User>;
}

@Injectable({ providedIn: 'root' })
export class HttpAuthGateway extends AuthGateway {
  private readonly api = inject(ApiClientService);

  async login(credentials: LoginCredentials): Promise<AuthSession> {
    const response = await this.api.post<unknown>(
      '/auth/login',
      { email: credentials.email.trim().toLowerCase(), password: credentials.password },
      { skipUnauthorizedHandler: true },
    );
    try {
      return parseAuthSession(response);
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : 'Respuesta de login inválida.');
    }
  }

  async me(): Promise<User> {
    const response = await this.api.get<unknown>('/auth/me');
    // La API responde MeResponse { user, colegiado, wallet }.
    const record = response as Record<string, unknown> | null;
    const rawUser = record && typeof record === 'object' && 'user' in record ? record['user'] : response;
    return parseUser(rawUser);
  }
}
