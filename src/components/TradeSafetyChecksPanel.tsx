"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import type { SafetyCheckKind, SafetyCheckPresentation } from '@/lib/job-safety-check';
import type { ActivityAnswers } from '@/lib/trade-activity-form-types';
import type { CreditexActivityWorkPackSignatureStroke } from '@/lib/creditex-activity-work-pack';
import { activityOptionLabel, activityRepeatCount, activityRepeatItemLabel, boundActivityDeclaration, expandedActivityFields, fieldConditionMet, removeLastActivityRepeat } from '@/lib/trade-activity-form-flow';
import { TradeWorkPackSignaturePad } from './TradeWorkPackSignaturePad';
import { chooseTradePhoto, prepareTradeEvidenceFile } from './prepareTradeEvidenceFile';
import { useTradeBusiness, useTradeBusinessFetch } from './TradeBusinessProvider';
import styles from './TradeSafetyChecksPanel.module.css';

const endpoint = '/api/trade-safety-checks';
const safetyKinds: readonly SafetyCheckKind[] = ['electrical_visual', 'electrical', 'gas'];
type Result = { ok: boolean; error?: string; record?: SafetyCheckPresentation; records?: SafetyCheckPresentation[]; canManage?: boolean };
const same = (left: ActivityAnswers, right: ActivityAnswers) => JSON.stringify(Object.entries(left).sort()) === JSON.stringify(Object.entries(right).sort());

export function TradeSafetyChecksPanel({ showList = true, target, user, workOrderId, readOnly = false, canManageDelivery = false, refreshKey = 0, onChanged }: {
  showList?: boolean; target?: string; user: User; workOrderId: string; readOnly?: boolean; canManageDelivery?: boolean; refreshKey?: number; onChanged?: () => Promise<void>;
}) {
  const business = useTradeBusiness();
  return <SafetyChecks key={`${business?.ownerUid || user.uid}:${workOrderId}`} {...{showList, target, user, workOrderId, readOnly, canManageDelivery, refreshKey, onChanged}} />;
}

