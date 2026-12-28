import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Updates from 'expo-updates';
import { router } from 'expo-router';
import { activeOffice } from '@/lib/office';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FieldButton } from '@/components/field-button';
import { confirmSignOut } from '@/lib/confirm-sign-out';
import { TeamAccessDetails } from '@/components/team-access-details';
import { DeviceNotificationSettings } from '@/components/device-notification-settings';
import { Screen } from '@/components/screen';
import { APP_VERSION } from '@/lib/config';
import { apiRequest } from '@/lib/api';
import { getDeviceId, getDeviceName } from '@/lib/device';
import { colours, radius, spacing } from '@/lib/theme';
import { checkForAppUpdate, restartIntoUpdate } from '@/lib/updates';
import { useApp } from '@/providers/app-provider';

function PersonalNameCard({ businessKey, updatePersonalName }: {
  businessKey: string; updatePersonalName: (name: string) => Promise<string>;
}) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(false);
  const [nameReady, setNameReady] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [nameMessage, setNameMessage] = useState('');
  useEffect(() => {
    if (!editing || nameReady) return;
    let current = true;
    const controller = new AbortController();
    void apiRequest<{ name: string }>('/api/trade-personal-profile', { signal: controller.signal }, undefined, { expectedBusinessKey: businessKey })
      .then(profile => { if (current) { setName(profile.name); setNameReady(true); } })
      .catch(error => { if (current) setNameMessage(error instanceof Error ? error.message : 'Your name could not be loaded. Close and reopen Edit name to try again.'); });
    return () => { current = false; controller.abort(); };
  }, [businessKey, editing, nameReady]);
  async function saveName() {
    setSavingName(true); setNameMessage('');
    try { setName(await updatePersonalName(name)); setNameMessage('Your name is saved.'); setEditing(false); }
    catch (error) { setNameMessage(error instanceof Error ? error.message : 'Your name could not be saved.'); }
    finally { setSavingName(false); }
  }
  return <>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: editing }} disabled={savingName}
      onPress={() => { setNameMessage(''); setEditing(!editing); }} style={styles.disclosure}>
      <Text style={styles.link}>{editing ? 'Close name editor' : 'Edit name'}</Text>
      <MaterialCommunityIcons name={editing ? 'chevron-up' : 'chevron-down'} size={22} color={colours.green} />
    </Pressable>
    {editing && <>
      <Text style={styles.body}>Shown in team messages and calls</Text>
      <TextInput accessibilityLabel="My name" value={name} onChangeText={setName} maxLength={120}
        autoComplete="name" autoCapitalize="words" editable={nameReady && !savingName}
        placeholder={nameReady ? 'Your name' : 'Loading your name...'} placeholderTextColor={colours.muted} style={styles.nameInput} />
      <FieldButton disabled={!nameReady} loading={savingName} onPress={() => void saveName()}>Save my name</FieldButton>
    </>}
    {nameMessage ? <Text accessibilityLiveRegion="polite" style={styles.body}>{nameMessage}</Text> : null}
  </>;
}

