import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { adminAuth } from "@/lib/firebase-admin";
import { ADMIN_UIDS } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Public pages are cached until content changes (no time-based revalidate).
// The admin editor writes to Firestore from the browser, so after each write
// it calls this route to mark the cached pages stale. Pages are not rebuilt
// here: each one re-renders the next time someone visits it.
export async function POST(request: Request) {
  const authz = request.headers.get("authorization") ?? "";
  const token = authz.startsWith("Bearer ") ? authz.slice(7) : "";
  if (!token) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  let uid: string;
  try {
    uid = (await adminAuth.verifyIdToken(token)).uid;
  } catch {
    return NextResponse.json({ error: "Invalid session" }, { status: 401 });
  }
  if (!ADMIN_UIDS.includes(uid)) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  }

  // One edit can show up on many pages (home, tag pages, trip pages, the
  // journal pages beside it), so mark the whole site stale.
  revalidatePath("/", "layout");
  return NextResponse.json({ revalidated: true });
}
