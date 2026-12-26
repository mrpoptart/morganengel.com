import { CORS_HEADERS, originOf, protectedResourceMetadata } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

// RFC 9728 protected resource metadata for the MCP endpoint. Served at both
// /.well-known/oauth-protected-resource and .../api/mcp, the two places
// clients look.
export function GET(request: Request) {
  return Response.json(protectedResourceMetadata(originOf(request)), { headers: CORS_HEADERS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
