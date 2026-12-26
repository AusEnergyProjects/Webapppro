import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Redirect, router, useFocusEffect } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FieldButton } from '@/components/field-button';
import { FieldCommercialWorkspace } from '@/components/field-commercial-workspace';
import { JobAppointmentActions } from '@/components/job-appointment-actions';
import { KeyboardAwareScrollView } from '@/components/keyboard-aware-scroll-view';
import { LocateTeam } from '@/components/locate-team';
import { ReceiptForm } from '@/components/receipt-form';
import { appointmentSavedMessage } from '@/lib/appointment-actions';
import { API_BASE_URL } from '@/lib/config';
import { activeOffice, canRecordReceipt, checkOfficeAccess, isDirectJob, officeFilters, officeLinks, officeRegisters,
  officeRequest, type OfficeAccess, type OfficeJob, type OfficePage, type Register } from '@/lib/office';
import { colours, radius, spacing } from '@/lib/theme';
import { dayLabel } from '@/lib/schedule';
import { useBusinessApi } from '@/lib/use-business-api';
import { useApp } from '@/providers/app-provider';

type ViewName = Register | 'locate' | 'tools';
type Editor = { id: string; workNumber: string; kind: 'quote' | 'invoice' };
const labels = { jobs: 'Jobs', customers: 'Customers', quotes: 'Quotes', invoices: 'Invoices', locate: 'Locate team', tools: 'More tools' };
const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const words = (value: string) => value.replaceAll('_', ' ').replace(/^./, first => first.toUpperCase());

export default function BusinessScreen() {
  const { user, businesses, access, choosingBusiness, loading } = useApp();
  if (loading) return null;
  const business = activeOffice(user, businesses, access.status === 'approved', choosingBusiness);
  if (!business || !user) return <Redirect href="/" />;
  return <Office key={user.localOwnerKey} owner={business.role === 'owner'} memberId={user.memberId} name={business.businessName} />;
}

function Office({ owner, memberId, name }: { owner: boolean; memberId: string; name: string }) {
  const { sync } = useApp();
  const request = useBusinessApi();
  const [access, setAccess] = useState<OfficeAccess>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<ViewName>('jobs');
  const [editor, setEditor] = useState<Editor>();
  const [notice, setNotice] = useState('');
  // A return from a portal or another screen must pick up permission changes.
  useFocusEffect(useCallback(() => {
    if (editor || !sync.online) return;
    let controller: AbortController | undefined;
    function load() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      setError('');
      void request<{ access: OfficeAccess }>('/api/trade-team?pageSize=1&assigneePageSize=1', { signal, ...(attempt ? { headers: { 'Cache-Control': 'no-cache' } } : {}) })
        .then(result => {
          if (!signal.aborted && AppState.currentState === 'active') {
            setAccess(checkOfficeAccess(result.access, memberId, owner));
          }
        })
        .catch(reason => { if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not check your team access. Try again.'); });
    }
    if (AppState.currentState === 'active') load();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') load();
      else { controller?.abort(); setAccess(undefined); }
    });
    return () => { controller?.abort(); listener.remove(); setAccess(undefined); };
  }, [request, owner, memberId, attempt, sync.online, editor]));

  const views: ViewName[] = access ? officeRegisters(access) : [];
  if (access?.isOwner || access?.canManageTeam) views.push('locate');
  views.push('tools');
  const selected = views.includes(view) ? view : 'jobs';
  return <SafeAreaView edges={['bottom']} style={styles.page}>
    <KeyboardAwareScrollView key={editor?.id || selected} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.body}>
      <Text accessibilityRole="header" style={styles.name}>{name}</Text>
      {editor ? <>
        <Text style={styles.subtitle}>{editor.workNumber} · {words(editor.kind)}</Text>
        <FieldCommercialWorkspace workOrderId={editor.id} online={sync.online} selected={editor.kind} protectedJob={false}
          onSelect={() => setEditor(undefined)} />
      </> : !sync.online ? <Text style={styles.hint}>Reconnect to see current business records. Downloaded jobs are available in Schedule.</Text>
        : error ? <><Text role="alert" style={styles.error}>{error}</Text><FieldButton onPress={() => setAttempt(value => value + 1)}>Check access again</FieldButton></>
        : !access ? <ActivityIndicator accessibilityLabel="Checking business access" color={colours.green} />
        : <>
          <View style={styles.row}>{views.map(tab => <Choice key={tab} label={labels[tab]} selected={selected === tab}
            onPress={() => { setNotice(''); setView(tab); }} />)}</View>
          {notice && <Text accessibilityLiveRegion="polite" style={styles.title}>{notice}</Text>}
          {selected === 'locate' ? <LocateTeam /> : selected === 'tools' ? <Tools access={access} /> :
            <Records key={selected} register={selected} access={access} onEdit={setEditor} onNotice={setNotice} />}
        </>}
    </KeyboardAwareScrollView>
  </SafeAreaView>;
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => [styles.chip, selected && styles.selected, pressed && styles.pressed]}>
    <Text style={[styles.chipLabel, selected && styles.active]}>{label}</Text>
  </Pressable>;
}

