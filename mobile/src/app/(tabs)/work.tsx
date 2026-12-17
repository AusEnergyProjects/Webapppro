import { useBusinessApi } from '@/lib/use-business-api';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from '@/components/keyboard-aware-scroll-view';
import { JobAppointmentActions } from '@/components/job-appointment-actions';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { FieldPermissions } from '@/components/job-work-selection';

import { appointmentSavedMessage, type AppointmentAction, type AppointmentActionResult } from '@/lib/appointment-actions';
import { addDays, effectiveJobStart, isUnscheduledJob, isVisibleScheduleJob, matchesJobSearch, startOfWeek } from '@/lib/schedule';
import { colours, radius, spacing } from '@/lib/theme';
import type { FieldJob } from '@/lib/types';
import { useApp } from '@/providers/app-provider';

function dayLabel(value: string) {
  if (!value) return 'Date to be arranged';
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return `Today, ${date.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}`;
  return date.toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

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

function dateKey(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function JobCard({ job, onActions }: { job: FieldJob; onActions: (job: FieldJob) => void }) {
  const done = job.tasks.filter((task) => task.status === 'done').length;
  const rental = job.rentalInspection;
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(`/job/${job.id}`)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.cardTop}>
        <View style={styles.cardIdentity}><View style={styles.number}><Text style={styles.numberText}>{job.workNumber}</Text></View>
          <View style={[styles.stage, (job.stage === 'blocked' || job.stage === 'no_show' || job.auditOutcome === 'failed' || job.auditOutcome === 'correction_required') && styles.blocked]}><Text style={styles.stageText}>{jobStatusLabel(job)}</Text></View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${job.workNumber}`} onPress={(event) => { event.stopPropagation(); onActions(job); }} style={styles.jobActions}><MaterialCommunityIcons name="dots-vertical" color={colours.ink} size={26} /></Pressable>
      </View>
      <Text style={styles.jobTitle}>{job.title || 'Field job'}</Text>
      {!job.protectedJob && job.customerName ? <Text style={styles.factText}>{job.customerName}</Text> : null}
      <View style={styles.fact}><MaterialCommunityIcons name="clock-outline" color={colours.muted} size={19} /><Text style={styles.factText}>{job.stage === 'no_show' || job.lifecycleStatus === 'no_show' ? 'Ready to reschedule' : dayLabel(effectiveJobStart(job))}</Text></View>
      <View style={styles.fact}><MaterialCommunityIcons name={job.protectedJob ? 'shield-lock-outline' : 'map-marker-outline'} color={job.protectedJob ? colours.green : colours.muted} size={19} /><Text numberOfLines={2} style={styles.factText}>{job.protectedJob ? `${job.siteArea || 'Service region'} | Australian Energy Assessments protected` : job.serviceAddress || job.siteArea || 'Address available when assigned'}</Text></View>
      <View style={styles.progressRow}><Text style={styles.progressText}>{rental
        ? rental.status === 'issued'
          ? `Rental report issued | ${rental.progress.evidenceFiles} evidence files`
          : `${rental.progress.completeModules} of ${rental.progress.moduleTotal} assessment modules complete`
        : job.tasks.length ? `${done} of ${job.tasks.length} checklist items complete`
          : (job.complianceIntents?.length || job.forms?.length) ? 'Open job forms and details' : 'Open job details'}</Text><MaterialCommunityIcons name="chevron-right" color={colours.green} size={24} /></View>
    </Pressable>
  );
}

export default function WorkScreen() {
  const { jobs, sync, syncNow, refreshLocal, user } = useApp();
  const [actionJob, setActionJob] = useState<FieldJob | null>(null);
  const [jobPatches, setJobPatches] = useState<Record<string, AppointmentActionResult['jobPatch']>>({});
  const [appointmentMessage, setAppointmentMessage] = useState('');
  const [deletedJobs, setDeletedJobs] = useState<string[]>([]);
  const visibleJobs = useMemo(() => jobs.filter((job) => !deletedJobs.includes(job.id)).map((job) => {
    const patch = jobPatches[job.id];
    return patch && (patch.revision ?? 0) > job.revision ? { ...job, ...patch } : job;
  }).filter(isVisibleScheduleJob), [jobs, jobPatches, deletedJobs]);
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const weekStart = useMemo(() => startOfWeek(selectedDate), [selectedDate]);
  const [showUnscheduled, setShowUnscheduled] = useState(false);
  const [search, setSearch] = useState('');
  const searching = Boolean(search.trim());
  const searchResults = useMemo(() => visibleJobs.filter((job) => matchesJobSearch(job, search)), [visibleJobs, search]);
  const week = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart]);
  const selectedKey = dateKey(selectedDate);
  const selectedJobs = useMemo(() => visibleJobs
    .filter((job) => dateKey(effectiveJobStart(job)) === selectedKey)
    .sort((left, right) => Date.parse(effectiveJobStart(left)) - Date.parse(effectiveJobStart(right))), [visibleJobs, selectedKey]);
  const unscheduledJobs = useMemo(() => visibleJobs.filter(isUnscheduledJob), [visibleJobs]);
  const showingBacklog = showUnscheduled && unscheduledJobs.length > 0;
  const dayJobs = showingBacklog ? unscheduledJobs : selectedJobs;
  const selectedLabel = selectedDate.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
  const [createOpen, setCreateOpen] = useState(false);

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
    setShowUnscheduled(false);
    setSelectedDate(date);
  }

  return (
    <SafeAreaView edges={['bottom']} style={styles.safe}>
      <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={sync.running} onRefresh={() => void syncNow()} tintColor={colours.green} />}>
        <View style={styles.searchRow}><MaterialCommunityIcons name="magnify" size={24} color={colours.muted} /><TextInput accessibilityLabel="Search downloaded jobs" value={search} onChangeText={setSearch} placeholder="Name, address or job number" placeholderTextColor={colours.muted} autoCorrect={false} returnKeyType="search" style={styles.searchInput} />{search ? <Pressable accessibilityRole="button" accessibilityLabel="Clear job search" onPress={() => setSearch('')} style={styles.iconButton}><MaterialCommunityIcons name="close" size={22} color={colours.ink} /></Pressable> : null}</View>
        {sync.message || !sync.online ? (
          <View style={[styles.syncNote, !sync.online && styles.offline]}>
            <MaterialCommunityIcons name={sync.online ? 'cloud-outline' : 'cloud-off-outline'} size={19} color={sync.online ? colours.muted : colours.amber} />
            <Text style={styles.syncText}>{!sync.online ? 'Offline. ' : ''}{sync.message}</Text>
          </View>
        ) : null}
        {appointmentMessage ? <View style={styles.syncNote}><Text accessibilityLiveRegion="polite" style={styles.syncText}>{appointmentMessage}</Text><Pressable accessibilityRole="button" accessibilityLabel="Dismiss appointment update" onPress={() => setAppointmentMessage('')} style={styles.iconButton}><MaterialCommunityIcons name="close" size={20} color={colours.ink} /></Pressable></View> : null}
        {searching ? <>
          <View><Text style={styles.section}>Search results</Text><Text style={styles.jobCount}>{searchResults.length} {searchResults.length === 1 ? 'match' : 'matches'} across downloaded jobs</Text></View>
          {searchResults.map((job) => <JobCard key={job.id} job={job} onActions={setActionJob} />)}
          {!searchResults.length ? <View style={styles.empty}><Text style={styles.emptyTitle}>No matching jobs</Text><Text style={styles.emptyText}>Search by customer, street or job number.</Text></View> : null}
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
            const key = dateKey(date);
            const active = key === selectedKey && !showingBacklog;
            const count = visibleJobs.filter((job) => dateKey(effectiveJobStart(job)) === key).length;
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
        <View style={styles.dayHeading}>
          <Text accessibilityRole="header" style={styles.section}>{showingBacklog ? 'Unscheduled' : dateKey(new Date()) === selectedKey ? 'Today' : selectedLabel} ({dayJobs.length})</Text>
          {unscheduledJobs.length > 0 && (
            <Pressable accessibilityRole="button" onPress={() => setShowUnscheduled(!showingBacklog)} style={styles.scheduleToggle}>
              <Text style={styles.toggleText}>{showingBacklog ? 'Back to day' : `Unscheduled (${unscheduledJobs.length})`}</Text>
            </Pressable>
          )}
        </View>
        {dayJobs.map((job) => <JobCard key={job.id} job={job} onActions={setActionJob} />)}
        {!dayJobs.length && !sync.running ? <View style={styles.empty}><Text style={styles.emptyTitle}>No jobs on this day</Text><Text style={styles.emptyText}>Choose another date or pull down to refresh.</Text></View> : null}
        </>}
      </KeyboardAwareScrollView>
      {actionJob ? <JobAppointmentActions key={actionJob.id} job={actionJob} online={sync.online} onClose={() => setActionJob(null)} onSaved={appointmentSaved} /> : null}
      {createOpen && <NewActions key={JSON.stringify([user?.localOwnerKey, sync.online])} onClose={() => setCreateOpen(false)} />}
      <Pressable accessibilityRole="button" accessibilityLabel="Open new action menu" onPress={() => setCreateOpen(true)} style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}><MaterialCommunityIcons name="plus" color={colours.white} size={28} /><Text style={styles.addButtonText}>New</Text></Pressable>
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
  addButtonText: { color: colours.white, fontWeight: '800', fontSize: 17 },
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
