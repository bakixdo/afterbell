import { db } from "./db";

export interface RunListItem { id: string; status: string; mode: string; kind: string; created_at: string; finished_at: string | null; input: { address: string; size: string }; exit: string | null; exitStatus: string | null; market: string | null; block: number | null; isPublic: boolean }

function toItem(r: { id: string; status: string; mode: string; kind: string; created_at: string; finished_at: string | null; input_json: string; report_json: string | null; pinned_block: number | null; is_public: number }): RunListItem {
  const rep = r.report_json ? JSON.parse(r.report_json) : null;
  return {
    id: r.id, status: r.status, mode: r.mode, kind: r.kind, created_at: r.created_at, finished_at: r.finished_at, input: JSON.parse(r.input_json),
    exit: rep?.headline?.netExitUsdg ?? null, exitStatus: rep?.headline?.exitStatus ?? null,
    market: rep?.market ? `${rep.market.traded.symbol}/${rep.market.stock.symbol}` : null, block: r.pinned_block, isPublic: !!r.is_public,
  };
}

export function runsFor(owner: string, limit = 25): RunListItem[] {
  return (db().prepare("SELECT id, status, mode, kind, created_at, finished_at, input_json, report_json, pinned_block, is_public FROM runs WHERE owner_address=? ORDER BY created_at DESC LIMIT ?").all(owner.toLowerCase(), limit) as Parameters<typeof toItem>[0][]).map(toItem);
}
export function publicRuns(limit = 10): RunListItem[] {
  return (db().prepare("SELECT id, status, mode, kind, created_at, finished_at, input_json, report_json, pinned_block, is_public FROM runs WHERE is_public=1 AND status='succeeded' ORDER BY finished_at DESC LIMIT ?").all(limit) as Parameters<typeof toItem>[0][]).map(toItem);
}
export function userCounts(owner: string) {
  const o = owner.toLowerCase();
  const one = (sql: string) => (db().prepare(sql).get(o) as { n: number }).n;
  return {
    runs: one("SELECT COUNT(*) n FROM runs WHERE owner_address=?"),
    watching: one("SELECT COUNT(*) n FROM watches WHERE owner_address=? AND status='watching'"),
    alerts: one("SELECT COUNT(*) n FROM alerts WHERE owner_address=? AND read_at IS NULL"),
  };
}
