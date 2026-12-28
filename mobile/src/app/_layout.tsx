import '@/lib/background';
import '@/lib/shift-location';
import '@/lib/notifications';

import { Stack } from 'expo-router';
import { lazy, Suspense } from 'react';
import { ActivityIndicator, Platform } from 'react-native';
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
  const { access, loading } = useApp();
  // Let the session restore start before mounting the router and its screens.
  // Native calls remain mounted outside this navigator even on a locked phone.
  if (loading && access.status === 'signed_out') return <ActivityIndicator accessibilityLabel="Opening TLink" />;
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
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Protected guard={access.status === 'approved'}>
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
  return <NativeWorkspaceProvider><WorkspaceApp /></NativeWorkspaceProvider>;
}