function Tools({ access }: { access: OfficeAccess }) {
  async function open(path: string) {
    try { await openBrowserAsync(API_BASE_URL + path, { dismissButtonStyle: 'done', createTask: false }); }
    catch { Alert.alert('Could not open the website', 'Check your internet connection and try again.'); }
  }
  return <>
    <Text style={styles.subtitle}>On this phone</Text>
    <FieldButton variant="secondary" onPress={() => router.push('/expenses')}>Expenses and mileage</FieldButton>
    <Text style={styles.subtitle}>In your browser</Text>
    <Text style={styles.hint}>Sign in if asked. Check the business name before making changes.</Text>
    <View style={styles.row}>{officeLinks(access).map(({ name, path }) =>
      <Pressable key={name} accessibilityRole="link" onPress={() => void open(path)} style={[styles.chip, styles.tile]}>
        <Text style={styles.chipLabel}>{name}</Text>
        <MaterialCommunityIcons name="open-in-new" size={17} color={colours.green} />
      </Pressable>)}</View>
  </>;
}

function Records({ register, access, onEdit, onNotice }: {
  register: Register; access: OfficeAccess; onEdit: (editor: Editor) => void; onNotice: (notice: string) => void;
}) {
  const { jobs, syncNow, sync, refreshLocal } = useApp();
  const request = useBusinessApi();
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<string>(officeFilters[register][0][0]);
  const [cursors, setCursors] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<OfficePage>();
  const [error, setError] = useState('');
  const [appointment, setAppointment] = useState<OfficeJob>();
  const [receipt, setReceipt] = useState('');
  const [open, setOpen] = useState('');
  const path = officeRequest(register, filter, search, cursors);
  const current = result ? { ...access, permissions: result.access.permissions } : access;
  const p = current.permissions;
  const canQuote = p.canCreateJobs && p.jobScope === 'team' && p.canViewQuotes && p.canManageQuotes;
  useEffect(() => {
    const controller = new AbortController();
    void request<OfficePage>(path, { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.items) || !data.pagination || !data.access?.permissions ||
        !officeRegisters({ ...access, permissions: data.access.permissions }).includes(register)) {
        throw new Error('This list is unavailable. Return to Schedule and check your team access.');
      }
      setResult(data);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not load records. Check your connection and try again.'); });
    return () => controller.abort();
  }, [access, register, path, attempt, request]);
  function reload(message = '', pages: string[] = []) {
    setError(''); setResult(undefined); setOpen(''); setReceipt('');
    onNotice(message); setCursors(pages); setAttempt(value => value + 1);
  }
  const filterItems = officeFilters[register];
  const latest = result?.pagination;
  return <>
    <View style={styles.row}>
      <Text style={[styles.subtitle, styles.flex]}>{register === 'jobs' && p.jobScope === 'own' ? 'Assigned jobs' : labels[register]}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh list" onPress={() => reload()} style={styles.refresh}>
        <MaterialCommunityIcons name="refresh" size={23} color={colours.green} />
      </Pressable>
      {(register === 'jobs' || register === 'customers') && p.canCreateJobs && <FieldButton onPress={() => router.push('/new-job')}>New job</FieldButton>}
      {register === 'quotes' && canQuote && <FieldButton onPress={() => router.push('/new-commercial?kind=quote')}>New quote</FieldButton>}
      {register === 'invoices' && p.canManageInvoices && <FieldButton onPress={() => router.push('/new-commercial?kind=invoice')}>New invoice</FieldButton>}
    </View>
    {filterItems.length > 1 && <View style={styles.row}>{filterItems.map(([value, label]) =>
      <Choice key={value} label={label} selected={value === filter} onPress={() => { setFilter(value); reload(); }} />)}</View>}
    <View style={styles.row}>
      <TextInput style={[styles.input, styles.flex]} accessibilityLabel={'Search ' + register} maxLength={100}
        placeholder={register === 'customers' ? 'Name, mobile or email' : register === 'quotes' ? 'Name, job or quote number' : 'Name, phone, email, address or job no.'}
        value={draft} returnKeyType="search" autoCorrect={false} autoCapitalize="none" placeholderTextColor={colours.muted}
        onChangeText={value => { setDraft(value); if (!value && search) { setSearch(''); reload(); } }}
        onSubmitEditing={() => { setSearch(draft.trim()); reload(); }} />
      <FieldButton variant="secondary" onPress={() => { setSearch(draft.trim()); reload(); }}>Search</FieldButton>
    </View>
    {search !== '' && <Text style={styles.hint}>Results for “{search}”</Text>}
    {error ? <><Text role="alert" style={styles.error}>{error}</Text><FieldButton onPress={() => reload('', cursors)}>Try again</FieldButton></>
      : !result ? <ActivityIndicator accessibilityLabel="Loading records" color={colours.green} />
      : !result.items.length ? <Text style={styles.hint}>No matching {register}. Try another search or list.</Text> : null}
    {result?.items.map(item => {
      if ('customerNumber' in item) {
        const phone = item.phone?.replace(/[^+\d]/g, '');
        return <View key={item.id} style={styles.card}>
          <Text style={styles.title}>{item.displayName}</Text>
          <Text style={styles.hint}>{[item.customerNumber, item.suburb, item.addressState].filter(Boolean).join(' · ')}</Text>
          <Text style={styles.hint}>{item.jobCount} {item.jobCount === 1 ? 'job' : 'jobs'}{item.latestJobNumber ? ' · Latest ' + item.latestJobNumber : ''}</Text>
          {phone && <Contact label={item.phone} href={'tel:' + phone} />}
          {item.email && <Contact label={item.email} href={'mailto:' + encodeURIComponent(item.email)} />}
        </View>;
      }
      if ('quoteNumber' in item) return <View key={item.id} style={styles.card}>
        <Text style={styles.good}>{item.quoteNumber || 'Quote'} · {item.workNumber}</Text>
        <Text style={styles.title}>{item.title}</Text>
        <Text style={styles.hint}>{words(item.status)}{item.totalCents !== null ? ' · ' + currency.format(item.totalCents / 100) : ''}</Text>
        {item.delivery && <Text style={styles.hint}>{item.delivery.label}</Text>}
        {item.title !== 'Protected job' && <FieldButton variant="secondary" onPress={() => onEdit({ id: item.id, workNumber: item.workNumber, kind: 'quote' })}>Open quote</FieldButton>}
      </View>;
      const direct = isDirectJob(item);
      const downloaded = jobs.find(job => job.id === item.id);
      const finance = p.canViewInvoices && item.invoiceStatus !== 'restricted' && item.invoiceStatus !== 'not_started' && direct;
      return <View key={item.id} style={styles.card}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open === item.id }} style={styles.head}
          onPress={() => { setOpen(open === item.id ? '' : item.id); setReceipt(''); }}>
          <View style={[styles.flex, styles.copy]}>
            <Text style={styles.good}>{item.workNumber} · {words(item.stage)}</Text>
            <Text style={styles.title}>{direct ? item.title : 'Protected job'}</Text>
            {direct && p.canViewCustomers && !!item.customerDisplayName && <Text style={styles.hint}>{item.customerDisplayName}</Text>}
            <Text style={styles.hint}>{item.assigneeLabel || 'Unassigned'} · {dayLabel(item.scheduledStart)}</Text>
            {finance && <Text style={styles.amount}>{words(item.invoiceStatus)} · {currency.format(item.invoicedValueCents / 100)} invoiced · {currency.format((item.invoicedValueCents - item.paidValueCents) / 100)} owing</Text>}
          </View>
          <MaterialCommunityIcons name={open === item.id ? 'chevron-up' : 'chevron-down'} size={24} color={colours.green} />
        </Pressable>
        {open === item.id && <>
          {downloaded && <FieldButton onPress={() => router.push({ pathname: '/job/[id]', params: { id: item.id } })}>Open field work</FieldButton>}
          {direct && <FieldButton variant="secondary" onPress={() => setAppointment(item)}>Job actions and scheduling</FieldButton>}
          {!direct && <Text style={styles.hint}>Customer details and changes are managed by Australian Energy Assessments.</Text>}
          {direct && item.stage !== 'cancelled' && <View style={styles.row}>
            {p.canViewQuotes && <FieldButton variant="secondary" style={styles.flex} onPress={() => onEdit({ id: item.id, workNumber: item.workNumber, kind: 'quote' })}>Quote</FieldButton>}
            {p.canViewInvoices && <FieldButton variant="secondary" style={styles.flex} onPress={() => onEdit({ id: item.id, workNumber: item.workNumber, kind: 'invoice' })}>Invoice</FieldButton>}
          </View>}
          {canRecordReceipt(item, current) && (receipt === item.id ?
            <ReceiptForm job={item} access={current} onClose={() => setReceipt('')} onRefresh={message => { reload(message); void syncNow(); }} /> :
            <FieldButton variant="secondary" onPress={() => setReceipt(item.id)}>Record payment received</FieldButton>)}
        </>}
      </View>;
    })}
    {latest && (latest.hasNext || cursors.length > 0) && <View style={styles.row}>
      <FieldButton disabled={!cursors.length} variant="secondary" onPress={() => reload('', cursors.slice(0, -1))}>Previous</FieldButton>
      <Text style={styles.hint}>Page {cursors.length + 1}</Text>
      <FieldButton disabled={!latest.hasNext || !latest.nextCursor} onPress={() => reload('', [...cursors, latest.nextCursor])}>Next</FieldButton>
    </View>}
    {appointment && <JobAppointmentActions job={{ id: appointment.id, workNumber: appointment.workNumber, appointmentId: '',
      assigneeMemberId: appointment.assigneeMemberId, protectedJob: !isDirectJob(appointment), customerPhone: '', serviceAddress: '' }}
      online={sync.online} onClose={() => setAppointment(undefined)} onSaved={(action, saved) => {
        setAppointment(undefined); reload(appointmentSavedMessage(action, saved));
        if (saved.deletedJobId) void refreshLocal();
        void syncNow();
      }} />}
  </>;
}

