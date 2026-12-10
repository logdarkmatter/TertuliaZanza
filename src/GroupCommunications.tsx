import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronDown, Mail, Megaphone, Plus, Search } from 'lucide-react';
import { FieldError, FieldLabel } from './AccountFields';
import { useFormValidation } from './formValidation';
import { reopenCommunicationEvent } from './officialContent';
import type { StateCommunication } from './officialContent';
import { FormattedRuleText, RuleTextEditor } from './RuleTextEditor';
import { decreeTextLimit, decreeTitleLimit } from './rules';
import type { DecreeDraft } from './rules';
import './communications.css';

const publicationDate = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Lisbon',
});

function searchKey(value: string) {
  return value.trim().normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-PT');
}

function CommunicationByline({ message }: { message: StateCommunication }) {
  return <span className="communication-byline">
    <span>{message.authorName}</span>
    <time dateTime={message.publishedAt}>{publicationDate.format(new Date(message.publishedAt))}</time>
  </span>;
}

function openCommunication(id: string) {
  const entry = document.getElementById(`official-content-${id}`);
  if (entry instanceof HTMLDetailsElement) entry.open = true;
  entry?.focus({ preventScroll: true });
  entry?.scrollIntoView({ block: 'nearest' });
}

export function GroupCommunications({ canPublish, sendsEmail, label, messages, noticeId, onPublish }: {
  canPublish: boolean;
  sendsEmail: boolean;
  label: string;
  messages: StateCommunication[];
  noticeId?: string;
  onPublish: (draft: DecreeDraft) => Promise<string | undefined>;
}) {
  const [draft, setDraft] = useState<DecreeDraft>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [reopen, setReopen] = useState(0);
  const [focusRequest, setFocusRequest] = useState<string>();
  const draftHeading = useId();
  const titleId = useId();
  const newButton = useRef<HTMLButtonElement>(null);
  const validation = useFormValidation({
    title: draft?.title.trim() ? undefined : 'Indica o título do comunicado.',
    text: draft?.text.trim() ? undefined : 'Escreve o texto do comunicado.',
  });
  const titleField = validation.field('title');
  const [latest, ...earlier] = messages;
  const term = searchKey(filter);
  const visible = term ? messages.filter(({ title, text, authorName }) =>
    searchKey(`${title} ${authorName} ${text}`).includes(term)) : earlier;
  const containsLinkedMessage = messages.some(({ id }) => id === noticeId);

  useEffect(() => {
    function reopenCurrent() {
      setReopen((attempt) => attempt + 1);
    }
    window.addEventListener(reopenCommunicationEvent, reopenCurrent);
    return () => window.removeEventListener(reopenCommunicationEvent, reopenCurrent);
  }, []);

  useEffect(() => {
    if (!noticeId || !containsLinkedMessage) return;
    setFilter('');
    setFocusRequest(noticeId);
  }, [noticeId, containsLinkedMessage, reopen]);

  useEffect(() => {
    if (!focusRequest || term) return;
    openCommunication(focusRequest);
    setFocusRequest(undefined);
  }, [focusRequest, term]);

  function startDraft() {
    setError('');
    validation.reset();
    setDraft({ title: '', text: '' });
  }

  function closeDraft() {
    setDraft(undefined);
    window.requestAnimationFrame(() => newButton.current?.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || pending || !validation.check()) return;
    setPending(true);
    setError('');
    const failure = await onPublish(draft);
    setPending(false);
    if (failure) setError(failure);
    else {
      setFilter('');
      closeDraft();
    }
  }

  return (
    <section className="rules-section group-communications" aria-labelledby="communications-heading">
      <header className="rules-section__heading">
        <h2 id="communications-heading"><Megaphone size={23} aria-hidden="true" /> {label}</h2>
        {canPublish && !draft && (
          <button ref={newButton} type="button" className="button button--primary" onClick={startDraft}>
            <Plus size={18} aria-hidden="true" /> Novo comunicado
          </button>
        )}
      </header>

      {canPublish && draft && (
        <form className="rules-card rules-editor communication-editor" aria-labelledby={draftHeading}
          ref={validation.formRef} noValidate onSubmit={(event) => void submit(event)} onChange={() => setError('')}>
          <h3 id={draftHeading}>Novo comunicado</h3>
          <fieldset className="rules-editor__fields" disabled={pending}>
            <div className="rules-editor__field">
              <FieldLabel htmlFor={titleId} required>Título do comunicado</FieldLabel>
              <input id={titleId} autoFocus required maxLength={decreeTitleLimit} value={draft.title}
                onBlur={titleField.onBlur} aria-invalid={titleField.error ? true : undefined}
                aria-describedby={titleField.error ? `${titleId}-error` : undefined}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
              <FieldError id={`${titleId}-error`} error={titleField.error} />
            </div>
            <RuleTextEditor label="Texto do comunicado" required rows={5} maxLength={decreeTextLimit} value={draft.text}
              {...validation.field('text')} onChange={(text) => setDraft({ ...draft, text })} />
          </fieldset>
          <p className="communication-editor__delivery"><Mail size={18} aria-hidden="true" />
            <span>Ao publicar, os membros recebem um aviso no sino.{sendsEmail && ' O comunicado é também enviado para os e-mails confirmados.'}</span>
          </p>
          {error && <p className="rules-editor__error" role="alert">{error}</p>}
          <div className="rules-editor__actions communication-editor__actions">
            <button type="button" className="button button--quiet" disabled={pending} onClick={closeDraft}>Cancelar</button>
            <button type="submit" className="button button--primary" disabled={pending}>{pending ? 'A publicar…' : 'Publicar comunicado'}</button>
          </div>
        </form>
      )}

      {!latest ? <p className="rules-card rules-section__empty">Ainda não há comunicados neste grupo.</p> : (
        <>
          {earlier.length > 0 && <div className="communication-search">
            <label>
              <Search size={18} aria-hidden="true" />
              <input type="search" aria-label="Pesquisar comunicados" placeholder="Pesquisar comunicados" value={filter}
                onChange={(event) => setFilter(event.target.value)} />
            </label>
            {filter && <button className="button button--quiet" type="button" onClick={() => setFilter('')}>Limpar pesquisa</button>}
          </div>}
          {!term && (
            <article className="rules-card rules-card--linked communication-latest" id={`official-content-${latest.id}`} tabIndex={-1}
              aria-labelledby={`communication-title-${latest.id}`}>
              <p className="communication-latest__label">Mais recente</p>
              <h3 id={`communication-title-${latest.id}`}>{latest.title}</h3>
              <CommunicationByline message={latest} />
              <FormattedRuleText className="rules-version__text" value={latest.text} />
            </article>
          )}
          {(term || visible.length > 0) && (
            <section className="rules-section communication-archive" aria-labelledby="communications-archive-heading">
              <h3 id="communications-archive-heading">{term ? 'Resultados da pesquisa' : 'Comunicados anteriores'}</h3>
              {visible.length === 0 && <p className="rules-card rules-section__empty" role="status">Nenhum comunicado corresponde à pesquisa.</p>}
              {visible.map((message) => (
                <details className="rules-card rules-card--linked communication-card" key={message.id} id={`official-content-${message.id}`} tabIndex={-1}>
                  <summary className="communication-summary">
                    <span><strong>{message.title}</strong><CommunicationByline message={message} /></span>
                    <ChevronDown size={18} aria-hidden="true" />
                  </summary>
                  <div className="communication-card__body"><FormattedRuleText className="rules-version__text" value={message.text} /></div>
                </details>
              ))}
            </section>
          )}
        </>
      )}
    </section>
  );
}
