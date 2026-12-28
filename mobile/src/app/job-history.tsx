import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { FieldButton } from '@/components/field-button';
import { Screen } from '@/components/screen';
import { fieldHistoryRecord, scheduleSearchRequest, type ScheduleSearchResponse } from '@/lib/office';
import { dayLabel } from '@/lib/schedule';
import { colours, radius, spacing } from '@/lib/theme';
import { useBusinessApi } from '@/lib/use-business-api';
import { useApp } from '@/providers/app-provider';

export default function HistoryScreen() {
  const [attempt, setAttempt] = useState(0);
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, access, choosingBusiness, sync } = useApp();
  if (!user || access.status !== 'approved' || choosingBusiness || typeof id !== 'string' || !id) return null;
  if (!sync.online) return <Screen><Text style={styles.body}>Reconnect to check this older job. Downloaded jobs are still available in Jobs.</Text></Screen>;
  return <History key={JSON.stringify([user.localOwnerKey, id, attempt])} id={id} retry={() => setAttempt(n => n + 1)} />;
}

function History({ id, retry }: { id: string; retry: () => void }) {
  const request = useBusinessApi();
  const [job, setJob] = useState<ReturnType<typeof fieldHistoryRecord>>();
  const [error, setError] = useState('');
  useFocusEffect(useCallback(() => {
    let controller: AbortController | undefined;
    function check() {
      controller?.abort();
      setJob(undefined);
      setError('');
      if (AppState.currentState !== 'active') return;
      controller = new AbortController();
      const { signal } = controller;
      const path = scheduleSearchRequest('', false) + '&fieldRecord=' + encodeURIComponent(id);
      void request<ScheduleSearchResponse>(path, { signal }).then(data => {
        if (!signal.aborted && AppState.currentState === 'active') setJob(fieldHistoryRecord(data, id));
      }).catch(reason => {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not open job history. Check your connection and try again.');
      });
    }
    check();
    const listener = AppState.addEventListener('change', check);
    return () => { controller?.abort(); listener.remove(); setJob(undefined); };
  }, [id, request]));
  return <Screen>{job ? <View style={styles.panel}>
    <Text style={styles.status}>{job.workNumber} · {job.status.replaceAll('_', ' ')}</Text>
    <Text style={styles.title}>{job.title}</Text>
    {!!job.service && <Text style={styles.body}>{job.service}</Text>}
    <Text style={styles.body}>Created · {dayLabel(job.createdAt)}</Text>
    {!!job.scheduledStart && <Text style={styles.body}>Scheduled · {dayLabel(job.scheduledStart)}</Text>}
    <Text style={styles.body}>Updated · {dayLabel(job.updatedAt)}</Text>
    <Text style={styles.body}>Read only. This job is outside the schedule saved on this phone.</Text>
  </View> : error ? <>
    <Text accessibilityRole="alert" style={styles.body}>{error}</Text>
    <FieldButton onPress={retry}>Check again</FieldButton>
  </> : <Text style={styles.body}>Checking access to this job…</Text>}</Screen>;
}

const styles = StyleSheet.create({
  panel: { padding: spacing.md, gap: spacing.md, backgroundColor: colours.surface, borderRadius: radius.md },
  title: { color: colours.ink, fontSize: 21, fontWeight: '800' },
  body: { color: colours.ink, fontSize: 16, lineHeight: 22 },
  status: { color: colours.green, fontWeight: '700' },
});
