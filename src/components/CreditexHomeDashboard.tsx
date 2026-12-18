"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import styles from "./CreditexHomeDashboard.module.css";

type Destination = "cases" | "operations" | "submissions" | "connect" | "tasks" | "team" | "forms" | "settings" | 'profile' | 'calculator' | 'map' | 'customers';
type AuditDashboard = { awaitingAudit: number; correctionsRequired: number; auditCompleted: number; readyForSubmission: number; inProgress: number; total: number; countsUnit: "activities" };
function validDashboard(value: unknown): value is AuditDashboard {
  if (!value || typeof value !== "object" || !("countsUnit" in value) || value.countsUnit !== "activities") return false;
  const counts = ["awaitingAudit", "correctionsRequired", "auditCompleted", "readyForSubmission", "inProgress", "total"];
  return counts.every(key => { const entry = Object.getOwnPropertyDescriptor(value, key)?.value; return typeof entry === "number" && Number.isSafeInteger(entry) && entry >= 0; });
}
export function CreditexHomeDashboard({ user, canManageTeam, onNavigate, onAudit, canAccess = () => true }: {
  user: User; canManageTeam: boolean; onNavigate: (tab: Destination) => void; onAudit?: (stage: 'awaiting' | 'completed', emptyForUid?: string) => void; canAccess?: (tab: Destination) => boolean;
}) {
  const [loaded, setLoaded] = useState<{ uid: string; dashboard: AuditDashboard } | null>(null);
  const dashboard = loaded?.uid === user.uid ? loaded.dashboard : null;
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const canViewJobs = canAccess('cases');
  useEffect(() => {
    if (!canViewJobs) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await user.getIdToken();
        if (controller.signal.aborted) return;
        const response = await fetch("/api/creditex/job-audit?view=dashboard", { signal: controller.signal, headers: { Authorization: "Bearer " + token }, cache: "no-store" });
        const result: { ok: boolean; dashboard?: unknown; error?: string } = await response.json();
        if (!response.ok || result.ok !== true || !validDashboard(result.dashboard)) throw new Error(result.error || "Your compliance workload could not be loaded.");
        if (!controller.signal.aborted) { setLoaded({ uid: user.uid, dashboard: result.dashboard }); setError(""); }
      } catch (failure) { if (!controller.signal.aborted) { setLoaded(null); setError(failure instanceof Error ? failure.message : "Your compliance workload could not be loaded."); } }
    })();
    return () => controller.abort();
  }, [user, reload, canViewJobs]);
  function openAudit(stage: "awaiting" | "completed") {
    if (!onAudit) return onNavigate("cases");
    const count = stage === "awaiting" ? dashboard?.awaitingAudit : dashboard?.auditCompleted;
    onAudit(stage, count === 0 ? user.uid : undefined);
  }
  const metrics = [
    { key: "awaitingAudit", label: "Awaiting audit", destination: "cases", audit: "awaiting" },
    { key: "correctionsRequired", label: "Corrections required", destination: "operations" },
    { key: "auditCompleted", label: "Audits completed", destination: "cases", audit: "completed" },
    { key: "readyForSubmission", label: "Ready for submission", destination: "submissions" },
  ] as const;
  const actions = [
    { tab: "cases", title: "Audit a job", icon: "✓" },
    { tab: "tasks", title: "My tasks & team", icon: "☷" },
    { tab: "calculator", title: "Calculator", icon: "▦" },
    { tab: "map", title: "Customer & job map", icon: "⌖" },
    { tab: "submissions", title: "Activity submissions", icon: "↗" },
  ] as const;
  const shortcuts = actions.filter(action => canAccess(action.tab));
  return <div className={styles.home}>
    <header className={styles.heading}>
      <h1>Home dashboard</h1>
      {canViewJobs && <button type="button" onClick={() => onNavigate("cases")}>Open jobs</button>}
    </header>
    {canViewJobs && error && <div className={styles.error} role="alert">{error}<button type="button" onClick={() => setReload(value => value + 1)}>Retry</button></div>}
    <div className={styles.grid}>
      {canViewJobs && <section className={styles.card}>
        <header><h2>Job activities</h2><button type="button" onClick={() => { setLoaded(null); setReload(value => value + 1); }}>Refresh</button></header>
        <p role="status">{dashboard ? dashboard.total + " current job activities · " + dashboard.inProgress + " still in progress" : error ? "Workload unavailable." : "Loading current compliance workload..."}</p>
        <div className={styles.metrics}>{metrics.filter(metric => canAccess(metric.destination)).map(metric =>
          <button type="button" key={metric.key} onClick={() => "audit" in metric ? openAudit(metric.audit) : onNavigate(metric.destination)}>
            <span>{metric.label}</span>
            {dashboard && <span role="meter" aria-label={metric.label} aria-valuemin={0} aria-valuemax={Math.max(dashboard.total, 1)} aria-valuenow={dashboard[metric.key]}>
              <i style={{ width: (dashboard.total ? Math.min(100, dashboard[metric.key] / dashboard.total * 100) : 0) + "%" }}/>
            </span>}
            <strong>{dashboard ? dashboard[metric.key] : error ? "Unavailable" : "..."}</strong>
            <b aria-hidden="true">›</b>
          </button>)}</div>
        <p>Counts are per activity. Audited work can also be ready for submission.</p>
      </section>}
      {shortcuts.length > 0 && <section className={styles.card}>
        <h2>Quick actions</h2>
        <div className={styles.actions}>
          {shortcuts.map(action => <button key={action.tab} type="button" onClick={() => action.tab === "cases" ? openAudit("awaiting") : onNavigate(action.tab)}>
            <i aria-hidden="true">{action.icon}</i><strong>{action.title}</strong>
          </button>)}
        </div>
      </section>}
    </div>
    <details className={styles.more} open={!canViewJobs && !shortcuts.length}>
      <summary>Contacts, forms &amp; settings</summary>
      <div className={styles.links}>
        {canAccess('customers') && <button type="button" onClick={() => onNavigate('customers')}>Customers <b aria-hidden="true">→</b></button>}
        {canAccess('connect') && <button type="button" onClick={() => onNavigate("connect")}>Customers & team <b aria-hidden="true">→</b></button>}
        {canAccess('forms') && <button type="button" onClick={() => onNavigate("forms")}>Forms &amp; activity requirements <b aria-hidden="true">→</b></button>}
        {canManageTeam && <button type="button" onClick={() => onNavigate("team")}>Team members <b aria-hidden="true">→</b></button>}
        <button type="button" onClick={() => onNavigate('profile')}>My profile &amp; appearance <b aria-hidden="true">→</b></button>
      </div>
    </details>
  </div>;
}
