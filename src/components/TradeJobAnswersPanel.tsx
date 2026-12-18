"use client";

import { useEffect, useId, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import type { JobAnswersRequest, JobAnswerForm, JobAnswersResult } from '@/lib/trade-job-answers';
import { JobAnswersHttpError, type JobFormIndex } from "@/lib/trade-job-form-summary";
import { useTradeBusinessFetch } from './TradeBusinessProvider';
import styles from './TradeJobAnswersPanel.module.css';

function displayedDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });
}

type FormList = JobAnswersResult & { removed?: string[] };
function summary(index: JobFormIndex): FormList {
  return { forms: index.forms.map(item => ({ ...item, sections: [],
    source: item.versionNumber && /^(business|safety|rental):/.test(item.key) ? item.source + " · V" + item.versionNumber : item.source })), errors: [],
    removed: index.forms.filter(item => item.removed).map(item => item.removalKey) };
}

export function TradeJobAnswersPanel({ initialIndex, active: visiblePage, refreshKey, user, workOrderId, onOpen, onAdd, onAddActivity, canManage, onChanged, supportReadOnly }: {
  initialIndex?: JobFormIndex; active: boolean; refreshKey: number; supportReadOnly?: boolean; user: User; workOrderId: string; onOpen?: (key: string) => void; onAdd?: () => void;
  onAddActivity?: () => void; canManage?: boolean; onChanged?: () => Promise<void>;
}) {
  const request = useTradeBusinessFetch();
  const headingId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [load, setLoad] = useState<{ workOrderId: string; request: typeof request; uid: string; result: FormList } | null>(null);
  const [selected, setSelected] = useState("");
  const [confirming, setConfirming] = useState("");
  const [notice, setNotice] = useState("");
  const previousIndex = useRef<JobFormIndex | undefined>(undefined);
  useEffect(() => {
    if (visiblePage || (!selected && !confirming)) return;
    const frame = window.requestAnimationFrame(() => { setSelected(""); setConfirming(""); });
    return () => window.cancelAnimationFrame(frame);
  }, [visiblePage, selected, confirming]);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const read: JobAnswersRequest = async <T,>(path: string): Promise<T> => {
      const response = await request(path, { method: 'GET', headers: { Authorization: `Bearer ${await user.getIdToken()}` }, cache: 'no-store', signal: controller.signal });
      const body = await response.json();
      if (!response.ok) throw new JobAnswersHttpError(typeof body?.error === 'string' ? body.error : 'The saved forms could not be loaded.', response.status);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('The saved forms response was invalid.');
      return body as T;
    };
    const embedded = initialIndex?.workOrderId === workOrderId && previousIndex.current !== initialIndex ? initialIndex : null;
    let available: FormList | undefined;
    async function fetchList() {
      const index = embedded ?? await read<JobFormIndex>(`/api/trade-job-forms?mode=index&workOrderId=${encodeURIComponent(workOrderId)}`);
      if (!active) return;
      if (index.workOrderId !== workOrderId || !Array.isArray(index.forms)) throw new Error("The forms did not match this job.");
      previousIndex.current = initialIndex;
      const result = summary(index);
      const publish = (result: FormList) => { if (active) setLoad({ workOrderId, request, uid: user.uid, result }); };
      available = result;
      publish(result);
      if (!supportReadOnly && !index.hasActivities && !index.forms.some(form => form.key.startsWith("swms:"))) return;
      // The older answer viewer is only needed for support, SWMS and governed activities.
      const { loadJobAnswers, loadJobActivities } = await import('@/lib/trade-job-answers');
      if (!active) return;
      const details = supportReadOnly || index.forms.some(form => form.key.startsWith("swms:"))
        ? await loadJobAnswers(read, workOrderId) : await loadJobActivities(read, workOrderId);
      const existing = new Map(details.forms.map(item => [item.key, item]));
      publish({ ...result, errors: details.errors, forms: [
        ...result.forms.map(item => {
          const detail = existing.get(item.key);
          if (!detail) return item;
          return /^(business|safety|rental):/.test(item.key) ? { ...item, sections: detail.sections } : detail;
        }),
        ...details.forms.filter(item => /^(pack|activity|planned):/.test(item.key)),
      ] });
    }
    void fetchList().catch(error => {
      if (active) setLoad({ workOrderId, request, uid: user.uid, result: { ...available, forms: available?.forms ?? [],
        errors: [error instanceof Error ? error.message : 'The saved forms could not be loaded.'] } });
    });
    return () => { active = false; controller.abort(); };
  }, [request, retry, user, workOrderId, refreshKey, initialIndex, supportReadOnly]);
  const result = load?.workOrderId === workOrderId && load.request === request && load.uid === user.uid ? load.result
    : initialIndex?.workOrderId === workOrderId && !retry ? summary(initialIndex) : null;
  const form = result?.forms.find(item => item.key === selected);
  function refresh() { setLoad(null); setRetry(value => value + 1); }
  const keyFor = (item: JobAnswerForm) => item.removalKey || item.key;
  const removed = new Set(result?.removed);
  const visible = result?.forms.filter(item => !removed.has(keyFor(item))) || [];
  const archived = result?.forms.filter(item => removed.has(keyFor(item))) || [];
  async function change(item: JobAnswerForm, restore: boolean) {
    const formKey = keyFor(item);
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await request("/api/trade-job-forms", { method: "PATCH",
        headers: { Authorization: `Bearer ${await user.getIdToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ workOrderId, formKey, action: restore ? "restore" : "remove" }) });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error(body.error || "The form could not be updated.");
      setSelected(""); setConfirming("");
      setLoad(previous => previous && previous.workOrderId === workOrderId ? { ...previous,
        result: { ...previous.result, removed: restore
          ? previous.result.removed?.filter(key => key !== formKey)
          : [...previous.result.removed || [], formKey] } } : previous);
      setNotice(item.title + (restore ? " restored." : " removed. You can restore it from Removed forms."));
      await onChanged?.();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The form could not be updated."); }
    finally { setBusy(false); }
  }
  function row(item: JobAnswerForm, restore = false) {
    const managed = /^(business|safety|rental):/.test(item.key);
    const editable = managed && canManage && item.status !== "Previous report";
    const review = (supportReadOnly && item.sections.length > 0) || item.key.startsWith("swms:") && item.sections.length > 0 || /^(pack|planned|activity):/.test(item.key);
    return <li className={styles.entry} key={item.key}>
      <div><strong>{item.title}</strong><small>{item.source}{item.recordedAt ? " · " + displayedDate(item.recordedAt) : ""}</small></div>
      <span className={styles.status}>{item.status}</span>
      <div className={styles.actions}>
        {!restore && review && <button type="button" onClick={() => setSelected(item.key)}>View</button>}
        {!restore && onOpen && !(supportReadOnly && review) && <button type="button" disabled={busy} onClick={() => onOpen(item.key)}>
          {editable ? item.status === "Complete" ? "View or revise" : "Edit" : "Open"}</button>}
        {canManage && managed && (confirming === item.key && !restore ?
          <div role="group" aria-label="Confirm form removal" className={styles.actions}>
            <span>{item.key.startsWith("rental:") ? "Remove the entire rental assessment?" : "Remove this form?"} Issued reports stay on file.</span>
            <button type="button" disabled={busy} onClick={() => setConfirming("")}>Cancel</button>
            <button type="button" disabled={busy} onClick={() => void change(item, false)}>{busy ? "Removing…" : "Confirm removal"}</button>
          </div> :
          <button type="button" disabled={busy} onClick={() => { setNotice(""); setError(""); if (restore) void change(item, true); else setConfirming(item.key); }}>{restore ? busy ? "Restoring…" : "Restore" : "Remove"}</button>)}
      </div>
    </li>;
  }
  const previous = visible.filter(item => item.status === "Previous report");
  const current = visible.filter(item => item.status !== "Previous report");
  return <section className={styles.shell} aria-labelledby={headingId} aria-busy={!result || busy}>
    <header className={styles.heading}><h3 id={headingId}>Forms</h3>
      <div className={styles.actions}>
        {form ? <button type="button" onClick={() => setSelected("")}>All forms</button> : <>
          {onAddActivity && <button type="button" onClick={onAddActivity}>Add activity</button>}
          {onAdd && <button type="button" className={styles.primary} onClick={onAdd}>Add form</button>}
        </>}
      </div>
    </header>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status" className={styles.message}>{notice}</p>}
    {!result ? <p role="status">Loading forms…</p> : <>
      {result.errors.length > 0 && <div className={styles.error} role="alert">{result.errors.map((error, index) => <p key={index}>{error}</p>)}<button type="button" onClick={refresh}>Try again</button></div>}
      {!form && <>
        {!current.length && !result.errors.length && <p className={styles.message}>No active forms on this job.</p>}
        <ul className={styles.list}>{current.map(item => row(item))}</ul>
        {previous.length > 0 && <details><summary>Previous reports ({previous.length})</summary><ul className={styles.list}>{previous.map(item => row(item))}</ul></details>}
        {archived.length > 0 && canManage && <details><summary>Removed forms ({archived.length})</summary><ul className={styles.list}>{archived.map(item => row(item, true))}</ul></details>}
      </>}
      {form && <article className={styles.form} key={form.key}>
        <header className={styles.formHeading}><div><span>{form.source}{form.version ? ` · Version ${form.version}` : ''}</span><h4>{form.title}</h4>{form.recordedAt && <small>Last saved {displayedDate(form.recordedAt)}</small>}</div><strong className={styles.status}>{form.status}</strong></header>
        {form.emptyMessage ? <p className={styles.message}>{form.emptyMessage}</p> : !form.sections.length ? <p className={styles.message}>No applicable questions are recorded on this form.</p> : form.sections.map(section => <section className={styles.section} key={section.key}>
          <h5>{section.title}</h5>{section.emptyMessage && <p className={styles.message}>{section.emptyMessage}</p>}
          <dl>{section.rows.map(row => <div className={styles.row} key={row.key}>
            <dt><span className={styles.caption}>Question</span>{row.question}{row.note && <p>{row.note}</p>}</dt>
            <dd><span className={styles.caption}>Answer</span><div className={styles.value}>{row.answer}</div>{row.signatures?.map(signature => <div key={signature.id} className={styles.signature}><strong>{signature.name}</strong>{signature.signedAt && <small>Signed {displayedDate(signature.signedAt)}</small>}
              {signature.strokes.length > 0 && <svg viewBox="0 0 1000 360" role="img" aria-label={`Saved signature for ${signature.name}`}>{signature.strokes.map((stroke, index) => <polyline key={index} points={stroke.points.map(point => `${point.x * 1000},${point.y * 360}`).join(' ')} />)}</svg>}</div>)}</dd>
          </div>)}</dl>
        </section>)}
      </article>}
    </>}
  </section>;
}
