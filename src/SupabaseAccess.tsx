import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { AccountAccess } from './AccountAccess';
import type { AccountPasswordInput, AccountProfile, AccountProfileInput, AccountRegistrationInput } from './accounts';
import { normalizedEmail } from './accounts';
import { PublicHelpPage } from './HelpPage';
import { PublicLegalPage } from './LegalPage';
import { PasswordRecovery } from './PasswordRecovery';
import { validatePasswordStrength } from './passwords';
import { getAccessDestination, getHelpHref } from './share';
import {
  changeSupabasePassword, deleteSupabaseAccount, getAuthErrorMessage, readSupabaseProfile, registerSupabaseAccount, saveSupabaseProfile,
} from './supabase';
import type { AccountClient } from './supabase';
import { parseTheme } from './theme';
import type { Theme } from './theme';

export type SignedInAccount = {
  profile: AccountProfile;
  client: AccountClient;
  storageKey: string;
  theme?: Theme;
  onSaveTheme: (theme: Theme) => Promise<string | undefined>;
  onSave: (input: AccountProfileInput) => Promise<string | undefined | { notice: string }>;
  onChangePassword: (input: AccountPasswordInput) => Promise<string | undefined>;
  onLogout: () => void;
  onDeleteAccount: () => Promise<string | undefined>;
};

type AccessRoute = { mode?: 'login' | 'register'; help: boolean; legal?: 'privacy' | 'terms'; next?: string };
const recoveryEnabled = import.meta.env.VITE_PASSWORD_RECOVERY_ENABLED !== 'false';

export function AccountStatus({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="account-access">
      <div className="account-access__layout">
        <div className="account-access__card">
          <div className="account-access__heading">
            <h1>{title}</h1>
            {children}
          </div>
        </div>
      </div>
    </main>
  );
}

function saveSignupDestination(key: string, userId: string, next?: string) {
  try {
    if (next) window.sessionStorage.setItem(key, JSON.stringify({ userId, next }));
    else window.sessionStorage.removeItem(key);
  } catch { /* The confirmation can always return to the profile. */ }
}

function consumeSignupDestination(key: string, userId: string) {
  try {
    const saved = window.sessionStorage.getItem(key);
    window.sessionStorage.removeItem(key);
    if (saved) {
      const { userId: owner, next } = JSON.parse(saved);
      if (userId === owner && typeof next === 'string') return getAccessDestination(next);
    }
  } catch { /* The confirmation can always return to the profile. */ }
}

