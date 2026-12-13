import { describe, expect, it, vi } from 'vitest';
import { getSystemTheme, parseTheme } from './theme';

function media(matches: boolean): MediaQueryList {
  return {
    matches,
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList;
}

describe('parseTheme', () => {
  it('accepts the two supported themes', () => {
    expect(parseTheme('light')).toBe('light');
    expect(parseTheme('dark')).toBe('dark');
  });

  it('rejects anything else', () => {
    expect(parseTheme('system')).toBeUndefined();
    expect(parseTheme(undefined)).toBeUndefined();
    expect(parseTheme(null)).toBeUndefined();
  });
});

describe('getSystemTheme', () => {
  it('follows the system preference', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue(media(true));
    expect(getSystemTheme()).toBe('dark');
  });

  it('defaults to light when matchMedia fails', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(() => { throw new Error('unsupported'); });
    expect(getSystemTheme()).toBe('light');
  });
});
