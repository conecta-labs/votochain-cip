const path = require("path");
const hre = require("hardhat");
const { exportAbis } = require("./lib/export-abis");

async function main() {
  await hre.run("compile");
  const written = await exportAbis(hre);
  for (const item of written) {
    const rel = path.relative(path.resolve(__dirname, ".."), item.target);
    console.log(
      `ABI exportado: ${rel} (${item.abiEntries} entradas, bytecode desplegado ${item.deployedBytecodeBytes} bytes)`
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
