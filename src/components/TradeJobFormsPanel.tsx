"use client";

import { useTradeBusiness, useTradeBusinessFetch } from "./TradeBusinessProvider";
import { TradeJobFormLibrary } from "./TradeJobFormLibrary";
import { TradeSafetyChecksPanel } from "./TradeSafetyChecksPanel";
import type { TradeJobFormLibraryOption } from "@/lib/trade-job-form-library";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { businessFormPages, type BusinessFormField } from '@/lib/trade-business-form-design';
import { visibleTradeFormFields } from '@/lib/trade-form-library.mjs';
import { useFormTimeTracking, WorkTimeStatus } from "./TradeWorkTimeTracking";
import { WattzunFormAssistButton } from "./WattzunFormAssistButton";
import { WATTZUN_FORM_SAVED_EVENT, readWattzunFormSaved, dispatchWattzunFormNativeSaved } from "@/lib/wattzun-form-client";

type Field = BusinessFormField;
const sameAnswers = (left: Record<string, string | boolean>, right: Record<string, string | boolean>) => Object.keys(left).length === Object.keys(right).length && Object.entries(left).every(([key, value]) => right[key] === value);
type Template = { key: string; version: number; name: string; jurisdiction: string; description: string; guidance: string; fieldCount: number };
type FormRecord = { id: string; templateKey: string; templateVersion: number; templateName: string; jurisdiction: string; template: { guidance: string; fields: Field[] }; answers: Record<string, string | boolean>; status: string; revision: number; ready: boolean; missing: string[]; completedAt: string; amendmentNumber?: number; amendedAt?: string };
type Result = { businessReportRecipient?: string; delivery?: { status: string; message: string }; ok?: boolean; jobProgress?: { pending?: boolean }; protectedJob?: boolean; serviceCategory?: string; templates?: Template[]; forms?: FormRecord[]; error?: string };

