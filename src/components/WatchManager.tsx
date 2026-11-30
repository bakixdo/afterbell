"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { createPublicClient, createWalletClient, custom, formatUnits, http, parseAbi, parseSignature, toHex, type Address, type EIP1193Provider, type Hex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { addrUrl, ago, short, usdg, utc } from "@/lib/format";
import { useWallet } from "./app/wallet";

interface PayCfg { chainId: number; networkName: string; networkKey: string; isTestnet: boolean; explorer: string; walletRpcUrl: string; token: string | null; tokenSymbol: string; tokenDecimals: number; permitName: string; permitVersion: string; faucet: boolean; redeemer: string | null; treasury: string | null; packageId: string; price: string; priceBase: string; confirmations: number; cadenceSec: number; watchDays: number; configured: boolean; missing: string[]; deployedBy: string | null }
interface Prepared { config: { market: { pair: string; traded: { symbol: string }; stock: { symbol: string } }; size: string; thresholdUsdg: string; routeLabel: string; route: { legs: { venue: string; pool: string; feePips: number }[] }; quoteAtSetup: { block: number; usdgOut: string } }; payment: PayCfg }
interface Order { orderId: Hex; watchId: string; deadline: number; payment: { chainId: number; network: string; isTestnet: boolean; token: Address; tokenSymbol: string; tokenDecimals: number; permitName: string; permitVersion: string; redeemer: Address; recipient: Address; packageId: string; amount: string; amountDisplay: string; deadline: number } }

const tokenAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function nonces(address) view returns (uint256)",
  "function claimTestTokens()",
  "function faucetEnabled() view returns (bool)",
]);
const redeemerAbi = parseAbi(["function redeemWithPermit(bytes32 orderId, uint256 packageId, uint256 amount, uint256 deadline, uint256 permitDeadline, uint8 v, bytes32 r, bytes32 s)"]);


async function fetchState() {
  const [cfg, m] = await Promise.all([fetch("/api/watch/config").then((r) => r.json()), fetch("/api/auth/me").then((r) => r.json())]);
  let list = null;
  if (m.session) {
    const r = await fetch("/api/watch");
    if (r.ok) list = await r.json();
  }
  return { cfg: cfg as PayCfg, me: (m.session?.address ?? null) as string | null, wallets: (m.session?.wallets ?? []) as string[], list: list as { watches: Record<string, unknown>[]; alerts: Record<string, unknown>[] } | null };
}

const REVERTS: Record<string, string> = {
  OrderExpired: "This order expired before the payment landed. Review the watch again to get a fresh order; no funds were taken.",
  OrderAlreadyPaid: "This order is already paid.",
  PriceMismatch: "The watch price changed. Review the watch again; no funds were taken.",
  PackageUnavailable: "This watch package is not on sale right now.",
  FaucetCooldown: "You already claimed test BELL in the last 24 hours.",
  FaucetDisabled: "The test BELL faucet is turned off.",
  ERC20InsufficientBalance: "Not enough of the payment token in this wallet.",
};
function friendly(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  for (const [k, v] of Object.entries(REVERTS)) if (m.includes(k)) return v;
  if (/User rejected|denied/i.test(m)) return "You declined the request in your wallet. Nothing was signed or sent.";
  return m.split("\n")[0].slice(0, 240);
}

const explorerFor = (cfg: PayCfg | null) => cfg?.explorer || "";

