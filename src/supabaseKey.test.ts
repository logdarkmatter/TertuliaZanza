import { describe, expect, it } from 'vitest';
import { isSupabasePublicKey } from './supabaseKey';

function token(payload: Record<string, unknown>): string {
  const encode = (value: Record<string, unknown>) => btoa(JSON.stringify(value))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.signature`;
}

describe('isSupabasePublicKey', () => {
  it('accepts publishable keys', () => {
    expect(isSupabasePublicKey('sb_publishable_abc123_-XYZ')).toBe(true);
  });

  it('accepts legacy anon keys', () => {
    expect(isSupabasePublicKey(token({ role: 'anon' }))).toBe(true);
  });

  it('rejects secret keys', () => {
    expect(isSupabasePublicKey(token({ role: 'service_role' }))).toBe(false);
  });

  it('rejects malformed values', () => {
    expect(isSupabasePublicKey('')).toBe(false);
    expect(isSupabasePublicKey('not-a-key')).toBe(false);
    expect(isSupabasePublicKey('a.b')).toBe(false);
    expect(isSupabasePublicKey('a.b.c')).toBe(false);
  });
});
