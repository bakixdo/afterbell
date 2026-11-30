/**
 * Privy token verification (server). Access tokens and identity tokens are ES256
 * JWTs signed by Privy: issuer "privy.io", audience = your Privy app ID.
 * Verification key: Privy Dashboard → Configuration → App settings (public SPKI).
 * Identity tokens (Dashboard → User management → "Return user data in an identity token")
 * carry `linked_accounts`, which is how we learn the user's wallets verifiably.
 */
import { importSPKI, jwtVerify, type JWTPayload } from "jose";

export const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID || "";
export const privyConfigured = () => !!PRIVY_APP_ID && !!process.env.PRIVY_VERIFICATION_KEY;

let keyPromise: ReturnType<typeof importSPKI> | null = null;
function key() {
  if (!keyPromise) {
    const raw = (process.env.PRIVY_VERIFICATION_KEY || "").replace(/\\n/g, "\n").trim();
    const pem = raw.includes("BEGIN PUBLIC KEY") ? raw : `-----BEGIN PUBLIC KEY-----\n${raw}\n-----END PUBLIC KEY-----`;
    keyPromise = importSPKI(pem, "ES256");
  }
  return keyPromise;
}

async function verify(token: string): Promise<JWTPayload> {
  if (!privyConfigured()) throw new Error("Privy is not configured on the server");
  if (typeof token !== "string" || token.length > 8000) throw new Error("bad token");
  const { payload } = await jwtVerify(token, await key(), { issuer: "privy.io", audience: PRIVY_APP_ID, algorithms: ["ES256"] });
  return payload;
}

export interface PrivyIdentity {
  did: string;
  wallets: string[];
  email: string | null;
  twitter: string | null;
}

export async function verifyPrivyLogin(accessToken: string, identityToken?: string | null): Promise<PrivyIdentity> {
  const access = await verify(accessToken);
  const did = String(access.sub || "");
  if (!did.startsWith("did:privy:")) throw new Error("token has no Privy subject");
  const out: PrivyIdentity = { did, wallets: [], email: null, twitter: null };
  if (identityToken) {
    const id = await verify(identityToken);
    if (id.sub !== did) throw new Error("identity token belongs to a different user");
    let accounts: { type?: string; address?: string; chain_type?: string; username?: string }[] = [];
    try { accounts = JSON.parse(String(id.linked_accounts || "[]")); } catch { accounts = []; }
    for (const a of accounts) {
      if (a.type === "wallet" && a.address && /^0x[0-9a-fA-F]{40}$/.test(a.address) && (!a.chain_type || a.chain_type === "ethereum")) out.wallets.push(a.address.toLowerCase());
      if (a.type === "email" && a.address) out.email = String(a.address).slice(0, 120);
      if (a.type === "twitter_oauth" && a.username) out.twitter = String(a.username).slice(0, 60);
    }
  }
  return out;
}
