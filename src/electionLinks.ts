export type ElectionView = 'proposals' | 'voting' | 'results';

export function getGroupElectionsHref(groupId: string, view?: ElectionView, noticeId?: string): string {
  const query = new URLSearchParams();
  if (view) query.set('view', view);
  if (noticeId) query.set('notice', noticeId);
  const path = `#/groups/${encodeURIComponent(groupId)}/elections`;
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}
