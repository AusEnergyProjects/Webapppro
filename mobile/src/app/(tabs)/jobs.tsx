import { BusinessSchedule } from './work';
import { useApp } from '@/providers/app-provider';

export default function JobsScreen() {
  const { user } = useApp();
  return <BusinessSchedule key={user?.localOwnerKey} day={null} register />;
}
