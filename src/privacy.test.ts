import { describe, expect, it } from 'vitest';
import { deleteDemoAccount } from './accounts';
import type { StoredAccount } from './accounts';
import type { Group, Person, State } from './domain';
import { currentUser } from './domain';

const other: Person = { id: 'other-member', name: 'Outra Pessoa', initials: 'OP', color: '#123456' };

function makeGroup(overrides: Partial<Group> = {}): Group {
  return {
    id: 'group-1',
    name: 'Grupo de teste',
    description: '',
    visibility: 'private',
    model: 'presidential',
    cover: '/images/sunset-club.webp',
    members: [currentUser, other],
    memberCount: 2,
    roles: [
      { id: 'president-office', title: 'Presidente', kind: 'president', personId: other.id },
      { id: 'minister-office', title: 'Ministro', kind: 'minister', personId: currentUser.id },
    ],
    ...overrides,
  };
}

function profile(overrides: Partial<StoredAccount> = {}): StoredAccount {
  return {
    ...currentUser,
    email: 'ines@example.pt',
    bio: 'Uma biografia pessoal.',
    birthDate: '1996-04-12',
    gender: 'female',
    nationality: 'PT',
    credential: { salt: 'salt', hash: 'hash' },
    ...overrides,
  };
}

function makeState(group: Group, profiles: StoredAccount[] = [profile()]): State {
  return { groups: [group], profiles };
}

describe('deleteDemoAccount', () => {
  it('refuses to delete a group leader or delegate', () => {
    const leader = makeGroup({
      roles: [{ id: 'president-office', title: 'Presidente', kind: 'president', personId: currentUser.id }],
    });
    expect(() => deleteDemoAccount(makeState(leader), currentUser))
      .toThrow('Passa primeiro o cargo de titular a outro membro antes de eliminares a conta.');

    const delegate = makeGroup({
      governance: { delegateId: currentUser.id, elections: [], history: [] },
    });
    expect(() => deleteDemoAccount(makeState(delegate), currentUser))
      .toThrow('Passa primeiro o cargo de titular a outro membro antes de eliminares a conta.');
  });

  it('anonymizes the profile and removes personal participation', () => {
    const group = makeGroup({
      governance: { delegateId: other.id, elections: [], history: [] },
      activity: {
        events: [{
          id: 'event-1', title: 'Jantar', date: '2026-12-20', time: '20:00', location: '', description: '',
          cancelled: false, responses: { [currentUser.id]: 'yes', [other.id]: 'maybe' },
        }],
        eventPosts: {
          'event-1': [{
            id: 'post-1', text: 'Levo a sobremesa.', authorId: currentUser.id, authorName: currentUser.name,
            publishedAt: '2026-12-13T10:00:00.000Z',
          }],
        },
        notifications: [{
          id: 'notice-1', kind: 'created', eventTitle: 'Jantar', publishedAt: '2026-12-13T10:00:00.000Z',
          recipientIds: [currentUser.id, other.id],
        }],
        gossipQuota: [{ memberId: currentUser.id, date: '2026-12-13' }],
      },
      admissionRequests: [
        {
          id: 'request-own', applicant: currentUser, requestedAt: '2026-12-12T10:00:00.000Z',
          status: 'pending', votes: {},
        },
        {
          id: 'request-other', applicant: other, requestedAt: '2026-12-12T10:00:00.000Z',
          status: 'pending', votes: { [currentUser.id]: 'yes', [other.id]: 'yes' },
        },
      ],
      communications: [{
        id: 'communication-1', authorId: currentUser.id, authorName: currentUser.name,
        title: 'Comunicado', text: 'Texto', publishedAt: '2026-12-13T10:00:00.000Z',
      }],
    });

    const next = deleteDemoAccount(makeState(group), currentUser);
    const deleted = next.profiles?.find((entry) => entry.id === currentUser.id);

    expect(deleted).toMatchObject({
      id: currentUser.id,
      name: 'Membro eliminado',
      initials: 'ME',
      customInitials: 'ME',
      deleted: true,
    });
    expect(deleted?.email).toBeUndefined();
    expect(deleted?.credential).toBeUndefined();
    expect(deleted?.bio).toBeUndefined();

    const updated = next.groups[0];
    expect(updated.members.map((member) => member.id)).toEqual([other.id]);
    expect(updated.memberCount).toBe(1);
    expect(updated.roles.find((role) => role.id === 'minister-office')?.personId).toBeUndefined();
    expect(updated.roles.find((role) => role.id === 'president-office')?.personId).toBe(other.id);
    expect(updated.activity?.events?.[0].responses).toEqual({ [other.id]: 'maybe' });
    expect(updated.activity?.eventPosts?.['event-1'][0].authorName).toBe('Membro eliminado');
    expect(updated.activity?.notifications?.[0].recipientIds).toEqual([other.id]);
    expect(updated.activity?.gossipQuota).toEqual([]);
    expect(updated.admissionRequests?.map((request) => request.id)).toEqual(['request-other']);
    expect(updated.admissionRequests?.[0].votes).toEqual({ [other.id]: 'yes' });
    expect(updated.communications?.[0].authorName).toBe('Membro eliminado');
  });
});
