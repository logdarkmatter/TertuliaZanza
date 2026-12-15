import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { pwaServiceWorker } from './build/pwa.ts';
import { isSupabasePublicKey } from './src/supabaseKey.ts';

export default defineConfig(({ mode }) => {
  const { VITE_SUPABASE_PUBLISHABLE_KEY: key } = loadEnv(mode, process.cwd(), 'VITE_');
  if (key?.trim() && !isSupabasePublicKey(key.trim())) {
    throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY must contain a Supabase publishable or legacy anon key.');
  }
  return { plugins: [react(), pwaServiceWorker()] };
});
