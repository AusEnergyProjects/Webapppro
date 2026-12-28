import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { FieldButton } from '@/components/field-button';
import { Screen } from '@/components/screen';
import { assertLocalDataOwner, getLocalDataOwner, subscribeLocalDataOwner } from '@/lib/database';
import { activeOffice } from '@/lib/office';
import { closeOutJobs, localWorkDate } from '@/lib/schedule';
import { decimal, expenseMonth, expenseTotals } from '@/lib/trade-expenses';
import { colours, radius, spacing } from '@/lib/theme';
import { useBusinessApi } from '@/lib/use-business-api';
import { useApp } from '@/providers/app-provider';

type BusinessReview = {
  overdue: number | null;
  unbilled: number | null;
  profitability: { marginCents: number | null; completeJobs: number; jobs: number } | null;
};
const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

export default function ReviewToday() {
  const { user, access, businesses, choosingBusiness, sync } = useApp();
  const [focused, setFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setFocused(AppState.currentState === 'active');
    const listener = AppState.addEventListener('change', state => setFocused(state === 'active'));
    const unsubscribe = subscribeLocalDataOwner(() => setFocused(false));
    return () => { unsubscribe(); listener.remove(); setFocused(false); };
  }, []));
  if (!focused || !user || choosingBusiness || access.status !== 'approved' || user.ownerId.startsWith('compliance:')) return null;
  const office = !!activeOffice(user, businesses, true, false);
  return <Today key={JSON.stringify([user.localOwnerKey, office, sync.online])} ownerKey={user.localOwnerKey} office={office} />;
}

function Today({ ownerKey, office }: { ownerKey: string; office: boolean }) {
  const { jobs, sync, user } = useApp();
  const request = useBusinessApi();
  const [totals, setTotals] = useState<ReturnType<typeof expenseTotals> | null>();
  const [report, setReport] = useState<BusinessReview | null>();
  const [reportError, setReportError] = useState(false);
  const [training, setTraining] = useState('');
  const [now] = useState(() => new Date());
  const [shown, setShown] = useState(5);
  const [attempt, setAttempt] = useState(0);
  const day = localWorkDate(now);
  const summary = closeOutJobs(jobs, now);
  const costs = report?.profitability;
  useEffect(() => {
    let active = true;
    void (async () => {
      const owner = await getLocalDataOwner();
      if (!active || owner.key !== ownerKey) return;
      const rows = await expenseMonth(owner, day.slice(0, 7));
      assertLocalDataOwner(owner);
      if (active) setTotals(expenseTotals(rows.filter(row => row.date === day)));
    })().catch(() => { if (active) setTotals(null); });
    return () => { active = false; };
  }, [day, ownerKey]);
  useEffect(() => {
    if (!sync.online) return;
    const controller = new AbortController();
    const { signal } = controller;
    const options = { signal, cache: 'no-store' as const };
    if (office) void request<{ review: BusinessReview | null }>('/api/trade-crm?mode=day-review', options)
      .then(data => { if (!signal.aborted) setReport(data.review); })
      .catch(() => { if (!signal.aborted) setReportError(true); });
    void request<{ memberId: string; outstanding: number; renewing: number }>('/api/trade-training?view=due', options)
      .then(data => {
        if (signal.aborted || data.memberId !== user?.memberId) return;
        setTraining([data.outstanding && data.outstanding + ' to complete', data.renewing && data.renewing + ' due for renewal within 30 days'].filter(Boolean).join(' · '));
      }).catch(() => { if (!signal.aborted) setTraining('Open Training to check your status'); });
    return () => controller.abort();
  }, [request, sync.online, office, user?.memberId, attempt]);
  return <Screen>
    <View style={styles.panel}>
      <Text style={styles.heading}>{now.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
      <Text style={styles.body}>{summary.finished} of {summary.visits} scheduled jobs finished on this phone</Text>
      {!sync.online && <Text style={styles.warning}>Offline. Showing downloaded work only.</Text>}
      {sync.queuedActions + sync.queuedUploads + sync.conflicts > 0 && <FieldButton variant="secondary" onPress={() => router.navigate('/(tabs)/sync')}>
        {sync.conflicts ? 'Review saved changes (' + sync.conflicts + ')' : 'Waiting to sync (' + (sync.queuedActions + sync.queuedUploads) + ')'}
      </FieldButton>}
      {summary.attention.slice(0, shown).map(({ job, reason }) =>
        <Pressable key={job.id} accessibilityRole="button" style={styles.row} onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id } })}>
          <Text style={styles.link}>{job.workNumber} · {job.protectedJob ? 'Protected job' : job.title}</Text>
          <Text style={styles.body}>{reason}</Text>
        </Pressable>)}
      {summary.attention.length > shown && <FieldButton variant="quiet" onPress={() => setShown(count => count + 5)}>Show more jobs</FieldButton>}
    </View>
    <Pressable accessibilityRole="button" style={styles.panel} onPress={() => router.push('/expenses')}>
      <Text style={styles.link}>Expenses and mileage</Text>
      <Text style={styles.body}>{totals ? '$' + decimal(totals.expense) + ' · ' + decimal(totals.trip) + ' km recorded today'
        : totals === null ? 'Open the log to check your saved trips and expenses.' : 'Checking this phone...'}</Text>
    </Pressable>
    {!!training && <Pressable accessibilityRole="button" style={styles.panel} onPress={() => router.navigate('/(tabs)/training')}>
      <Text style={styles.link}>Training</Text><Text style={styles.body}>{training}</Text>
    </Pressable>}
    {office && sync.online && report === undefined && <Text style={styles.body} accessibilityLiveRegion="polite">
      {reportError ? 'Could not check the latest business figures.' : 'Checking business access...'}
    </Text>}
    {reportError && <FieldButton variant="secondary" onPress={() => { setReportError(false); setAttempt(value => value + 1); }}>Try again</FieldButton>}
    {report && <View style={styles.panel}>
      <Text style={styles.heading}>Business follow-up</Text>
      {report.unbilled !== null && <Text style={styles.body}>Completed jobs without an invoice · {report.unbilled}</Text>}
      {report.overdue !== null && <Text style={styles.body}>Overdue invoices · {report.overdue}</Text>}
      {costs && costs.marginCents !== null && <Text style={styles.body}>This month’s margin · {currency.format(costs.marginCents / 100)} across {costs.completeJobs} of {costs.jobs} jobs with complete costs</Text>}
      <FieldButton variant="secondary" onPress={() => router.push('/business')}>Open business</FieldButton>
    </View>}
  </Screen>;
}

const styles = StyleSheet.create({
  panel: { padding: spacing.md, gap: spacing.sm, backgroundColor: colours.surface, borderRadius: radius.md },
  heading: { color: colours.ink, fontSize: 20, fontWeight: '800' },
  row: { gap: spacing.xs, paddingVertical: spacing.sm, borderTopWidth: 1, borderColor: colours.line },
  body: { color: colours.ink, fontSize: 16, lineHeight: 22 },
  link: { color: colours.green, fontSize: 16, fontWeight: '700' },
  warning: { color: colours.amber, fontSize: 16 },
});
