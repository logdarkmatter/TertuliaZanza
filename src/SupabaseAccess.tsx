import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { AccountAccess } from './AccountAccess';
import type { AccountPasswordInput, AccountProfile, AccountProfileInput, AccountRegistrationInput } from './accounts';
import { normalizedEmail } from './accounts';
import { getAccessDestination } from './share';
import {
  changeSupabasePassword, getAuthErrorMessage, readSupabaseProfile, registerSupabaseAccount, saveSupabaseProfile,
} from './supabase';
import type { AccountClient } from './supabase';

export type SignedInAccount = {
  profile: AccountProfile;
  client: AccountClient;
  storageKey: string;
  onSave: (input: AccountProfileInput) => Promise<string | undefined | { notice: string }>;
  onChangePassword: (input: AccountPasswordInput) => Promise<string | undefined>;
  onLogout: () => void;
};

type AccessRoute = { mode?: 'login' | 'register'; next?: string };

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
  const [authReturn] = useState(() => {
    if (new URLSearchParams(window.location.search).get('auth') !== 'confirm') return undefined;
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    return { emailChangePending: fragment.has('message') && !fragment.has('error') && !fragment.has('access_token') };
  });
  const [authReturnResult, setAuthReturnResult] = useState<{ error: boolean }>();
  const [authReturnHandled, setAuthReturnHandled] = useState(false);
  const signupKey = `tertulia:signup-destination:${project}`;
  const userId = user?.id;

  useEffect(() => {
    function onNavigate() {
      setRoute(readAccessRoute());
      setAccessNotice(undefined);
    }
    window.addEventListener('hashchange', onNavigate);
    return () => window.removeEventListener('hashchange', onNavigate);
  }, [readAccessRoute]);

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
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
    if (!authReturn || authReturnHandled || !authReturnResult || user === undefined) return;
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
    if (!userId) return;
    const request = new AbortController();
    void readSupabaseProfile(client, { id: userId }, request.signal).then((profile) => {
      if (!request.signal.aborted) setProfileResult({ id: userId, profile });
    }).catch(() => {
      if (!request.signal.aborted) setProfileResult({ id: userId, error: 'Não foi possível carregar o teu perfil.' });
    });
    return () => request.abort();
  }, [client, tryAgain, userId]);

  useEffect(() => {
    if (user && route.mode && (!authReturn || authReturnHandled)) {
      window.location.replace(route.next ?? '#/profile');
    }
  }, [authReturn, authReturnHandled, route, user]);

  async function signIn(email: string, password: string) {
    try {
      const { error } = await client.auth.signInWithPassword({ email: normalizedEmail(email), password });
      if (error) return getAuthErrorMessage(error, 'Não foi possível iniciar sessão. Tenta novamente.');
      window.location.replace(route.next ?? '#/profile');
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

  if (user === undefined || (authReturn && !authReturnHandled)) {
    return <AccountStatus title="A carregar a sessão…" />;
  }

  if (!user) {
    const mode = route.mode ?? 'login';
    return (
      <>
        <AccountAccess key={mode} isDemo={false} mode={mode} onLogin={signIn} onRegister={signUp}
          loginHref={accessLink('login', route.next)} registerHref={accessLink('register', route.next)} />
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
  };

  return <>{renderApp(account)}{notice}</>;
}
