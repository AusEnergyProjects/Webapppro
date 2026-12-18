import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, StyleSheet, Text, View } from 'react-native';
import { Directory } from 'expo-file-system';
import * as Crypto from 'expo-crypto';
import { useBusinessApi } from '@/lib/use-business-api';
import { useApp } from '@/providers/app-provider';
import { colours, spacing } from '@/lib/theme';
import { downloadBusinessFormPdf } from '@/lib/api';
import { FieldButton } from './field-button';
import type { JobFormIndex, JobFormSummary } from '../../../src/lib/trade-job-form-summary';
import type { FieldForm, FieldJob } from '@/lib/types';

const endpoint = '/api/trade-job-forms';

export function useJobForms(job: FieldJob | null, online: boolean, active: boolean, includeReportRecipient = false) {
  const request = useBusinessApi();
  const id = job?.fieldLane === 'creditex_manual' ? '' : job?.id;
  const [load, setLoad] = useState<{ value: JobFormIndex; request: typeof request; includeReportRecipient: boolean }>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const refresh = () => setAttempt(previous => previous + 1);
  useEffect(() => {
    if (!online || !id || !active) return;
    const listener = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const controller = new AbortController();
    const recipientQuery = includeReportRecipient ? '&includeReportRecipient=1' : '';
    request<JobFormIndex>(endpoint + '?mode=index&workOrderId=' + encodeURIComponent(id) + recipientQuery, { signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        if (value.workOrderId !== id || !Array.isArray(value.forms) || value.forms.some(item =>
          typeof item.key !== 'string' || typeof item.removalKey !== 'string' || typeof item.removed !== 'boolean'))
          throw new Error('Form list does not match this job.');
        setLoad({ value, request, includeReportRecipient }); setError('');
      }).catch(reason => {
        if (!controller.signal.aborted) {
          setLoad(previous => includeReportRecipient && previous ? { ...previous, includeReportRecipient: false } : undefined);
          setError(reason instanceof Error ? reason.message : 'Forms could not be loaded.');
        }
      });
    return () => { controller.abort(); listener.remove(); };
  }, [id, active, online, request, attempt, includeReportRecipient]);
  const index = load && load.request === request && load.value.workOrderId === id ? load.value : undefined;
  const project = useCallback((job: FieldJob | null) => {
    if (!job || job.id !== index?.workOrderId || !index.forms.some(item => item.removed)) return job;
    const removed = new Set(index.forms.filter(item => item.removed).map(item => item.removalKey));
    return { ...job, forms: job.forms.filter(form => !removed.has('business:' + form.id)),
      rentalInspection: index.forms.some(item => item.removed && item.key.startsWith('rental:')) ? undefined : job.rentalInspection };
  }, [index]);
  const visible = useMemo(() => project(job), [project, job]);

  async function change(item: JobFormSummary) {
    if (!index?.canManage || !online || !id) throw new Error('Reconnect and reopen the job.');
    const result = await request<{ ok: boolean }>(endpoint, { method:'PATCH', body:JSON.stringify({
      workOrderId:id, formKey:item.removalKey, action:item.removed ? 'restore' : 'remove',
    }) });
    if (!result.ok) throw new Error('Could not change this form.');
    setLoad(previous => !previous || previous.value.workOrderId !== id || previous.request !== request ? previous :
      { ...previous, value: { ...previous.value, forms: previous.value.forms.map(form =>
        form.removalKey === item.removalKey ? { ...form, removed: !item.removed } : form) } });
    refresh();
  }
  return { index, reportReady: Boolean(index && load?.includeReportRecipient && includeReportRecipient), visible, error, refresh, change, project };
}

