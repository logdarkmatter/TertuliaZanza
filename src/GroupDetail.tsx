import { useEffect, useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { CalendarDays, Copy, Flag, Globe2, ImageIcon, Landmark, Link2, LockKeyhole, LogOut, MapPin, Music2, Pencil, UserRoundPlus, Users } from 'lucide-react';
import { getGroupEvents, getLisbonDate } from './activity';
import { canManageGroupOperations, formatModel, getCover, governance, type Group, type GroupFeatureProps, type Person } from './domain';
import { CloseGroupDialog, GroupConfirmationDialog } from './GroupDialogs';
import { GroupAnthem } from './GroupAnthem';
import { IdentityMediaFields, useIdentityMedia, type GroupIdentity } from './IdentityMediaFields';
import type { AccountClient } from './supabase';
import { PersonAvatar } from './ProfileAvatar';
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
};

function GroupMemberList({ members, actorId, noticeId }: { members: Person[]; actorId: string; noticeId?: string }) {
  const linkedId = members.find(({ id }) => id === noticeId)?.id;
  useEffect(() => {
    if (!linkedId) return;
    const linked = document.getElementById(`group-member-${linkedId}`);
    linked?.focus({ preventScroll: true });
    linked?.scrollIntoView({ block: 'nearest' });
  }, [linkedId]);

  return (
    <ul className="group-detail__people">
      {members.map((member) => (
        <li key={member.id} id={member.id === noticeId ? `group-member-${member.id}` : undefined}
          className={member.id === noticeId ? 'gv-notice-target' : undefined} tabIndex={member.id === noticeId ? -1 : undefined}>
          <PersonAvatar className="group-detail__avatar" person={member} />
          <span>{member.name} {member.id === actorId && <small>(tu)</small>}</span>
        </li>
      ))}
    </ul>
  );
}

function GroupMembers({ group, actorId, noticeId }: { group: Group; actorId: string; noticeId?: string }) {
  return (
    <section className="group-detail__card" aria-labelledby="group-members-title">
      <div className="group-detail__card-heading">
        <span className="group-detail__section-icon"><Users size={20} aria-hidden="true" /></span>
        <h2 id="group-members-title">Membros</h2>
        <span className="group-detail__count">{group.members.length}</span>
      </div>
      <GroupMemberList members={group.members} actorId={actorId} noticeId={noticeId} />
    </section>
  );
}

function GroupGovernment({ group }: { group: Group }) {
  return (
    <section className="group-detail__card" aria-labelledby="group-government-title">
      <div className="group-detail__card-heading">
        <span className="group-detail__section-icon"><Landmark size={20} aria-hidden="true" /></span>
        <h2 id="group-government-title">Governação</h2>
      </div>
      <p className="group-detail__model">{formatModel(group.model)}</p>
      <p className="group-detail__muted">{governance[group.model].description}</p>
      {group.roles.length > 0 && (
        <dl className="group-detail__roles">
          {group.roles.map((role, index) => {
            const holder = group.members.find((member) => member.id === role.personId);
            return (
              <div key={`${role.title}-${index}`}>
                <dt>{role.title}</dt>
                <dd>{holder?.name ?? 'Por preencher'}</dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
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
          <input required maxLength={64} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="td-field">
          <span>Descrição</span>
          <textarea maxLength={360} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
        </label>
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
  const inviteCode = group.code;
  if (!inviteCode) return null;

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
      </div>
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

export function GroupDetail({ group, joined, actor, navigation, overviewActions, children, onJoin, onUpdate, onSaveIdentity, onCloseGroup, onLeaveGroup, client, noticeId }: GroupDetailProps) {
  const privateGroup = group.visibility === 'private';
  const VisibilityIcon = privateGroup ? LockKeyhole : Globe2;
  const nextEvent = joined && !children ? getGroupEvents(group).find((event) => event.date >= getLisbonDate()) : undefined;
  const memberCount = group.memberCount ?? group.members.length;

  return (
    <article className="group-detail" aria-labelledby="group-detail-title">
      <header className={`group-detail__cover${children ? ' group-detail__cover--compact' : ''}`}>
        <img src={getCover(group)} alt="" />
        <div className="group-detail__cover-content">
          <span className="group-detail__visibility">
            <VisibilityIcon size={16} aria-hidden="true" />{privateGroup ? 'Privado' : 'Público'}
          </span>
          <h1 id="group-detail-title">{group.name}</h1>
          {group.location && <p><MapPin size={16} aria-hidden="true" /> {group.location}</p>}
        </div>
      </header>

      {navigation}
      {children}

      {!children && (group.description || !joined) && (
        <div className="group-detail__summary">
          <div>
            {group.description && <p className="group-detail__description">{group.description}</p>}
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
          <GroupIdentitySection key={`identity:${group.id}:${actor.id}`} group={group} actorId={actor.id} onUpdate={onUpdate} onSaveIdentity={onSaveIdentity} client={client} />

          <div className="group-detail__grid">
            <GroupMembers group={group} actorId={actor.id} noticeId={noticeId} />
            <GroupGovernment group={group} />
          </div>

          {nextEvent && (
            <section className="group-detail__card" aria-labelledby="group-event-title">
              <div className="group-detail__card-heading">
                <span className="group-detail__section-icon"><CalendarDays size={20} aria-hidden="true" /></span>
                <h2 id="group-event-title">Próximo encontro</h2>
              </div>
              <p className="group-detail__model">
                <a className="group-detail__event-link" href={`#/groups/${group.id}/agenda/${nextEvent.id}`}>{nextEvent.title}</a>
              </p>
              <p className="group-detail__muted">
                <time dateTime={nextEvent.date}>{new Date(`${nextEvent.date}T12:00:00`).toLocaleDateString('pt-PT', { dateStyle: 'long' })}</time>
                {' · '}{nextEvent.location}
              </p>
            </section>
          )}
          {onCloseGroup && <GroupClosure key={`closure:${group.id}:${actor.id}`} name={group.name} onCloseGroup={onCloseGroup} />}
          {onLeaveGroup && <LeaveGroupAction key={`leave:${group.id}:${actor.id}`} group={group} onLeave={onLeaveGroup} />}
        </>
      )}
    </article>
  );
}
