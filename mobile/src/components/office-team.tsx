import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { teamOnboardingStep } from '../../../src/lib/trade-team-onboarding.ts';
import { FieldButton } from '@/components/field-button';
import { officeTeamPath, type OfficeAccess } from '@/lib/office';
import { teamFilters, teamRequest, teamRoster, teamTraining, type TeamFilter, type TeamResponse, type TeamTrainingResponse } from '@/lib/office-team';
import { Choice, OfficeSearch, styles } from '@/components/office-controls';
import { colours } from '@/lib/theme';
import { useBusinessApi } from '@/lib/use-business-api';

export function OfficeTeam({ access, onManage }: { access: OfficeAccess; onManage: (path: string) => void }) {
  const request = useBusinessApi();
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState<{ status: TeamFilter; search: string; page: number }>({ status: 'all', search: '', page: 1 });
  const [roster, setRoster] = useState<ReturnType<typeof teamRoster>>();
  const [training, setTraining] = useState<ReturnType<typeof teamTraining> | null>();
  const [error, setError] = useState('');
  const [open, setOpen] = useState('');
  const [renewals, setRenewals] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!officeTeamPath(access)) return;
    const controller = new AbortController();
    const { signal } = controller;
    void request<TeamResponse>(teamRequest(query.status, query.search, query.page), { signal, cache: 'no-store' })
      .then(data => {
        if (signal.aborted) return;
        const list = teamRoster(data, access, query.status, query.page);
        setRoster(list);
        if (list.supportsRenewals) setRenewals(true);
      }).catch(reason => {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not load the team. Check your connection and try again.');
      });
    return () => controller.abort();
  }, [access, request, query]);

  // Training covers the business. Searching or paging should only load the requested roster page.
  useEffect(() => {
    if (!officeTeamPath(access)) return;
    const controller = new AbortController();
    const { signal } = controller;
    void request<TeamTrainingResponse>('/api/trade-training', { signal, cache: 'no-store' })
      .then(data => { if (!signal.aborted) setTraining(teamTraining(data, access)); })
      .catch(() => { if (!signal.aborted) setTraining(null); });
    return () => controller.abort();
  }, [access, request, refresh]);

  function show(status: TeamFilter, search: string, page = 1) {
    setOpen(''); setRoster(undefined); setError('');
    setQuery({ status, search: search.trim(), page });
  }
  function reload() {
    setTraining(undefined); setRefresh(value => value + 1);
    show(query.status, query.search, query.page);
  }
  if (!officeTeamPath(access)) return null;
  return <>
    <View style={styles.head}>
      <Text accessibilityRole="header" style={[styles.title, styles.flex]}>Team{roster ? ' · ' + roster.total : ''}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh team and training" onPress={reload} style={styles.refresh}>
        <MaterialCommunityIcons name="refresh" size={23} color={colours.green} />
      </Pressable>
    </View>
    <OfficeSearch label="Search team" placeholder="Name, phone or email" value={draft}
      onChange={value => { setDraft(value); if (!value && query.search) show(query.status, ''); }}
      onSearch={() => show(query.status, draft)} />
    <View style={styles.row}>
      {teamFilters.map(([key, label]) => key === 'documents' && !renewals ? null :
        <Choice key={key} label={label} selected={query.status === key} onPress={() => show(key, draft)} />)}
    </View>
    {!!query.search && <Text style={styles.hint}>Results for “{query.search}”</Text>}
    {query.status === 'documents' && <Text style={styles.hint}>Active people with shared documents that expired or are due within 30 days.</Text>}
    {query.status === 'extended_access' && <Text style={styles.hint}>Active team members with access beyond assigned jobs, their own schedule and field evidence. Owners are excluded.</Text>}
    {error ? <><Text role="alert" style={styles.warning}>{error}</Text><FieldButton onPress={reload}>Try again</FieldButton></>
      : !roster ? <ActivityIndicator accessibilityLabel="Loading team" color={colours.green} />
      : <>
        <Pressable accessibilityRole="link" style={styles.action} onPress={() => onManage(roster.path)}>
          <Text style={[styles.good, styles.flex]}>{roster.canEditPermissions ? 'Manage people, permissions and files' : 'Manage people and files'}</Text>
          <MaterialCommunityIcons name="open-in-new" size={19} color={colours.green} />
        </Pressable>
        <Text style={styles.hint}>Opens Team in your browser. {roster.canEditPermissions && 'Use Permissions to change roles or individual settings. '}Check the business before you save.</Text>
        {training === undefined && <Text accessibilityLiveRegion="polite" style={styles.hint}>Checking training...</Text>}
        {training === null && <Text style={styles.warning}>Could not check training. Refresh Team or check in your browser.</Text>}
        {!roster.members.length && <Text style={styles.hint}>{!query.search && !roster.total && query.status === 'documents'
          ? 'No shared documents are flagged for renewal.' : !query.search && !roster.total && query.status === 'extended_access'
            ? 'No extra access found.' : 'No people found. Clear your search or choose Everyone.'}</Text>}
        {roster.members.map(member => {
          const step = teamOnboardingStep(member, training?.get(member.id));
          const expanded = open === member.id;
          const crew = member.crewPosition === 'lead' ? 'Crew lead' : member.crewPosition === 'member' ? 'Crew member' : '';
          const restricted = !!crew || member.status === 'suspended';
          return <View key={member.id} style={styles.card}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.head}
              onPress={() => setOpen(expanded ? '' : member.id)}>
              <View style={[styles.flex, styles.copy]}>
                <Text style={styles.title}>{member.name}{member.id === access.memberId ? ' (you)' : ''}</Text>
                {!!crew && <Text style={styles.chipLabel}>{crew}</Text>}
                {member.role && <Text style={styles.hint}>{member.role.name}{member.role.changes.length > 0 && ' + changes'}</Text>}
                <Text style={step.kind === 'current' ? styles.good : styles.hint}>{step.label}</Text>
                {!!member.renewal && <Text style={styles.warning}>{member.renewal}</Text>}
              </View>
              <MaterialCommunityIcons name={expanded ? 'chevron-up' : 'chevron-down'} size={24} color={colours.green} />
            </Pressable>
            {expanded && <>
              <Text style={styles.hint}>{step.detail}</Text>
              <Text style={styles.chipLabel}>{member.fileCount} shared {member.fileCount === 1 ? 'document' : 'documents'}</Text>
              {!!crew && <Text style={styles.warning}>
                {member.crewPosition === 'lead' ? 'Crew leads can see their crew’s work.' : 'Crew members see assigned work only.'}
                {' '}Crew rules block quotes, invoices, prices, customer records, leads, SMS and team management, even if saved below.
              </Text>}
              {member.role && member.role.changes.length > 0 && <View style={styles.copy}>
                <Text accessibilityRole="header" style={styles.title}>Changes from {member.role.name}</Text>
                {member.role.changes.map(change => <Text key={change} style={styles.amount}>{change}</Text>)}
              </View>}
              <Text accessibilityRole="header" style={styles.title}>Saved permissions</Text>
              <Text style={styles.hint}>{member.status === 'suspended' ? 'Suspended. Saved permissions are inactive.'
                : member.isOwner ? 'The business owner has full access regardless of these settings.'
                  : 'Training and job requirements still apply.'}</Text>
              {member.rows.map(({ label, scope, on, off }) => <View key={label} style={styles.rule} accessible>
                <View style={styles.flex}>
                  <Text style={styles.chipLabel}>{label}</Text>
                  {!!scope && <Text style={styles.hint}>{scope}</Text>}
                </View>
                <View style={styles.grants}>
                  {!!on && <Text style={restricted ? styles.hint : styles.good}>{restricted ? 'Saved' : 'On'} · {on}</Text>}
                  {!!off && <Text style={styles.hint}>Off · {off}</Text>}
                </View>
              </View>)}
            </>}
          </View>;
        })}
        {(query.page > 1 || query.page < roster.pages) && <View style={styles.row}>
          <FieldButton variant="secondary" disabled={query.page === 1} onPress={() => show(query.status, query.search, query.page - 1)}>Previous</FieldButton>
          <Text style={styles.hint}>Page {query.page} of {roster.pages}</Text>
          <FieldButton disabled={query.page >= roster.pages} onPress={() => show(query.status, query.search, query.page + 1)}>Next</FieldButton>
        </View>}
      </>}
  </>;
}
