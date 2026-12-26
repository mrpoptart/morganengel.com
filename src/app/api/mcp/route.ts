import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createMcpServer } from "@/lib/mcp/server";
import { verifyAccessToken } from "@/lib/mcp/store";
import { CORS_HEADERS, originOf, protectedResourceMetadataUrl } from "@/lib/mcp/http";
import { SCOPE } from "@/lib/mcp/oauth";
import { bearerToken } from "@/lib/verifyAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// The MCP endpoint Claude connects to. Every request must carry an access
// token from the OAuth sign-in, and the account it was issued to must be an
// admin at the time of the request. Without one, a 401 points Claude at the
// sign-in metadata.
async function handle(request: Request): Promise<Response> {
  const caller = await verifyAccessToken(bearerToken(request));
  if (!caller) {
    const metadata = protectedResourceMetadataUrl(originOf(request));
    return new Response(JSON.stringify({ error: "invalid_token", error_description: "Sign in to connect" }), {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": `Bearer resource_metadata="${metadata}", scope="${SCOPE}"`,
        ...CORS_HEADERS,
      },
    });
  }

  // Stateless: a fresh server and transport per request, so it works on
  // serverless functions with no shared memory between requests.
  const server = createMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const response = await transport.handleRequest(request, {
    authInfo: { token: "", clientId: caller.clientId, scopes: [SCOPE], extra: { uid: caller.uid } },
  });
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v);
  return new Response(response.body, { status: response.status, headers });
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
