import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, LockKeyhole, UserMinus, Users } from 'lucide-react';
import { getGroupLeaderId } from './domain';
import type { Group, Model, Person } from './domain';
import { GroupConfirmationDialog } from './GroupDialogs';
import { PersonAvatar } from './ProfileAvatar';
import type { AccountClient } from './supabase';
import './governance.css';

type Expulsion = {
  id: string;
  memberId: string;
  memberName: string;
  model: Model;
  status: 'open' | 'expelled' | 'rejected' | 'cancelled';
  closesAt?: string;
  decidedAt?: string;
  canVote?: boolean;
  hasVoted?: boolean;
  yes?: number;
  no?: number;
};

export type GroupExpulsionsState = { memberCount: number; mode?: 'direct' | 'vote'; requests: Expulsion[] };

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

const rules: Record<Model, string> = {
  presidential: 'A expulsão precisa da aprovação do presidente titular e da maioria do Conselho Zanza elegível.',
  monarchy: 'Só o rei em funções pode expulsar membros.',
  assembly: 'A expulsão precisa de mais de metade dos votos expressos pelos membros elegíveis.',
};

function ExpulsionBallot({ entry, busy, onVote }: { entry: Expulsion; busy: boolean; onVote: (approved: boolean) => void }) {
  const [choice, setChoice] = useState<boolean>();
  return (
    <article className="gv-card gv-card--ballot gv-notice-target" id={`expulsion-${entry.id}`} tabIndex={-1}>
      <div className="gv-card__heading">
        <h3>{entry.memberName}</h3>
        {entry.closesAt && <p>Até <time dateTime={entry.closesAt}>{dateFormat.format(new Date(entry.closesAt))}</time> (Lisboa)</p>}
      </div>
      {entry.hasVoted ? <p className="gv-message" role="status"><CheckCircle2 size={18} aria-hidden="true" /> Voto registado</p> :
        entry.canVote ? <form className="gv-form" onSubmit={(event) => {
          event.preventDefault();
          if (choice !== undefined && !busy) onVote(choice);
        }}>
          <fieldset className="gv-choices" disabled={busy}>
            <legend>Aprovas a expulsão?</legend>
            <div className="gv-candidates">
              <label className="gv-choice"><input type="radio" name={entry.id} required checked={choice === true}
                onChange={() => setChoice(true)} /> Sim</label>
              <label className="gv-choice"><input type="radio" name={entry.id} required checked={choice === false}
                onChange={() => setChoice(false)} /> Não</label>
            </div>
          </fieldset>
          <button type="submit" className="button button--primary gv-action" disabled={choice === undefined || busy}>
            <LockKeyhole size={16} aria-hidden="true" /> Registar voto
          </button>
        </form> : <p className="gv-muted">Podes acompanhar o resultado quando a votação terminar.</p>}
    </article>
  );
}

