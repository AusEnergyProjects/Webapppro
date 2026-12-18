import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { FieldPermissions } from '@/components/job-work-selection';
import { colours, radius, spacing } from '@/lib/theme';
import { useBusinessApi } from '@/lib/use-business-api';

type TeamPermissions = Omit<FieldPermissions, 'canAddForms'> & {
  jobScope: 'team' | 'own';
  canViewJobForms: boolean;
  canEditJobForms: boolean;
  canIssueAssignedReports: boolean;
};

function level(view: boolean, edit: boolean, send = false) {
  if (!view) return 'No access';
  if (!edit) return 'View only';
  return send ? 'Edit and send' : 'View and edit';
}

function TeamRights() {
  const request = useBusinessApi();
  const [rights, setRights] = useState<TeamPermissions | null>(null);
  const [message, setMessage] = useState('Checking your team access...');
  useEffect(() => {
    const controller = new AbortController();
    void request<{ permissions: TeamPermissions | null }>('/api/field/access', { signal: controller.signal })
      .then(({ permissions }) => {
        if (controller.signal.aborted) return;
        if (permissions?.jobScope) setRights(permissions);
        else setMessage(permissions === null ? 'Your access is limited to assigned test work.' : 'Team access details are unavailable.');
      }).catch(() => {
        if (!controller.signal.aborted) setMessage('Could not check access. Check your connection, then reopen My team access.');
      });
    return () => controller.abort();
  }, [request]);
  if (!rights) return <Text accessibilityLiveRegion="polite" style={styles.note}>{message}</Text>;
  const rows = [
    ['Jobs', [rights.jobScope === 'team' ? 'Team jobs' : 'Assigned jobs', rights.canCreateJobs && 'Create', rights.canAssignJobs && 'Assign'].filter(Boolean).join(' · ')],
    ['Job forms', level(rights.canViewJobForms, rights.canEditJobForms)],
    ['Rental reports', rights.canIssueAssignedReports ? 'Issue and revise assigned reports' : 'Cannot issue reports'],
    ['Quotes', level(rights.canViewQuotes, rights.canManageQuotes, rights.canSendQuotes)],
    ['Invoices', level(rights.canViewInvoices, rights.canManageInvoices)],
    ['Price book', level(rights.canViewPriceBook, rights.canManagePriceBook)],
  ];
  return <>
    {rows.map(([label, value]) => <View key={label} style={styles.row}>
      <Text style={styles.label}>{label}</Text><Text style={styles.value}>{value}</Text>
    </View>)}
    <Text style={styles.note}>Your business manages these permissions in Team.</Text>
  </>;
}

export function TeamAccessDetails() {
  const [open, setOpen] = useState(false);
  return <View style={styles.card}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.header} onPress={() => setOpen(!open)}>
      <Text style={styles.title}>My team access</Text>
      <MaterialCommunityIcons name={open ? 'chevron-up' : 'chevron-down'} size={22} color={colours.green} />
    </Pressable>
    {open && <TeamRights />}
  </View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colours.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colours.line, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  header: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: colours.ink, fontWeight: '800', fontSize: 19, flexShrink: 1 },
  row: { flexDirection: 'row', gap: spacing.sm, borderTopWidth: 1, borderTopColor: colours.line, paddingVertical: spacing.sm },
  label: { flex: 2, color: colours.muted, lineHeight: 21 },
  value: { flex: 3, color: colours.ink, lineHeight: 21, textAlign: 'right', fontWeight: '600' },
  note: { color: colours.muted, lineHeight: 21, paddingVertical: spacing.sm },
});
