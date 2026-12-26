"use client";

import { useCallback, useEffect, useState } from "react";
import { auth } from "@/lib/firebase";

// Admin dashboard section: the MCP address to add to Claude, and the Claude
// connections made so far, each of which can be disconnected.

interface Connection {
  id: string;
  clientName: string;
  createdAt: number;
  lastUsedAt: number;
}

async function api(method: "GET" | "DELETE", query = "") {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(`/api/mcp-connections${query}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body;
}

export function ClaudeConnections() {
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Only rendered in the browser (the admin pages wait for sign-in first).
  const [mcpUrl] = useState(() =>
    typeof window === "undefined" ? "/api/mcp" : `${window.location.origin}/api/mcp`
  );

  const load = useCallback(() => {
    api("GET")
      .then((b) => setConnections(b.connections))
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function disconnect(c: Connection) {
    if (!confirm(`Disconnect ${c.clientName}? It will lose access right away.`)) return;
    try {
      await api("DELETE", `?id=${encodeURIComponent(c.id)}`);
      setConnections((prev) => prev?.filter((x) => x.id !== c.id) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="mt-12">
      <h2 className="text-lg font-bold font-mono mb-2">Claude connections</h2>
      <p className="text-sm text-base-content/60 mb-4">
        To let Claude manage the site, add a custom connector in Claude with this URL, then sign in here
        when asked:{" "}
        <code className="font-mono text-base-content break-all">{mcpUrl}</code>
      </p>
      {error && <p className="text-error text-sm mb-4">{error}</p>}
      {connections === null ? (
        !error && <span className="loading loading-spinner loading-sm text-primary" />
      ) : connections.length === 0 ? (
        <p className="text-sm text-base-content/50">Nothing is connected.</p>
      ) : (
        <ul className="divide-y divide-base-content/10">
          {connections.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-4 py-2">
              <div className="min-w-0">
                <div className="truncate">{c.clientName}</div>
                <div className="text-xs text-base-content/50 font-mono truncate">
                  connected {new Date(c.createdAt).toLocaleDateString()} · last used{" "}
                  {new Date(c.lastUsedAt).toLocaleString()}
                </div>
              </div>
              <button onClick={() => disconnect(c)} className="btn btn-ghost btn-xs text-error shrink-0">
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
