import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowRight, CalendarDays, Clock3, Copy, Flag, Globe2, ImageIcon, Landmark, Link2, LockKeyhole, LogOut, MapPin, Maximize2, Music2, Pencil, QrCode, Share2, UserRoundPlus, Users, X } from 'lucide-react';
import { getGroupEventHref, getGroupEvents, getLisbonDate } from './activity';
import { canManageGroupOperations, formatModel, getCover, getGroupLeaderId, governance, groupDescriptionLimit, type Group, type GroupFeatureProps, type Person } from './domain';
import { CloseGroupDialog, GroupConfirmationDialog } from './GroupDialogs';
import { GroupAnthem } from './GroupAnthem';
import { IdentityMediaFields, useIdentityMedia, type GroupIdentity } from './IdentityMediaFields';
import { getShareUrl } from './share';
import type { AccountClient } from './supabase';
import { PersonAvatar } from './ProfileAvatar';
import { FormattedRuleText, RuleTextEditor } from './RuleTextEditor';
import './detail.css';

type GroupDetailProps = {
  group: Group;
  joined: boolean;
  actor: Person;
  navigation?: ReactNode;
  overviewActions?: ReactNode;
  noticeId?: string;
  children?: ReactNode;
  onJoin?: () => void;
  onUpdate?: GroupFeatureProps['onUpdate'];
  onSaveIdentity?: (identity: GroupIdentityChanges) => Promise<string | undefined>;
  onCloseGroup?: () => string | undefined | Promise<string | undefined>;
  onLeaveGroup?: () => string | undefined | Promise<string | undefined>;
  client?: AccountClient;
  calendarError?: boolean;
};

function GroupMembers({ group, actorId, noticeId }: { group: Group; actorId: string; noticeId?: string }) {
  const linkedMember = group.members.find(({ id }) => id === noticeId);
  const linkedId = linkedMember?.id;
  const memberPage = `#/groups/${group.id}/members`;
  const preview = group.members.slice(0, 4);
  if (linkedMember && !preview.some(({ id }) => id === linkedId)) preview[preview.length - 1] = linkedMember;

  useEffect(() => {
    if (!linkedId) return;
    const linked = document.getElementById(`group-member-${linkedId}`);
    linked?.focus({ preventScroll: true });
    linked?.scrollIntoView({ block: 'nearest' });
  }, [linkedId]);

  return (
    <section className="group-detail__card" aria-labelledby="group-members-title">
      <div className="group-detail__card-heading">
        <span className="group-detail__section-icon"><Users size={20} aria-hidden="true" /></span>
        <h2 id="group-members-title">Membros</h2>
        <span className="group-detail__count">{group.members.length}</span>
      </div>
      <ul className="group-detail__people">
        {preview.map((member) => (
          <li key={member.id} id={member.id === linkedId ? `group-member-${member.id}` : undefined}
            className={member.id === linkedId ? 'gv-notice-target' : undefined} tabIndex={member.id === linkedId ? -1 : undefined}>
            <a href={`${memberPage}?${new URLSearchParams({ notice: member.id })}`}>
              <PersonAvatar className="group-detail__avatar" person={member} />
              <span>{member.name}{member.id === actorId && <small> · Tu</small>}</span>
            </a>
          </li>
        ))}
      </ul>
      <a className="group-detail__card-link" href={memberPage}>Ver todos os membros <ArrowRight size={16} aria-hidden="true" /></a>
    </section>
  );
}

function GroupGovernment({ group }: { group: Group }) {
  const leaderId = getGroupLeaderId(group);
  const leader = group.members.find(({ id }) => id === leaderId);
  const delegate = group.members.find(({ id }) => id === group.governance?.delegateId);
  const roles = group.model === 'assembly' ? [] : [
    { title: group.model === 'monarchy' ? 'Rei' : 'Presidente', holder: leader },
    ...(delegate ? [{ title: group.model === 'monarchy' ? 'Regente' : 'Presidente interino', holder: delegate }] : []),
  ];
  return (
    <section className="group-detail__card" aria-labelledby="group-government-title">
      <div className="group-detail__card-heading">
        <span className="group-detail__section-icon"><Landmark size={20} aria-hidden="true" /></span>
        <h2 id="group-government-title">Governação</h2>
      </div>
      <p className="group-detail__model">{formatModel(group.model)}</p>
      <p className="group-detail__muted">{governance[group.model].description}</p>
      {roles.length > 0 && (
        <dl className="group-detail__roles">
          {roles.map(({ title, holder }) => <div key={title}>
            <dt>{title}</dt>
            <dd>{holder && <PersonAvatar className="group-detail__avatar" person={holder} />}{holder?.name ?? 'Por preencher'}</dd>
          </div>)}
        </dl>
      )}
      <a className="group-detail__card-link" href={`#/groups/${group.id}/executive`}>Ver executivo <ArrowRight size={16} aria-hidden="true" /></a>
    </section>
  );
}

