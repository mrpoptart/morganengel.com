import "server-only";
import { adminDb } from "@/lib/firebase-admin";
import { isAdmin } from "@/lib/auth";
import {
  ACCESS_TOKEN_TTL_MS,
  AUTH_CODE_TTL_MS,
  REFRESH_TOKEN_TTL_MS,
  SCOPE,
  hashSecret,
  randomToken,
  redirectUriMatches,
  verifyPkce,
} from "./oauth";

// Firestore layout (document ids are SHA-256 hashes, never the secrets):
//   mcpAuthCodes/{hash(code)}  one-time sign-in codes, 10 minutes
//   mcpTokens/{hash(token)}    access (1 hour) and refresh (30 days) tokens
//   mcpGrants/{grantId}        one per connection; deleting it disconnects
const codesRef = adminDb.collection("mcpAuthCodes");
const tokensRef = adminDb.collection("mcpTokens");
const grantsRef = adminDb.collection("mcpGrants");

export class OAuthError extends Error {
  constructor(public code: string, description: string) {
    super(description);
  }
}

export async function createAuthCode(data: {
  uid: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
}): Promise<string> {
  const code = randomToken();
  await codesRef.doc(hashSecret(code)).set({
    ...data,
    expiresAt: Date.now() + AUTH_CODE_TTL_MS,
  });
  return code;
}

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

function issueTokens(
  tx: FirebaseFirestore.Transaction,
  grantId: string,
  uid: string,
  clientId: string
): TokenResponse {
  const access = randomToken();
  const refresh = randomToken();
  const now = Date.now();
  tx.set(tokensRef.doc(hashSecret(access)), {
    type: "access",
    grantId,
    uid,
    clientId,
    expiresAt: now + ACCESS_TOKEN_TTL_MS,
  });
  tx.set(tokensRef.doc(hashSecret(refresh)), {
    type: "refresh",
    grantId,
    uid,
    clientId,
    expiresAt: now + REFRESH_TOKEN_TTL_MS,
  });
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refresh,
    scope: SCOPE,
  };
}

/** authorization_code grant: trade a one-time code (plus PKCE verifier) for tokens. */
export async function exchangeCode(p: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<TokenResponse> {
  const codeDoc = codesRef.doc(hashSecret(p.code));
  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(codeDoc);
    if (!snap.exists) throw new OAuthError("invalid_grant", "Unknown or already used code");
    // The code is single-use whatever happens next.
    tx.delete(codeDoc);
    const c = snap.data()!;
    if (c.expiresAt < Date.now()) throw new OAuthError("invalid_grant", "Code expired");
    if (c.clientId !== p.clientId) throw new OAuthError("invalid_grant", "Code was issued to another client");
    if (!redirectUriMatches(c.redirectUri, p.redirectUri)) {
      throw new OAuthError("invalid_grant", "redirect_uri does not match");
    }
    if (!verifyPkce(p.codeVerifier, c.codeChallenge)) {
      throw new OAuthError("invalid_grant", "PKCE verification failed");
    }
    if (!isAdmin(c.uid)) throw new OAuthError("invalid_grant", "Account is not an admin");

    const grant = grantsRef.doc();
    tx.set(grant, {
      uid: c.uid,
      clientId: c.clientId,
      clientName: c.clientName,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    });
    return issueTokens(tx, grant.id, c.uid, c.clientId);
  }).catch(async (err) => {
    // A failed transaction rolls back the code deletion; burn the code anyway
    // so a wrong verifier can't be retried.
    if (err instanceof OAuthError) await codeDoc.delete().catch(() => {});
    throw err;
  });
}

/** refresh_token grant, with rotation: the old refresh token stops working. */
export async function refreshTokens(p: {
  refreshToken: string;
  clientId: string;
}): Promise<TokenResponse> {
  const ref = tokensRef.doc(hashSecret(p.refreshToken));
  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OAuthError("invalid_grant", "Unknown refresh token");
    const t = snap.data()!;
    if (t.type !== "refresh") throw new OAuthError("invalid_grant", "Not a refresh token");
    if (t.clientId !== p.clientId) throw new OAuthError("invalid_grant", "Token was issued to another client");
    if (t.expiresAt < Date.now()) throw new OAuthError("invalid_grant", "Refresh token expired");
    if (!isAdmin(t.uid)) throw new OAuthError("invalid_grant", "Account is not an admin");
    const grant = await tx.get(grantsRef.doc(t.grantId));
    if (!grant.exists) throw new OAuthError("invalid_grant", "Connection was removed");
    // Clear out this connection's expired access tokens so they don't pile up.
    const old = await tx.get(tokensRef.where("grantId", "==", t.grantId));
    const now = Date.now();
    old.docs.forEach((d) => {
      if (d.data().type === "access" && d.data().expiresAt < now) tx.delete(d.ref);
    });
    tx.delete(ref);
    tx.update(grant.ref, { lastUsedAt: Date.now() });
    return issueTokens(tx, t.grantId, t.uid, t.clientId);
  });
}

export interface McpCaller {
  uid: string;
  grantId: string;
  clientId: string;
}

/**
 * Checked on every MCP request: the token must exist, be an unexpired access
 * token, and belong to an account that is an admin right now.
 */
export async function verifyAccessToken(token: string): Promise<McpCaller | null> {
  if (!token || token.length > 200) return null;
  const snap = await tokensRef.doc(hashSecret(token)).get();
  if (!snap.exists) return null;
  const t = snap.data()!;
  if (t.type !== "access" || t.expiresAt < Date.now() || !isAdmin(t.uid)) return null;
  return { uid: t.uid, grantId: t.grantId, clientId: t.clientId };
}

export interface Connection {
  id: string;
  clientName: string;
  createdAt: number;
  lastUsedAt: number;
}

export async function listConnections(): Promise<Connection[]> {
  const snap = await grantsRef.get();
  return snap.docs
    .map((d) => {
      const g = d.data();
      return {
        id: d.id,
        clientName: g.clientName,
        createdAt: g.createdAt,
        lastUsedAt: g.lastUsedAt,
      };
    })
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

/** Disconnect: delete the connection and every token issued under it. */
export async function revokeConnection(grantId: string): Promise<void> {
  const tokens = await tokensRef.where("grantId", "==", grantId).get();
  const batch = adminDb.batch();
  tokens.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(grantsRef.doc(grantId));
  await batch.commit();
}