export default function SettingsScreen() {
  const { user, signOut, businesses, openBusinessChooser, updatePersonalName, access, choosingBusiness, sync } = useApp();
  const office = activeOffice(user, businesses, access.status === 'approved', choosingBusiness);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [deviceId, setDeviceId] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  useEffect(() => { void getDeviceId().then(setDeviceId); }, []);
  async function checkUpdate() {
    setCheckingUpdate(true); setUpdateMessage('Checking for updates...');
    try {
      const result = await checkForAppUpdate();
      setUpdateMessage(result.message);
      if (result.kind === 'ready') Alert.alert('Update ready', result.message, [
        { text: 'Later', style: 'cancel' },
        { text: 'Restart now', onPress: () => void restartIntoUpdate() },
      ]);
      if (result.kind === 'download') Alert.alert('Update available', result.message, [
        { text: 'Later', style: 'cancel' },
        { text: 'Open update', onPress: () => void Linking.openURL(result.url) },
      ]);
    } catch (caught) {
      setUpdateMessage(caught instanceof Error ? caught.message : 'The update check could not be completed.');
    } finally { setCheckingUpdate(false); }
  }
  return (
    <Screen>
      <View style={styles.card}>
        {office && <FieldButton variant="secondary" onPress={() => router.push('/business')}>Business</FieldButton>}
        {user?.localOwnerKey && !user.ownerId.startsWith('compliance:') && <FieldButton variant="secondary" onPress={() => router.push('/day-review')}>Review today</FieldButton>}
        <FieldButton variant="secondary" onPress={() => router.navigate('/(tabs)/training')}>Training</FieldButton>
        <FieldButton variant="secondary" onPress={() => router.navigate('/(tabs)/sync')}>
          {sync.conflicts ? `Review saved work (${sync.conflicts})` : 'Sync and saved work'}
        </FieldButton>
        {sync.queuedUploads + sync.queuedActions > 0 && <Text style={styles.body}>{sync.queuedActions} saved changes · {sync.queuedUploads} files waiting</Text>}
      </View>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>{user?.businessName || 'Your team'}</Text>
        <Text style={styles.valueName}>{user?.displayName || 'Installer team member'}</Text>
        <Text style={styles.body}>{user?.email}</Text>
        {user && <PersonalNameCard key={user.localOwnerKey} businessKey={user.localOwnerKey} updatePersonalName={updatePersonalName} />}
        {user?.authMode === 'firebase' && businesses.length > 1 ? <FieldButton variant="quiet" onPress={() => void openBusinessChooser()}>Switch business</FieldButton> : null}
      </View>
      {user && <TeamAccessDetails key={user.localOwnerKey} />}
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>Phone permissions</Text>
        <Text style={styles.body}>Camera and photos are for job evidence. Location records where evidence was captured. Your microphone is used for calls.</Text>
        <FieldButton variant="secondary" onPress={() => void Linking.openSettings().catch(() => Alert.alert('Open your phone settings and select TLink.'))}>Open phone settings</FieldButton>
      </View>
      <DeviceNotificationSettings />
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>TLink {APP_VERSION}</Text>
        {updateMessage ? <Text accessibilityLiveRegion="polite" style={styles.updateMessage}>{updateMessage}</Text> : null}
        <FieldButton loading={checkingUpdate} onPress={() => void checkUpdate()}>Check for update</FieldButton>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: deviceOpen }} onPress={() => setDeviceOpen(!deviceOpen)} style={styles.disclosure}>
          <Text style={styles.link}>Device details</Text>
          <MaterialCommunityIcons name={deviceOpen ? 'chevron-up' : 'chevron-down'} size={22} color={colours.green} />
        </Pressable>
        {deviceOpen && <>
          <View style={styles.fact}><Text style={styles.body}>Name</Text><Text style={styles.value}>{getDeviceName()}</Text></View>
          <View style={styles.fact}><Text style={styles.body}>App update</Text><Text selectable style={[styles.value, styles.reference]}>{Updates.updateId || 'Built in'}</Text></View>
          <View style={styles.fact}><Text style={styles.body}>Update channel</Text><Text style={styles.value}>{Updates.channel || 'Development'}</Text></View>
          <View style={styles.fact}><Text style={styles.body}>Device reference</Text><Text numberOfLines={1} style={[styles.value, styles.reference]}>{deviceId.slice(-12) || 'Preparing...'}</Text></View>
        </>}
      </View>
      <View style={styles.privacy}><MaterialCommunityIcons name="shield-lock-outline" size={26} color={colours.green} /><View style={styles.flex}><Text style={styles.title}>Device privacy</Text><Text style={styles.body}>Offline records are encrypted. Signing out or remote revocation removes cached jobs, queued files and addresses from this device.</Text></View></View>
      <FieldButton variant="danger" onPress={() => confirmSignOut(user, signOut)}>Sign out and remove local work</FieldButton>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colours.surface, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: colours.line, gap: spacing.sm },
  disclosure: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, borderTopWidth: 1, borderTopColor: colours.line },
  link: { color: colours.green, fontSize: 16, fontWeight: '700', flexShrink: 1 },
  valueName: { color: colours.ink, fontSize: 16, fontWeight: '600' },
  title: { color: colours.ink, fontSize: 19, fontWeight: '800' },
  body: { color: colours.muted, lineHeight: 21 },
  nameInput: { borderWidth: 1, borderColor: colours.line, borderRadius: radius.sm, padding: spacing.md, color: colours.ink, fontSize: 17, backgroundColor: colours.cream },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, borderTopWidth: 1, borderTopColor: colours.line, paddingTop: spacing.sm },
  value: { flex: 1, textAlign: 'right', color: colours.ink, fontWeight: '700' },
  reference: { fontFamily: 'monospace' },
  updateMessage: { color: colours.green, backgroundColor: colours.mint, borderRadius: radius.sm, padding: spacing.sm, lineHeight: 20 },
  privacy: { flexDirection: 'row', gap: spacing.md, backgroundColor: colours.mint, borderRadius: radius.md, padding: spacing.md },
  flex: { flex: 1 },
});
