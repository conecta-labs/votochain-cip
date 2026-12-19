const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { artifacts, ethers } = require("hardhat");
const { uuidToId, ZERO_BYTES32 } = require("../scripts/lib/ids");
const { DEPARTMENTS, CHAPTERS, ELECTION, BALLOTS, VOTERS, PRECAST_VOTES } = require("../scripts/demo-scenario");

const CONTRACTS_ROOT = path.resolve(__dirname, "..");
const EXPORTS_DIR = path.join(CONTRACTS_ROOT, "exports");

function readJson(...segments) {
  return JSON.parse(fs.readFileSync(path.join(EXPORTS_DIR, ...segments), "utf8"));
}

function abiNames(abi, type) {
  return abi
    .filter((entry) => entry.type === type)
    .map((entry) => entry.name)
    .sort();
}

describe("Exports e integracion (ABI, manifiesto local y seed demo)", function () {
  it("uuidToId aplica keccak256(utf8(uuid)) y rechaza UUID invalidos", function () {
    const uuid = "e1000000-0000-4000-8000-000000000001";
    expect(uuidToId(uuid)).to.equal(ethers.keccak256(ethers.toUtf8Bytes(uuid)));
    expect(uuidToId(uuid.toUpperCase())).to.equal(uuidToId(uuid));
    expect(() => uuidToId("no-es-uuid")).to.throw("UUID invalido");
    expect(() => uuidToId("")).to.throw("UUID invalido");
    expect(ZERO_BYTES32).to.equal(ethers.ZeroHash);
  });

  it("los ABI exportados coinciden exactamente con los artefactos compilados", async function () {
    for (const name of ["VotoChainElection", "VotoChainCredential"]) {
      const exported = readJson("abi", `${name}.json`);
      const artifact = await artifacts.readArtifact(name);
      expect(exported.contractName).to.equal(name);
      expect(exported.abiVersion).to.equal("1.0.0");
      expect(exported.evmVersion).to.equal("cancun");
      expect(exported.abi).to.deep.equal(artifact.abi);
      expect(exported.bytecode).to.equal(artifact.bytecode);
      expect(exported.deployedBytecode).to.equal(artifact.deployedBytecode);
      // Tamanio desplegado por debajo del limite EIP-170 (24 KiB).
      expect((artifact.deployedBytecode.length - 2) / 2).to.be.lessThan(24576);
    }
  });

  it("VotoChainElection expone las funciones, eventos y errores de la interfaz 1.0.0", function () {
    const { abi } = readJson("abi", "VotoChainElection.json");

    expect(abiNames(abi, "function")).to.deep.equal(
      [
        "ADMIN_ELECTORAL_ROLE",
        "CREDENTIAL_ISSUER_ROLE",
        "DEFAULT_ADMIN_ROLE",
        "MAX_BALLOTS_PER_ELECTION",
        "MAX_NAME_LENGTH",
        "MAX_OPTIONS_PER_BALLOT",
        "MAX_PAGE_SIZE",
        "addOption",
        "canVote",
        "castVote",
        "closeElection",
        "createBallot",
        "createElection",
        "credentialContract",
        "electionExists",
        "getBallot",
        "getBallotBlankVotes",
        "getBallotTally",
        "getBallotTotalVotes",
        "getBallots",
        "getCredential",
        "getElection",
        "getElectionState",
        "getOption",
        "getOptionVotes",
        "getOptions",
        "getRoleAdmin",
        "getVoter",
        "getVoterIdByWallet",
        "getVoterIds",
        "grantRole",
        "hasRole",
        "hasValidCredential",
        "hasVoted",
        "isVoterEnabled",
        "isVoterRegistered",
        "issueCredential",
        "openElection",
        "registerVoter",
        "renounceRole",
        "replaceWallet",
        "revokeCredential",
        "revokeRole",
        "setVoterEnabled",
        "setVoterJurisdiction",
        "supportsInterface",
      ].sort()
    );

    expect(abiNames(abi, "event")).to.deep.equal(
      [
        "RoleAdminChanged",
        "RoleGranted",
        "RoleRevoked",
        "ElectionCreated",
        "BallotCreated",
        "OptionAdded",
        "VoterRegistered",
        "VoterEnabledChanged",
        "VoterJurisdictionUpdated",
        "CredentialIssued",
        "CredentialRevoked",
        "WalletReplaced",
        "ElectionOpened",
        "ElectionClosed",
        "VoteCast",
      ].sort()
    );

    expect(abiNames(abi, "error")).to.deep.equal(
      [
        "AccessControlBadConfirmation",
        "AccessControlUnauthorizedAccount",
        "AlreadyVoted",
        "BallotAlreadyExists",
        "BallotHasNoOptions",
        "BallotNotFound",
        "CredentialAlreadyActive",
        "CredentialNotValid",
        "ElectionAlreadyExists",
        "ElectionNotFound",
        "ElectionNotInPreparation",
        "ElectionNotOpen",
        "InvalidBallotId",
        "InvalidElectionId",
        "InvalidJurisdictionForScope",
        "InvalidName",
        "InvalidOptionId",
        "InvalidPageSize",
        "InvalidVoterId",
        "InvalidVoterJurisdiction",
        "InvalidWallet",
        "NoActiveCredential",
        "NoBallots",
        "NoCredentialForWallet",
        "NoVoters",
        "OptionAlreadyExists",
        "OptionNotFound",
        "RevocationNotAllowed",
        "SameWallet",
        "TooManyBallots",
        "TooManyOptions",
        "VoterAlreadyRegistered",
        "VoterNotEnabled",
        "VoterNotFound",
        "VoterNotInJurisdiction",
        "WalletAlreadyCredentialed",
      ].sort()
    );
  });

  it("VotoChainCredential expone ERC-721, ERC-5192, eventos y errores esperados", function () {
    const { abi } = readJson("abi", "VotoChainCredential.json");

    for (const fn of [
      "mint",
      "revoke",
      "locked",
      "tokenIdFor",
      "isValid",
      "isValidFor",
      "credentialOf",
      "activeCredentialCount",
      "safeTransferFrom",
      "transferFrom",
      "approve",
      "setApprovalForAll",
      "supportsInterface",
      "ownerOf",
      "balanceOf",
      "tokenURI",
      "hasRole",
      "grantRole",
      "revokeRole",
    ]) {
      expect(abiNames(abi, "function")).to.include(fn);
    }
    for (const ev of [
      "Locked",
      "Unlocked",
      "CredentialMinted",
      "CredentialBurned",
      "Transfer",
      "Approval",
      "ApprovalForAll",
      "RoleGranted",
      "RoleRevoked",
    ]) {
      expect(abiNames(abi, "event")).to.include(ev);
    }
    expect(abiNames(abi, "error")).to.include.members([
      "InvalidCredentialData",
      "CredentialAlreadyMinted",
      "CredentialNotActive",
      "CredentialNotTransferable",
      "ApprovalsDisabled",
    ]);
  });

  it("el manifiesto localhost.json tiene chainId 31337, direcciones y bloques de despliegue", function () {
    const manifest = readJson("deployments", "localhost.json");

    expect(manifest.abiVersion).to.equal("1.0.0");
    expect(manifest.network).to.equal("localhost");
    expect(manifest.chainId).to.equal(31337);
    expect(manifest.rpcUrl).to.equal("http://127.0.0.1:8545");
    expect(ethers.isAddress(manifest.deployer)).to.equal(true);

    const cred = manifest.contracts.VotoChainCredential;
    const elec = manifest.contracts.VotoChainElection;
    expect(ethers.isAddress(cred.address)).to.equal(true);
    expect(ethers.isAddress(elec.address)).to.equal(true);
    expect(cred.address).to.not.equal(ethers.ZeroAddress);
    expect(elec.address).to.not.equal(ethers.ZeroAddress);
    expect(cred.address).to.not.equal(elec.address);
    expect(cred.deploymentBlock).to.be.a("number").and.at.least(1);
    expect(elec.deploymentBlock).to.be.a("number").and.greaterThan(cred.deploymentBlock);
    expect(cred.transactionHash).to.match(/^0x[0-9a-f]{64}$/);
    expect(elec.transactionHash).to.match(/^0x[0-9a-f]{64}$/);

    expect(manifest.roles.DEFAULT_ADMIN_ROLE).to.equal(ethers.ZeroHash);
    expect(manifest.roles.ADMIN_ELECTORAL_ROLE).to.equal(ethers.id("ADMIN_ELECTORAL"));
    expect(manifest.roles.CREDENTIAL_ISSUER_ROLE).to.equal(ethers.id("CREDENTIAL_ISSUER"));
    expect(manifest.roles.MINTER_ROLE).to.equal(ethers.id("MINTER_ROLE"));

    expect(manifest.roleHolders.credentialMinter).to.equal(elec.address);
    expect(manifest.roleHolders.defaultAdmin).to.equal(manifest.deployer);
    expect(manifest.roleHolders.defaultAdmin).to.equal("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
    // En la demo local la cuenta #0 concentra admin electoral y emisor; los tests prueban la separacion.
    expect(manifest.roleHolders.adminElectoral).to.equal(manifest.deployer);
    expect(manifest.roleHolders.credentialIssuer).to.equal(manifest.deployer);
    expect(manifest.setupTransactions.length).to.be.at.least(3);
  });

  it("demo-seed.json es consistente con UUIDs, cuentas Hardhat, reglas y conteos", async function () {
    const seed = readJson("demo-seed.json");
    const manifest = readJson("deployments", "localhost.json");
    const signers = await ethers.getSigners();

    expect(seed.abiVersion).to.equal("1.0.0");
    expect(seed.network).to.equal("localhost");
    expect(seed.chainId).to.equal(31337);
    expect(seed.contracts.VotoChainCredential).to.equal(manifest.contracts.VotoChainCredential.address);
    expect(seed.contracts.VotoChainElection).to.equal(manifest.contracts.VotoChainElection.address);
    expect(seed.rules.blankVoteId).to.equal(ZERO_BYTES32);
    expect(seed.rules.scopes).to.deep.equal({ Nacional: 0, Departamental: 1, Capitulo: 2 });
    expect(seed.rules.states).to.deep.equal({ Preparacion: 0, Abierta: 1, Cerrada: 2 });

    // Departamentos y capitulos
    expect(seed.departments).to.have.length(DEPARTMENTS.length);
    for (const dept of seed.departments) {
      expect(dept.id).to.equal(uuidToId(dept.uuid));
    }
    expect(seed.chapters).to.have.length(CHAPTERS.length);
    for (const chap of seed.chapters) {
      expect(chap.id).to.equal(uuidToId(chap.uuid));
      const parent = seed.departments.find((d) => d.key === chap.departmentKey);
      expect(chap.departmentId).to.equal(parent.id);
    }

    // Eleccion
    expect(seed.election.uuid).to.equal(ELECTION.uuid);
    expect(seed.election.id).to.equal(uuidToId(ELECTION.uuid));
    expect(seed.election.name).to.equal(ELECTION.name);
    expect(seed.election.state).to.equal("Abierta");
    expect(seed.election.stateCode).to.equal(1);
    expect(seed.election.ballotCount).to.equal(3);
    expect(seed.election.voterCount).to.equal(6);

    // Cedulas y opciones
    expect(seed.ballots).to.have.length(BALLOTS.length);
    for (const ballot of seed.ballots) {
      const scenarioBallot = BALLOTS.find((b) => b.key === ballot.key);
      expect(ballot.id).to.equal(uuidToId(ballot.uuid));
      expect(ballot.scopeCode).to.equal(scenarioBallot.scopeCode);
      expect(ballot.options).to.have.length(scenarioBallot.options.length);
      for (const option of ballot.options) {
        expect(option.id).to.equal(uuidToId(option.uuid));
      }
      if (ballot.scope === "Nacional") {
        expect(ballot.jurisdictionId).to.equal(ZERO_BYTES32);
        expect(ballot.jurisdiction).to.equal(null);
      } else if (ballot.scope === "Departamental") {
        const dept = seed.departments.find((d) => d.key === scenarioBallot.jurisdictionKey);
        expect(ballot.jurisdictionId).to.equal(dept.id);
      } else {
        const chap = seed.chapters.find((c) => c.key === scenarioBallot.jurisdictionKey);
        expect(ballot.jurisdictionId).to.equal(chap.id);
      }
    }
    expect(seed.ballots.find((b) => b.key === "departamental_lima").jurisdictionId).to.equal(
      uuidToId("a0000000-0000-4000-8000-000000000001")
    );
    expect(seed.ballots.find((b) => b.key === "capitulo_lima_centro").jurisdictionId).to.equal(
      uuidToId("c0000000-0000-4000-8000-000000000001")
    );

    // Votantes y billeteras = cuentas por defecto de Hardhat
    expect(seed.voters).to.have.length(VOTERS.length);
    for (const voter of seed.voters) {
      const scenarioVoter = VOTERS.find((v) => v.key === voter.key);
      expect(voter.id).to.equal(uuidToId(voter.uuid));
      expect(voter.wallet).to.equal(signers[scenarioVoter.accountIndex].address);
      expect(voter.departmentId).to.equal(uuidToId(seed.departments.find((d) => d.key === voter.departmentKey).uuid));
      expect(voter.chapterId).to.equal(uuidToId(seed.chapters.find((c) => c.key === voter.chapterKey).uuid));
      expect(voter.enabled).to.equal(scenarioVoter.enabled);
    }
    const byKey = Object.fromEntries(seed.voters.map((v) => [v.key, v]));
    expect(byKey.votante_1.credential.active).to.equal(true);
    expect(byKey.votante_5.enabled).to.equal(false);
    expect(byKey.votante_5.credential.active).to.equal(true);
    expect(byKey.votante_6.enabled).to.equal(true);
    expect(byKey.votante_6.credential.issued).to.equal(false);
    expect(byKey.votante_6.credential.active).to.equal(false);

    // Votos precargados y resultados on-chain del seed
    expect(seed.votesSkipped).to.equal(false);
    expect(seed.precastVotes).to.have.length(PRECAST_VOTES.length);
    expect(seed.precastVotes.every((v) => /^0x[0-9a-f]{64}$/.test(v.txHash))).to.equal(true);
    for (const vote of seed.precastVotes) {
      expect(vote.voterId).to.equal(uuidToId(byKey[vote.voterKey].uuid));
      expect(vote.wallet).to.equal(byKey[vote.voterKey].wallet);
      if (vote.blank) {
        expect(vote.optionId).to.equal(ZERO_BYTES32);
        expect(vote.optionKey).to.equal(null);
      } else {
        expect(vote.optionId).to.not.equal(ZERO_BYTES32);
      }
    }
    // Ningun votante voto dos veces la misma cedula en el seed.
    const pairs = new Set(seed.precastVotes.map((v) => `${v.voterKey}:${v.ballotKey}`));
    expect(pairs.size).to.equal(seed.precastVotes.length);

    // Resultados esperados calculados desde los votos precargados.
    expect(seed.results.election.totalVotesCast).to.equal(PRECAST_VOTES.length);
    for (const ballotResult of seed.results.ballots) {
      const votes = seed.precastVotes.filter((v) => v.ballotKey === ballotResult.ballotKey);
      expect(ballotResult.totalVotes).to.equal(votes.length);
      expect(ballotResult.blankVotes).to.equal(votes.filter((v) => v.blank).length);
      for (const optionResult of ballotResult.options) {
        const expectedVotes = votes.filter((v) => !v.blank && v.optionId === optionResult.optionId).length;
        expect(optionResult.votes).to.equal(expectedVotes);
      }
    }
    const fixed = Object.fromEntries(seed.results.ballots.map((b) => [b.ballotKey, b]));
    expect([fixed.nacional.totalVotes, fixed.nacional.blankVotes]).to.deep.equal([3, 1]);
    expect(fixed.nacional.options.map((o) => o.votes)).to.deep.equal([1, 1, 0]);
    expect([fixed.departamental_lima.totalVotes, fixed.departamental_lima.blankVotes]).to.deep.equal([2, 1]);
    expect(fixed.departamental_lima.options.map((o) => o.votes)).to.deep.equal([1, 0]);
    expect([fixed.capitulo_lima_centro.totalVotes, fixed.capitulo_lima_centro.blankVotes]).to.deep.equal([1, 0]);
    expect(fixed.capitulo_lima_centro.options.map((o) => o.votes)).to.deep.equal([0, 1]);

    // votante_1 queda sin votos previos para la demostracion en vivo.
    expect(seed.precastVotes.some((v) => v.voterKey === "votante_1")).to.equal(false);
  });
});
