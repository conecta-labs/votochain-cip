const { ethers } = require("hardhat");
const { uuidToId, ZERO_BYTES32 } = require("../scripts/lib/ids");

function testUuid(n) {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

const UUIDS = {
  election: testUuid(1),
  nacional: testUuid(2),
  departamental: testUuid(3),
  capitulo: testUuid(4),
  deptLima: testUuid(5),
  deptArequipa: testUuid(6),
  chapLimaCentro: testUuid(7),
  chapLimaNorte: testUuid(8),
  chapArequipaSur: testUuid(9),
  optNac1: testUuid(101),
  optNac2: testUuid(102),
  optDep1: testUuid(103),
  optDep2: testUuid(104),
  optCap1: testUuid(105),
  optCap2: testUuid(106),
  voter1: testUuid(201),
  voter2: testUuid(202),
  voter3: testUuid(203),
  voter4: testUuid(204),
  voter5: testUuid(205),
  voter6: testUuid(206),
  otherElection: testUuid(300),
  otherBallot: testUuid(301),
  unknown: testUuid(999),
};

const ID = Object.fromEntries(Object.entries(UUIDS).map(([key, value]) => [key, uuidToId(value)]));

const STATES = { Preparacion: 0n, Abierta: 1n, Cerrada: 2n };
const SCOPES = { Nacional: 0n, Departamental: 1n, Capitulo: 2n };

/**
 * Despliega credencial + eleccion y reparte roles en cuentas distintas:
 * deployer = DEFAULT_ADMIN_ROLE, admin = ADMIN_ELECTORAL_ROLE, issuer = CREDENTIAL_ISSUER_ROLE.
 */
async function deployFixture() {
  const signers = await ethers.getSigners();
  const [
    deployer,
    admin,
    issuer,
    voter1,
    voter2,
    voter3,
    voter4,
    voter5,
    voter6,
    outsider,
    auditor,
    newWallet,
    otherWallet,
  ] = signers;

  const Credential = await ethers.getContractFactory("VotoChainCredential");
  const credential = await Credential.deploy();
  await credential.waitForDeployment();

  const Election = await ethers.getContractFactory("VotoChainElection");
  const election = await Election.deploy(await credential.getAddress());
  await election.waitForDeployment();

  const roles = {
    DEFAULT_ADMIN_ROLE: ethers.ZeroHash,
    ADMIN_ELECTORAL_ROLE: await election.ADMIN_ELECTORAL_ROLE(),
    CREDENTIAL_ISSUER_ROLE: await election.CREDENTIAL_ISSUER_ROLE(),
    MINTER_ROLE: await credential.MINTER_ROLE(),
  };

  await credential.grantRole(roles.MINTER_ROLE, await election.getAddress());
  await election.grantRole(roles.ADMIN_ELECTORAL_ROLE, admin.address);
  await election.grantRole(roles.CREDENTIAL_ISSUER_ROLE, issuer.address);

  return {
    deployer,
    admin,
    issuer,
    voter1,
    voter2,
    voter3,
    voter4,
    voter5,
    voter6,
    outsider,
    auditor,
    newWallet,
    otherWallet,
    credential,
    election,
    roles,
  };
}

/**
 * Crea la eleccion de prueba (3 cedulas, listas, 6 votantes, credenciales para 1..5,
 * votante_5 deshabilitado, votante_6 sin credencial) y opcionalmente la abre.
 */
async function configureElection(f, { open = true } = {}) {
  const { admin, issuer, election } = f;
  const asAdmin = election.connect(admin);
  const asIssuer = election.connect(issuer);

  await asAdmin.createElection(ID.election, "Elecciones de prueba CIP");
  await asAdmin.createBallot(ID.election, ID.nacional, "Consejo Nacional", SCOPES.Nacional, ZERO_BYTES32);
  await asAdmin.createBallot(
    ID.election,
    ID.departamental,
    "Consejo Departamental - Lima",
    SCOPES.Departamental,
    ID.deptLima
  );
  await asAdmin.createBallot(
    ID.election,
    ID.capitulo,
    "Capitulo - Lima Centro",
    SCOPES.Capitulo,
    ID.chapLimaCentro
  );

  await asAdmin.addOption(ID.election, ID.nacional, ID.optNac1, "Lista 1");
  await asAdmin.addOption(ID.election, ID.nacional, ID.optNac2, "Lista 2");
  await asAdmin.addOption(ID.election, ID.departamental, ID.optDep1, "Lista 1");
  await asAdmin.addOption(ID.election, ID.departamental, ID.optDep2, "Lista 2");
  await asAdmin.addOption(ID.election, ID.capitulo, ID.optCap1, "Lista 1");
  await asAdmin.addOption(ID.election, ID.capitulo, ID.optCap2, "Lista 2");

  await asAdmin.registerVoter(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro);
  await asAdmin.registerVoter(ID.election, ID.voter2, ID.deptLima, ID.chapLimaCentro);
  await asAdmin.registerVoter(ID.election, ID.voter3, ID.deptLima, ID.chapLimaNorte);
  await asAdmin.registerVoter(ID.election, ID.voter4, ID.deptArequipa, ID.chapArequipaSur);
  await asAdmin.registerVoter(ID.election, ID.voter5, ID.deptLima, ID.chapLimaCentro);
  await asAdmin.registerVoter(ID.election, ID.voter6, ID.deptArequipa, ID.chapArequipaSur);

  await asIssuer.issueCredential(ID.election, ID.voter1, f.voter1.address);
  await asIssuer.issueCredential(ID.election, ID.voter2, f.voter2.address);
  await asIssuer.issueCredential(ID.election, ID.voter3, f.voter3.address);
  await asIssuer.issueCredential(ID.election, ID.voter4, f.voter4.address);
  await asIssuer.issueCredential(ID.election, ID.voter5, f.voter5.address);

  // votante_5 conserva credencial activa pero queda deshabilitado antes de abrir.
  await asAdmin.setVoterEnabled(ID.election, ID.voter5, false);

  if (open) await asAdmin.openElection(ID.election);
}

async function deployAndOpenFixture() {
  const f = await deployFixture();
  await configureElection(f, { open: true });
  return f;
}

module.exports = {
  UUIDS,
  ID,
  STATES,
  SCOPES,
  ZERO_BYTES32,
  deployFixture,
  configureElection,
  deployAndOpenFixture,
};
