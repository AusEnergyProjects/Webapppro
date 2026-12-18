import React, { useLayoutEffect } from 'react';
import { Pressable as NativeButton, Text as NativeText } from 'react-native';
import { openDatabaseAsync } from 'expo-sqlite';
export { ActivityIndicator, Image, Keyboard, Linking, Modal, Platform, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';

// Observe committed controls and drive the same callbacks the assessor uses.
export const screen = new Set();
function label(children) {
  return React.Children.toArray(children).map(child =>
    React.isValidElement(child) ? label(child.props.children) : String(child)).join('');
}
export function useControl(kind, props) {
  useLayoutEffect(() => {
    const entry = { kind, props, label: props.label || label(props.children) };
    screen.add(entry);
    return () => screen.delete(entry);
  });
}
export function Pressable(props) {
  useControl('button', props);
  return <NativeButton {...props} />;
}
export function Text(props) {
  useControl('text', props);
  return <NativeText {...props} />;
}
export const alerts = [];
export const Alert = { alert: (title, body, buttons) => alerts.push({ title, body, buttons }) };
export const usePreventRemove = () => {};
export const useFormTimeTracking = () => ({ activity() {}, markCompleted() {} });
export const WorkTimeStatus = () => null;
export const FieldDatePicker = () => null;
export const RentalPhotoPreview = () => null;
export const captureSessionId = () => { throw new Error('Unexpected photo capture'); };
export const observeLocation = captureSessionId;
export const observedTime = captureSessionId;

export const endpoint = 'http://127.0.0.1:8197';
export class ApiError extends Error {}
export async function apiRequest(url, options) {
  if (!/^\/api\/trade-rental-inspections(\?|$)/.test(url)) throw new Error('Unexpected upload');
  const response = await fetch(endpoint + url, { ...options, headers: { 'Content-Type': 'application/json' } });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new ApiError(result.error || 'Fixture request failed');
  return result;
}

const owner = { key: 'local-qa', epoch: 1 };
export const firebaseAuth = { currentUser: null };
export const getFieldPrincipal = async () => ({ localOwnerKey: owner.key });
export const getBusinessSession = async () => null;
export const getLocalDataOwner = async () => owner;
export const assertLocalDataOwner = current => {
  if (current.key !== owner.key) throw new Error('Incorrect test session');
};
export const subscribeLocalDataOwner = () => () => {};
const db = openDatabaseAsync(':memory:').then(async store => {
  await store.execAsync('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  return store;
});
export const rentalResultSettingKey = (user, job) => user.key + ':' + job;
export const rentalQueueSettings = async () => (await db).getAllAsync("SELECT * FROM settings WHERE key LIKE 'rental-save:%'");
export async function readRentalSetting(_, key) {
  const store = await db;
  return (await store.getFirstAsync('SELECT value FROM settings WHERE key = ?', key))?.value || '';
}
export async function writeRentalSetting(_, key, value) {
  const store = await db;
  if (value === null) await store.runAsync('DELETE FROM settings WHERE key = ?', key);
  else await store.runAsync('INSERT OR REPLACE INTO settings VALUES (?, ?)', key, value);
}
