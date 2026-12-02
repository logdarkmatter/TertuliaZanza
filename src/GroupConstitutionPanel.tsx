import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { BookOpen, CheckCircle2, LockKeyhole, Pencil } from 'lucide-react';
import { VersionByline } from './GroupRulesPanel';
import { FormattedRuleText, RuleTextEditor } from './RuleTextEditor';
import { constitutionTextLimit } from './rules';
import type { RuleVersion } from './rules';
import type { AccountClient } from './supabase';
import './governance.css';
import './rules.css';

type ConstitutionBallot = {
  id: string;
  status: 'open' | 'approved' | 'rejected' | 'superseded';
  baseVersion: number;
  text: string;
  authorName: string;
  closesAt: string;
  closedAt?: string;
  eligibleCount: number;
  requiredYes: number;
  canVote: boolean;
  hasVoted?: boolean;
  yes?: number;
  no?: number;
  publishedVersion?: number;
};

export type ConstitutionState = {
  versions: RuleVersion[];
  canPropose: boolean;
  ballots: ConstitutionBallot[];
};

const ballotDate = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});
const versionDate = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'short', timeZone: 'Europe/Lisbon' });
const durations = [
  { minutes: 1440, label: '24 horas' }, { minutes: 2880, label: '48 horas' },
  { minutes: 4320, label: '72 horas' }, { minutes: 10080, label: '7 dias' },
];

function ActiveBallot({ ballot, busy, onVote, linked }: {
  ballot: ConstitutionBallot; busy: boolean; onVote: (id: string, approved: boolean) => void; linked: boolean;
}) {
  const [choice, setChoice] = useState<boolean>();
  return (
    <article className="rules-card rules-editor rules-card--linked" aria-label="Votação da constituição"
      id={`constitution-ballot-${ballot.id}`} tabIndex={-1}>
      <div>
        <h3>Votação sobre a versão {ballot.baseVersion + 1}</h3>
        <p className="rules-version__byline">Proposta por {ballot.authorName} · Até <time dateTime={ballot.closesAt}>
          {ballotDate.format(new Date(ballot.closesAt))}</time> (Lisboa)</p>
      </div>
      <p>São necessários {ballot.requiredYes} votos «Sim» em {ballot.eligibleCount} membros elegíveis. O voto é anónimo e o resultado sai após o fecho.</p>
      <details className="rules-history constitution-ballot__proposal" open={linked || undefined}>
        <summary>Ler texto proposto</summary>
        <FormattedRuleText className="rules-version__text" value={ballot.text} />
      </details>
      {ballot.hasVoted ? <p className="gv-message" role="status"><CheckCircle2 size={18} aria-hidden="true" /> Voto registado</p> :
        ballot.canVote ? <form className="gv-form" onSubmit={(event) => {
          event.preventDefault();
          if (choice !== undefined && !busy) onVote(ballot.id, choice);
        }}>
          <fieldset className="gv-choices" disabled={busy}>
            <legend>Aprovas esta alteração?</legend>
            <div className="gv-candidates">
              <label className="gv-choice"><input type="radio" name={ballot.id} checked={choice === true}
                onChange={() => setChoice(true)} required /> Sim</label>
              <label className="gv-choice"><input type="radio" name={ballot.id} checked={choice === false}
                onChange={() => setChoice(false)} required /> Não</label>
            </div>
          </fieldset>
          <button type="submit" className="button button--primary gv-action" disabled={choice === undefined || busy}>
            <LockKeyhole size={16} aria-hidden="true" /> Votar em segredo
          </button>
        </form> : <p className="rules-section__empty">Só podem votar os membros que já pertenciam ao grupo quando a votação abriu.</p>}
    </article>
  );
}

