import { requireOptionalNativeModule } from 'expo';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, DeviceEventEmitter, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FieldButton } from '@/components/field-button';
import { FieldDatePicker } from '@/components/field-date-picker';
import { Screen } from '@/components/screen';
import { assertLocalDataOwner, getLocalDataOwner, subscribeLocalDataOwner, type LocalDataOwner } from '@/lib/database';
import { receiptSuggestions, type ReceiptSuggestions } from '@/lib/receipt-scan';
import { localWorkDate } from '@/lib/schedule';
import { MILEAGE_READY } from '@/lib/shift-mileage';
import { colours, radius, spacing } from '@/lib/theme';
import {
  decimal, deleteExpense, expenseCsv, ExpenseError, expenseMonth, expenseTotals, receiptPhoto, saveExpense,
  validateReceipt, type ExpenseDraft, type ExpenseRow,
} from '@/lib/trade-expenses';
import { useApp } from '@/providers/app-provider';

const retention = 'Only on this device. Export each month before signing out or switching businesses. Both clear this log and its photos.';

async function takeReceipt(owner: LocalDataOwner) {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  assertLocalDataOwner(owner);
  if (!permission.granted) throw new ExpenseError('Allow camera access in Settings to take a receipt photo.');
  const capture = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'], allowsEditing: false, exif: false, quality: 0.9, cameraType: ImagePicker.CameraType.back,
  });
  if (capture.canceled) return null;
  const asset = capture.assets[0];
  const source = new File(asset.uri);
  try {
    assertLocalDataOwner(owner);
    const image = ImageManipulator.manipulate(asset.uri);
    try {
      if (Math.max(asset.width, asset.height) > 1800) {
        image.resize(asset.width > asset.height ? { width: 1800 } : { height: 1800 });
      }
      const rendered = await image.renderAsync();
      try {
        assertLocalDataOwner(owner);
        const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.73, base64: true });
        const temp = new File(saved.uri);
        try {
          assertLocalDataOwner(owner);
          if (!saved.base64) throw new ExpenseError('Could not read the receipt. Try taking another photo.');
          validateReceipt(saved.base64);
          return saved.base64;
        } finally { if (temp.exists) temp.delete(); }
      } finally { rendered.release(); }
    } finally { image.release(); }
  } finally {
    // Only remove the camera capture in our own cache, never a user's library file.
    if (source.uri.startsWith(Paths.cache.uri.replace(/\/?$/, '/')) && source.exists) source.delete();
  }
}

async function exportMonth(owner: LocalDataOwner, month: string, entries: ExpenseRow[]) {
  const directory = await Directory.pickDirectoryAsync();
  assertLocalDataOwner(owner);
  const prefix = 'TLink-' + month + '-' + randomUUID().slice(0, 8);
  const names = new Map<string, string>();
  const files: File[] = [];
  try {
    for (const entry of entries) {
      if (!entry.hasReceipt) continue;
      const photo = await receiptPhoto(owner, entry);
      assertLocalDataOwner(owner);
      if (!photo) throw new ExpenseError('Could not read a receipt. Reopen the log and try again.');
      const name = prefix + '-' + (names.size + 1) + '.jpg';
      const file = directory.createFile(name, 'image/jpeg');
      files.push(file);
      file.write(photo, { encoding: 'base64' });
      if (file.base64Sync() !== photo) throw new Error('Receipt write failed');
      // Android document-provider URIs may contain a private path or an opaque identifier.
      names.set(entry.id, name);
    }
    assertLocalDataOwner(owner);
    const csv = expenseCsv(entries, names);
    const file = directory.createFile(prefix + '.csv', 'text/csv');
    files.push(file);
    file.write(csv);
    if (!file.exists || file.size < csv.length) throw new Error('CSV write failed');
    Alert.alert('Export saved', prefix + '.csv' + (names.size ? ' and ' + names.size + (names.size === 1 ? ' receipt.' : ' receipts.') : ''));
  } catch (error) {
    let incomplete = false;
    for (const file of files) {
      try { if (file.exists) file.delete(); }
      catch { incomplete = true; }
    }
    if (incomplete) throw new ExpenseError('Export failed. Remove any partial copies from the chosen folder.');
    throw error;
  }
}

