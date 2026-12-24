import { Alert } from 'react-native';
import type { FieldPrincipal } from '@/lib/field-session';

export function confirmSignOut(user: FieldPrincipal | null, signOut: () => Promise<void>) {
  const warning = 'Signing out removes offline work from this phone. Sync your changes first.';
  Alert.alert('Sign out of TLink?', user?.authMode === 'field_pin'
    ? warning + ' You may need a new PIN from your team to sign back in.' : warning, [
    { text: 'Stay signed in', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
  ]);
}