const meetingDate = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'long', timeZone: 'Europe/Lisbon' });
const meetingTime = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Lisbon',
});
const meetingResponseLabels = { yes: 'Sim', no: 'Não', maybe: 'Talvez' } as const;

function NextGroupMeeting({ group, actorId, loading, calendarError }: {
  group: Group; actorId: string; loading: boolean; calendarError?: boolean;
}) {
  const now = new Date();
  const today = getLisbonDate(now);
  const timeNow = meetingTime.format(now);
  const event = getGroupEvents(group).find(({ date, time }) => date > today || (date === today && (!time || time >= timeNow)));
  const response = event?.responses?.[actorId];

  return <section className="group-detail__card group-detail__meeting" aria-labelledby="group-event-title">
    <div className="group-detail__card-heading">
      <span className="group-detail__section-icon"><CalendarDays size={20} aria-hidden="true" /></span>
      <h2 id="group-event-title">Próximo encontro</h2>
    </div>
    {event ? <>
      <h3>{event.title}</h3>
      <ul className="group-detail__meeting-info">
        <li><CalendarDays size={16} aria-hidden="true" /> <time dateTime={event.date}>{meetingDate.format(new Date(`${event.date}T12:00:00Z`))}</time></li>
        {event.time && <li><Clock3 size={16} aria-hidden="true" /> <time dateTime={event.time}>{event.time}</time></li>}
        {event.location && <li><MapPin size={16} aria-hidden="true" /> {event.location}</li>}
      </ul>
      <div className="group-detail__meeting-footer">
        <a className={`button ${response ? 'button--quiet' : 'button--primary'}`} href={getGroupEventHref(group.id, event.id)}>
          {response ? 'Ver evento' : 'Responder ao evento'} <ArrowRight size={16} aria-hidden="true" />
        </a>
        {response && <p className="group-detail__muted">A tua resposta: <strong>{meetingResponseLabels[response]}</strong></p>}
      </div>
    </> : <>
      <p className="group-detail__muted" role={loading ? 'status' : undefined}>
        {calendarError ? 'Não foi possível carregar a agenda.' : loading ? 'A carregar a agenda…' : 'Ainda não há encontros marcados.'}
      </p>
      <a className="group-detail__card-link" href={getGroupEventHref(group.id)}>Ver agenda <ArrowRight size={16} aria-hidden="true" /></a>
    </>}
  </section>;
}

type IdentityProps = Pick<GroupDetailProps, 'group' | 'onUpdate' | 'onSaveIdentity' | 'client'> & { actorId: string };

const identityKeys = ['photo', 'flag', 'anthem'] as const;
export type GroupIdentityChanges = GroupIdentity & Partial<Pick<Group, 'name' | 'description'>>;

