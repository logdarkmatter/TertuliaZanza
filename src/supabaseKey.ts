export function isSupabasePublicKey(key: string) {
  if (/^sb_publishable_[a-z\d_-]+$/i.test(key)) return true;
  try {
    const segments = key.split('.');
    if (segments.length !== 3) return false;
    const payload = segments[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).role === 'anon';
  } catch {
    return false;
  }
}
