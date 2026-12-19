import { HttpErrorResponse } from '@angular/common/http';
import { AppError } from '../errors/app-error';

interface ParsedApiError {
  code: string | null;
  message: string;
}

/**
 * Traduce una respuesta de error HTTP a un AppError con mensaje para el usuario.
 * Soporta el sobre acordado en `docs/INTEGRACION.md`:
 * `{ "error": { "code": "CODIGO_ESTABLE", "message": "texto", "details": null } }`
 * y también `{ "detail": "..." }` / `{ "detail": [{ msg, loc }] }` de FastAPI.
 */
export function toApiError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (!(error instanceof HttpErrorResponse)) {
    return new AppError('API_UNKNOWN', 'No se pudo completar la solicitud al servidor.', undefined, error);
  }
  const parsed = extractServerError(error.error);
  const serverCode = parsed.code && /^[A-Z0-9_]+$/.test(parsed.code) ? parsed.code : null;
  const detail = parsed.message;
  if (error.status === 0) {
    return new AppError(
      'API_UNREACHABLE',
      'No se pudo conectar con el servidor. Verifica que la API esté disponible e inténtalo de nuevo.',
      0,
      error,
    );
  }
  switch (error.status) {
    case 400:
      return new AppError(serverCode ?? 'API_BAD_REQUEST', detail || 'La solicitud contiene datos inválidos.', 400, error);
    case 401:
      return new AppError(
        serverCode ?? 'API_UNAUTHORIZED',
        detail || 'Tu sesión no es válida o expiró. Inicia sesión nuevamente.',
        401,
        error,
      );
    case 403:
      return new AppError(
        serverCode ?? 'API_FORBIDDEN',
        detail || 'Tu rol no tiene autorización para realizar esta acción.',
        403,
        error,
      );
    case 404:
      return new AppError(serverCode ?? 'API_NOT_FOUND', detail || 'No se encontró el recurso solicitado.', 404, error);
    case 409:
      return new AppError(serverCode ?? 'API_CONFLICT', detail || 'La operación entra en conflicto con el estado actual.', 409, error);
    case 410:
      return new AppError(serverCode ?? 'API_EXPIRED', detail || 'El recurso o desafío expiró. Solicita uno nuevo.', 410, error);
    case 422:
      return new AppError(serverCode ?? 'API_VALIDATION', detail || 'Revisa los datos ingresados: la validación del servidor falló.', 422, error);
    default:
      return new AppError(
        serverCode ?? 'API_SERVER_ERROR',
        detail || `El servidor respondió con un error (HTTP ${error.status}).`,
        error.status,
        error,
      );
  }
}

function extractServerError(body: unknown): ParsedApiError {
  if (typeof body === 'string') return { code: null, message: body.trim().slice(0, 300) };
  if (!body || typeof body !== 'object') return { code: null, message: '' };
  const record = body as Record<string, unknown>;
  const nested = record['error'];
  if (nested && typeof nested === 'object') {
    const errorRecord = nested as Record<string, unknown>;
    const code = typeof errorRecord['code'] === 'string' ? errorRecord['code'].trim() : null;
    const message = typeof errorRecord['message'] === 'string' ? errorRecord['message'].trim() : '';
    if (code || message) return { code, message: message.slice(0, 400) };
  }
  if (typeof nested === 'string') return { code: null, message: nested.trim().slice(0, 300) };
  const detail = record['detail'] ?? record['message'];
  if (typeof detail === 'string') return { code: null, message: detail.trim().slice(0, 300) };
  if (Array.isArray(detail)) {
    const parts = detail
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const msg = (item as Record<string, unknown>)['msg'];
          const loc = (item as Record<string, unknown>)['loc'];
          const field = Array.isArray(loc) ? String(loc[loc.length - 1] ?? '') : '';
          return [field ? `${field}:` : '', typeof msg === 'string' ? msg : ''].filter(Boolean).join(' ');
        }
        return '';
      })
      .filter(Boolean);
    return { code: null, message: parts.join(' ').slice(0, 400) };
  }
  return { code: null, message: '' };
}
