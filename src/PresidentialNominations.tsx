import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { FieldError, FieldLabel } from './AccountFields';
import type { GroupInput } from './domain';
import { CreateGroupDialog, GroupConfirmationDialog } from './GroupDialogs';
import { getShareUrl } from './share';
import type { AccountClient, PresidentialDraft, PresidentialInvite } from './supabase';
import './nominations.css';

type RequestError = { code?: string; message: string } | null;

export function nominationError(error: RequestError, fallback: string) {
  return error?.code === '22023' || error?.code === '42501' ? error.message : fallback;
}

function DraftCard({ client, draft, reload, onActivated }: {
  client: AccountClient;
  draft: PresidentialDraft;
  reload: () => void;
  onActivated: (id: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [replacementError, setReplacementError] = useState('');
  const [linkFeedback, setLinkFeedback] = useState<'copied' | 'manual'>();
  const [replacing, setReplacing] = useState(false);
  const [editing, setEditing] = useState<GroupInput>();
  const [deleting, setDeleting] = useState(false);
  const inputId = useId();
  const codeInput = useRef<HTMLInputElement>(null);
  const link = getShareUrl(`/presidency?${new URLSearchParams({ token: draft.token })}`);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setLinkFeedback('copied');
    } catch {
      setLinkFeedback('manual');
    }
  }

  async function replaceInvite() {
    if (pending) return;
    setPending(true);
    setReplacementError('');
    try {
      const { error: serverError } = await client.rpc('tz_replace_presidential_invite', { p_draft_id: draft.id, p_token: draft.token });
      if (serverError) setReplacementError(nominationError(serverError, 'Não foi possível gerar outro convite.'));
      else reload();
    } catch {
      setReplacementError('Não foi possível gerar outro convite.');
    } finally {
      setPending(false);
      setReplacing(false);
    }
  }

  async function openEdit() {
    if (pending) return;
    setPending(true);
    setReplacementError('');
    try {
      const { data, error: serverError } = await client.rpc('tz_read_presidential_draft', {
        p_draft_id: draft.id, p_token: draft.token,
      });
      if (data) setEditing(data);
      else setReplacementError(nominationError(serverError, 'Não foi possível abrir o rascunho.'));
    } catch {
      setReplacementError('Não foi possível abrir o rascunho.');
    } finally {
      setPending(false);
    }
  }

  async function saveDraft(input: GroupInput) {
    const { error: serverError } = await client.rpc('tz_edit_presidential_draft', {
      p_draft_id: draft.id, p_token: draft.token, p_input: input,
    });
    if (serverError) return nominationError(serverError, 'Não foi possível guardar as alterações.');
    setEditing(undefined);
    reload();
  }

  async function deleteDraft() {
    const { error: serverError } = await client.rpc('tz_delete_presidential_draft', {
      p_draft_id: draft.id, p_token: draft.token,
    });
    if (serverError) return nominationError(serverError, 'Não foi possível apagar o rascunho.');
    reload();
  }

  async function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!/^[0-9a-f]{8}$/i.test(code.trim())) {
      setError('Introduz o código de 8 caracteres que a pessoa convidada recebeu.');
      codeInput.current?.focus();
      return;
    }
    setPending(true);
    setError('');
    try {
      const { data, error: serverError } = await client.rpc('tz_confirm_first_president', {
        p_draft_id: draft.id, p_token: draft.token, p_verification_code: code,
      });
      if (serverError || !data) setError(nominationError(serverError, 'Não foi possível ativar o grupo.'));
      else await onActivated(data);
    } catch {
      setError('Não foi possível ativar o grupo.');
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="activity-card nomination-card">
      <h2>{draft.name}</h2>
      {draft.status === 'pending' && <p>À espera que a pessoa convidada aceite a presidência.</p>}
      {draft.status === 'declined' && <p>O convite foi recusado ou a conta deixou de estar disponível. Podes gerar outro link.</p>}
      {draft.status === 'accepted' && (
        <form className="account-form" onSubmit={(event) => void activate(event)} noValidate>
          <p><strong>{draft.nomineeName}</strong> aceitou. Pede à pessoa que convidaste o código mostrado na página do convite.</p>
          <div className="account-form__field">
            <FieldLabel htmlFor={inputId} required>Código de confirmação</FieldLabel>
            <input id={inputId} ref={codeInput} value={code} required autoComplete="off" autoCapitalize="characters" spellCheck={false}
              maxLength={8} disabled={pending || replacing} aria-invalid={error && !replacing ? true : undefined}
              aria-describedby={error && !replacing ? `${inputId}-error` : undefined}
              onChange={(event) => { setCode(event.target.value); setError(''); }} />
            <FieldError id={`${inputId}-error`} error={replacing ? undefined : error} />
          </div>
          <div className="activity-actions">
            <button type="submit" className="button button--primary" disabled={pending || replacing}>Confirmar presidente e ativar grupo</button>
          </div>
        </form>
      )}
      {!replacing && (
        <div className="activity-actions">
          {draft.status === 'pending' && <button type="button" className="button button--primary" onClick={() => void copyLink()}>Copiar link de nomeação</button>}
          <button type="button" className="button button--quiet" disabled={pending} onClick={() => { setReplacing(true); setReplacementError(''); }}>
            Gerar novo convite
          </button>
          <button type="button" className="button button--quiet" disabled={pending} onClick={() => void openEdit()}>Editar rascunho</button>
          <button type="button" className="button activity-danger" disabled={pending} onClick={() => setDeleting(true)}>Apagar rascunho</button>
        </div>
      )}
      {replacing && (
        <>
          <p>O link atual deixa de funcionar, mesmo que a pessoa já tenha aceitado.</p>
          <div className="activity-actions">
            <button type="button" className="button button--primary" disabled={pending} onClick={() => void replaceInvite()}>Confirmar novo convite</button>
            <button type="button" className="button button--quiet" disabled={pending} onClick={() => setReplacing(false)}>Cancelar</button>
          </div>
        </>
      )}
      {replacementError && <p className="activity-error" role="alert">{replacementError}</p>}
      {draft.status === 'pending' && linkFeedback === 'copied' && <p role="status">Link copiado.</p>}
      {draft.status === 'pending' && linkFeedback === 'manual' && (
        <label className="activity-event-form">Link de nomeação
          <input value={link} readOnly onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
      {editing && <CreateGroupDialog initialDraft={editing} client={client} onClose={() => setEditing(undefined)} onSubmit={saveDraft} />}
      {deleting && <GroupConfirmationDialog title="Apagar rascunho"
        description={`O rascunho «${draft.name}» será apagado e o link de nomeação deixa de funcionar.`}
        confirmLabel="Confirmar eliminação" pendingMessage="A apagar o rascunho…"
        failureMessage="Não foi possível apagar o rascunho. Tenta novamente." icon={<Trash2 size={22} />}
        onClose={() => setDeleting(false)} onConfirm={deleteDraft} />}
    </article>
  );
}

export function PresidentialDrafts({ client, onActivated }: { client: AccountClient; onActivated: (id: string) => Promise<void> }) {
  const [drafts, setDrafts] = useState<PresidentialDraft[]>();
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const active = new AbortController();
    request.current = active;
    try {
      const { data, error: serverError } = await client.rpc('tz_presidential_drafts').abortSignal(active.signal);
      if (active.signal.aborted) return;
      if (serverError || !data) throw serverError;
      setDrafts(data);
      setError('');
    } catch {
      if (!active.signal.aborted) setError('Não foi possível carregar os rascunhos. Tenta novamente.');
    }
  }, [client]);

  useEffect(() => {
    const reload = () => void refresh();
    reload();
    window.addEventListener('focus', reload);
    return () => {
      request.current?.abort();
      window.removeEventListener('focus', reload);
    };
  }, [refresh]);

  return (
    <section className="nomination-panel" aria-labelledby="drafts-title">
      <div className="section-heading">
        <h1 id="drafts-title">Rascunhos</h1>
        <button type="button" className="button button--quiet" onClick={() => void refresh()}>Atualizar rascunhos</button>
      </div>
      {error && <p className="activity-error" role="alert">{error}</p>}
      {!error && !drafts && <p role="status">A carregar os rascunhos…</p>}
      {drafts?.length === 0 && <p className="activity-card">Ainda não tens rascunhos presidenciais.</p>}
      {drafts?.map((draft) => <DraftCard key={draft.token} {...{ client, draft, onActivated }} reload={() => void refresh()} />)}
    </section>
  );
}

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function PresidentialInvitation({ client, token }: { client?: AccountClient; token: string }) {
  const [invite, setInvite] = useState<PresidentialInvite>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [checkCount, setCheckCount] = useState(0);
  const valid = uuidPattern.test(token);

  useEffect(() => {
    if (!client || !valid) return;
    const request = new AbortController();
    void client.rpc('tz_presidential_invite', { p_token: token }).abortSignal(request.signal).then(({ data, error: serverError }) => {
      if (request.signal.aborted) return;
      if (data) setInvite(data);
      setError(serverError || !data ? nominationError(serverError, 'Não foi possível abrir o convite.') : '');
    });
    return () => request.abort();
  }, [checkCount, client, token, valid]);

  async function respond(accept: boolean) {
    if (!client || pending) return;
    setPending(true);
    setError('');
    try {
      const { data, error: serverError } = await client.rpc('tz_presidential_invite', { p_token: token, p_accept: accept });
      if (data) setInvite(data);
      else setError(nominationError(serverError, 'Não foi possível guardar a resposta.'));
    } catch {
      setError('Não foi possível guardar a resposta.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="activity-card nomination-card">
      <h1>Convite para a presidência</h1>
      {!client && <p>Abre o convite numa conta da Tertúlia Zanza para responderes.</p>}
      {client && !valid && <p className="activity-error" role="alert">Este convite de nomeação é inválido.</p>}
      {error && <p className="activity-error" role="alert">{error}</p>}
      {valid && client && !error && !invite && <p role="status">A carregar o convite…</p>}
      {invite && <p><strong>{invite.creatorName}</strong> convidou-te para a primeira presidência de <strong>{invite.name}</strong>.</p>}
      {invite?.status === 'pending' && (
        <div className="activity-actions">
          <button type="button" className="button button--primary" disabled={pending} onClick={() => void respond(true)}>Aceitar presidência</button>
          <button type="button" className="button button--quiet" disabled={pending} onClick={() => void respond(false)}>Recusar convite</button>
        </div>
      )}
      {invite?.status === 'accepted' && (
        <>
          <p>Partilha o código <code className="nomination-code">{invite.verificationCode}</code> com quem criou o grupo para confirmar a tua nomeação.</p>
          <button type="button" className="button button--quiet" onClick={() => setCheckCount((count) => count + 1)}>Atualizar estado</button>
        </>
      )}
      {invite?.status === 'declined' && <p>Recusaste este convite.</p>}
      {invite?.status === 'activated' && invite.groupId && <a className="button button--primary" href={`#/groups/${invite.groupId}`}>Abrir o grupo</a>}
      <a className="button button--quiet" href="#/">Voltar aos grupos</a>
    </section>
  );
}
