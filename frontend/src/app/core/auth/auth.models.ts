import { User } from '../models/electoral.models';

export interface AuthSession {
  accessToken: string;
  tokenType: string;
  expiresAt: number | null;
  user: User;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

/** Forma cruda que puede devolver FastAPI; se normaliza en `parseAuthSession`. */
export interface RawAuthResponse {
  access_token?: unknown;
  accessToken?: unknown;
  token_type?: unknown;
  tokenType?: unknown;
  expires_at?: unknown;
  expiresAt?: unknown;
  expires_in?: unknown;
  expiresIn?: unknown;
  user?: unknown;
}

export function parseAuthSession(raw: unknown): AuthSession {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Respuesta de autenticación inválida.');
  }
  const record = raw as RawAuthResponse;
  const accessToken = stringValue(record.access_token ?? record.accessToken);
  if (!accessToken) throw new Error('La respuesta de login no incluye el token de acceso.');
  const tokenType = stringValue(record.token_type ?? record.tokenType) || 'Bearer';
  const user = parseUser(record.user);
  const expiresAt = resolveExpiry(record, accessToken);
  return { accessToken, tokenType, expiresAt, user };
}

export function parseUser(raw: unknown): User {
  if (!raw || typeof raw !== 'object') throw new Error('La respuesta no incluye un usuario válido.');
  const record = raw as Record<string, unknown>;
  const colegiado =
    record['colegiado'] && typeof record['colegiado'] === 'object'
      ? (record['colegiado'] as Record<string, unknown>)
      : {};
  const wallet =
    record['wallet'] && typeof record['wallet'] === 'object'
      ? (record['wallet'] as Record<string, unknown>)
      : {};
  const id = stringValue(record['id']);
  const email = stringValue(record['email']);
  const fullName = stringValue(
    record['fullName'] ?? record['full_name'] ?? record['name'] ?? colegiado['full_name'],
  );
  if (!id || !email || !fullName) {
    throw new Error('El usuario recibido está incompleto (id, correo o nombre).');
  }
  const rawRole = record['role'];
  let role: User['role'];
  try {
    role = normalizeRoleValue(rawRole);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'Rol electoral inválido.');
  }
  const status = stringValue(record['status']).toUpperCase();
  return {
    id,
    email,
    fullName,
    role,
    documentId: nullableString(
      record['documentId'] ?? record['document_id'] ?? colegiado['fictional_dni'],
    ),
    cipCode: nullableString(record['cipCode'] ?? record['cip_code'] ?? colegiado['cip_code']),
    region: nullableString(
      record['region'] ?? colegiado['department_code'] ?? colegiado['department_name'],
    ),
    chapter: nullableString(
      record['chapter'] ?? colegiado['chapter_code'] ?? colegiado['chapter_name'],
    ),
    walletAddress: nullableString(
      record['walletAddress'] ?? record['wallet_address'] ?? wallet['address'],
    ),
    active: record['active'] !== false && status !== 'INACTIVO',
    voterId: nullableString(
      record['voterId'] ??
        record['voter_id'] ??
        record['participantId'] ??
        record['participant_id'] ??
        record['colegiadoId'] ??
        record['colegiado_id'] ??
        colegiado['id'],
    ),
    departmentId: nullableString(record['departmentId'] ?? record['department_id']),
    chapterId: nullableString(record['chapterId'] ?? record['chapter_id']),
  };
}

function normalizeRoleValue(raw: unknown): User['role'] {
  // Import diferido para mantener este parser libre de dependencias circulares.
  const value = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s/.-]+/g, '_');
  if (value === 'ADMIN_ELECTORAL' || value === 'ADMINISTRADOR_ELECTORAL') return 'ADMIN_ELECTORAL';
  if (value === 'VOTANTE') return 'VOTANTE';
  if (['PERSONERO_AUDITOR', 'PERSONERO', 'AUDITOR', 'OBSERVADOR'].includes(value)) {
    return 'PERSONERO_AUDITOR';
  }
  throw new Error(`Rol electoral no reconocido: ${String(raw ?? 'vacío')}`);
}

function resolveExpiry(record: RawAuthResponse, token: string): number | null {
  const explicit = record.expires_at ?? record.expiresAt;
  if (typeof explicit === 'number' && Number.isFinite(explicit)) {
    return explicit < 10_000_000_000 ? explicit * 1000 : explicit;
  }
  if (typeof explicit === 'string' && explicit.trim()) {
    const asNumber = Number(explicit);
    if (Number.isFinite(asNumber)) return asNumber < 10_000_000_000 ? asNumber * 1000 : asNumber;
    const parsedDate = Date.parse(explicit);
    if (Number.isFinite(parsedDate)) return parsedDate;
  }
  const relative = Number(record.expires_in ?? record.expiresIn);
  if (Number.isFinite(relative) && relative > 0) return Date.now() + relative * 1000;
  return decodeJwtExpiry(token);
}

export function decodeJwtExpiry(token: string): number | null {
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded)) as Record<string, unknown>;
    const exp = payload['exp'];
    return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

export function isSessionExpired(session: AuthSession, now = Date.now()): boolean {
  return session.expiresAt !== null && session.expiresAt <= now;
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function nullableString(value: unknown): string | null {
  const text = stringValue(value);
  return text ? text : null;
}
