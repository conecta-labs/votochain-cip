/**
 * ADAPTADOR TEMPORAL — DATOS DE DEMOSTRACIÓN (NO USAR EN PRODUCCIÓN).
 *
 * Se usa solo cuando `config.json` declara `"dataSource": "temporary-demo"` y
 * `allowTemporaryDemo: true`, mientras los carriles 2 (OpenAPI) y 3 (ABI)
 * publican los contratos definitivos. No contiene votos, hashes ni recibos
 * reales; la UI lo identifica con el banner de modo demostración.
 */
import {
  AuditEvent,
  AuditLogEntry,
  Ballot,
  BallotOption,
  BallotResult,
  BallotVoterStatus,
  CredentialStatus,
  Election,
  ElectionChainSnapshot,
  Jurisdiction,
  RollEntry,
  User,
  VoterChainStatus,
  VoterContext,
} from '../models/electoral.models';
import { AuthSession } from '../auth/auth.models';

export const DEMO_PASSWORD = 'demo1234';
export const DEMO_NOW_ISO = '2026-12-19T15:30:00.000Z';

export const DEMO_ELECTION_ID = '11111111-1111-4111-8111-111111111111';
export const DEMO_BALLOT_NACIONAL_ID = '22222222-2222-4222-8222-222222222201';
export const DEMO_BALLOT_DEPARTAMENTAL_ID = '22222222-2222-4222-8222-222222222202';
export const DEMO_BALLOT_CAPITULO_ID = '22222222-2222-4222-8222-222222222203';

const DEMO_OPTION_NACIONAL_1 = '33333333-3333-4333-8333-333333333301';
const DEMO_OPTION_NACIONAL_2 = '33333333-3333-4333-8333-333333333302';
const DEMO_OPTION_DEPARTAMENTAL_1 = '33333333-3333-4333-8333-333333333303';
const DEMO_OPTION_DEPARTAMENTAL_2 = '33333333-3333-4333-8333-333333333304';
const DEMO_OPTION_CAPITULO_1 = '33333333-3333-4333-8333-333333333305';
const DEMO_OPTION_CAPITULO_2 = '33333333-3333-4333-8333-333333333306';

export const DEMO_ADDRESSES = {
  admin: '0x1111111111111111111111111111111111111111',
  voter: '0x2222222222222222222222222222222222222222',
  voter2: '0x3333333333333333333333333333333333333333',
  voter3: '0x4444444444444444444444444444444444444444',
} as const;

export const DEMO_USERS: readonly User[] = [
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    email: 'admin@demo.votochain.pe',
    fullName: 'Elena Vargas Mendoza',
    role: 'ADMIN_ELECTORAL',
    documentId: 'DNI-DEMO-0001',
    cipCode: 'CIP-DEMO-0001',
    region: 'Lima',
    chapter: 'Lima',
    walletAddress: DEMO_ADDRESSES.admin,
    active: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    email: 'votante@demo.votochain.pe',
    fullName: 'Marco Antonio Quispe Rojas',
    role: 'VOTANTE',
    documentId: 'DNI-DEMO-0042',
    cipCode: 'CIP-DEMO-0042',
    region: 'La Libertad',
    chapter: 'Trujillo',
    walletAddress: DEMO_ADDRESSES.voter,
    active: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    email: 'votante2@demo.votochain.pe',
    fullName: 'Lucía Fernanda Ramos Díaz',
    role: 'VOTANTE',
    documentId: 'DNI-DEMO-0087',
    cipCode: 'CIP-DEMO-0087',
    region: 'Lima',
    chapter: 'Lima',
    walletAddress: DEMO_ADDRESSES.voter2,
    active: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
    email: 'votante3@demo.votochain.pe',
    fullName: 'Carlos Enrique Soto Paredes',
    role: 'VOTANTE',
    documentId: 'DNI-DEMO-0123',
    cipCode: 'CIP-DEMO-0123',
    region: 'Arequipa',
    chapter: 'Arequipa',
    walletAddress: DEMO_ADDRESSES.voter3,
    active: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
    email: 'votante4@demo.votochain.pe',
    fullName: 'Rosa María Chávez Núñez',
    role: 'VOTANTE',
    documentId: 'DNI-DEMO-0156',
    cipCode: 'CIP-DEMO-0156',
    region: 'La Libertad',
    chapter: 'Trujillo',
    walletAddress: null,
    active: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
    email: 'auditor@demo.votochain.pe',
    fullName: 'Ricardo Salinas Ponce',
    role: 'PERSONERO_AUDITOR',
    documentId: 'DNI-DEMO-0201',
    cipCode: 'CIP-DEMO-0201',
    region: 'Lima',
    chapter: 'Lima',
    walletAddress: null,
    active: true,
  },
] as const;