async function scanReceipt(owner: LocalDataOwner, photo: string) {
  assertLocalDataOwner(owner);
  validateReceipt(photo);
  const reader = requireOptionalNativeModule<{ readText: (photo: string) => Promise<unknown> }>('TLinkReceipts');
  if (!reader) throw new ExpenseError('Receipt scanning is unavailable in this version. Enter the details by hand.');
  const suggestions = receiptSuggestions(await reader.readText(photo), localWorkDate());
  assertLocalDataOwner(owner);
  if (!suggestions.date && !suggestions.amount) {
    throw new ExpenseError('Could not read a clear purchase date or total. Retake the photo in good light or enter the details by hand.');
  }
  return suggestions;
}

export default function ExpensesScreen() {
  const { access, user } = useApp();
  if (access.status !== 'approved' || !user?.localOwnerKey || user.ownerId.startsWith('compliance:')) return null;
  return <PrivateLog key={user.localOwnerKey} ownerKey={user.localOwnerKey} />;
}

function PrivateLog({ ownerKey }: { ownerKey: string }) {
  const [owner, setOwner] = useState<LocalDataOwner>();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    const invalidate = () => { active = false; setOwner(undefined); setUnavailable(true); };
    const unsubscribe = subscribeLocalDataOwner(invalidate);
    void getLocalDataOwner().then(current => {
      if (!active) return;
      if (current.key !== ownerKey) invalidate();
      else setOwner(current);
    }).catch(() => { if (active) invalidate(); });
    return () => { active = false; unsubscribe(); };
  }, [ownerKey]);
  if (!owner) return <Screen><Text style={styles.detail}>
    {unavailable ? 'Reopen the log from your current business.' : 'Opening log…'}
  </Text></Screen>;
  return <MonthlyLog owner={owner} />;
}

type Editor = { previous?: ExpenseRow; draft: ExpenseDraft; changed: boolean; scan?: ReceiptSuggestions };

