import type { Claim, ExitData, FlowData, PairData, ReplayData, Specialist, SpecialistResult, StockData, VerifierData } from "@/lib/agents/types";
import { formatPpmAsPercent, formatUnitsFixed, returnPpm, WAD } from "@/lib/math/units";
import { ANALYSIS_NETWORK } from "@/lib/config/networks";

export interface BriefSentence {
  text: string;
  kind: "fact" | "interpretation";
  claimIds: string[];
}
export interface Brief {
  author: "hermes" | "deterministic";
  label: string;
  sections: { heading: string; sentences: BriefSentence[] }[];
}

export interface Report {
  schema: "afterbell.report.v1";
  runId: string;
  mode: "hermes" | "deterministic";
  generatedAt: string;
  network: { chainId: number; name: string; explorer: string };
  pinned: { block: number; timestamp: number };
  status: "ok" | "unsupported" | "partial";
  reason?: string;
  market: PairData | null;
  headline: {
    netExitUsdg: string | null;
    exitStatus: ExitData["status"] | "unavailable";
    exitRoute: string | null;
    quotedAt: string | null;
    expiresAt: string | null;
    pairPriceWad: string | null;
    usdMarkWad: string | null;
    usdMarkStale: boolean;
    referenceFeed: string | null;
    netAfterGasUsdg: string | null;
    gasUsdWad: string | null;
    exitVsMarkPpm: string | null;
    /** Set when the headline exit was re-quoted at a newer block than the pinned analysis. */
    requote?: { block: number; pinnedNetExitUsdg: string | null; driftPpm: string | null } | null;
  };
  stock: StockData | null;
  flow: FlowData | null;
  exit: ExitData | null;
  replay: ReplayData | null;
  verification: VerifierData | null;
  claims: Claim[];
  specialists: { specialist: Specialist; status: string; reason?: string }[];
}

type Results = Partial<Record<Specialist, SpecialistResult<unknown>>>;

export function assembleReport(runId: string, mode: Report["mode"], pinned: { block: number; timestamp: number }, r: Results): Report {
  const pair = (r.pair?.data as PairData | null) ?? null;
  const stock = (r.stock?.data as StockData | null) ?? null;
  const flow = (r.flow?.data as FlowData | null) ?? null;
  const exit = (r.exit?.data as ExitData | null) ?? null;
  const replay = (r.replay?.data as ReplayData | null) ?? null;
  const verification = (r.verifier?.data as VerifierData | null) ?? null;
  let usdMark: bigint | null = null;
  if (pair && stock?.referenceUsdWad) {
    const stockUnitsWad = (BigInt(pair.sizeBase) * BigInt(pair.pairPriceWad)) / 10n ** BigInt(pair.traded.decimals);
    usdMark = (stockUnitsWad * BigInt(stock.referenceUsdWad)) / WAD;
  }
  const market = stock?.feeds.find((f) => f.kind === "market-hours");
  const rq = verification?.requote?.netUsdg ? verification.requote : null;
  const headNet = rq ? rq.netUsdg : exit?.netUsdg ?? null;
  const exitWad = headNet && pair ? BigInt(headNet) * 10n ** BigInt(18 - pair.quote.decimals) : null;
  const claims = (Object.values(r).filter(Boolean) as SpecialistResult<unknown>[]).flatMap((x) => x.claims);
  return {
    schema: "afterbell.report.v1", runId, mode, generatedAt: new Date().toISOString(),
    network: { chainId: ANALYSIS_NETWORK.chainId, name: ANALYSIS_NETWORK.name, explorer: ANALYSIS_NETWORK.explorer },
    pinned, status: r.pair?.status === "ok" ? (verification?.inconsistencies.length ? "partial" : "ok") : "unsupported", reason: r.pair?.status === "ok" ? undefined : r.pair?.reason,
    market: pair,
    headline: {
      netExitUsdg: headNet, exitStatus: rq ? rq.status : exit?.status ?? "unavailable", exitRoute: rq ? rq.route : exit?.best?.label ?? null,
      quotedAt: rq ? rq.quotedAt : exit?.quotedAt ?? null, expiresAt: rq ? rq.expiresAt : exit?.expiresAt ?? null,
      pairPriceWad: pair?.pairPriceWad ?? null, usdMarkWad: usdMark?.toString() ?? null, usdMarkStale: market ? !market.fresh : true,
      referenceFeed: stock?.referenceFeed ?? null, netAfterGasUsdg: rq ? rq.netAfterGasUsdg : exit?.netAfterGasUsdg ?? null, gasUsdWad: rq ? rq.gasUsdWad : exit?.gas?.costUsdWad ?? null,
      exitVsMarkPpm: usdMark && exitWad !== null ? returnPpm(usdMark, exitWad)?.toString() ?? null : null,
      requote: rq ? { block: rq.block, pinnedNetExitUsdg: rq.pinnedNetUsdg, driftPpm: rq.driftPpm } : null,
    },
    stock, flow, exit, replay, verification, claims,
    specialists: (Object.entries(r) as [Specialist, SpecialistResult<unknown>][]).map(([s, x]) => ({ specialist: s, status: x.status, reason: x.reason })),
  };
}