function IdentityEditor({ group, onSave, onClose, pending, onPendingChange, client }: {
  group: Group;
  onSave: (identity: GroupIdentityChanges) => string | undefined | Promise<string | undefined>;
  onClose: () => void;
  pending: boolean;
  onPendingChange: (pending: boolean) => void;
  client?: AccountClient;
}) {
  const [original] = useState<GroupIdentity>({ photo: group.photo, flag: group.flag, anthem: group.anthem });
  const [originalDetails] = useState({ name: group.name, description: group.description });
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [error, setError] = useState('');
  const editor = useIdentityMedia(original, client);
  const nameChanged = name.trim() !== originalDetails.name;
  const descriptionChanged = description.trim() !== originalDetails.description;
  const hasChanges = nameChanged || descriptionChanged || editor.pendingAnthem ||
    identityKeys.some((key) => editor.values[key] !== original[key]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !hasChanges || editor.reading !== null) return;
    setError('');
    onPendingChange(true);
    try {
      const values = await editor.prepareValues();
      const changes: GroupIdentityChanges = {};
      if (nameChanged) changes.name = name.trim();
      if (descriptionChanged) changes.description = description.trim();
      for (const key of identityKeys) {
        if (values[key] !== original[key]) changes[key] = values[key];
      }
      const result = await onSave(changes);
      if (result) setError(result);
      else onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Não foi possível guardar a identidade do grupo. Tenta novamente.');
    } finally {
      onPendingChange(false);
    }
  }

  return (
    <form id="group-identity-editor" className="group-detail__identity-editor" onSubmit={save} aria-label="Editar identidade">
      <fieldset className="group-detail__identity-fields" disabled={pending} aria-busy={pending}>
        <label className="td-field">
          <span>Nome do grupo <span aria-hidden="true">*</span></span>
          <input required maxLength={64} autoFocus data-page-focus value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="group-description-editor">
          <RuleTextEditor label="Descrição" rows={3} maxLength={groupDescriptionLimit} showCharacterCount value={description}
            onChange={(value) => { setDescription(value); setError(''); }} />
        </div>
        <IdentityMediaFields editor={editor} />
      </fieldset>
      {error && <p className="td-error" role="alert">{error}</p>}
      <p className="group-detail__identity-status" role="status">{pending && 'A guardar a identidade…'}</p>
      <div className="group-detail__identity-actions">
        <button type="button" className="button button--quiet" onClick={onClose} disabled={pending}>Cancelar</button>
        <button type="submit" className="button button--primary" disabled={pending || !name.trim() || !hasChanges || editor.reading !== null}>Guardar identidade</button>
      </div>
    </form>
  );
}

function GroupIdentitySection({ group, actorId, onUpdate, onSaveIdentity, client }: IdentityProps) {
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const canEdit = Boolean(onUpdate || onSaveIdentity) && canManageGroupOperations(group, actorId);

  function saveIdentity(changes: GroupIdentityChanges) {
    if (onSaveIdentity) return onSaveIdentity(changes);
    return onUpdate?.((entry) => {
      if (!canManageGroupOperations(entry, actorId)) throw new Error('O teu cargo não permite editar a identidade do grupo.');
      return { ...entry, ...changes };
    }, 'Identidade do grupo atualizada.');
  }

  return (
    <section className="group-detail__card" aria-labelledby="group-identity-title">
      <div className="group-detail__card-heading group-detail__identity-heading">
        <span className="group-detail__section-icon"><ImageIcon size={20} aria-hidden="true" /></span>
        <h2 id="group-identity-title">Identidade do grupo</h2>
        {canEdit && (
          <button type="button" className="button button--quiet" aria-expanded={editing}
            aria-controls={editing ? 'group-identity-editor' : undefined} onClick={() => setEditing(!editing)} disabled={pending}>
            <Pencil size={16} aria-hidden="true" /> Editar identidade
          </button>
        )}
      </div>
      {editing && canEdit && (
        <IdentityEditor group={group} client={client} onSave={saveIdentity} onClose={() => setEditing(false)} pending={pending} onPendingChange={setPending} />
      )}
      <div className="group-detail__media">
        <div className="group-detail__media-item">
          <h3><Flag size={17} aria-hidden="true" /> Bandeira</h3>
          {group.flag ? <img src={group.flag} alt={`Bandeira de ${group.name}`} />
            : <p className="group-detail__muted">O grupo ainda não tem bandeira.</p>}
        </div>
        <div className="group-detail__media-item">
          <h3><Music2 size={17} aria-hidden="true" /> Hino</h3>
          {group.anthem ? <GroupAnthem key={group.anthem} source={group.anthem} name={group.name} client={client} />
            : <p className="group-detail__muted">O grupo ainda não tem hino.</p>}
        </div>
      </div>
    </section>
  );
}

type GroupInviteCardProps = {
  group: Group;
  onCopy: (code: string) => void;
  onCopyInviteLink?: (code: string) => void;
  inviteLinkFallback?: string;
};

