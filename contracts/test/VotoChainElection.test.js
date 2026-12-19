const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { anyValue } = require("@nomicfoundation/hardhat-chai-matchers/withArgs");
const {
  ID,
  STATES,
  SCOPES,
  ZERO_BYTES32,
  deployFixture,
  configureElection,
} = require("./helpers");

async function preparationFixture() {
  const f = await deployFixture();
  await configureElection(f, { open: false });
  return f;
}

async function openFixture() {
  const f = await deployFixture();
  await configureElection(f, { open: true });
  return f;
}

describe("VotoChainElection", function () {
  // =========================================================================
  describe("Despliegue, roles y separacion de permisos", function () {
    it("rechaza credencial cero e inicializa roles y referencias", async function () {
      const { deployer, credential, election, roles } = await loadFixture(deployFixture);

      const Election = await ethers.getContractFactory("VotoChainElection");
      await expect(Election.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
        Election,
        "InvalidWallet"
      );

      expect(await election.credentialContract()).to.equal(await credential.getAddress());
      expect(await election.DEFAULT_ADMIN_ROLE()).to.equal(ethers.ZeroHash);
      expect(await election.hasRole(ethers.ZeroHash, deployer.address)).to.equal(true);
      expect(await credential.hasRole(ethers.ZeroHash, deployer.address)).to.equal(true);

      expect(roles.ADMIN_ELECTORAL_ROLE).to.equal(ethers.id("ADMIN_ELECTORAL"));
      expect(roles.CREDENTIAL_ISSUER_ROLE).to.equal(ethers.id("CREDENTIAL_ISSUER"));
      expect(roles.MINTER_ROLE).to.equal(ethers.id("MINTER_ROLE"));

      // El contrato electoral es el minter autorizado del SBT.
      expect(await credential.hasRole(roles.MINTER_ROLE, await election.getAddress())).to.equal(true);
      expect(await credential.hasRole(roles.MINTER_ROLE, deployer.address)).to.equal(false);

      expect(await election.MAX_BALLOTS_PER_ELECTION()).to.equal(16n);
      expect(await election.MAX_OPTIONS_PER_BALLOT()).to.equal(64n);
      expect(await election.MAX_NAME_LENGTH()).to.equal(96n);
      expect(await election.MAX_PAGE_SIZE()).to.equal(100n);
    });

    it("bloquea acciones administrativas a cuentas sin ADMIN_ELECTORAL_ROLE", async function () {
      const { admin, issuer, voter1, outsider, election, roles } = await loadFixture(deployFixture);

      const cases = [
        ["createElection", (c) => c.createElection(ID.election, "Eleccion")],
        ["createBallot", (c) => c.createBallot(ID.election, ID.nacional, "Cedula", 0, ZERO_BYTES32)],
        ["addOption", (c) => c.addOption(ID.election, ID.nacional, ID.optNac1, "Lista 1")],
        ["registerVoter", (c) => c.registerVoter(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro)],
        ["setVoterEnabled", (c) => c.setVoterEnabled(ID.election, ID.voter1, false)],
        ["setVoterJurisdiction", (c) => c.setVoterJurisdiction(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro)],
        ["openElection", (c) => c.openElection(ID.election)],
        ["closeElection", (c) => c.closeElection(ID.election)],
      ];

      for (const account of [issuer, voter1, outsider]) {
        for (const [, invoke] of cases) {
          await expect(invoke(election.connect(account)))
            .to.be.revertedWithCustomError(election, "AccessControlUnauthorizedAccount")
            .withArgs(account.address, roles.ADMIN_ELECTORAL_ROLE);
        }
      }

      // El rol admin de AccessControl (DEFAULT_ADMIN_ROLE) administra roles, no ejecuta operaciones.
      const { deployer } = await loadFixture(deployFixture);
      await expect(election.connect(deployer).createElection(ID.election, "Eleccion"))
        .to.be.revertedWithCustomError(election, "AccessControlUnauthorizedAccount")
        .withArgs(deployer.address, roles.ADMIN_ELECTORAL_ROLE);
      await expect(election.connect(deployer).openElection(ID.election))
        .to.be.revertedWithCustomError(election, "AccessControlUnauthorizedAccount")
        .withArgs(deployer.address, roles.ADMIN_ELECTORAL_ROLE);
      void admin;
    });

    it("bloquea operaciones de credenciales a ADMIN_ELECTORAL_ROLE y a terceros", async function () {
      const { admin, voter1, outsider, election, roles } = await loadFixture(preparationFixture);

      const cases = [
        ["issueCredential", (c) => c.issueCredential(ID.election, ID.voter6, voter1.address)],
        ["revokeCredential", (c) => c.revokeCredential(ID.election, ID.voter1)],
        ["replaceWallet", (c) => c.replaceWallet(ID.election, ID.voter1, outsider.address)],
      ];

      for (const account of [admin, voter1, outsider]) {
        for (const [, invoke] of cases) {
          await expect(invoke(election.connect(account)))
            .to.be.revertedWithCustomError(election, "AccessControlUnauthorizedAccount")
            .withArgs(account.address, roles.CREDENTIAL_ISSUER_ROLE);
        }
      }
    });

    it("ninguna cuenta sin MINTER_ROLE puede acunar/revocar el SBT directamente", async function () {
      const { admin, issuer, outsider, voter1, credential, election, roles } =
        await loadFixture(openFixture);
      const tokenId = await credential.tokenIdFor(ID.election, ID.voter1);

      for (const account of [admin, issuer, outsider, voter1]) {
        await expect(
          credential.connect(account).mint(voter1.address, ID.election, ID.voter2)
        )
          .to.be.revertedWithCustomError(credential, "AccessControlUnauthorizedAccount")
          .withArgs(account.address, roles.MINTER_ROLE);
        await expect(credential.connect(account).revoke(tokenId))
          .to.be.revertedWithCustomError(credential, "AccessControlUnauthorizedAccount")
          .withArgs(account.address, roles.MINTER_ROLE);
      }
      // Solo el contrato electoral tiene MINTER_ROLE.
      expect(await credential.hasRole(roles.MINTER_ROLE, await election.getAddress())).to.equal(true);
      expect(await credential.hasRole(roles.MINTER_ROLE, issuer.address)).to.equal(false);
    });

    it("personero/auditor sin roles puede leer todas las consultas publicas", async function () {
      const { auditor, election } = await loadFixture(openFixture);

      const asAuditor = election.connect(auditor);
      const info = await asAuditor.getElection(ID.election);
      expect(info.name).to.equal("Elecciones de prueba CIP");
      expect(info.state).to.equal(STATES.Abierta);
      expect(await asAuditor.getElectionState(ID.election)).to.equal(STATES.Abierta);
      expect(await asAuditor.electionExists(ID.election)).to.equal(true);
      expect((await asAuditor.getBallots(ID.election)).length).to.equal(3);
      expect((await asAuditor.getOptions(ID.election, ID.nacional)).length).to.equal(2);
      const tally = await asAuditor.getBallotTally(ID.election, ID.nacional);
      expect(tally.totalVotes).to.equal(0n);
      expect(tally.blankVotes).to.equal(0n);
      expect(Array.from(tally.optionIds)).to.deep.equal([ID.optNac1, ID.optNac2]);
      expect(Array.from(tally.optionVotes)).to.deep.equal([0n, 0n]);
      expect((await asAuditor.getVoter(ID.election, ID.voter1)).voterId).to.equal(ID.voter1);
      expect(Array.from(await asAuditor.getVoterIds(ID.election, 0, 10))).to.have.length(6);
      expect((await asAuditor.getCredential(ID.election, ID.voter1)).active).to.equal(true);
      expect(await asAuditor.getVoterIdByWallet(ID.election, (await ethers.getSigners())[3].address)).to.equal(
        ID.voter1
      );
      expect(await asAuditor.hasVoted(ID.election, ID.voter1, ID.nacional)).to.equal(false);
      expect(await asAuditor.canVote(ID.election, (await ethers.getSigners())[3].address, ID.nacional)).to.equal(
        true
      );
      // Vistas planas de conveniencia para backend/RPC.
      expect(await asAuditor.getBallotTotalVotes(ID.election, ID.nacional)).to.equal(0n);
      expect(await asAuditor.getBallotBlankVotes(ID.election, ID.nacional)).to.equal(0n);
      expect(await asAuditor.getOptionVotes(ID.election, ID.nacional, ID.optNac1)).to.equal(0n);
      expect(await asAuditor.isVoterRegistered(ID.election, ID.voter1)).to.equal(true);
      expect(await asAuditor.isVoterRegistered(ID.election, ID.unknown)).to.equal(false);
      expect(await asAuditor.isVoterEnabled(ID.election, ID.voter1)).to.equal(true);
      expect(await asAuditor.isVoterEnabled(ID.election, ID.voter5)).to.equal(false);
      expect(await asAuditor.hasValidCredential(ID.election, ID.voter1)).to.equal(true);
      expect(await asAuditor.hasValidCredential(ID.election, ID.voter6)).to.equal(false);
    });
  });

  // =========================================================================
  describe("Configuracion de eleccion, cedulas y opciones", function () {
    it("crea la eleccion, emite evento y expone el estado inicial", async function () {
      const { admin, auditor, election } = await loadFixture(deployFixture);
      const asAdmin = election.connect(admin);

      expect(await election.electionExists(ID.election)).to.equal(false);
      await expect(election.getElection(ID.election))
        .to.be.revertedWithCustomError(election, "ElectionNotFound")
        .withArgs(ID.election);

      const tx = await asAdmin.createElection(ID.election, "Elecciones Generales 2026");
      await expect(tx)
        .to.emit(election, "ElectionCreated")
        .withArgs(ID.election, "Elecciones Generales 2026");

      const info = await election.connect(auditor).getElection(ID.election);
      expect(info.electionId).to.equal(ID.election);
      expect(info.name).to.equal("Elecciones Generales 2026");
      expect(info.state).to.equal(STATES.Preparacion);
      expect(info.exists).to.equal(true);
      expect(info.createdAt).to.be.greaterThan(0n);
      expect(info.openedAt).to.equal(0n);
      expect(info.closedAt).to.equal(0n);
      expect(info.ballotCount).to.equal(0n);
      expect(info.voterCount).to.equal(0n);
      expect(info.totalVotesCast).to.equal(0n);
      expect(await election.electionExists(ID.election)).to.equal(true);
      expect(await election.getElectionState(ID.election)).to.equal(STATES.Preparacion);
    });

    it("valida createElection (ID cero, duplicado, nombre vacio o demasiado largo)", async function () {
      const { admin, election } = await loadFixture(deployFixture);
      const asAdmin = election.connect(admin);

      await expect(asAdmin.createElection(ethers.ZeroHash, "Eleccion")).to.be.revertedWithCustomError(
        election,
        "InvalidElectionId"
      );
      await expect(asAdmin.createElection(ID.election, "")).to.be.revertedWithCustomError(
        election,
        "InvalidName"
      );
      await expect(asAdmin.createElection(ID.election, "x".repeat(97))).to.be.revertedWithCustomError(
        election,
        "InvalidName"
      );
      // 96 bytes es el maximo permitido.
      await asAdmin.createElection(ID.election, "x".repeat(96));
      await expect(asAdmin.createElection(ID.election, "Otra")).to.be.revertedWithCustomError(
        election,
        "ElectionAlreadyExists"
      )
        .withArgs(ID.election);
    });

    it("crea cedulas con jurisdiccion valida y emite BallotCreated", async function () {
      const { admin, election } = await loadFixture(deployFixture);
      const asAdmin = election.connect(admin);
      await asAdmin.createElection(ID.election, "Eleccion");

      await expect(asAdmin.createBallot(ID.election, ID.nacional, "Consejo Nacional", SCOPES.Nacional, ZERO_BYTES32))
        .to.emit(election, "BallotCreated")
        .withArgs(ID.election, ID.nacional, SCOPES.Nacional, ZERO_BYTES32, "Consejo Nacional");

      await expect(
        asAdmin.createBallot(ID.election, ID.departamental, "Consejo Departamental Lima", SCOPES.Departamental, ID.deptLima)
      )
        .to.emit(election, "BallotCreated")
        .withArgs(ID.election, ID.departamental, SCOPES.Departamental, ID.deptLima, "Consejo Departamental Lima");

      await expect(
        asAdmin.createBallot(ID.election, ID.capitulo, "Capitulo Lima Centro", SCOPES.Capitulo, ID.chapLimaCentro)
      )
        .to.emit(election, "BallotCreated")
        .withArgs(ID.election, ID.capitulo, SCOPES.Capitulo, ID.chapLimaCentro, "Capitulo Lima Centro");

      const ballots = Array.from(await election.getBallots(ID.election));
      expect(ballots.map((b) => b.ballotId)).to.deep.equal([ID.nacional, ID.departamental, ID.capitulo]);
      expect(ballots[0].scope).to.equal(SCOPES.Nacional);
      expect(ballots[0].jurisdictionId).to.equal(ZERO_BYTES32);
      expect(ballots[1].scope).to.equal(SCOPES.Departamental);
      expect(ballots[1].jurisdictionId).to.equal(ID.deptLima);
      expect(ballots[2].scope).to.equal(SCOPES.Capitulo);
      expect(ballots[2].jurisdictionId).to.equal(ID.chapLimaCentro);
      expect(ballots.every((b) => b.exists && b.optionCount === 0n)).to.equal(true);

      const ballot = await election.getBallot(ID.election, ID.departamental);
      expect(ballot.name).to.equal("Consejo Departamental Lima");
      expect((await election.getElection(ID.election)).ballotCount).to.equal(3n);
    });

    it("valida createBallot: IDs, duplicados, nombres, alcance/jurisdiccion y tope de 16", async function () {
      const { admin, election } = await loadFixture(deployFixture);
      const asAdmin = election.connect(admin);

      await expect(
        asAdmin.createBallot(ID.election, ID.nacional, "Cedula", SCOPES.Nacional, ZERO_BYTES32)
      )
        .to.be.revertedWithCustomError(election, "ElectionNotFound")
        .withArgs(ID.election);

      await asAdmin.createElection(ID.election, "Eleccion");

      await expect(
        asAdmin.createBallot(ID.election, ethers.ZeroHash, "Cedula", SCOPES.Nacional, ZERO_BYTES32)
      ).to.be.revertedWithCustomError(election, "InvalidBallotId");
      await expect(
        asAdmin.createBallot(ID.election, ID.nacional, "", SCOPES.Nacional, ZERO_BYTES32)
      ).to.be.revertedWithCustomError(election, "InvalidName");
      await expect(
        asAdmin.createBallot(ID.election, ID.nacional, "x".repeat(97), SCOPES.Nacional, ZERO_BYTES32)
      ).to.be.revertedWithCustomError(election, "InvalidName");

      // Nacional exige jurisdiccion cero; Departamental/Capitulo exigen jurisdiccion distinta de cero.
      await expect(
        asAdmin.createBallot(ID.election, ID.nacional, "Nacional", SCOPES.Nacional, ID.deptLima)
      )
        .to.be.revertedWithCustomError(election, "InvalidJurisdictionForScope")
        .withArgs(SCOPES.Nacional, ID.deptLima);
      await expect(
        asAdmin.createBallot(ID.election, ID.departamental, "Departamental", SCOPES.Departamental, ZERO_BYTES32)
      )
        .to.be.revertedWithCustomError(election, "InvalidJurisdictionForScope")
        .withArgs(SCOPES.Departamental, ZERO_BYTES32);
      await expect(
        asAdmin.createBallot(ID.election, ID.capitulo, "Capitulo", SCOPES.Capitulo, ZERO_BYTES32)
      )
        .to.be.revertedWithCustomError(election, "InvalidJurisdictionForScope")
        .withArgs(SCOPES.Capitulo, ZERO_BYTES32);

      // Scope fuera del enum (3) revierte en el decodificador ABI.
      await expect(
        asAdmin.createBallot(ID.election, ID.nacional, "Invalida", 3, ZERO_BYTES32)
      ).to.be.reverted;

      await asAdmin.createBallot(ID.election, ID.nacional, "Nacional", SCOPES.Nacional, ZERO_BYTES32);
      await expect(
        asAdmin.createBallot(ID.election, ID.nacional, "Nacional 2", SCOPES.Nacional, ZERO_BYTES32)
      )
        .to.be.revertedWithCustomError(election, "BallotAlreadyExists")
        .withArgs(ID.election, ID.nacional);

      // Tope de 16 cedulas por eleccion (15 adicionales; la 17 ya excede).
      for (let i = 1; i < 16; i++) {
        await asAdmin.createBallot(ID.election, ethers.id(`ballot-${i}`), `Cedula ${i}`, SCOPES.Nacional, ZERO_BYTES32);
      }
      await expect(
        asAdmin.createBallot(ID.election, ethers.id("ballot-16"), "Cedula 16", SCOPES.Nacional, ZERO_BYTES32)
      )
        .to.be.revertedWithCustomError(election, "TooManyBallots")
        .withArgs(ID.election);
      expect((await election.getElection(ID.election)).ballotCount).to.equal(16n);
    });

    it("agrega opciones/listas, valida datos y aplica tope de 64 por cedula", async function () {
      const { admin, election } = await loadFixture(deployFixture);
      const asAdmin = election.connect(admin);
      await asAdmin.createElection(ID.election, "Eleccion");

      await expect(
        asAdmin.addOption(ID.election, ID.nacional, ID.optNac1, "Lista 1")
      )
        .to.be.revertedWithCustomError(election, "BallotNotFound")
        .withArgs(ID.election, ID.nacional);

      await asAdmin.createBallot(ID.election, ID.nacional, "Consejo Nacional", SCOPES.Nacional, ZERO_BYTES32);

      await expect(
        asAdmin.addOption(ID.election, ID.nacional, ethers.ZeroHash, "Blanco")
      ).to.be.revertedWithCustomError(election, "InvalidOptionId");
      await expect(
        asAdmin.addOption(ID.election, ID.nacional, ID.optNac1, "")
      ).to.be.revertedWithCustomError(election, "InvalidName");
      await expect(
        asAdmin.addOption(ID.election, ID.nacional, ID.optNac1, "x".repeat(97))
      ).to.be.revertedWithCustomError(election, "InvalidName");

      await expect(asAdmin.addOption(ID.election, ID.nacional, ID.optNac1, "Lista 1"))
        .to.emit(election, "OptionAdded")
        .withArgs(ID.election, ID.nacional, ID.optNac1, "Lista 1");
      await asAdmin.addOption(ID.election, ID.nacional, ID.optNac2, "Lista 2");

      await expect(
        asAdmin.addOption(ID.election, ID.nacional, ID.optNac1, "Duplicada")
      )
        .to.be.revertedWithCustomError(election, "OptionAlreadyExists")
        .withArgs(ID.election, ID.nacional, ID.optNac1);

      const options = Array.from(await election.getOptions(ID.election, ID.nacional));
      expect(options.map((o) => o.optionId)).to.deep.equal([ID.optNac1, ID.optNac2]);
      expect(options.map((o) => o.name)).to.deep.equal(["Lista 1", "Lista 2"]);
      expect(options.every((o) => o.votes === 0n && o.exists)).to.equal(true);

      const option = await election.getOption(ID.election, ID.nacional, ID.optNac2);
      expect(option.name).to.equal("Lista 2");
      expect(option.votes).to.equal(0n);
      await expect(election.getOption(ID.election, ID.nacional, ID.unknown))
        .to.be.revertedWithCustomError(election, "OptionNotFound")
        .withArgs(ID.election, ID.nacional, ID.unknown);
      // bytes32(0) es voto en blanco, no una opcion almacenada.
      await expect(election.getOption(ID.election, ID.nacional, ZERO_BYTES32))
        .to.be.revertedWithCustomError(election, "OptionNotFound")
        .withArgs(ID.election, ID.nacional, ZERO_BYTES32);

      const ballot = await election.getBallot(ID.election, ID.nacional);
      expect(ballot.optionCount).to.equal(2n);

      // Tope de 64 opciones por cedula.
      const extraBallot = ethers.id("ballot-cap-options");
      await asAdmin.createBallot(ID.election, extraBallot, "Cedula tope", SCOPES.Nacional, ZERO_BYTES32);
      for (let i = 0; i < 64; i++) {
        await asAdmin.addOption(ID.election, extraBallot, ethers.id(`option-${i}`), `Lista ${i}`);
      }
      await expect(
        asAdmin.addOption(ID.election, extraBallot, ethers.id("option-64"), "Lista 64")
      )
        .to.be.revertedWithCustomError(election, "TooManyOptions")
        .withArgs(ID.election, extraBallot);
      expect((await election.getBallot(ID.election, extraBallot)).optionCount).to.equal(64n);
    });

    it("bloquea cambios de configuracion, padron y credenciales al abrir o cerrar", async function () {
      const { admin, issuer, election } = await loadFixture(openFixture);
      const asAdmin = election.connect(admin);
      const asIssuer = election.connect(issuer);

      await expect(
        asAdmin.createBallot(ID.election, ID.otherBallot, "Otra", SCOPES.Nacional, ZERO_BYTES32)
      )
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);
      await expect(asAdmin.addOption(ID.election, ID.nacional, ID.unknown, "Lista X"))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);
      await expect(
        asAdmin.registerVoter(ID.election, ID.unknown, ID.deptLima, ID.chapLimaCentro)
      )
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);
      await expect(asAdmin.setVoterEnabled(ID.election, ID.voter1, false))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);
      await expect(
        asAdmin.setVoterJurisdiction(ID.election, ID.voter1, ID.deptArequipa, ID.chapArequipaSur)
      )
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);
      await expect(asIssuer.issueCredential(ID.election, ID.voter6, (await ethers.getSigners())[11].address))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);
      await expect(asIssuer.replaceWallet(ID.election, ID.voter1, (await ethers.getSigners())[11].address))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);

      await asAdmin.closeElection(ID.election);
      await expect(
        asAdmin.createBallot(ID.election, ID.otherBallot, "Otra", SCOPES.Nacional, ZERO_BYTES32)
      )
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Cerrada);
      await expect(asAdmin.registerVoter(ID.election, ID.unknown, ID.deptLima, ID.chapLimaCentro))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Cerrada);
      await expect(asIssuer.issueCredential(ID.election, ID.voter6, (await ethers.getSigners())[11].address))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Cerrada);
      await expect(asIssuer.replaceWallet(ID.election, ID.voter1, (await ethers.getSigners())[11].address))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Cerrada);
    });
  });

  // =========================================================================
  describe("Padron (registro y habilitacion)", function () {
    it("registra votantes habilitados por defecto y valida entradas", async function () {
      const { admin, election } = await loadFixture(deployFixture);
      const asAdmin = election.connect(admin);

      await expect(
        asAdmin.registerVoter(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro)
      )
        .to.be.revertedWithCustomError(election, "ElectionNotFound")
        .withArgs(ID.election);

      await asAdmin.createElection(ID.election, "Eleccion");

      await expect(
        asAdmin.registerVoter(ID.election, ethers.ZeroHash, ID.deptLima, ID.chapLimaCentro)
      ).to.be.revertedWithCustomError(election, "InvalidVoterId");
      await expect(
        asAdmin.registerVoter(ID.election, ID.voter1, ethers.ZeroHash, ID.chapLimaCentro)
      ).to.be.revertedWithCustomError(election, "InvalidVoterJurisdiction");
      await expect(
        asAdmin.registerVoter(ID.election, ID.voter1, ID.deptLima, ethers.ZeroHash)
      ).to.be.revertedWithCustomError(election, "InvalidVoterJurisdiction");

      await expect(asAdmin.registerVoter(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro))
        .to.emit(election, "VoterRegistered")
        .withArgs(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro);

      await expect(
        asAdmin.registerVoter(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro)
      )
        .to.be.revertedWithCustomError(election, "VoterAlreadyRegistered")
        .withArgs(ID.election, ID.voter1);

      const voter = await election.getVoter(ID.election, ID.voter1);
      expect(voter.voterId).to.equal(ID.voter1);
      expect(voter.departmentId).to.equal(ID.deptLima);
      expect(voter.chapterId).to.equal(ID.chapLimaCentro);
      expect(voter.registered).to.equal(true);
      expect(voter.enabled).to.equal(true);
      expect(voter.registeredAt).to.be.greaterThan(0n);
      expect(voter.updatedAt).to.equal(voter.registeredAt);
      expect((await election.getElection(ID.election)).voterCount).to.equal(1n);

      await expect(election.getVoter(ID.election, ID.unknown))
        .to.be.revertedWithCustomError(election, "VoterNotFound")
        .withArgs(ID.election, ID.unknown);
      // El padron no se expone como billetera: getVoterIdByWallet sigue vacio hasta emitir credencial.
      expect(await election.getVoterIdByWallet(ID.election, (await ethers.getSigners())[3].address)).to.equal(
        ZERO_BYTES32
      );
    });

    it("pagina getVoterIds con limite acotado", async function () {
      const { election } = await loadFixture(preparationFixture);

      const all = Array.from(await election.getVoterIds(ID.election, 0, 100));
      expect(all).to.deep.equal([ID.voter1, ID.voter2, ID.voter3, ID.voter4, ID.voter5, ID.voter6]);
      expect(Array.from(await election.getVoterIds(ID.election, 0, 2))).to.deep.equal([ID.voter1, ID.voter2]);
      expect(Array.from(await election.getVoterIds(ID.election, 1, 2))).to.deep.equal([ID.voter2, ID.voter3]);
      expect(Array.from(await election.getVoterIds(ID.election, 5, 10))).to.deep.equal([ID.voter6]);
      expect(Array.from(await election.getVoterIds(ID.election, 6, 10))).to.deep.equal([]);
      expect(Array.from(await election.getVoterIds(ID.election, 999, 10))).to.deep.equal([]);

      await expect(election.getVoterIds(ID.election, 0, 0))
        .to.be.revertedWithCustomError(election, "InvalidPageSize")
        .withArgs(0);
      await expect(election.getVoterIds(ID.election, 0, 101))
        .to.be.revertedWithCustomError(election, "InvalidPageSize")
        .withArgs(101);
    });

    it("permite habilitar/deshabilitar y cambiar jurisdiccion solo en Preparacion", async function () {
      const { admin, election } = await loadFixture(preparationFixture);
      const asAdmin = election.connect(admin);

      await expect(asAdmin.setVoterEnabled(ID.election, ID.voter1, false))
        .to.emit(election, "VoterEnabledChanged")
        .withArgs(ID.election, ID.voter1, false);
      let voter = await election.getVoter(ID.election, ID.voter1);
      expect(voter.enabled).to.equal(false);

      await expect(asAdmin.setVoterEnabled(ID.election, ID.unknown, true))
        .to.be.revertedWithCustomError(election, "VoterNotFound")
        .withArgs(ID.election, ID.unknown);

      await expect(asAdmin.setVoterEnabled(ID.election, ID.voter1, true))
        .to.emit(election, "VoterEnabledChanged")
        .withArgs(ID.election, ID.voter1, true);
      voter = await election.getVoter(ID.election, ID.voter1);
      expect(voter.enabled).to.equal(true);

      await expect(
        asAdmin.setVoterJurisdiction(ID.election, ID.voter3, ID.deptLima, ID.chapLimaCentro)
      )
        .to.emit(election, "VoterJurisdictionUpdated")
        .withArgs(ID.election, ID.voter3, ID.deptLima, ID.chapLimaCentro);
      voter = await election.getVoter(ID.election, ID.voter3);
      expect(voter.departmentId).to.equal(ID.deptLima);
      expect(voter.chapterId).to.equal(ID.chapLimaCentro);

      await expect(
        asAdmin.setVoterJurisdiction(ID.election, ID.voter3, ethers.ZeroHash, ID.chapLimaCentro)
      ).to.be.revertedWithCustomError(election, "InvalidVoterJurisdiction");
      await expect(
        asAdmin.setVoterJurisdiction(ID.election, ID.unknown, ID.deptLima, ID.chapLimaCentro)
      )
        .to.be.revertedWithCustomError(election, "VoterNotFound")
        .withArgs(ID.election, ID.unknown);
    });
  });

  // =========================================================================
  describe("Apertura y cierre", function () {
    it("openElection exige cedulas, votantes y al menos una opcion por cedula", async function () {
      const { admin, election } = await loadFixture(deployFixture);
      const asAdmin = election.connect(admin);

      await expect(asAdmin.openElection(ID.election))
        .to.be.revertedWithCustomError(election, "ElectionNotFound")
        .withArgs(ID.election);

      await asAdmin.createElection(ID.election, "Eleccion");
      await expect(asAdmin.openElection(ID.election))
        .to.be.revertedWithCustomError(election, "NoBallots")
        .withArgs(ID.election);

      await asAdmin.createBallot(ID.election, ID.nacional, "Consejo Nacional", SCOPES.Nacional, ZERO_BYTES32);
      await asAdmin.registerVoter(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro);
      await expect(asAdmin.openElection(ID.election))
        .to.be.revertedWithCustomError(election, "BallotHasNoOptions")
        .withArgs(ID.election, ID.nacional);

      await asAdmin.addOption(ID.election, ID.nacional, ID.optNac1, "Lista 1");
      expect(await election.getElectionState(ID.election)).to.equal(STATES.Preparacion);
    });

    it("openElection exige al menos un votante registrado", async function () {
      const { admin, election } = await loadFixture(deployFixture);
      const asAdmin = election.connect(admin);

      await asAdmin.createElection(ID.election, "Eleccion");
      await asAdmin.createBallot(ID.election, ID.nacional, "Consejo Nacional", SCOPES.Nacional, ZERO_BYTES32);
      await asAdmin.addOption(ID.election, ID.nacional, ID.optNac1, "Lista 1");

      await expect(asAdmin.openElection(ID.election))
        .to.be.revertedWithCustomError(election, "NoVoters")
        .withArgs(ID.election);
    });

    it("abre una sola vez (Preparacion -> Abierta) y emite ElectionOpened", async function () {
      const { admin, election } = await loadFixture(preparationFixture);
      const asAdmin = election.connect(admin);

      await expect(asAdmin.openElection(ID.election))
        .to.emit(election, "ElectionOpened")
        .withArgs(ID.election, anyValue);

      const info = await election.getElection(ID.election);
      expect(info.state).to.equal(STATES.Abierta);
      expect(info.openedAt).to.be.greaterThan(0n);
      expect(info.closedAt).to.equal(0n);
      expect(await election.getElectionState(ID.election)).to.equal(STATES.Abierta);

      await expect(asAdmin.openElection(ID.election))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);
    });

    it("cierra solo desde Abierta (Abierta -> Cerrada) y no permite reabrir", async function () {
      const { admin, issuer, election } = await loadFixture(preparationFixture);
      const asAdmin = election.connect(admin);

      await expect(asAdmin.closeElection(ID.election))
        .to.be.revertedWithCustomError(election, "ElectionNotOpen")
        .withArgs(ID.election, STATES.Preparacion);

      await asAdmin.openElection(ID.election);

      await expect(election.connect(issuer).closeElection(ID.election))
        .to.be.revertedWithCustomError(election, "AccessControlUnauthorizedAccount");

      await expect(asAdmin.closeElection(ID.election))
        .to.emit(election, "ElectionClosed")
        .withArgs(ID.election, anyValue);

      const info = await election.getElection(ID.election);
      expect(info.state).to.equal(STATES.Cerrada);
      expect(info.closedAt).to.be.greaterThan(0n);
      // Unico enum de estados: 0 Preparacion, 1 Abierta, 2 Cerrada (sin Proclamada).
      expect(await election.getElectionState(ID.election)).to.equal(STATES.Cerrada);

      await expect(asAdmin.closeElection(ID.election))
        .to.be.revertedWithCustomError(election, "ElectionNotOpen")
        .withArgs(ID.election, STATES.Cerrada);
      await expect(asAdmin.openElection(ID.election))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Cerrada);
    });
  });

  // =========================================================================
  describe("Credenciales SBT: emision, revocacion y reemplazo de billetera", function () {
    it("emite la credencial en Preparacion, solo emisor, y la registra en el SBT", async function () {
      const { issuer, admin, voter1, voter6, outsider, credential, election } =
        await loadFixture(preparationFixture);
      const asIssuer = election.connect(issuer);
      const tokenId = await credential.tokenIdFor(ID.election, ID.voter6);
      const newWallet = (await ethers.getSigners())[11];

      // issuer no puede registrar/configurar; admin no puede emitir (probado arriba); aqui rol y estado.
      await expect(election.connect(admin).issueCredential(ID.election, ID.voter6, newWallet.address))
        .to.be.revertedWithCustomError(election, "AccessControlUnauthorizedAccount");

      await expect(asIssuer.issueCredential(ID.otherElection, ID.voter6, newWallet.address))
        .to.be.revertedWithCustomError(election, "ElectionNotFound")
        .withArgs(ID.otherElection);
      await expect(asIssuer.issueCredential(ID.election, ID.unknown, newWallet.address))
        .to.be.revertedWithCustomError(election, "VoterNotFound")
        .withArgs(ID.election, ID.unknown);
      await expect(asIssuer.issueCredential(ID.election, ID.voter6, ethers.ZeroAddress))
        .to.be.revertedWithCustomError(election, "InvalidWallet");
      await expect(asIssuer.issueCredential(ID.election, ID.voter1, newWallet.address))
        .to.be.revertedWithCustomError(election, "CredentialAlreadyActive")
        .withArgs(ID.election, ID.voter1);
      await expect(asIssuer.issueCredential(ID.election, ID.voter6, voter1.address))
        .to.be.revertedWithCustomError(election, "WalletAlreadyCredentialed")
        .withArgs(ID.election, voter1.address);

      const tx = await asIssuer.issueCredential(ID.election, ID.voter6, newWallet.address);
      await expect(tx)
        .to.emit(election, "CredentialIssued")
        .withArgs(ID.election, ID.voter6, newWallet.address, tokenId, 1n);
      await expect(tx)
        .to.emit(credential, "Locked")
        .withArgs(tokenId)
        .and.to.emit(credential, "CredentialMinted")
        .withArgs(tokenId, ID.election, ID.voter6, newWallet.address, anyValue);

      expect(await credential.ownerOf(tokenId)).to.equal(newWallet.address);
      expect(await credential.locked(tokenId)).to.equal(true);
      expect(await credential.isValidFor(tokenId, newWallet.address)).to.equal(true);
      expect(await credential.tokenURI(tokenId)).to.equal("");

      const record = await election.getCredential(ID.election, ID.voter6);
      expect(record.wallet).to.equal(newWallet.address);
      expect(record.tokenId).to.equal(tokenId);
      expect(record.active).to.equal(true);
      expect(record.issuedAt).to.be.greaterThan(0n);
      expect(record.revokedAt).to.equal(0n);
      expect(record.issuanceCount).to.equal(1n);
      expect(await election.getVoterIdByWallet(ID.election, newWallet.address)).to.equal(ID.voter6);
      void voter6;
      void outsider;
    });

    it("no emite a votante deshabilitado ni a votante no registrado", async function () {
      const { admin, issuer, election } = await loadFixture(deployFixture);
      const asAdmin = election.connect(admin);
      const asIssuer = election.connect(issuer);
      const [, , , , , , , , , , , newWallet] = await ethers.getSigners();

      await asAdmin.createElection(ID.election, "Eleccion");
      await asAdmin.registerVoter(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro);
      await asAdmin.setVoterEnabled(ID.election, ID.voter1, false);

      await expect(asIssuer.issueCredential(ID.election, ID.voter1, newWallet.address))
        .to.be.revertedWithCustomError(election, "VoterNotEnabled")
        .withArgs(ID.election, ID.voter1);
      await expect(asIssuer.issueCredential(ID.election, ID.voter2, newWallet.address))
        .to.be.revertedWithCustomError(election, "VoterNotFound")
        .withArgs(ID.election, ID.voter2);
    });

    it("revoca en Preparacion, limpia el vinculo y permite reemitir sin doble voto", async function () {
      const { issuer, admin, voter1, newWallet, credential, election } =
        await loadFixture(preparationFixture);
      const asIssuer = election.connect(issuer);
      const asAdmin = election.connect(admin);
      const tokenId = await credential.tokenIdFor(ID.election, ID.voter1);

      await expect(asIssuer.revokeCredential(ID.election, ID.voter1))
        .to.emit(election, "CredentialRevoked")
        .withArgs(ID.election, ID.voter1, voter1.address, tokenId)
        .and.to.emit(credential, "CredentialBurned")
        .withArgs(tokenId, ID.election, ID.voter1, voter1.address);

      let record = await election.getCredential(ID.election, ID.voter1);
      expect(record.active).to.equal(false);
      expect(record.revokedAt).to.be.greaterThan(0n);
      expect(record.issuanceCount).to.equal(1n);
      expect(await election.getVoterIdByWallet(ID.election, voter1.address)).to.equal(ZERO_BYTES32);
      expect(await credential.isValid(tokenId)).to.equal(false);
      await expect(credential.ownerOf(tokenId)).to.be.revertedWithCustomError(
        credential,
        "ERC721NonexistentToken"
      );

      await expect(asIssuer.revokeCredential(ID.election, ID.voter1))
        .to.be.revertedWithCustomError(election, "NoActiveCredential")
        .withArgs(ID.election, ID.voter1);

      // Reemision en Preparacion a una nueva billetera: misma identidad voterId, mismo tokenId.
      await expect(asIssuer.issueCredential(ID.election, ID.voter1, newWallet.address))
        .to.emit(election, "CredentialIssued")
        .withArgs(ID.election, ID.voter1, newWallet.address, tokenId, 2n);
      record = await election.getCredential(ID.election, ID.voter1);
      expect(record.active).to.equal(true);
      expect(record.wallet).to.equal(newWallet.address);
      expect(record.revokedAt).to.equal(0n);
      expect(record.issuanceCount).to.equal(2n);
      expect(await election.getVoterIdByWallet(ID.election, newWallet.address)).to.equal(ID.voter1);
      expect(await election.getVoterIdByWallet(ID.election, voter1.address)).to.equal(ZERO_BYTES32);
      expect(await credential.ownerOf(tokenId)).to.equal(newWallet.address);

      await asAdmin.openElection(ID.election);

      // La billetera anterior ya no puede votar; la nueva vota una vez y el segundo intento falla.
      await expect(
        election.connect(voter1).castVote(ID.election, ID.nacional, ID.optNac1)
      )
        .to.be.revertedWithCustomError(election, "NoCredentialForWallet")
        .withArgs(ID.election, voter1.address);

      await expect(election.connect(newWallet).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.emit(election, "VoteCast")
        .withArgs(ID.election, ID.nacional, ID.voter1, ID.optNac1);
      await expect(election.connect(newWallet).castVote(ID.election, ID.nacional, ID.optNac2))
        .to.be.revertedWithCustomError(election, "AlreadyVoted")
        .withArgs(ID.election, ID.voter1, ID.nacional);
    });

    it("replaceWallet en Preparacion quema/reacuna el SBT y bloquea doble voto", async function () {
      const { issuer, admin, voter1, newWallet, credential, election } =
        await loadFixture(preparationFixture);
      const asIssuer = election.connect(issuer);
      const asAdmin = election.connect(admin);
      const tokenId = await credential.tokenIdFor(ID.election, ID.voter1);
      const activeBefore = await credential.activeCredentialCount();

      const tx = await asIssuer.replaceWallet(ID.election, ID.voter1, newWallet.address);
      await expect(tx)
        .to.emit(election, "CredentialRevoked")
        .withArgs(ID.election, ID.voter1, voter1.address, tokenId)
        .and.to.emit(election, "CredentialIssued")
        .withArgs(ID.election, ID.voter1, newWallet.address, tokenId, 2n)
        .and.to.emit(election, "WalletReplaced")
        .withArgs(ID.election, ID.voter1, voter1.address, newWallet.address, tokenId);
      await expect(tx)
        .to.emit(credential, "CredentialBurned")
        .withArgs(tokenId, ID.election, ID.voter1, voter1.address)
        .and.to.emit(credential, "Locked")
        .withArgs(tokenId);

      expect(await credential.ownerOf(tokenId)).to.equal(newWallet.address);
      expect(await credential.isValidFor(tokenId, newWallet.address)).to.equal(true);
      expect(await credential.isValidFor(tokenId, voter1.address)).to.equal(false);
      expect(await credential.activeCredentialCount()).to.equal(activeBefore);

      const record = await election.getCredential(ID.election, ID.voter1);
      expect(record.wallet).to.equal(newWallet.address);
      expect(record.active).to.equal(true);
      expect(record.issuanceCount).to.equal(2n);
      expect(record.revokedAt).to.equal(0n);
      expect(await election.getVoterIdByWallet(ID.election, newWallet.address)).to.equal(ID.voter1);
      expect(await election.getVoterIdByWallet(ID.election, voter1.address)).to.equal(ZERO_BYTES32);

      // Segundo reemplazo consecutivo en Preparacion (acumula issuanceCount).
      await asIssuer.replaceWallet(ID.election, ID.voter1, (await ethers.getSigners())[12].address);
      expect((await election.getCredential(ID.election, ID.voter1)).issuanceCount).to.equal(3n);

      await asAdmin.openElection(ID.election);

      // La billetera original y la intermedia ya no tienen credencial.
      await expect(election.connect(voter1).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "NoCredentialForWallet")
        .withArgs(ID.election, voter1.address);
      await expect(election.connect(newWallet).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "NoCredentialForWallet")
        .withArgs(ID.election, newWallet.address);

      const finalWallet = (await ethers.getSigners())[12];
      await election.connect(finalWallet).castVote(ID.election, ID.nacional, ID.optNac1);
      await expect(election.connect(finalWallet).castVote(ID.election, ID.nacional, ID.optNac2))
        .to.be.revertedWithCustomError(election, "AlreadyVoted")
        .withArgs(ID.election, ID.voter1, ID.nacional);
      // Un solo voto contabilizado pese a las reemisiones.
      expect((await election.getOption(ID.election, ID.nacional, ID.optNac1)).votes).to.equal(1n);
      expect((await election.getBallot(ID.election, ID.nacional)).totalVotes).to.equal(1n);
    });

    it("valida replaceWallet: misma billetera, billetera ocupada, sin credencial activa y estados", async function () {
      const { issuer, admin, voter1, voter2, outsider, newWallet, otherWallet, election } =
        await loadFixture(preparationFixture);
      const asIssuer = election.connect(issuer);
      const asAdmin = election.connect(admin);

      await expect(
        asIssuer.replaceWallet(ID.otherElection, ID.voter1, newWallet.address)
      )
        .to.be.revertedWithCustomError(election, "ElectionNotFound")
        .withArgs(ID.otherElection);
      await expect(
        asIssuer.replaceWallet(ID.election, ID.voter6, newWallet.address)
      )
        .to.be.revertedWithCustomError(election, "NoActiveCredential")
        .withArgs(ID.election, ID.voter6);
      await expect(
        asIssuer.replaceWallet(ID.election, ID.voter1, ethers.ZeroAddress)
      ).to.be.revertedWithCustomError(election, "InvalidWallet");
      await expect(
        asIssuer.replaceWallet(ID.election, ID.voter1, voter1.address)
      ).to.be.revertedWithCustomError(election, "SameWallet");
      await expect(
        asIssuer.replaceWallet(ID.election, ID.voter1, voter2.address)
      )
        .to.be.revertedWithCustomError(election, "WalletAlreadyCredentialed")
        .withArgs(ID.election, voter2.address);

      // Reemplazo valido en Preparacion.
      await asIssuer.replaceWallet(ID.election, ID.voter1, newWallet.address);

      // Bloqueado en Abierta.
      await asAdmin.openElection(ID.election);
      await expect(
        asIssuer.replaceWallet(ID.election, ID.voter1, otherWallet.address)
      )
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);

      // Revocar en Abierta si esta permitido.
      await asIssuer.revokeCredential(ID.election, ID.voter1);
      expect((await election.getCredential(ID.election, ID.voter1)).active).to.equal(false);
      // Reemitir en Abierta esta bloqueado (evita doble voto por reemision durante la votacion).
      await expect(asIssuer.issueCredential(ID.election, ID.voter1, outsider.address))
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Abierta);

      // Bloqueado en Cerrada; revocar en Cerrada tambien.
      await asAdmin.closeElection(ID.election);
      await expect(
        asIssuer.replaceWallet(ID.election, ID.voter2, outsider.address)
      )
        .to.be.revertedWithCustomError(election, "ElectionNotInPreparation")
        .withArgs(ID.election, STATES.Cerrada);
      await expect(asIssuer.revokeCredential(ID.election, ID.voter2))
        .to.be.revertedWithCustomError(election, "RevocationNotAllowed")
        .withArgs(ID.election, STATES.Cerrada);
      // Una credencial ya revocada tampoco se puede revocar en Cerrada (estado primero).
      await expect(asIssuer.revokeCredential(ID.election, ID.voter1))
        .to.be.revertedWithCustomError(election, "RevocationNotAllowed")
        .withArgs(ID.election, STATES.Cerrada);
    });

    it("revocar en Abierta impide votar y conserva hasVoted sin borrar votos ya emitidos", async function () {
      const { issuer, voter1, credential, election } = await loadFixture(openFixture);
      const asIssuer = election.connect(issuer);
      const tokenId = await credential.tokenIdFor(ID.election, ID.voter1);

      await election.connect(voter1).castVote(ID.election, ID.nacional, ID.optNac1);

      await expect(asIssuer.revokeCredential(ID.election, ID.voter1))
        .to.emit(election, "CredentialRevoked")
        .withArgs(ID.election, ID.voter1, voter1.address, tokenId);

      expect(await election.hasVoted(ID.election, ID.voter1, ID.nacional)).to.equal(true);
      expect(await election.getVoterIdByWallet(ID.election, voter1.address)).to.equal(ZERO_BYTES32);
      expect(await election.canVote(ID.election, voter1.address, ID.departamental)).to.equal(false);
      // No puede votar la siguiente cedula.
      await expect(election.connect(voter1).castVote(ID.election, ID.departamental, ID.optDep1))
        .to.be.revertedWithCustomError(election, "NoCredentialForWallet")
        .withArgs(ID.election, voter1.address);
      // El voto ya emitido permanece contabilizado.
      expect((await election.getOption(ID.election, ID.nacional, ID.optNac1)).votes).to.equal(1n);
      expect((await election.getBallot(ID.election, ID.nacional)).totalVotes).to.equal(1n);
    });

    it("detecta credencial invalida en el SBT aunque el registro interno diga activa", async function () {
      const { deployer, outsider, voter1, voter2, credential, election, roles } =
        await loadFixture(openFixture);
      const tokenId = await credential.tokenIdFor(ID.election, ID.voter1);

      // Escenario defensivo: un minter adicional revoca el SBT por fuera del contrato electoral.
      await credential.connect(deployer).grantRole(roles.MINTER_ROLE, outsider.address);
      await credential.connect(outsider).revoke(tokenId);

      // El registro interno de la eleccion sigue "active", pero el SBT ya no es valido.
      expect((await election.getCredential(ID.election, ID.voter1)).active).to.equal(true);
      expect(await credential.isValid(tokenId)).to.equal(false);

      await expect(election.connect(voter1).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "CredentialNotValid")
        .withArgs(ID.election, ID.voter1);
      expect(await election.canVote(ID.election, voter1.address, ID.nacional)).to.equal(false);
      void voter2;
    });
  });

  // =========================================================================
  describe("Emision de voto: estado, credencial, padron, jurisdiccion y opcion", function () {
    it("rechaza votos en Preparacion y en Cerrada", async function () {
      const f = await deployFixture();
      await configureElection(f, { open: false });
      const { admin, voter1, election } = f;

      await expect(election.connect(voter1).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "ElectionNotOpen")
        .withArgs(ID.election, STATES.Preparacion);

      await election.connect(admin).openElection(ID.election);
      await election.connect(voter1).castVote(ID.election, ID.nacional, ID.optNac1);
      await election.connect(admin).closeElection(ID.election);

      await expect(election.connect(voter1).castVote(ID.election, ID.departamental, ID.optDep1))
        .to.be.revertedWithCustomError(election, "ElectionNotOpen")
        .withArgs(ID.election, STATES.Cerrada);
      // Votante sin voto previo tampoco puede votar tras el cierre.
      const { voter2 } = f;
      await expect(election.connect(voter2).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "ElectionNotOpen")
        .withArgs(ID.election, STATES.Cerrada);
    });

    it("rechaza eleccion o cedula inexistente", async function () {
      const { voter1, election } = await loadFixture(openFixture);

      await expect(election.connect(voter1).castVote(ID.otherElection, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "ElectionNotFound")
        .withArgs(ID.otherElection);
      await expect(election.connect(voter1).castVote(ID.election, ID.otherBallot, ID.optNac1))
        .to.be.revertedWithCustomError(election, "BallotNotFound")
        .withArgs(ID.election, ID.otherBallot);
    });

    it("rechaza billeteras sin credencial, credencial revocada y votante deshabilitado", async function () {
      const { voter5, voter6, outsider, election } = await loadFixture(openFixture);

      await expect(election.connect(outsider).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "NoCredentialForWallet")
        .withArgs(ID.election, outsider.address);
      await expect(election.connect(voter6).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "NoCredentialForWallet")
        .withArgs(ID.election, voter6.address);

      // votante_5 tiene credencial activa pero fue deshabilitado en Preparacion.
      expect((await election.getCredential(ID.election, ID.voter5)).active).to.equal(true);
      expect((await election.getVoter(ID.election, ID.voter5)).enabled).to.equal(false);
      await expect(election.connect(voter5).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "VoterNotEnabled")
        .withArgs(ID.election, ID.voter5);
      expect(await election.canVote(ID.election, voter5.address, ID.nacional)).to.equal(false);
    });

    it("rechaza opciones inexistentes o de otra cedula; permite voto en blanco", async function () {
      const { voter1, election } = await loadFixture(openFixture);

      await expect(election.connect(voter1).castVote(ID.election, ID.nacional, ID.unknown))
        .to.be.revertedWithCustomError(election, "OptionNotFound")
        .withArgs(ID.election, ID.nacional, ID.unknown);
      // Opcion valida de otra cedula no sirve en la cedula nacional.
      await expect(election.connect(voter1).castVote(ID.election, ID.nacional, ID.optDep1))
        .to.be.revertedWithCustomError(election, "OptionNotFound")
        .withArgs(ID.election, ID.nacional, ID.optDep1);
      expect(await election.hasVoted(ID.election, ID.voter1, ID.nacional)).to.equal(false);

      // Voto en blanco: optionId == bytes32(0).
      await expect(election.connect(voter1).castVote(ID.election, ID.departamental, ZERO_BYTES32))
        .to.emit(election, "VoteCast")
        .withArgs(ID.election, ID.departamental, ID.voter1, ZERO_BYTES32);

      const ballot = await election.getBallot(ID.election, ID.departamental);
      expect(ballot.totalVotes).to.equal(1n);
      expect(ballot.blankVotes).to.equal(1n);
      const options = Array.from(await election.getOptions(ID.election, ID.departamental));
      expect(options.every((o) => o.votes === 0n)).to.equal(true);
      expect(await election.hasVoted(ID.election, ID.voter1, ID.departamental)).to.equal(true);
      expect((await election.getElection(ID.election)).totalVotesCast).to.equal(1n);
    });

    it("aplica jurisdiccion: Nacional universal, Departamental por departamento, Capitulo por capitulo", async function () {
      const { voter1, voter3, voter4, election } = await loadFixture(openFixture);
      const asV1 = election.connect(voter1);
      const asV3 = election.connect(voter3);
      const asV4 = election.connect(voter4);

      // voter1: Lima / Lima Centro -> las tres cedulas.
      expect(await election.canVote(ID.election, voter1.address, ID.nacional)).to.equal(true);
      expect(await election.canVote(ID.election, voter1.address, ID.departamental)).to.equal(true);
      expect(await election.canVote(ID.election, voter1.address, ID.capitulo)).to.equal(true);
      await asV1.castVote(ID.election, ID.nacional, ID.optNac1);
      await asV1.castVote(ID.election, ID.departamental, ID.optDep1);
      await asV1.castVote(ID.election, ID.capitulo, ID.optCap2);

      // voter3: Lima / Lima Norte -> nacional y departamental Lima; NO capitulo Lima Centro.
      expect(await election.canVote(ID.election, voter3.address, ID.capitulo)).to.equal(false);
      await expect(asV3.castVote(ID.election, ID.capitulo, ID.optCap1))
        .to.be.revertedWithCustomError(election, "VoterNotInJurisdiction")
        .withArgs(ID.election, ID.voter3, ID.capitulo);
      await asV3.castVote(ID.election, ID.nacional, ID.optNac2);
      await asV3.castVote(ID.election, ID.departamental, ZERO_BYTES32);

      // voter4: Arequipa / Arequipa Sur -> solo nacional (la cedula departamental es Lima).
      expect(await election.canVote(ID.election, voter4.address, ID.departamental)).to.equal(false);
      expect(await election.canVote(ID.election, voter4.address, ID.capitulo)).to.equal(false);
      await expect(asV4.castVote(ID.election, ID.departamental, ID.optDep1))
        .to.be.revertedWithCustomError(election, "VoterNotInJurisdiction")
        .withArgs(ID.election, ID.voter4, ID.departamental);
      await expect(asV4.castVote(ID.election, ID.capitulo, ID.optCap1))
        .to.be.revertedWithCustomError(election, "VoterNotInJurisdiction")
        .withArgs(ID.election, ID.voter4, ID.capitulo);
      await asV4.castVote(ID.election, ID.nacional, ZERO_BYTES32);

      // Totales por cedula.
      const nacional = await election.getBallotTally(ID.election, ID.nacional);
      expect(nacional.totalVotes).to.equal(3n);
      expect(nacional.blankVotes).to.equal(1n);
      expect(Array.from(nacional.optionVotes)).to.deep.equal([1n, 1n]);

      const departamental = await election.getBallotTally(ID.election, ID.departamental);
      expect(departamental.totalVotes).to.equal(2n);
      expect(departamental.blankVotes).to.equal(1n);
      expect(Array.from(departamental.optionVotes)).to.deep.equal([1n, 0n]);

      const capitulo = await election.getBallotTally(ID.election, ID.capitulo);
      expect(capitulo.totalVotes).to.equal(1n);
      expect(capitulo.blankVotes).to.equal(0n);
      expect(Array.from(capitulo.optionVotes)).to.deep.equal([0n, 1n]);
    });

    it("aplica cambios de jurisdiccion hechos en Preparacion", async function () {
      const f = await deployFixture();
      await configureElection(f, { open: false });
      const { admin, voter4, election } = f;

      // voter4 (Arequipa) pasa a Lima / Lima Centro antes de abrir.
      await election
        .connect(admin)
        .setVoterJurisdiction(ID.election, ID.voter4, ID.deptLima, ID.chapLimaCentro);
      await election.connect(admin).openElection(ID.election);

      expect(await election.canVote(ID.election, voter4.address, ID.capitulo)).to.equal(true);
      await expect(election.connect(voter4).castVote(ID.election, ID.capitulo, ID.optCap1))
        .to.emit(election, "VoteCast")
        .withArgs(ID.election, ID.capitulo, ID.voter4, ID.optCap1);
    });

    it("impide doble voto por elector y cedula (incluido blanco) sin afectar otras cedulas", async function () {
      const { voter1, election } = await loadFixture(openFixture);
      const asV1 = election.connect(voter1);

      const first = await asV1.castVote(ID.election, ID.nacional, ID.optNac1);
      const firstReceipt = await first.wait();
      expect(firstReceipt.status).to.equal(1);
      expect(await election.canVote(ID.election, voter1.address, ID.nacional)).to.equal(false);
      expect(await election.canVote(ID.election, voter1.address, ID.departamental)).to.equal(true);

      await expect(asV1.castVote(ID.election, ID.nacional, ID.optNac1))
        .to.be.revertedWithCustomError(election, "AlreadyVoted")
        .withArgs(ID.election, ID.voter1, ID.nacional);
      await expect(asV1.castVote(ID.election, ID.nacional, ID.optNac2))
        .to.be.revertedWithCustomError(election, "AlreadyVoted")
        .withArgs(ID.election, ID.voter1, ID.nacional);
      await expect(asV1.castVote(ID.election, ID.nacional, ZERO_BYTES32))
        .to.be.revertedWithCustomError(election, "AlreadyVoted")
        .withArgs(ID.election, ID.voter1, ID.nacional);

      // Un voto por cedula: puede votar las otras cedulas que le aplican.
      await asV1.castVote(ID.election, ID.departamental, ZERO_BYTES32);
      await expect(asV1.castVote(ID.election, ID.departamental, ID.optDep1))
        .to.be.revertedWithCustomError(election, "AlreadyVoted")
        .withArgs(ID.election, ID.voter1, ID.departamental);
      await asV1.castVote(ID.election, ID.capitulo, ID.optCap1);
      await expect(asV1.castVote(ID.election, ID.capitulo, ID.optCap2))
        .to.be.revertedWithCustomError(election, "AlreadyVoted")
        .withArgs(ID.election, ID.voter1, ID.capitulo);

      expect((await election.getBallot(ID.election, ID.nacional)).totalVotes).to.equal(1n);
      expect((await election.getBallot(ID.election, ID.departamental)).totalVotes).to.equal(1n);
      expect((await election.getBallot(ID.election, ID.departamental)).blankVotes).to.equal(1n);
      expect((await election.getBallot(ID.election, ID.capitulo)).totalVotes).to.equal(1n);
      expect((await election.getElection(ID.election)).totalVotesCast).to.equal(3n);

      // gas acotado del voto (sin bucles ni almacenamiento innecesario).
      expect(firstReceipt.gasUsed).to.be.lessThan(250000n);
    });

    it("canVote refleja estado, credencial, habilitacion, jurisdiccion y si ya voto", async function () {
      const f = await deployFixture();
      await configureElection(f, { open: false });
      const { admin, voter1, voter5, voter6, outsider, election } = f;

      expect(await election.canVote(ID.election, voter1.address, ID.nacional)).to.equal(false);
      await election.connect(admin).openElection(ID.election);

      expect(await election.canVote(ID.election, voter1.address, ID.nacional)).to.equal(true);
      expect(await election.canVote(ID.election, voter1.address, ID.departamental)).to.equal(true);
      expect(await election.canVote(ID.election, voter1.address, ID.capitulo)).to.equal(true);
      expect(await election.canVote(ID.election, voter1.address, ID.otherBallot)).to.equal(false);
      expect(await election.canVote(ID.election, outsider.address, ID.nacional)).to.equal(false);
      expect(await election.canVote(ID.election, voter5.address, ID.nacional)).to.equal(false);
      expect(await election.canVote(ID.election, voter6.address, ID.nacional)).to.equal(false);

      await election.connect(voter1).castVote(ID.election, ID.nacional, ID.optNac1);
      expect(await election.canVote(ID.election, voter1.address, ID.nacional)).to.equal(false);
      expect(await election.canVote(ID.election, voter1.address, ID.departamental)).to.equal(true);

      await election.connect(admin).closeElection(ID.election);
      expect(await election.canVote(ID.election, voter1.address, ID.departamental)).to.equal(false);
      // Consultas sobre eleccion/cedula inexistentes devuelven false sin revertir.
      expect(await election.canVote(ID.otherElection, voter1.address, ID.nacional)).to.equal(false);
      expect(await election.canVote(ID.election, voter1.address, ID.otherBallot)).to.equal(false);
    });

    it("votante deshabilitado con credencial activa no puede votar", async function () {
      const { voter5, election } = await loadFixture(openFixture);
      await expect(election.connect(voter5).castVote(ID.election, ID.departamental, ID.optDep1))
        .to.be.revertedWithCustomError(election, "VoterNotEnabled")
        .withArgs(ID.election, ID.voter5);
      expect((await election.getBallot(ID.election, ID.departamental)).totalVotes).to.equal(0n);
    });
  });

  // =========================================================================
  describe("Escrutinio completo, eventos y consultas verificables", function () {
    it("cuenta correctamente votos por lista y en blanco, y conserva resultados tras cerrar", async function () {
      const {
        admin,
        issuer,
        voter1,
        voter2,
        voter3,
        voter4,
        auditor,
        credential,
        election,
      } = await loadFixture(openFixture);

      // voter1: Nacional L1, Departamental blanco, Capitulo L2
      await election.connect(voter1).castVote(ID.election, ID.nacional, ID.optNac1);
      await election.connect(voter1).castVote(ID.election, ID.departamental, ZERO_BYTES32);
      await election.connect(voter1).castVote(ID.election, ID.capitulo, ID.optCap2);
      // voter2: Nacional L1, Departamental L1
      await election.connect(voter2).castVote(ID.election, ID.nacional, ID.optNac1);
      await election.connect(voter2).castVote(ID.election, ID.departamental, ID.optDep1);
      // voter3: Nacional L2, Departamental blanco
      await election.connect(voter3).castVote(ID.election, ID.nacional, ID.optNac2);
      await election.connect(voter3).castVote(ID.election, ID.departamental, ZERO_BYTES32);
      // voter4: Nacional blanco
      await election.connect(voter4).castVote(ID.election, ID.nacional, ZERO_BYTES32);

      const asAuditor = election.connect(auditor);

      // Nacional: 4 votos (L1=2, L2=1, L3=0, blanco=1)
      const nac = await asAuditor.getBallotTally(ID.election, ID.nacional);
      expect(nac.totalVotes).to.equal(4n);
      expect(nac.blankVotes).to.equal(1n);
      expect(Array.from(nac.optionIds)).to.deep.equal([ID.optNac1, ID.optNac2]);
      expect(Array.from(nac.optionVotes)).to.deep.equal([2n, 1n]);

      // Departamental: 3 votos (L1=1, L2=0, blanco=2)
      const dep = await asAuditor.getBallotTally(ID.election, ID.departamental);
      expect(dep.totalVotes).to.equal(3n);
      expect(dep.blankVotes).to.equal(2n);
      expect(Array.from(dep.optionVotes)).to.deep.equal([1n, 0n]);

      // Capitulo: 1 voto (L1=0, L2=1, blanco=0)
      const cap = await asAuditor.getBallotTally(ID.election, ID.capitulo);
      expect(cap.totalVotes).to.equal(1n);
      expect(cap.blankVotes).to.equal(0n);
      expect(Array.from(cap.optionVotes)).to.deep.equal([0n, 1n]);

      const ballots = Array.from(await asAuditor.getBallots(ID.election));
      expect(ballots.map((b) => b.totalVotes)).to.deep.equal([4n, 3n, 1n]);
      expect(ballots.map((b) => b.blankVotes)).to.deep.equal([1n, 2n, 0n]);

      const info = await asAuditor.getElection(ID.election);
      expect(info.totalVotesCast).to.equal(8n);
      expect(info.ballotCount).to.equal(3n);
      expect(info.voterCount).to.equal(6n);

      // Vistas planas equivalentes a getBallotTally/getOptions.
      expect(await asAuditor.getBallotTotalVotes(ID.election, ID.nacional)).to.equal(4n);
      expect(await asAuditor.getBallotBlankVotes(ID.election, ID.nacional)).to.equal(1n);
      expect(await asAuditor.getOptionVotes(ID.election, ID.nacional, ID.optNac1)).to.equal(2n);
      expect(await asAuditor.getOptionVotes(ID.election, ID.nacional, ID.optNac2)).to.equal(1n);
      await expect(asAuditor.getOptionVotes(ID.election, ID.nacional, ID.unknown))
        .to.be.revertedWithCustomError(election, "OptionNotFound");
      await expect(asAuditor.getOptionVotes(ID.election, ID.nacional, ZERO_BYTES32))
        .to.be.revertedWithCustomError(election, "OptionNotFound");
      await expect(asAuditor.getBallotTotalVotes(ID.election, ID.otherBallot))
        .to.be.revertedWithCustomError(election, "BallotNotFound");
      await expect(asAuditor.getBallotBlankVotes(ID.election, ID.otherBallot))
        .to.be.revertedWithCustomError(election, "BallotNotFound");
      expect(await asAuditor.hasValidCredential(ID.election, ID.voter1)).to.equal(true);
      expect(await asAuditor.hasValidCredential(ID.election, ID.voter6)).to.equal(false);

      // hasVoted por elector y cedula (votante_1 voto las 3; votante_4 solo nacional)
      for (const ballotId of [ID.nacional, ID.departamental, ID.capitulo]) {
        expect(await asAuditor.hasVoted(ID.election, ID.voter1, ballotId)).to.equal(true);
      }
      expect(await asAuditor.hasVoted(ID.election, ID.voter4, ID.nacional)).to.equal(true);
      expect(await asAuditor.hasVoted(ID.election, ID.voter4, ID.departamental)).to.equal(false);
      expect(await asAuditor.hasVoted(ID.election, ID.voter5, ID.nacional)).to.equal(false);

      // Auditoria de eventos VoteCast: 8 eventos, sin duplicados por elector/cedula.
      const voteEvents = await election.queryFilter(election.filters.VoteCast(ID.election));
      expect(voteEvents.length).to.equal(8);
      const seen = new Set();
      for (const ev of voteEvents) {
        const key = `${ev.args.voterId}-${ev.args.ballotId}`;
        expect(seen.has(key)).to.equal(false);
        seen.add(key);
      }

      // Cierre: los resultados se conservan y no se aceptan votos nuevos.
      await election.connect(admin).closeElection(ID.election);
      const nacAfter = await asAuditor.getBallotTally(ID.election, ID.nacional);
      expect(nacAfter.totalVotes).to.equal(4n);
      expect(nacAfter.blankVotes).to.equal(1n);
      expect((await asAuditor.getElection(ID.election)).totalVotesCast).to.equal(8n);
      await expect(election.connect(voter2).castVote(ID.election, ID.capitulo, ID.optCap1))
        .to.be.revertedWithCustomError(election, "ElectionNotOpen")
        .withArgs(ID.election, STATES.Cerrada);

      // La revocacion en Cerrada no altera el conteo (y esta prohibida).
      await expect(election.connect(issuer).revokeCredential(ID.election, ID.voter1))
        .to.be.revertedWithCustomError(election, "RevocationNotAllowed")
        .withArgs(ID.election, STATES.Cerrada);
      expect(await credential.isValid(await credential.tokenIdFor(ID.election, ID.voter1))).to.equal(true);
    });

    it("emite todos los eventos de auditoria esperados con argumentos correctos", async function () {
      const f = await deployFixture();
      const { admin, issuer, voter1, newWallet, credential, election } = f;

      const asAdmin = election.connect(admin);
      const asIssuer = election.connect(issuer);
      await asAdmin.createElection(ID.election, "Eleccion Eventos");
      await asAdmin.createBallot(ID.election, ID.nacional, "Consejo Nacional", SCOPES.Nacional, ZERO_BYTES32);
      await asAdmin.addOption(ID.election, ID.nacional, ID.optNac1, "Lista 1");
      await asAdmin.registerVoter(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro);
      await asIssuer.issueCredential(ID.election, ID.voter1, voter1.address);
      await asIssuer.replaceWallet(ID.election, ID.voter1, newWallet.address);

      await expect(asAdmin.setVoterEnabled(ID.election, ID.voter1, true))
        .to.emit(election, "VoterEnabledChanged")
        .withArgs(ID.election, ID.voter1, true);
      await expect(asAdmin.setVoterJurisdiction(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro))
        .to.emit(election, "VoterJurisdictionUpdated")
        .withArgs(ID.election, ID.voter1, ID.deptLima, ID.chapLimaCentro);
      await expect(asAdmin.openElection(ID.election))
        .to.emit(election, "ElectionOpened")
        .withArgs(ID.election, anyValue);
      await expect(election.connect(newWallet).castVote(ID.election, ID.nacional, ID.optNac1))
        .to.emit(election, "VoteCast")
        .withArgs(ID.election, ID.nacional, ID.voter1, ID.optNac1);
      await expect(asAdmin.closeElection(ID.election))
        .to.emit(election, "ElectionClosed")
        .withArgs(ID.election, anyValue);

      // Filtros por tipo de evento.
      expect((await election.queryFilter(election.filters.ElectionCreated(ID.election))).length).to.equal(1);
      expect((await election.queryFilter(election.filters.BallotCreated(ID.election))).length).to.equal(1);
      expect((await election.queryFilter(election.filters.OptionAdded(ID.election))).length).to.equal(1);
      expect((await election.queryFilter(election.filters.VoterRegistered(ID.election))).length).to.equal(1);
      expect((await election.queryFilter(election.filters.CredentialIssued(ID.election))).length).to.equal(2);
      expect((await election.queryFilter(election.filters.CredentialRevoked(ID.election))).length).to.equal(1);
      expect((await election.queryFilter(election.filters.WalletReplaced(ID.election))).length).to.equal(1);
      expect((await election.queryFilter(election.filters.VoteCast(ID.election))).length).to.equal(1);
      expect((await credential.queryFilter(credential.filters.CredentialMinted()))).to.have.length(2);
      expect((await credential.queryFilter(credential.filters.CredentialBurned()))).to.have.length(1);
      expect((await credential.queryFilter(credential.filters.Locked()))).to.have.length(2);
    });
  });
});