export function SupabaseAccess({ client, project, readAccessRoute, accessLink, renderApp }: {
  client: AccountClient;
  project: string;
  readAccessRoute: () => AccessRoute;
  accessLink: (mode: 'login' | 'register', next?: string) => string;
  renderApp: (account: SignedInAccount) => ReactNode;
}) {
  const [route, setRoute] = useState(readAccessRoute);
  const [user, setUser] = useState<User | null>();
  const [profileResult, setProfileResult] = useState<{ id: string; profile: AccountProfile } | { id: string; error: string }>();
  const [tryAgain, setTryAgain] = useState(0);
  const [accessNotice, setAccessNotice] = useState<{ text: string; error?: boolean }>();
  const [requestRecovery, setRequestRecovery] = useState(false);
  const [recoverySessionId, setRecoverySessionId] = useState<string>();
  const [authReturn] = useState(() => {
    const callback = new URLSearchParams(window.location.search).get('auth');
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (callback === 'recovery') {
      return {
        kind: 'recovery' as const,
        hasRecoveryTokens: fragment.get('type') === 'recovery' && fragment.has('access_token') && fragment.has('refresh_token'),
      };
    }
    if (callback === 'confirm') {
      return {
        kind: 'confirm' as const,
        emailChangePending: fragment.has('message') && !fragment.has('error') && !fragment.has('access_token'),
      };
    }
    return undefined;
  });
  const [authReturnResult, setAuthReturnResult] = useState<{ error: boolean }>();
  const [authReturnHandled, setAuthReturnHandled] = useState(false);
  const signupKey = `tertulia:signup-destination:${project}`;
  const userId = user?.id;
  const returningFromRecovery = authReturn?.kind === 'recovery' && !authReturnHandled;
  const recoveryUser = authReturn?.kind === 'recovery' && authReturnResult?.error === false && user
    && (recoverySessionId === user.id || authReturn.hasRecoveryTokens) ? user : undefined;

  useEffect(() => {
    function onNavigate() {
      setRoute(readAccessRoute());
      setAccessNotice(undefined);
      setRequestRecovery(false);
    }
    window.addEventListener('hashchange', onNavigate);
    return () => window.removeEventListener('hashchange', onNavigate);
  }, [readAccessRoute]);

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null);
      if (event === 'PASSWORD_RECOVERY') setRecoverySessionId(session?.user.id);
      if (!session) setProfileResult(undefined);
    });
    let active = true;
    if (authReturn) {
      void client.auth.initialize().then(({ error }) => {
        if (active) setAuthReturnResult({ error: !!error });
      });
    }
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [authReturn, client]);

  useEffect(() => {
    if (authReturn?.kind !== 'confirm' || authReturnHandled || !authReturnResult || user === undefined) return;
    const destination = user && !authReturnResult.error && !authReturn.emailChangePending
      ? consumeSignupDestination(signupKey, user.id) ?? '#/profile'
      : user ? '#/profile' : '#/login';
    const cleanUrl = new URL(import.meta.env.BASE_URL, window.location.origin);
    cleanUrl.hash = destination;
    window.history.replaceState(window.history.state, '', cleanUrl);
    setRoute(readAccessRoute());
    setAuthReturnHandled(true);
    if (authReturn.emailChangePending && !authReturnResult.error) {
      setAccessNotice({ text: 'Confirma a alteração na outra caixa de correio para concluíres a mudança de e-mail.' });
    } else if (authReturnResult.error || !user) {
      setAccessNotice({ text: 'O link de confirmação não pôde ser concluído. Confirma se usaste o link mais recente.', error: true });
    }
  }, [authReturn, authReturnHandled, authReturnResult, readAccessRoute, signupKey, user]);

  useEffect(() => {
    if (!userId || returningFromRecovery) return;
    const request = new AbortController();
    void readSupabaseProfile(client, { id: userId }, request.signal).then((profile) => {
      if (!request.signal.aborted) setProfileResult({ id: userId, profile });
    }).catch(() => {
      if (!request.signal.aborted) setProfileResult({ id: userId, error: 'Não foi possível carregar o teu perfil.' });
    });
    return () => request.abort();
  }, [client, returningFromRecovery, tryAgain, userId]);

  useEffect(() => {
    if (user && route.mode && (!authReturn || authReturnHandled)) {
      window.location.replace(route.next ?? (route.mode === 'login' ? '#/' : '#/profile'));
    }
  }, [authReturn, authReturnHandled, route, user]);

  async function signIn(email: string, password: string) {
    try {
      const { error } = await client.auth.signInWithPassword({ email: normalizedEmail(email), password });
      if (error) return getAuthErrorMessage(error, 'Não foi possível iniciar sessão. Tenta novamente.');
      window.location.replace(route.next ?? '#/');
    } catch {
      return 'Não foi possível iniciar sessão. Tenta novamente.';
    }
  }

  async function signUp(input: AccountRegistrationInput) {
    try {
      const { user: createdUser, session } = await registerSupabaseAccount(client, input);
      if (session) {
        window.location.replace(route.next ?? '#/profile');
        return;
      }
      if (createdUser) saveSignupDestination(signupKey, createdUser.id, route.next);
      return { notice: 'Verifica a caixa de entrada e segue o link para confirmares a tua conta.' };
    } catch (error) {
      return error instanceof Error ? error.message : 'Não foi possível criar a conta. Tenta novamente.';
    }
  }

  async function sendPasswordRecovery(email: string) {
    const redirect = new URL(import.meta.env.BASE_URL, window.location.origin);
    redirect.searchParams.set('auth', 'recovery');
    const { error } = await client.auth.resetPasswordForEmail(normalizedEmail(email), { redirectTo: redirect.href });
    if (error && error.code !== 'user_not_found') {
      return getAuthErrorMessage(error, 'Não foi possível pedir a recuperação. Tenta novamente.');
    }
  }

  function finishPasswordRecovery(destination: '#/profile' | '#/login') {
    const cleanUrl = new URL(import.meta.env.BASE_URL, window.location.origin);
    cleanUrl.hash = destination;
    window.history.replaceState(window.history.state, '', cleanUrl);
    setRoute(readAccessRoute());
    setAuthReturnHandled(true);
  }

  async function resetPassword(password: string) {
    if (!recoveryEnabled || !recoveryUser) return 'Pede um novo link de recuperação.';
    const validationError = validatePasswordStrength(password);
    if (validationError) return validationError;
    const { data, error: sessionError } = await client.auth.getSession();
    if (sessionError || data.session?.user.id !== recoveryUser.id) return 'Pede um novo link de recuperação.';
    const { error } = await client.auth.updateUser({ password });
    if (error) return getAuthErrorMessage(error, 'Não foi possível guardar a palavra-passe.');
    finishPasswordRecovery('#/profile');
    setAccessNotice({ text: 'Palavra-passe atualizada.' });
  }

  async function cancelPasswordRecovery() {
    try {
      if (recoveryUser) {
        const { error } = await client.auth.signOut({ scope: 'local' });
        if (error) throw error;
      }
      finishPasswordRecovery(user && !recoveryUser ? '#/profile' : '#/login');
    } catch {
      setAccessNotice({ text: 'Não foi possível terminar sessão. Tenta novamente.', error: true });
    }
  }

  async function signOut() {
    try {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw error;
      setProfileResult(undefined);
      window.location.replace('#/login');
    } catch {
      setAccessNotice({ text: 'Não foi possível terminar sessão. Tenta novamente.', error: true });
    }
  }

  const notice = accessNotice && <p className={`toast${accessNotice.error ? ' toast--error' : ''}`}
    role={accessNotice.error ? 'alert' : 'status'}>{accessNotice.text}</p>;

  if (user === undefined || (authReturn && !authReturnHandled && (!returningFromRecovery || !authReturnResult))) {
    return <AccountStatus title="A carregar a sessão…" />;
  }

  if (returningFromRecovery) {
    const onBack = () => void cancelPasswordRecovery();
    return (
      <>
        {recoveryEnabled && recoveryUser
          ? <PasswordRecovery stage="reset" onSubmit={resetPassword} onBack={onBack} />
          : <PasswordRecovery stage={recoveryEnabled ? 'invalid' : 'unavailable'} onBack={onBack} />}
        {notice}
      </>
    );
  }

  if (!user) {
    if (route.help) return <PublicHelpPage loginHref={accessLink('login', route.next)} registerHref={accessLink('register', route.next)} />;
    if (route.legal) {
      return <PublicLegalPage document={route.legal} loginHref={accessLink('login')} registerHref={accessLink('register')} />;
    }
    if (requestRecovery) {
      const onBack = () => setRequestRecovery(false);
      return recoveryEnabled
        ? <PasswordRecovery stage="request" onSubmit={sendPasswordRecovery} onBack={onBack} />
        : <PasswordRecovery stage="unavailable" onBack={onBack} />;
    }
    const mode = route.mode ?? 'login';
    return (
      <>
        <AccountAccess key={mode} isDemo={false} mode={mode} onLogin={signIn} onRegister={signUp}
          onForgotPassword={() => setRequestRecovery(true)}
          loginHref={accessLink('login', route.next)} registerHref={accessLink('register', route.next)} helpHref={getHelpHref(route.next)} />
        {notice}
      </>
    );
  }

  if (!profileResult || profileResult.id !== user.id || route.mode) {
    return <AccountStatus title="A carregar o teu perfil…" />;
  }

  if ('error' in profileResult) {
    return (
      <AccountStatus title="Perfil indisponível">
        <p role="alert">{profileResult.error}</p>
        <div className="account-profile__links">
          <button type="button" className="button button--primary" onClick={() => {
            setProfileResult(undefined);
            setTryAgain((previous) => previous + 1);
          }}>Tentar novamente</button>
          <button type="button" className="button button--quiet" onClick={signOut}>Terminar sessão</button>
        </div>
        {notice}
      </AccountStatus>
    );
  }

  const profile = { ...profileResult.profile, email: user.email };
  const account: SignedInAccount = {
    profile,
    client,
    storageKey: `tertulia:prototype:v1:supabase:${project}:${user.id}`,
    theme: parseTheme(user.user_metadata.tz_theme),
    onSaveTheme: async (theme) => {
      try {
        const { data, error: sessionError } = await client.auth.getSession();
        if (sessionError || data.session?.user.id !== user.id) return 'Volta a iniciar sessão para guardares o tema.';
        const { error } = await client.auth.updateUser({ data: { tz_theme: theme } });
        if (error) return 'Não foi possível guardar o tema. Tenta novamente.';
      } catch {
        return 'Não foi possível guardar o tema. Tenta novamente.';
      }
    },
    onSave: async (input) => {
      try {
        return await saveSupabaseProfile(client, profile, input, (saved) => {
          setProfileResult((current) => current?.id === saved.id ? { id: saved.id, profile: saved } : current);
        });
      } catch (error) {
        return error instanceof Error ? error.message : 'Não foi possível guardar o perfil.';
      }
    },
    onChangePassword: async (input) => {
      try {
        return await changeSupabasePassword(client, user.id, input);
      } catch {
        return 'Não foi possível alterar a palavra-passe.';
      }
    },
    onLogout: signOut,
    onDeleteAccount: async () => {
      const error = await deleteSupabaseAccount(client);
      if (error) return error;
      setAccessNotice({ text: 'Conta eliminada. Os teus dados pessoais foram removidos.' });
      setProfileResult(undefined);
      const cleanUrl = new URL(import.meta.env.BASE_URL, window.location.origin);
      cleanUrl.hash = '#/login';
      window.history.replaceState(window.history.state, '', cleanUrl);
      try { await client.auth.signOut({ scope: 'local' }); } catch { /* The account is already blocked on the server. */ }
      return undefined;
    },
  };

  return <>{renderApp(account)}{notice}</>;
}
