import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  checkAuthorizeParams,
  decodeClientId,
  encodeClientId,
  isAllowedRedirectUri,
  redirectUriMatches,
  verifyPkce,
} from "./oauth";

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

describe("redirect URIs", () => {
  it("accepts Claude's callbacks and loopback on any port", () => {
    expect(isAllowedRedirectUri(CLAUDE)).toBe(true);
    expect(isAllowedRedirectUri("https://claude.com/api/mcp/auth_callback")).toBe(true);
    expect(isAllowedRedirectUri("http://localhost:3118/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://127.0.0.1:50000/callback")).toBe(true);
  });

  it("rejects everything else", () => {
    expect(isAllowedRedirectUri("https://evil.example/api/mcp/auth_callback")).toBe(false);
    expect(isAllowedRedirectUri("https://claude.ai.evil.example/api/mcp/auth_callback")).toBe(false);
    expect(isAllowedRedirectUri("https://claude.ai/other")).toBe(false);
    expect(isAllowedRedirectUri("http://localhost.evil.example/callback")).toBe(false);
    expect(isAllowedRedirectUri("http://localhost:3000/elsewhere")).toBe(false);
    expect(isAllowedRedirectUri("https://localhost/callback")).toBe(false);
    expect(isAllowedRedirectUri("not a url")).toBe(false);
  });

  it("matches loopback without the port", () => {
    expect(redirectUriMatches("http://localhost/callback", "http://localhost:4567/callback")).toBe(true);
    expect(redirectUriMatches("http://localhost/callback", "http://127.0.0.1:4567/callback")).toBe(false);
    expect(redirectUriMatches(CLAUDE, "https://claude.com/api/mcp/auth_callback")).toBe(false);
  });
});

describe("client ids", () => {
  it("round-trips", () => {
    const id = encodeClientId({ name: "Claude", redirectUris: [CLAUDE] });
    expect(decodeClientId(id)).toEqual({ name: "Claude", redirectUris: [CLAUDE] });
  });

  it("rejects a client id carrying another redirect URI", () => {
    const id = encodeClientId({ name: "Claude", redirectUris: ["https://evil.example/cb"] });
    expect(decodeClientId(id)).toBeNull();
    expect(decodeClientId("garbage")).toBeNull();
  });
});

describe("PKCE", () => {
  it("verifies S256", () => {
    const verifier = "a".repeat(43) + "-._~xyz";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    expect(verifyPkce(verifier, challenge)).toBe(true);
    expect(verifyPkce(verifier + "x", challenge)).toBe(false);
    expect(verifyPkce("short", createHash("sha256").update("short").digest("base64url"))).toBe(false);
  });
});

describe("authorize request check", () => {
  const clientId = encodeClientId({ name: "Claude", redirectUris: [CLAUDE] });
  const base = {
    responseType: "code",
    clientId,
    redirectUri: CLAUDE,
    codeChallenge: "x".repeat(43),
    codeChallengeMethod: "S256",
  };

  it("accepts a good request", () => {
    expect(checkAuthorizeParams(base)).toMatchObject({ ok: true });
  });

  it("won't redirect to an unregistered address", () => {
    expect(checkAuthorizeParams({ ...base, redirectUri: "http://localhost:1/callback" })).toMatchObject({
      ok: false,
      redirectable: false,
    });
  });

  it("requires PKCE S256", () => {
    expect(checkAuthorizeParams({ ...base, codeChallengeMethod: "plain" })).toMatchObject({
      ok: false,
      redirectable: true,
    });
  });
});
