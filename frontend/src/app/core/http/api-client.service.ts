import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { RuntimeConfigService } from '../config/runtime-config.service';
import { AppError, toAppError } from '../errors/app-error';

export interface ApiRequestOptions {
  params?: Record<string, string | number | boolean | undefined | null>;
  /** Evita disparar el manejador global de sesión expirada (p. ej. en el login). */
  skipUnauthorizedHandler?: boolean;
}

/**
 * Cliente HTTP tipado hacia FastAPI. Los errores se normalizan con el
 * interceptor global a `AppError`; aquí solo se resuelven URL y cuerpo.
 */
@Injectable({ providedIn: 'root' })
export class ApiClientService {
  private readonly http = inject(HttpClient);
  private readonly runtime = inject(RuntimeConfigService);
  private unauthorizedHandler: (() => void) | null = null;

  setUnauthorizedHandler(handler: (() => void) | null): void {
    this.unauthorizedHandler = handler;
  }

  get<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
    return this.send<T>('GET', path, undefined, options);
  }

  post<T>(path: string, body: unknown, options: ApiRequestOptions = {}): Promise<T> {
    return this.send<T>('POST', path, body, options);
  }

  patch<T>(path: string, body: unknown, options: ApiRequestOptions = {}): Promise<T> {
    return this.send<T>('PATCH', path, body, options);
  }

  put<T>(path: string, body: unknown, options: ApiRequestOptions = {}): Promise<T> {
    return this.send<T>('PUT', path, body, options);
  }

  delete<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
    return this.send<T>('DELETE', path, undefined, options);
  }

  private async send<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body: unknown,
    options: ApiRequestOptions,
  ): Promise<T> {
    const url = this.resolveUrl(path);
    let params = new HttpParams();
    for (const [key, value] of Object.entries(options.params ?? {})) {
      if (value !== undefined && value !== null && value !== '') {
        params = params.set(key, String(value));
      }
    }
    try {
      return await firstValueFrom(
        this.http.request<T>(method, url, {
          body,
          params,
          headers: { Accept: 'application/json' },
        }),
      );
    } catch (cause) {
      const error = toAppError(cause, 'API_UNKNOWN', 'No se pudo completar la solicitud.');
      if (error.status === 401 && !options.skipUnauthorizedHandler) {
        this.unauthorizedHandler?.();
      }
      throw error;
    }
  }

  private resolveUrl(path: string): string {
    const base = this.runtime.apiUrl();
    if (!base) {
      throw new AppError('API_NOT_CONFIGURED', 'La URL de la API no está configurada en config.json.');
    }
    if (/^https?:\/\//i.test(path)) return path;
    return `${base}${path.startsWith('/') ? path : `/${path}`}`;
  }
}
