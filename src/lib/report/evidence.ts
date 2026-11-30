import { createHash } from "node:crypto";

export type EvidenceKind =
  | "contract_read"
  | "log"
  | "feed_round"
  | "registry"
  | "quote"
  | "simulation"
  | "computation"
  | "doc";

export interface Evidence {
  /** Deterministic content-addressed id: ev_<12 hex> */
  id: string;
  kind: EvidenceKind;
  chainId?: number;
  block?: number;
  blockTimestamp?: number;
  address?: string;
  txHash?: string;
  logIndex?: number;
  method?: string;
  /** URL or RPC endpoint label the fact came from */
  source: string;
  observedAt: string;
  summary: string;
  data: Record<string, string | number | boolean | null>;
}

export function makeEvidence(e: Omit<Evidence, "id" | "observedAt"> & { observedAt?: string }): Evidence {
  const observedAt = e.observedAt ?? new Date().toISOString();
  const key = JSON.stringify([e.kind, e.chainId, e.block, e.address?.toLowerCase(), e.txHash, e.logIndex, e.method, e.data]);
  const id = "ev_" + createHash("sha256").update(key).digest("hex").slice(0, 12);
  return { ...e, id, observedAt };
}

export function explorerTx(explorer: string, tx: string) {
  return `${explorer}/tx/${tx}`;
}
export function explorerAddress(explorer: string, a: string) {
  return `${explorer}/address/${a}`;
}
export function explorerBlock(explorer: string, b: number) {
  return `${explorer}/block/${b}`;
}
