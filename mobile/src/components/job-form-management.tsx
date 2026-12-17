import { useCallback, useEffect, useMemo, useState } from 'react';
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

export function useJobForms(job: FieldJob | null, online: boolean, active: boolean) {
  const request = useBusinessApi();
  const id = job?.fieldLane === 'creditex_manual' ? '' : job?.id;
  const [load, setLoad] = useState<{ value: JobFormIndex; request: typeof request }>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const refresh = () => setAttempt(previous => previous + 1);
  useEffect(() => {
    if (!online || !id || !active) return;
    const listener = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const controller = new AbortController();
    request<JobFormIndex>(endpoint + '?mode=index&workOrderId=' + encodeURIComponent(id), { signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        if (value.workOrderId !== id || !Array.isArray(value.forms) || value.forms.some(item =>
          typeof item.key !== 'string' || typeof item.removalKey !== 'string' || typeof item.removed !== 'boolean'))
          throw new Error('Form list does not match this job.');
        setLoad({ value, request }); setError('');
      }).catch(reason => {
        if (!controller.signal.aborted) {
          setLoad(undefined);
          setError(reason instanceof Error ? reason.message : 'Forms could not be loaded.');
        }
      });
    return () => { controller.abort(); listener.remove(); };
  }, [id, active, online, request, attempt]);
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
      { request, value: { ...previous.value, forms: previous.value.forms.map(form =>
        form.removalKey === item.removalKey ? { ...form, removed: !item.removed } : form) } });
    refresh();
  }
  return { index, visible, error, refresh, change, project };
}

export function JobFormManagement({ forms, onOpenSafety }: {
  forms: ReturnType<typeof useJobForms>; onOpenSafety: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const request = useBusinessApi();
  const { index, error, change } = forms;
  if (error) return <><Text accessibilityRole="alert" style={styles.error}>{error}</Text>
    <FieldButton variant="quiet" onPress={forms.refresh}>Refresh forms</FieldButton></>;
  if (!index?.canManage) return null;
  const items = [...new Map(index.forms.filter(item => /^(safety|rental|business):/.test(item.key))
    .map(item => [item.removalKey, item])).values()];
  if (!items.length) return null;
  async function perform(item: JobFormSummary, revise = false) {
    if (busy) return;
    setBusy(item.key);
    try {
      if (!revise) await change(item);
      else {
        const { record } = await request<{record:{id:string; workOrderId:string; status:string}}>(
          '/api/trade-safety-checks', { method:'POST', body:JSON.stringify({ action:'revise',
            recordId:item.key.slice(7), baseRevision:item.revision }) });
        if (!record.id || record.workOrderId !== index?.workOrderId || record.status !== 'draft') throw new Error('Refresh the job and check the revision.');
        onOpenSafety(record.id);
      }
    } catch (e) { Alert.alert('Form not changed', e instanceof Error ? e.message : 'Refresh the job and try again.'); }
    finally { setBusy(''); }
  }
  const count = items.filter(item => item.removed).length;
  return <>
    <FieldButton variant="quiet" onPress={() => setOpen(value => !value)}>{open ? 'Done' : count ? `Manage forms (${count} removed)` : 'Manage forms'}</FieldButton>
    {open && items.map(item => <View key={item.removalKey} style={styles.row}>
      <Text style={styles.name}>{item.key.startsWith('rental:') ? 'Rental assessment (all modules)' : item.title}</Text>
      <Text style={styles.detail}>{item.source} · {item.removed ? 'Removed' : item.status}</Text>
      {item.key.startsWith('safety:') && item.status === 'Complete' && !item.removed ?
        <FieldButton variant="secondary" disabled={!!busy} onPress={() => void perform(item, true)}>Revise check</FieldButton> : null}
      <FieldButton variant="quiet" disabled={!!busy} loading={busy === item.key} onPress={() => item.removed ? void perform(item)
        : Alert.alert('Remove form?', (item.key.startsWith('rental:') ? 'The whole rental assessment' : item.title) +
          ' can be restored. Issued reports stay on file.', [{ text:'Cancel',style:'cancel' },
          { text:'Remove',style:'destructive',onPress:() => void perform(item) }])}>{item.removed ? 'Restore' : 'Remove'}</FieldButton>
    </View>)}
  </>;
}

export function CompletedJobForm({ form, workOrderId, entry, online, canManage, onBack, children }: {
  form: FieldForm; workOrderId: string; entry?: JobFormSummary; online: boolean; canManage: boolean;
  onBack: () => void;
  children: (current: FieldForm, revising: boolean, save: (answers: FieldForm['answers']) => Promise<void>, busy: boolean) => React.ReactNode;
}) {
  const request = useBusinessApi();
  const { user } = useApp();
  const [saved,setSaved] = useState<FieldForm>();
  const [revising,setRevising] = useState(false);
  const [busy,setBusy] = useState(false);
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
      setSaved({ ...form,answers:current.answers }); setError('');
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  },[form,workOrderId,request,version,online]);

  async function save(answers:FieldForm['answers']) {
    if (!online || !entry || !canManage) throw new Error('Reconnect to save the revision.');
    setBusy(true);
    try {
      const result = await request<{ok:boolean}>(endpoint,{method:'PATCH',body:JSON.stringify({
        action:'revise',workOrderId,formKey:entry.key,version,answers,
      })});
      if (!result.ok) throw new Error('The revision was not saved.');
      Alert.alert('Revision saved','The revised PDF is available in Forms.');
      onBack();
    } finally { setBusy(false); }
  }
  async function download(number:number) {
    if (!user?.localOwnerKey || busy) return;
    setBusy(true);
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
    } finally { setBusy(false); }
  }
  if (version && !saved) return <><Text style={styles.detail}>{!online ? 'Connect to view this revision.' : error || 'Opening revision…'}</Text><FieldButton onPress={onBack}>Back to job</FieldButton></>;
  return <>
    {!revising && entry && <View style={styles.row}>
      <FieldButton disabled={busy || !online} onPress={() => void download(version)}>{version ? `Save revision ${version} PDF` : 'Save PDF'}</FieldButton>
      {version > 0 && <FieldButton variant="quiet" disabled={busy || !online} onPress={() => void download(0)}>Original PDF</FieldButton>}
      {canManage && <FieldButton variant="secondary" disabled={busy || !online} onPress={() => setRevising(true)}>Edit completed form</FieldButton>}
    </View>}
    {children(saved || form,revising,save,busy)}
  </>;
}

const styles = StyleSheet.create({
  row:{gap:spacing.xs,paddingVertical:spacing.sm},name:{color:colours.ink,fontSize:16,fontWeight:'700'},
  detail:{color:colours.muted},error:{color:colours.red},
});
