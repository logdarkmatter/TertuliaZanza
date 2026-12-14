import { describe, expect, it } from 'vitest';
import { getModerationPosts, moderateGossip } from './activity';
import type { Group } from './domain';
import { currentUser } from './domain';

const other = { id: 'other-member', name: 'Outra Pessoa', initials: 'OP', color: '#123456' };

function makeGroup(): Group {
  return {
    id: 'group-1',
    name: 'Grupo de teste',
    description: '',
    visibility: 'private',
    model: 'presidential',
    cover: '/images/sunset-club.webp',
    members: [currentUser, other],
    roles: [],
    activity: {
      gossip: [
        { id: 'older-post', text: 'Mais antigo', publishedAt: '2026-12-12T10:00:00.000Z', hidden: false },
        { id: 'newer-post', text: 'Mais recente', publishedAt: '2026-12-13T10:00:00.000Z', hidden: false },
      ],
    },
  };
}

describe('gossip moderation', () => {
  it('lists the newest publications first', () => {
    expect(getModerationPosts(makeGroup()).map((post) => post.id)).toEqual(['newer-post', 'older-post']);
  });

  it('hides and restores a publication for the platform administrator', () => {
    const hidden = moderateGossip(makeGroup(), currentUser.id, 'newer-post', true);
    expect(hidden.activity?.gossip?.find((post) => post.id === 'newer-post')?.hidden).toBe(true);
    expect(hidden.activity?.gossip?.find((post) => post.id === 'older-post')?.hidden).toBe(false);

    const restored = moderateGossip(hidden, currentUser.id, 'newer-post', false);
    expect(restored.activity?.gossip?.find((post) => post.id === 'newer-post')?.hidden).toBe(false);
  });

  it('refuses moderation from anyone else', () => {
    expect(() => moderateGossip(makeGroup(), other.id, 'newer-post', true))
      .toThrow('Só a administração da plataforma pode moderar o mural.');
  });

  it('refuses an unknown publication', () => {
    expect(() => moderateGossip(makeGroup(), currentUser.id, 'missing-post', true))
      .toThrow('A publicação já não está disponível.');
  });
});
