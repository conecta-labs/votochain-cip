/**
 * Escenario demo reproducible de VotoChain CIP.
 * UUIDs publicos fijos (ficticios) que backend/frontend pueden replicar en PostgreSQL/Angular.
 * Todos los IDs en cadena se derivan como keccak256(utf8(uuid)); ver scripts/lib/ids.js.
 *
 * Cuentas Hardhat por defecto (chainId 31337):
 *   account #0 -> despliegue, DEFAULT_ADMIN_ROLE, ADMIN_ELECTORAL_ROLE, CREDENTIAL_ISSUER_ROLE
 *   account #1..#6 -> votantes de prueba
 */

const DEPARTMENTS = [
  { key: "lima", name: "Lima", uuid: "a0000000-0000-4000-8000-000000000001" },
  { key: "arequipa", name: "Arequipa", uuid: "a0000000-0000-4000-8000-000000000002" },
];

const CHAPTERS = [
  {
    key: "lima_centro",
    name: "Lima Centro",
    uuid: "c0000000-0000-4000-8000-000000000001",
    departmentKey: "lima",
  },
  {
    key: "lima_norte",
    name: "Lima Norte",
    uuid: "c0000000-0000-4000-8000-000000000002",
    departmentKey: "lima",
  },
  {
    key: "arequipa_sur",
    name: "Arequipa Sur",
    uuid: "c0000000-0000-4000-8000-000000000003",
    departmentKey: "arequipa",
  },
];

const ELECTION = {
  key: "elecciones_cip_2026_demo",
  uuid: "e1000000-0000-4000-8000-000000000001",
  name: "Elecciones Generales CIP 2026 (Demo)",
};

const BALLOTS = [
  {
    key: "nacional",
    uuid: "b0000000-0000-4000-8000-000000000001",
    name: "Consejo Nacional",
    scope: "Nacional",
    scopeCode: 0,
    jurisdictionKey: null,
    options: [
      { key: "nacional_lista_1", uuid: "01000000-0000-4000-8000-000000000001", name: "Lista 1 - Ingeniería Digital" },
      { key: "nacional_lista_2", uuid: "01000000-0000-4000-8000-000000000002", name: "Lista 2 - Renovación Gremial" },
      { key: "nacional_lista_3", uuid: "01000000-0000-4000-8000-000000000003", name: "Lista 3 - Unidad Colegiada" },
    ],
  },
  {
    key: "departamental_lima",
    uuid: "b0000000-0000-4000-8000-000000000002",
    name: "Consejo Departamental - Lima",
    scope: "Departamental",
    scopeCode: 1,
    jurisdictionKey: "lima",
    jurisdictionType: "department",
    options: [
      { key: "departamental_lista_1", uuid: "02000000-0000-4000-8000-000000000001", name: "Lista 1 - Lima Integra" },
      { key: "departamental_lista_2", uuid: "02000000-0000-4000-8000-000000000002", name: "Lista 2 - Lima Progresa" },
    ],
  },
  {
    key: "capitulo_lima_centro",
    uuid: "b0000000-0000-4000-8000-000000000003",
    name: "Capítulo - Lima Centro",
    scope: "Capitulo",
    scopeCode: 2,
    jurisdictionKey: "lima_centro",
    jurisdictionType: "chapter",
    options: [
      { key: "capitulo_lista_1", uuid: "03000000-0000-4000-8000-000000000001", name: "Lista 1 - Centro Unido" },
      { key: "capitulo_lista_2", uuid: "03000000-0000-4000-8000-000000000002", name: "Lista 2 - Centro Técnico" },
    ],
  },
];

/**
 * Votantes de prueba. `credential` indica si se emite SBT; `enabled` es el estado final
 * antes de abrir. votante_5 recibe credencial mientras está habilitado y luego se deshabilita
 * (permite demostrar VoterNotEnabled con credencial activa). votante_6 queda sin credencial.
 */
const VOTERS = [
  {
    key: "votante_1",
    uuid: "f0000000-0000-4000-8000-000000000001",
    label: "Votante 1 - Lima / Lima Centro (sin votos previos; ideal para demo en vivo)",
    accountIndex: 1,
    departmentKey: "lima",
    chapterKey: "lima_centro",
    enabled: true,
    credential: true,
  },
  {
    key: "votante_2",
    uuid: "f0000000-0000-4000-8000-000000000002",
    label: "Votante 2 - Lima / Lima Centro",
    accountIndex: 2,
    departmentKey: "lima",
    chapterKey: "lima_centro",
    enabled: true,
    credential: true,
  },
  {
    key: "votante_3",
    uuid: "f0000000-0000-4000-8000-000000000003",
    label: "Votante 3 - Lima / Lima Norte",
    accountIndex: 3,
    departmentKey: "lima",
    chapterKey: "lima_norte",
    enabled: true,
    credential: true,
  },
  {
    key: "votante_4",
    uuid: "f0000000-0000-4000-8000-000000000004",
    label: "Votante 4 - Arequipa / Arequipa Sur",
    accountIndex: 4,
    departmentKey: "arequipa",
    chapterKey: "arequipa_sur",
    enabled: true,
    credential: true,
  },
  {
    key: "votante_5",
    uuid: "f0000000-0000-4000-8000-000000000005",
    label: "Votante 5 - Lima / Lima Centro (credencial emitida y luego deshabilitado)",
    accountIndex: 5,
    departmentKey: "lima",
    chapterKey: "lima_centro",
    enabled: false,
    credential: true,
  },
  {
    key: "votante_6",
    uuid: "f0000000-0000-4000-8000-000000000006",
    label: "Votante 6 - Arequipa / Arequipa Sur (habilitado sin credencial)",
    accountIndex: 6,
    departmentKey: "arequipa",
    chapterKey: "arequipa_sur",
    enabled: true,
    credential: false,
  },
];

/**
 * Votos precargados por el seed (opcional, SEED_SKIP_VOTES=1 los omite).
 * `optionKey: null` representa voto en blanco (bytes32(0)).
 * votante_1 queda sin votar para la demostracion en vivo.
 */
const PRECAST_VOTES = [
  { voterKey: "votante_2", ballotKey: "nacional", optionKey: "nacional_lista_1" },
  { voterKey: "votante_2", ballotKey: "departamental_lima", optionKey: "departamental_lista_1" },
  { voterKey: "votante_2", ballotKey: "capitulo_lima_centro", optionKey: "capitulo_lista_2" },
  { voterKey: "votante_3", ballotKey: "nacional", optionKey: "nacional_lista_2" },
  { voterKey: "votante_3", ballotKey: "departamental_lima", optionKey: null },
  { voterKey: "votante_4", ballotKey: "nacional", optionKey: null },
];

module.exports = { DEPARTMENTS, CHAPTERS, ELECTION, BALLOTS, VOTERS, PRECAST_VOTES };