function BallotHistory({ ballots, noticeId }: { ballots: ConstitutionBallot[]; noticeId?: string }) {
  if (ballots.length === 0) return null;
  return (
    <details className="rules-card rules-history" open={ballots.some(({ id }) => id === noticeId) || undefined}>
      <summary>Histórico de votações</summary>
      <ol>
        {ballots.map((ballot) => (
          <li key={ballot.id} id={`constitution-ballot-${ballot.id}`} className="rules-card--linked" tabIndex={-1}>
            <strong>Proposta para a versão {ballot.baseVersion + 1} · {
              ballot.status === 'approved' ? 'Aprovada' : ballot.status === 'superseded' ? 'Versão de base alterada' : 'Rejeitada'
            }</strong>
            <p className="rules-version__byline">{ballot.yes} Sim · {ballot.no} Não · {ballot.requiredYes} «Sim» necessários</p>
            <p className="rules-version__byline">{ballot.authorName}{ballot.closedAt &&
              <> · <time dateTime={ballot.closedAt}>{ballotDate.format(new Date(ballot.closedAt))}</time></>}</p>
            <details className="rules-history" open={ballot.id === noticeId || undefined}>
              <summary>Ler proposta</summary>
              <FormattedRuleText className="rules-version__text" value={ballot.text} />
            </details>
          </li>
        ))}
      </ol>
    </details>
  );
}

type Draft = { text: string; baseVersion: number; duration: number };

