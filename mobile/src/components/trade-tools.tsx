import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { openBrowserAsync } from 'expo-web-browser';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { GemsProductsButton } from '@/components/gems-products';
import { API_BASE_URL } from '@/lib/config';
import { openSatelliteMeasure } from '@/lib/satellite-measure';
import { colours, radius, spacing } from '@/lib/theme';
import type { FieldJob } from '@/lib/types';
import { useApp } from '@/providers/app-provider';

type ToolsProps = { job: FieldJob; completed?: never; toggleCompleted?: never }
  | { job?: never; completed: boolean; toggleCompleted: () => void };

// Only fixed portal routes leave the app. The browser authenticates separately
// and rechecks business membership and grants for each workspace.
const ownerLinks = [
  ['Dashboard', ''], ['Leads', '?workspace=leads'],
  ['Full schedule', '?workspace=schedule'], ['Team map', '?workspace=map'],
  ['Quotes', '?workspace=finance'], ['Invoices', '?workspace=invoices'],
  ['Manage team', '?workspace=team'], ['Reports', '?workspace=finance&financeView=reports'],
] as const;
const memberLinks = [['Team portal', ''], ['Full schedule', '?workspace=schedule']] as const;

export function JobToolsButton({ job, completed, toggleCompleted }: ToolsProps) {
  const { user, sync, businesses, access, choosingBusiness } = useApp();
  const [busy, setBusy] = useState<'measure' | 'rebates' | 'portal'>();
  const [expandedFor, setExpandedFor] = useState<string>();
  const business = !job && user?.authMode === 'firebase' && access.status === 'approved' && !choosingBusiness
    ? businesses.find(item => item.ownerUid === user.ownerId && !item.manualOnly
      && (item.role === 'owner' || item.memberId === user.memberId)) : undefined;
  const expanded = Boolean(business && expandedFor === user?.localOwnerKey);
  const owner = business?.role === 'owner';
  const links = owner ? ownerLinks : memberLinks;
  async function open(tool: 'measure' | 'rebates' | 'portal', query = '') {
    if (!user || busy) return;
    if (!sync.online) {
      Alert.alert('Connection needed', 'Connect to the internet to open this tool.');
      return;
    }
    setBusy(tool);
    try {
      if (tool === 'measure') await openSatelliteMeasure(job, user.localOwnerKey);
      else {
        if (tool === 'portal' && (!business || !links.some(([, path]) => path === query))) return;
        const path = tool === 'rebates' ? 'dashboard/rebates' : (owner ? 'dashboard' : 'team') + query;
        await openBrowserAsync(API_BASE_URL + '/direct-trade/' + path, { dismissButtonStyle: 'done', createTask: false });
      }
    } catch (error) {
      Alert.alert('Could not open tool', error instanceof Error ? error.message : 'Check your connection and try again.');
    } finally { setBusy(undefined); }
  }
  return <View style={styles.row}>
    <Pressable accessibilityRole="button" accessibilityLabel="Rebate calculator" disabled={Boolean(busy)}
      onPress={() => void open('rebates')} style={styles.button}>
      {busy === 'rebates' ? <ActivityIndicator color={colours.green} /> : <MaterialCommunityIcons name="calculator" size={19} color={colours.green} />}
      <Text style={styles.label}>Rebates</Text>
    </Pressable>
    {user?.memberId && job?.fieldLane !== 'creditex_manual' ? <Pressable accessibilityRole="button"
      accessibilityLabel="Measure on satellite map" disabled={Boolean(busy)} onPress={() => void open('measure')} style={styles.button}>
      {busy === 'measure' ? <ActivityIndicator color={colours.green} /> : <MaterialCommunityIcons name="ruler-square" size={19} color={colours.green} />}
      <Text style={styles.label}>Measure</Text>
    </Pressable> : null}
    {toggleCompleted ? <Pressable accessibilityRole="button" accessibilityState={{ selected: completed }}
      onPress={toggleCompleted} style={[styles.button, completed && styles.selected]}>
      <MaterialCommunityIcons name={completed ? 'calendar-today' : 'clipboard-check-outline'} size={19} color={colours.green} />
      <Text style={styles.label}>{completed ? 'Schedule' : 'Completed'}</Text>
    </Pressable> : <GemsProductsButton />}
    {business && user && <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
      onPress={() => setExpandedFor(expanded ? undefined : user.localOwnerKey)}
      style={[styles.button, styles.business, expanded && styles.selected]}>
      <MaterialCommunityIcons name="briefcase-outline" size={19} color={colours.green} />
      <Text style={styles.label}>Business</Text>
      <MaterialCommunityIcons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colours.green} />
    </Pressable>}
    {business && expanded && <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.title}>{business.businessName}</Text>
      <Text style={styles.note}>{sync.online
        ? 'These tools open in your browser. Sign in if asked and check the business name.'
        : 'Reconnect to open business tools. Your downloaded jobs are still available.'}</Text>
      <View style={styles.row}>
        {links.map(([name, query]) => <Pressable key={name} accessibilityRole="link"
          disabled={!sync.online || Boolean(busy)} onPress={() => void open('portal', query)}
          style={({ pressed }) => [styles.button, styles.shortcut, (pressed || !sync.online) && styles.dim]}>
          <Text style={styles.label}>{name}</Text>
          <MaterialCommunityIcons name="open-in-new" color={colours.green} size={16} />
        </Pressable>)}
      </View>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap', alignItems: 'center' },
  button: { flexGrow: 1, minHeight: 46, borderRadius: radius.sm, backgroundColor: colours.mint,
    paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  selected: { backgroundColor: colours.mintStrong, borderColor: colours.green, borderWidth: 1 },
  business: { flexBasis: '100%', borderWidth: 1, borderColor: colours.line },
  panel: { width: '100%', padding: spacing.sm, gap: spacing.sm, backgroundColor: colours.surface, borderRadius: radius.md },
  title: { color: colours.ink, fontWeight: '800', fontSize: 17 },
  note: { color: colours.muted, fontSize: 14, lineHeight: 20 },
  shortcut: { flexBasis: '46%', padding: spacing.sm, justifyContent: 'space-between' },
  dim: { opacity: 0.65 },
  label: { color: colours.ink, fontWeight: '700', fontSize: 14, flexShrink: 1 },
});
