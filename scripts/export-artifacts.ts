/** Export ABI + bytecode for the app (committed so the app runs without a Solidity toolchain). */
import { readFileSync, writeFileSync } from "node:fs";
const out: Record<string, { abi: unknown; bytecode: string; deployedBytecode: string }> = {};
for (const name of ["AfterbellToken", "WatchRedeemer", "ExitSimulator"]) {
  const a = JSON.parse(readFileSync(`artifacts/contracts/${name}.sol/${name}.json`, "utf8"));
  out[name] = { abi: a.abi, bytecode: a.bytecode, deployedBytecode: a.deployedBytecode };
}
writeFileSync("src/lib/contracts/artifacts.json", JSON.stringify(out, null, 1));
console.log("exported", Object.keys(out).join(", "));
