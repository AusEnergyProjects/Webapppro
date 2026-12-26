import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Crypto from 'expo-crypto';
import { useCallback, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { FieldButton } from '@/components/field-button';
import { Screen } from '@/components/screen';
import {
  discardAction,
  discardUpload,
  getJob,
  listPendingActivityCompletions,
  listProblemActions,
  listProblemUploads,
  retryConflict,
  type PendingActivityCompletion,
} from '@/lib/database';
import { colours, radius, spacing } from '@/lib/theme';
import type { OfflineAction, QueueRow, UploadRow } from '@/lib/types';
import { useApp } from '@/providers/app-provider';
import { listPendingRentalSaves, subscribeAllRentalSaves, type RentalSaveRecord } from '@/lib/rental-save-queue';

function timeLabel(value: string) {
  if (!value) return 'Not synced yet';
  return new Date(value).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export default function SyncScreen() {
  const { sync, syncNow, refreshLocal, jobs } = useApp();
  const [problems, setProblems] = useState<QueueRow[]>([]);
  const [problemUploads, setProblemUploads] = useState<UploadRow[]>([]);
  const [rentalSaves, setRentalSaves] = useState<RentalSaveRecord[]>([]);
  const [activitySaves, setActivitySaves] = useState<PendingActivityCompletion[]>([]);
  const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading');
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    try {
      const [actions, uploads, rentals, activities] = await Promise.all([
        listProblemActions(), listProblemUploads(), listPendingRentalSaves(), listPendingActivityCompletions(),
      ]);
      if (current !== generation.current) return;
      setProblems(actions);
      setProblemUploads(uploads);
      setRentalSaves(rentals);
      setActivitySaves(activities);
      setListState('ready');
    } catch {
      if (current === generation.current) setListState('error');
    }
  }, []);
  useFocusEffect(useCallback(() => {
    void load();
    const unsubscribe = subscribeAllRentalSaves(load);
    return () => { generation.current++; unsubscribe(); };
  }, [load, sync.running, sync.lastSyncedAt, sync.conflicts, sync.queuedActions, sync.queuedUploads]));

  async function retry(item: QueueRow) {
    const action = JSON.parse(item.payload) as OfflineAction;
    const job = await getJob(action.workOrderId);
    if (!job || item.work_order_id !== job.id || (job.fieldLane || 'trade_team') !== item.field_lane
      || (action.fieldLane && action.fieldLane !== item.field_lane)) {
      return Alert.alert('Job unavailable', 'Your change was not applied. Sync again and check the job assignment with your manager.');
    }
    const currentRevision = action.type === 'set_task_status'
      ? job.tasks.find((task) => task.id === action.taskId)?.revision
      : action.type === 'save_job_form'
        ? job.forms.find((form) => form.id === action.formId)?.revision
        : job.revision;
    if (!currentRevision) return Alert.alert('Record unavailable', 'Your change was not applied. Sync and check the task or form on the job.');
    await retryConflict(item.id, {
      ...action,
      clientActionId: `act-${Crypto.randomUUID()}`,
      baseRevision: currentRevision,
    });
    await refreshLocal(); await syncNow(); await load();
  }

  function discard(item: QueueRow) {
    Alert.alert('Discard this saved change?', 'The server version will be kept. This cannot be undone.', [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => void discardAction(item.id).then(refreshLocal).then(load) },
    ]);
  }

  function discardRejectedUpload(item: UploadRow) {
    Alert.alert(
      'Discard this saved file?',
      'Capture the evidence again from its job. The rejected encrypted copy will be removed from this device.',
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => void discardUpload(item.id).then(refreshLocal).then(load),
        },
      ],
    );
  }

  return (
    <Screen>
      <Text accessibilityRole="header" style={styles.heading}>Sync</Text>
      {sync.updateRequired ? <View style={styles.update}><MaterialCommunityIcons name="cellphone-arrow-down" size={28} color={colours.red} /><View style={styles.flex}><Text style={styles.cardTitle}>App update required</Text><Text style={styles.body}>Install version {sync.updateRequired} or later to resume sync. Saved work has not been deleted.</Text></View></View> : null}
      <View style={styles.summary}>
        <View style={styles.summaryTop}><MaterialCommunityIcons name={sync.online ? 'cloud-check-outline' : 'cloud-off-outline'} size={34} color={colours.green} /><View style={styles.flex}><Text style={styles.cardTitle}>{sync.online ? 'Ready to sync' : 'Working offline'}</Text><Text style={styles.body}>Last completed: {timeLabel(sync.lastSyncedAt)}</Text></View></View>
        <View style={styles.counts}><View><Text style={styles.count}>{sync.queuedActions}</Text><Text style={styles.countLabel}>saved changes</Text></View><View><Text style={styles.count}>{sync.queuedUploads}</Text><Text style={styles.countLabel}>files waiting</Text></View><View><Text style={styles.count}>{sync.conflicts}</Text><Text style={styles.countLabel}>need review</Text></View></View>
        <FieldButton loading={sync.running} disabled={!sync.online || Boolean(sync.updateRequired)} onPress={() => void syncNow()}>Sync now</FieldButton>
      </View>
      {listState === 'error' ? <View style={styles.problem}>
        <Text accessibilityLiveRegion="polite" style={styles.body}>Could not check saved work on this phone.</Text>
        <FieldButton variant="secondary" onPress={() => void load()}>Check again</FieldButton>
      </View> : null}
      {activitySaves.length ? <View style={styles.section}>
        <Text style={styles.sectionTitle}>Activity forms</Text>
        {activitySaves.map(item => {
          const job = jobs.find(job => job.id === item.workOrderId && job.fieldLane !== 'creditex_manual');
          const intent = job?.complianceIntents?.find(intent => intent.id === item.intentId);
          return <View key={`${item.workOrderId}:${item.intentId}`} style={styles.problem}>
            {job && intent ? <>
              <Text style={styles.problemTitle}>{job.workNumber} · {intent.activityTitle}</Text>
              <Text style={styles.body}>{item.retrying ? 'Saved on this phone. Waiting for confirmation.' : 'Open the form, correct the issue and tap Done.'}</Text>
              {item.error ? <Text style={styles.body}>{item.error}</Text> : null}
              {!item.retrying ? <FieldButton variant="secondary" onPress={() => router.push({
                pathname: '/job/[id]', params: { id: job.id, reviewActivity: intent.id },
              })}>Open form</FieldButton> : null}
            </> : <Text style={styles.body}>A saved form is waiting for an unavailable job. Sync again and check the assignment with your manager.</Text>}
          </View>;
        })}
      </View> : null}
      {problems.length ? <View style={styles.section}>
        <Text style={styles.sectionTitle}>Review saved changes</Text>
        {problems.map(item => {
          const canApply = item.status === 'conflict' &&
            !['WORK_PACK_ANSWER_CONFLICT', 'VISIT_REVISION_CONFLICT', 'VISIT_SELECTION_REQUIRED'].includes(item.error_code);
          const job = jobs.find(job => job.id === item.work_order_id && (job.fieldLane || 'trade_team') === item.field_lane);
          return <View key={item.id} style={styles.problem}>
            <Text style={styles.problemTitle}>{job ? `${job.workNumber} · ` : ''}{JSON.parse(item.payload).type.replaceAll('_', ' ')}</Text>
            <Text style={styles.body}>{item.error_message || 'The saved change could not be applied.'}</Text>
            {job ? <FieldButton variant="secondary" onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id } })}>Open job and review</FieldButton>
              : <Text style={styles.body}>Sync again and check the assignment with your manager.</Text>}
            <View style={styles.row}>
              {canApply && job ? <FieldButton variant="secondary" style={styles.action} disabled={sync.running} onPress={() => {
                void retry(item).catch(() => Alert.alert('Could not confirm the change', 'Sync again and check the job before retrying.'));
              }}>Apply to latest</FieldButton> : null}
              <FieldButton variant="danger" style={styles.action} onPress={() => discard(item)}>Discard</FieldButton>
            </View>
          </View>;
        })}
      </View> : null}
      {problemUploads.length ? <View style={styles.section}>
        <Text style={styles.sectionTitle}>Recapture rejected evidence</Text>
        {problemUploads.map(item => {
          const job = jobs.find(job => job.id === item.work_order_id && (job.fieldLane || 'trade_team') === item.field_lane);
          return <View key={item.id} style={styles.problem}>
            <Text style={styles.problemTitle}>{job ? `${job.workNumber} · ` : ''}{item.file_name}</Text>
            <Text style={styles.body}>{item.error_message || 'Capture this evidence again from the job requirement.'}</Text>
            {job ? <FieldButton variant="secondary" onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id } })}>Open job</FieldButton>
              : <Text style={styles.body}>Sync again and check the assignment with your manager.</Text>}
            <FieldButton variant="danger" onPress={() => discardRejectedUpload(item)}>Remove saved copy</FieldButton>
          </View>;
        })}
      </View> : null}
      {rentalSaves.length ? <View style={styles.section}><Text style={styles.sectionTitle}>Rental assessments</Text>{rentalSaves.map((item) => <View key={item.id} style={styles.problem}>
        <Text style={styles.problemTitle}>{item.finish ? item.finish.email ? 'Finish and email report' : 'Finish assessment' : item.purpose || 'Saved assessment answer'}</Text>
        <Text style={styles.body}>{item.error || (item.status === 'syncing' ? 'Syncing now' : 'Saved on this phone, waiting to sync')}</Text>
        {item.photos.some((photo) => !photo.linked) ? <Text style={styles.body}>{item.photos.filter((photo) => !photo.linked).length} photos retained on this phone</Text> : null}
        <FieldButton variant="secondary" onPress={() => router.push({ pathname: '/job/[id]', params: { id: item.workOrderId } })}>{item.status === 'conflict' ? 'Open job and review' : 'Open job'}</FieldButton>
      </View>)}</View> : null}
      {listState === 'ready' && !sync.running && !sync.updateRequired && !sync.conflicts && !sync.queuedActions && !sync.queuedUploads
        && !problems.length && !problemUploads.length && !rentalSaves.length && !activitySaves.length
        ? <View style={styles.clear}><MaterialCommunityIcons name="check-decagram-outline" size={38} color={colours.green} /><Text style={styles.cardTitle}>No sync issues</Text></View> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { color: colours.ink, fontSize: 28, fontWeight: '800' },
  summary: { backgroundColor: colours.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colours.line, gap: spacing.md },
  summaryTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flex: { flex: 1 },
  cardTitle: { color: colours.ink, fontSize: 19, fontWeight: '800' },
  body: { color: colours.muted, lineHeight: 20, marginTop: 3 },
  counts: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderBottomWidth: 1, borderColor: colours.line, paddingVertical: spacing.md },
  count: { color: colours.ink, fontSize: 24, fontWeight: '800' },
  countLabel: { color: colours.muted, fontSize: 12 },
  update: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: colours.redSoft },
  section: { gap: spacing.md },
  sectionTitle: { color: colours.ink, fontSize: 20, fontWeight: '800' },
  problem: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colours.surface, borderWidth: 1, borderColor: colours.line, gap: spacing.md },
  problemTitle: { color: colours.ink, fontWeight: '800', textTransform: 'capitalize' },
  row: { flexDirection: 'row', gap: spacing.sm },
  action: { flex: 1 },
  clear: { alignItems: 'center', gap: spacing.sm, padding: spacing.xl, borderRadius: radius.lg, backgroundColor: colours.mint },
});
