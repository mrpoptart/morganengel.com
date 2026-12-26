import { NextResponse } from "next/server";
import { listConnections, revokeConnection } from "@/lib/mcp/store";
import { bearerToken, verifyAdminIdToken } from "@/lib/verifyAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The admin page's list of Claude connections, and disconnecting one.
export async function GET(request: Request) {
  const admin = await verifyAdminIdToken(bearerToken(request));
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status });
  return NextResponse.json({ connections: await listConnections() });
}

export async function DELETE(request: Request) {
  const admin = await verifyAdminIdToken(bearerToken(request));
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status });
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
  await revokeConnection(id);
  return NextResponse.json({ revoked: true });
}