export function JobFormManagement({ forms }: {
  forms: ReturnType<typeof useJobForms>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const { index, error, change } = forms;
  if (error) return <><Text accessibilityRole="alert" style={styles.error}>{error}</Text>
    <FieldButton variant="quiet" onPress={forms.refresh}>Refresh forms</FieldButton></>;
  if (!index?.canManage) return null;
  const items = [...new Map(index.forms.filter(item => /^(safety|rental|business):/.test(item.key))
    .map(item => [item.removalKey, item])).values()];
  if (!items.length) return null;
  async function perform(item: JobFormSummary) {
    if (busy) return;
    setBusy(item.key);
    try { await change(item); }
    catch (e) { Alert.alert('Form not changed', e instanceof Error ? e.message : 'Refresh the job and try again.'); }
    finally { setBusy(''); }
  }
  const count = items.filter(item => item.removed).length;
  return <>
    <FieldButton variant="quiet" onPress={() => setOpen(value => !value)}>{open ? 'Done' : count ? `Manage forms (${count} removed)` : 'Manage forms'}</FieldButton>
    {open && items.map(item => <View key={item.removalKey} style={styles.row}>
      <Text style={styles.name}>{item.key.startsWith('rental:') ? 'Rental assessment (all modules)' : item.title}</Text>
      <Text style={styles.detail}>{item.source} · V{item.versionNumber ?? item.amendmentNumber + 1} · {item.removed ? 'Removed' : item.status}</Text>
      <FieldButton variant="quiet" disabled={!!busy} loading={busy === item.key} onPress={() => item.removed ? void perform(item)
        : Alert.alert('Remove form?', (item.key.startsWith('rental:') ? 'The whole rental assessment' : item.title) +
          ' can be restored. Issued reports stay on file.', [{ text:'Cancel',style:'cancel' },
          { text:'Remove',style:'destructive',onPress:() => void perform(item) }])}>{item.removed ? 'Restore' : 'Remove'}</FieldButton>
    </View>)}
  </>;
}

type Revision = { form: FieldForm; version: number };
type RevisionResponse = { ok: boolean; delivery?: { status: 'accepted' | 'failed' | 'reconciliation_required'; message: string } };

function confirmDelivery(version: number, recipient: string, emailOnly: boolean) {
  return new Promise<'email' | 'cancel'>(resolve => {
    Alert.alert(emailOnly ? `Email V${version}?` : `Resubmit V${version}?`, `Send the V${version} PDF to ${recipient}?`, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve('cancel') },
      { text: emailOnly ? 'Email PDF' : 'Save and email', onPress: () => resolve('email') },
    ], { cancelable: false });
  });
}

// Block a second tap before React has rendered the busy state.
function useReportAction() {
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  function begin() {
    if (active.current) return false;
    active.current = true;
    setBusy(true);
    return true;
  }
  function finish() {
    active.current = false;
    setBusy(false);
  }
  return { busy, begin, finish };
}

