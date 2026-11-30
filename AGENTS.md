<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## AFTERBELL conventions

- Token amounts are bigint base units end to end (`src/lib/math/units.ts`). Floats only for charts and display.
- Pricing, routing and arithmetic are deterministic code in `src/lib/venues`, `src/lib/replay` and `src/lib/agents/specialists.ts`. Agents never compute numbers.
- Every factual claim cites evidence (`makeEvidence`). Match assets by contract address and chain ID, never by symbol.
- Analysis reads chain 4663 only. Payments live on a separate network (`PAYMENT_NETWORK`). Keep both explicit in the UI.
- Never claim "six agents ran" unless `sixHermesExecutions(runId).ok`.
- Tests: `npm test` (vitest), `npm run contracts:test`, `npm run e2e` (needs a running app), `scripts/e2e-watch.ts` (needs a payment chain).
