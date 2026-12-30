import type { MultiFactorResolver } from 'firebase/auth';
import { useState } from 'react';
import { Text, TextInput } from 'react-native';
import { FieldButton } from '@/components/field-button';
import { creditexStyles as styles } from '@/components/creditex-styles';
import { emailSignInError, verifyAuthenticator } from '@/lib/authenticator-sign-in';

type ChallengeProps = {
  resolver: MultiFactorResolver;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  close: () => void;
};

export function AuthenticatorChallenge({ resolver, busy, setBusy, close }: ChallengeProps) {
  const factors = resolver.hints.filter(hint => hint.factorId === 'totp');
  const [factor, setFactor] = useState(factors[0]?.uid || '');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');

  async function verify() {
    if (busy || !factor || code.length !== 6) return;
    setBusy(true);
    setMessage('');
    try { await verifyAuthenticator(resolver, factor, code); close(); }
    catch (error) { setMessage(emailSignInError(error)); }
    finally { setCode(''); setBusy(false); }
  }
  return <>
    <Text style={styles.heading}>Authenticator code</Text>
    {factors.length ? <>
      <Text style={styles.body}>Enter the current six-digit code for your TLink account.</Text>
      {factors.length > 1 && factors.map((hint, index) =>
        <FieldButton key={hint.uid} variant={factor === hint.uid ? 'primary' : 'secondary'} disabled={busy}
          onPress={() => { setFactor(hint.uid); setCode(''); setMessage(''); }}>
          {hint.displayName || `Authenticator ${index + 1}`}
        </FieldButton>)}
      <TextInput accessibilityLabel="Authenticator code" style={styles.input} keyboardType="number-pad" autoComplete="one-time-code"
        maxLength={6} value={code} onChangeText={value => setCode(value.replace(/\D/g, '').slice(0, 6))} editable={!busy} />
      {message ? <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text> : null}
      <FieldButton loading={busy} disabled={!factor || code.length !== 6} onPress={() => void verify()}>Verify and continue</FieldButton>
    </> : <Text style={styles.error}>This account uses a different second factor. Open Account security in the web workspace to set up an authenticator.</Text>}
    <FieldButton variant="quiet" disabled={busy} onPress={close}>Cancel</FieldButton>
  </>;
}
