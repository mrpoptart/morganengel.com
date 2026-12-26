import { CORS_HEADERS, oauthError } from "@/lib/mcp/http";
import { encodeClientId, isAllowedRedirectUri } from "@/lib/mcp/oauth";

export const runtime = "nodejs";

// RFC 7591 dynamic client registration. Only Claude's own callback URLs are
// accepted, so no other app can use this sign-in to get tokens. Nothing is
// stored: the client_id carries the client's name and redirect URIs.
export async function POST(request: Request) {
  const text = await request.text();
  if (text.length > 10_000) return oauthError("invalid_client_metadata", "Registration is too large");
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return oauthError("invalid_client_metadata", "Body must be JSON");
  }
  const redirectUris = body.redirect_uris;
  if (
    !Array.isArray(redirectUris) ||
    redirectUris.length === 0 ||
    redirectUris.length > 10 ||
    !redirectUris.every((u) => typeof u === "string" && isAllowedRedirectUri(u))
  ) {
    return oauthError(
      "invalid_redirect_uri",
      "Only Claude's callback URLs (https://claude.ai/api/mcp/auth_callback or a localhost loopback) can be registered"
    );
  }
  const authMethod = body.token_endpoint_auth_method ?? "none";
  if (authMethod !== "none") {
    return oauthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method none) are supported");
  }
  const name = typeof body.client_name === "string" && body.client_name.trim() ? body.client_name.trim() : "Claude";
  const clientId = encodeClientId({ name, redirectUris: redirectUris as string[] });
  return Response.json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: 201, headers: { "Cache-Control": "no-store", ...CORS_HEADERS } }
  );
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
