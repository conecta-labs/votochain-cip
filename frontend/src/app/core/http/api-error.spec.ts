import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { AppError } from '../errors/app-error';
import { toApiError } from './api-error';

describe('toApiError (FastAPI → AppError)', () => {
  it('mapea status 0 a API caída', () => {
    const error = toApiError(new HttpErrorResponse({ status: 0 }));
    expect(error.code).toBe('API_UNREACHABLE');
    expect(error.message).toMatch(/No se pudo conectar/);
  });

  it('mapea 401, 403, 404 y 409 con mensajes accionables', () => {
    expect(toApiError(new HttpErrorResponse({ status: 401 })).code).toBe('API_UNAUTHORIZED');
    expect(toApiError(new HttpErrorResponse({ status: 403 })).code).toBe('API_FORBIDDEN');
    expect(toApiError(new HttpErrorResponse({ status: 404 })).code).toBe('API_NOT_FOUND');
    expect(toApiError(new HttpErrorResponse({ status: 409, error: { detail: 'Conflicto de estado' } })).message).toBe(
      'Conflicto de estado',
    );
  });

  it('extrae detail string y errores de validación FastAPI (array)', () => {
    const stringError = toApiError(
      new HttpErrorResponse({ status: 400, error: { detail: 'El correo ya está registrado.' } }),
    );
    expect(stringError.code).toBe('API_BAD_REQUEST');
    expect(stringError.message).toBe('El correo ya está registrado.');

    const validation = toApiError(
      new HttpErrorResponse({
        status: 422,
        error: { detail: [{ loc: ['body', 'email'], msg: 'value is not a valid email address' }] },
      }),
    );
    expect(validation.code).toBe('API_VALIDATION');
    expect(validation.message).toContain('email: value is not a valid email address');
  });

  it('lee el sobre acordado { error: { code, message } } y conserva el código estable', () => {
    const error = toApiError(
      new HttpErrorResponse({
        status: 409,
        error: { error: { code: 'WALLET_ALREADY_LINKED', message: 'La billetera ya está vinculada.', details: null } },
      }),
    );
    expect(error.code).toBe('WALLET_ALREADY_LINKED');
    expect(error.message).toBe('La billetera ya está vinculada.');
    expect(error.status).toBe(409);
  });

  it('conserva instancias AppError ya normalizadas', () => {
    const original = new AppError('API_FORBIDDEN', 'Sin permiso', 403);
    expect(toApiError(original)).toBe(original);
  });
});