const ZERO_ID = '0x0000000000000000000000000000000000000000000000000000000000000000';

function option(
  id: string,
  number: number,
  name: string,
  candidateName: string,
  description: string,
): BallotOption {
  return { id, number, name, candidateName, description, chainRegistered: true };
}

const DEMO_BALLOTS: readonly Ballot[] = [
  {
    id: DEMO_BALLOT_NACIONAL_ID,
    kind: 'CONSEJO_NACIONAL',
    title: 'Consejo Nacional',
    description: 'Elige la lista que representará a los colegiados a nivel nacional.',
    chainRegistered: true,
    jurisdictionId: ZERO_ID,
    options: [
      option(DEMO_OPTION_NACIONAL_1, 1, 'Ingeniería para todos', 'Ing. Ana Torres Salazar (ficticia)', 'Renovación institucional y colegiatura digital.'),
      option(DEMO_OPTION_NACIONAL_2, 2, 'Renovación profesional', 'Ing. Luis Paredes Ríos (ficticio)', 'Formación continua y defensa del ejercicio profesional.'),
    ],
  },
  {
    id: DEMO_BALLOT_DEPARTAMENTAL_ID,
    kind: 'CONSEJO_DEPARTAMENTAL',
    title: 'Consejo Departamental / Asamblea',
    description: 'Elige a la lista que representará a los colegiados de tu región.',
    chainRegistered: true,
    jurisdictionId: 'a0000000-0000-4000-8000-000000000001',
    options: [
      option(DEMO_OPTION_DEPARTAMENTAL_1, 1, 'La Libertad en marcha', 'Ing. Carmen Flores Díaz (ficticia)', 'Más sedes descentralizadas y capacitación regional.'),
      option(DEMO_OPTION_DEPARTAMENTAL_2, 2, 'Colegiatura digna', 'Ing. Jorge Salazar Vega (ficticio)', 'Transparencia en la gestión y apoyo al colegiado.'),
    ],
  },
  {
    id: DEMO_BALLOT_CAPITULO_ID,
    kind: 'CAPITULO',
    title: 'Capítulo de Trujillo',
    description: 'Elige a la directiva del capítulo profesional al que perteneces.',
    chainRegistered: true,
    jurisdictionId: 'c0000000-0000-4000-8000-000000000001',
    options: [
      option(DEMO_OPTION_CAPITULO_1, 1, 'Capítulo abierto', 'Ing. María Elena Ruiz Campos (ficticia)', 'Integración con universidades y jóvenes profesionales.'),
      option(DEMO_OPTION_CAPITULO_2, 2, 'Jóvenes ingenieros', 'Ing. Diego Campos León (ficticio)', 'Mentoría, empleabilidad y comunidad técnica.'),
    ],
  },
] as const;

export const DEMO_ELECTIONS: readonly Election[] = [
  {
    id: DEMO_ELECTION_ID,
    name: 'Elección General CIP 2026 — Demo académico',
    description:
      'Proceso de demostración con tres cédulas: Consejo Nacional, Consejo Departamental / Asamblea y Capítulo. Listas, candidatos y colegiados son ficticios.',
    startsAt: '2026-12-19T13:00:00.000Z',
    endsAt: '2026-12-20T01:00:00.000Z',
    jurisdiction: 'Nacional — Perú (datos ficticios)',
    chainRegistered: true,
    ballots: [...DEMO_BALLOTS],
  },
] as const;

