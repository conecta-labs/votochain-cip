const fs = require("fs");
const path = require("path");

const CONTRACTS_ROOT = path.resolve(__dirname, "..", "..");
const EXPORTS_DIR = path.join(CONTRACTS_ROOT, "exports");
const ABI_DIR = path.join(EXPORTS_DIR, "abi");
const DEPLOYMENTS_DIR = path.join(EXPORTS_DIR, "deployments");

const ABI_VERSION = "1.0.0";
const CONTRACT_NAMES = ["VotoChainCredential", "VotoChainElection"];

/**
 * Exporta los ABI a contracts/exports/abi/<Contrato>.json con formato tipo artefacto:
 *   { contractName, sourceName, abiVersion, compiler, evmVersion, abi, bytecode, deployedBytecode }
 * Los consumidores usan `archivo.abi` (compatible con ethers.Interface y con el backend FastAPI).
 */
async function exportAbis(hre) {
  fs.mkdirSync(ABI_DIR, { recursive: true });
  const written = [];
  for (const name of CONTRACT_NAMES) {
    const artifact = await hre.artifacts.readArtifact(name);
    const payload = {
      contractName: artifact.contractName,
      sourceName: artifact.sourceName,
      abiVersion: ABI_VERSION,
      compiler: "0.8.28",
      evmVersion: "cancun",
      abi: artifact.abi,
      bytecode: artifact.bytecode,
      deployedBytecode: artifact.deployedBytecode,
    };
    const target = path.join(ABI_DIR, `${name}.json`);
    fs.writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    written.push({
      name,
      target,
      abiEntries: artifact.abi.length,
      deployedBytecodeBytes: Math.max(0, (artifact.deployedBytecode.length - 2) / 2),
    });
  }
  return written;
}

function writeDeploymentManifest(networkName, manifest) {
  fs.mkdirSync(DEPLOYMENTS_DIR, { recursive: true });
  const fileName = networkName === "localhost" ? "localhost.json" : `${networkName}.json`;
  const target = path.join(DEPLOYMENTS_DIR, fileName);
  fs.writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return target;
}

module.exports = {
  CONTRACTS_ROOT,
  EXPORTS_DIR,
  ABI_DIR,
  DEPLOYMENTS_DIR,
  ABI_VERSION,
  CONTRACT_NAMES,
  exportAbis,
  writeDeploymentManifest,
};
