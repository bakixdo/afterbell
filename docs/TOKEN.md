# AFTERBELL (BELL) token and watch payments

Status: **testnet only**. Nothing here is deployed to mainnet. The app refuses mainnet payments unless `AFTERBELL_ALLOW_MAINNET_PAYMENTS=verified` is set.

## Contracts

| Contract | Source | Built on |
|---|---|---|
| `AfterbellToken` (BELL, 18 decimals) | `contracts/AfterbellToken.sol` | OpenZeppelin 5.7 `ERC20`, `ERC20Permit`, `Ownable` |
| `WatchRedeemer` | `contracts/WatchRedeemer.sol` | OpenZeppelin `SafeERC20`, `Ownable`, `IERC20Permit` |
| `ExitSimulator` | `contracts/ExitSimulator.sol` | Never deployed; injected only via `eth_call` state overrides for read-only exit simulation |

## Who controls what

| Power | Holder | How to change |
|---|---|---|
| BELL issuance (`mint`) | Token `owner()`, the deployer key | `transferOwnership` (use a multisig before any real deployment) |
| Testnet faucet (100 BELL per address per 24 h) | Token owner can toggle it; `retireFaucet()` disables it permanently | `setFaucetEnabled`, `retireFaucet` |
| Watch pricing (`packagePrice[packageId]`) | Redeemer `owner()`, the deployer key | `setPackagePrice` (0 = not for sale) |
| Payment recipient (`treasury`) | Redeemer owner | `setTreasury` |
| Server-side price and addresses | Operator env: `WATCH_PACKAGE_PRICE`, `AFTERBELL_TOKEN_ADDRESS`, `WATCH_REDEEMER_ADDRESS`, `WATCH_TREASURY_ADDRESS`; defaults come from `data/deployments/<network>.json` | Edit env / redeploy |

The redeemer enforces `price == amount`, so a price change on-chain makes stale orders revert with `PriceMismatch` instead of overcharging.

## Payment binding

- **Order ID:** a random 32 bytes created by the server. The server stores the owner (the SIWE address), package, amount, token, redeemer, recipient, chain ID, deadline, and the private watch config. Only the opaque order ID goes on-chain.
- **Paying:** `redeemWithPermit` permits exactly the amount to the redeemer and transfers it to the treasury once per (order ID, payer) pair, before the deadline. A third party paying someone else's order ID cannot block them. The `permit` call is wrapped in try/catch, so a front-run permit cannot block payment either.
- **Owner trust:** the owner can change the price (pending orders then revert with `PriceMismatch`; no funds move) and the treasury. A payment sent after a treasury change goes to the new treasury, and the server rejects it as `RECIPIENT_MISMATCH`. Before any real deployment, use a multisig owner and announce changes.
- **Activating:** the server verifies the receipt on the configured chain and activates exactly once. See `src/lib/payments/verify.ts` and `src/server/watches.ts`.

## Deploying to Robinhood Chain testnet

```bash
PAYMENT_NETWORK=robinhood-testnet \
PAYMENT_RPC_URL=https://rpc.testnet.chain.robinhood.com \
DEPLOYER_PRIVATE_KEY=0x<throwaway, funded with testnet ETH> \
TREASURY_ADDRESS=0x<optional> \
npm run contracts:deploy:testnet
```

This writes `data/deployments/robinhood-testnet.json` with the addresses, the owner, and the deploy transaction hashes. Inspect them at https://explorer.testnet.chain.robinhood.com.
