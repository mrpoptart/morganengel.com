import { CORS_HEADERS, oauthError } from "@/lib/mcp/http";
import { OAuthError, exchangeCode, refreshTokens } from "@/lib/mcp/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// OAuth token endpoint (form-encoded, per RFC 6749): trades a sign-in code for
// tokens, and refreshes them (rotating the refresh token each time).
export async function POST(request: Request) {
  let form: URLSearchParams;
  try {
    form = new URLSearchParams(await request.text());
  } catch {
    return oauthError("invalid_request", "Could not read the request body");
  }
  const grantType = form.get("grant_type");
  const clientId = form.get("client_id") ?? "";
  try {
    if (grantType === "authorization_code") {
      const code = form.get("code");
      const codeVerifier = form.get("code_verifier");
      const redirectUri = form.get("redirect_uri");
      if (!code || !codeVerifier || !redirectUri || !clientId) {
        return oauthError("invalid_request", "code, code_verifier, redirect_uri and client_id are required");
      }
      const tokens = await exchangeCode({ code, clientId, redirectUri, codeVerifier });
      return Response.json(tokens, { headers: { "Cache-Control": "no-store", ...CORS_HEADERS } });
    }
    if (grantType === "refresh_token") {
      const refreshToken = form.get("refresh_token");
      if (!refreshToken || !clientId) {
        return oauthError("invalid_request", "refresh_token and client_id are required");
      }
      const tokens = await refreshTokens({ refreshToken, clientId });
      return Response.json(tokens, { headers: { "Cache-Control": "no-store", ...CORS_HEADERS } });
    }
    return oauthError("unsupported_grant_type", `grant_type "${grantType}" is not supported`);
  } catch (err) {
    if (err instanceof OAuthError) return oauthError(err.code, err.message);
    console.error("OAuth token endpoint failed:", err);
    return oauthError("server_error", "Something went wrong", 500);
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
