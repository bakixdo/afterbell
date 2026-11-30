/**
 * Load .env, .env.local, .env.[mode](.local) the same way `next dev` / `next start` do,
 * so the worker and CLI scripts see the app's configuration (DB path, payment network, keys).
 * Import this FIRST — ES modules evaluate imports in order, and several modules read
 * process.env at import time. Variables already set in the shell win.
 */
import { createRequire } from "node:module";

// @next/env is CommonJS; require it so this works from both ESM (worker) and CJS (tsx -e) entry points.
const { loadEnvConfig } = createRequire(import.meta.url)("@next/env") as typeof import("@next/env");

// An empty value means "not set": launchers like the Hermes gateway expand a missing
// ${AFTERBELL_DB_PATH} to "", which would otherwise shadow the value in .env.local.
for (const [k, v] of Object.entries(process.env)) if (v === "") delete process.env[k];

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
