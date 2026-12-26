import "server-only";
import { adminAuth } from "@/lib/firebase-admin";
import { isAdmin } from "@/lib/auth";

export type AdminCheck =
  | { ok: true; uid: string; email: string | null }
  | { ok: false; status: 401 | 403; error: string };

/** Verify a Firebase ID token and that it belongs to one of the admin accounts. */
export async function verifyAdminIdToken(idToken: string | null | undefined): Promise<AdminCheck> {
  if (!idToken) return { ok: false, status: 401, error: "Not signed in" };
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!isAdmin(decoded.uid)) return { ok: false, status: 403, error: "Not authorized" };
    return { ok: true, uid: decoded.uid, email: decoded.email ?? null };
  } catch {
    return { ok: false, status: 401, error: "Invalid session" };
  }
}

export function bearerToken(request: Request): string {
  const authz = request.headers.get("authorization") ?? "";
  return authz.startsWith("Bearer ") ? authz.slice(7).trim() : "";
}