function Contact({ label, href }: { label: string; href: string }) {
  return <Pressable accessibilityRole="link" style={styles.contact} onPress={() => void Linking.openURL(href)
    .catch(() => Alert.alert('Could not open this contact', 'Check that a phone or email app is available.'))}>
    <Text selectable style={styles.good}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colours.cream },
  body: { padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.xl },
  row: { flexDirection: 'row', gap: spacing.xs, alignItems: 'center', flexWrap: 'wrap' },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 }, copy: { gap: spacing.xs },
  name: { color: colours.ink, fontSize: 22, fontWeight: '800' },
  subtitle: { color: colours.ink, fontSize: 18, fontWeight: '700' },
  title: { color: colours.ink, fontSize: 17, fontWeight: '700' },
  good: { color: colours.green, fontSize: 15, fontWeight: '700' },
  hint: { color: colours.muted, fontSize: 15, lineHeight: 21 },
  error: { color: colours.red, fontSize: 16, lineHeight: 22 },
  amount: { color: colours.ink, fontSize: 15, lineHeight: 21 },
  refresh: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, backgroundColor: colours.mint, borderWidth: 1,
    borderColor: colours.line, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  tile: { flexBasis: '46%', flexDirection: 'row', gap: spacing.xs, justifyContent: 'space-between' },
  selected: { borderColor: colours.green, backgroundColor: colours.mintStrong },
  chipLabel: { fontSize: 15, fontWeight: '700', flexShrink: 1, color: colours.ink },
  active: { color: colours.green }, pressed: { opacity: 0.7 },
  input: { color: colours.ink, backgroundColor: colours.surface, padding: spacing.sm, borderRadius: radius.sm,
    borderWidth: 1, borderColor: colours.line, fontSize: 16, minHeight: 50 },
  card: { padding: spacing.md, gap: spacing.sm, backgroundColor: colours.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colours.line },
  contact: { minHeight: 44, justifyContent: 'center' },
});