export function TradeJobFormsPanel({ loadBusiness = true, loadSafety = true, target, onCloseLibrary, page, user, workOrderId, readOnly = false, canManageSafetyDelivery = false, libraryOpen: controlledLibraryOpen, onLibraryOpenChange, onChanged }: { loadBusiness?: boolean; loadSafety?: boolean; target?: string; onCloseLibrary?: () => void; page?: "safety" | "business" | "library"; user: User; workOrderId: string; readOnly?: boolean; canManageSafetyDelivery?: boolean; libraryOpen?: boolean; onLibraryOpenChange?: (open: boolean) => void; onChanged?: () => Promise<void> }) {
  const fetch = useTradeBusinessFetch();
  const [result, setResult] = useState<Result>({ templates: [], forms: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState("");
  const [libraryRevision, setLibraryRevision] = useState(0);
  const attachmentInFlight = useRef(false);
  const [libraryOpen, setLibraryOpen] = useState<boolean>();

  const includeReportRecipient = canManageSafetyDelivery && page === "business";
  const request = useCallback(async (method: "GET" | "POST" | "PATCH" = "GET", body?: Record<string, unknown>) => {
    if (readOnly && method !== "GET" && !(canManageSafetyDelivery && (body?.action === "revise" || body?.action === "email_revision"))) throw new Error("These field forms are view only.");
    const token = await user.getIdToken();
    const response = await fetch(method === "GET" ? `/api/trade-job-forms?workOrderId=${encodeURIComponent(workOrderId)}${includeReportRecipient ? "&includeReportRecipient=1" : ""}` : "/api/trade-job-forms", {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify({ ...body, workOrderId }) : undefined,
      cache: "no-store",
    });
    const next = await response.json().catch(() => ({})) as Result;
    if (!response.ok) throw new Error(next.error || "The field forms could not be loaded.");
    setResult(next);
    return next;
  }, [canManageSafetyDelivery, includeReportRecipient, fetch, readOnly, user, workOrderId]);

  useEffect(() => {
    if (!loadBusiness) return;
    let active = true;
    const frame = window.requestAnimationFrame(() => void request()
      .catch((error) => active && setStatus(error instanceof Error ? error.message : "The field forms could not be loaded."))
      .finally(() => active && setLoading(false)));
    return () => { active = false; window.cancelAnimationFrame(frame); };
  }, [loadBusiness, request]);

  async function acknowledgeSave(result: Result, success: string) {
    const acknowledgement = result.jobProgress?.pending ? `${success} Job status is waiting to sync.` : success;
    setStatus(acknowledgement);
    try { await onChanged?.(); }
    catch { setStatus(`${acknowledgement} The latest job details could not be refreshed. Reopen the job to check its status.`); }
  }

  async function attach(option: TradeJobFormLibraryOption, revision?: number) {
    if (readOnly || attachmentInFlight.current || (option.added && option.selection.kind !== "safety-check") || option.unavailableReason) return;
    attachmentInFlight.current = true; setBusy(`start:${option.id}`); setStatus(`Adding ${option.name}...`);
    let attached = false;
    try {
      const selection = option.selection;
      if (selection.kind === "business") {
        const next = await request("POST", { templateKey: selection.templateKey, templateVersion: selection.templateVersion });
        attached = true; await acknowledgeSave(next, `${option.name} added to this job.`);
      } else {
        const token = await user.getIdToken();
        async function mutate(endpoint: string, body: Record<string, unknown>) {
          const response = await fetch(endpoint, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ ...body, workOrderId }), cache: "no-store" });
          const next = await response.json() as { ok?: boolean; error?: string };
          if (!response.ok || !next.ok) throw new Error(next.error || "This form could not be added.");
          return next;
        }
        if (selection.kind === "piesa") {
          await mutate("/api/trade-veu-electrical-assessments", { action: "start" }); attached = true;
        } else if (selection.kind === "safety-check") {
          let instance: number | undefined;
          if (option.added) {
            const existing = await fetch(`/api/trade-safety-checks?workOrderId=${encodeURIComponent(workOrderId)}`,
              { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
            const checks = await existing.json();
            if (!existing.ok || !Array.isArray(checks.records)) throw new Error("Could not load existing checks. Try again.");
            instance = checks.records.filter((item: { kind: string }) => item.kind === selection.checkKind).length + 1;
          }
          await mutate("/api/trade-safety-checks", { action: "start", kind: selection.checkKind, instance }); attached = true;
        } else {
          if (!Number.isSafeInteger(revision)) throw new Error("Refresh the form library before adding this form.");
          await mutate("/api/field/job-activities", selection.kind === "rental"
            ? { kind: "rental", moduleKey: selection.moduleKey, expectedRevision: revision }
            : { kind: "program", programTemplateId: selection.programTemplateId, activityTemplateId: selection.activityTemplateId, variantId: selection.variantId, expectedRevision: revision });
          attached = true;
          if (selection.kind === "creditex") {
            const response = await fetch(`/api/trade-activity-forms?workOrderId=${encodeURIComponent(workOrderId)}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
            const list = await response.json() as { records?: Array<{ intentId: string; activityTemplateId: string }>; error?: string };
            if (!response.ok) throw new Error(list.error || "The activity form could not be opened.");
            const record = list.records?.find(item => item.activityTemplateId === selection.activityTemplateId);
            if (!record?.intentId) throw new Error("The saved activity could not be found. Refresh the job to continue.");
            await mutate("/api/trade-activity-forms", { action: "open", intentId: record.intentId, variantId: selection.variantId });
          }
        }
        await acknowledgeSave({}, `${option.name} added to this job.`);
      }
      onCloseLibrary?.();
    } catch (error) {
      const detail = error instanceof Error ? error.message : "The form could not be added.";
      setStatus(attached ? `The activity is saved on this job, but its form needs attention: ${detail}` : detail);
      if (attached) { try { await onChanged?.(); } catch { /* The saved attachment remains visible on reopening. */ } }
    } finally { attachmentInFlight.current = false; setBusy(""); setLibraryRevision(value => value + 1); }
  }

  async function download(form: FormRecord, version: number) {
    setBusy("pdf"); setStatus("");
    try {
      const query = new URLSearchParams({ mode: "pdf", workOrderId, formId: form.id, version: String(version) });
      const response = await fetch("/api/trade-job-forms?" + query, {
        headers: { Authorization: `Bearer ${await user.getIdToken()}` }, cache: "no-store" });
      if (!response.ok || !response.headers.get("Content-Type")?.includes("application/pdf")) throw new Error("Could not download the saved report.");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `${form.templateName}-v${version + 1}.pdf`; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) { setStatus(error instanceof Error ? error.message : "Report unavailable."); }
    finally { setBusy(""); }
  }

  async function retryEmail(form: FormRecord) {
    if (!result.businessReportRecipient || !form.amendmentNumber || busy) return;
    if (!window.confirm(`Send V${form.amendmentNumber + 1} to ${result.businessReportRecipient}? A previously accepted email will not be sent again.`)) return;
    setBusy("email"); setStatus("Checking delivery...");
    try {
      const next = await request("PATCH", { action: "email_revision", formKey: "business:" + form.id,
        version: form.amendmentNumber, expectedRecipientEmail: result.businessReportRecipient });
      setStatus(next.delivery?.message || "Delivery is unconfirmed. Check sent mail.");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Check sent mail before trying again."); }
    finally { setBusy(""); }
  }

  async function save(formId: string, baseRevision: number, answers: Record<string, string | boolean>, complete: boolean, version?: number) {
    if (readOnly && !(canManageSafetyDelivery && version !== undefined)) return null;
    setBusy(`save:${formId}`); setStatus(complete ? "Checking and completing the field form..." : "Saving the field form...");
    try { const next = await request("PATCH", version !== undefined
      ? { action: "revise", formKey: "business:" + formId, version, answers, expectedRecipientEmail: result.businessReportRecipient }
      : { formId, baseRevision, answers, complete, ...(includeReportRecipient ? { includeReportRecipient: true } : {}) });
      await acknowledgeSave(next, version !== undefined ? `V${version + 2} saved. ${next.delivery?.message || "Check sent mail to confirm delivery."}` : complete ? "Field form completed." : "Field form saved."); return next.forms?.find(form => form.id === formId) ?? null; }
    catch (error) { setStatus(error instanceof Error ? error.message : "The field form could not be saved."); return null; }
    finally { setBusy(""); }
  }

  const reloadForm = useCallback(async (formId: string) => (await request()).forms?.find(form => form.id === formId) ?? null, [request]);

  if (!loadBusiness && !loadSafety && page !== "library") return null;
  const showLibrary = controlledLibraryOpen ?? libraryOpen ?? !result.forms?.length;

  return <div className="crm-job-forms">
    {loadSafety && <div hidden={Boolean(page && page !== "safety")}><TradeSafetyChecksPanel showList={!page || page === "safety"} target={target?.startsWith("safety:") ? target.slice(7) : undefined} user={user} workOrderId={workOrderId} readOnly={readOnly} canManageDelivery={canManageSafetyDelivery} refreshKey={libraryRevision} onChanged={onChanged} /></div>}
    <div hidden={Boolean(page && page !== "business")}>
      {loadBusiness && loading && <div className="crm-empty"><strong role="status">Opening forms...</strong></div>}
      <section className="crm-active-forms" id="job-files-business" tabIndex={-1}>
        {result.forms?.map(form => <div key={form.id} hidden={Boolean(target && target !== "business:" + form.id)}>
          <JobForm userUid={user.uid} onReload={reloadForm} form={form} workOrderId={workOrderId}
            focused={target === "business:" + form.id} disabled={Boolean(busy)} readOnly={readOnly}
            canRevise={canManageSafetyDelivery} recipient={result.businessReportRecipient} onEmail={() => void retryEmail(form)} onDownload={version => void download(form, version)} onSave={save} />
        </div>)}
      </section>
    </div>
    {!readOnly && <details hidden={Boolean(page && page !== "library")} id="job-files-form-library" className="crm-field-secondary" open={showLibrary} onToggle={event => {
      if (event.currentTarget.open === showLibrary) return;
      setLibraryOpen(event.currentTarget.open);
      onLibraryOpenChange?.(event.currentTarget.open);
    }}>
      <summary>Add form</summary>
      {showLibrary && <TradeJobFormLibrary user={user} workOrderId={workOrderId} serviceCategory={result.serviceCategory || "other"} selectedIds={[]} disabled={Boolean(busy)} refreshKey={libraryRevision} onSelect={attach} />}

    </details>}
    {status && <p className="crm-inline-status" role="status">{status}</p>}
  </div>;
}

function JobForm({ canRevise, recipient, onEmail, onDownload, focused, form, userUid, workOrderId, disabled, readOnly, onSave, onReload }: { canRevise: boolean; recipient?: string; onEmail: () => void; focused: boolean; onDownload: (version: number) => void; form: FormRecord; userUid: string; workOrderId: string; disabled: boolean; readOnly: boolean; onSave: (id: string, revision: number, answers: Record<string, string | boolean>, complete: boolean, version?: number) => Promise<FormRecord | null>; onReload: (formId: string) => Promise<FormRecord | null> }) {
  const [answers, setAnswers] = useState<Record<string, string | boolean>>(form.answers || {});
  const business = useTradeBusiness();
  const scopeId = business?.ownerUid;
  const saved = useRef(form);
  const answerRef = useRef(answers);
  const [assistantUpdate, setAssistantUpdate] = useState("");
  const busyRef = useRef(disabled);
  useEffect(() => { busyRef.current = disabled; }, [disabled]);
  const reloadAnswers = useCallback(async () => {
    const before = answerRef.current;
    if (busyRef.current || !sameAnswers(before, saved.current.answers)) { setAssistantUpdate("Wattzun saved new answers. Your unsaved edits are kept. Load the saved answers when you are ready."); return; }
    try {
      const next = await onReload(form.id);
      if (!next) throw new Error("The saved form could not be found.");
      if (answerRef.current !== before || busyRef.current) { setAssistantUpdate("Wattzun saved new answers. Your unsaved edits are kept. Load the saved answers when you are ready."); return; }
      saved.current = next; answerRef.current = next.answers; setAnswers(next.answers); setAssistantUpdate("");
    } catch (error) { setAssistantUpdate(error instanceof Error ? error.message : "The saved answers could not be loaded."); }
  }, [onReload, form.id]);
  useEffect(() => {
    const refresh = (event: Event) => {
      const detail = event instanceof CustomEvent ? readWattzunFormSaved(event.detail) : null;
      if (detail?.portal === "trade" && detail.scopeId === scopeId && detail.formKind === "job_form" && detail.formId === form.id && detail.jobId === workOrderId) void reloadAnswers();
    };
    window.addEventListener(WATTZUN_FORM_SAVED_EVENT, refresh);
    return () => window.removeEventListener(WATTZUN_FORM_SAVED_EVENT, refresh);
  }, [scopeId, form.id, workOrderId, reloadAnswers]);
  async function saveAnswers(complete: boolean) {
    const current = answerRef.current;
    const next = await onSave(form.id, saved.current.revision, current, complete);
    if (!next) return false;
    saved.current = next;
    if (answerRef.current === current) { answerRef.current = next.answers; setAnswers(next.answers); }
    if (scopeId) dispatchWattzunFormNativeSaved({ portal: "trade", scopeId, formKind: "job_form", formId: next.id, oldFormId: form.id, jobId: workOrderId });
    setAssistantUpdate(""); return true;
  }
  async function loadAssistantAnswers() {
    if (busyRef.current) return;
    if (!sameAnswers(answerRef.current, saved.current.answers) && !window.confirm("Load the saved answers and replace your unsaved edits in this form?")) return;
    const before = answerRef.current;
    try { const next = await onReload(form.id); if (answerRef.current !== before || busyRef.current) { setAssistantUpdate("Your newer edits are kept. Load the saved answers when you are ready."); return; } if (next) { saved.current = next; answerRef.current = next.answers; setAnswers(next.answers); setAssistantUpdate(""); } }
    catch (error) { setAssistantUpdate(error instanceof Error ? error.message : "The saved answers could not be loaded."); }
  }
  const [open, setOpen] = useState(form.status !== "complete");
  const [revising, setRevising] = useState(false);
  const locked = disabled || (form.status === "complete" ? !revising || !canRevise : readOnly);
  async function revise() {
    const next = await onSave(form.id, saved.current.revision, answerRef.current, true, saved.current.amendmentNumber || 0);
    if (next) {
      saved.current = next; answerRef.current = next.answers; setAnswers(next.answers); setRevising(false);
    }
  }
  const [pageIndex, setPageIndex] = useState(0);
  const pages = businessFormPages(visibleTradeFormFields(form.template, answers));
  const page = pages[Math.min(pageIndex, Math.max(0, pages.length - 1))];
  const timing = useFormTimeTracking({ formKind: "job_form", formId: form.id, workOrderId, pageKey: page?.key || "form", pageTitle: page?.title || form.templateName,
    enabled: open && !readOnly && form.status !== "complete", activateOnOpen: false });
  function change(key: string, value: string | boolean) { setAnswers(current => { const next = { ...current, [key]: value }; const visible = new Set(visibleTradeFormFields(form.template, next).map((field: Field) => field.key)); const cleaned = Object.fromEntries(Object.entries(next).filter(([key]) => visible.has(key))); answerRef.current = cleaned; return cleaned; }); }
  async function completeForm() { if (await saveAnswers(true)) timing.markCompleted(); }
  function submit(event: FormEvent<HTMLFormElement>, complete: boolean) { event.preventDefault(); if (!readOnly && form.status !== "complete") void saveAnswers(complete); }
  return <details className={`crm-job-form status-${form.status}`} open={focused || open} onToggle={event => setOpen(event.currentTarget.open)} {...timing.bind}>
    <summary><span><strong>{form.templateName}</strong><small>{form.jurisdiction} | Version {form.templateVersion}</small></span><b>{form.status === "complete" ? "Complete" : readOnly ? "View only" : form.ready ? "Ready to complete" : `${form.missing.length} required`}</b></summary>
    <div>{form.status === "complete" && <div className="crm-job-form-actions">
      <button type="button" disabled={disabled} onClick={() => onDownload(form.amendmentNumber || 0)}>Download PDF V{(form.amendmentNumber || 0) + 1}</button>
      {Boolean(form.amendmentNumber) && <details><summary>Previous reports</summary>
        {Array.from({ length: form.amendmentNumber || 0 }, (_, index) => <button type="button" key={index}
          disabled={disabled} onClick={() => onDownload(index)}>V{index + 1}</button>)}
      </details>}
      {canRevise && !recipient && <small>Check your report access and the customer email before issuing a revision.</small>}
      {canRevise && !revising && <button type="button" disabled={disabled || !recipient} onClick={() => setRevising(true)}>Edit completed form</button>}
      {canRevise && !revising && recipient && Boolean(form.amendmentNumber) && <button type="button" disabled={disabled} onClick={onEmail}>Retry email</button>}
      {revising && <button type="button" disabled={disabled} onClick={() => {
        answerRef.current = saved.current.answers; setAnswers(saved.current.answers); setRevising(false);
      }}>Cancel changes</button>}
    </div>}<p>{form.template.guidance}</p>{assistantUpdate && <p role="status">{assistantUpdate} <button type="button" disabled={disabled} onClick={() => { void loadAssistantAnswers(); }}>Load saved answers</button></p>}{pages.length > 1 && <nav aria-label="Form pages">{pages.map((item, index) => <button type="button" key={item.key} aria-current={page === item ? 'step' : undefined} onClick={() => setPageIndex(index)}>{index + 1}. {item.title}</button>)}</nav>}<h5>{page?.title}</h5><form onSubmit={(event) => submit(event, false)}>{(page?.fields || []).map((field) => <label className={field.type === "textarea" ? "wide" : ""} key={field.key}>{field.type === "checkbox" ? <><input type="checkbox" required={field.required} checked={answers[field.key] === true} disabled={locked} onChange={(event) => change(field.key, event.target.checked)} /><span>{field.label}{field.required ? " *" : ""}</span></> : <><span>{field.label}{field.required ? " *" : ""}</span>{field.type === "textarea" ? <textarea rows={3} required={field.required} maxLength={field.maxLength || 1200} value={String(answers[field.key] || "")} disabled={locked} onChange={(event) => change(field.key, event.target.value)} /> : field.type === "select" ? <select required={field.required} value={String(answers[field.key] || "")} disabled={locked} onChange={(event) => change(field.key, event.target.value)}><option value="">Choose one</option>{(field.options || []).map((option) => <option key={option}>{option}</option>)}</select> : <input type={field.type === "date" ? "date" : "text"} required={field.required} maxLength={field.maxLength || 240} value={String(answers[field.key] || "")} disabled={locked} onChange={(event) => change(field.key, event.target.value)} />}</>}</label>)}
      {revising && canRevise && <div className="crm-job-form-actions">
        {recipient && <small>Send the revised PDF to {recipient}</small>}
        <button type="button" disabled={disabled || !recipient || sameAnswers(answers, form.answers)}
          onClick={() => void revise()}>Save V{(form.amendmentNumber || 0) + 2} and email PDF</button>
      </div>}
      {!readOnly && form.status !== "complete" && <div className="crm-job-form-actions"><WattzunFormAssistButton userUid={userUid} formKind="job_form" jobId={workOrderId} disabled={disabled} beforeOpen={async () => sameAnswers(answerRef.current, saved.current.answers) || await saveAnswers(false) ? form.id : null} /><button disabled={disabled} formNoValidate>Save draft</button><button className="complete" type="button" disabled={disabled} onClick={(event) => { const parent = event.currentTarget.closest("form"); if (parent?.reportValidity()) void completeForm(); }}>Check and complete</button></div>}
    </form>{open && <WorkTimeStatus />}</div>
  </details>;
}