export function GroupMembersPanel({ group, actor, client, refreshGroups, noticeId }: {
  group: Group; actor: Person; client?: AccountClient; refreshGroups: () => Promise<void>; noticeId?: string;
}) {
  const [state, setState] = useState<GroupExpulsionsState>();
  const [loadError, setLoadError] = useState(false);
  const [writeError, setWriteError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const groupId = group.id;
  const memberCount = group.members.length;
  const open = state?.requests.filter(({ status }) => status === 'open') ?? [];
  const closed = state?.requests.filter(({ status }) => status !== 'open') ?? [];
  const linkedStatus = state?.requests.find(({ id }) => id === noticeId)?.status;
  const linkedMember = group.members.some(({ id }) => id === noticeId);
  const deadline = Math.min(...open.map(({ closesAt }) => closesAt ? Date.parse(closesAt) : Infinity));
  const leaderId = getGroupLeaderId(group);
  const candidates = group.members.filter(({ id }) => id !== actor.id && id !== leaderId &&
    !open.some(({ memberId }) => memberId === id));
  const selected = candidates.find(({ id }) => id === selectedId);

  const refresh = useCallback(async () => {
    if (!client) return;
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    try {
      const { data, error } = await client.rpc('tz_group_expulsions', { p_group_id: groupId }).abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (error) {
        if (error.code === '42501') await refreshGroups();
        throw error;
      }
      if (!data || data.memberCount !== memberCount) await refreshGroups();
      if (!request.signal.aborted) {
        setState(data ?? undefined);
        setLoadError(false);
      }
    } catch {
      if (!request.signal.aborted) setLoadError(true);
    } finally {
      if (active.current === request) active.current = null;
    }
  }, [client, groupId, memberCount, refreshGroups]);

  useEffect(() => {
    if (!client) return;
    function check() {
      if (!active.current && document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    const interval = window.setInterval(check, 15_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      active.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [client, refresh]);

  useEffect(() => {
    const delay = deadline - Date.now();
    if (!Number.isFinite(delay) || delay < 0 || delay > 2_147_483_000) return;
    const timer = window.setTimeout(() => void refresh(), delay + 250);
    return () => window.clearTimeout(timer);
  }, [deadline, refresh]);

  useEffect(() => {
    if (!noticeId || (!linkedStatus && !linkedMember)) return;
    if (linkedMember) {
      window.location.replace(`#/groups/${groupId}?${new URLSearchParams({ notice: noticeId })}`);
      return;
    }
    const linked = document.getElementById(`expulsion-${noticeId}`);
    linked?.focus({ preventScroll: true });
    linked?.scrollIntoView({ block: 'nearest' });
  }, [groupId, noticeId, linkedStatus, linkedMember]);

  async function write(action: PromiseLike<{ error: { code?: string; message: string } | null }>) {
    if (busy) return 'Já há uma alteração a ser guardada.';
    setBusy(true);
    setWriteError('');
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { error } = await action;
      await refresh();
      return error ? ['22023', '42501'].includes(error.code ?? '') ? error.message : fallback : undefined;
    } catch {
      return fallback;
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (!client || !selected) return 'Este membro já não está disponível.';
    const failure = await write(client.rpc('tz_start_group_expulsion', { p_group_id: groupId, p_member_id: selected.id }));
    if (!failure) {
      setSelectedId('');
      setConfirming(false);
    }
    return failure;
  }

  async function vote(id: string, approved: boolean) {
    if (!client) return;
    const result = await write(client.rpc('tz_vote_group_expulsion', {
      p_group_id: groupId, p_expulsion_id: id, p_approved: approved,
    }));
    if (result) setWriteError(result);
  }

  const direct = state?.mode === 'direct';
  return (
    <section className="gv-panel" aria-labelledby="group-members-heading">
      <header className="gv-heading"><Users size={24} aria-hidden="true" />
        <h2 id="group-members-heading">Membros</h2>
      </header>
      {group.roles.length > 0 && <section className="gv-card gv-card__heading" aria-label="Cargos atuais">
        <h3>Cargos atuais</h3>
        <dl className="gv-stat-list">
          {group.roles.map((role, index) => {
            const holder = group.members.find(({ id }) => id === role.personId);
            return <div key={role.id ?? index}><dt>{role.title}</dt><dd className="gv-office-holder">
              {holder ? <><PersonAvatar person={holder} /><span>{holder.name}</span></> : 'Por preencher'}
            </dd></div>;
          })}
        </dl>
      </section>}
      <section className="gv-list" aria-labelledby="group-expulsions-heading">
        <div className="gv-card__heading"><h3 id="group-expulsions-heading">Expulsões</h3><p className="gv-muted">{rules[group.model]}</p></div>
        {!client && <p className="gv-card gv-muted">A gestão de expulsões está disponível nos grupos partilhados com sessão iniciada.</p>}
        {client && !state && !loadError && <p role="status">A carregar as opções de gestão…</p>}
        {loadError && <div className="gv-card"><p role="alert">Não foi possível carregar as expulsões.</p>
          <button type="button" className="button button--quiet" onClick={() => void refresh()}>Tentar novamente</button></div>}
        {state?.mode && candidates.length > 0 && <form className="gv-card gv-form" onSubmit={(event) => {
          event.preventDefault();
          if (selected) setConfirming(true);
        }}>
          <h3>{direct ? 'Expulsar membro' : 'Propor expulsão'}</h3>
          <label className="gv-field gv-deadline-field"><span>Membro</span>
            <select value={selected?.id ?? ''} disabled={busy} required onChange={(event) => setSelectedId(event.target.value)}>
              <option value="">Escolher membro</option>
              {candidates.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}
            </select>
          </label>
          <button type="submit" className="button button--primary gv-action" disabled={!selected || busy}>
            <UserMinus size={17} aria-hidden="true" /> {direct ? 'Expulsar membro' : 'Abrir votação de expulsão'}
          </button>
        </form>}
        {confirming && selected && <GroupConfirmationDialog
          title={direct ? 'Expulsar membro' : 'Propor expulsão'}
          description={direct ? `«${selected.name}» sai do grupo e deixa de poder voltar a entrar com esta conta.`
            : `Vais abrir uma votação de 24 horas sobre a expulsão de «${selected.name}». Se for aprovada, a pessoa perde o acesso ao grupo.`}
          confirmLabel={direct ? 'Confirmar expulsão' : 'Confirmar abertura'} pendingMessage="A guardar…"
          failureMessage="Não foi possível guardar a decisão. Tenta novamente." icon={<UserMinus size={22} />}
          onClose={() => setConfirming(false)} onConfirm={start} />}
        {writeError && <p className="gv-error" role="alert">{writeError}</p>}
        {open.length > 0 && <section className="gv-list" aria-label="Votações de expulsão">
          <h3>Votações de expulsão</h3>
          {open.map((entry) => <ExpulsionBallot key={entry.id} entry={entry} busy={busy} onVote={(approved) => void vote(entry.id, approved)} />)}
        </section>}
        {closed.length > 0 && <section className="gv-list" aria-label="Histórico de expulsões">
          <h3>Histórico de expulsões</h3>
          <dl className="gv-card gv-stat-list">
            {closed.map((entry) => <div key={entry.id} id={`expulsion-${entry.id}`} tabIndex={-1} className="gv-notice-target"><dt>{entry.memberName}</dt>
              <dd>{entry.status === 'expelled' ? 'Expulsão aprovada' : entry.status === 'cancelled' ? 'Votação cancelada' : 'Expulsão rejeitada'}
                {entry.yes !== undefined && <span> · {entry.yes} Sim · {entry.no ?? 0} Não{entry.model === 'presidential' ? ' no Conselho' : ''}</span>}
                {entry.decidedAt && <> · <time dateTime={entry.decidedAt}>{dateFormat.format(new Date(entry.decidedAt))}</time></>}
              </dd>
            </div>)}
          </dl>
        </section>}
      </section>
    </section>
  );
}
