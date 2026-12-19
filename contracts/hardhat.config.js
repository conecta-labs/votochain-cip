require("dotenv").config();
require("@nomicfoundation/hardhat-toolbox");

const TESTNET_CHAIN_ID = Number(process.env.TESTNET_CHAIN_ID || "11155111");
const TESTNET_RPC_URL = process.env.TESTNET_RPC_URL || "";
const TESTNET_DEPLOYER_PRIVATE_KEY = process.env.TESTNET_DEPLOYER_PRIVATE_KEY || "";

/** @type {import('hardhat/config').HardhatUserConfig} */
module.exports = {
  solidity: {
    version: "0.8.28",
    settings: {
      // OpenZeppelin 5.7 usa MCOPY (EVM Cancun) en utilidades de strings importadas por ERC721.
      evmVersion: "cancun",
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      chainId: 31337,
    },
    testnet: {
      url: TESTNET_RPC_URL || "http://127.0.0.1:8545",
      chainId: TESTNET_CHAIN_ID,
      accounts: TESTNET_DEPLOYER_PRIVATE_KEY ? [TESTNET_DEPLOYER_PRIVATE_KEY] : [],
    },
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  mocha: {
    timeout: 120000,
  },
};
