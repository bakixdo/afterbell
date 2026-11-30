// Run a deploy shell script under Node for launchd.
// macOS privacy protection (TCC) blocks /bin/bash started by launchd from reading ~/Desktop, but Node
// already has that permission here; a child process inherits it from Node.
//   node deploy/mac/run.mjs deploy/mac/tunnel.sh
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const script = process.argv[2];
if (!script) { console.error("usage: node deploy/mac/run.mjs <script.sh>"); process.exit(2); }
const child = spawn("/bin/bash", [path.resolve(appDir, script), ...process.argv.slice(3)], { cwd: appDir, stdio: "inherit", env: process.env });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
