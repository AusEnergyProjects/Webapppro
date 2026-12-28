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
      <Tabs.Screen name="work" options={{ title: 'Schedule', tabBarLabel: 'Today', headerRight: () => <GemsProductsButton />, tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="calendar-check-outline" color={color} size={size} /> }} />
      <Tabs.Screen name="jobs" options={{ title: 'Jobs', tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="clipboard-text-search-outline" color={color} size={size} /> }} />
      <Tabs.Screen name="create" options={{ title: 'Create', tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="plus-circle" color={color} size={size} /> }} />
      <Tabs.Screen name="messages" options={{ title: 'Connect', tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="phone-outline" color={color} size={size} /> }} />
      <Tabs.Screen name="settings" options={{ title: 'More', tabBarBadge: sync.conflicts || undefined, tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="dots-horizontal" color={color} size={size} /> }} />
      <Tabs.Screen name="training" options={{ title: 'Training', href: null }} />
      <Tabs.Screen name="sync" options={{ title: 'Sync', href: null }} />
    </Tabs>
  );
}
