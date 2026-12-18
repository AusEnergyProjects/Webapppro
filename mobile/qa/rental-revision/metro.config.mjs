import path from 'node:path';
import { fileURLToPath } from 'node:url';
import metro from 'expo/metro-config.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.resolve(root, '../..');
const config = metro.getDefaultConfig(root);
config.watchFolders.push(path.join(mobile, 'node_modules'), path.join(mobile, 'src'), path.resolve(mobile, '../src/lib'));

// These test adapters are scoped to the simulator bundle only.
const fixtures = new Set([
  'expo-router/react-navigation', '@/components/work-time-tracking',
  '@/components/field-date-picker', '@/components/rental-photo-preview', '@/lib/database',
  '@/lib/auth', '@/lib/api', '@/lib/business-session', '@/lib/field-session', '@/lib/evidence',
]);
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === '@/components/field-select') return { type: 'sourceFile', filePath: path.join(root, 'select.js') };
  if (fixtures.has(name) || (name === 'react-native' && path.dirname(context.originModulePath) === path.join(mobile, 'src/components'))) {
    return { type: 'sourceFile', filePath: path.join(root, 'fixture.js') };
  }
  return context.resolveRequest(context, name.startsWith('@/') ? path.join(mobile, 'src', name.slice(2)) : name, platform);
};
export default config;
