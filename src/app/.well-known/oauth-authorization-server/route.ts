import { CORS_HEADERS, authorizationServerMetadata, originOf } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

// RFC 8414 authorization server metadata: where Claude signs in and gets tokens.
export function GET(request: Request) {
  return Response.json(authorizationServerMetadata(originOf(request)), { headers: CORS_HEADERS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
