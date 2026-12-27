/// <reference types="expo/types/metro-require" />
import { JobToolsButton } from '@/components/trade-tools';
import { useBusinessApi } from '@/lib/use-business-api';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, AppState, Linking, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from '@/components/keyboard-aware-scroll-view';
import { JobAppointmentActions } from '@/components/job-appointment-actions';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { FieldPermissions } from '@/components/job-work-selection';

import { appointmentContactLinks, appointmentSavedMessage, type AppointmentAction, type AppointmentActionResult } from '@/lib/appointment-actions';
import { activeOffice, scheduleSearchPage, scheduleSearchRequest, type ScheduleSearchPage, type ScheduleSearchResponse } from '@/lib/office';
import { addDays, completedJobs, dailyAgenda, dayLabel, effectiveJobStart, isUnscheduledJob, isVisibleScheduleJob, localWorkDate, matchesJobSearch, scheduledJobsByDay, startOfWeek } from '@/lib/schedule';
import { colours, radius, spacing } from '@/lib/theme';
import type { FieldJob } from '@/lib/types';
import { useApp } from '@/providers/app-provider';

const JOB_STAGE_LABELS: Record<string, string> = {
  backlog: 'Unscheduled',
  ready: 'Unscheduled',
  scheduled: 'Scheduled',
  in_progress: 'Partial',
  blocked: 'Partial',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No show',
};

function stageLabel(value: string) {
  return JOB_STAGE_LABELS[value] || value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function jobStatusLabel(job: FieldJob) {
  const status = job.lifecycleStatus || job.stage;
  const outcome = job.auditOutcome ? stageLabel(job.auditOutcome) : '';
  return status === 'audited' && outcome ? `Audited | ${outcome}` : stageLabel(status);
}

function NextVisit({ job }: { job: FieldJob }) {
  const { call, directions } = appointmentContactLinks(job, null);
  const title = job.protectedJob ? job.workNumber : job.title || job.workNumber;

  async function openLink(url: string, fallback: string) {
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert(fallback, 'Open the job for details.');
    }
  }

  return (
    <View style={styles.nextVisit}>
      <Pressable accessibilityRole="button" onPress={() => router.push(`/job/${job.id}`)} style={styles.visitIdentity}>
        <Text style={styles.toggleText}>Next visit · {dayLabel(effectiveJobStart(job))}</Text>
        <Text numberOfLines={2} style={styles.nextTitle}>{title}</Text>
      </Pressable>
      {call ? <Pressable accessibilityRole="link" accessibilityLabel="Call next customer" onPress={() => void openLink(call, 'Could not open the phone app')} style={styles.jobActions}>
        <MaterialCommunityIcons name="phone-outline" size={24} color={colours.green} />
      </Pressable> : null}
      {directions ? <Pressable accessibilityRole="link" accessibilityLabel="Directions to next visit" onPress={() => void openLink(directions, 'Could not open directions')} style={styles.jobActions}>
        <MaterialCommunityIcons name="directions" size={25} color={colours.green} />
      </Pressable> : null}
    </View>
  );
}

