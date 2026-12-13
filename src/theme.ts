import { useEffect, useLayoutEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

const browserThemeKey = 'tertulia:theme';

export function parseTheme(value: unknown): Theme | undefined {
  return value === 'light' || value === 'dark' ? value : undefined;
}

export function getSystemTheme(): Theme {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function readTheme(key: string) {
  try { return parseTheme(window.localStorage.getItem(key)); } catch { return undefined; }
}

function writeTheme(key: string, theme: Theme) {
  try { window.localStorage.setItem(key, theme); } catch { /* The preference still applies in this tab. */ }
}

export function useAccountTheme({
  accountKey,
  remoteTheme,
  saveRemoteTheme,
  useLegacyDemoTheme,
}: {
  accountKey?: string;
  remoteTheme?: Theme;
  saveRemoteTheme?: (theme: Theme) => Promise<string | undefined>;
  useLegacyDemoTheme?: boolean;
}) {
  const key = accountKey ?? browserThemeKey;
  const [local, setLocal] = useState<{ key: string; theme?: Theme }>(() => ({ key, theme: readTheme(key) }));
  const [pending, setPending] = useState<{ key: string; theme: Theme }>();
  const [systemTheme, setSystemTheme] = useState<Theme>(getSystemTheme);
  const savedTheme = readTheme(key) ?? (local.key === key ? local.theme : undefined);
  const fallback = useLegacyDemoTheme ? readTheme(browserThemeKey) : undefined;
  const pendingTheme = pending?.key === key ? pending.theme : undefined;
  const theme = pendingTheme ?? remoteTheme ?? savedTheme ?? fallback ?? systemTheme;

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.storageArea === window.localStorage && (event.key === key || event.key === null)) {
        setLocal({ key, theme: readTheme(key) });
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    function sync(event: MediaQueryListEvent) {
      setSystemTheme(event.matches ? 'dark' : 'light');
    }
    setSystemTheme(media.matches ? 'dark' : 'light');
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#111c16' : '#f8faf5');
    if (remoteTheme || savedTheme || fallback) {
      // Keep the pre-render theme script in sync with the explicit preference.
      writeTheme(browserThemeKey, theme);
      if (accountKey) writeTheme(accountKey, theme);
    }
  }, [accountKey, fallback, remoteTheme, savedTheme, theme]);

  async function toggleTheme() {
    if (pendingTheme) return;
    const next = theme === 'dark' ? 'light' : 'dark';
    if (saveRemoteTheme) {
      setPending({ key, theme: next });
      try {
        const error = await saveRemoteTheme(next);
        if (error) return error;
      } catch {
        return 'Não foi possível guardar o tema. Tenta novamente.';
      } finally {
        setPending(undefined);
      }
    }
    writeTheme(browserThemeKey, next);
    writeTheme(key, next);
    setLocal({ key, theme: next });
  }

  return { theme, toggleTheme, themePending: !!pendingTheme };
}
