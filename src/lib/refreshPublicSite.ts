import { auth } from "./firebase";

// Tell the server that content changed so the cached public pages are rebuilt
// on their next visit. Called after every admin write to Firestore. Throws if
// the refresh fails, so the editor shows an error instead of quietly leaving
// the public site out of date.
export async function refreshPublicSite(): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Saved, but the public site was not refreshed: not signed in.");
  const token = await user.getIdToken();
  const res = await fetch("/api/revalidate", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(
      `Saved, but the public site was not refreshed: ${body.error ?? res.statusText}. Save again to retry.`
    );
  }
}
