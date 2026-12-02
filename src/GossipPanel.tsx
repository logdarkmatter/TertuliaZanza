import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { CircleCheck, MessageCircle, PenLine, Shield, UserRound } from 'lucide-react';
import { FieldError, FieldLabel } from './AccountFields';
import { getLisbonDate, getModerationPosts, gossipCharacterLimit, gossipQuotaError, hasGossiped, publishGossip } from './activity';
import type { GossipPost } from './activity';
import type { GroupFeatureProps } from './domain';
import { useFormValidation } from './formValidation';
import type { SharedSocialActions } from './sharedSocial';
import './gossip.css';

const wallDate = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'long', timeZone: 'Europe/Lisbon' });

function GossipFeed({ posts, today }: { posts: GossipPost[]; today: string }) {
  const byDay = new Map<string, GossipPost[]>();
  for (const post of posts) {
    const day = getLisbonDate(new Date(post.publishedAt));
    const existing = byDay.get(day);
    if (existing) existing.push(post);
    else byDay.set(day, [post]);
  }

  return (
    <section className="gossip-feed" aria-labelledby="gossip-feed-heading">
      <h3 id="gossip-feed-heading">Publicações</h3>
      {posts.length === 0 && <p className="activity-card activity-empty">Ainda não há gossip neste grupo.</p>}
      {Array.from(byDay, ([day, entries]) => (
        <section className="gossip-day" key={day} aria-labelledby={`gossip-day-${day}`}>
          <h4 id={`gossip-day-${day}`}><time dateTime={day}>
            {day === today ? 'Hoje' : wallDate.format(new Date(entries[0].publishedAt))}
          </time></h4>
          <ul className="activity-list">
            {entries.map((post) => (
              <li className="activity-card gossip-post" key={post.id}>
                <p className="gossip-post__author"><UserRound size={15} aria-hidden="true" /> Anónimo</p>
                <p className="gossip-post__text">{post.text}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

export function GossipPanel({ group, actor, onUpdate, social, status }: GroupFeatureProps & {
  social?: SharedSocialActions;
  status?: ReactNode;
}) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [today, setToday] = useState(getLisbonDate);
  const [confirmedDay, setConfirmedDay] = useState<string>();
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState(false);
  const messageId = useId();
  const counterId = `${messageId}-length`;
  const composerButton = useRef<HTMLButtonElement>(null);
  const receipt = useRef<HTMLDivElement>(null);
  const quotaMatchesToday = social?.data?.quotaDay === today && typeof social?.data?.hasGossiped === 'boolean';
  const usedQuota = confirmedDay === today || (social
    ? quotaMatchesToday && social.data?.hasGossiped : hasGossiped(group, actor.id, today));
  const canWrite = !social || quotaMatchesToday;
  const canCompose = canWrite && !usedQuota;
  const localPosts = getModerationPosts(group).filter((post) => !post.hidden);
  const posts = [...(social?.data?.gossip ?? []), ...localPosts].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const validation = useFormValidation({ message: message.trim() ? undefined : 'Escreve uma mensagem antes de publicar.' });
  const field = validation.field('message');

  useEffect(() => {
    const updateDay = () => setToday(getLisbonDate());
    const timer = window.setInterval(updateDay, 15_000);
    document.addEventListener('visibilitychange', updateDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', updateDay);
    };
  }, []);

  useEffect(() => {
    if (!usedQuota || !composing) return;
    setComposing(false);
    receipt.current?.focus();
  }, [usedQuota, composing]);

  function startDraft() {
    validation.reset();
    setError('');
    setComposing(true);
  }

  function discardDraft() {
    setMessage('');
    setComposing(false);
    window.requestAnimationFrame(() => composerButton.current?.focus());
  }

  async function submitGossip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canWrite || usedQuota || !validation.check()) return;
    const startedOn = getLisbonDate();
    setBusy(true);
    setError('');
    const result = social ? await social.publishGossip(message.trim()) : onUpdate((current) => publishGossip(current, actor.id, message));
    const currentDay = getLisbonDate();
    setToday(currentDay);
    setBusy(false);
    if (!result || result === gossipQuotaError) {
      if (startedOn === currentDay) setConfirmedDay(currentDay);
      if (!result) setMessage('');
      else if (startedOn !== currentDay) setError(result);
      if (startedOn !== currentDay && !result) setComposing(false);
    } else {
      setError(result);
    }
  }

  return (
    <section className="activity-panel gossip-panel" aria-labelledby="activity-gossip-heading">
      <header className="activity-heading">
        <div className="activity-heading__title">
          <span className="activity-heading__icon activity-heading__icon--sun"><MessageCircle size={20} aria-hidden="true" /></span>
          <div><h2 id="activity-gossip-heading">Mural de Gossip</h2><p>Uma publicação anónima por membro por dia, neste grupo.</p></div>
        </div>
      </header>
      {status}
      {usedQuota && (
        <div className="activity-card gossip-quota gossip-quota--used" ref={receipt} tabIndex={-1} role="status">
          <CircleCheck size={21} aria-hidden="true" />
          <div><h3>Já publicaste o gossip de hoje</h3><p>Podes voltar a publicar a partir da meia-noite, hora de Lisboa.</p></div>
        </div>
      )}
      {canCompose && composing && (
        <form className="activity-card activity-event-form gossip-editor" ref={validation.formRef}
          aria-labelledby="gossip-editor-heading" noValidate onSubmit={(event) => void submitGossip(event)}>
          <header>
            <h3 id="gossip-editor-heading">Escrever gossip</h3>
            <p className="gossip-privacy"><Shield size={16} aria-hidden="true" /> Os membros do grupo veem a mensagem e a data. A publicação aparece como «Anónimo».</p>
          </header>
          <div className="activity-event-form__field">
            <FieldLabel htmlFor={messageId} required>O que queres contar?</FieldLabel>
            <textarea id={messageId} value={message} maxLength={gossipCharacterLimit} rows={4} disabled={busy} autoFocus required
              onBlur={field.onBlur} aria-invalid={field.error ? true : undefined}
              aria-describedby={field.error ? `${counterId} ${messageId}-error` : counterId}
              onChange={(event) => { setMessage(event.target.value); setError(''); }} />
            <p id={counterId} className="gossip-editor__count">{message.length} / {gossipCharacterLimit} caracteres</p>
            <FieldError id={`${messageId}-error`} error={field.error} />
          </div>
          {error && <p className="activity-error" role="alert">{error}</p>}
          <div className="activity-actions gossip-editor__actions">
            <button type="button" className="button button--quiet" disabled={busy} onClick={discardDraft}>Cancelar</button>
            <button type="submit" className="button button--primary" disabled={busy}>{busy ? 'A publicar…' : 'Publicar anonimamente'}</button>
          </div>
        </form>
      )}
      {canCompose && !composing && (
        <div className="activity-card gossip-quota gossip-quota--available">
          <div><h3>Podes publicar hoje</h3><p>A publicação é visível aos membros do grupo.</p></div>
          <button type="button" ref={composerButton} className="button button--primary" onClick={startDraft}>
            <PenLine size={17} aria-hidden="true" /> Escrever gossip
          </button>
        </div>
      )}
      {!canWrite && !usedQuota && social?.data && !social.error && <p className="activity-copy" role="status">A confirmar a disponibilidade de hoje…</p>}
      {social && localPosts.length > 0 && <p className="activity-copy">Os gossips antigos deste navegador continuam disponíveis aqui.</p>}
      {(posts.length > 0 || !social || social.data) && <GossipFeed posts={posts} today={today} />}
    </section>
  );
}
