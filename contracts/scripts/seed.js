const fs = require("fs");
const path = require("path");
const hre = require("hardhat");
const { ethers, network } = hre;
const { DEPARTMENTS, CHAPTERS, ELECTION, BALLOTS, VOTERS, PRECAST_VOTES } = require("./demo-scenario");
const { uuidToId, ZERO_BYTES32 } = require("./lib/ids");
const { ABI_VERSION, EXPORTS_DIR, DEPLOYMENTS_DIR } = require("./lib/export-abis");

const STATE_NAMES = ["Preparacion", "Abierta", "Cerrada"];
const LOCAL_NETWORKS = new Set(["localhost", "hardhat"]);

function manifestPathFor(networkName) {
  const fileName = networkName === "localhost" ? "localhost.json" : `${networkName}.json`;
  return path.join(DEPLOYMENTS_DIR, fileName);
}

function sameAddress(a, b) {
  return a && b && a.toLowerCase() === b.toLowerCase();
}

function loadManifest() {
  const file = manifestPathFor(network.name);
  if (!fs.existsSync(file)) {
    throw new Error(
      `No existe ${path.relative(path.resolve(__dirname, ".."), file)}. ` +
        "Ejecuta primero `npm run deploy:local` (o el despliegue autorizado en la red)."
    );
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function resolveVoterSigners() {
  const provider = ethers.provider;
  if (LOCAL_NETWORKS.has(network.name)) {
    const signers = await ethers.getSigners();
    if (signers.length <= Math.max(...VOTERS.map((v) => v.accountIndex))) {
      throw new Error("La red local no expone suficientes cuentas de Hardhat para los votantes demo");
    }
    return new Map(VOTERS.map((v) => [v.key, signers[v.accountIndex]]));
  }
  const raw = (process.env.SEED_VOTER_PRIVATE_KEYS || "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  if (raw.length !== VOTERS.length) {
    throw new Error(
      `Para sembrar en '${network.name}' define SEED_VOTER_PRIVATE_KEYS con ${VOTERS.length} claves privadas ` +
        "de cuentas votante de prueba con fondos (separadas por coma). Nunca guardes esas claves en el repo."
    );
  }
  const keys = raw.map((k) => (k.startsWith("0x") ? k : `0x${k}`));
  return new Map(VOTERS.map((v, i) => [v.key, new ethers.Wallet(keys[i], provider)]));
}

async function main() {
  const manifest = loadManifest();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  if (chainId !== manifest.chainId) {
    throw new Error(
      `chainId de la red (${chainId}) no coincide con el manifiesto (${manifest.chainId}). ` +
        "Revisa que el nodo local sea el correcto y vuelve a desplegar si reiniciaste la cadena."
    );
  }

  const signers = await ethers.getSigners();
  const adminSigner = signers.find((s) => sameAddress(s.address, manifest.roleHolders.adminElectoral));
  if (!adminSigner) {
    throw new Error(
      `Ninguna cuenta firmante tiene ADMIN_ELECTORAL_ROLE (${manifest.roleHolders.adminElectoral}). ` +
        "En local usa las cuentas por defecto de Hardhat; en testnet firma con la cuenta autorizada."
    );
  }
  const issuerSigner = signers.find((s) => sameAddress(s.address, manifest.roleHolders.credentialIssuer));
  if (!issuerSigner) {
    throw new Error(
      `Ninguna cuenta firmante tiene CREDENTIAL_ISSUER_ROLE (${manifest.roleHolders.credentialIssuer}).`
    );
  }

  const voterSigners = await resolveVoterSigners();
  const skipVotes = ["1", "true", "TRUE", "yes"].includes(process.env.SEED_SKIP_VOTES || "");

  const electionRead = await ethers.getContractAt(
    "VotoChainElection",
    manifest.contracts.VotoChainElection.address
  );
  const electionId = uuidToId(ELECTION.uuid);

  if (await electionRead.electionExists(electionId)) {
    throw new Error(
      `La eleccion demo ${ELECTION.uuid} ya existe en ${manifest.contracts.VotoChainElection.address}. ` +
        "Si reiniciaste el nodo local, vuelve a ejecutar `npm run deploy:local`. Si no, usa una cadena nueva."
    );
  }

  const electionAsAdmin = electionRead.connect(adminSigner);
  const electionAsIssuer = electionRead.connect(issuerSigner);

  const departmentIds = new Map(DEPARTMENTS.map((d) => [d.key, uuidToId(d.uuid)]));
  const chapterIds = new Map(CHAPTERS.map((c) => [c.key, uuidToId(c.uuid)]));
  const ballotById = new Map(BALLOTS.map((b) => [b.key, b]));
  const optionByKey = new Map();
  for (const ballot of BALLOTS) {
    for (const option of ballot.options) optionByKey.set(option.key, option);
  }
  const voterByKey = new Map(VOTERS.map((v) => [v.key, v]));

  const transactions = [];
  async function send(label, fn) {
    const tx = await fn();
    const receipt = await tx.wait();
    transactions.push({ step: label, hash: receipt.hash, blockNumber: receipt.blockNumber });
    return receipt;
  }

  // 1) Configuracion de eleccion, cedulas y opciones (ADMIN_ELECTORAL_ROLE)
  console.log(`Sembrando escenario demo en ${manifest.contracts.VotoChainElection.address} ...`);
  await send(`createElection(${ELECTION.key})`, () =>
    electionAsAdmin.createElection(electionId, ELECTION.name)
  );

  for (const ballot of BALLOTS) {
    const ballotId = uuidToId(ballot.uuid);
    let jurisdictionId = ZERO_BYTES32;
    if (ballot.jurisdictionType === "department") {
      jurisdictionId = departmentIds.get(ballot.jurisdictionKey);
    } else if (ballot.jurisdictionType === "chapter") {
      jurisdictionId = chapterIds.get(ballot.jurisdictionKey);
    }
    await send(`createBallot(${ballot.key})`, () =>
      electionAsAdmin.createBallot(electionId, ballotId, ballot.name, ballot.scopeCode, jurisdictionId)
    );
    for (const option of ballot.options) {
      await send(`addOption(${ballot.key}.${option.key})`, () =>
        electionAsAdmin.addOption(electionId, ballotId, uuidToId(option.uuid), option.name)
      );
    }
  }

  // 2) Padron (ADMIN_ELECTORAL_ROLE, solo Preparacion)
  for (const voter of VOTERS) {
    await send(`registerVoter(${voter.key})`, () =>
      electionAsAdmin.registerVoter(
        electionId,
        uuidToId(voter.uuid),
        departmentIds.get(voter.departmentKey),
        chapterIds.get(voter.chapterKey)
      )
    );
  }

  // 3) Credenciales SBT (CREDENTIAL_ISSUER_ROLE, solo Preparacion)
  for (const voter of VOTERS) {
    if (!voter.credential) continue;
    const wallet = voterSigners.get(voter.key).address;
    await send(`issueCredential(${voter.key})`, () =>
      electionAsIssuer.issueCredential(electionId, uuidToId(voter.uuid), wallet)
    );
  }

  // 4) Ajustes de habilitacion antes de abrir
  for (const voter of VOTERS) {
    if (voter.enabled) continue;
    await send(`setVoterEnabled(${voter.key}, false)`, () =>
      electionAsAdmin.setVoterEnabled(electionId, uuidToId(voter.uuid), false)
    );
  }

  // 5) Apertura
  await send("openElection", () => electionAsAdmin.openElection(electionId));

  // 6) Votos precargados (opcionales) enviados por la billetera de cada votante
  const precastVotes = [];
  if (!skipVotes) {
    for (const vote of PRECAST_VOTES) {
      const voter = voterByKey.get(vote.voterKey);
      const ballot = ballotById.get(vote.ballotKey);
      const optionId = vote.optionKey ? uuidToId(optionByKey.get(vote.optionKey).uuid) : ZERO_BYTES32;
      const voterSigner = voterSigners.get(voter.key);
      const electionAsVoter = electionRead.connect(voterSigner);
      const receipt = await send(`castVote(${vote.voterKey}, ${vote.ballotKey})`, () =>
        electionAsVoter.castVote(electionId, uuidToId(ballot.uuid), optionId)
      );
      precastVotes.push({
        voterKey: voter.key,
        voterId: uuidToId(voter.uuid),
        wallet: voterSigner.address,
        ballotKey: ballot.key,
        ballotId: uuidToId(ballot.uuid),
        optionKey: vote.optionKey,
        optionId,
        blank: optionId === ZERO_BYTES32,
        txHash: receipt.hash,
        blockNumber: receipt.blockNumber,
      });
    }
  }

  // 7) Lectura on-chain para publicar resultados esperados del seed
  const chainElection = await electionRead.getElection(electionId);
  const chainBallots = await electionRead.getBallots(electionId);
  const resultsBallots = [];
  for (const chainBallot of chainBallots) {
    const ballotId = chainBallot.ballotId;
    const scenarioBallot = BALLOTS.find((b) => uuidToId(b.uuid) === ballotId);
    const chainOptions = await electionRead.getOptions(electionId, ballotId);
    resultsBallots.push({
      ballotKey: scenarioBallot ? scenarioBallot.key : null,
      ballotId,
      totalVotes: Number(chainBallot.totalVotes),
      blankVotes: Number(chainBallot.blankVotes),
      options: chainOptions.map((o) => {
        const scenarioOption = scenarioBallot
          ? scenarioBallot.options.find((x) => uuidToId(x.uuid) === o.optionId)
          : null;
        return {
          optionKey: scenarioOption ? scenarioOption.key : null,
          optionId: o.optionId,
          votes: Number(o.votes),
        };
      }),
    });
  }

  const ballotsJson = [];
  for (const ballot of BALLOTS) {
    const ballotId = uuidToId(ballot.uuid);
    let jurisdiction = null;
    let jurisdictionId = ZERO_BYTES32;
    if (ballot.jurisdictionType === "department") {
      const dept = DEPARTMENTS.find((d) => d.key === ballot.jurisdictionKey);
      jurisdiction = { type: "department", key: dept.key, name: dept.name, uuid: dept.uuid };
      jurisdictionId = departmentIds.get(dept.key);
    } else if (ballot.jurisdictionType === "chapter") {
      const chap = CHAPTERS.find((c) => c.key === ballot.jurisdictionKey);
      jurisdiction = { type: "chapter", key: chap.key, name: chap.name, uuid: chap.uuid };
      jurisdictionId = chapterIds.get(chap.key);
    }
    ballotsJson.push({
      key: ballot.key,
      uuid: ballot.uuid,
      id: ballotId,
      name: ballot.name,
      scope: ballot.scope,
      scopeCode: ballot.scopeCode,
      jurisdiction,
      jurisdictionId,
      options: ballot.options.map((o) => ({
        key: o.key,
        uuid: o.uuid,
        id: uuidToId(o.uuid),
        name: o.name,
      })),
    });
  }

  const votersJson = [];
  for (const voter of VOTERS) {
    const voterId = uuidToId(voter.uuid);
    const wallet = voterSigners.get(voter.key).address;
    const chainVoter = await electionRead.getVoter(electionId, voterId);
    const chainCred = await electionRead.getCredential(electionId, voterId);
    votersJson.push({
      key: voter.key,
      uuid: voter.uuid,
      id: voterId,
      label: voter.label,
      accountIndex: LOCAL_NETWORKS.has(network.name) ? voter.accountIndex : null,
      wallet,
      departmentKey: voter.departmentKey,
      departmentId: departmentIds.get(voter.departmentKey),
      chapterKey: voter.chapterKey,
      chapterId: chapterIds.get(voter.chapterKey),
      enabled: chainVoter.enabled,
      credential: {
        issued: chainCred.issuanceCount > 0,
        active: chainCred.active,
        tokenId: chainCred.tokenId.toString(),
        issuanceCount: Number(chainCred.issuanceCount),
      },
    });
  }

  const seedExport = {
    abiVersion: ABI_VERSION,
    network: network.name,
    chainId,
    generatedAt: new Date().toISOString(),
    contracts: {
      VotoChainCredential: manifest.contracts.VotoChainCredential.address,
      VotoChainElection: manifest.contracts.VotoChainElection.address,
    },
    roleHolders: manifest.roleHolders,
    rules: {
      idMapping: "bytes32 = keccak256(utf8(uuid_publico))",
      blankVoteId: ZERO_BYTES32,
      scopes: { Nacional: 0, Departamental: 1, Capitulo: 2 },
      states: { Preparacion: 0, Abierta: 1, Cerrada: 2 },
    },
    departments: DEPARTMENTS.map((d) => ({
      key: d.key,
      name: d.name,
      uuid: d.uuid,
      id: departmentIds.get(d.key),
    })),
    chapters: CHAPTERS.map((c) => ({
      key: c.key,
      name: c.name,
      uuid: c.uuid,
      id: chapterIds.get(c.key),
      departmentKey: c.departmentKey,
      departmentId: departmentIds.get(c.departmentKey),
    })),
    election: {
      key: ELECTION.key,
      uuid: ELECTION.uuid,
      id: electionId,
      name: chainElection.name,
      state: STATE_NAMES[Number(chainElection.state)],
      stateCode: Number(chainElection.state),
      ballotCount: Number(chainElection.ballotCount),
      voterCount: Number(chainElection.voterCount),
      totalVotesCast: Number(chainElection.totalVotesCast),
    },
    ballots: ballotsJson,
    voters: votersJson,
    votesSkipped: skipVotes,
    precastVotes,
    results: {
      election: {
        state: STATE_NAMES[Number(chainElection.state)],
        stateCode: Number(chainElection.state),
        totalVotesCast: Number(chainElection.totalVotesCast),
        ballotCount: Number(chainElection.ballotCount),
        voterCount: Number(chainElection.voterCount),
      },
      ballots: resultsBallots,
    },
    transactions,
  };

  const seedFile =
    network.name === "localhost"
      ? path.join(EXPORTS_DIR, "demo-seed.json")
      : path.join(EXPORTS_DIR, `demo-seed.${network.name}.json`);
  fs.mkdirSync(EXPORTS_DIR, { recursive: true });
  fs.writeFileSync(seedFile, `${JSON.stringify(seedExport, null, 2)}\n`, "utf8");

  console.log("");
  console.log("Seed demo completado.");
  console.log(`  Eleccion: ${ELECTION.uuid}`);
  console.log(`  electionId: ${electionId}`);
  console.log(`  Transacciones: ${transactions.length}`);
  console.log(`  Votos precargados: ${precastVotes.length}${skipVotes ? " (omitidos por SEED_SKIP_VOTES)" : ""}`);
  for (const r of resultsBallots) {
    const optionsText = r.options.map((o) => `${o.votes}`).join(" / ");
    console.log(
      `  ${r.ballotKey}: total=${r.totalVotes} blanco=${r.blankVotes} opciones=[${optionsText}]`
    );
  }
  console.log(`  Export: ${path.relative(path.resolve(__dirname, ".."), seedFile)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
