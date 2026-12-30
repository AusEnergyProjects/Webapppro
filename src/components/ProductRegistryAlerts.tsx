"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  CREDITEX_CALCULATOR_REQUIRED_PRODUCT_REGISTRY_CODES,
  CREDITEX_PRODUCT_REGISTRY_REFRESH_DESIGNS,
  type CreditexCalculatorProductRegistryCode,
} from "@/lib/creditex-official-product-registry";
import { gemsCountReview, gemsPublisherNotice } from "@/lib/creditex-gems-count-review";
import styles from "./ProductRegistryAlerts.module.css";

const names: Record<CreditexCalculatorProductRegistryCode, string> = {
  "gems-products": "GEMS appliances",
  "nsw-tessa-products": "NSW TESSA",
  "veu-approved-products": "Victorian Energy Upgrades",
  cer_sres_swh: "Solar hot water",
  "cec-products": "CEC batteries",
  "cer-cec-products": "CER solar equipment",
  "wa-horizon-supported-solutions": "Horizon Power",
  "wa-synergy-supported-solutions": "Synergy",
};

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function productRegistryAlerts(payload: unknown) {
  if (!object(payload) || payload.ok !== true || !Array.isArray(payload.registries)) {
    throw new Error("Missing product register status");
  }
  const rows: unknown[] = payload.registries;
  return CREDITEX_CALCULATOR_REQUIRED_PRODUCT_REGISTRY_CODES.flatMap(code => {
    const matches = rows.filter(item => object(item) && item.registryCode === code);
    const row = matches.length === 1 ? matches[0] : null;
    const readiness = object(row) && object(row.readiness) ? row.readiness : null;
    const mode = CREDITEX_PRODUCT_REGISTRY_REFRESH_DESIGNS[code].refreshMode;
    // A manual or unlicensed connector without a snapshot is a setup task, not a broken automatic import.
    if (mode !== "automatic" && object(row) && row.status === "unavailable" && !row.lastCheckedAt
      && readiness?.refreshReady === false && !row.lastAttempt) return [];
    const attempt = object(row) && object(row.lastAttempt) ? row.lastAttempt.status : null;
    const checked = object(row) && typeof row.lastCheckedAt === "string" ? Date.parse(row.lastCheckedAt) : NaN;
    const lastCheck = Number.isFinite(checked)
      ? new Date(checked).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: "Australia/Sydney" })
      : "";
    if (object(row) && row.status === "current" && lastCheck && (attempt === "success" || attempt === "unchanged")
      && readiness?.calculatorReady === true && (mode === "governed_manual" || readiness.refreshReady === true)) return [];
    const outage = gemsPublisherNotice(row);
    let reason = attempt === "failed" ? "update failed" : object(row) && row.status === "stale" ? "update overdue" : "check required";
    if (outage) {
      reason = outage;
    } else if (code === "gems-products" && object(row)
      && (row.countReviewRequired === true || gemsCountReview([row])?.sources.length)) {
      reason = "Fewer products in the new list. Administrator review required.";
    }
    return [{ code, name: names[code], reason, lastCheck, outage: Boolean(outage) }];
  });
}

export function ProductRegistryAlerts({ gemsReview }: { gemsReview?: ReactNode }) {
  const [issues, setIssues] = useState<ReturnType<typeof productRegistryAlerts> | null>(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch("/api/creditex/official-products", {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        });
        if (!response.ok) throw new Error("Register status unavailable");
        const next = productRegistryAlerts(await response.json());
        if (!controller.signal.aborted) { setIssues(next); setFailed(false); }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void check();
    const timer = window.setInterval(() => { if (!document.hidden) void check(); }, 15 * 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [refresh]);

  if (!failed && !issues?.length) return null;
  const gemsIssue = issues?.find(issue => issue.code === "gems-products");
  return <aside className={styles.alert} aria-label="Product updates">
    <div className={styles.head}>
      <strong role="status">{failed ? "Could not check product updates" : "Product updates need attention"}</strong>
      <button type="button" onClick={() => setRefresh(value => value + 1)}>Check again</button>
    </div>
    {!failed && issues?.map(issue => <div key={issue.code} className={styles.issue}>
      <strong>{issue.name}</strong><span>{issue.reason}</span>
      {issue.lastCheck && <time>Last successful check {issue.lastCheck} (Sydney)</time>}
    </div>)}
    {!failed && gemsIssue && (gemsReview || (!gemsIssue.outage &&
      <p>Creditex admins can review appliance counts in Calculator. Check the official register before relying on an older listing.</p>))}
  </aside>;
}
