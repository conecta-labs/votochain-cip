import { describe, expect, it } from 'vitest';
import { normalizeRole, homeForRole, isElectionState, roleCan, type Role } from '../models/electoral.models';
import {
  decodeJwtExpiry,
  isSessionExpired,
  parseAuthSession,
  parseUser,
} from './auth.models';

function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.firma-demo`;
}

describe('normalizeRole y permisos', () => {
  it('acepta alias de roles del backend y normaliza a los tres roles canónicos', () => {
    expect(normalizeRole('admin_electoral')).toBe('ADMIN_ELECTORAL');
    expect(normalizeRole('Administrador Electoral')).toBe('ADMIN_ELECTORAL');
    expect(normalizeRole('VOTANTE')).toBe('VOTANTE');
    expect(normalizeRole('PERSONERO/AUDITOR')).toBe('PERSONERO_AUDITOR');
    expect(normalizeRole('auditor')).toBe('PERSONERO_AUDITOR');
  });

  it('rechaza roles desconocidos', () => {
    expect(() => normalizeRole('SUPERADMIN')).toThrow(/no reconocido/);
    expect(() => normalizeRole(null)).toThrow(/no reconocido/);
  });

  it('la UI solo habilita navegación según rol; no es autorización real', () => {
    expect(roleCan('ADMIN_ELECTORAL', 'admin')).toBe(true);
    expect(roleCan('ADMIN_ELECTORAL', 'audit')).toBe(true);
    expect(roleCan('ADMIN_ELECTORAL', 'vote')).toBe(false);
    expect(roleCan('VOTANTE', 'vote')).toBe(true);
    expect(roleCan('VOTANTE', 'admin')).toBe(false);
    expect(roleCan('PERSONERO_AUDITOR', 'audit')).toBe(true);
    expect(roleCan('PERSONERO_AUDITOR', 'admin')).toBe(false);
    expect(roleCan(null, 'vote')).toBe(false);
    expect(roleCan('VOTANTE', undefined)).toBe(true);
  });

  it('mapea cada rol a su panel inicial', () => {
    const cases: Array<[Role, string]> = [
      ['ADMIN_ELECTORAL', '/app/admin'],
      ['VOTANTE', '/app/votante'],
      ['PERSONERO_AUDITOR', '/app/auditoria'],
    ];
    for (const [role, route] of cases) expect(homeForRole(role)).toBe(route);
  });

  it('reconoce únicamente estados de elección 0, 1 y 2', () => {
    expect(isElectionState(0)).toBe(true);
    expect(isElectionState(1)).toBe(true);
    expect(isElectionState(2)).toBe(true);
    expect(isElectionState(3)).toBe(false);
    expect(isElectionState('1')).toBe(false);
  });
});

describe('parseAuthSession', () => {
  it('normaliza una respuesta FastAPI en snake_case y decodifica exp del JWT', () => {
    const token = fakeJwt({ sub: 'u1', exp: 2_000_000_000 });
    const session = parseAuthSession({
      access_token: token,
      token_type: 'bearer',
      user: {
        id: 'u1',
        email: 'votante@demo.pe',
        full_name: 'Marco Quispe',
        role: 'PERSONERO/AUDITOR',
        cip_code: 'CIP-1',
        wallet_address: '0xabc',
      },
    });
    expect(session.accessToken).toBe(token);
    expect(session.expiresAt).toBe(2_000_000_000_000);
    expect(session.user.fullName).toBe('Marco Quispe');
    expect(session.user.role).toBe('PERSONERO_AUDITOR');
    expect(session.user.walletAddress).toBe('0xabc');
  });

  it('acepta expires_in relativo y forma camelCase', () => {
    const before = Date.now();
    const session = parseAuthSession({
      accessToken: 'token-sin-jwt',
      expiresIn: 600,
      user: { id: 'u2', email: 'a@b.pe', fullName: 'Ana', role: 'VOTANTE' },
    });
    expect(session.expiresAt).toBeGreaterThanOrEqual(before + 600_000);
    expect(session.tokenType).toBe('Bearer');
  });

  it('rechaza respuestas sin token o con usuario incompleto', () => {
    expect(() => parseAuthSession({ user: { id: 'u1' } })).toThrow(/token/);
    expect(() => parseAuthSession({ access_token: 'x', user: { id: 'u1' } })).toThrow(/completo/);
    expect(() =>
      parseUser({ id: 'u1', email: 'x@y.pe', fullName: 'X', role: 'DESCONOCIDO' }),
    ).toThrow(/Rol/);
  });

  it('detecta sesiones expiradas y JWT sin exp', () => {
    const token = fakeJwt({ exp: 1_000 });
    expect(decodeJwtExpiry(token)).toBe(1_000_000);
    expect(decodeJwtExpiry('no-es-jwt')).toBeNull();
    const session = {
      accessToken: token,
      tokenType: 'Bearer',
      expiresAt: 1_000_000,
      user: parseUser({ id: 'u1', email: 'a@b.pe', fullName: 'Ana', role: 'VOTANTE' }),
    };
    expect(isSessionExpired(session, 1_000_001)).toBe(true);
    expect(isSessionExpired(session, 999_999)).toBe(false);
    expect(isSessionExpired({ ...session, expiresAt: null }, 9_999_999)).toBe(false);
  });
});