export const DEMO_ACCOUNTS: Readonly<Record<string, { password: string; userId: string }>> = {
  'admin@demo.votochain.pe': { password: DEMO_PASSWORD, userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' },
  'votante@demo.votochain.pe': { password: DEMO_PASSWORD, userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2' },
  'auditor@demo.votochain.pe': { password: DEMO_PASSWORD, userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6' },
};

export function demoAuthSession(userId: string): AuthSession {
  const user = DEMO_USERS.find((item) => item.id === userId);
  if (!user) throw new Error('Usuario demo no encontrado.');
  // Token de marcador local (no es un JWT real y no sirve contra la API).
  const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
  return {
    accessToken: `demo-session.${user.id}.${expiresAt}`,
    tokenType: 'Demo',
    expiresAt,
    user,
  };
}

export function demoVoterContext(userId: string): VoterContext {
  const voter = DEMO_USERS.find((item) => item.id === userId);
  const wallet = voter?.walletAddress ?? null;
  return {
    electionId: DEMO_ELECTION_ID,
    userId,
    voterId: userId,
    walletAddress: wallet,
    linkedAt: wallet ? DEMO_NOW_ISO : null,
    applicableBallotIds: [DEMO_BALLOT_NACIONAL_ID, DEMO_BALLOT_DEPARTAMENTAL_ID, DEMO_BALLOT_CAPITULO_ID],
    registry: {
      listed: wallet !== null,
      region: voter?.region ?? null,
      chapter: voter?.chapter ?? null,
    },
  };
}

export function demoElectionSnapshot(): ElectionChainSnapshot {
  return {
    state: 1,
    voterCount: 240,
    ballotCount: 3,
    totalVotesCast: 531,
  };
}

export function demoResults(): readonly BallotResult[] {
  return [
    {
      ballotId: DEMO_BALLOT_NACIONAL_ID,
      totalVotes: 277,
      options: [
        { optionId: DEMO_OPTION_NACIONAL_1, votes: 142 },
        { optionId: DEMO_OPTION_NACIONAL_2, votes: 118 },
        { optionId: 'blank', votes: 17 },
      ],
    },
    {
      ballotId: DEMO_BALLOT_DEPARTAMENTAL_ID,
      totalVotes: 159,
      options: [
        { optionId: DEMO_OPTION_DEPARTAMENTAL_1, votes: 86 },
        { optionId: DEMO_OPTION_DEPARTAMENTAL_2, votes: 64 },
        { optionId: 'blank', votes: 9 },
      ],
    },
    {
      ballotId: DEMO_BALLOT_CAPITULO_ID,
      totalVotes: 95,
      options: [
        { optionId: DEMO_OPTION_CAPITULO_1, votes: 51 },
        { optionId: DEMO_OPTION_CAPITULO_2, votes: 38 },
        { optionId: 'blank', votes: 6 },
      ],
    },
  ];
}

export function demoVoterChainStatus(address: string): VoterChainStatus {
  const normalized = address.toLowerCase();
  const ballots = DEMO_ELECTIONS[0].ballots.map<BallotVoterStatus>((ballot) => ({ ballotId: ballot.id, eligible: true, hasVoted: false }));
  const known = (enabled: boolean, credentialValid: boolean): VoterChainStatus => ({
    address,
    voterId: null,
    registered: true,
    enabled,
    eligible: enabled,
    credentialValid,
    ballots,
  });
  if (normalized === DEMO_ADDRESSES.voter.toLowerCase()) {
    ballots[0] = { ...ballots[0], hasVoted: true };
    return known(true, true);
  }
  if (normalized === DEMO_ADDRESSES.voter2.toLowerCase()) {
    return known(true, true);
  }
  if (normalized === DEMO_ADDRESSES.voter3.toLowerCase()) {
    return known(true, false);
  }
  return {
    address,
    voterId: null,
    registered: false,
    enabled: false,
    eligible: false,
    credentialValid: false,
    ballots: DEMO_ELECTIONS[0].ballots.map((ballot) => ({ ballotId: ballot.id, eligible: false, hasVoted: false })),
  };
}

export function demoRollEntries(): RollEntry[] {
  const voters = DEMO_USERS.filter((user) => user.role === 'VOTANTE');
  return voters.map((user, index) => {
    const credentialStatus: CredentialStatus =
      index === 0 || index === 1 ? 'EMITIDA' : index === 2 ? 'REVOCADA' : 'NO_EMITIDA';
    return {
      id: `demo-roll-${index + 1}`,
      electionId: DEMO_ELECTION_ID,
      participantId: user.voterId ?? user.id,
      participantChainId: '',
      chainRegistered: true,
      credentialStatus,
      credentialTokenId: null,
      credentialWallet: user.walletAddress,
      credentialTxHash: null,
      walletAddress: user.walletAddress,
      walletLinkedAt: user.walletAddress ? DEMO_NOW_ISO : null,
      colegiadoId: user.id,
      colegiadoFullName: user.fullName,
      colegiadoCipCode: user.cipCode,
      departmentCode: user.region,
      chapterCode: user.chapter,
    };
  });
}

export function demoAuditEvents(): readonly AuditEvent[] {
  return [
    {
      id: 'demo-evt-1',
      electionId: DEMO_ELECTION_ID,
      eventType: 'ELECTION_STATE_CHANGED',
      summary: 'Elección abierta para recibir votos (dato demo, sin transacción).',
      actor: DEMO_ADDRESSES.admin,
      txHash: null,
      logIndex: null,
      blockNumber: null,
      timestamp: '2026-12-19T13:00:00.000Z',
      chainId: 31337,
      contractAddress: null,
      source: 'temporary-demo',
    },
    {
      id: 'demo-evt-2',
      electionId: DEMO_ELECTION_ID,
      eventType: 'CREDENTIAL_ISSUED',
      summary: 'Credencial electoral emitida a colegiado de demostración.',
      actor: DEMO_ADDRESSES.admin,
      txHash: null,
      logIndex: null,
      blockNumber: null,
      timestamp: '2026-12-19T13:12:00.000Z',
      chainId: 31337,
      contractAddress: null,
      source: 'temporary-demo',
    },
    {
      id: 'demo-evt-3',
      electionId: DEMO_ELECTION_ID,
      eventType: 'ELIGIBILITY_CHANGED',
      summary: 'Habilitación de padrón actualizada (demo).',
      actor: DEMO_ADDRESSES.admin,
      txHash: null,
      logIndex: null,
      blockNumber: null,
      timestamp: '2026-12-19T13:15:00.000Z',
      chainId: 31337,
      contractAddress: null,
      source: 'temporary-demo',
    },
    {
      id: 'demo-evt-4',
      electionId: DEMO_ELECTION_ID,
      eventType: 'VOTE_CAST',
      summary: 'Voto emitido en la cédula Consejo Nacional (demo, sin tx verificable).',
      actor: null,
      txHash: null,
      logIndex: null,
      blockNumber: null,
      timestamp: '2026-12-19T14:02:00.000Z',
      chainId: 31337,
      contractAddress: null,
      source: 'temporary-demo',
    },
  ];
}

/** Jurisdicciones demo (mismos códigos que el seed del backend; IDs on-chain no reales). */
export const DEMO_JURISDICTIONS: readonly Jurisdiction[] = [
  {
    id: 'a1000000-0000-4000-8000-000000000001',
    code: 'NACIONAL',
    name: 'Perú (ficticio)',
    level: 'NACIONAL',
    parentCode: null,
    chainJurisdictionId: 'demo-sin-cadena',
  },
  {
    id: 'a0000000-0000-4000-8000-000000000001',
    code: 'LIMA',
    name: 'Lima',
    level: 'DEPARTAMENTAL',
    parentCode: 'NACIONAL',
    chainJurisdictionId: 'demo-sin-cadena',
  },
  {
    id: 'a0000000-0000-4000-8000-000000000002',
    code: 'AREQUIPA',
    name: 'Arequipa',
    level: 'DEPARTAMENTAL',
    parentCode: 'NACIONAL',
    chainJurisdictionId: 'demo-sin-cadena',
  },
  {
    id: 'c0000000-0000-4000-8000-000000000001',
    code: 'CAP_LIMA_CENTRO',
    name: 'Lima Centro',
    level: 'CAPITULO',
    parentCode: 'LIMA',
    chainJurisdictionId: 'demo-sin-cadena',
  },
  {
    id: 'c0000000-0000-4000-8000-000000000002',
    code: 'CAP_LIMA_NORTE',
    name: 'Lima Norte',
    level: 'CAPITULO',
    parentCode: 'LIMA',
    chainJurisdictionId: 'demo-sin-cadena',
  },
  {
    id: 'c0000000-0000-4000-8000-000000000003',
    code: 'CAP_AREQUIPA_SUR',
    name: 'Arequipa Sur',
    level: 'CAPITULO',
    parentCode: 'AREQUIPA',
    chainJurisdictionId: 'demo-sin-cadena',
  },
];

/** Bitácora administrativa demo: solo lectura, marcada como proyección local. */
export function demoAuditLog(): AuditLogEntry[] {
  return [
    {
      id: 'demo-log-1',
      actorUserId: null,
      actorRole: 'SYSTEM',
      action: 'DEMO_SEEDED',
      entityType: 'system',
      entityId: DEMO_ELECTION_ID,
      electionId: DEMO_ELECTION_ID,
      details: { origen: 'temporary-demo' },
      createdAt: '2026-12-19T12:00:00.000Z',
    },
    {
      id: 'demo-log-2',
      actorUserId: null,
      actorRole: 'ADMIN_ELECTORAL',
      action: 'USER_UPDATED',
      entityType: 'user',
      entityId: 'demo-user',
      electionId: null,
      details: { changed_fields: ['full_name'] },
      createdAt: '2026-12-19T12:10:00.000Z',
    },
  ];
}
