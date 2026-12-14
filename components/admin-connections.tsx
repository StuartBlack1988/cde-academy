"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ConnectionState, ConnectionStatus } from "@/lib/connections";
import { readJson } from "@/lib/read-json";

const REFRESH_MS = 2 * 60 * 1000;

const stateStyle: Record<ConnectionState, { label: string; dot: string; badge: string }> = {
  connected: { label: "Connected", dot: "bg-emerald-600", badge: "bg-emerald-50 text-emerald-800 ring-emerald-600/30" },
  warning: { label: "Needs attention", dot: "bg-amber-500", badge: "bg-amber-50 text-amber-900 ring-amber-500/40" },
  not_configured: { label: "Not set up", dot: "bg-slate-400", badge: "bg-slate-100 text-slate-700 ring-slate-400/40" },
  down: { label: "Not connected", dot: "bg-red-600", badge: "bg-red-50 text-red-800 ring-red-600/30" },
};

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Status cards for each outside service, re-checked every two minutes while the tab is open and visible. */
export function ConnectionsPanel({ initial, xeroJustConnected }: { initial: ConnectionStatus[]; xeroJustConnected: boolean }) {
  const [connections, setConnections] = useState(initial);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    try {
      // Marked as background so these checks don't keep an idle admin signed in.
      const response = await fetch("/api/admin/connections", { cache: "no-store", headers: { "x-cde-background": "1" } });
      const json = (await readJson(response)) as { connections?: ConnectionStatus[]; error?: string };
      if (!response.ok || !json.connections) throw new Error(json.error ?? "Could not check the connections.");
      setConnections(json.connections);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not check the connections.");
    } finally {
      busy.current = false;
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const problems = connections.filter((item) => item.state === "down" || item.state === "warning").length;
  const lastChecked = connections.reduce((latest, item) => (item.checkedAt > latest ? item.checkedAt : latest), "");

  return (
    <section className="card grid gap-5" aria-labelledby="connections-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="connections-heading" className="text-xl font-semibold text-navy">
            Connections
          </h2>
          <p className="text-ink/75">
            {problems ? `${problems} ${problems === 1 ? "service needs" : "services need"} attention.` : "Everything that's set up is answering."} Checked
            every 2 minutes while this page is open{lastChecked ? `; last at ${time(lastChecked)}` : ""}.
          </p>
        </div>
        <button type="button" className="secondary" onClick={() => void refresh()} disabled={checking} aria-busy={checking}>
          {checking ? "Checking…" : "Check now"}
        </button>
      </div>
      {xeroJustConnected ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-emerald-900" role="status">
          Xero is connected. VAT follows that organisation.
        </p>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <ul className="grid gap-4 sm:grid-cols-2" aria-live="polite">
        {connections.map((item) => {
          const style = stateStyle[item.state];
          return (
            <li key={item.id} className="grid content-start gap-3 rounded-xl border border-line p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-navy">{item.name}</h3>
                  <p className="text-sm text-ink/70">{item.role}</p>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${style.badge}`}>
                  <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden="true" />
                  {style.label}
                </span>
              </div>
              <p className="font-medium [overflow-wrap:anywhere]">{item.summary}</p>
              {item.details.length ? (
                <ul className="grid gap-1 text-sm text-ink/75 [overflow-wrap:anywhere]">
                  {item.details.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
              <p className="text-xs text-ink/75">
                Checked {time(item.checkedAt)}
                {item.latencyMs !== null ? ` · answered in ${item.latencyMs} ms` : ""}
              </p>
              {item.id === "xero" ? (
                <p>
                  <a className="btn secondary no-underline" href="/api/admin/xero">
                    {item.state === "not_configured" && item.summary === "Not connected" ? "Connect Xero" : "Reconnect Xero"}
                  </a>
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
