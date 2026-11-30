/**
 * Strip secrets from error text before it is stored, streamed, shown or put in a prompt.
 * Provider RPC URLs often carry an API key in the path or query (e.g. Alchemy /v2/<KEY>),
 * and viem includes the full URL in its error messages.
 */
export function redact(input: unknown, max = 400): string {
  const s = String((input as { shortMessage?: string; message?: string })?.shortMessage ?? (input as Error)?.message ?? input ?? "");
  return s
    .replace(/\b(https?|wss?):\/\/([^\s/"'?#]+)[^\s"']*/gi, "$1://$2/…")
    .replace(/\b(api[-_]?key|apikey|token|key|secret)=([^\s&"']+)/gi, "$1=…")
    .slice(0, max);
}

/** Deep-redact all string values in a JSON-safe object. */
export function redactDeep<T>(v: T): T {
  return JSON.parse(JSON.stringify(v), (_k, x) => (typeof x === "string" && /(https?|wss?):\/\/|key=|token=/i.test(x) ? redact(x, 2000) : x));
}