export function WatchManager() {
  const [cfg, setCfg] = useState<PayCfg | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [linked, setLinked] = useState<string[]>([]);
  const wallet = useWallet();
  const account = (wallet.address as Address | null) ?? null;
  const [walletChain, setWalletChain] = useState<number | null>(null);
  const [form, setForm] = useState({ address: "0x9b8537be0fd5cf9b2ad495c5a85130d5bae4769d", size: "10000", thresholdUsdg: "800" });
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);
  const [tx, setTx] = useState<Hex | null>(null);
  const [bal, setBal] = useState<bigint | null>(null);
  const [list, setList] = useState<{ watches: Record<string, unknown>[]; alerts: Record<string, unknown>[] } | null>(null);

  const apply = useCallback((s: Awaited<ReturnType<typeof fetchState>>) => {
    setCfg(s.cfg);
    setMe(s.me);
    setLinked(s.wallets);
    setList(s.list);
  }, []);
  const refresh = useCallback(() => fetchState().then(apply), [apply]);
  useEffect(() => { fetchState().then(apply); }, [apply]);
  useEffect(() => {
    if (!me) return;
    const t = setInterval(() => fetch("/api/watch").then((r) => (r.ok ? r.json() : null)).then((j) => j && setList(j)), 15_000);
    return () => clearInterval(t);
  }, [me]);

  const providerFor = (addr?: string | null) => wallet.getProvider(addr ?? account);

  async function connect() {
    try {
      setMsg(null);
      const a = await wallet.connect();
      const eth = await providerFor(a);
      setWalletChain(Number(await eth.request({ method: "eth_chainId" })));
      return (a as Address | null) ?? null;
    } catch (e) {
      setMsg({ kind: "err", text: friendly(e) });
      return null;
    }
  }

  /** Prove the active wallet belongs to this account (only needed when Privy did not provide it). */
  async function linkWallet() {
    try {
      const a = account ?? (await connect());
      if (!a || !cfg) return;
      setStep("Sign the message to link this wallet to your account…");
      const { nonce } = await fetch("/api/auth/nonce").then((r) => r.json());
      const message = createSiweMessage({ domain: location.host, address: a, statement: "Link this wallet to my AFTERBELL account. This does not move funds.", uri: location.origin, version: "1", chainId: cfg.chainId, nonce, issuedAt: new Date() });
      const signature = (await (await providerFor(a)).request({ method: "personal_sign", params: [toHex(message), a] })) as Hex;
      const r = await fetch("/api/auth/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, signature }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setMsg({ kind: "ok", text: `Wallet ${short(a, 4)} linked.` });
      await refresh();
    } catch (e) {
      setMsg({ kind: "err", text: friendly(e) });
    } finally {
      setStep(null);
    }
  }

  async function review(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null); setPrep(null); setOrder(null); setTx(null);
    setStep("Resolving the market and quoting the route…");
    try {
      const r = await fetch("/api/watch/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(form) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setPrep(j);
    } catch (e2) {
      setMsg({ kind: "err", text: (e2 as Error).message });
    } finally {
      setStep(null);
    }
  }

  async function ensureChain(chainId: number) {
    const eth = await providerFor(account);
    const current = Number(await eth.request({ method: "eth_chainId" }));
    setWalletChain(current);
    if (current === chainId) return;
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${chainId.toString(16)}` }] });
    } catch (e) {
      if ((e as { code?: number }).code === 4902 && cfg) {
        await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: `0x${chainId.toString(16)}`, chainName: cfg.networkName, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: [cfg.walletRpcUrl], blockExplorerUrls: cfg.explorer ? [cfg.explorer] : undefined }] });
      } else throw e;
    }
    const after = Number(await eth.request({ method: "eth_chainId" }));
    setWalletChain(after);
    if (after !== chainId) throw new Error(`Your wallet is on chain ${after}. Switch it to ${cfg?.networkName} (${chainId}) to pay.`);
  }

  async function readBalance(token: Address, a: Address, chainId: number) {
    const c = createPublicClient({ transport: custom(await providerFor(a)) });
    if (Number(await c.getChainId()) !== chainId) return null;
    const b = await c.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [a] });
    setBal(b);
    return b;
  }

  async function createOrderAndPay() {
    if (!prep || !me) return;
    setMsg(null);
    try {
      setStep("Creating your order…");
      const r = await fetch("/api/watch/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...form, payer: account }) });
      const o = (await r.json()) as Order & { error?: string };
      if (!r.ok) throw new Error(o.error);
      setOrder(o);
      await pay(o);
    } catch (e) {
      setMsg({ kind: "err", text: (e as Error).message });
      setStep(null);
    }
  }

  async function pay(o: Order) {
    try {
      const a = account ?? (await connect());
      if (!a) return;
      if (!linked.includes(a.toLowerCase())) throw new Error(`Wallet ${short(a, 4)} is not linked to your account yet. Use "Link wallet" first.`);
      setStep(`Switching wallet to ${o.payment.network} (${o.payment.chainId})…`);
      await ensureChain(o.payment.chainId);
      const b = await readBalance(o.payment.token, a, o.payment.chainId);
      if (b !== null && b < BigInt(o.payment.amount)) throw new Error(`You hold ${formatUnits(b, o.payment.tokenDecimals)} ${o.payment.tokenSymbol}; this watch costs ${o.payment.amountDisplay} ${o.payment.tokenSymbol}.${cfg?.faucet ? ` Use "Get test ${o.payment.tokenSymbol}" first.` : ""}`);
      const eth = await providerFor(a);
      const wc = createWalletClient({ account: a, transport: custom(eth) });
      const pub = createPublicClient({ transport: custom(eth) });
      const nonce = await pub.readContract({ address: o.payment.token, abi: tokenAbi, functionName: "nonces", args: [a] });
      setStep(`Sign the permit: it lets the watch contract take exactly ${o.payment.amountDisplay} ${o.payment.tokenSymbol}, once.`);
      const sig = await wc.signTypedData({
        account: a,
        domain: { name: o.payment.permitName, version: o.payment.permitVersion, chainId: o.payment.chainId, verifyingContract: o.payment.token },
        types: { Permit: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] },
        primaryType: "Permit",
        message: { owner: a, spender: o.payment.redeemer, value: BigInt(o.payment.amount), nonce, deadline: BigInt(o.deadline) },
      });
      const { v, r: rr, s } = parseSignature(sig);
      setStep("Confirm the payment transaction in your wallet…");
      const chain = { id: o.payment.chainId, name: o.payment.network, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [] as string[] } } };
      const hash = await wc.writeContract({ chain, address: o.payment.redeemer, abi: redeemerAbi, functionName: "redeemWithPermit", args: [o.orderId, BigInt(o.payment.packageId), BigInt(o.payment.amount), BigInt(o.deadline), BigInt(o.deadline), Number(v), rr, s] });
      setTx(hash);
      await claim(o, hash);
    } catch (e) {
      setMsg({ kind: "err", text: friendly(e) });
      setStep(null);
    }
  }

  async function claim(o: Order, hash: Hex) {
    setStep("Waiting for confirmations; the server verifies the payment on-chain…");
    const started = Date.now();
    while (Date.now() - started < 180_000) {
      const r = await fetch("/api/watch/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orderId: o.orderId, txHash: hash, chainId: walletChain ?? o.payment.chainId }) });
      const j = await r.json();
      if (r.ok && r.status === 200) {
        setMsg({ kind: "ok", text: j.alreadyActive ? "This payment was already verified; your watch is active." : "Payment verified. Your seven-day watch is active." });
        setStep(null); setPrep(null); setOrder(null);
        refresh();
        return;
      }
      if (r.status !== 202) {
        setMsg({ kind: "err", text: j.error || "Payment could not be verified." });
        setStep(null);
        return;
      }
      setStep(`Verifying: ${j.error}`);
      await new Promise((res) => setTimeout(res, 3000));
    }
    setMsg({ kind: "info", text: "Still waiting for confirmations. You can retry verification from the order below." });
    setStep(null);
  }

  async function faucet() {
    if (!cfg?.token) return;
    try {
      const a = account ?? (await connect());
      if (!a) return;
      await ensureChain(cfg.chainId);
      setStep("Confirm the test-token claim in your wallet…");
      const eth = await providerFor(a);
      const wc = createWalletClient({ account: a, transport: custom(eth) });
      const chain = { id: cfg.chainId, name: cfg.networkName, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [] as string[] } } };
      const hash = await wc.writeContract({ chain, address: cfg.token as Address, abi: tokenAbi, functionName: "claimTestTokens" });
      setStep("Waiting for the claim to confirm…");
      await createPublicClient({ transport: custom(eth) }).waitForTransactionReceipt({ hash });
      await readBalance(cfg.token as Address, a, cfg.chainId);
      setMsg({ kind: "ok", text: "Received 100 test BELL." });
    } catch (e) {
      setMsg({ kind: "err", text: friendly(e) });
    } finally {
      setStep(null);
    }
  }

  async function act(id: string, action: "pause" | "resume") {
    const r = await fetch(`/api/watch/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    const j = await r.json();
    if (!r.ok) setMsg({ kind: "err", text: j.error });
    refresh();
  }
  async function read(id: string) {
    await fetch(`/api/alerts/${id}/read`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    refresh();
  }

  const exp = explorerFor(cfg);
  void http;

  return (
    <div className="ws">
      <h1>Seven-day position watch</h1>
      <p className="silver" style={{ margin: 0, maxWidth: "64ch" }}>AFTERBELL re-quotes your exit on a fixed cadence and alerts you when it falls below your floor. Market data comes from Robinhood Chain mainnet. Payment happens on a separate network, shown below.</p>

      {cfg && (
        <div className={`notice ${cfg.isTestnet ? "warn" : ""}`} role="note">
          <strong>Payment network: {cfg.networkName} (chain {cfg.chainId}){cfg.networkKey === "local" ? "" : cfg.isTestnet ? ", testnet" : ""}.</strong>{" "}
          {cfg.configured ? <>Price {cfg.price} {cfg.tokenSymbol} per watch. Token <a className="addr" href={exp ? addrUrl(cfg.token!, exp) : undefined}>{short(cfg.token!, 6)}</a>, recipient <a className="addr" href={exp ? addrUrl(cfg.treasury!, exp) : undefined}>{short(cfg.treasury!, 6)}</a>.</> : <>Payments are not configured on this server (missing {cfg.missing.join(", ")}). You can still sign in and review a watch.</>}
          {cfg.networkKey === "local" && <> This server is configured for a local development chain, not Robinhood testnet.</>}
        </div>
      )}

      {msg && <div className={`notice ${msg.kind === "err" ? "bad" : ""}`} role={msg.kind === "err" ? "alert" : "status"}>{msg.text}</div>}
      {step && <div className="notice" role="status" aria-live="polite"><span className="status-dot running" aria-hidden="true" />{step}</div>}

      {!me ? (
        <div className="skeleton" style={{ height: 120 }} aria-label="Loading your account" />
      ) : (
        <>
          <section className="panel panel-b" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }} aria-label="Payment wallet">
            <span className="agent-ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="6" width="18" height="13" rx="2.5" /><path d="M16 12.5h2" /><path d="M3 9.5h18" /></svg></span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 500 }}>{account ? <>Paying from <span className="addr">{short(account, 6)}</span></> : "No wallet connected yet"}</div>
              <div className="dim" style={{ fontSize: 13 }}>
                {account ? (linked.includes(account.toLowerCase()) ? "Linked to your account" : "Not linked to your account yet") : "Connect a wallet to pay for a watch."}
                {walletChain !== null && cfg ? ` · wallet on chain ${walletChain}` : ""}{bal !== null && cfg ? ` · ${Number(formatUnits(bal, cfg.tokenDecimals)).toFixed(2)} ${cfg.tokenSymbol}` : ""}
              </div>
            </div>
            {!account && <button className="pill solid sm" onClick={connect} disabled={!!step}>Connect wallet</button>}
            {account && !linked.includes(account.toLowerCase()) && <button className="pill solid sm" onClick={linkWallet} disabled={!!step}>Link wallet</button>}
            {cfg?.faucet && cfg.configured && account && <button className="pill sm" onClick={faucet} disabled={!!step}>Get test {cfg.tokenSymbol}</button>}
          </section>

          <form onSubmit={review} className="panel panel-b" style={{ display: "grid", gap: 14 }} aria-labelledby="new-watch-h">
            <h2 id="new-watch-h" style={{ margin: 0, fontSize: 18, fontWeight: 500 }}>New watch</h2>
            <div className="form-grid" style={{ gridTemplateColumns: "2fr 1fr 1fr auto" }}>
              <div className="field"><label htmlFor="w-address">Token or pool address</label><input id="w-address" className="mono" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
              <div className="field"><label htmlFor="w-size">Position size</label><input id="w-size" className="mono" inputMode="decimal" value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })} /></div>
              <div className="field"><label htmlFor="w-th">Alert below (USDG)</label><input id="w-th" className="mono" inputMode="decimal" value={form.thresholdUsdg} onChange={(e) => setForm({ ...form, thresholdUsdg: e.target.value })} /></div>
              <button className="btn" type="submit" disabled={!!step} style={{ marginBottom: 0 }}>Review watch</button>
            </div>
          </form>

          {prep && (
            <section className="panel" aria-labelledby="review-h">
              <div className="panel-h"><h2 id="review-h">Review before paying</h2></div>
              <div className="panel-b" style={{ display: "grid", gap: 16 }}>
                <p style={{ margin: 0 }}>Alert me when selling <strong className="num">{prep.config.size} {prep.config.market.traded.symbol}</strong> would return less than <strong className="num">{prep.config.thresholdUsdg} USDG</strong>.</p>
                <dl className="kv">
                  <dt>Route checked</dt><dd>{prep.config.routeLabel}</dd>
                  <dt>Estimate now</dt><dd className="num">{usdg(prep.config.quoteAtSetup.usdgOut)} USDG at mainnet block {prep.config.quoteAtSetup.block.toLocaleString("en-US")}{BigInt(prep.config.quoteAtSetup.usdgOut) < BigInt(Math.round(Number(prep.config.thresholdUsdg) * 1e6)) ? <span className="tag warn" style={{ marginLeft: 8 }}>already below your floor: the first check will alert</span> : null}</dd>
                  <dt>Check frequency</dt><dd>Every {Math.round(prep.payment.cadenceSec / 60)} min, deterministic quote; specialists re-run when the floor is crossed</dd>
                  <dt>Duration</dt><dd>{prep.payment.watchDays} days from payment confirmation</dd>
                </dl>
                <div className="notice warn">
                  <strong>You will sign on {prep.payment.networkName} (chain {prep.payment.chainId}){prep.payment.networkKey === "local" ? ", a local development chain" : prep.payment.isTestnet ? ", a testnet" : ""}:</strong>
                  <dl className="kv" style={{ marginTop: 8 }}>
                    <dt>Amount</dt><dd className="num">{prep.payment.price} {prep.payment.tokenSymbol} ({prep.payment.priceBase} base units)</dd>
                    <dt>Token contract</dt><dd className="addr">{prep.payment.token ?? "not configured"}</dd>
                    <dt>Paid to (via)</dt><dd className="addr">{prep.payment.redeemer ?? "not configured"}</dd>
                    <dt>Recipient</dt><dd className="addr">{prep.payment.treasury ?? "not configured"}</dd>
                    <dt>Wallet asks</dt><dd>1 permit signature for exactly {prep.payment.price} {prep.payment.tokenSymbol}, then 1 transaction. No approval on {prep.config.market.traded.symbol} or any asset you hold.</dd>
                  </dl>
                </div>
                <div className="ctas" style={{ justifyContent: "flex-start" }}>
                  <button className="btn brass" onClick={createOrderAndPay} disabled={!!step || !prep.payment.configured}>Pay {prep.payment.price} {prep.payment.tokenSymbol} and start watch</button>
                  <button className="btn" onClick={() => setPrep(null)} disabled={!!step}>Cancel</button>
                </div>
                {order && tx && <p className="dim" style={{ margin: 0, fontSize: 13 }}>Order {short(order.orderId, 6)}, transaction <a className="addr" href={exp ? `${exp}/tx/${tx}` : undefined} target="_blank" rel="noreferrer">{short(tx, 6)}</a>. <button className="linkish" onClick={() => claim(order, tx)}>Retry verification</button></p>}
              </div>
            </section>
          )}

          <section className="panel" aria-labelledby="inbox-h">
            <div className="panel-h"><h2 id="inbox-h">Alert inbox</h2><span className="dim" style={{ fontSize: 12 }}>In-app delivery. Other channels: see <Link href="/methodology#status">integration status</Link>.</span></div>
            {list?.alerts.length ? (
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {list.alerts.map((a) => {
                  const body = a.body as { reason: string; evidence: { block: number; usdgOut: string | null }; quoteFreshness: { ageSec: number; blockTimestamp: number } };
                  return (
                    <li key={a.id as string} style={{ padding: "14px 18px", borderBottom: "1px solid var(--line)", display: "grid", gap: 6, opacity: a.read_at ? 0.65 : 1 }}>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                        <strong style={{ fontWeight: 500 }}>{a.title as string}</strong>
                        <span className="dim num" style={{ fontSize: 12 }}>{(a.created_at as string).replace("T", " ").slice(0, 19)} UTC</span>
                        {!a.read_at && <span className="tag warn">new</span>}
                      </div>
                      <span className="silver" style={{ fontSize: 14 }}>{body.reason}</span>
                      <span className="dim" style={{ fontSize: 12 }}>Evidence: mainnet block <a href={`https://robinhoodchain.blockscout.com/block/${body.evidence.block}`} target="_blank" rel="noreferrer">{body.evidence.block}</a>, quote {ago(body.quoteFreshness.ageSec)} old at check ({utc(body.quoteFreshness.blockTimestamp)}).</span>
                      <span style={{ display: "flex", gap: 14, fontSize: 13 }}>
                        {a.run_id ? <Link href={`/app/runs/${a.run_id}`}>Open the specialist investigation</Link> : null}
                        {!a.read_at && <button className="linkish" onClick={() => read(a.id as string)}>Mark read</button>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="panel-b dim" style={{ margin: 0 }}>No alerts yet. When a watched exit falls below its floor, the alert lands here with the block, quote and evidence.</p>}
          </section>

          <section className="panel" aria-labelledby="watches-h">
            <div className="panel-h"><h2 id="watches-h">Your watches</h2></div>
            {list?.watches.length ? (
              <div className="scroll-x">
                <table className="table">
                  <thead><tr><th>Position</th><th>Floor</th><th>Status</th><th>Last check</th><th>Expires</th><th>Payment</th><th /></tr></thead>
                  <tbody>
                    {list.watches.map((w) => {
                      const c = w.config as { size: string; thresholdUsdg: string; market: { traded: { symbol: string } }; routeLabel: string };
                      const ls = w.lastState as { side: string; lastUsdg: string | null } | null;
                      return (
                        <tr key={w.id as string}>
                          <td>{c.size} {c.market.traded.symbol}<div className="dim" style={{ fontSize: 12 }}>{c.routeLabel}, every {Math.round((w.cadence_sec as number) / 60)} min</div></td>
                          <td className="num">{c.thresholdUsdg} USDG</td>
                          <td><span className={`tag ${w.status === "watching" ? "ok" : w.status === "payment-pending" ? "warn" : ""}`}>{w.status as string}</span>{ls && <div className="dim" style={{ fontSize: 12, marginTop: 4 }}>{ls.side}{ls.lastUsdg ? `, ${usdg(ls.lastUsdg)} USDG` : ""}</div>}</td>
                          <td className="num">{w.last_check_at ? utc(w.last_check_at as number) : "—"}</td>
                          <td className="num">{w.expires_at ? utc(w.expires_at as number) : "after payment"}</td>
                          <td>{w.tx_hash ? <a className="addr" href={exp ? `${exp}/tx/${w.tx_hash}` : undefined} target="_blank" rel="noreferrer">{short(w.tx_hash as string, 4)}</a> : <span className="dim">{w.order_status as string}</span>}{w.confirmations ? <div className="dim" style={{ fontSize: 12 }}>{w.confirmations as number} confirmations at verification</div> : null}</td>
                          <td>{w.status === "watching" ? <button className="btn small" onClick={() => act(w.id as string, "pause")}>Pause</button> : w.status === "paused" ? <button className="btn small" onClick={() => act(w.id as string, "resume")}>Resume</button> : null}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : <p className="panel-b dim" style={{ margin: 0 }}>No watches yet. Review one above.</p>}
          </section>
        </>
      )}
    </div>
  );
}