function JobCard({ job, reason, onActions }: { job: FieldJob; reason?: string; onActions: (job: FieldJob) => void }) {
  const done = job.tasks.filter((task) => task.status === 'done').length;
  const rental = job.rentalInspection;
  const start = effectiveJobStart(job);
  const reschedule = job.stage === 'no_show' || job.lifecycleStatus === 'no_show';
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(`/job/${job.id}`)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.cardTop}>
        <View style={styles.cardIdentity}><View style={styles.number}><Text style={styles.numberText}>{job.workNumber}</Text></View>
          <View style={[styles.stage, (job.stage === 'blocked' || job.stage === 'no_show' || job.auditOutcome === 'failed' || job.auditOutcome === 'correction_required') && styles.blocked]}><Text style={styles.stageText}>{jobStatusLabel(job)}</Text></View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${job.workNumber}`} onPress={(event) => { event.stopPropagation(); onActions(job); }} style={styles.jobActions}><MaterialCommunityIcons name="dots-vertical" color={colours.ink} size={26} /></Pressable>
      </View>
      {reason ? <Text style={styles.reason}>{reason}</Text> : null}
      <Text style={styles.jobTitle}>{job.title || 'Field job'}</Text>
      {!job.protectedJob && job.customerName ? <Text style={styles.factText}>{job.customerName}</Text> : null}
      {(!reason || start) ? <View style={styles.fact}><MaterialCommunityIcons name="clock-outline" color={colours.muted} size={19} /><Text style={styles.factText}>{reschedule ? 'Ready to reschedule' : dayLabel(start)}</Text></View> : null}
      <View style={styles.fact}><MaterialCommunityIcons name={job.protectedJob ? 'shield-lock-outline' : 'map-marker-outline'} color={job.protectedJob ? colours.green : colours.muted} size={19} /><Text numberOfLines={2} style={styles.factText}>{job.protectedJob ? `${job.siteArea || 'Service region'} | Australian Energy Assessments protected` : job.serviceAddress || job.siteArea || 'Address available when assigned'}</Text></View>
      {rental || job.tasks.length > 0 ? <View style={styles.progressRow}><Text style={styles.progressText}>{rental
        ? rental.status === 'issued'
          ? `Rental report issued | ${rental.progress.evidenceFiles} evidence files`
          : `${rental.progress.completeModules} of ${rental.progress.moduleTotal} assessment modules complete`
        : `${done} of ${job.tasks.length} checklist items complete`}</Text><MaterialCommunityIcons name="chevron-right" color={colours.green} size={24} /></View> : null}
    </Pressable>
  );
}

function JobSearchResults({ query, completed, online, jobs, deleted, onActions }: {
  query: string; completed: boolean; online: boolean; jobs: FieldJob[]; deleted: string[]; onActions: (job: FieldJob) => void;
}) {
  const request = useBusinessApi();
  const [results, setResults] = useState<ScheduleSearchPage>({ items: [], next: '' });
  const [pending, setPending] = useState(online);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState({ cursor: '' });
  const [shown, setShown] = useState(20);
  useFocusEffect(useCallback(() => {
    if (!online) return;
    const controller = new AbortController();
    setPending(true);
    setFailed(false);
    const timer = setTimeout(() => {
      const path = scheduleSearchRequest(query, completed, attempt.cursor);
      void request<ScheduleSearchResponse>(path, { signal: controller.signal }).then(data => {
        if (controller.signal.aborted) return;
        const page = scheduleSearchPage(data, completed);
        setResults(previous => {
          const items = new Map((attempt.cursor ? previous.items : []).map(item => [item.id, item]));
          for (const item of page.items) items.set(item.id, item);
          return { items: [...items.values()], next: page.next };
        });
      }).catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      }).finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    }, attempt.cursor ? 0 : 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt, completed, online, query, request]));

  const { local, older } = useMemo(() => {
    const remote = new Map(results.items.map(item => [item.id, item]));
    for (const id of deleted) remote.delete(id);
    const matches = jobs.filter(job => {
      const found = job.fieldLane !== 'creditex_manual' && remote.delete(job.id);
      return found || matchesJobSearch(job, query);
    });
    return { local: completed ? completedJobs(matches) : matches, older: [...remote.values()] };
  }, [jobs, deleted, completed, query, results]);
  const count = local.length + older.length;
  return <>
    <Text accessibilityRole="header" style={styles.section}>{completed ? 'Completed jobs' : 'Search results'} ({count}{results.next ? '+' : ''})</Text>
    {pending && <Text accessibilityLiveRegion="polite" style={styles.jobCount}>Checking the job register…</Text>}
    {!online && <Text style={styles.jobCount}>Searching downloaded details only. Customer emails and older addresses may need an online search.</Text>}
    {failed && <Pressable accessibilityRole="button" onPress={() => setAttempt({ cursor: attempt.cursor })} style={styles.scheduleToggle}>
      <Text style={styles.toggleText}>Couldn’t check the job register. Check your connection and tap to try again.</Text>
    </Pressable>}
    {!count && !pending && !failed && !results.next && <Text style={styles.emptyText}>{completed ? 'No matching completed jobs.' : 'No matching jobs.'}</Text>}
    {local.slice(0, shown).map(job => <JobCard key={job.id} job={job} onActions={onActions} />)}
    {local.length > shown && <Pressable accessibilityRole="button" onPress={() => setShown(value => value + 20)} style={styles.scheduleToggle}>
      <Text style={styles.toggleText}>Show more downloaded jobs</Text>
    </Pressable>}
    {older.length > 0 && <Text style={styles.jobCount}>Online matches outside this device’s schedule</Text>}
    {older.map(job => <View key={job.id} style={styles.card}>
      <Text selectable style={styles.jobTitle}>{job.workNumber} · {stageLabel(job.status)}</Text>
      <Text style={styles.factText}>{job.title}</Text>
    </View>)}
    {results.next && !pending && !failed && <Pressable accessibilityRole="button" onPress={() => setAttempt({ cursor: results.next })} style={styles.scheduleToggle}>
      <Text style={styles.toggleText}>Show more online matches</Text>
    </Pressable>}
  </>;
}

export default function WorkScreen() {
  const { user } = useApp();
  return <BusinessSchedule key={user?.localOwnerKey} />;
}

function BusinessSchedule() {
  const { jobs, sync, syncNow, refreshLocal, user, access, businesses, choosingBusiness } = useApp();
  // Load the job screen code after the schedule paints. Do not mount a job,
  // start a time entry or read any customer records before a tap.
  const hasJobs = jobs.length > 0;
  useEffect(() => {
    if (!hasJobs) return;
    const idle = requestIdleCallback(() => {
      const screen = require.context('../job', false, /^\.\/\[id\]\.tsx$/);
      screen('./[id].tsx');
    });
    return () => cancelIdleCallback(idle);
  }, [hasJobs]);
  const [actionJob, setActionJob] = useState<FieldJob | null>(null);
  const [jobPatches, setJobPatches] = useState<Record<string, AppointmentActionResult['jobPatch']>>({});
  const [appointmentMessage, setAppointmentMessage] = useState('');
  const [deletedJobs, setDeletedJobs] = useState<string[]>([]);
  const visibleJobs = useMemo(() => jobs.filter((job) => !deletedJobs.includes(job.id)).map((job) => {
    const patch = jobPatches[job.id];
    return patch && (patch.revision ?? 0) > job.revision ? { ...job, ...patch } : job;
  }).filter(isVisibleScheduleJob), [jobs, jobPatches, deletedJobs]);
  const [now, setNow] = useState(() => new Date());
  const [pickedDate, setPickedDate] = useState<Date | null>(null);
  const [filter, setFilter] = useState<'day' | 'unscheduled' | 'todo'>('day');
  useFocusEffect(useCallback(() => {
    const refreshTime = () => setNow(new Date());
    refreshTime();
    const timer = setInterval(refreshTime, 60_000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refreshTime();
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []));
  const today = localWorkDate(now);
  const selectedDate = pickedDate ?? now;
  const selectedKey = localWorkDate(selectedDate);
  const { next, due } = useMemo(() => dailyAgenda(visibleJobs, now), [visibleJobs, now]);
  const [search, setSearch] = useState('');
  const [completed, setCompleted] = useState(false);
  const [shown, setShown] = useState(20);
  const searching = Boolean(search.trim());
  const onlineSearch = sync.online && access.status === 'approved' && !choosingBusiness
    && (user?.authMode === 'field_pin' || !!activeOffice(user, businesses, true, false));
  const finished = useMemo(() => completed ? completedJobs(visibleJobs) : [], [completed, visibleJobs]);
  const week = useMemo(() => {
    const start = startOfWeek(selectedDate);
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }, [selectedDate]);
  const scheduled = useMemo(() => scheduledJobsByDay(visibleJobs), [visibleJobs]);
  const unscheduledJobs = useMemo(() => visibleJobs.filter(isUnscheduledJob), [visibleJobs]);
  const showingBacklog = filter === 'unscheduled' && unscheduledJobs.length > 0;
  const showingTasks = filter === 'todo' && due.length > 0;
  const showingDay = !showingBacklog && !showingTasks;
  const dayJobs = showingBacklog ? unscheduledJobs : scheduled.get(selectedKey) ?? [];
  const selectedLabel = selectedDate.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
  const [createOpen, setCreateOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function pullToRefresh() {
    if (refreshing || sync.running) return;
    setRefreshing(true);
    try {
      await syncNow();
    } catch {
      Alert.alert('Could not refresh the schedule', 'Check your connection and try again. Open Sync for details.');
    } finally {
      setRefreshing(false);
    }
  }

  function appointmentSaved(action: AppointmentAction, result: AppointmentActionResult) {
    if (!actionJob) return;
    const deletedJobId = result.deletedJobId;
    if (deletedJobId) setDeletedJobs((current) => [...current, deletedJobId]);
    setJobPatches((current) => ({ ...current, [actionJob.id]: result.jobPatch }));
    setAppointmentMessage(appointmentSavedMessage(action, result));
    setActionJob(null);
    if (deletedJobId) void refreshLocal();
    void syncNow();
  }

  function selectDay(date: Date) {
    setFilter('day');
    setPickedDate(localWorkDate(date) === localWorkDate() ? null : date);
  }

  return (
    <SafeAreaView edges={['bottom']} style={styles.safe}>
      <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colours.green} />}>
        <View style={styles.searchRow}><MaterialCommunityIcons name="magnify" size={24} color={colours.muted} /><TextInput accessibilityLabel={completed ? 'Search completed jobs' : 'Search jobs'} value={search} maxLength={100} onChangeText={value => { setSearch(value); setShown(20); }} placeholder="Name, phone, email, address or job no." placeholderTextColor={colours.muted} autoCorrect={false} autoCapitalize="none" returnKeyType="search" style={styles.searchInput} />{search ? <Pressable accessibilityRole="button" accessibilityLabel="Clear job search" onPress={() => setSearch('')} style={styles.iconButton}><MaterialCommunityIcons name="close" size={22} color={colours.ink} /></Pressable> : null}</View>
        {sync.message || !sync.online ? (
          <View style={[styles.syncNote, !sync.online && styles.offline]}>
            <MaterialCommunityIcons name={sync.online ? 'cloud-outline' : 'cloud-off-outline'} size={19} color={sync.online ? colours.muted : colours.amber} />
            <Text style={styles.syncText}>{!sync.online ? 'Offline. ' : ''}{sync.running && sync.online && !jobs.length
              ? 'Checking for jobs in the background...' : sync.message}</Text>
          </View>
        ) : null}
        {appointmentMessage ? <View style={styles.syncNote}><Text accessibilityLiveRegion="polite" style={styles.syncText}>{appointmentMessage}</Text><Pressable accessibilityRole="button" accessibilityLabel="Dismiss appointment update" onPress={() => setAppointmentMessage('')} style={styles.iconButton}><MaterialCommunityIcons name="close" size={20} color={colours.ink} /></Pressable></View> : null}
        <JobToolsButton completed={completed} toggleCompleted={() => { setCompleted(!completed); setShown(20); }} />
        {searching ? <JobSearchResults key={`${onlineSearch}:${completed}:${search.trim()}`} query={search.trim()}
          completed={completed} online={onlineSearch} jobs={visibleJobs} deleted={deletedJobs} onActions={setActionJob} /> : completed ? <>
          <Text accessibilityRole="header" style={styles.section}>Completed jobs ({finished.length})</Text>
          {finished.slice(0, shown).map(job => <JobCard key={job.id} job={job} onActions={setActionJob} />)}
          {!finished.length && <Text style={styles.emptyText}>No completed jobs on this device. Pull down to sync or search above.</Text>}
          {finished.length > shown && <Pressable accessibilityRole="button" onPress={() => setShown(count => count + 20)} style={styles.scheduleToggle}>
            <Text style={styles.toggleText}>Show more completed jobs</Text>
          </Pressable>}
        </> : <>
        <View style={styles.calendarCard}>
          <View style={styles.calendarTop}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous week" onPress={() => selectDay(addDays(selectedDate, -7))} style={styles.iconButton}><MaterialCommunityIcons name="chevron-left" size={26} color={colours.ink} /></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Jump to today" onPress={() => selectDay(new Date())} style={styles.monthButton}>
              <Text style={styles.month}>{selectedDate.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}</Text>
              <Text style={styles.todayLink}>Jump to today</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Next week" onPress={() => selectDay(addDays(selectedDate, 7))} style={styles.iconButton}><MaterialCommunityIcons name="chevron-right" size={26} color={colours.ink} /></Pressable>
          </View>
          <View style={styles.dayStrip}>{week.map((date) => {
            const key = localWorkDate(date);
            const active = key === selectedKey && showingDay;
            const count = scheduled.get(key)?.length ?? 0;
            const label = date.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
            return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
              accessibilityLabel={`${label}, ${count} ${count === 1 ? 'job' : 'jobs'}`}
              onPress={() => selectDay(date)} style={[styles.day, active && styles.dayActive]}>
              <Text style={[styles.dayName, active && styles.dayTextActive]}>{date.toLocaleDateString('en-AU', { weekday: 'narrow' })}</Text>
              <Text style={[styles.dayNumber, active && styles.dayTextActive]}>{date.getDate()}</Text>
              <View style={[styles.jobDot, count > 0 && (active ? styles.jobDotActive : styles.jobDotAvailable)]} />
            </Pressable>;
          })}</View>
        </View>
        {showingDay && selectedKey === today && next ? <NextVisit job={next} /> : null}
        <View style={styles.dayHeading}>
          <Text accessibilityRole="header" style={styles.section}>{showingTasks ? 'To do' : showingBacklog ? 'Unscheduled' : today === selectedKey ? 'Today' : selectedLabel} ({showingTasks ? due.length : dayJobs.length})</Text>
          {!showingDay ? (
            <Pressable accessibilityRole="button" onPress={() => setFilter('day')} style={styles.scheduleToggle}>
              <Text style={styles.toggleText}>Back to day</Text>
            </Pressable>
          ) : <>
            {due.length > 0 && <Pressable accessibilityRole="button" accessibilityLabel={`To do, ${due.length} ${due.length === 1 ? 'job' : 'jobs'}`} onPress={() => setFilter('todo')} style={styles.scheduleToggle}>
              <Text style={styles.reason}>To do ({due.length})</Text>
            </Pressable>}
            {unscheduledJobs.length > 0 && <Pressable accessibilityRole="button" onPress={() => setFilter('unscheduled')} style={styles.scheduleToggle}>
              <Text style={styles.toggleText}>Unscheduled ({unscheduledJobs.length})</Text>
            </Pressable>}
          </>}
        </View>
        {showingTasks ? due.map(({ job, reason }) => <JobCard key={job.id} job={job} reason={reason} onActions={setActionJob} />)
          : dayJobs.map((job) => <JobCard key={job.id} job={job} onActions={setActionJob} />)}
        {showingDay && !dayJobs.length && !sync.running ? <View style={styles.empty}><Text style={styles.emptyTitle}>No jobs on this day</Text><Text style={styles.emptyText}>Choose another date or pull down to refresh.</Text></View> : null}
        </>}
      </KeyboardAwareScrollView>
      {actionJob ? <JobAppointmentActions key={actionJob.id} job={actionJob} online={sync.online} onClose={() => setActionJob(null)} onSaved={appointmentSaved} /> : null}
      {createOpen && <NewActions key={JSON.stringify([user?.localOwnerKey, sync.online])} onClose={() => setCreateOpen(false)} />}
      <Pressable accessibilityRole="button" accessibilityLabel="Open new action menu" onPress={() => setCreateOpen(true)} style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}><MaterialCommunityIcons name="plus" color={colours.forest} size={28} /><Text style={styles.addButtonText}>New</Text></Pressable>
    </SafeAreaView>
  );
}

function NewActions({ onClose }: { onClose: () => void }) {
  const apiRequest = useBusinessApi();
  const { user, sync } = useApp();
  const [commercialPermissions, setPermissions] = useState<FieldPermissions | null>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!sync.online) return;
    let active = true;
    void apiRequest<{ permissions: FieldPermissions | null }>('/api/field/access')
      .then(result => { if (active) setPermissions(result.permissions); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [apiRequest, attempt, sync.online]);

  const canAddJob = sync.online ? commercialPermissions?.canCreateJobs : user?.permissions.canCreateJobs;
  const canQuote = sync.online && commercialPermissions?.canManageQuotes && commercialPermissions.canCreateQuickQuotes;
  const canInvoice = sync.online && commercialPermissions?.canManageInvoices;

  function open(kind: 'job' | 'quote' | 'invoice') {
    onClose();
    if (kind === 'job') router.push('/new-job');
    else router.push({ pathname: '/new-commercial', params: { kind } });
  }

  return (
    <Modal animationType="fade" transparent visible onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close new action menu" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal style={styles.actionSheet}>
          <View style={styles.actionHeader}>
            <Text style={styles.actionTitle}>Create</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.actionClose}>
              <MaterialCommunityIcons name="close" color={colours.ink} size={25} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.actionList}>
            {canAddJob && <Pressable accessibilityRole="button" onPress={() => open('job')} style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}>
              <MaterialCommunityIcons name="calendar-plus" color={colours.green} size={26} />
              <Text style={styles.actionLabel}>New job</Text>
            </Pressable>}
            {canQuote && <Pressable accessibilityRole="button" onPress={() => open('quote')} style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}>
              <MaterialCommunityIcons name="file-document-edit-outline" color={colours.green} size={26} />
              <Text style={styles.actionLabel}>New quote</Text>
            </Pressable>}
            {canInvoice && <Pressable accessibilityRole="button" onPress={() => open('invoice')} style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}>
              <MaterialCommunityIcons name="receipt-text-plus-outline" color={colours.green} size={26} />
              <Text style={styles.actionLabel}>New invoice</Text>
            </Pressable>}
            {user?.localOwnerKey && !user.ownerId.startsWith('compliance:') && <Pressable accessibilityRole="button"
              onPress={() => { onClose(); router.push('/expenses'); }} style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}>
              <MaterialCommunityIcons name="receipt-text-outline" color={colours.green} size={26} />
              <Text style={styles.actionLabel}>Expenses & mileage</Text>
            </Pressable>}
            {!sync.online ? <Text style={styles.actionDetail}>Reconnect to save a job, quote or invoice.</Text>
              : failed ? <Pressable accessibilityRole="button" onPress={() => { setFailed(false); setAttempt(value => value + 1); }} style={styles.actionRow}>
                <Text accessibilityLiveRegion="polite" style={styles.actionError}>Could not check access. Tap to try again.</Text>
              </Pressable>
              : commercialPermissions === undefined ? <Text accessibilityLiveRegion="polite" style={styles.actionDetail}>Checking access...</Text>
              : !canAddJob && !canQuote && !canInvoice ? <Text style={styles.actionDetail}>Ask your team admin for access to create jobs, quotes or invoices.</Text>
              : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colours.cream },
  content: { padding: spacing.md, gap: spacing.sm, paddingBottom: 112 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colours.surface, borderRadius: radius.md, borderColor: colours.line, borderWidth: 1, paddingHorizontal: spacing.sm, minHeight: 54 },
  searchInput: { flex: 1, minWidth: 0, minHeight: 52, color: colours.ink, fontSize: 15 },
  nextVisit: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, backgroundColor: colours.mint, borderRadius: radius.md },
  visitIdentity: { flex: 1, gap: 2, minHeight: 44, justifyContent: 'center' },
  nextTitle: { color: colours.ink, fontWeight: '700' },
  reason: { color: colours.amber, fontWeight: '700' },
  addButtonText: { color: colours.forest, fontWeight: '800', fontSize: 17 },
  offline: { backgroundColor: colours.amberSoft },
  syncNote: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radius.sm },
  syncText: { flex: 1, color: colours.muted, fontSize: 13, lineHeight: 18 },
  calendarCard: { backgroundColor: colours.surface, borderWidth: 1, borderColor: colours.line, borderRadius: radius.lg, padding: spacing.sm, gap: spacing.sm },
  calendarTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colours.mint, alignItems: 'center', justifyContent: 'center' },
  monthButton: { flex: 1, minHeight: 44, justifyContent: 'center' },
  month: { color: colours.ink, fontWeight: '800', fontSize: 17, textAlign: 'center' },
  todayLink: { color: colours.green, fontWeight: '700', fontSize: 12, textAlign: 'center', marginTop: 2 },
  dayStrip: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  day: { flex: 1, minHeight: 60, alignItems: 'center', justifyContent: 'center', borderRadius: 14, gap: 3 },
  dayActive: { backgroundColor: colours.green },
  dayName: { color: colours.muted, fontSize: 12, fontWeight: '800' },
  dayNumber: { color: colours.ink, fontSize: 18, fontWeight: '800' },
  dayTextActive: { color: colours.forest },
  jobDot: { width: 6, height: 6, borderRadius: 3 },
  jobDotActive: { backgroundColor: colours.forest },
  jobDotAvailable: { backgroundColor: colours.green },
  dayHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  scheduleToggle: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm, backgroundColor: colours.mint, borderRadius: radius.sm },
  toggleText: { color: colours.green, fontWeight: '700' },
  section: { color: colours.ink, fontWeight: '800', fontSize: 20 },
  jobCount: { color: colours.muted, marginTop: 2 },
  card: { backgroundColor: colours.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colours.line, padding: spacing.md, gap: spacing.sm },
  pressed: { opacity: 0.72 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cardIdentity: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  jobActions: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  number: { backgroundColor: colours.forest, borderRadius: 7, paddingHorizontal: 9, paddingVertical: 6 },
  numberText: { color: colours.white, fontSize: 12, fontWeight: '800' },
  stage: { backgroundColor: colours.mint, borderRadius: 999, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  blocked: { backgroundColor: colours.amberSoft },
  stageText: { color: colours.ink, fontSize: 12, fontWeight: '700' },
  jobTitle: { color: colours.ink, fontSize: 20, fontWeight: '800' },
  fact: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  factText: { flex: 1, color: colours.muted, lineHeight: 21 },
  progressRow: { borderTopWidth: 1, borderTopColor: colours.line, paddingTop: spacing.sm, marginTop: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  progressText: { color: colours.ink, flex: 1 },
  empty: { alignItems: 'center', padding: spacing.xl, backgroundColor: colours.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colours.line, gap: spacing.sm },
  emptyTitle: { color: colours.ink, fontSize: 20, fontWeight: '800', textAlign: 'center' },
  emptyText: { color: colours.muted, lineHeight: 21, textAlign: 'center' },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 31, 33, 0.58)' },
  actionSheet: { maxHeight: '78%', backgroundColor: colours.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.sm, borderWidth: 1, borderColor: colours.line },
  actionHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.xs },
  actionList: { gap: spacing.sm },
  actionTitle: { color: colours.ink, fontSize: 22, lineHeight: 28, fontWeight: '800', marginTop: 3 },
  actionClose: { width: 42, height: 42, borderRadius: 14, backgroundColor: colours.mint, alignItems: 'center', justifyContent: 'center' },
  actionRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colours.line, backgroundColor: colours.surfaceRaised },
  actionLabel: { flexShrink: 1, color: colours.ink, fontSize: 17, fontWeight: '800' },
  actionDetail: { color: colours.muted, lineHeight: 19 },
  actionError: { color: colours.red, lineHeight: 20, padding: spacing.sm },
  addButton: { position: 'absolute', right: spacing.lg, bottom: spacing.lg, paddingHorizontal: spacing.md, height: 58, borderRadius: 22, flexDirection: 'row', gap: spacing.xs, backgroundColor: colours.green, alignItems: 'center', justifyContent: 'center', elevation: 8, shadowColor: '#001f21', shadowOpacity: 0.24, shadowRadius: 10, shadowOffset: { width: 0, height: 5 } },
});
