import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { BadgeCheck, Tag } from 'lucide-react';
import type { AccountClient } from './supabase';

export type PresidentialNicknameRound = {
  handoverId: string;
  nominationsEndAt: string;
  votingEndAt: string;
  phase: 'nominations' | 'voting' | 'closed';
  canParticipate: boolean;
  hasProposed: boolean;
  hasVoted: boolean;
  options: { id: string; nickname: string; votes?: number }[];
  winner?: string;
  outcome?: 'awarded' | 'no-proposals' | 'no-votes' | 'tie';
};

const dateFormat = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});
const closedOutcomes = {
  'no-proposals': 'O mandato ficou sem alcunha porque não houve propostas.',
  'no-votes': 'O mandato ficou sem alcunha porque não houve votos.',
  tie: 'A votação terminou empatada. O mandato ficou sem alcunha.',
};

export function usePresidentialNicknames(client: AccountClient | undefined, groupId: string, revision: number | undefined, active: boolean) {
  const [rounds, setRounds] = useState<PresidentialNicknameRound[]>([]);
  const [failed, setFailed] = useState(false);
  const pendingRequest = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!client || !active) return;
    pendingRequest.current?.abort();
    const request = new AbortController();
    pendingRequest.current = request;
    try {
      const { data, error } = await client.rpc('tz_group_presidential_nicknames', { p_group_id: groupId }).abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (data) setRounds(data);
      setFailed(Boolean(error && error.code !== 'PGRST202'));
    } catch {
      if (!request.signal.aborted) setFailed(true);
    } finally {
      if (pendingRequest.current === request) pendingRequest.current = null;
    }
  }, [active, client, groupId]);

  useEffect(() => {
    if (!client || !active) return;
    function checkVisible() {
      if (document.visibilityState === 'visible' && !pendingRequest.current) void refresh();
    }
    void refresh();
    window.addEventListener('focus', checkVisible);
    document.addEventListener('visibilitychange', checkVisible);
    const interval = window.setInterval(checkVisible, 30_000);
    return () => {
      pendingRequest.current?.abort();
      window.removeEventListener('focus', checkVisible);
      document.removeEventListener('visibilitychange', checkVisible);
      window.clearInterval(interval);
    };
  }, [active, client, refresh, revision]);

  return { rounds, failed, refresh };
}

export function PresidentialNickname({ round, groupId, client, onRefresh }: {
  round: PresidentialNicknameRound;
  groupId: string;
  client: AccountClient;
  onRefresh: () => Promise<void>;
}) {
  const titleId = useId();
  const nicknameId = useId();
  const [nickname, setNickname] = useState('');
  const [choice, setChoice] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const nominating = round.phase === 'nominations';
  const deadline = nominating ? round.nominationsEndAt : round.votingEndAt;
  const participated = nominating ? round.hasProposed : round.hasVoted;
  const cleanedNickname = nickname.trim().replace(/\s+/gu, ' ');
  const validNickname = Array.from(cleanedNickname).length >= 2;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || participated || !round.canParticipate || round.phase === 'closed') return;
    if (nominating && !validNickname) {
      setError('Escreve uma alcunha com pelo menos 2 caracteres.');
      return;
    }
    if (!nominating && !choice) return;
    setPending(true);
    setError('');
    const args = { p_group_id: groupId, p_handover_id: round.handoverId };
    const fallback = 'Não foi possível registar a tua participação. Tenta novamente.';
    try {
      const { error: failure } = nominating
        ? await client.rpc('tz_propose_presidential_nickname', { ...args, p_nickname: cleanedNickname })
        : await client.rpc('tz_vote_presidential_nickname', { ...args, p_option_id: choice });
      if (failure) setError(['22023', '42501'].includes(failure.code) ? failure.message : fallback);
      await onRefresh();
    } catch {
      setError(fallback);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="presidential-nickname" aria-labelledby={titleId}>
      <h4 id={titleId}><Tag size={18} aria-hidden="true" /> Alcunha do mandato</h4>
      {round.phase === 'closed' ? (
        <>
          {round.winner ? <p className="presidential-nickname__winner"><BadgeCheck size={19} aria-hidden="true" /> <strong>«{round.winner}»</strong></p>
            : round.outcome && round.outcome !== 'awarded' && <p className="tz-executive__muted">{closedOutcomes[round.outcome]}</p>}
          {round.options.length > 0 && <ul className="presidential-nickname__results" aria-label="Resultados da alcunha">
            {round.options.map(({ id, nickname: option, votes }) => (
              <li key={id}><span>{option}</span><strong>{votes} {votes === 1 ? 'voto' : 'votos'}</strong></li>
            ))}
          </ul>}
        </>
      ) : (
        <>
          <div className="presidential-nickname__phase">
            <strong>{nominating ? 'Propostas abertas' : 'Votação aberta'}</strong>
            <span>Até <time dateTime={deadline}>{dateFormat.format(new Date(deadline))}</time></span>
          </div>
          <p className="tz-executive__muted">{nominating
            ? 'Cada membro elegível sem cargo no executivo pode sugerir uma alcunha para o presidente cessante.'
            : 'Cada membro elegível tem um voto anónimo. A contagem fica disponível no fim.'}</p>
          {nominating && round.options.length > 0 && (
            <ul className="presidential-nickname__suggestions" aria-label="Alcunhas propostas">
              {round.options.map(({ id, nickname: option }) => <li key={id}>{option}</li>)}
            </ul>
          )}
          {participated ? <p className="presidential-nickname__receipt" role="status">
            <BadgeCheck size={17} aria-hidden="true" /> {nominating ? 'A tua proposta foi registada.' : 'O teu voto anónimo foi registado.'}
          </p> : !round.canParticipate && <p className="tz-executive__muted">Podes acompanhar a escolha da alcunha.</p>}
          {!nominating && (participated || !round.canParticipate) && round.options.length > 0 && (
            <ul className="presidential-nickname__suggestions" aria-label="Alcunhas em votação">
              {round.options.map(({ id, nickname: option }) => <li key={id}>{option}</li>)}
            </ul>
          )}
          {round.canParticipate && !participated && (
            <form key={round.phase} className="presidential-nickname__form" onSubmit={(event) => void submit(event)}>
              {nominating ? <div className="rules-editor__field">
                <label htmlFor={nicknameId}>A tua alcunha para este mandato</label>
                <input id={nicknameId} required minLength={2} maxLength={48} value={nickname} disabled={pending}
                  onChange={(event) => { setNickname(event.target.value); setError(''); }} />
              </div> : <fieldset className="presidential-nickname__options" disabled={pending}>
                <legend>Escolhe uma alcunha</legend>
                {round.options.map(({ id, nickname: option }) => (
                  <label key={id}><input type="radio" name={titleId} value={id} checked={choice === id} required
                    onChange={() => { setChoice(id); setError(''); }} />{option}</label>
                ))}
              </fieldset>}
              {error && <p className="rules-editor__error" role="alert">{error}</p>}
              <button type="submit" className="button button--primary" disabled={pending || (!nominating && !choice)}>
                {nominating ? 'Enviar proposta' : 'Confirmar voto anónimo'}
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
