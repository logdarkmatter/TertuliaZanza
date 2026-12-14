import { useState } from 'react';
import { Archive, ArchiveRestore, Eye, EyeOff, MessagesSquare, Users } from 'lucide-react';
import { getModerationPosts, moderateGossip } from './activity';
import { useAdminGossip } from './adminGossip';
import { formatModel, isGroupMember } from './domain';
import type { Group, Person } from './domain';
import { PersonAvatar } from './ProfileAvatar';
import type { AccountClient } from './supabase';
import './admin.css';

type AdminPanelProps = {
  groups: Group[];
  people: Person[];
  actor: Person;
  client?: AccountClient;
  isHosted?: boolean;
  onUpdate: (groupId: string, update: (group: Group) => Group, success?: string) => string | undefined;
  onSetArchived?: (group: Group, archived: boolean) => Promise<string | undefined>;
};

type AdminSection = 'groups' | 'profiles' | 'moderation';

const sections = [
  { id: 'groups', label: 'Grupos' },
  { id: 'profiles', label: 'Perfis' },
  { id: 'moderation', label: 'Moderação' },
] as const;

export function AdminPanel({ groups, people, actor, client, isHosted, onUpdate, onSetArchived }: AdminPanelProps) {
  const [section, setSection] = useState<AdminSection>('groups');
  const [groupFilter, setGroupFilter] = useState('');
  const [error, setError] = useState<string>();
  const [pendingGroupId, setPendingGroupId] = useState<string>();
  const hostedGossip = useAdminGossip(isHosted ? client : undefined);
  const filteredGroups = groupFilter ? groups.filter((group) => group.id === groupFilter) : groups;
  const posts = (isHosted ? [] : filteredGroups.flatMap((group) => getModerationPosts(group).map((post) => ({ group, post }))))
    .sort((first, second) => second.post.publishedAt.localeCompare(first.post.publishedAt));
  const hostedPosts = (hostedGossip.posts ?? []).filter((post) => !groupFilter || post.groupId === groupFilter);

  async function setArchived(group: Group) {
    if (pendingGroupId) return;
    const archived = !group.archived;
    if (!onSetArchived) {
      setError(onUpdate(group.id, (entry) => ({ ...entry, archived }), archived ? 'Grupo arquivado.' : 'Grupo reativado.'));
      return;
    }

    setError(undefined);
    setPendingGroupId(group.id);
    try {
      setError(await onSetArchived(group, archived));
    } catch {
      setError('Não foi possível guardar a alteração. Tenta novamente.');
    } finally {
      setPendingGroupId(undefined);
    }
  }

  return (
    <div className="admin-panel">
      <div className="page-heading">
        <h1>Administração</h1>
        <p>{isHosted ? 'Gere os grupos da plataforma, consulta os perfis e modera o mural de gossip.' : 'Consulta grupos e perfis e modera o mural de gossip.'}</p>
      </div>
      <div className="admin-panel__switch" role="group" aria-label="Áreas de administração">
        {sections.map(({ id, label }) => (
          <button key={id} type="button" className={`button ${section === id ? 'button--primary' : 'button--quiet'}`}
            aria-pressed={section === id} onClick={() => { setSection(id); setError(undefined); }}>{label}</button>
        ))}
      </div>
      {error && <p className="admin-panel__error" role="alert">{error}</p>}
      <p className="admin-panel__status" role="status">{pendingGroupId && 'A guardar a alteração…'}</p>
      {section === 'groups' && (
        <section className="admin-panel__section" aria-labelledby="admin-groups-title">
          <h2 id="admin-groups-title">Grupos da plataforma</h2>
          {groups.length === 0 && <p className="admin-panel__empty">Ainda não há grupos.</p>}
          <ul className="admin-panel__list">
            {groups.map((group) => {
              const memberCount = group.memberCount ?? group.members.length;
              return (
                <li key={group.id}>
                  <div>
                    <h3>{group.name}</h3>
                    <p>{group.archived ? 'Arquivado' : group.visibility === 'public' ? 'Público' : 'Privado'} · {formatModel(group.model)} · {memberCount} {memberCount === 1 ? 'membro' : 'membros'}</p>
                  </div>
                  <div className="admin-panel__actions">
                    {!group.archived && <a className="button button--soft" href={`#/groups/${group.id}/executive`}
                      aria-label={`Executivo de ${group.name}`}>Executivo</a>}
                    <button type="button" className="button button--quiet" disabled={Boolean(pendingGroupId)}
                      aria-label={`${group.archived ? 'Reativar' : 'Arquivar'} ${group.name}`}
                      onClick={() => void setArchived(group)}>
                      {group.archived ? <ArchiveRestore size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}
                      {group.archived ? 'Reativar' : 'Arquivar'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {section === 'profiles' && (
        <section className="admin-panel__section" aria-labelledby="admin-profiles-title">
          <h2 id="admin-profiles-title">{isHosted ? 'Perfis dos grupos' : 'Perfis de demonstração'}</h2>
          {people.length === 0 && <p className="admin-panel__empty">Ainda não há perfis de membros.</p>}
          <ul className="admin-panel__list">
            {people.map((person) => {
              const memberships = groups.filter((group) => !group.archived && isGroupMember(group, person.id)).length;
              return (
                <li key={person.id}>
                  <div className="admin-panel__person">
                    <PersonAvatar className="avatar avatar--profile" person={person} />
                    <h3>{person.name}</h3>
                  </div>
                  <p><Users size={15} aria-hidden="true" /> {memberships} {memberships === 1 ? 'grupo ativo' : 'grupos ativos'}</p>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {section === 'moderation' && (
        <section className="admin-panel__section" aria-labelledby="admin-moderation-title">
          <div className="admin-panel__heading">
            <h2 id="admin-moderation-title">Publicações de gossip</h2>
            <label>Filtrar por grupo
              <select value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)}>
                <option value="">Todos os grupos</option>
                {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </label>
          </div>
          {isHosted ? (
            <>
              {hostedGossip.error && <p className="admin-panel__error" role="alert">{hostedGossip.error}</p>}
              <p className="admin-panel__status" role="status">
                {hostedGossip.pendingId ? 'A guardar a moderação…' : hostedGossip.posts === undefined ? 'A carregar publicações…' : undefined}
              </p>
              {hostedPosts.length > 0 ? (
                <ul className="admin-panel__list">
                  {hostedPosts.map((post) => (
                    <li key={post.id}>
                      <div>
                        <h3>{post.groupName}</h3>
                        <p className="admin-panel__post">{post.text}</p>
                        <p>
                          {post.hiddenAt
                            ? `Oculto${post.moderatorName ? ` por ${post.moderatorName}` : ''} em ${new Date(post.hiddenAt).toLocaleDateString('pt-PT', { timeZone: 'Europe/Lisbon' })}`
                            : 'Visível no mural'}
                          {' · '}{new Date(post.publishedAt).toLocaleDateString('pt-PT', { timeZone: 'Europe/Lisbon' })}
                        </p>
                        {post.moderationReason && <p className="admin-panel__reason">Motivo: {post.moderationReason}</p>}
                      </div>
                      <button type="button" className="button button--quiet" disabled={hostedGossip.pendingId === post.id}
                        onClick={() => void hostedGossip.setHidden(post, !post.hiddenAt)}>
                        {post.hiddenAt ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                        {post.hiddenAt ? 'Repor' : 'Ocultar'}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : hostedGossip.posts !== undefined
                ? <div className="empty-state"><MessagesSquare size={22} />Ainda não há publicações para moderar.</div>
                : null}
            </>
          ) : posts.length > 0 ? (
            <ul className="admin-panel__list">
              {posts.map(({ group, post }) => (
                <li key={`${group.id}:${post.id}`}>
                  <div>
                    <h3>{group.name}</h3>
                    <p className="admin-panel__post">{post.text}</p>
                    <p>{post.hidden ? 'Oculto' : 'Visível no mural'} · {new Date(post.publishedAt).toLocaleDateString('pt-PT', { timeZone: 'Europe/Lisbon' })}</p>
                  </div>
                  <button type="button" className="button button--quiet" onClick={() => setError(onUpdate(group.id,
                    (entry) => moderateGossip(entry, actor.id, post.id, !post.hidden), post.hidden ? 'Publicação reposta.' : 'Publicação ocultada.'))}>
                    {post.hidden ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                    {post.hidden ? 'Repor' : 'Ocultar'}
                  </button>
                </li>
              ))}
            </ul>
          ) : <div className="empty-state"><MessagesSquare size={22} />Ainda não há publicações para moderar.</div>}
        </section>
      )}
    </div>
  );
}
