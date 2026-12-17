"use client";

import { invoiceRegisterMetrics } from "@/lib/trade-invoice-register";
import { useTradeBusinessFetch } from "./TradeBusinessProvider";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";

type InvoiceItem = {
  id: string; workNumber: string; title: string; customerName: string; protectedJob: boolean;
  stage: string; status: string; invoiceStatus: string; commercialReference: string;
  totalCents: number; paidCents: number; outstandingCents: number; provider: string;
  externalNumber: string; externalUrl: string; dueAt: string; lastError: string; acceptedAt: string; updatedAt: string;
};
type InvoiceResult = {
  ok?: boolean; error?: string; invoices?: InvoiceItem[];
  nextOffset?: number | null;
};

const money = (cents: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(cents / 100);
const statusLabels: Record<string, string> = {
  ready: "Ready to prepare", draft: "Draft", issued: "Awaiting payment", part_paid: "Part paid",
  paid: "Paid", overdue: "Overdue", attention: "Needs attention", not_ready: "Job still underway",
  exporting: "Preparing export", void: "Void",
  part_credited: "Part credited", credited: "Credited",
};

export function TradeInvoiceWorkspace({ user, onOpenJob }: { user: User; onOpenJob: (workOrderId: string) => void }) {
  const fetch = useTradeBusinessFetch();
  const [records, setRecords] = useState<InvoiceItem[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [filter, setFilter] = useState<"action" | "all" | "paid">("action");
  const [search, setSearch] = useState("");

  const load = useCallback(async (signal: AbortSignal) => {
    const token = await user.getIdToken();
    const path = offset ? `/api/trade-invoices?offset=${offset}` : "/api/trade-invoices";
    const response = await fetch(path, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal });
    if (!response.ok) throw new Error("Invoices could not be loaded.");
    const result: InvoiceResult = await response.json();
    if (!result.ok || !Array.isArray(result.invoices)) throw new Error("Invoices could not be loaded.");
    if (signal.aborted) return;
    const page = result.invoices;
    setRecords(previous => {
      if (!offset) return page;
      const byId = new Map(previous.map(item => [item.id, item]));
      for (const item of page) byId.set(item.id, item);
      return Array.from(byId.values());
    });
    setNextOffset(result.nextOffset ?? null);
  }, [fetch, user, offset]);

  useEffect(() => {
    const controller = new AbortController();
    const frame = window.requestAnimationFrame(() => {
      void load(controller.signal).catch(() => {
        if (!controller.signal.aborted) setStatus("Could not load invoices.");
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    });
    return () => { controller.abort(); window.cancelAnimationFrame(frame); };
  }, [load, attempt]);

  function loadPage(value: number) {
    setLoading(true);
    setStatus("");
    if (value === offset) setAttempt(prev => prev + 1);
    else setOffset(value);
  }

  const query = search.trim().toLowerCase();
  const invoices = useMemo(() => records.filter((item) => {
    if (query && !`${item.workNumber} ${item.title} ${item.customerName} ${item.externalNumber}`.toLowerCase().includes(query)) return false;
    if (filter === "paid") return item.status === "paid";
    if (filter === "action") return !["paid", "not_ready", "credited", "void"].includes(item.status);
    return true;
  }), [records, filter, query]);
  const metrics = useMemo(() => invoiceRegisterMetrics(records), [records]);

  if (status && !records.length) return <section className="dashboard-panel invoice-workspace"><p role="alert">{status}</p><button type="button" onClick={() => loadPage(0)}>Try again</button></section>;
  if (loading && !offset) return <section className="dashboard-panel invoice-workspace"><div className="crm-empty"><strong>Opening invoices</strong><span>Loading current job and accounting records.</span></div></section>;
  return <section className="dashboard-panel invoice-workspace">
    <header className="invoice-heading"><div><h2>Invoices</h2><p>New quote acceptances create and email an invoice automatically.</p></div></header>
    {nextOffset !== null && <p role="status">Totals and search cover {records.length} loaded jobs. <button type="button" disabled={loading} onClick={() => loadPage(nextOffset)}>{loading ? "Loading…" : "Load more jobs"}</button></p>}
    <section className="invoice-metrics" aria-label="Invoice summary">
      <article><span>Ready</span><strong>{metrics.ready}</strong><small>Accepted work to prepare</small></article>
      <article className={metrics.attention ? "attention" : ""}><span>Needs attention</span><strong>{metrics.attention}</strong><small>Provider or overdue issue</small></article>
      <article><span>Paid</span><strong>{metrics.paid}</strong><small>Recorded as paid</small></article>
      <article className={metrics.outstandingCents ? "attention" : ""}><span>Outstanding</span><strong>{money(metrics.outstandingCents)}</strong><small>Issued invoices only</small></article>
    </section>
    <div className="invoice-toolbar">
      <label><span>Find an invoice or job</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Job number, customer or invoice" /></label>
      <div role="group" aria-label="Filter invoices">{([['action', 'Action needed'], ['all', 'All'], ['paid', 'Paid']] as const).map(([value, label]) => <button key={value} type="button" className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{label}</button>)}</div>
    </div>
    <div className="invoice-list" role="list" aria-label="Invoice jobs">
      {invoices.length ? invoices.map((item) => <article key={item.id} role="listitem" tabIndex={0}
        onDoubleClick={() => onOpenJob(item.id)} onKeyDown={(event) => { if (event.key === "Enter") onOpenJob(item.id); }}>
        <div><span>{item.workNumber}</span><strong>{item.title}</strong><small>{item.customerName}</small></div>
        <div><span>Invoice</span><strong>{item.externalNumber || item.commercialReference || "Not created"}</strong><small>{item.provider ? `${item.provider.toUpperCase()} | ${statusLabels[item.status] || item.status}` : statusLabels[item.status] || item.status}{item.dueAt ? ` | Due ${new Date(`${item.dueAt}T00:00:00`).toLocaleDateString("en-AU")}` : ""}</small>{item.lastError && <em>{item.lastError === "ACCEPTED_INVOICE_CONFLICT" ? "Acceptance recorded. Confirm the existing invoice before payment." : "The last invoice sync needs attention."}</em>}</div>
        <div><span>Total</span><strong>{item.externalNumber || item.commercialReference || item.totalCents ? money(item.totalCents) : "Not ready"}</strong><small>{item.outstandingCents ? `${money(item.outstandingCents)} outstanding` : item.status === "credited" ? "Credited in full" : item.status === "paid" ? "Paid in full" : item.status === "void" ? "Void" : item.status === "attention" ? "Check invoice" : "No balance due"}</small></div>
        <button type="button" onClick={() => onOpenJob(item.id)}>{item.externalNumber || item.commercialReference ? "Open invoice" : "Open job"}</button>
      </article>) : <div className="crm-empty"><strong>No invoices in this view</strong><span>{nextOffset !== null ? "Load more jobs or change the filters." : "Try a different filter or search."}</span></div>}
    </div>
    {status && <p className="crm-inline-status" role="status">{status}</p>}
  </section>;
}
