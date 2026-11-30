import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin],
  solidity: {
    profiles: {
      default: { version: "0.8.28", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } },
    },
  },
  paths: { sources: "./contracts", tests: { nodejs: "./test" } },
  networks: {
    hardhatLocal: { type: "edr-simulated", chainType: "l1" },
  },
});