export function GroupConstitutionPanel({ groupId, client, savedVersions = [], localVersions, noticeId }: {
  groupId: string; client?: AccountClient; savedVersions?: RuleVersion[]; localVersions?: RuleVersion[]; noticeId?: string;
}) {
  const [state, setState] = useState<ConstitutionState>();
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [selectedVersion, setSelectedVersion] = useState<number>();
  const request = useRef<AbortController | null>(null);
  const versions = state?.versions ?? savedVersions;
  const latest = versions.at(-1);
  const previousVersions = versions.slice(0, -1).reverse();
  const previous = previousVersions.find(({ version }) => version === selectedVersion);
  const readableVersion = previous ?? latest;
  const openBallot = state?.ballots.find(({ status }) => status === 'open');
  const closesAt = openBallot?.closesAt;
  const closedBallots = state?.ballots.filter(({ status }) => status !== 'open') ?? [];
  const linkedStatus = state?.ballots.find(({ id }) => id === noticeId)?.status;
  const legacyVersions = localVersions?.filter((version) =>
    !versions.some((official) => official.version === version.version && official.text === version.text)) ?? [];

  const refresh = useCallback(async () => {
    if (!client) return;
    request.current?.abort();
    const active = new AbortController();
    request.current = active;
    try {
      const { data, error } = await client.rpc('tz_group_constitution', { p_group_id: groupId }).abortSignal(active.signal);
      if (active.signal.aborted) return;
      if (error || !data) throw error ?? new Error('Empty constitution');
      setState(data);
      setLoadError(false);
    } catch {
      if (!active.signal.aborted) setLoadError(true);
    } finally {
      if (request.current === active) request.current = null;
    }
  }, [client, groupId]);

  useEffect(() => {
    if (!client) return;
    function check() {
      if (!request.current && document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    const interval = window.setInterval(check, 15_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      request.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [client, refresh]);

  useEffect(() => {
    if (!closesAt) return;
    const timeout = window.setTimeout(() => void refresh(), Math.max(0, Date.parse(closesAt) - Date.now() + 250));
    return () => window.clearTimeout(timeout);
  }, [closesAt, refresh]);

  useEffect(() => {
    if (!noticeId || !linkedStatus) return;
    const linked = document.getElementById(`constitution-ballot-${noticeId}`);
    linked?.focus({ preventScroll: true });
    linked?.scrollIntoView({ block: 'nearest' });
  }, [noticeId, linkedStatus]);

  async function write(action: PromiseLike<{ error: { code?: string; message: string } | null }>) {
    if (busy) return false;
    setBusy(true);
    setError('');
    const fallback = 'Não foi possível guardar a alteração. Tenta novamente.';
    try {
      const { error } = await action;
      await refresh();
      if (!error) return true;
      setError(['22023', '42501', '40001'].includes(error.code ?? '') ? error.message : fallback);
      return false;
    } catch {
      setError(fallback);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function edit(text: string) {
    setError('');
    setDraft({ text, baseVersion: latest?.version ?? 0, duration: durations[0].minutes });
  }

  async function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !draft?.text.trim()) return;
    const saved = await write(client.rpc('tz_open_constitution_ballot', {
      p_group_id: groupId, p_base_version: draft.baseVersion, p_text: draft.text, p_duration_minutes: draft.duration,
    }));
    if (saved) setDraft(undefined);
  }

  function vote(id: string, approved: boolean) {
    if (!client) return;
    void write(client.rpc('tz_vote_constitution_ballot', { p_group_id: groupId, p_ballot_id: id, p_approved: approved }));
  }

  const canEdit = state?.canPropose && !openBallot;
  const hasChanges = !!draft?.text.trim() && draft.text.trim() !== latest?.text;
  return (
    <section className="rules-section" aria-labelledby="constitution-heading">
      <div className="rules-section__heading">
        <h2 id="constitution-heading"><BookOpen size={23} aria-hidden="true" /> Constituição</h2>
        {canEdit && !draft && <button type="button" className="button button--primary" onClick={() => edit(latest?.text ?? '')}>
          <Pencil size={15} aria-hidden="true" /> {latest ? 'Propor alteração' : 'Propor constituição'}
        </button>}
      </div>

      {!client && <p className="rules-section__empty">Inicia sessão num grupo partilhado para propor e votar alterações.</p>}
      {client && !state && !loadError && <p role="status">A carregar a constituição…</p>}
      {loadError && <div className="rules-card">
        <p role="alert">Não foi possível carregar as votações da constituição.</p>
        <button type="button" className="button button--quiet" onClick={() => void refresh()}>Tentar novamente</button>
      </div>}
      {error && <p className="rules-editor__error" role="alert">{error}</p>}

      {canEdit && draft && <form className="rules-card rules-editor" onSubmit={propose} onChange={() => setError('')}>
        <h3>{latest ? 'Propor alteração à constituição' : 'Propor a primeira versão'}</h3>
        <p>A proposta só entra em vigor se obtiver o voto favorável de pelo menos dois terços dos membros elegíveis à abertura.</p>
        <fieldset className="rules-editor__fields" disabled={busy}>
          <RuleTextEditor label="Texto da constituição" autoFocus required rows={8} maxLength={constitutionTextLimit} value={draft.text}
            onChange={(text) => setDraft({ ...draft, text })} />
          <label className="rules-editor__field constitution-ballot__duration">
            <span>Duração da votação</span>
            <select aria-label="Duração da votação" value={draft.duration}
              onChange={(event) => setDraft({ ...draft, duration: Number(event.target.value) })}>
              {durations.map(({ minutes, label }) => <option key={minutes} value={minutes}>{label}</option>)}
            </select>
          </label>
        </fieldset>
        <div className="rules-editor__actions">
          <button type="button" className="button button--quiet" disabled={busy} onClick={() => { setDraft(undefined); setError(''); }}>Cancelar</button>
          <button type="submit" className="button button--primary" disabled={busy || !hasChanges}>Abrir votação</button>
        </div>
      </form>}

      {openBallot && <ActiveBallot key={openBallot.id} ballot={openBallot} busy={busy} onVote={vote}
        linked={openBallot.id === noticeId} />}

      {latest && readableVersion ? <article className="rules-card constitution-reader" aria-labelledby="constitution-version-heading">
        <header className="rules-card__heading constitution-reader__heading">
          <div>
            <h3 id="constitution-version-heading" aria-live="polite">{previous ? 'Versão anterior' : 'Versão em vigor'}</h3>
            <VersionByline version={readableVersion} />
          </div>
          {previousVersions.length > 0 && <label className="rules-editor__field constitution-reader__versions">
            <span>Histórico de versões</span>
            <select value={previous?.version ?? ''}
              onChange={(event) => setSelectedVersion(event.target.value ? Number(event.target.value) : undefined)}>
              <option value="">Versão {latest.version} · Em vigor</option>
              {previousVersions.map((version) => <option key={version.version} value={version.version}>
                Versão {version.version} · {versionDate.format(new Date(version.publishedAt))}
              </option>)}
            </select>
          </label>}
        </header>
        <FormattedRuleText className="rules-version__text" value={readableVersion.text} baseHeading={4} />
      </article> : <p className="rules-card rules-section__empty">O grupo ainda não publicou uma constituição.</p>}

      <BallotHistory ballots={closedBallots} noticeId={noticeId} />

      {legacyVersions.length > 0 && <details className="rules-card rules-history">
        <summary>Versões anteriores guardadas neste navegador</summary>
        <ol>
          {legacyVersions.slice().reverse().map((version) => (
            <li key={version.version}>
              <VersionByline version={version} />
              <FormattedRuleText className="rules-version__text" value={version.text} />
              {canEdit && !draft && <button type="button" className="button button--quiet" onClick={() => edit(version.text)}>
                Usar este texto numa proposta
              </button>}
            </li>
          ))}
        </ol>
      </details>}
    </section>
  );
}
