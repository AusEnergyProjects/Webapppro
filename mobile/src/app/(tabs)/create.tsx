import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState } from 'react-native';
import { NewActions } from './work';
import { useApp } from '@/providers/app-provider';

export default function CreateScreen() {
  const { user, sync, choosingBusiness, access } = useApp();
  const [active, setActive] = useState(false);
  useFocusEffect(useCallback(() => {
    setActive(AppState.currentState === 'active');
    const listener = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => { listener.remove(); setActive(false); };
  }, []));
  if (!active || !user || choosingBusiness || access.status !== 'approved') return null;
  return <NewActions key={JSON.stringify([user.localOwnerKey, sync.online])} />;
}
