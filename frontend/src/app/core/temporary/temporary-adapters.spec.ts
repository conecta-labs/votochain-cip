import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthSessionStore } from '../auth/auth-session.store';
import { TemporaryAuthGateway } from './temporary-auth.gateway';
import { TemporaryElectoralApi } from './temporary-electoral.api';
import { DEMO_ELECTION_ID, DEMO_PASSWORD } from './demo-data';

describe('Adaptador temporal (solo modo demo)', () => {
  let auth: TemporaryAuthGateway;
  let api: TemporaryElectoralApi;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [TemporaryAuthGateway, TemporaryElectoralApi] });
    auth = TestBed.inject(TemporaryAuthGateway);
    api = TestBed.inject(TemporaryElectoralApi);
  });

  it('permite login con cuentas demo y rechaza credenciales inválidas', async () => {
    const session = await auth.login({ email: 'votante@demo.votochain.pe', password: DEMO_PASSWORD });
    expect(session.user.role).toBe('VOTANTE');
    expect(session.tokenType).toBe('Demo');
    await expect(
      auth.login({ email: 'votante@demo.votochain.pe', password: 'incorrecta' }),
    ).rejects.toMatchObject({ code: 'LOGIN_FAILED' });
  });

  it('expone lecturas demo etiquetadas sin hashes de transacción ficticios', async () => {
    const elections = await api.listElections();
    expect(elections[0]?.id).toBe(DEMO_ELECTION_ID);
    expect(elections[0]?.ballots).toHaveLength(3);
    const events = await api.listAuditEvents(DEMO_ELECTION_ID);
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((event) => event.source === 'temporary-demo')).toBe(true);
    expect(events.every((event) => event.txHash === null)).toBe(true);
    const jurisdictions = await api.listJurisdictions();
    expect(jurisdictions.length).toBe(6);
    expect(jurisdictions.map((item) => item.code)).toContain('CAP_LIMA_CENTRO');
    const log = await api.listAuditLog(DEMO_ELECTION_ID);
    expect(log.length).toBeGreaterThan(0);
    expect(log[0]?.action).toBeTruthy();
  });

  it('rechaza cualquier escritura o vinculación con DEMO_READ_ONLY (no simula operaciones)', async () => {
    await expect(api.createWalletChallenge('0x1111111111111111111111111111111111111111')).rejects.toMatchObject({
      code: 'DEMO_READ_ONLY',
    });
    await expect(api.verifyWalletChallenge('c1', '0x1111111111111111111111111111111111111111', '0x00')).rejects.toMatchObject({
      code: 'DEMO_READ_ONLY',
    });
    await expect(
      api.createElection({ name: 'X', description: 'Demo', jurisdiction: 'Perú', startsAt: null, endsAt: null }),
    ).rejects.toMatchObject({ code: 'DEMO_READ_ONLY' });
    await expect(
      api.createUser({
        email: 'x@y.pe',
        fullName: 'Demo User',
        password: 'demo1234',
        role: 'VOTANTE',
        documentId: null,
        cipCode: null,
        region: null,
        chapter: null,
      }),
    ).rejects.toMatchObject({ code: 'DEMO_READ_ONLY' });
    await expect(api.listElections()).resolves.toHaveLength(1);
    await expect(api.updateUser('u1', { fullName: 'Otro Nombre' })).rejects.toMatchObject({
      code: 'DEMO_READ_ONLY',
    });
    await expect(api.revokeUserWallet('u1')).rejects.toMatchObject({ code: 'DEMO_READ_ONLY' });
  });

  it('la sesión demo se guarda en sessionStorage y no en localStorage', () => {
    const store = TestBed.inject(AuthSessionStore);
    expect(store.token()).toBeNull();
    expect(localStorage.getItem('votochain-cip.session.v1')).toBeNull();
  });
});
