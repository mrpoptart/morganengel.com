"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { signInWithPopup, GoogleAuthProvider } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/components/AuthProvider";

// Consent screen for connecting Claude to the site through MCP. Claude sends
// the browser here; the person signs in with the admin Google account and
// approves, and the browser goes back to Claude with a one-time code.

interface CheckResult {
  clientName?: string;
  redirectHost?: string;
  redirect?: string;
  error?: string;
}

function Authorize() {
  const search = useSearchParams();
  const { user, loading, isAdmin } = useAuth();
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const params = useMemo(
    () => ({
      responseType: search.get("response_type") ?? "",
      clientId: search.get("client_id") ?? "",
      redirectUri: search.get("redirect_uri") ?? "",
      codeChallenge: search.get("code_challenge") ?? "",
      codeChallengeMethod: search.get("code_challenge_method") ?? "",
      state: search.get("state") ?? undefined,
      scope: search.get("scope") ?? undefined,
      resource: search.get("resource") ?? undefined,
    }),
    [search]
  );

  async function call(action: "check" | "approve" | "deny", idToken?: string): Promise<CheckResult> {
    const res = await fetch("/api/oauth/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, params, idToken }),
    });
    return res.json().catch(() => ({ error: `Request failed (${res.status})` }));
  }

  useEffect(() => {
    let cancelled = false;
    call("check").then((r) => {
      if (cancelled) return;
      // A request Claude can be told about (e.g. a bad response_type) goes
      // straight back to it.
      if (r.redirect) window.location.assign(r.redirect);
      else setCheck(r);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  async function decide(action: "approve" | "deny") {
    setBusy(true);
    setError(null);
    try {
      const idToken = action === "approve" ? await auth.currentUser?.getIdToken(true) : undefined;
      const r = await call(action, idToken);
      if (r.redirect) {
        window.location.assign(r.redirect);
        return;
      }
      setError(r.error ?? "Something went wrong");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }

  if (loading || !check) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <span className="loading loading-spinner loading-lg text-primary" />
      </div>
    );
  }

  if (check.error) {
    return (
      <Shell title="Can't connect">
        <p className="text-base-content/60">{check.error}</p>
      </Shell>
    );
  }

  if (!user) {
    return (
      <Shell title={`Connect ${check.clientName}`}>
        <p className="text-base-content/60 mb-8">Sign in with the site&apos;s admin account to continue.</p>
        <button
          onClick={() => signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => setError(e.message))}
          className="btn btn-primary"
        >
          Sign in with Google
        </button>
        {error && <p className="text-error text-sm mt-4">{error}</p>}
      </Shell>
    );
  }

  if (!isAdmin) {
    return (
      <Shell title="Access denied">
        <p className="text-base-content/60 mb-6">
          Signed in as {user.email}, which isn&apos;t an admin of this site.
        </p>
        <button onClick={() => auth.signOut()} className="btn btn-outline btn-sm">
          Sign out
        </button>
      </Shell>
    );
  }

  const loopback = check.redirectHost?.startsWith("localhost") || check.redirectHost?.startsWith("127.0.0.1");

  return (
    <Shell title={`Connect ${check.clientName}?`}>
      <div className="text-left space-y-3 text-sm text-base-content/70 mb-8">
        <p>
          <strong className="text-base-content">{check.clientName}</strong> will be able to do anything the admin
          panel can, as {user.email}:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>read all posts, journal entries, trips and quotes, including drafts</li>
          <li>create and edit them, upload images, and rename tags</li>
          <li>publish, unpublish and delete them</li>
        </ul>
        <p>
          You&apos;ll go back to <strong className="text-base-content font-mono">{check.redirectHost}</strong>.
        </p>
        {loopback && (
          <p className="text-warning">
            This returns to a program on your own computer (such as Claude Code). Only approve if you just
            started connecting from there.
          </p>
        )}
        <p>You can disconnect it at any time from the admin page.</p>
      </div>
      <div className="flex gap-3 justify-center">
        <button onClick={() => decide("deny")} disabled={busy} className="btn btn-ghost">
          Cancel
        </button>
        <button onClick={() => decide("approve")} disabled={busy} className="btn btn-primary">
          {busy ? <span className="loading loading-spinner loading-sm" /> : "Allow"}
        </button>
      </div>
      {error && <p className="text-error text-sm mt-4">{error}</p>}
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="max-w-md mx-auto px-6 py-16 text-center animate-fade-in-up">
      <h1 className="text-2xl font-bold font-mono mb-4">{title}</h1>
      {children}
    </div>
  );
}

export default function AuthorizePage() {
  return (
    <Suspense fallback={null}>
      <Authorize />
    </Suspense>
  );
}
