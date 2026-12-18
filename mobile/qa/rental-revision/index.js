import React, { useEffect } from 'react';
import { registerRootComponent } from 'expo';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RentalInspectionWorkflow } from '../../src/components/rental-inspection-workflow';
import { getRentalSaveState } from '../../src/lib/rental-save-queue';
import { alerts, endpoint, screen } from './fixture';

const find = (kind, regex) => [...screen].find(view => view.kind === kind && regex.test(view.label) && !view.props.disabled);
async function until(read, label) {
  const end = Date.now() + 15000;
  do {
    const result = await read();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 40));
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}
async function press(regex) {
  const button = await until(() => find('button', regex), regex);
  button.props.onPress();
}
async function select(regex, value) {
  const field = await until(() => find('select', regex), regex);
  if (!field.props.options.some(option => option.value === value)) throw new Error('Missing option ' + value);
  field.props.onChange(value);
  await until(() => find('select', regex)?.props.value === value, value);
}
async function saved(status) {
  return until(async () => {
    const state = await getRentalSaveState('job');
    if (state.conflicts) throw new Error('Save conflict');
    return !state.pending && state.result?.inspection.status === status && state.result;
  }, status);
}

async function run() {
  await press(/^Edit report$/);
  await until(() => find('text', /^Editing V2/), 'correction');
  await press(/^Cooling/i);
  await press(/Ready for the applicable/);
  await select(/cooling type/i, 'Split system');
  await select(/existing model/, 'No');
  await select(/reverse-cycle/, 'No');
  await until(() => find('text', /Photos from the previous report are included/), 'retained photo notice');
  if (!find('button', /^Preview photo$/) || find('text', /Controller switched on/)) throw new Error('Unexpected photo prompt');
  await press(/^Next$/);
  await until(async () => {
    const state = await getRentalSaveState('job');
    return !state.pending && state.result?.items.some(item => item.response.reverseCycle1 === 'No');
  }, 'cooling answer');
  // This fixture contains one setup field, plus the declarations on the review screen.
  if (!find('button', /^Resubmit V2/)) await press(/^Next$/);
  await press(/^Resubmit V2 and email PDF$/);
  const confirm = await until(() => alerts.at(-1)?.buttons.find(button => button.text === 'Confirm and email'), 'confirmation');
  confirm.onPress();
  const result = await saved('issued');
  await until(() => find('text', /^V2 . Completed$/), 'completed V2');
  return {
    platform: Platform.OS, version: Platform.Version, hermes: Boolean(global.HermesInternal),
    delivered: result.reportDelivery?.reportId === result.inspection.issuedReportId && result.reportDelivery?.status === 'accepted',
    media: result.evidence.filter(row => row.status === 'active').map(row => row.jobMediaId),
  };
}

function App() {
  useEffect(() => {
    run().catch(error => ({ error: String(error) })).then(result =>
      fetch(endpoint + '/result', { method: 'POST', body: JSON.stringify(result) }));
  }, []);
  return <SafeAreaProvider>
    <RentalInspectionWorkflow workOrderId="job" summary={{ id: 'inspection', selectedModules: ['minimum_standards'] }}
      online onChanged={async () => {}} onReturnToJob={() => {}} />
  </SafeAreaProvider>;
}

registerRootComponent(App);