function MonthlyLog({ owner }: { owner: LocalDataOwner }) {
  const today = localWorkDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [rows, setRows] = useState<ExpenseRow[]>();
  const [version, setVersion] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const running = useRef(false);
  const date = new Date(month + '-01T12:00:00');
  const monthLabel = date.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });

  useEffect(() => {
    const reload = () => setVersion(value => value + 1);
    const foreground = AppState.addEventListener('change', next => { if (next === 'active') reload(); });
    const trips = DeviceEventEmitter.addListener(MILEAGE_READY, () => { if (AppState.currentState === 'active') reload(); });
    return () => { foreground.remove(); trips.remove(); };
  }, []);

  useEffect(() => {
    let active = true;
    void expenseMonth(owner, month).then(entries => {
      if (!active) return;
      setRows(entries);
      setLoadError('');
    }).catch(reason => {
      if (!active) return;
      setRows(undefined);
      setLoadError(reason instanceof ExpenseError ? reason.message : 'Could not load this month. Reopen the log or try again.');
    });
    return () => { active = false; };
  }, [owner, month, version]);

  function refresh(next: string) {
    setRows(undefined);
    setMonth(next);
    setVersion(value => value + 1);
    setError('');
    setLoadError('');
    setEditor(undefined);
  }

  function move(offset: number) {
    refresh(localWorkDate(new Date(date.getFullYear(), date.getMonth() + offset, 1, 12)).slice(0, 7));
  }

  async function run(action: () => Promise<void>, fallback: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      assertLocalDataOwner(owner);
      await action();
    } catch (e) {
      if (!(e instanceof Error && /cancelled|canceled/i.test(e.message))) {
        setError(e instanceof ExpenseError ? e.message : fallback);
      }
    } finally { running.current = false; setBusy(false); }
  }

  function start(kind: ExpenseDraft['kind']) {
    setError('');
    setEditor({ changed: false, draft: {
      kind, date: month === today.slice(0, 7) ? today : month + '-01', description: '', amount: '', receipt: null,
    } });
  }

  function edit(entry: ExpenseRow) {
    void run(async () => {
      const receipt = await receiptPhoto(owner, entry);
      assertLocalDataOwner(owner);
      setEditor({ previous: entry, changed: false, draft: { kind: entry.kind, date: entry.date,
        description: entry.description, amount: decimal(entry.hundredths), receipt } });
    }, 'Could not open this entry. Try again.');
  }

  function change(values: Partial<ExpenseDraft>) {
    setEditor(current => current && {
      ...current, changed: true, draft: { ...current.draft, ...values },
      scan: values.receipt === undefined ? current.scan : undefined,
    });
    setError('');
  }

  function photographReceipt() {
    void run(async () => {
      const receipt = await takeReceipt(owner);
      if (receipt) change({ receipt });
    }, 'Could not take the photo. Try again.');
  }

  function close() {
    if (running.current) return;
    const discard = () => { setEditor(undefined); setError(''); };
    if (!editor?.changed) discard();
    else Alert.alert('Discard unsaved changes?', undefined, [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: discard },
    ]);
  }
  usePreventRemove(Boolean(editor) || busy, close);

  function remove(entry: ExpenseRow) {
    Alert.alert(entry.kind === 'expense' ? 'Delete this expense?' : 'Delete this trip?',
      entry.hasReceipt ? 'The saved receipt will also be deleted.' : 'This cannot be undone.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void run(async () => {
          await deleteExpense(owner, entry);
          refresh(month);
        }, 'Could not delete the entry. Try again.') },
      ]);
  }

  function confirmExport(entries: ExpenseRow[]) {
    Alert.alert('Export ' + monthLabel + '?', 'The CSV and receipt photos will remain in the folder you choose after sign-out. Choose a private folder.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Choose folder', onPress: () => void run(() => exportMonth(owner, month, entries),
        'Export failed. Check your destination folder and try again.') },
    ]);
  }

  const notice = <Text style={styles.notice}>{retention}</Text>;
  const warning = error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null;
  if (editor) {
    const { draft, previous, scan } = editor;
    const photo = draft.receipt;
    const trip = draft.kind === 'trip';
    const purpose = trip ? 'Business purpose' : 'What did you pay for?';
    const amount = trip ? 'Distance (km)' : 'Amount (AUD)';
    return <Screen scrollKey="entry">
      <Text style={styles.title}>{previous ? 'Edit' : 'Add'} {trip ? 'business trip' : 'expense'}</Text>
      {notice}
      {!trip && !photo && <FieldButton variant="secondary" disabled={busy} onPress={photographReceipt}>Take receipt photo</FieldButton>}
      {!trip && photo && <View style={styles.fields}>
        <Image source={{ uri: 'data:image/jpeg;base64,' + photo }} cachePolicy="none"
          alt="Receipt photo" style={styles.photo} contentFit="contain" />
        {!scan ? <FieldButton variant="secondary" disabled={busy} loading={scanning} onPress={() => void run(async () => {
          setScanning(true);
          try {
            const result = await scanReceipt(owner, photo);
            setEditor(current => current === editor ? { ...current, scan: result } : current);
          } finally { setScanning(false); }
        }, 'Could not scan the receipt. Retake the photo or enter the details by hand.')}>Scan date and total on this phone</FieldButton>
          : <View style={styles.card}>
            <Text accessibilityLiveRegion="polite" style={styles.label}>Check against your receipt</Text>
            {scan.date ? <FieldButton variant="secondary" disabled={busy || draft.date === scan.date}
              onPress={() => change({ date: scan.date })}>
              {draft.date === scan.date ? 'Date matches · ' : 'Use date · '}{new Date(scan.date + 'T12:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}
            </FieldButton> : <Text style={styles.detail}>Check the date below. It was unclear in the photo.</Text>}
            {scan.amount ? <FieldButton variant="secondary" disabled={busy || draft.amount === scan.amount}
              onPress={() => change({ amount: scan.amount })}>
              {draft.amount === scan.amount ? 'Total matches · $' : 'Use total · $'}{scan.amount}
            </FieldButton> : <Text style={styles.detail}>Enter the amount below. The total was unclear in the photo.</Text>}
          </View>}
        <View style={styles.row}>
          <FieldButton style={styles.column} variant="quiet" disabled={busy} onPress={photographReceipt}>Retake photo</FieldButton>
          <FieldButton style={styles.column} variant="quiet" disabled={busy} onPress={() => Alert.alert('Remove receipt?', 'Save the entry to apply this change.', [
            { text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => change({ receipt: null }) },
          ])}>Remove photo</FieldButton>
        </View>
      </View>}
      {warning}
      <FieldDatePicker label="Date" value={draft.date} onChange={value => change({ date: value })} disabled={busy} />
      <View style={styles.fields}>
        <Text style={styles.label}>{purpose}</Text>
        <TextInput accessibilityLabel={purpose} style={styles.input} editable={!busy} maxLength={120}
          value={draft.description} onChangeText={description => change({ description })} />
        <Text style={styles.label}>{amount}</Text>
        <TextInput accessibilityLabel={amount} style={styles.input} editable={!busy} keyboardType="decimal-pad"
          value={draft.amount} onChangeText={value => change({ amount: value })} />
      </View>
      <FieldButton disabled={busy || !editor.changed} onPress={() => void run(async () => {
        await saveExpense(owner, draft, previous);
        refresh(draft.date.slice(0, 7));
      }, 'Could not save this entry. Check device storage and try again.')}>{previous ? 'Save changes' : trip ? 'Save trip' : 'Save expense'}</FieldButton>
      <FieldButton variant="quiet" disabled={busy} onPress={close}>Cancel</FieldButton>
      {previous && <FieldButton variant="danger" disabled={busy} onPress={() => remove(previous)}>Delete entry</FieldButton>}
    </Screen>;
  }

  const totals = rows && expenseTotals(rows);
  return <Screen scrollKey={month}>
    <View style={styles.row}>
      <FieldButton variant="quiet" disabled={busy || !rows || month === '1000-01'} onPress={() => move(-1)}>Prev</FieldButton>
      <Text style={[styles.label, styles.month]}>{monthLabel}</Text>
      <FieldButton variant="quiet" disabled={busy || !rows || month >= today.slice(0, 7)} onPress={() => move(1)}>Next</FieldButton>
    </View>
    {warning}
    {!rows || !totals ? loadError
      ? <><Text accessibilityRole="alert" style={styles.error}>{loadError}</Text>
        <FieldButton onPress={() => refresh(month)}>Try again</FieldButton></>
      : <Text style={styles.detail}>Loading entries…</Text>
      : <>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.column}><Text style={styles.detail}>Expenses (AUD)</Text><Text style={styles.title}>${decimal(totals.expense)}</Text></View>
            <View style={styles.column}><Text style={styles.detail}>Business travel</Text><Text style={styles.title}>{decimal(totals.trip)} km</Text></View>
          </View>
          <View style={styles.row}>
            <FieldButton style={styles.column} disabled={busy} onPress={() => start('expense')}>Add expense</FieldButton>
            <FieldButton style={styles.column} disabled={busy} onPress={() => start('trip')}>Add trip</FieldButton>
          </View>
        </View>
        {notice}
        {totals.trip > 0 && <Text style={styles.detail}>Tap a trip to check estimated kilometres, remove private travel and add a business purpose before exporting.</Text>}
        {rows.length ? <FieldButton variant="secondary" loading={busy} onPress={() => confirmExport(rows)}>Export month</FieldButton>
          : <Text style={styles.detail}>No entries this month.</Text>}
        {rows.map(row => <Pressable key={row.id} accessibilityRole="button" accessibilityHint="Edit or delete this entry"
          disabled={busy} onPress={() => edit(row)} style={styles.entry}>
          <View style={styles.column}>
            <Text style={styles.label}>{row.description}</Text>
            <Text style={styles.detail}>{new Date(row.date + 'T12:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}
              {row.hasReceipt ? ' · Receipt' : ''}</Text>
          </View>
          <Text style={styles.label}>{row.kind === 'expense' ? '$' + decimal(row.hundredths) : decimal(row.hundredths) + ' km'}</Text>
          <Text style={styles.edit}>Edit</Text>
        </Pressable>)}
      </>}
  </Screen>;
}

const styles = StyleSheet.create({
  title: { color: colours.ink, fontSize: 21, fontWeight: '700' },
  detail: { color: colours.muted, fontSize: 14 },
  label: { color: colours.ink, fontWeight: '600', fontSize: 16 },
  edit: { color: colours.green, fontWeight: '700' },
  error: { color: colours.red },
  notice: { color: colours.amber, fontSize: 14, lineHeight: 20 },
  month: { flex: 1, textAlign: 'center' },
  column: { flex: 1, minWidth: 0, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  fields: { gap: spacing.sm },
  input: { color: colours.ink, backgroundColor: colours.surface, padding: spacing.sm, minHeight: 50, fontSize: 17, borderColor: colours.line, borderWidth: 1, borderRadius: radius.sm },
  photo: { width: '100%', height: 260 },
  card: { backgroundColor: colours.surface, borderRadius: radius.md, padding: spacing.md, gap: spacing.md },
  entry: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 58, paddingBottom: spacing.sm, borderBottomWidth: 1, borderColor: colours.line },
});