export function GroupInviteCard({ group, onCopy, onCopyInviteLink, inviteLinkFallback }: GroupInviteCardProps) {
  const headingId = useId();
  const inviteCode = group.code ?? '';
  const inviteUrl = inviteCode ? getShareUrl(`/join?${new URLSearchParams({ code: inviteCode })}`) : '';
  const [showQr, setShowQr] = useState(false);
  const [qrCode, setQrCode] = useState<string>();
  const [qrError, setQrError] = useState(false);
  const [shareStatus, setShareStatus] = useState('');

  useEffect(() => {
    setShowQr(false);
    setQrCode(undefined);
    setQrError(false);
    setShareStatus('');
  }, [inviteUrl]);

  useEffect(() => {
    if (!showQr || qrCode !== undefined || !inviteUrl) return;
    let active = true;
    setQrError(false);
    void import('qrcode').then((QRCode) => QRCode.toDataURL(inviteUrl, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#203b2a', light: '#ffffff' },
    })).then((value) => {
      if (active) setQrCode(value);
    }).catch(() => {
      if (active) {
        setQrCode('');
        setQrError(true);
      }
    });
    return () => { active = false; };
  }, [inviteUrl, qrCode, showQr]);

  if (!inviteCode) return null;

  async function shareInvite() {
    setShareStatus('');
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Convite para ${group.name}`,
          text: `Entra no grupo «${group.name}» na Tertúlia Zanza com o código ${inviteCode}.`,
          url: inviteUrl,
        });
        setShareStatus('Convite partilhado.');
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    if (onCopyInviteLink) {
      onCopyInviteLink(inviteCode);
      return;
    }
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setShareStatus('Link de convite copiado.');
    } catch {
      setShareStatus('Não foi possível copiar o link automaticamente.');
    }
  }

  function toggleQr() {
    if (showQr) {
      setQrCode(undefined);
      setQrError(false);
    }
    setShowQr(!showQr);
  }

  return (
    <section className={`group-detail__invite${inviteLinkFallback ? ' group-detail__invite--with-fallback' : ''}`} aria-labelledby={headingId}>
      <div className="group-detail__invite-label">
        <span className="group-detail__section-icon"><Link2 size={19} aria-hidden="true" /></span>
        <div>
          <h2 id={headingId}>Código de convite</h2>
          {group.visibility === 'public' ? <p>Qualquer pessoa pode aderir com o código ou em Descobrir.</p> : (
            <p>{onCopyInviteLink ? 'Partilha o código ou o link com quem queres convidar.' : 'Partilha o código com quem queres convidar.'}</p>
          )}
        </div>
      </div>
      <div className="group-detail__invite-actions">
        <code>{inviteCode}</code>
        <button className="group-detail__copy" type="button" onClick={() => onCopy(inviteCode)}>
          <Copy size={17} aria-hidden="true" /> Copiar código
        </button>
        {onCopyInviteLink && (
          <button className="group-detail__copy" type="button" onClick={() => onCopyInviteLink(inviteCode)}>
            <Link2 size={17} aria-hidden="true" /> Copiar link de convite
          </button>
        )}
        <button className="group-detail__copy" type="button" onClick={() => void shareInvite()}>
          <Share2 size={17} aria-hidden="true" /> Partilhar
        </button>
        <button className="group-detail__copy" type="button" aria-expanded={showQr} onClick={toggleQr}>
          <QrCode size={17} aria-hidden="true" /> {showQr ? 'Ocultar QR' : 'Código QR'}
        </button>
      </div>
      {shareStatus && <p className="group-detail__invite-status" role="status">{shareStatus}</p>}
      {showQr && (
        <div className="group-detail__invite-qr">
          {qrError ? <p role="alert">Não foi possível gerar o código QR.</p>
            : qrCode ? <>
              <img src={qrCode} alt={`Código QR com o link de convite para ${group.name}`} width={220} height={220} />
              <p>Aponta a câmara ao código para aderir ao grupo.</p>
            </> : <p role="status">A gerar código QR…</p>}
        </div>
      )}
      {inviteLinkFallback && (
        <label className="group-detail__invite-fallback">
          Link de convite
          <input type="text" readOnly value={inviteLinkFallback} onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
    </section>
  );
}

function GroupClosure({ name, onCloseGroup }: { name: string; onCloseGroup: NonNullable<GroupDetailProps['onCloseGroup']> }) {
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="group-detail__card group-detail__closure">
      <p className="group-detail__muted">Ao encerrar, o grupo é arquivado e a administração pode reativá-lo.</p>
      <button className="button group-detail__closure-trigger" type="button" onClick={() => setConfirming(true)}>Encerrar grupo</button>
      {confirming && <CloseGroupDialog name={name} onClose={() => setConfirming(false)} onConfirm={onCloseGroup} />}
    </div>
  );
}

function LeaveGroupAction({ group, onLeave }: { group: Group; onLeave: NonNullable<GroupDetailProps['onLeaveGroup']> }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="group-detail__card group-detail__closure">
      <button className="button group-detail__leave-trigger" type="button" onClick={() => setConfirming(true)}>Sair do grupo</button>
      {confirming && <GroupConfirmationDialog title="Sair do grupo"
        description={`Vais deixar de fazer parte de «${group.name}». Para voltares, aplicam-se as regras de entrada do grupo.`}
        confirmLabel="Confirmar saída" pendingMessage="A sair do grupo…" failureMessage="Não foi possível sair do grupo. Tenta novamente."
        icon={<LogOut size={22} />} onClose={() => setConfirming(false)} onConfirm={onLeave} />}
    </div>
  );
}

function GroupCover({ group, compact }: { group: Group; compact: boolean }) {
  const viewer = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const cover = getCover(group);
  const privateGroup = group.visibility === 'private';
  const VisibilityIcon = privateGroup ? LockKeyhole : Globe2;

  return (
    <>
      <header className={`group-detail__cover${compact ? ' group-detail__cover--compact' : ''}`}>
        <img src={cover} alt="" fetchPriority="high" decoding="async" />
        <div className="group-detail__cover-content">
          <span className="group-detail__visibility">
            <VisibilityIcon size={16} aria-hidden="true" />{privateGroup ? 'Privado' : 'Público'}
          </span>
          <h1 id="group-detail-title">{group.name}</h1>
          {group.location && <p><MapPin size={16} aria-hidden="true" /> {group.location}</p>}
        </div>
        <button ref={trigger} className="group-detail__cover-open" type="button" aria-label="Ver foto de capa" aria-haspopup="dialog"
          onClick={() => viewer.current?.showModal()}>
          <span><Maximize2 size={20} aria-hidden="true" /></span>
        </button>
      </header>
      <dialog ref={viewer} className="group-cover-viewer" aria-label="Foto de capa"
        onClose={() => trigger.current?.focus({ preventScroll: true })}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}>
        <div className="group-cover-viewer__toolbar">
          <span>Foto de capa</span>
          <button type="button" aria-label="Fechar foto de capa" onClick={() => viewer.current?.close()}>
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        <img className="group-cover-viewer__image" src={cover} alt={`Foto de capa de ${group.name}`} loading="lazy" decoding="async" />
      </dialog>
    </>
  );
}

export function GroupDetail({ group, joined, actor, navigation, overviewActions, children, onJoin, onUpdate, onSaveIdentity, onCloseGroup, onLeaveGroup, client, noticeId, calendarError }: GroupDetailProps) {
  const memberCount = group.memberCount ?? group.members.length;

  return (
    <article className="group-detail" aria-labelledby="group-detail-title">
      <GroupCover key={group.id} group={group} compact={Boolean(children)} />

      {navigation}
      {children}

      {!children && (group.description || group.foundedOn || !joined) && (
        <div className="group-detail__summary">
          <div>
            {group.description && <FormattedRuleText className="group-detail__description" value={group.description} baseHeading={3} />}
            {group.foundedOn && <p className="group-detail__muted">Fundado a{' '}
              <time dateTime={group.foundedOn}>{meetingDate.format(new Date(`${group.foundedOn}T12:00:00Z`))}</time>
            </p>}
            {!joined && <p className="group-detail__muted">{formatModel(group.model)} · {memberCount} {memberCount === 1 ? 'membro' : 'membros'}</p>}
          </div>
          {!joined && onJoin && (
            <button className="group-detail__join" type="button" onClick={onJoin}>
              <UserRoundPlus size={18} aria-hidden="true" /> Aderir
            </button>
          )}
        </div>
      )}

      {joined && !children && (
        <>
          {overviewActions}
          <div className="group-detail__grid">
            <NextGroupMeeting group={group} actorId={actor.id} loading={Boolean(client && !group.sharedCalendar && !calendarError)} calendarError={calendarError} />
            <GroupMembers group={group} actorId={actor.id} noticeId={noticeId} />
          </div>
          <GroupIdentitySection key={`identity:${group.id}:${actor.id}`} group={group} actorId={actor.id} onUpdate={onUpdate} onSaveIdentity={onSaveIdentity} client={client} />
          <GroupGovernment group={group} />
          {onCloseGroup && <GroupClosure key={`closure:${group.id}:${actor.id}`} name={group.name} onCloseGroup={onCloseGroup} />}
          {onLeaveGroup && <LeaveGroupAction key={`leave:${group.id}:${actor.id}`} group={group} onLeave={onLeaveGroup} />}
        </>
      )}
    </article>
  );
}
