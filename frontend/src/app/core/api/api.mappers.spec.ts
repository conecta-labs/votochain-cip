import { describe, expect, it } from 'vitest';
import { parseAuditLogEntries, parseJurisdictions } from './api.mappers';

describe('api.mappers: jurisdicciones y bitácora administrativa', () => {
  it('mapea JurisdictionOut[] del backend', () => {
    const result = parseJurisdictions([
      {
        id: 'a0000000-0000-4000-8000-000000000001',
        code: 'LIMA',
        name: 'Lima',
        level: 'DEPARTAMENTAL',
        parent_code: 'NACIONAL',
        chain_jurisdiction_id: '0x1fb5ab9d',
      },
      {
        id: 'c0000000-0000-4000-8000-000000000001',
        code: 'CAP_LIMA_CENTRO',
        name: 'Lima Centro',
        level: 'CAPITULO',
        parent_code: 'LIMA',
        chain_jurisdiction_id: '0x9b37bbfa',
      },
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ code: 'LIMA', level: 'DEPARTAMENTAL', parentCode: 'NACIONAL' });
    expect(result[1]).toMatchObject({ code: 'CAP_LIMA_CENTRO', level: 'CAPITULO', parentCode: 'LIMA' });
  });

  it('mapea AuditLogPage y tolera detalles/actores nulos', () => {
    const result = parseAuditLogEntries({
      items: [
        {
          id: 'log-1',
          actor_user_id: null,
          actor_role: 'SYSTEM',
          action: 'DEMO_SEEDED',
          entity_type: 'system',
          entity_id: 'e1',
          election_id: 'e1',
          details: { created: { users: 8 } },
          created_at: '2026-12-19T12:00:00Z',
        },
        {
          id: 'log-2',
          action: 'USER_UPDATED',
          entity_type: 'user',
          actor_role: 'ADMIN_ELECTORAL',
          details: null,
          created_at: '2026-12-19T12:05:00Z',
        },
      ],
      total: 2,
      limit: 50,
      offset: 0,
    });
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      action: 'DEMO_SEEDED',
      actorRole: 'SYSTEM',
      entityType: 'system',
      details: { created: { users: 8 } },
    });
    expect(result[1]?.details).toEqual({});
    expect(result[1]?.actorUserId).toBeNull();
  });

  it('acepta respuesta vacía o paginada sin items', () => {
    expect(parseJurisdictions({ items: [] })).toEqual([]);
    expect(parseAuditLogEntries({ items: [] })).toEqual([]);
  });
});
