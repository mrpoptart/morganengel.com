// Pure helpers for the OAuth flow that lets Claude connect to the site's MCP
// endpoint. Nothing here touches Firestore, so it can be unit tested.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const MCP_PATH = "/api/mcp";
export const SCOPE = "admin";

export const AUTH_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/** A random, URL-safe secret. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/**
 * Secrets (codes and tokens) are stored only as their SHA-256 hash, so reading
 * the Firestore documents never reveals a usable token.
 */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** PKCE S256 check: base64url(sha256(verifier)) must equal the challenge. */
export function verifyPkce(verifier: string, challenge: string): boolean {
  // RFC 7636: 43–128 characters from the unreserved set.
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const computed = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const expected = Buffer.from(challenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

// Only Claude's own callbacks are accepted, so an access code can never be
// sent to some other website. The hosted Claude apps (web, desktop, mobile)
// use the fixed claude.ai callback; Claude Code uses a loopback redirect on a
// random port.
const HOSTED_CALLBACKS = new Set([
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
]);

export function isAllowedRedirectUri(uri: string): boolean {
  if (HOSTED_CALLBACKS.has(uri)) return true;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  return (
    u.protocol === "http:" &&
    (u.hostname === "localhost" || u.hostname === "127.0.0.1") &&
    u.pathname === "/callback" &&
    !u.username &&
    !u.password &&
    !u.hash
  );
}

/** Loopback redirects match any port (RFC 8252 §7.3). */
export function redirectUriMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  if (!isAllowedRedirectUri(registered) || !isAllowedRedirectUri(requested)) return false;
  const a = new URL(registered);
  const b = new URL(requested);
  if (a.protocol !== "http:") return false;
  return a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

export interface ClientInfo {
  name: string;
  redirectUris: string[];
}

// Registered clients aren't stored: the client_id itself carries the client's
// name and redirect URIs. Anyone can register, so storing them would only let
// strangers fill the database. Tampering with a client_id gains nothing,
// because every redirect URI is checked against the allow-list above at
// sign-in, and a person must still sign in and approve.
const CLIENT_PREFIX = "mcpc_";

export function encodeClientId(info: ClientInfo): string {
  const payload = JSON.stringify({ n: info.name, r: info.redirectUris });
  return CLIENT_PREFIX + Buffer.from(payload).toString("base64url");
}

export function decodeClientId(clientId: string): ClientInfo | null {
  if (!clientId.startsWith(CLIENT_PREFIX) || clientId.length > 4096) return null;
  try {
    const raw = JSON.parse(
      Buffer.from(clientId.slice(CLIENT_PREFIX.length), "base64url").toString("utf8")
    );
    if (typeof raw?.n !== "string" || !Array.isArray(raw?.r)) return null;
    const redirectUris = raw.r.filter((u: unknown): u is string => typeof u === "string");
    if (redirectUris.length === 0 || !redirectUris.every(isAllowedRedirectUri)) return null;
    return { name: raw.n.slice(0, 100), redirectUris };
  } catch {
    return null;
  }
}

export interface AuthorizeParams {
  responseType: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state?: string;
  scope?: string;
  resource?: string;
}

export type AuthorizeCheck =
  | { ok: true; client: ClientInfo }
  // Problems with the client or redirect URI can't be sent back to the
  // redirect URI (it isn't trusted), so they are shown on the page instead.
  | { ok: false; error: string; redirectable: boolean };

export function checkAuthorizeParams(p: AuthorizeParams): AuthorizeCheck {
  const client = decodeClientId(p.clientId);
  if (!client) return { ok: false, error: "Unknown app (client_id is not valid).", redirectable: false };
  if (!p.redirectUri || !client.redirectUris.some((r) => redirectUriMatches(r, p.redirectUri))) {
    return { ok: false, error: "This app asked to send you to an address it didn't register.", redirectable: false };
  }
  if (p.responseType !== "code") return { ok: false, error: "unsupported_response_type", redirectable: true };
  if (!p.codeChallenge || p.codeChallengeMethod !== "S256") {
    return { ok: false, error: "invalid_request", redirectable: true };
  }
  return { ok: true, client };
}

/** Where to send the browser after the person approves or denies. */
export function buildRedirect(
  redirectUri: string,
  params: Record<string, string | undefined>
): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}