const pct = (p: string | null | undefined) => formatPpmAsPercent(p ? BigInt(p) : null);

/** Template brief built only from verified claims (used without Hermes, labelled as such). */
export function deterministicBrief(rep: Report): Brief {
  const byS = (s: Specialist) => rep.claims.filter((c) => c.specialist === s);
  const cite = (s: Specialist, i = 0) => (byS(s)[i] ? [byS(s)[i].id] : []);
  const sections: Brief["sections"] = [];
  if (!rep.market) {
    sections.push({ heading: "Unsupported market", sentences: [{ text: rep.reason ?? "The address could not be resolved to a supported market.", kind: "fact", claimIds: [] }] });
    return { author: "deterministic", label: "Deterministic brief — written by AFTERBELL code, not Hermes", sections };
  }
  const m = rep.market, h = rep.headline;
  const sizeTxt = `${formatUnitsFixed(BigInt(m.sizeBase), m.traded.decimals, 2)} ${m.traded.symbol}`;
  const exitS: BriefSentence[] = [];
  if (h.netExitUsdg) exitS.push({ text: `Selling ${sizeTxt} now returns about ${formatUnitsFixed(BigInt(h.netExitUsdg), m.quote.decimals, 2)} USDG via ${h.exitRoute} (${h.exitStatus}${h.requote ? `, re-quoted at block ${h.requote.block}` : ""}).`, kind: "fact", claimIds: h.requote ? cite("verifier", 1) : cite("exit") });
  else exitS.push({ text: "No supported route returned a USDG estimate at the pinned block.", kind: "fact", claimIds: [] });
  if (h.usdMarkWad) exitS.push({ text: `The position marks at $${formatUnitsFixed(BigInt(h.usdMarkWad), 18, 2)} using ${h.referenceFeed}${h.usdMarkStale ? ", which is stale because the stock session is closed" : ""}.`, kind: "fact", claimIds: cite("stock") });
  if (h.exitVsMarkPpm) exitS.push({ text: `The executable exit sits ${pct(h.exitVsMarkPpm)} versus the USD mark — the gap is fees, price impact and the mark's age.`, kind: "interpretation", claimIds: [] });
  sections.push({ heading: "What you could get out", sentences: exitS });
  const changed: BriefSentence[] = [];
  const f = byS("flow");
  for (const c of f.slice(0, 2)) changed.push({ text: c.text, kind: c.kind, claimIds: [c.id] });
  const rp = byS("replay")[0];
  if (rp) changed.push({ text: rp.text, kind: rp.kind, claimIds: [rp.id] });
  sections.push({ heading: "What changed", sentences: changed });
  const gaps = rep.verification?.gaps ?? [];
  const inc = rep.verification?.inconsistencies ?? [];
  sections.push({
    heading: "What is not verified",
    sentences: [
      ...inc.map((x) => ({ text: `Inconsistency — ${x.check}: ${x.detail}`, kind: "fact" as const, claimIds: cite("verifier") })),
      ...gaps.slice(0, 6).map((x) => ({ text: `${x.check}: ${x.detail}`, kind: "fact" as const, claimIds: cite("verifier") })),
    ],
  });
  return { author: "deterministic", label: "Deterministic brief — written by AFTERBELL code, not Hermes", sections };
}

/** Validate a Hermes-authored brief: every fact sentence must cite known claim ids. */
export function validateBrief(input: unknown, rep: Report): Brief {
  const ids = new Set(rep.claims.map((c) => c.id));
  const b = input as { sections?: { heading?: string; sentences?: { text?: string; kind?: string; claimIds?: string[] }[] }[] };
  if (!b || !Array.isArray(b.sections) || b.sections.length === 0 || b.sections.length > 6) throw new Error("brief.sections must be a non-empty array (≤6)");
  const sections = b.sections.map((s) => {
    if (!s.heading || !Array.isArray(s.sentences)) throw new Error("each section needs heading and sentences");
    return {
      heading: String(s.heading).slice(0, 80),
      sentences: s.sentences.slice(0, 8).map((x) => {
        const kind = x.kind === "fact" ? "fact" : "interpretation";
        const claimIds = (x.claimIds ?? []).filter((id) => typeof id === "string").slice(0, 8);
        if (kind === "fact" && (claimIds.length === 0 || claimIds.some((id) => !ids.has(id)))) throw new Error(`fact sentence must cite existing claim ids: "${String(x.text).slice(0, 60)}"`);
        return { text: String(x.text ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, 400), kind: kind as BriefSentence["kind"], claimIds };
      }),
    };
  });
  return { author: "hermes", label: "Brief written by Hermes from verified specialist outputs", sections };
}
