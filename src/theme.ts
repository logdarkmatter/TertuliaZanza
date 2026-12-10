import { useEffect, useLayoutEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

const browserThemeKey = 'tertulia:theme';

export function parseTheme(value: unknown): Theme | undefined {
  return value === 'light' || value === 'dark' ? value : undefined;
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
  const savedTheme = readTheme(key) ?? (local.key === key ? local.theme : undefined);
  const fallback = useLegacyDemoTheme ? readTheme(browserThemeKey) : undefined;
  const pendingTheme = pending?.key === key ? pending.theme : undefined;
  const theme = pendingTheme ?? remoteTheme ?? savedTheme ?? fallback ?? 'light';

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.storageArea === window.localStorage && (event.key === key || event.key === null)) {
        setLocal({ key, theme: readTheme(key) });
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#111c16' : '#f8faf5');
    writeTheme(browserThemeKey, theme);
    if (accountKey && !pendingTheme) writeTheme(accountKey, theme);
  }, [accountKey, pendingTheme, theme]);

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
    writeTheme(key, next);
    setLocal({ key, theme: next });
  }

  return { theme, toggleTheme, themePending: !!pendingTheme };
}
