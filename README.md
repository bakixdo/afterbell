# AFTERBELL

**What can I actually get out of this position, and what changed?**

AFTERBELL is position intelligence for Robinhood Chain traders who hold tokens paired with Robinhood Stock Tokens. Paste a token or Uniswap V2 pool address and a position size. Six specialists then identify the market, read the stock reference and the pool, and quote and simulate the exit into USDG. A Verifier cross-checks everything before a brief is written.

It keeps three numbers apart throughout:

| Output | Definition |
|---|---|
| Pair-denominated mark | Token price in its paired Stock Token, from pool reserves at the pinned block |
| USD mark | Size × pair price × the Stock Token's Chainlink market-hours feed (marked stale past its heartbeat) |
| **Estimated net exit** | USDG returned by selling the full size on the best supported route at the pinned block, after swap fees; gas itemized separately |

- Analysis network: **Robinhood Chain mainnet (4663)**, read-only.
- Payment network: **Robinhood Chain testnet (46630)** by default. A local Hardhat chain is supported for development. Mainnet payments are disabled unless `AFTERBELL_ALLOW_MAINNET_PAYMENTS=verified` is set.

## Login and app flow

The landing page, replay, agents, markets and methodology pages are public. Everything under `/app` sits behind login:

- **Dashboard**: live block, your analyses, watches and alerts, quick analyze, the latest specialist timeline and the deepest live markets.
- **Analyze**, **Markets**, **Runs**, **Agents**, and **Watch & alerts** (payments and inbox).

Login uses **Privy**: email, X, Google or a wallet. An embedded wallet is created for users without one. The server verifies Privy's ES256 access token, plus the identity token for linked wallets, against the app's verification key (`src/server/privy.ts`), then issues its own httpOnly session. Watch payments must come from a wallet linked to the account: Privy supplies it through the identity token, or the user links it with a signature.

Setup:

1. Create an app at dashboard.privy.io.
2. Set `NEXT_PUBLIC_PRIVY_APP_ID` and `PRIVY_VERIFICATION_KEY`, the public key from Configuration → App settings.
3. Enable "Return user data in an identity token".
4. Add the site origin to the allowed origins.

Until the App ID is set, `/app` offers a development login with a browser wallet (SIWE), so the app stays usable locally.

## Quick start

Needs Node 22 or newer.

```bash
npm install
cp .env.example .env.local          # defaults work without credentials
npm run db:migrate
npm run dev                         # http://localhost:3000 (pass -p to change)
npm run worker                      # second terminal: watch scheduler + queued runs
```

What works without any credentials:

- The landing page and the **Recorded mainnet replay**, which ships in `data/replays/`.
- Live analysis against the public mainnet RPC. It is rate-limited, so set `ANALYSIS_RPC_URL` for production.
- Deterministic specialists. When Hermes is not configured, runs are labelled as deterministic.

Other commands:

```bash
npm run analyze -- 0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d 10000 [--public]   # CLI run
npm run replay:verify -- data/replays/ripe-nvda-2026-11-15.json --size 10000         # re-derive the replay offline
npm run replay:capture -- --pair <v2-pool> --days 7                                   # record a new replay
npm run hermes:check -- --init --smoke                                                # Hermes profile + MCP smoke test
npm run mcp                                                                           # MCP server on stdio
npm run contracts:compile && npm run contracts:test                                   # Solidity (Hardhat 3)
npm run lint && npm run typecheck && npm test && npm run build
PW_CHROME=<chromium path, optional> npm run e2e                                       # Playwright against a running app
```

## The recorded replay

