import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckCircle2, History, LockKeyhole, UserMinus, Users, Vote } from 'lucide-react';
import { getGroupLeaderId } from './domain';
import type { Group, Model, Person } from './domain';
import { GroupConfirmationDialog } from './GroupDialogs';
import { GroupMemberDirectory } from './GroupMemberDirectory';
import { PersonAvatar } from './ProfileAvatar';
import type { AccountClient } from './supabase';
import './governance.css';
import './members.css';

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

function ExpulsionBallot({ entry, person, busy, onVote }: { entry: Expulsion; person?: Person; busy: boolean; onVote: (approved: boolean) => void }) {
  const [choice, setChoice] = useState<boolean>();
  return (
    <article className="gv-card gv-card--ballot gv-notice-target" id={`expulsion-${entry.id}`} tabIndex={-1}>
      <div className="expulsion-person">
        {person && <PersonAvatar person={person} className="avatar member-card__avatar" />}
        <div className="gv-card__heading">
          <h4>{entry.memberName}</h4>
          {entry.closesAt && <p>Até <time dateTime={entry.closesAt}>{dateFormat.format(new Date(entry.closesAt))}</time> (Lisboa)</p>}
        </div>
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

type MemberPanelProps = {
  group: Group; actor: Person; client?: AccountClient; refreshGroups: () => Promise<void>; noticeId?: string;
};

function GroupExpulsionsPanel({ group, actor, client, refreshGroups, noticeId }: MemberPanelProps) {
  const [state, setState] = useState<GroupExpulsionsState>();
  const [loadError, setLoadError] = useState(false);
  const [writeError, setWriteError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [lastDecision, setLastDecision] = useState<{ memberId: string; fromNotice?: string }>();
  const [success, setSuccess] = useState('');
  const active = useRef<AbortController | null>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const memberSelect = useRef<HTMLSelectElement>(null);
  const memberFieldId = useId();
  const groupId = group.id;
  const memberCount = group.members.length;
  const open = state?.requests.filter(({ status }) => status === 'open') ?? [];
  const closed = state?.requests.filter(({ status }) => status !== 'open') ?? [];
  const linked = lastDecision && lastDecision.fromNotice === noticeId
    ? state?.requests.find(({ memberId }) => memberId === lastDecision.memberId)
    : state?.requests.find(({ id }) => id === noticeId);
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
    if (!linked?.id) return;
    const target = document.getElementById(`expulsion-${linked.id}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [linked?.id, linked?.status]);

  useEffect(() => {
    if (formOpen && !confirming) memberSelect.current?.focus();
  }, [formOpen, confirming]);

  function cancelStart() {
    setFormOpen(false);
    setSelectedId('');
    window.requestAnimationFrame(() => startButton.current?.focus());
  }

  async function write(action: PromiseLike<{ error: { code?: string; message: string } | null }>) {
    if (busy) return 'Já há uma alteração a ser guardada.';
    setBusy(true);
    setWriteError('');
    setSuccess('');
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
      setLastDecision({ memberId: selected.id, fromNotice: noticeId });
      setSelectedId('');
      setConfirming(false);
      setFormOpen(false);
      setSuccess(direct ? 'Expulsão confirmada.' : 'Votação de expulsão aberta.');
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
  const canStart = Boolean(state?.mode && candidates.length > 0);
  return (
      <section className="expulsions-panel" aria-labelledby="group-expulsions-heading">
        <header className="members-directory__toolbar">
          <div className="gv-card__heading"><h3 id="group-expulsions-heading">Expulsões</h3><p className="gv-muted">{rules[group.model]}</p></div>
          {canStart && !formOpen && <button ref={startButton} type="button" className={`button ${direct ? 'activity-danger' : 'button--primary'}`}
            onClick={() => { setFormOpen(true); setSuccess(''); }}>
            <UserMinus size={17} aria-hidden="true" /> {direct ? 'Expulsar membro' : 'Iniciar expulsão'}
          </button>}
        </header>
        {!client && <p className="gv-card gv-muted">A gestão de expulsões está disponível nos grupos partilhados com sessão iniciada.</p>}
        {client && !state && !loadError && <p role="status">A carregar as opções de gestão…</p>}
        {loadError && <div className="gv-card"><p role="alert">Não foi possível carregar as expulsões.</p>
          <button type="button" className="button button--quiet" onClick={() => void refresh()}>Tentar novamente</button></div>}
        {canStart && formOpen && <form className="gv-card gv-form" onSubmit={(event) => {
          event.preventDefault();
          if (selected) setConfirming(true);
        }}>
          <h3>{direct ? 'Expulsar membro' : 'Propor expulsão'}</h3>
          <div className="gv-field gv-deadline-field"><label htmlFor={memberFieldId}>Membro</label>
            <select id={memberFieldId} ref={memberSelect} value={selected?.id ?? ''} disabled={busy} required onChange={(event) => setSelectedId(event.target.value)}>
              <option value="">Escolher membro</option>
              {candidates.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}
            </select>
          </div>
          <div className="gv-actions">
            <button type="submit" className={`button ${direct ? 'activity-danger' : 'button--primary'}`} disabled={!selected || busy}>
              {direct ? 'Rever expulsão' : 'Abrir votação de expulsão'}
            </button>
            <button type="button" className="button button--quiet" disabled={busy} onClick={cancelStart}>Cancelar</button>
          </div>
        </form>}
        {confirming && selected && <GroupConfirmationDialog
          title={direct ? 'Expulsar membro' : 'Propor expulsão'}
          description={direct ? `«${selected.name}» sai do grupo e deixa de poder voltar a entrar com esta conta.`
            : `Vais abrir uma votação de 24 horas sobre a expulsão de «${selected.name}». Se for aprovada, a pessoa perde o acesso ao grupo.`}
          confirmLabel={direct ? 'Confirmar expulsão' : 'Confirmar abertura'} pendingMessage="A guardar…"
          failureMessage="Não foi possível guardar a decisão. Tenta novamente." icon={<UserMinus size={22} />}
          onClose={() => setConfirming(false)} onConfirm={start} />}
        {writeError && <p className="gv-error" role="alert">{writeError}</p>}
        {success && <p className="gv-message" role="status"><CheckCircle2 size={17} aria-hidden="true" />{success}</p>}
        {state && <>
          <section className="gv-list" aria-labelledby="expulsions-open-heading">
            <h4 className="members-section-heading" id="expulsions-open-heading"><Vote size={18} aria-hidden="true" /> Votações em curso</h4>
            {open.length === 0 && <p className="gv-card gv-muted">Sem votações de expulsão em curso.</p>}
            {open.map((entry) => <ExpulsionBallot key={entry.id} entry={entry} person={group.members.find(({ id }) => id === entry.memberId)}
              busy={busy} onVote={(approved) => void vote(entry.id, approved)} />)}
          </section>
          <section className="gv-list" aria-labelledby="expulsions-history-heading">
            <h4 className="members-section-heading" id="expulsions-history-heading"><History size={18} aria-hidden="true" /> Histórico de expulsões</h4>
            {closed.length === 0 ? <p className="gv-card gv-muted">Ainda não há decisões de expulsão.</p> :
              <ul className="expulsions-history">
                {closed.map((entry) => <li key={entry.id} id={`expulsion-${entry.id}`} tabIndex={-1} className="gv-card gv-notice-target">
                  <div><strong>{entry.memberName}</strong>
                    {entry.decidedAt && <time dateTime={entry.decidedAt}>{dateFormat.format(new Date(entry.decidedAt))}</time>}
                  </div>
                  <div className="expulsion-result">
                    <span className="expulsion-result__status" data-status={entry.status}>
                      {entry.status === 'expelled' ? 'Expulsão aprovada' : entry.status === 'cancelled' ? 'Votação cancelada' : 'Expulsão rejeitada'}
                    </span>
                    {entry.model === 'monarchy' ? <small>Decisão direta do rei</small> : entry.yes !== undefined &&
                      <small>{entry.yes} Sim · {entry.no ?? 0} Não{entry.model === 'presidential' ? ' no Conselho' : ''}</small>}
                  </div>
                </li>)}
              </ul>}
          </section>
        </>}
      </section>
  );
}

export function GroupMembersPanel({ section, membersHref, expulsionsHref, ...props }: MemberPanelProps & {
  section: 'directory' | 'expulsions'; membersHref: string; expulsionsHref: string;
}) {
  const panel = useRef<HTMLElement>(null);
  const linkedMember = props.group.members.some(({ id }) => id === props.noticeId);
  const showExpulsions = section === 'expulsions' || Boolean(props.noticeId && !linkedMember);

  useEffect(() => {
    if (!props.noticeId && window.matchMedia('(max-width: 580px)').matches) {
      panel.current?.scrollIntoView({ block: 'start' });
    }
  }, [props.noticeId, section]);

  return <section className="members-panel" ref={panel} aria-labelledby="group-members-heading">
    <header className="gv-heading"><Users size={24} aria-hidden="true" /><h2 id="group-members-heading">Membros</h2></header>
    <nav className="members-panel__tabs" aria-label="Secções de membros">
      <a href={membersHref} aria-current={showExpulsions ? undefined : 'page'}><Users size={16} aria-hidden="true" /> Diretório</a>
      <a href={expulsionsHref} aria-current={showExpulsions ? 'page' : undefined}><UserMinus size={16} aria-hidden="true" /> Expulsões</a>
    </nav>
    {showExpulsions ? <GroupExpulsionsPanel {...props} /> : <GroupMemberDirectory {...props} />}
  </section>;
}
