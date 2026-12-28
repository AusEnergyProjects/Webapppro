import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Application from 'expo-application';
import { Redirect } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Keyboard, Linking, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FieldButton } from '@/components/field-button';
import { Screen } from '@/components/screen';
import { ScheduleWeek } from '@/components/schedule-week';
import { dayLabel, effectiveJobStart, localWorkDate, otherOpenJobs, scheduledJobsByDay } from '@/lib/schedule';
import { emailSignIn, resetPassword } from '@/lib/auth';
import { API_BASE_URL, APP_VERSION, MOBILE_PLATFORM } from '@/lib/config';
import { colours, radius, spacing } from '@/lib/theme';
import { checkForAppUpdate, restartIntoUpdate } from '@/lib/updates';
import { readableAuthError, useApp } from '@/providers/app-provider';
import tlinkIcon from '../../assets/images/icon.png';
import { useNativeWorkspace } from '@/providers/native-workspace-provider';
import { confirmSignOut } from '@/lib/confirm-sign-out';

function StartupSettings() {
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  const installUrl = `${API_BASE_URL}/direct-trade/field-app`;

  async function checkUpdate() {
    setChecking(true);
    setMessage('Checking for the latest TLink update...');
    try {
      const result = await checkForAppUpdate();
      setMessage(result.message);
      if (result.kind === 'ready') {
        Alert.alert('Update ready', result.message, [
          { text: 'Later', style: 'cancel' },
          { text: 'Restart now', onPress: () => void restartIntoUpdate() },
        ]);
      }
      if (result.kind === 'download') {
        Alert.alert('Update available', result.message, [
          { text: 'Later', style: 'cancel' },
          { text: 'Open update', onPress: () => void Linking.openURL(result.url) },
        ]);
      }
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'The update check could not be completed.');
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <View style={styles.topActions}>
        <Pressable
          accessibilityLabel="Open TLink settings"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setOpen(true)}
          style={({ pressed }) => [styles.settingsButton, pressed && styles.pressed]}
        >
          <MaterialCommunityIcons name="cog-outline" color={colours.white} size={25} />
        </Pressable>
      </View>
      <Modal
        animationType="fade"
        onRequestClose={() => setOpen(false)}
        statusBarTranslucent
        transparent
        visible={open}
      >
        <View style={styles.settingsBackdrop}>
          <View accessibilityViewIsModal style={styles.settingsSheet}>
            <View style={styles.settingsHeader}>
              <View style={styles.settingsHeadingCopy}>
                <Text style={styles.eyebrow}>TLINK SETTINGS</Text>
                <Text style={styles.settingsTitle}>App and updates</Text>
              </View>
              <Pressable
                accessibilityLabel="Close TLink settings"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setOpen(false)}
                style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
              >
                <MaterialCommunityIcons name="close" color={colours.ink} size={24} />
              </Pressable>
            </View>
            <Text style={styles.settingsBody}>For a full {MOBILE_PLATFORM === 'ios' ? 'iPhone / iPad' : 'Android'} app update, open the secure install page.</Text>
            {message ? <Text accessibilityLiveRegion="polite" style={styles.updateMessage}>{message}</Text> : null}
            <FieldButton loading={checking} onPress={() => void checkUpdate()}>Check for update</FieldButton>
            <FieldButton variant="quiet" disabled={checking} onPress={() => void Linking.openURL(installUrl)}>Open secure install page</FieldButton>
            <View style={styles.versionFacts}>
              <View style={styles.versionFact}><Text style={styles.settingsBody}>App version</Text><Text style={styles.versionValue}>{APP_VERSION}</Text></View>
              <View style={styles.versionFact}><Text style={styles.settingsBody}>Build</Text><Text style={styles.versionValue}>{Application.nativeBuildVersion || 'Development'}</Text></View>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

function AccessCheck({ online, day, selectDay }: { online: boolean; day: Date | null; selectDay: (day: Date) => void }) {
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(true), 4000);
    return () => clearTimeout(timer);
  }, []);
  return <Screen>
    <Text accessibilityRole="header" style={styles.title}>Schedule</Text>
    <ScheduleWeek selectedDate={day ?? new Date()} selectDay={selectDay} />
    <View style={styles.checking}>
      <ActivityIndicator color={colours.green} />
      <Text style={styles.intro}>Checking your access</Text>
    </View>
    {(!online || delayed) && <Text accessibilityLiveRegion="polite" style={styles.waitNote}>
      {online ? 'Still waiting for TLink to confirm your access. Check your connection if this continues.'
        : 'You’re offline. Reconnect to Wi-Fi or mobile data so TLink can check your access.'}
    </Text>}
  </Screen>;
}