export function CompletedJobForm({ form, workOrderId, entry, online, canManage, recipient, onBack, children }: {
  form: FieldForm; workOrderId: string; entry?: JobFormSummary; online: boolean; canManage: boolean; recipient?: string;
  onBack: () => void;
  children: (current: FieldForm, revising: boolean, save: (answers: FieldForm['answers']) => Promise<void>, busy: boolean, displayVersion: number) => React.ReactNode;
}) {
  const request = useBusinessApi();
  const { user } = useApp();
  const [saved,setSaved] = useState<Revision>();
  const [editing,setEditing] = useState<Revision>();
  const [history,setHistory] = useState(false);
  const [unsent,setUnsent] = useState<{ version: number; message: string; canRetry: boolean }>();
  const { busy, begin, finish } = useReportAction();
  const [error,setError] = useState('');
  const version = entry?.amendmentNumber ?? 0;
  useEffect(() => {
    if (!version || !online) return;
    const controller = new AbortController();
    request<{form: {id:string; answers:FieldForm['answers']; amendmentNumber:number}}>(
      `${endpoint}?mode=revision&workOrderId=${encodeURIComponent(workOrderId)}&formId=${encodeURIComponent(form.id)}&version=${version}`,
      {signal:controller.signal}).then(({form:current}) => {
      if (controller.signal.aborted) return;
      if (current.id !== form.id || current.amendmentNumber !== version || !current.answers) throw new Error('The revised form is unavailable.');
      setSaved({ version, form: { ...form, answers:current.answers } }); setError('');
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  },[form,workOrderId,request,version,online]);

  async function submit(base: number, answers?:FieldForm['answers']) {
    if (!online || !entry || !canManage || entry.removed) throw new Error('Reconnect and reopen this form.');
    if (answers && base !== version) throw new Error('A newer version is available. Reopen the form to edit it.');
    const next = answers ? base + 1 : base;
    if (!recipient) throw new Error('Check your report access and the customer email, then reopen the form.');
    if (!begin()) return;
    try {
      const choice = await confirmDelivery(next + 1, recipient, !answers);
      if (choice === 'cancel') return;
      const result = await request<RevisionResponse>(endpoint, {method:'PATCH',body:JSON.stringify({
        action: answers ? 'revise' : 'email_revision', workOrderId, formKey: entry.key, version: base, answers,
        expectedRecipientEmail: recipient,
      })}, undefined, {operation: 'report'});
      if (!result.ok) throw new Error(answers ? 'The revision was not saved.' : 'The email was not sent.');
      if (result.delivery?.status !== 'accepted') {
        setUnsent({ version: next, message: result.delivery?.message || 'Check email status before trying again.',
          canRetry: result.delivery?.status === 'failed' });
        return;
      }
      Alert.alert(answers ? `V${next + 1} saved` : `V${next + 1} email accepted`, result.delivery?.message || 'Find your PDF in Forms.');
      onBack();
    } finally { finish(); }
  }
  function email(number: number) {
    void submit(number).catch(error => Alert.alert('Check email status', error instanceof Error ? error.message : 'Reopen the form.'));
  }
  async function download(number:number) {
    if (!user?.localOwnerKey || !begin()) return;
    try {
      const {bytes} = await downloadBusinessFormPdf(workOrderId,form.id,number,user.localOwnerKey);
      const directory = await Directory.pickDirectoryAsync();
      const file = directory.createFile(`form-${form.id}-v${number+1}-${Crypto.randomUUID()}.pdf`,'application/pdf');
      try {
        file.write(bytes);
        if (!file.exists || file.size !== bytes.byteLength) throw new Error('The PDF could not be saved completely.');
      } catch (e) { if (file.exists) file.delete(); throw e; }
      Alert.alert('PDF saved',file.name);
    } catch (e) {
      if (!(e instanceof Error && /cancelled|canceled/i.test(e.message))) Alert.alert('PDF not saved',e instanceof Error ? e.message : 'Try again.');
    } finally { finish(); }
  }
  if (unsent) return <View style={styles.row}>
    <Text style={styles.name}>V{unsent.version + 1} saved</Text>
    <Text accessibilityRole="alert" style={styles.detail}>{unsent.message}</Text>
    {unsent.canRetry && canManage && recipient && <FieldButton loading={busy} disabled={busy || !online}
      onPress={() => email(unsent.version)}>Retry email</FieldButton>}
    <FieldButton variant="quiet" disabled={busy} onPress={onBack}>Back to job</FieldButton>
  </View>;
  const current = editing || (version ? saved?.version === version ? saved : undefined : { version, form });
  if (!current) return <><Text style={styles.detail}>{!online ? 'Connect to view this version.' : error || `Opening V${version+1}…`}</Text><FieldButton onPress={onBack}>Back to job</FieldButton></>;
  return <>
    {!editing && entry && <View style={styles.row}>
      {canManage && <FieldButton disabled={busy || !online || !recipient} onPress={() => setEditing(current)}>Edit V{version+1}</FieldButton>}
      {canManage && !recipient && <Text style={styles.detail}>Check your report access and the customer email before editing this form.</Text>}
      <FieldButton variant="secondary" disabled={busy || !online} onPress={() => void download(version)}>Save V{version+1} PDF</FieldButton>
      {canManage && recipient && version > 0 && <FieldButton variant="secondary" disabled={busy || !online} onPress={() => email(version)}>Email V{version+1}</FieldButton>}
      {version > 0 && <FieldButton variant="quiet" onPress={() => setHistory(open => !open)}>{history ? 'Hide previous reports' : 'Previous reports'}</FieldButton>}
      {history && Array.from({length:version},(_,offset) => version - 1 - offset).map(number =>
        <FieldButton key={number} variant="quiet" disabled={busy || !online} onPress={() => void download(number)}>Save V{number+1} PDF</FieldButton>)}
    </View>}
    {children(current.form,!!editing,answers => submit(current.version, answers),busy,current.version + (editing ? 2 : 1))}
  </>;
}

const styles = StyleSheet.create({
  row:{gap:spacing.xs,paddingVertical:spacing.sm},name:{color:colours.ink,fontSize:16,fontWeight:'700'},
  detail:{color:colours.muted},error:{color:colours.red},
});