function SafetyChecks({ showList, target, user, workOrderId, readOnly, canManageDelivery, refreshKey, onChanged }: {
  showList: boolean; target?: string; user: User; workOrderId: string; readOnly: boolean; canManageDelivery: boolean; refreshKey: number; onChanged?: () => Promise<void>;
}) {
  const fetch = useTradeBusinessFetch();
  const [records, setRecords] = useState<SafetyCheckPresentation[]>([]);
  const [record, setRecord] = useState<SafetyCheckPresentation | null>(null);
  // A revision can have a different record ID while the original row is still selected.
  const [openedFor, setOpenedFor] = useState('');
  const requested = useRef('');
  const [answers, setAnswers] = useState<ActivityAnswers>({});
  const [canManage, setCanManage] = useState(false), [busy, setBusy] = useState('');
  const [listVersion, setListVersion] = useState<number | null>(null);
  const needsList = showList && !target;
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [section, setSection] = useState('');
  const [ink, setInk] = useState<Record<string, readonly CreditexActivityWorkPackSignatureStroke[]>>({});
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const current = useRef({ record, answers, busy });
  useLayoutEffect(() => { current.current = { record, answers, busy }; }, [record, answers, busy]);
  const receipt = useRef({ identity: '', key: '' });
  const request = useCallback(async (suffix: string, init?: RequestInit): Promise<Result> => {
    const headers = new Headers(init?.headers); headers.set('Authorization', `Bearer ${await user.getIdToken()}`);
    const response = await fetch(`${endpoint}${suffix}`, { ...init, headers, cache: 'no-store' });
    const result: Result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || 'This safety check could not be loaded.');
    return result;
  }, [fetch, user]);
  useEffect(() => {
    if (!needsList) return;
    const controller = new AbortController();
    void request(`?workOrderId=${encodeURIComponent(workOrderId)}`, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        setRecords(result.records || []);
        setCanManage(result.canManage === true);
        setListVersion(refreshKey);
        setError('');
      })
      .catch(caught => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'The safety checks could not be loaded.'); });
    return () => controller.abort();
  }, [request, workOrderId, refreshKey, needsList]);
  const dirty = Boolean(record && !same(answers, record.answers));
  const canEdit = canManage && (!readOnly || Boolean(record?.amendment && canManageDelivery));
  const writable = canEdit && record?.status === 'draft' && !record.signatures.length;
  const signable = canEdit && record?.status === 'draft';
  const fields = record ? expandedActivityFields(record.form, answers).filter(field => fieldConditionMet(field.condition, answers, record.form, field.repeatGroup, field.repeatIndex)) : [];
  const sections = [...new Set(fields.map(field => field.section))];
  const steps = [...sections, "Sign off", "Finish"];
  const sectionFields = fields.filter(field => field.section === section);
  const [guidance, setGuidance] = useState(false);
  const step = steps.indexOf(section);
  const formHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (record?.id && section) {
      formHeading.current?.scrollIntoView({ block: "start" });
      formHeading.current?.focus({ preventScroll: true });
    }
  }, [record?.id, section]);

  function adopt(next: SafetyCheckPresentation) {
    setRecord(next); setAnswers(next.answers);
    setRecords(previous => previous.some(item => item.id === next.id)
      ? previous.map(item => item.id === next.id ? next : item)
      : [...previous, next]);
  }
  async function run(label: string, operation: () => Promise<void>) {
    if (current.current.busy) return;
    current.current.busy = label; setBusy(label); setError(''); setNotice('');
    try { await operation(); } catch (caught) { setError(caught instanceof Error ? caught.message : 'The check could not be saved.'); }
    finally { current.current.busy = ''; setBusy(''); }
  }
  async function mutate(action: string, extra: Record<string, unknown> = {}, selected = current.current.record) {
    if (!selected) throw new Error('Open a safety check first.');
    const body = { action, recordId: selected.id, baseRevision: selected.revision, ...extra };
    const identity = JSON.stringify(body);
    if (receipt.current.identity !== identity) receipt.current = { identity, key: crypto.randomUUID() };
    const result = await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, requestKey: receipt.current.key }) });
    if (!result.record || result.record.workOrderId !== workOrderId) throw new Error('The saved safety check could not be confirmed.');
    adopt(result.record); return result.record;
  }
  async function saved() {
    const selected = current.current.record;
    if (!selected) throw new Error('Open a safety check first.');
    return same(current.current.answers, selected.answers) ? selected : mutate('save', { answers: current.current.answers }, selected);
  }
  async function go(next: string) { if (writable) await saved(); setSection(next); }
  async function start(kind: SafetyCheckKind) {
    if (dirty) await saved();
    const instance = records.filter(item => item.kind === kind).length + 1;
    const result = await request('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start', workOrderId, kind, instance }) });
    setInk({}); setAccepted({});
    if (!result.record || result.record.workOrderId !== workOrderId) throw new Error('The new safety check could not be confirmed.');
    adopt(result.record); setOpenedFor(result.record.id); setSection(result.record.form.fields[0]?.section || 'Sign off');
    await onChanged?.();
  }
  async function open(id: string) {
    if (dirty) await saved();
    const result = await request(`?recordId=${encodeURIComponent(id)}`);
    if (!result.record || result.record.id !== id || result.record.workOrderId !== workOrderId) throw new Error('This safety check was not found on this job.');
    setCanManage(result.canManage === true);
    if (target) setListVersion(null);
    adopt(result.record); setOpenedFor(id);
    setSection(result.record.status === 'complete' ? 'Finish' : result.record.form.fields[0]?.section || 'Sign off');
    setInk({}); setAccepted({}); setGuidance(false);
  }
  const openTarget = useEffectEvent((id: string) => {
    void run(id, () => open(id));
  });
  const switching = Boolean(target && target !== openedFor && target !== record?.id);
  useEffect(() => {
    if (requested.current !== target) requested.current = '';
    if (!target || !switching || busy || requested.current === target) return;
    requested.current = target;
    openTarget(target);
  }, [target, busy, switching]);

  async function revise() {
    const next = await mutate("revise");
    setInk({}); setAccepted({}); setSection(next.form.fields[0]?.section || "Sign off");
    await onChanged?.();
  }
  async function upload(fieldKey: string, file: File) {
    const selected = await saved(), data = new FormData();
    const photo = file.type.startsWith('image/');
    const attachment = photo && (file.size > 2 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(file.type))
      ? await prepareTradeEvidenceFile(file) : file;
    data.set('action', 'upload'); data.set('recordId', selected.id); data.set('baseRevision', String(selected.revision));
    data.set('requestKey', crypto.randomUUID()); data.set('fieldKey', fieldKey); data.set('file', attachment);
    const result = await request('', { method: 'POST', body: data });
    if (!result.record || result.record.id !== selected.id || result.record.workOrderId !== workOrderId) throw new Error('The evidence upload could not be confirmed.');
    adopt(result.record);
  }
  function evidenceField(key: string, photo: boolean) {
    if (!record) return null;
    const id = `safety-${record.id}-${key}`;
    const files = record.evidence.filter(item => item.fieldKey === key);
    const choose = (camera: boolean) => chooseTradePhoto(document.getElementById(id), camera);
    return <div role="group" aria-labelledby={'question-' + key}>
      {files.map(item => <div className={styles.attachment} key={item.id}>
        <button type="button" disabled={Boolean(busy)} onClick={() => void run('download', () => download('evidence', item.id))}>{item.fileName}</button>
        {writable && <button type="button" aria-label={`Remove ${item.fileName}`} disabled={Boolean(busy)}
          onClick={() => void run('remove', async () => {
            await mutate('remove_evidence', { evidenceId: item.id }, await saved());
          })}>{photo ? 'Remove photo' : 'Remove file'}</button>}
      </div>)}
      {writable && <>
        <input id={id} type="file" hidden={photo} accept={photo ? 'image/*' : 'application/pdf'} disabled={Boolean(busy)}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void run('upload', () => upload(key, file));
          }} />
        {photo && <>
          <button type="button" disabled={Boolean(busy)} onClick={() => choose(true)}>Take photo</button>
          <button type="button" disabled={Boolean(busy)} onClick={() => choose(false)}>Upload from device</button>
        </>}
      </>}
    </div>;
  }
  async function download(view: 'pdf' | 'evidence', evidenceId?: string) {
    if (!record) return;
    const response = await fetch(`${endpoint}?recordId=${encodeURIComponent(record.id)}&view=${view}${evidenceId ? `&evidenceId=${encodeURIComponent(evidenceId)}` : ''}`, { headers: { Authorization: `Bearer ${await user.getIdToken()}` }, cache: 'no-store' });
    if (!response.ok) throw new Error('The saved file could not be downloaded.');
    const blob = await response.blob(), url = URL.createObjectURL(blob), anchor = document.createElement('a');
    anchor.href = url; anchor.download = view === 'pdf' ? `${record.recordNumber}.pdf` : record.evidence.find(item => item.id === evidenceId)?.fileName || 'Evidence';
    anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  return <section id="job-files-safety" tabIndex={-1} className={styles.panel} aria-label="Official safety checks">
    {needsList && listVersion !== refreshKey && !error && <p role="status">Loading safety checks…</p>}
    {needsList && listVersion === refreshKey && <>
    <header className={styles.heading}><h4>Electrical and gas safety checks</h4></header>
    {readOnly && !records.length && !busy && <p>No safety checks have been added to this job.</p>}
    <div className={styles.choices}>
      {records.map(item => <button key={item.id} type="button" aria-pressed={record?.id === item.id} disabled={Boolean(busy)} onClick={() => void run(item.id, () => open(item.id))}>
        <strong>{item.form.title}</strong><span>{item.status === 'complete' ? 'Completed PDF' : 'Continue form'} · V{(item.amendment?.number || 0) + 1} · {item.recordNumber}</span>
      </button>)}
      {!readOnly && canManage && safetyKinds.map(kind =>
        <button key={kind} type="button" disabled={Boolean(busy)} onClick={() => void run(kind, () => start(kind))}>
          <strong>{kind === 'electrical_visual' ? 'Electrical visual inspection only' : kind === 'electrical' ? 'Electrical safety check (inspection and testing)' : 'Gas safety check'}</strong>
          <span>{records.some(item => item.kind === kind) ? 'Add another form' : 'Add form to this job'}</span>
        </button>)}
    </div>
    </>}
    {switching && (error && !busy
      ? <button type="button" onClick={() => target && void run(target, () => open(target))}>Try again</button>
      : <p role="status">Opening safety check…</p>)}
    {!switching && record && <div className={styles.form}>
      <header><h5 tabIndex={-1} ref={formHeading}>{record.form.title}</h5><span>{record.recordNumber} · V{(record.amendment?.number || 0) + 1} · {record.status === 'complete' ? 'Completed' : dirty ? 'Unsaved answers' : 'Saved'}</span></header>
      {record.amendment && <p>{`Based on V${record.amendment.number} (${record.amendment.sourceNumber}).`} Original assessment {record.amendment.assessmentDate.slice(0,10)}.</p>}
      {record.amendment && writable && <p>Attached files carry over. Changes here only affect this revision.</p>}
      {record.kind === "electrical_visual" && <p>A visual inspection alone cannot certify the two-yearly electrical check.</p>}
      {record.status === "complete" && canManage && (!readOnly || canManageDelivery) && !records.some(item => item.amendment?.sourceId === record.id) &&
        <button type="button" disabled={Boolean(busy)} onClick={() => void run("revise", revise)}>Edit completed check</button>}
      <details className={styles.sectionPicker} key={section}>
        <summary>Step {step + 1} of {steps.length} · {section}</summary>
        <nav className={styles.navigation} aria-label="Safety check sections">{steps.map(name => <button key={name} type="button" aria-current={section === name ? 'step' : undefined} disabled={Boolean(busy)} onClick={() => void run('section', () => go(name))}>{name}</button>)}</nav>
      </details>
      {sectionFields.some(field => field.help && field.type === 'select' && field.requiredValue === undefined) &&
        <button type="button" className={styles.guide} aria-pressed={guidance} onClick={() => setGuidance(value => !value)}>{guidance ? "Hide guidance" : "Show guidance"}</button>}
      {[...new Set(fields.filter(field => field.section === section && field.repeatGroup).map(field => field.repeatGroup!))].map(group => <div className={styles.navigation} key={group}><span>{activityRepeatCount(record.form, answers, group)} {group.replaceAll('_', ' ')} recorded</span><button type="button" disabled={!writable || Boolean(busy) || activityRepeatCount(record.form, answers, group) >= 20} onClick={() => setAnswers(previous => ({ ...previous, [`$repeat.${group}`]: activityRepeatCount(record.form, previous, group) + 1 }))}>Add another {activityRepeatItemLabel(group)}</button><button type="button" disabled={!writable || Boolean(busy) || activityRepeatCount(record.form, answers, group) <= 1
        || fields.some(field => field.repeatGroup === group && field.repeatIndex === activityRepeatCount(record.form, answers, group) - 1
          && record.evidence.some(file => file.fieldKey === field.key))} onClick={() => setAnswers(previous => removeLastActivityRepeat(record.form, previous, group))}>Remove last</button></div>)}
      {sectionFields.map(field => {
        const quick = field.type === 'select' && field.options.length <= 4 && field.options.every(value => activityOptionLabel(value, field.optionLabels?.[value]).length <= 26);
        return <div className={styles.field} key={field.key}>
        <label id={'question-' + field.key} htmlFor={quick || field.type === 'photo' ? undefined : `safety-${record.id}-${field.key}`}>{field.repeatGroup && activityRepeatItemLabel(field.repeatGroup) + ' ' + (field.repeatIndex + 1) + ' · '}{field.label}{field.required ? ' *' : ''}</label>
        {quick ? <div className={styles.quickAnswers} role="group" aria-labelledby={'question-' + field.key}>
          {field.options.map(value => <button key={value} type="button" disabled={!writable || Boolean(busy)}
            aria-pressed={answers[field.key] === value}
            onClick={() => setAnswers(previous => ({ ...previous, [field.key]: value }))}>
            {activityOptionLabel(value, field.optionLabels?.[value])}
          </button>)}
        </div> : field.type === 'photo' || field.type === 'document' ? evidenceField(field.key, field.type === 'photo')
          : field.type === 'boolean' || field.type === 'select' ? <select id={`safety-${record.id}-${field.key}`} disabled={!writable || Boolean(busy)} value={String(answers[field.key] ?? '')} onChange={event => setAnswers(previous => ({ ...previous, [field.key]: field.type === 'boolean' && event.target.value !== '' ? event.target.value === 'true' : event.target.value }))}><option value="">Choose an answer</option>{(field.type === 'boolean' ? ['true', 'false'] : field.options).map(value => <option key={value} value={value}>{field.type === 'boolean' ? value === 'true' ? 'Yes' : 'No' : activityOptionLabel(value, field.optionLabels?.[value])}</option>)}</select>
            : field.multiline ? <textarea id={'safety-' + record.id + '-' + field.key} rows={4} disabled={!writable || Boolean(busy)}
                value={String(answers[field.key] ?? '')} onChange={event => setAnswers(previous => ({ ...previous, [field.key]: event.target.value }))} />
            : <input id={`safety-${record.id}-${field.key}`} type={field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'} disabled={!writable || Boolean(busy)} value={String(answers[field.key] ?? '')} onChange={event => setAnswers(previous => ({ ...previous, [field.key]: field.type === 'number' ? event.target.value === '' ? '' : Number(event.target.value) : event.target.value }))} />}
        {field.help && (field.type !== 'select' || guidance || field.requiredValue !== undefined) && <p>{field.help}</p>}
      </div>;
      })}
      {section === 'Sign off' && record.form.declarations.filter(declaration => !declaration.condition || fieldConditionMet(declaration.condition, answers, record.form)).map(declaration => {
        const signature = record.signatures.find(item => item.declarationKey === declaration.key), name = String(answers[record.signerFields[declaration.key]] || '');
        return <div className={styles.declaration} key={declaration.key}><h5>{declaration.title}</h5><p>{boundActivityDeclaration(declaration, answers)}</p>{signature ? <p>Signed by {signature.signerName} · {signature.signedAt}</p> : <><label><input type="checkbox" checked={Boolean(accepted[declaration.key])} disabled={!signable || Boolean(busy) || dirty} onChange={event => setAccepted(previous => ({ ...previous, [declaration.key]: event.target.checked }))} /> I am the named signer and agree to this declaration.</label><TradeWorkPackSignaturePad label="Draw your signature" signerName={name} signerCapacity={declaration.title} value={ink[declaration.key] || []} disabled={!signable || Boolean(busy) || dirty || !accepted[declaration.key] || !name} onChange={value => setInk(previous => ({ ...previous, [declaration.key]: value }))} /><button type="button" disabled={!canEdit || Boolean(busy) || dirty || !accepted[declaration.key] || !(ink[declaration.key]?.length) || record.missing.some(item => item.kind !== 'signature')} onClick={() => void run('sign', async () => { await mutate('sign', { declarationKey: declaration.key, signerName: name, accepted: true, scopeSha256: record.signingScopes[declaration.phase], strokes: ink[declaration.key].map(stroke => ({ points: stroke.points.map(point => ({ x: point.x, y: point.y })) })) }); setInk(previous => ({ ...previous, [declaration.key]: [] })); })}>Save signature</button></>}</div>;
      })}
      {section === 'Finish' && <div className={styles.finish}>{record.status === 'draft' ? <><h5>Finish and send your records</h5><p>Completing this check saves its final PDF and automatically emails the customer and business copies with the required evidence attachments.</p>{record.missing.length > 0 && <ul>{record.missing.map(item => <li key={item.key}>{item.label}</li>)}</ul>}<button type="button" disabled={!canEdit || Boolean(busy) || dirty || !record.ready} onClick={() => void run('complete', async () => { await mutate('complete'); await onChanged?.(); })}>Complete check and email PDF</button></> : <><h5>Your completed record is saved</h5><button type="button" disabled={Boolean(busy)} onClick={() => void run('download', () => download('pdf'))}>Download completed PDF</button>{record.delivery.map(delivery => <p key={delivery.role}><strong>{delivery.role === 'customer' ? 'Customer copy' : 'Business copy'}</strong> · {delivery.message}</p>)}{canManage && (!readOnly || canManageDelivery) && <><button type="button" disabled={Boolean(busy)} onClick={() => void run('delivery', async () => { await mutate('retry_delivery'); })}>Check or retry email delivery</button><button type="button" disabled={Boolean(busy)} onClick={() => void run('progress', async () => { await mutate('recover_progress'); await onChanged?.(); })}>Refresh job completion</button></>}</>}{record.jobProgress?.blockers.map(blocker => <p key={blocker.key}>{blocker.label}</p>)}</div>}
      <div className={styles.stepActions}>
        {step > 0 && <button type="button" disabled={Boolean(busy)} onClick={() => void run("section", () => go(steps[step - 1]))}>Previous</button>}
        {step >= 0 && <span>Section {step + 1} of {steps.length}</span>}
        {writable && <button type="button" disabled={Boolean(busy) || !dirty} onClick={() => void run('save', async () => { await saved(); setNotice('Answers saved.'); })}>Save answers</button>}
        {step >= 0 && step + 1 < steps.length && <button type="button" disabled={Boolean(busy)} onClick={() => void run("section", () => go(steps[step + 1]))}>
          {dirty && writable ? "Save and continue" : "Next section"}
        </button>}
      </div>
    </div>}
    {!switching && notice && <p role="status">{notice}</p>}{error && <p className={styles.error} role="alert">{error}</p>}
  </section>;
}
