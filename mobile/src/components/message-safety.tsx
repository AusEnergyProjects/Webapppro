import { useEffect, useRef, useState } from 'react';
import { Modal, Text, View } from 'react-native';

import { messageReportReasons } from '../../../src/lib/trade-message-safety';
import { blockedMembers, teamAction, type MessageMember } from '@/lib/messages-client';
import { FieldButton } from '@/components/field-button';
import { MessageIconButton, MessageLoading, MessageNotice, messageStyles } from '@/components/messages-ui';
import { Screen } from '@/components/screen';

type Person = Pick<MessageMember, 'id' | 'name'>;
export type ChatSafetyTarget = { members: Person[]; threadId: string; messageId?: string };
type Props = {
  target?: ChatSafetyTarget;
  onClose: () => void;
  onChanged: () => void;
  callBusy: boolean;
};

export function MessageSafety({ target, onClose, onChanged, callBusy }: Props) {
  const [people, setPeople] = useState<Person[] | null>(target?.members ?? null);
  const [person, select] = useState<Person | null>(target?.members.length === 1 ? target.members[0] : null);
  const [reason, choose] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    if (!target) {
      setError('');
      void blockedMembers(controller.signal).then(result => {
        if (!controller.signal.aborted) setPeople(result.members);
      }).catch(() => {
        if (!controller.signal.aborted) setError('Could not load blocked people. Check your connection and try again.');
      });
    }
    return () => controller.abort();
  }, [target, retry]);

  async function submit(action: 'report' | 'block' | 'unblock') {
    const signal = request.current?.signal;
    if (!signal || signal.aborted || busy || !person) return;
    setBusy(true);
    setError('');
    try {
      await teamAction({ action, memberId: person.id, threadId: target?.threadId,
        ...(action === 'report' ? { messageId: target?.messageId, reason } : {}) }, signal);
      if (signal.aborted) return;
      if (action === 'report') setSent(true);
      else onChanged();
    } catch (caught) {
      if (!signal.aborted) setError(caught instanceof Error ? caught.message : 'Could not save. Try again.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  const heading = !target ? 'Blocked people' : target.messageId ? 'Report message' : 'Report or block';
  return <Modal animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
    <Screen scrollKey={person?.id} style={{ gap: 14 }}>
      <View style={messageStyles.row}>
        <Text accessibilityRole="header" style={[messageStyles.title, messageStyles.grow]}>{heading}</Text>
        <MessageIconButton icon="close" label="Close safety options" disabled={busy} onPress={onClose} />
      </View>
      {error ? <MessageNotice error>{error}</MessageNotice> : null}
      {!people ? error ? <FieldButton onPress={() => setRetry(value => value + 1)}>Try again</FieldButton> : <MessageLoading /> : null}
      {!person && people ? <>
        <Text style={messageStyles.body}>{people.length ? 'Choose a team member.' : target ? 'No other team members in this chat.' : 'You haven’t blocked anyone in this business.'}</Text>
        {people.map(member => <FieldButton key={member.id} variant="secondary" onPress={() => select(member)}>{member.name}</FieldButton>)}
      </> : null}
      {person ? <>
        <Text style={messageStyles.title}>{person.name}</Text>
        {target ? <>
          {sent ? <Text accessibilityLiveRegion="polite" style={messageStyles.body}>Report sent to the TLink safety inbox. You can also block this person below.</Text> : <>
            <Text style={messageStyles.body}>Choose a reason. TLink administrators will receive the reason and a reference to {target.messageId ? 'this message and its sender' : 'this person and chat'}. The team won’t see your report.</Text>
            {messageReportReasons.map(option => <FieldButton key={option} variant={reason === option ? 'primary' : 'secondary'} disabled={busy} onPress={() => choose(option)}>{reason === option ? 'Selected · ' + option : option}</FieldButton>)}
            <FieldButton disabled={busy || !reason} onPress={() => void submit('report')}>Send report</FieldButton>
          </>}
          <View style={messageStyles.divider} />
          <Text style={messageStyles.body}>Blocking stops direct messages and calls. Shared groups disappear for you, and other members can keep using them. Unblock from Connect to restore the chats.</Text>
          {callBusy ? <MessageNotice>End your current call before blocking.</MessageNotice> : null}
          <FieldButton variant="danger" disabled={busy || callBusy} onPress={() => void submit('block')}>Block {person.name}</FieldButton>
        </> : <>
          <Text style={messageStyles.body}>Unblocking allows messages and calls again and restores shared chats, including their history.</Text>
          <FieldButton disabled={busy} onPress={() => void submit('unblock')}>Unblock {person.name}</FieldButton>
        </>}
      </> : null}
      <FieldButton variant="quiet" disabled={busy} onPress={onClose}>{sent ? 'Done' : 'Cancel'}</FieldButton>
    </Screen>
  </Modal>;
}