| | |
|---|---|
| Market | RIPE/NVDA, Uniswap V2 pair [`0x9b8537be…4769d`](https://robinhoodchain.blockscout.com/address/0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d) from the official V2 factory [`0x8bcEaA40…937f`](https://robinhoodchain.blockscout.com/address/0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f) |
| Traded token | RIPE [`0x4d3f37a9…883b`](https://robinhoodchain.blockscout.com/address/0x4d3f37a965b21ab4122e92dd41d2693e742c883b), 18 decimals |
| Paired Stock Token | NVDA [`0xd0601CE1…9EEC`](https://robinhoodchain.blockscout.com/address/0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC), matched by address and chain ID against [api.robinhood.com/rhj/assets](https://api.robinhood.com/rhj/assets) |
| Exit leg | NVDA → USDG via Uniswap V3 0.05% pool [`0xd4EB2120…14a3`](https://robinhoodchain.blockscout.com/address/0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3), factory [`0x1f7d7550…2EfA`](https://robinhoodchain.blockscout.com/address/0x1f7d7550B1b028f7571E69A784071F0205FD2EfA) |
| Quote asset | USDG [`0x5fc5360D…d168`](https://robinhoodchain.blockscout.com/address/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168), 6 decimals ([docs](https://docs.robinhood.com/chain/contracts)) |
| USD reference | Chainlink "Robinhood NVDA / USD" [`0x379EC4f7…9F15`](https://robinhoodchain.blockscout.com/address/0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15) (24/5) and "Robinhood NVDA (24/7)" [`0x321A36e4…3D1F`](https://robinhoodchain.blockscout.com/address/0x321A36e441DfBadA01Aa6f9884F14a344E133D1F) |
| Window | Blocks 109,368,321 → **115,097,564** (2026-11-08 16:36 → 2026-11-15 16:36 UTC), captured 2026-11-15 |
| Contents | 83 Sync, 75 Swap, 7 Mint and 1 Burn logs on the pair; 481 feed rounds; 650 V3 ticks read at the pinned block and rolled back with 2,942 Mint/Burn logs |

What it shows, for 10,000 RIPE:

- **Nov 12, 14:31 UTC:** RIPE was **+2.19% against NVDA** for the week. The same position was marked **−18.49%** in dollars, and selling it would have returned 2,646.66 USDG.
- **Weekend of Nov 14–15:** the NVDA 24/5 feed stopped updating after Friday's close. RIPE fell about 13% against NVDA on Saturday, including [a 2,844 RIPE sell](https://robinhoodchain.blockscout.com/tx/0x374bd6d72fbed0ed05e20911c8fe9ba875e2add304543a1736f6674bec60a2b5).
- **At the pinned block:** the stale mark reads **$2,706.76** while the pool pays **2,404.24 USDG**, 11.18% lower.

How each number is reproduced:

- **Pair-denominated price:** exact reserves from every `Sync` log.
- **USD mark:** Chainlink rounds read with `getRoundData`. Rounds live in contract storage, so no archive node is needed.
- **Historical exit:** V2 leg from exact reserves; V3 leg simulated tick by tick over a tick map rolled back from the pinned block. As proof, **235/235 logged V3 swaps in the capture re-derive exactly**, sqrtPrice and amounts to the wei. At the pinned block, the bigint V3 math equals Uniswap QuoterV2 exactly.

The public RPC has no archive state. The replay therefore uses only logs and contract storage, and exit points it cannot reproduce are shown as unavailable.

## Live analysis

`POST /api/runs` pins `latest − 2`, then runs the specialists:

| Specialist | Role |
|---|---|
| **Pair** | Resolves the address to a pool, confirms it with the factory, and matches the Stock Token by address and chain ID. |
| **Stock** | Reads the Chainlink feeds with freshness against heartbeat, `uiMultiplier()` and `oraclePaused()`, RHJ registry tradability, the RHJ REST bid/ask, and the session interpretation. |
| **Flow** | Reads 24 hours of swap and liquidity logs, with transaction links. |
| **Exit** | Enumerates routes into USDG: pair → stock → USDG through V3 at all fee tiers or V2, and token → WETH → USDG. Quotes each deterministically (V2 math plus QuoterV2), then executes the best route's real pool swaps at the pinned block via `eth_call` with state overrides (`contracts/ExitSimulator.sol` code injected and the input-token balance slot overridden). It is labelled **simulation-verified** only when the output equals the quote exactly. Gas is itemized from measured swap gas, `eth_gasPrice`, the NodeInterface L1 component, and Chainlink ETH/USD. Quotes expire 60 seconds after the pinned block. |
| **Replay** | Builds a live 24-hour reconstruction using the same capture code as the recorded replay. |
| **Verifier** | Runs about 22 checks on identity, provenance, timestamps, simulation status, and arithmetic. It lists accepted claims, inconsistencies, and disclosed gaps, such as a stale feed or a look-alike symbol. |

Runs stream state over SSE (`/api/runs/:id/events`) from a durable event log. Every run persists its tool calls, evidence (content-addressed `ev_…` IDs), claims (`cl_…`), timestamps, and dependencies.

Supported today: Uniswap V2 pools from the official factory with exactly one registered Stock Token. Everything else (V3 or V4 as the traded market, RFQ, propAMM, Lighter, stock/stock pools, USDG or WETH themselves) returns a precise unsupported state.

## Hermes Agent

**Invocation path.** Each specialist runs as its own Hermes process:

```
hermes -p afterbell chat --oneshot -Q --ignore-rules --query-file - --toolsets mcp-afterbell --max-turns 10
```

Each process:

- uses the isolated Hermes profile `afterbell`, whose `config.yaml` registers the AFTERBELL MCP server
- receives a one-time task token and has no other tools
- calls `afterbell_begin_task`, then `afterbell_run_specialist` (the deterministic, read-only data tool), then `afterbell_submit_findings`, where fact notes must cite the task's own evidence IDs

The coordinator starts Pair first, then Stock, Flow, Exit, and Replay in parallel, then the Verifier, passing typed outputs downstream. A seventh Hermes process writes the brief with `afterbell_submit_brief`; every fact sentence must cite verified claim IDs. Timeouts (`HERMES_TASK_TIMEOUT_MS`), retries (`TASK_MAX_ATTEMPTS`), and cancellation (`POST /api/runs/:id/cancel` kills the processes) are enforced.

I chose this over Hermes's in-process `delegate_task` for two reasons. One-shot runs cap delegated children (`oneshot_max_children: 2` by default), and children share the parent's MCP connection, so individual executions can't be attributed.

**The six-agents claim is gated.** `sixHermesExecutions()` returns true only when all of the following hold:

- six specialist tasks ran with executor `hermes`, each in a distinct process with MCP tool calls and Hermes-authored findings
- the run recorded a Hermes version
- that version is not a test double

Otherwise the UI reports the actual count.

**Setup:**

```bash
curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash -s -- --non-interactive --skip-browser --skip-computer-use
hermes profile create afterbell                      # isolated profile: ~/.hermes/profiles/afterbell
npm run hermes:check -- --init                       # registers the afterbell MCP server in that profile
echo "OPENROUTER_API_KEY=..." >> ~/.hermes/profiles/afterbell/.env   # or ANTHROPIC_API_KEY, etc.
hermes -p afterbell mcp test afterbell               # Hermes connects and discovers the 7 tools
```

Verified on this machine: Hermes Agent v0.23.1 is installed, the `afterbell` profile exists, and `hermes -p afterbell mcp test afterbell` connects and discovers all 7 tools. The only missing piece is a model key.

Files:

- `hermes/config.example.yaml` — profile config template
- `.hermes/skills/afterbell/SKILL.md` — project skill for interactive Hermes use (`hermes skills trust`)
- `hermes/prompts/` — specialist and brief prompts

The MCP surface is `afterbell_begin_task`, `afterbell_run_specialist`, `afterbell_submit_findings`, `afterbell_submit_brief`, `afterbell_resolve_market`, `afterbell_exit_quote`, and `afterbell_get_report`. It is read-only on-chain, holds no wallet, and has no access to job or watch management or secrets. The Hermes child environment contains only `PATH`, `HOME`, `HERMES_HOME`, the DB path, RPC settings, and provider keys. Token names, symbols, and tool output are treated as untrusted and sanitized.

## Seven-day watch and the BELL token

`contracts/AfterbellToken.sol` is an OpenZeppelin ERC20 with ERC20Permit and Ownable, plus a capped, retireable testnet faucet. `contracts/WatchRedeemer.sol` is a minimal redeemer: `redeemWithPermit(orderId, packageId, amount, deadline, …)` pulls exactly the package price to the treasury, once per `orderId`, before the deadline.

The flow:

1. **Order.** The server binds a random `bytes32` order ID to the signed-in (SIWE) account and the watch config. The position, size, and threshold stay off-chain. The deadline comes from the payment chain's own clock.
2. **Review.** The UI shows the chain (marked testnet), the token contract, the amount, the redeemer, and the recipient before any signature.
3. **Payment.** The wallet signs one EIP-2612 permit for exactly the price, then sends one transaction. The app never asks for approval on the analyzed asset.
4. **Activation.** `claimPayment` verifies, from the configured chain's receipt: the chain ID, tx status, a `WatchPaid` event from the configured redeemer for this order, the payer equal to the signed-in account, the package, amount, and recipient, a matching BELL `Transfer`, confirmations, and the deadline. It then activates in one SQLite transaction with uniqueness on `payments(tx_hash, chain_id)`, `payments(order_id)`, and `watches(order_id)`. Retries are idempotent; replayed, wrong-network, wrong-payer, reverted, and expired claims are rejected.
5. **Watching.** The seven days start at activation. The worker (`npm run worker`) runs leased jobs from the `jobs` table. Each check re-quotes the stored route deterministically.
6. **Alerts.** A crossing below the floor, or the route failing, inserts an alert deduplicated by `(watch, side, episode)` in the same transaction as the next schedule. It also starts a specialist investigation run, linked from the alert, which runs on Hermes when configured. Alerts land in the in-app inbox; an optional `ALERT_WEBHOOK_URL` webhook is also supported, and the methodology page shows email as not configured.

Who controls what is in [docs/TOKEN.md](docs/TOKEN.md).

## What was verified (2026-11-15)

**Data and analysis**

- **Mainnet pair:** factory `getPair`, registry match, on-chain decimals, last Sync equal to `getReserves()`, and our V3 math equal to QuoterV2 at the pinned block. All 7 capture checks pass, and 235/235 V3 swaps re-derive exactly.
- **Live report:** a full deterministic run on mainnet completes in about 30 seconds. Exit 2,407.50 USDG, **simulation-verified** (real pool swaps executed in `eth_call`), gas about $0.013; Verifier 22/22 with the stale NVDA feed disclosed. The route comparison shows the RIPE/WETH path returns about 7 USDG, which is why it isn't chosen.
- **MCP:** `npm run hermes:check -- --smoke` lists the 7 tools, makes a live chain read, and rejects a forged task token.

**Hermes mode**

- **Plumbing (not Hermes):** with `HERMES_BIN` pointed at the labelled test double in `scripts/test-doubles/hermes-stub.sh` and an isolated DB, the Hermes path ran six distinct processes, each with MCP tool calls, plus a brief submitted and validated over MCP. The app labels such runs "Test-double run (not Hermes)" and does not claim six agents.
- **Real Hermes:** not run. See the next section.

**Payments and watches** (local Hardhat chain 31337, not testnet)

- **Contracts:** 6/6 Hardhat tests cover the happy path, permit, replayed order, expired order, price mismatch, third-party front-running of an order ID, owner-only controls, and the faucet.
- **HTTP E2E:** `scripts/e2e-watch.ts` passed **20/20**: SIWE, nonce replay, other-domain SIWE with a spoofed Host, cross-origin rejection, access control, wrong network, a real permit payment, idempotent re-claim, replayed tx (409), wrong payer, reverted payment, and the expiry deadline.
- **Triggered alert:** at mainnet block 115,119,606, the watched exit quoted 2,406.87 USDG, below a 5,000 USDG floor. The alert fired once; the next two checks stayed below with no duplicate. The worker was killed and restarted, and the pending job resumed. The linked investigation run succeeded.

**Quality gates**

- `npm run lint`, `npm run typecheck`, and `npm run build` are clean.
- Vitest **50/50** covers decimals, secret redaction, returns, V2/V3 math, replay determinism and staleness, payment verification for every failure code, exactly-once activation, owner isolation, Verifier provenance and stale quotes, Hermes brief validation, and secret-free API views.
- Playwright **10/10**:
  - hero canvas, plus a static frame under reduced motion
  - replay keyboard scrubbing, size changes, and evidence links
  - the input-validation and unsupported states
  - a live run where six agents populate and the result is simulation-verified
  - the run-not-found error
  - the full in-browser watch payment with pause and resume
  - the methodology status page
  - no horizontal scroll on mobile, and the exit shown first

## Security review

An independent review (2026-11-15) found no way to activate a watch without paying, or to activate twice. Its findings were fixed:

- **Sign-in:** SIWE verifies against the configured `APP_ORIGIN` (domain and URI), never the request's `Host` header. Sign-in is disabled in production until `APP_ORIGIN` is set.
- **Secrets in errors:** RPC errors are redacted everywhere they are stored, streamed, shown or put into a prompt, so provider keys in RPC URLs never leak (`src/lib/redact.ts`).
- **Rate limits:** `X-Forwarded-For` is trusted only for `TRUSTED_PROXY_HOPS` proxies. There is a per-owner rate limit and one active run per owner. Hermes (paid) runs require sign-in unless `HERMES_ALLOW_ANONYMOUS=1`.
- **Payment front-running:** on-chain payment state is keyed by `(orderId, payer)`, so paying someone else's order ID can't block them.
- **Duplicate runs:** a run is claimed atomically before any slow work, so two executors can't run it twice.
- **Concurrent claims:** a race on the same order returns the idempotent response instead of an error.
- **Replay endpoints:** captures are parsed once and reused, and new replay sizes are rate-limited.
- **Hermes environment:** the version check runs with a minimal environment, like the specialist processes.
- **Accepted owner trust (testnet):** the contract owner can change the price or treasury; see [docs/TOKEN.md](docs/TOKEN.md).

## Not done yet: credentials and integrations needed

1. **Hermes Agent run.** Install the Hermes CLI and add a provider key in `var/hermes-home/.env`. Until then every run is labelled deterministic, and the six-agents claim is not shown.
2. **Testnet payment.** Deploying to Robinhood Chain testnet needs a funded throwaway key: `PAYMENT_NETWORK=robinhood-testnet DEPLOYER_PRIVATE_KEY=0x… npm run contracts:deploy:testnet`. The faucet at faucet.testnet.chain.robinhood.com needs a human. This writes `data/deployments/robinhood-testnet.json`; then rerun `scripts/e2e-watch.ts` with `PAYER_KEY` and `OTHER_KEY` (both funded with testnet ETH). The flow is verified only on the local chain so far.
3. **Production RPC:** an archive-capable provider (e.g. Alchemy) as `ANALYSIS_RPC_URL`, for capacity, deeper replays, and historical `eth_call`.
4. **Mainnet payments:** a mainnet token decision, an audit, deployer key management (a multisig owner), and `AFTERBELL_ALLOW_MAINNET_PAYMENTS=verified`.
5. **Delivery channels beyond the inbox:** email is not implemented, and the webhook is operator-level.
6. **Scaling:** SQLite plus one worker is durable but single-node. Move to Postgres and a distributed lock for multiple instances. Rate limits are in-process.
7. **Not integrated:** RFQ venues (0x, 1inch, LiFi), the Rialto propAMM, Lighter, and Uniswap V4 pools as the traded market. Shielded ZEC payments are a possible later rail and are not shown in the product as available.
