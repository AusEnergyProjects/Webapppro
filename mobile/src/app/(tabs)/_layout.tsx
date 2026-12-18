import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Redirect, Tabs } from 'expo-router';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GemsProductsButton } from '@/components/gems-products';
import { colours } from '@/lib/theme';
import { useApp } from '@/providers/app-provider';

export default function FieldTabs() {
  const { bottom } = useSafeAreaInsets();
  const bottomPadding = Math.max(8, bottom);
  const { access, loading, sync } = useApp();
  if (!loading && access.status !== 'approved') return <Redirect href="/" />;
  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: colours.forest },
      headerTintColor: colours.white,
      headerTitleStyle: { fontWeight: '800' },
      tabBarActiveTintColor: colours.green,
      tabBarInactiveTintColor: colours.muted,
      tabBarStyle: { backgroundColor: colours.surface, borderTopColor: colours.line, height: 58 + bottomPadding, paddingBottom: bottomPadding, paddingTop: 6 },
      tabBarLabelStyle: { fontSize: 12, fontWeight: '700' },
    }}>
      <Tabs.Screen name="work" options={{ title: 'Schedule', headerRight: () => <GemsProductsButton />, tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="calendar-check-outline" color={color} size={size} /> }} />
      <Tabs.Screen name="messages" options={{ title: 'Connect', tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="phone-outline" color={color} size={size} /> }} />
      <Tabs.Screen name="training" options={{ title: 'Training', tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="school-outline" color={color} size={size} /> }} />
      <Tabs.Screen name="sync" options={{ title: 'Sync', tabBarBadge: sync.conflicts || undefined, tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="sync" color={color} size={size} /> }} />
      <Tabs.Screen name="settings" options={{ title: 'Account', tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="account-circle-outline" color={color} size={size} /> }} />
    </Tabs>
  );
}
