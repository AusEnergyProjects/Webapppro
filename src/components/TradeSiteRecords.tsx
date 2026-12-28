"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import type { SiteRecords } from "@/app/api/trade-site-records/route";
import { ASSET_SERVICE_TYPES } from "@/lib/asset-lifecycle.mjs";
import { HANDOVER_ASSET_CATEGORIES } from "@/lib/trade-handover.mjs";
import { useTradeBusiness, useTradeBusinessFetch } from "./TradeBusinessProvider";
import styles from "./TradeHandoverHistory.module.css";

type Props = { user: User; workOrderId: string; onOpenJob: (id: string) => void };
type Result = { ok?: boolean; error?: string; records?: SiteRecords };
const labels = Object.fromEntries(ASSET_SERVICE_TYPES);
const format = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function date(value: string) {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? format.format(parsed) : "Date not recorded";
}

export function TradeSiteRecords(props: Props) {
  const business = useTradeBusiness();
  const [open, setOpen] = useState(false);
  if (business && (business.role !== "owner" || business.ownerUid !== props.user.uid)) return null;
  return <details className={styles.history} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Property history, warranties and servicing</summary>
    {open && <PropertyHistory key={props.user.uid + ":" + props.workOrderId} {...props} />}
  </details>;
}

function PropertyHistory({ user, workOrderId, onOpenJob }: Props) {
  const request = useTradeBusinessFetch();
  const [attempt, setAttempt] = useState(0);
  const [records, setRecords] = useState<SiteRecords>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => { controller.abort(); setError("Loading is taking too long. Check your connection and retry."); }, 25000);
    async function load() {
      try {
        const token = await user.getIdToken();
        if (signal.aborted) return;
        const response = await request("/api/trade-site-records?workOrderId=" + encodeURIComponent(workOrderId),
          { headers: { Authorization: "Bearer " + token }, cache: "no-store", signal });
        const result: Result = await response.json();
        if (signal.aborted) return;
        if (!response.ok || !result.ok || !result.records) throw new Error(result.error || "Could not load this property.");
        setRecords(result.records);
      } catch (failure) {
        if (!signal.aborted) setError(failure instanceof Error ? failure.message : "Could not load this property.");
      } finally { clearTimeout(timer); }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [attempt, request, user, workOrderId]);

  function refresh() { setError(""); setRecords(undefined); setAttempt(n => n + 1); }

  async function update(path: "trade-asset-lifecycle" | "trade-handover", body: object, method = "POST") {
    const token = await user.getIdToken();
    const response = await request("/api/" + path, {
      method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const result: Result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || "Save could not be confirmed. Refresh before trying again.");
  }

  async function save(action: () => Promise<void>, success: string) {
    if (saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      await action();
      setNotice(success);
      refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Save could not be confirmed. Refresh before trying again.");
    } finally { setSaving(false); }
  }

  function addEquipment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (fields.warrantyEnd && fields.installedAt && fields.warrantyEnd < fields.installedAt) {
      setError("The warranty end is before the installation. Check both dates.");
      return;
    }
    void save(async () => {
      if (!records?.pack) await update("trade-handover", { action: "initialize_pack", workOrderId });
      await update("trade-handover", { action: "add_asset", workOrderId, ...fields });
    }, "Equipment added to this job’s handover.");
  }

  function addPlan(event: FormEvent<HTMLFormElement>, asset: SiteRecords["assets"][number]) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const autoCreateEnabled = fields.get("auto") === "on";
    void save(() => update("trade-asset-lifecycle", {
      action: "create_plan", workOrderId: asset.workOrderId, assetId: asset.id, serviceType: fields.get("serviceType"),
      nextDueAt: fields.get("due"), cadenceMonths: Number(fields.get("months")), autoCreateEnabled, jobLeadDays: 14,
    }), autoCreateEnabled ? "Service saved. Automatic job creation is on." : "Service saved. Automatic job creation is off.");
  }

  function completed(event: FormEvent<HTMLFormElement>, jobId: string, planId: string) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void save(() => update("trade-asset-lifecycle", {
      action: "record_service", workOrderId: jobId, planId, servicedAt: fields.get("date"), summary: fields.get("summary"),
    }), "Service recorded and the next due date updated.");
  }

  return <div className={styles.body}>
    {error && <div role="alert">{error} <button type="button" disabled={saving} onClick={refresh}>Refresh records</button></div>}
    {notice && <p role="status">{notice}</p>}
    {!records && !error && <p role="status">Loading this property...</p>}
    {saving && <p role="status">Saving...</p>}
    {records && <>
      <section><h4>Equipment at this address</h4>
        {!records.assets.length && <p>No confirmed equipment yet. Add an installed product to track its warranty and service dates.</p>}
        {records.assets.map(asset => {
          const plans = records.plans.filter(plan => plan.assetId === asset.id);
          const types = ASSET_SERVICE_TYPES.filter(([key]) => !plans.some(plan => plan.serviceType === key));
          const editable = asset.status === "active" && Boolean(asset.workOrderId);
          return <article className={styles.asset} key={asset.id}>
            <strong>{asset.name}{asset.status !== "active" && " · " + asset.status}</strong>
            <small>{asset.serial && "Serial " + asset.serial + " · "}{asset.installed && "Installed " + date(asset.installed) + " · "}
              {asset.warranty ? (asset.warranty < today ? "Warranty ended " : "Warranty ends ") + date(asset.warranty) : "No warranty date"}</small>
            {plans.map(plan => <div className={styles.asset} key={plan.id}>
              <strong>{labels[plan.serviceType] || "Service"} · {plan.paused ? "Paused" : plan.next < today ? "Overdue" : "Due"} {date(plan.next)}</strong>
              <small>Every {plan.months} {plan.months === 1 ? "month" : "months"}. {plan.generated ? "Job already created for this date."
                : plan.auto ? "Automatic job creation " + (plan.paused ? "paused." : plan.lead + " days before each due date.") : "Automatic job creation off."}</small>
              {editable && <>
                {!plan.paused && <details><summary>Record a completed service</summary>
                  <form className="crm-form" onSubmit={event => completed(event, asset.workOrderId, plan.id)}>
                    <label><span>Service date</span><input name="date" type="date" defaultValue={today} max={today} required /></label>
                    <label><span>Work completed, without customer or contact details</span><input name="summary" required maxLength={500} /></label>
                    <small>The next due date moves forward {plan.months} months from this service.</small>
                    <button disabled={saving}>Save completed service</button>
                  </form>
                </details>}
                <button type="button" disabled={saving} onClick={() => void save(() => update("trade-asset-lifecycle", {
                  workOrderId: asset.workOrderId, planId: plan.id, status: plan.paused ? "active" : "paused",
                }, "PATCH"), plan.paused ? "Schedule resumed." : "Schedule paused. Previously created jobs remain in Jobs.")}>
                  {plan.paused ? plan.auto ? "Resume with automatic jobs" : "Resume schedule" : "Pause schedule"}
                </button>
              </>}
            </div>)}
            {editable && types.length > 0 && <details><summary>Set a recurring service</summary>
              <form className="crm-form" onSubmit={event => addPlan(event, asset)}>
                <div className="crm-form-grid">
                  <label><span>Service</span><select name="serviceType">{types.map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
                  <label><span>First due</span><input name="due" type="date" min={today} required /></label>
                  <label><span>Repeat every (months)</span><input type="number" name="months" min={1} max={120} defaultValue={12} required /></label>
                </div>
                <label><input name="auto" type="checkbox" /> Create an unassigned job 14 days before each due date</label>
                <small>Leave this off to save dates only. Record each service to advance the due date. No customer message is sent.</small>
                <button disabled={saving}>Save service schedule</button>
              </form>
            </details>}
            {!asset.workOrderId && <small>Recurring services need equipment linked to a job handover.</small>}
          </article>;
        })}
        {["", "draft", "changes_requested"].includes(records.pack) && <details>
          <summary>Add equipment to this job’s handover</summary>
          <form className="crm-form" onSubmit={addEquipment}>
            {!records.pack && <small>This starts a draft handover for this job.</small>}
            <div className="crm-form-grid">
              <label><span>Product</span><select name="assetCategory" required defaultValue=""><option value="">Choose product</option>{HANDOVER_ASSET_CATEGORIES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <label><span>Brand</span><input name="brand" required maxLength={100} /></label>
              <label><span>Model</span><input name="modelNumber" required maxLength={120} /></label>
              <label><span>Serial number (optional)</span><input name="serialNumber" maxLength={140} /></label>
              <label><span>Installed</span><input type="date" name="installedAt" max={today} required /></label>
              <label><span>Warranty end (optional)</span><input type="date" name="warrantyEnd" /></label>
            </div>
            <button disabled={saving}>{records.pack ? "Add equipment" : "Start draft and add equipment"}</button>
          </form>
        </details>}
      </section>
      {records.events.length > 0 && <section><h4>Recent service history</h4><ul className={styles.list}>{records.events.map(event =>
        <li key={event.id}><span>{event.summary || "Service completed"}<small>{records.assets.find(asset => asset.id === event.assetId)?.name} · {date(event.date)}</small></span></li>
      )}</ul></section>}
      {records.jobs.length > 0 && <section><h4>Other jobs at this address</h4><ul className={styles.list}>{records.jobs.map(job =>
        <li key={job.id}><span>{job.title}<small>{job.number} · {job.stage.replaceAll("_", " ")} · {date(job.created)}</small></span>
          <button type="button" disabled={saving} onClick={() => onOpenJob(job.id)}>Open job</button></li>
      )}</ul></section>}
    </>}
  </div>;
}
