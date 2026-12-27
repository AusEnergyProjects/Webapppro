import * as Notifications from 'expo-notifications';
import { router, useRootNavigationState } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { acknowledgeTeamDeliveries, messagesUnread } from '@/lib/messages-client';
import { notificationResponseTarget } from '@/lib/notifications';
import { verifyFieldAccess } from '@/lib/sync';
import { teamNotificationTarget } from '@/lib/team-messages';
import { useApp } from '@/providers/app-provider';

export function NotificationNavigation() {
  const { access, user, sync, loading, choosingBusiness } = useApp();
  const navigation = useRootNavigationState();
  const handled = useRef('');
  const identity = user?.localOwnerKey;
  const initialTradeTeam = access.messagePolling?.ownerKey === identity ? access.messagePolling?.tradeTeam : undefined;
  useEffect(() => {
    if (loading || choosingBusiness || access.status !== 'approved' || !identity || !sync.online) return;
    const delivered = new Map<string, number>();
    // Decide whether to poll once per foreground session. The server still
    // authorises every unread request and receipt. Polling must not write sync settings.
    let tradeTeam = initialTradeTeam;
    let inFlight: AbortController | null = null;
    const pause = () => {
      tradeTeam = undefined;
      inFlight?.abort();
      inFlight = null;
    };
    const refresh = async () => {
      if (inFlight || tradeTeam === false || AppState.currentState !== 'active') return;
      const request = new AbortController();
      inFlight = request;
      const cancelled = new Promise<void>(resolve => {
        request.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      const timeout = setTimeout(() => request.abort(), 20000);
      try {
        await Promise.race([cancelled, (async () => {
          if (tradeTeam === undefined) {
            const { modes } = await verifyFieldAccess(identity);
            if (request.signal.aborted || AppState.currentState !== 'active') return;
            tradeTeam = modes.includes('trade_team');
          }
          if (!tradeTeam) return;
          const unread = await messagesUnread(request.signal);
          if (request.signal.aborted || AppState.currentState !== 'active') return;
          await acknowledgeTeamDeliveries(unread.threads, delivered, request.signal);
        })()]);
      } catch {
        request.abort(); // Recheck access on the next poll after a failed read.
      } finally {
        clearTimeout(timeout);
        if (inFlight === request) {
          if (request.signal.aborted) tradeTeam = undefined;
          inFlight = null;
        }
        request.abort();
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 10000);
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
      else pause();
    });
    const notification = Notifications.addNotificationReceivedListener(event => {
      const data = event.request.content.data;
      if (data?.type === 'team_message' && teamNotificationTarget(data)) void refresh();
    });
    return () => { pause(); clearInterval(timer); app.remove(); notification.remove(); };
  }, [access.status, identity, sync.online, loading, choosingBusiness, initialTradeTeam]);
  useEffect(() => {
    if (access.status !== 'approved' || !navigation?.key) return;
    function respond(response: Notifications.NotificationResponse) {
      const notificationId = response.notification.request.identifier;
      if (handled.current === notificationId) return;
      const target = notificationResponseTarget(response.notification.request.content.data, response.actionIdentifier);
      if (!target) return;
      handled.current = notificationId;
      router.push({ pathname: '/messages', params: { ...target, notificationId } });
      Notifications.clearLastNotificationResponse();
    }
    const previous = Notifications.getLastNotificationResponse();
    if (previous) respond(previous);
    const subscription = Notifications.addNotificationResponseReceivedListener(respond);
    return () => subscription.remove();
  }, [access.status, navigation?.key]);
  return null;
}
