import { NextResponse } from "next/server";
import { buildRedirect, checkAuthorizeParams, type AuthorizeParams } from "@/lib/mcp/oauth";
import { createAuthCode } from "@/lib/mcp/store";
import { verifyAdminIdToken } from "@/lib/verifyAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Backs the /oauth/authorize consent page.
//   action "check":   is this a valid request? (client name, where it returns)
//   action "approve": the signed-in admin allowed it; returns the redirect
//                     carrying a one-time code
//   action "deny":    returns the redirect carrying access_denied
interface Body {
  action: "check" | "approve" | "deny";
  idToken?: string;
  params: AuthorizeParams;
}

export async function POST(request: Request) {
  let body: Body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const p = body.params ?? ({} as AuthorizeParams);
  const check = checkAuthorizeParams(p);
  if (!check.ok) {
    if (!check.redirectable) return NextResponse.json({ error: check.error }, { status: 400 });
    return NextResponse.json({
      redirect: buildRedirect(p.redirectUri, { error: check.error, state: p.state }),
    });
  }

  const redirectHost = new URL(p.redirectUri).host;
  if (body.action === "check") {
    return NextResponse.json({ clientName: check.client.name, redirectHost });
  }
  if (body.action === "deny") {
    return NextResponse.json({
      redirect: buildRedirect(p.redirectUri, { error: "access_denied", state: p.state }),
    });
  }
  if (body.action !== "approve") return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const admin = await verifyAdminIdToken(body.idToken);
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status });

  const code = await createAuthCode({
    uid: admin.uid,
    clientId: p.clientId,
    clientName: check.client.name,
    redirectUri: p.redirectUri,
    codeChallenge: p.codeChallenge,
  });
  return NextResponse.json({
    redirect: buildRedirect(p.redirectUri, { code, state: p.state }),
  });
}
