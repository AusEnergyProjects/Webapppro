import '@/lib/background';
import '@/lib/shift-location';
import '@/lib/notifications';

import { Stack } from 'expo-router';
import { lazy, Suspense, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Platform, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';

import { DashboardAppUpdate } from '@/components/dashboard-app-update';
import { BusinessBanner } from '@/components/business-banner';
import { NotificationNavigation } from '@/components/notification-navigation';
import { colours } from '@/lib/theme';
import { AppProvider, useApp } from '@/providers/app-provider';
import { NativeTeamCallProvider } from '@/providers/native-team-call-provider';
import { NativeWorkTimeProvider } from '@/components/work-time-tracking';
import { NativeWorkspaceProvider, useNativeWorkspace } from '@/providers/native-workspace-provider';

function AppNavigation() {
  const { access, user, loading, choosingBusiness } = useApp();
  const ready = access.status === 'approved' && !!user && !loading && !choosingBusiness;
  return (
    <>
      <StatusBar style="light" />
      <DashboardAppUpdate />
      <NotificationNavigation />
      <BusinessBanner />
      <Stack screenOptions={{
        headerStyle: { backgroundColor: colours.forest },
        headerTintColor: colours.white,
        headerTitleStyle: { fontWeight: '700' },
        contentStyle: { backgroundColor: colours.cream },
      }}>
        <Stack.Protected guard={!ready}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={ready}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false, animation: 'none' }} />
          <Stack.Screen name="business" options={{ title: 'Business', headerBackTitle: 'Schedule' }} />
          <Stack.Screen name="job-history" options={{ title: 'Job history', headerBackTitle: 'Jobs' }} />
          <Stack.Screen name="day-review" options={{ title: 'Review today', headerBackTitle: 'Today' }} />
          <Stack.Screen name="job/[id]" options={{ title: 'Job details', headerBackTitle: 'Work', animation: Platform.OS === 'android' ? 'none' : 'default' }} />
          <Stack.Screen name="new-job" options={{ title: 'New field job', headerBackTitle: 'Schedule' }} />
          <Stack.Screen name="new-commercial" options={{ title: 'Quote or invoice', headerBackTitle: 'Work' }} />
          <Stack.Screen name="expenses" options={{ title: 'Expenses & mileage', headerBackTitle: 'Schedule' }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}

const CreditexNativeApp = lazy(() => import('@/components/creditex-native-app')
  .then(module => ({ default: module.CreditexNativeApp })));

function WorkspaceApp() {
  const { workspace } = useNativeWorkspace();
  if (workspace === 'creditex') {
    return <Suspense fallback={<ActivityIndicator accessibilityLabel="Opening Creditex" />}>
      <CreditexNativeApp />
    </Suspense>;
  }
  return (
    <AppProvider>
      <NativeWorkTimeProvider>
      <NativeTeamCallProvider>
        <AppNavigation />
      </NativeTeamCallProvider>
      </NativeWorkTimeProvider>
    </AppProvider>
  );
}

export default function RootLayout() {
  // Conceal customer details while the phone is inactive without tearing
  // down the job form, rental drafts or a call already in progress.
  const [hidden, setHidden] = useState(() => AppState.currentState === 'background' || AppState.currentState === 'inactive');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setHidden(state !== 'active'));
    return () => subscription.remove();
  }, []);
  return <View style={{ flex: 1, backgroundColor: colours.forest }}>
    <View style={{ flex: 1, opacity: hidden ? 0 : 1 }} pointerEvents={hidden ? 'none' : 'auto'}
      accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}>
      <NativeWorkspaceProvider><WorkspaceApp /></NativeWorkspaceProvider>
    </View>
  </View>;
}
