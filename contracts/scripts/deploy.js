const path = require("path");
const hre = require("hardhat");
const { ethers, network } = hre;
const { ABI_VERSION, exportAbis, writeDeploymentManifest } = require("./lib/export-abis");

const LOCAL_NETWORKS = new Set(["localhost", "hardhat", "127.0.0.1"]);
const TESTNET_CONFIRMATION = "I_UNDERSTAND_DEPLOY_TO_TESTNET";

function resolveAddress(value, fallback, envName) {
  if (!value) return fallback;
  if (!ethers.isAddress(value)) {
    throw new Error(`${envName} no es una direccion EVM valida: ${value}`);
  }
  return ethers.getAddress(value);
}

async function main() {
  const isLocal = LOCAL_NETWORKS.has(network.name);
  if (!isLocal && process.env.CONFIRM_TESTNET_DEPLOY !== TESTNET_CONFIRMATION) {
    throw new Error(
      `Despliegue a red externa bloqueado. Define CONFIRM_TESTNET_DEPLOY=${TESTNET_CONFIRMATION} ` +
        "solo si el propietario autorizo el despliegue a la testnet."
    );
  }
  if (network.name === "testnet") {
    if (!process.env.TESTNET_RPC_URL || !process.env.TESTNET_DEPLOYER_PRIVATE_KEY) {
      throw new Error("Faltan TESTNET_RPC_URL y/o TESTNET_DEPLOYER_PRIVATE_KEY en contracts/.env");
    }
  }

  const signers = await ethers.getSigners();
  if (signers.length === 0) throw new Error("No hay cuentas firmantes configuradas para la red");
  const deployer = signers[0];

  const adminElectoral = resolveAddress(
    process.env.ADMIN_ELECTORAL_ADDRESS,
    deployer.address,
    "ADMIN_ELECTORAL_ADDRESS"
  );
  const credentialIssuer = resolveAddress(
    process.env.CREDENTIAL_ISSUER_ADDRESS,
    deployer.address,
    "CREDENTIAL_ISSUER_ADDRESS"
  );

  console.log(`Red: ${network.name} | Desplegador: ${deployer.address}`);
  if (!isLocal) {
    console.log(`ADMIN_ELECTORAL_ROLE -> ${adminElectoral}`);
    console.log(`CREDENTIAL_ISSUER_ROLE -> ${credentialIssuer}`);
  }

  // 1) Credencial SBT (ERC-721 + ERC-5192)
  const Credential = await ethers.getContractFactory("VotoChainCredential", deployer);
  const credential = await Credential.deploy();
  await credential.waitForDeployment();
  const credReceipt = await credential.deploymentTransaction().wait();
  const credentialAddress = await credential.getAddress();

  // 2) Proceso electoral
  const Election = await ethers.getContractFactory("VotoChainElection", deployer);
  const election = await Election.deploy(credentialAddress);
  await election.waitForDeployment();
  const electionReceipt = await election.deploymentTransaction().wait();
  const electionAddress = await election.getAddress();

  // 3) Roles
  const minterRole = await credential.MINTER_ROLE();
  const adminRole = await election.ADMIN_ELECTORAL_ROLE();
  const issuerRole = await election.CREDENTIAL_ISSUER_ROLE();
  const setupTransactions = [];

  async function sendAndTrack(label, promise) {
    const tx = await promise;
    const receipt = await tx.wait();
    setupTransactions.push({ step: label, hash: receipt.hash, blockNumber: receipt.blockNumber });
    return receipt;
  }

  // El contrato electoral es el unico minter autorizado del SBT.
  await sendAndTrack(
    "VotoChainCredential.grantRole(MINTER_ROLE, VotoChainElection)",
    credential.grantRole(minterRole, electionAddress)
  );

  if (!(await election.hasRole(adminRole, adminElectoral))) {
    await sendAndTrack(
      `VotoChainElection.grantRole(ADMIN_ELECTORAL_ROLE, ${adminElectoral})`,
      election.grantRole(adminRole, adminElectoral)
    );
  }
  if (!(await election.hasRole(issuerRole, credentialIssuer))) {
    await sendAndTrack(
      `VotoChainElection.grantRole(CREDENTIAL_ISSUER_ROLE, ${credentialIssuer})`,
      election.grantRole(issuerRole, credentialIssuer)
    );
  }

  // 4) ABI y manifiesto
  await hre.run("compile");
  await exportAbis(hre);

  const net = await ethers.provider.getNetwork();
  const manifest = {
    abiVersion: ABI_VERSION,
    network: network.name,
    chainId: Number(net.chainId),
    rpcUrl: network.config.url || "http://127.0.0.1:8545",
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    contracts: {
      VotoChainCredential: {
        address: credentialAddress,
        deploymentBlock: credReceipt.blockNumber,
        transactionHash: credReceipt.hash,
      },
      VotoChainElection: {
        address: electionAddress,
        deploymentBlock: electionReceipt.blockNumber,
        transactionHash: electionReceipt.hash,
      },
    },
    roles: {
      DEFAULT_ADMIN_ROLE: ethers.ZeroHash,
      ADMIN_ELECTORAL_ROLE: adminRole,
      CREDENTIAL_ISSUER_ROLE: issuerRole,
      MINTER_ROLE: minterRole,
    },
    roleHolders: {
      defaultAdmin: deployer.address,
      adminElectoral,
      credentialIssuer,
      credentialMinter: electionAddress,
    },
    setupTransactions,
  };

  const manifestPath = writeDeploymentManifest(network.name, manifest);
  const relManifest = path.relative(path.resolve(__dirname, ".."), manifestPath);

  console.log("");
  console.log("Despliegue completado:");
  console.log(`  VotoChainCredential: ${credentialAddress} (bloque ${credReceipt.blockNumber})`);
  console.log(`  VotoChainElection:   ${electionAddress} (bloque ${electionReceipt.blockNumber})`);
  console.log(`  chainId:             ${Number(net.chainId)}`);
  console.log(`  Manifiesto:          ${relManifest}`);
  if (network.name === "hardhat") {
    console.log(
      "  AVISO: red 'hardhat' en memoria; el despliegue no persiste. Para demo local usa --network localhost."
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