export default function SignInScreen() {
  const workspace = useNativeWorkspace();
  const { user, loading, openingDay, openingJobs, setOpeningDay, access, sync, syncNow, pinSignIn, signOut, businesses, choosingBusiness,
    businessError, chooseBusiness, cancelBusinessChooser, retryBusinesses } = useApp();
  const [displayName, setDisplayName] = useState('');
  const [pin, setPin] = useState('');
  const [officeMode, setOfficeMode] = useState(false);
  const secretInput = useRef<TextInput>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  // Only the selected calendar date crosses the access check. The protected
  // route, job counts, searches and business tools still wait for approval.
  if (loading || (user && !choosingBusiness && access.status === 'checking')) {
    return <AccessCheck online={sync.online} day={openingDay} selectDay={setOpeningDay} />;
  }
  if (choosingBusiness) return <Screen>
    <View style={styles.brand}>
      <Image accessibilityLabel="TLink" alt="TLink" source={tlinkIcon} style={styles.mark} />
      <Text style={styles.eyebrow}>YOUR WORKSPACE</Text>
      <Text style={styles.title}>Which business are you working with?</Text>
      <Text style={styles.intro}>Switch businesses from the top of the app.</Text>
    </View>
    {businesses.map(choice => <Pressable key={`${choice.ownerUid}:${choice.memberId}`}
      accessibilityRole="button" accessibilityLabel={`Open ${choice.businessName}, ${choice.role === 'owner' ? 'your business' : 'team member'}`}
      onPress={() => void chooseBusiness(choice)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <MaterialCommunityIcons name="office-building-outline" color={colours.green} size={28} />
      <Text style={styles.cardTitle}>{choice.businessName}</Text>
      <Text style={styles.guidance}>{choice.role === 'owner' ? 'Your business' : 'Team member'}{user?.ownerId === choice.ownerUid ? ' · Current' : ''}</Text>
    </Pressable>)}
    {businessError ? <Text accessibilityLiveRegion="polite" style={styles.message}>{businessError}</Text> : null}
    {businessError ? <FieldButton onPress={() => void retryBusinesses()}>Try again</FieldButton> : null}
    {user ? <FieldButton variant="quiet" onPress={cancelBusinessChooser}>Back to {user.businessName}</FieldButton> : null}
    <FieldButton variant="quiet" onPress={() => confirmSignOut(user, signOut)}>Sign out</FieldButton>
  </Screen>;
  if (user && access.status === 'approved') {
    const redirect = <Redirect href="/(tabs)/work" />;
    if (!openingJobs?.length) return redirect;
    // Keep the calendar on screen and paint the first authorised titles during
    // the handover to the tabs. Never open a local work order on this route.
    const date = openingDay ?? new Date();
    const key = localWorkDate(date);
    const scheduled = scheduledJobsByDay(openingJobs);
    const visits = scheduled.get(key);
    const rows = visits ?? (key === localWorkDate() ? otherOpenJobs(openingJobs) : []);
    return <Screen>
      <Text accessibilityRole="header" style={styles.title}>Schedule</Text>
      <ScheduleWeek selectedDate={date} selectDay={setOpeningDay} scheduled={scheduled} />
      {!visits && rows.length > 0 && <Text style={styles.intro}>Other open jobs</Text>}
      {rows.slice(0, 3).map(job => <View key={job.id} style={[styles.card, styles.signInCard]}>
        <Text style={styles.jobTitle}>{job.title || 'Field job'}</Text>
        <Text style={styles.intro}>{job.workNumber} · {dayLabel(effectiveJobStart(job))}</Text>
      </View>)}
      {redirect}
    </Screen>;
  }
  if (user) {
    return (
      <Screen>
        <StartupSettings />
        <View style={styles.brand}>
          <Image accessibilityLabel="TLink" alt="TLink" source={tlinkIcon} style={styles.mark} />
          <Text style={styles.eyebrow}>SECURE FIELD ACCESS</Text>
          <Text style={styles.title}>{access.title}</Text>
          <Text accessibilityLiveRegion="polite" style={styles.intro}>{access.message}</Text>
        </View>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Signed in as</Text>
          <Text style={styles.account}>{user.displayName || user.email || 'Work account'}</Text>
          <Text style={styles.guidance}>{access.guidance}</Text>
          <FieldButton loading={sync.running} onPress={() => void syncNow()}>
            Check access again
          </FieldButton>
          <FieldButton variant="danger" onPress={() => confirmSignOut(user, signOut)}>Sign out and remove local work</FieldButton>
        </View>
        <Text style={styles.privacy}>Protected jobs remain locked and cached work is removed when the server rejects access.</Text>
      </Screen>
    );
  }

  async function signIn() {
    setBusy(true); setMessage('');
    try { await emailSignIn(email, password); }
    catch (error) { setMessage(readableAuthError(error)); }
    finally { setBusy(false); }
  }

  async function signInWithPin() {
    setBusy(true); setMessage('');
    try { await pinSignIn(displayName, pin); }
    catch (error) { setMessage(readableAuthError(error)); }
    finally { setBusy(false); }
  }

  async function reset() {
    if (!email.trim()) return setMessage('Enter the account email first.');
    setBusy(true); setMessage('');
    try { await resetPassword(email); setMessage('If this email has a login, look for "Reset your TLink password" from TLink in your Inbox or Spam, then tap Reset password.'); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'We could not request a password reset. Please try again.'); }
    finally { setBusy(false); }
  }

  return (
    <View style={styles.flex}>
      <Screen>
        <View style={styles.signInHeader}>
          <Image alt="" source={tlinkIcon} style={styles.signInMark} />
          <Text accessibilityRole="header" style={styles.signInTitle}>Sign in to TLink</Text>
          <StartupSettings />
        </View>
        <View style={styles.methods}>
          {['Field PIN', 'Business email'].map((name, i) => {
            const selected = officeMode === (i === 1);
            return <Pressable key={name} accessibilityRole="tab" accessibilityState={{ selected }} disabled={busy}
              onPress={() => {
                if (selected) return;
                Keyboard.dismiss();
                setPassword(''); setPin(''); setMessage(''); setOfficeMode(i === 1);
              }} style={[styles.method, selected && styles.activeMethod]}>
              <Text style={[styles.methodText, selected && styles.activeMethodText]}>{name}</Text>
            </Pressable>;
          })}
        </View>
        <View key={officeMode ? 'email' : 'pin'} style={[styles.card, styles.signInCard]}>
          {officeMode ? <>
            <Text style={styles.help}>For sole traders, owners and team members with a TLink email login.</Text>
            <Text style={styles.label}>Work email</Text>
            <TextInput accessibilityLabel="Work email" style={styles.input} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => secretInput.current?.focus()} value={email} onChangeText={setEmail} placeholder="name@business.com.au" placeholderTextColor={colours.muted} />
            <Text style={styles.label}>Password</Text>
            <TextInput ref={secretInput} accessibilityLabel="Password" style={styles.input} autoCapitalize="none" autoComplete="current-password" secureTextEntry value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor={colours.muted} />
          </> : <>
            <Text style={styles.help}>Use the username and six-digit PIN your team sent you. Have a work email login? Choose Business email.</Text>
            <Text style={styles.label}>TLink username</Text>
            <TextInput testID="field-name" accessibilityLabel="TLink username" style={styles.input} autoCapitalize="none" autoCorrect={false} autoComplete="username" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => secretInput.current?.focus()} value={displayName} onChangeText={setDisplayName} placeholder="For example, John Smith" placeholderTextColor={colours.muted} />
            <Text style={styles.label}>Six-digit PIN</Text>
            <TextInput ref={secretInput} testID="field-pin" accessibilityLabel="Six-digit PIN" style={[styles.input, styles.pin]} keyboardType="number-pad" secureTextEntry maxLength={6} value={pin} onChangeText={(value) => setPin(value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" placeholderTextColor={colours.muted} />
          </>}
          {message ? <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text> : null}
          {officeMode ? <>
            <FieldButton loading={busy} disabled={!email.trim() || !password} onPress={() => void signIn()}>Sign in</FieldButton>
            <FieldButton variant="quiet" disabled={busy} onPress={() => void reset()}>Forgot password</FieldButton>
          </> : <FieldButton loading={busy} disabled={!displayName.trim() || pin.length !== 6} onPress={() => void signInWithPin()}>Open my schedule</FieldButton>}
        </View>
        {!officeMode && <Text style={styles.privacy}>Your PIN works once on this phone. Only jobs assigned to your TLink access are downloaded.</Text>}
        <FieldButton variant="secondary" disabled={busy} onPress={() => void workspace.choose('creditex').catch(() => setMessage('The workspace could not be changed. Try again.'))}>Creditex team sign-in</FieldButton>
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  signInHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  signInMark: { width: 48, height: 48, borderRadius: radius.md },
  signInTitle: { flex: 1, color: colours.ink, fontSize: 24, fontWeight: '800' },
  methods: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: radius.md, backgroundColor: colours.surfaceRaised },
  method: { flex: 1, minHeight: 48, padding: spacing.xs, justifyContent: 'center', borderRadius: radius.sm },
  methodText: { textAlign: 'center', color: colours.ink, fontSize: 15, fontWeight: '700' },
  activeMethod: { backgroundColor: colours.green },
  activeMethodText: { color: colours.forest },
  signInCard: { padding: spacing.md },
  jobTitle: { color: colours.ink, fontSize: 20, fontWeight: '800' },
  checking: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  waitNote: { color: colours.muted, textAlign: 'center', fontSize: 16, lineHeight: 23, maxWidth: 380, paddingHorizontal: spacing.lg },
  topActions: { minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' },
  settingsButton: { width: 44, height: 44, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colours.forest, borderWidth: 1, borderColor: colours.line },
  pressed: { opacity: 0.72 },
  settingsBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 9, 18, 0.78)' },
  settingsSheet: { backgroundColor: colours.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderWidth: 1, borderColor: colours.line, padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.md },
  settingsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  settingsHeadingCopy: { flex: 1, gap: spacing.xs },
  settingsTitle: { color: colours.ink, fontSize: 24, fontWeight: '800' },
  settingsBody: { color: colours.muted, fontSize: 15, lineHeight: 22 },
  closeButton: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colours.surfaceRaised, borderWidth: 1, borderColor: colours.line },
  updateMessage: { color: colours.green, backgroundColor: colours.mint, borderRadius: radius.sm, padding: spacing.sm, lineHeight: 20 },
  versionFacts: { gap: spacing.sm, borderTopWidth: 1, borderTopColor: colours.line, paddingTop: spacing.md },
  versionFact: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  versionValue: { color: colours.ink, fontWeight: '800' },
  brand: { paddingTop: spacing.xl, gap: spacing.sm },
  mark: { width: 72, height: 72, borderRadius: 20 },
  eyebrow: { color: colours.green, fontSize: 12, fontWeight: '800', letterSpacing: 1.2, marginTop: spacing.md },
  title: { color: colours.ink, fontSize: 34, lineHeight: 40, fontWeight: '800' },
  intro: { color: colours.muted, fontSize: 17, lineHeight: 25 },
  card: { backgroundColor: colours.surface, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm, borderWidth: 1, borderColor: colours.line },
  cardTitle: { color: colours.ink, fontSize: 21, fontWeight: '800', marginBottom: spacing.sm },
  help: { color: colours.muted, fontSize: 15, lineHeight: 22, marginBottom: spacing.xs },
  account: { color: colours.ink, fontSize: 16, fontWeight: '700' },
  guidance: { color: colours.muted, lineHeight: 21, marginBottom: spacing.sm },
  label: { color: colours.ink, fontWeight: '700', marginTop: spacing.xs },
  input: { minHeight: 52, borderWidth: 1, borderColor: colours.line, borderRadius: radius.sm, paddingHorizontal: spacing.md, fontSize: 16, color: colours.ink, backgroundColor: colours.surfaceRaised },
  pin: { fontSize: 22, fontWeight: '800', letterSpacing: 8, textAlign: 'center' },
  message: { color: colours.red, lineHeight: 20, paddingVertical: spacing.xs },
  privacy: { color: colours.muted, textAlign: 'center', fontSize: 13, lineHeight: 19, paddingHorizontal: spacing.md, paddingBottom: spacing.lg },
});
