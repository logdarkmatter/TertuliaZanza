import { isAccountProfile, type StoredAccount } from './accounts';
import { isGroupActivity, type GroupActivity, type SharedCalendar } from './activity';
import { approveDirectAdmission, getAdmissionProgress, isAdmissionRequest, requestAdmission, requiresAdmissionApproval, type AdmissionRequest } from './admissions';
import { demoCurrentExecutiveStartedAt, demoExecutiveHistory, demoGroupStartedAt } from './demoExecutiveHistory';
import { getGovernanceState, isGovernanceState, type GovernanceState } from './governance';
import type { DecreeProposal, StateCommunication } from './officialContent';
import { createDemoRules, createRules, isGroupRules, type GroupRules } from './rules';

export type Model = 'assembly' | 'monarchy' | 'presidential';
export type Visibility = 'public' | 'private';
export const maximumGroupOffices = 4;
export const maximumGroupTermMonths = 12;
export const groupDescriptionLimit = 360;

export function isGroupTermMonths(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= maximumGroupTermMonths;
}

export function formatGroupTermMonths(months: number): string {
  return months === 1 ? '1 mês' : `${months} meses`;
}

export function getGroupOfficeLimitMessage(model: Model): string {
  return model === 'monarchy' ? `O rei pode ter até ${maximumGroupOffices} conselheiros.`
    : `O grupo pode ter até ${maximumGroupOffices} ministérios.`;
}

export type Person = {
  id: string;
  name: string;
  initials: string;
  color: string;
};

export type Role = {
  id?: string;
  title: string;
  personId?: string;
  kind?: 'president' | 'king' | 'minister' | 'councilor';
  parentRoleId?: string;
};

export type Group = {
  id: string;
  name: string;
  description: string;
  visibility: Visibility;
  model: Model;
  cover: string;
  photo?: string;
  flag?: string;
  anthem?: string;
  members: Person[];
  memberCount?: number;
  roles: Role[];
  executiveRevision?: number;
  termMonths?: number;
  code?: string;
  location?: string;
  event?: { title: string; date: string; location: string };
  createdAt?: string;
  foundedOn?: string;
  archived?: boolean;
  governance?: GovernanceState;
  rules?: GroupRules;
  decreeProposals?: DecreeProposal[];
  communications?: StateCommunication[];
  activity?: GroupActivity;
  sharedCalendar?: SharedCalendar;
  admissionRequests?: AdmissionRequest[];
};

export type State = { groups: Group[]; profiles?: StoredAccount[] };
export type GroupJoinResult = { state: State; group: Group; status: 'joined' | 'requested' };

export type GroupFeatureProps = {
  group: Group;
  actor: Person;
  onUpdate: (update: (group: Group) => Group, success?: string) => string | undefined;
};

export type GroupInput = {
  name: string;
  description: string;
  visibility: Visibility;
  model: Model;
  photo?: string;
  flag?: string;
  anthem?: string;
  offices: string[];
  termMonths?: number;
  initialDecrees?: { title: string; text: string }[];
  initialConstitution?: string;
};

export const currentUser: Person = {
  id: 'ines-almeida',
  name: 'Inês Almeida',
  initials: 'IA',
  color: '#d7e3ca',
};

const guestUser: Person = {
  id: 'leonor-matos',
  name: 'Leonor Matos',
  initials: 'LM',
  color: '#f5dfa1',
};

export function isPlatformAdmin(personId: string): boolean {
  return personId === currentUser.id;
}

export function isGroupMember(group: Group, personId: string): boolean {
  return group.members.some((member) => member.id === personId);
}

export function getGroupLeaderId(group: Group): string | undefined {
  if (group.model === 'assembly') return undefined;
  const [kind, title] = group.model === 'presidential' ? ['president', 'Presidente'] : ['king', 'Rei'];
  return group.roles.find((role) => role.kind ? role.kind === kind : role.title === title)?.personId;
}

export function canManageGroup(group: Group, personId: string): boolean {
  if (group.archived || !isGroupMember(group, personId)) return false;
  return group.model === 'assembly' || getGroupLeaderId(group) === personId ||
    group.governance?.delegateId === personId;
}

export function canManageGroupOperations(group: Group, personId: string): boolean {
  if (canManageGroup(group, personId)) return true;
  if (group.archived || !isGroupMember(group, personId)) return false;
  const officeKind = group.model === 'monarchy' ? 'councilor' : 'minister';
  return group.roles.some((role) => role.personId === personId &&
    (role.kind ? role.kind === officeKind : role.title !== 'Presidente' && role.title !== 'Rei'));
}

export function canAppointActingLeader(group: Group, personId: string): boolean {
  return !group.archived && group.model !== 'assembly' && isGroupMember(group, personId) &&
    getGroupLeaderId(group) === personId;
}

export function canEditExecutive(group: Group, personId: string, administrator = isPlatformAdmin(personId)): boolean {
  if (group.archived || group.model === 'assembly') return false;
  return administrator || (isGroupMember(group, personId) && getGroupLeaderId(group) === personId);
}

export function canCloseGroup(group: Group, personId: string, administrator = isPlatformAdmin(personId)): boolean {
  return !group.archived && (administrator || canAppointActingLeader(group, personId) ||
    (group.model === 'assembly' && isGroupMember(group, personId)));
}

export function closeGroup(group: Group, personId: string): Group {
  if (!canCloseGroup(group, personId)) throw new Error('O perfil atual não pode encerrar este grupo.');
  return { ...group, archived: true };
}

export function leaveGroup(group: Group, personId: string): Group {
  if (!isGroupMember(group, personId)) return group;
  if (getGroupLeaderId(group) === personId) throw new Error('O titular em funções tem de passar o cargo antes de sair.');

  const members = group.members.filter((member) => member.id !== personId);
  const roles = group.roles.map((role) => role.personId === personId ? { ...role, personId: undefined } : role);
  const governance = group.governance;
  const proposal = governance?.electionProposal;
  const options = proposal?.options.filter((option) => option.personId !== personId);
  const electionProposal = proposal?.creatorId === personId || proposal?.proposedLeaderId === personId ||
    (proposal?.purpose === 'leadership' && !options?.some((option) => option.personId)) ? undefined : proposal;
  const remaining = {
    ...group, members, roles,
    governance: governance && {
      ...governance,
      delegateId: governance.delegateId === personId ? undefined : governance.delegateId,
      electionProposal: electionProposal && {
        ...electionProposal,
        options: options ?? electionProposal.options,
        supporterIds: electionProposal.supporterIds.filter((id) => id !== personId),
      },
    },
  };
  return {
    ...remaining,
    admissionRequests: group.admissionRequests?.map((request) => {
      if (request.status !== 'pending') return request;
      const votes = { ...request.votes };
      delete votes[personId];
      const updated = { ...request, votes };
      const { no, required } = getAdmissionProgress(remaining, updated);
      return requiresAdmissionApproval(remaining) && required > 0 && no >= required
        ? { ...updated, status: 'rejected', resolvedAt: new Date().toISOString(), resolvedById: undefined }
        : updated;
    }),
  };
}

export function getDemoPeople(state: State): Person[] {
  const deleted = new Set((state.profiles ?? []).filter((profile) => profile.deleted).map((profile) => profile.id));
  const people = new Map([currentUser, guestUser].filter((entry) => !deleted.has(entry.id)).map((entry) => [entry.id, entry]));
  for (const group of state.groups) {
    for (const member of group.members) people.set(member.id, member);
  }
  for (const { id, name, initials, color } of state.profiles ?? []) {
    if (!deleted.has(id)) people.set(id, { id, name, initials, color });
  }
  return [...people.values()].sort((first, second) => first.name.localeCompare(second.name, 'pt-PT'));
}

export const governance: Record<Model, { label: string; description: string }> = {
  assembly: {
    label: 'Anarquia',
    description: 'Todos os membros participam na gestão, como numa assembleia.',
  },
  monarchy: {
    label: 'República com rei',
    description: 'O rei toma as decisões com o apoio dos seus conselheiros.',
  },
  presidential: {
    label: 'Presidencial',
    description: 'O presidente lidera o grupo com o apoio dos ministros do Conselho Zanza. Pode nomear um interino.',
  },
};

export const coverImages = [
  '/images/sunset-club.webp',
  '/images/off-route.webp',
  '/images/star-watch.webp',
];

export const prototypeStorageKey = 'tertulia:prototype:v1';
const storageVersion = 4;

const legacyModels = new Map<string, Model>([
  ['anarquia', 'assembly'], ['reino', 'monarchy'], ['presidencial', 'presidential'],
]);
const legacyVisibility = new Map<string, Visibility>([['publica', 'public'], ['privada', 'private']]);
const legacyCoverPaths = new Map([
  ['/images/mesa-comprida.webp', coverImages[0]],
  ['/images/cafe-filosofico.webp', coverImages[1]],
  ['/images/fora-de-horas.webp', coverImages[2]],
]);
const legacyGroupIds = new Map([
  ['mesa-comprida', 'sunset-club'],
  ['cafe-filosofico', 'off-route'],
  ['fora-de-horas', 'star-watch'],
  ['clube-do-domingo', 'outdoor-sundays'],
  ['rota-do-atlantico', 'bike-friends'],
  ['ultima-ronda', 'plans-club'],
]);

export function resolveGroupId(id: string): string {
  return legacyGroupIds.get(id) ?? id;
}

function person(id: string, name: string, initials: string, color: string): Person {
  return { id, name, initials, color };
}

export function createDemoState(): State {
  const ana = person('ana-costa', 'Ana Costa', 'AC', '#eed7bd');
  const miguel = person('miguel-santos', 'Miguel Santos', 'MS', '#d8dfed');
  const beatriz = person('beatriz-ribeiro', 'Beatriz Ribeiro', 'BR', '#e9cccb');
  const diogo = person('diogo-lopes', 'Diogo Lopes', 'DL', '#e9dfbe');
  const francisca = person('francisca-lima', 'Francisca Lima', 'FL', '#d8dfca');
  const joao = person('joao-neves', 'João Neves', 'JN', '#e8d6eb');
  const sofia = person('sofia-gomes', 'Sofia Gomes', 'SG', '#f0d1ba');
  const rui = person('rui-cardoso', 'Rui Cardoso', 'RC', '#cedfe3');

  return {
    groups: [
      {
        id: 'sunset-club',
        code: 'PORDOSOL',
        name: 'Clube do Pôr do Sol',
        description: 'Amigos, miradouros e caminhadas que acabam a ver o sol cair.',
        visibility: 'public',
        model: 'presidential',
        cover: coverImages[0],
        flag: '/images/sunset-club-flag.png',
        anthem: '/media/sunset-club-anthem.wav',
        members: [currentUser, ana, miguel, beatriz, diogo, francisca, joao, sofia],
        roles: [
          { id: 'president', title: 'Presidente', personId: currentUser.id, kind: 'president' },
          { id: 'plans-ministry', title: 'Ministra dos planos', personId: ana.id, kind: 'minister' },
          { id: 'adventures-ministry', title: 'Ministro das aventuras', personId: miguel.id, kind: 'minister' },
        ],
        location: 'Monsaraz',
        createdAt: demoGroupStartedAt,
        governance: {
          mandateId: 'founding-sunset-club',
          executiveStartedAt: demoCurrentExecutiveStartedAt,
          elections: [],
          history: demoExecutiveHistory,
        },
        rules: createDemoRules(),
        event: { title: 'Caminhada ao pôr do sol', date: '2026-12-12', location: 'Monsaraz' },
      },
      {
        id: 'off-route',
        code: 'FORADAROTA',
        name: 'Fora da Rota',
        description: 'Trilhos, desvios e amigos que querem sempre ver o que há a seguir.',
        visibility: 'public',
        model: 'assembly',
        cover: coverImages[1],
        members: [currentUser, beatriz, diogo, francisca, joao, rui],
        roles: [],
        location: 'Serra d’Ossa',
      },
      {
        id: 'star-watch',
        name: 'Noites de Estrelas',
        description: 'Mantas, estrelas e conversas que se prolongam pela noite.',
        visibility: 'private',
        model: 'monarchy',
        cover: coverImages[2],
        members: [currentUser, miguel, diogo, sofia, rui],
        roles: [
          { id: 'king', title: 'Rei', personId: diogo.id, kind: 'king' },
          { id: 'first-councilor', title: 'Conselheira', personId: sofia.id, kind: 'councilor' },
          { id: 'second-councilor', title: 'Conselheiro', personId: rui.id, kind: 'councilor' },
        ],
        code: 'FORA26',
        location: 'Alqueva',
      },
      {
        id: 'outdoor-sundays',
        code: 'DOMINGOS',
        name: 'Domingos ao Ar Livre',
        description: 'Um grupo para sair de casa e descobrir mais um canto do Alentejo.',
        visibility: 'public',
        model: 'assembly',
        cover: coverImages[0],
        members: [ana, francisca, sofia],
        roles: [],
        location: 'Évora',
      },
      {
        id: 'bike-friends',
        code: 'PEDAL',
        name: 'Malta do Pedal',
        description: 'Voltas de bicicleta sem pressa e trilhos para descobrir em conjunto.',
        visibility: 'public',
        model: 'presidential',
        cover: coverImages[1],
        members: [miguel, diogo, joao, rui],
        roles: [{ id: 'president', title: 'Presidente', personId: rui.id, kind: 'president' }],
        location: 'Vila Viçosa',
      },
      {
        id: 'plans-club',
        name: 'Clube dos Planos',
        description: 'Um grupo para aqueles planos que começam com um simples «vamos?».',
        visibility: 'private',
        model: 'monarchy',
        cover: coverImages[2],
        members: [ana, miguel, sofia],
        roles: [{ id: 'king', title: 'Rei', personId: miguel.id, kind: 'king' }],
        code: 'CONVITE',
        location: 'Estremoz',
      },
    ],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasText(value: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((key) => typeof value[key] === 'string');
}

function hasOptionalText(value: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((key) => value[key] === undefined || typeof value[key] === 'string');
}

function isStoredGroup(value: unknown): value is Group {
  if (!isRecord(value) || !hasText(value, ['id', 'name', 'description', 'cover'])) return false;
  if (value.visibility !== 'public' && value.visibility !== 'private') return false;
  if (value.model !== 'assembly' && value.model !== 'monarchy' && value.model !== 'presidential') return false;
  if (!hasOptionalText(value, ['photo', 'flag', 'anthem', 'code', 'location', 'createdAt', 'foundedOn'])) return false;
  if (value.archived !== undefined && typeof value.archived !== 'boolean') return false;
  if (value.termMonths !== undefined && !isGroupTermMonths(value.termMonths)) return false;
  if (!Array.isArray(value.members) || !value.members.every((member) => (
    isRecord(member) && hasText(member, ['id', 'name', 'initials', 'color'])
  ))) return false;
  if (!Array.isArray(value.roles) || !value.roles.every((role) => (
    isRecord(role) && hasText(role, ['title']) && hasOptionalText(role, ['id', 'personId', 'parentRoleId'])
  ))) return false;

  return value.event === undefined || (
    isRecord(value.event) && hasText(value.event, ['title', 'date', 'location'])
  );
}

function migrateStoredGroup(group: unknown) {
  if (!isRecord(group)) return group;

  return {
    ...group,
    model: typeof group.model === 'string' ? legacyModels.get(group.model) ?? group.model : group.model,
    visibility: typeof group.visibility === 'string' ? legacyVisibility.get(group.visibility) ?? group.visibility : group.visibility,
  };
}

function addDemoExecutiveHistory(group: Group): Group {
  if (group.id !== 'sunset-club') return group;

  const data = getGovernanceState(group);
  const historyIds = new Set(data.history.map((snapshot) => snapshot.id));
  const missing = demoExecutiveHistory.filter((snapshot) => !historyIds.has(snapshot.id));
  if (missing.length === 0) return group;

  return {
    ...group,
    createdAt: group.createdAt && group.createdAt < demoGroupStartedAt ? group.createdAt : demoGroupStartedAt,
    governance: {
      ...data,
      executiveStartedAt: data.executiveStartedAt ?? demoCurrentExecutiveStartedAt,
      history: [...data.history, ...missing].sort((first, second) => second.endedAt.localeCompare(first.endedAt)),
    },
  };
}

function assignMissingInviteCodes(groups: Group[]): Group[] {
  const taken = new Set(groups.flatMap((group) => group.code ? [group.code.toUpperCase()] : []));
  return groups.map((group) => {
    if (group.code) return group;
    // Older public groups had no code. Derive a stable one until it is saved.
    const prefix = group.id.replace(/[^a-z0-9]/gi, '').slice(0, 8).toUpperCase() || 'GRUPO';
    let code = prefix;
    for (let suffix = 2; taken.has(code); suffix++) code = `${prefix}-${suffix}`;
    taken.add(code);
    return { ...group, code };
  });
}

function parseState(saved: string): State | undefined {
  const parsed: unknown = JSON.parse(saved);
  if (!isRecord(parsed) || !Array.isArray(parsed.groups)) return;

  const needsMigration = parsed.version === undefined || parsed.version === 1;
  if (!needsMigration && parsed.version !== 2 && parsed.version !== 3 && parsed.version !== storageVersion) return;

  const storedGroups: unknown[] = parsed.groups;
  const groups = needsMigration ? storedGroups.map(migrateStoredGroup) : storedGroups;
  if (!groups.every(isStoredGroup)) return;

  const demoGroups = new Map(createDemoState().groups.map((group) => [group.id, group]));
  return {
    profiles: Array.isArray(parsed.profiles) ? parsed.profiles.filter(isAccountProfile) : undefined,
    groups: assignMissingInviteCodes(groups.map((group) => {
      const id = resolveGroupId(group.id);
      const demo = demoGroups.get(id);
      const refreshed = demo && (needsMigration || id !== group.id) ? {
        ...group, ...demo, members: group.members, governance: group.governance ?? demo.governance,
      } : group;
      return addDemoExecutiveHistory({
        ...refreshed,
        roles: refreshed.roles.map((role, index) => role.id ? role : { ...role, id: `legacy-office-${index}` }),
        code: refreshed.code || demo?.code,
        cover: legacyCoverPaths.get(refreshed.cover) ?? refreshed.cover,
        flag: refreshed.flag ?? (parsed.version !== storageVersion ? demo?.flag : undefined),
        anthem: refreshed.anthem ?? (parsed.version !== storageVersion ? demo?.anthem : undefined),
        rules: isGroupRules(refreshed.rules) ? refreshed.rules : needsMigration || parsed.version === 2 ? demo?.rules : undefined,
        governance: isGovernanceState(refreshed.governance) ? refreshed.governance : undefined,
        activity: isGroupActivity(refreshed.activity) ? refreshed.activity : undefined,
        admissionRequests: Array.isArray(refreshed.admissionRequests) ? refreshed.admissionRequests.filter(isAdmissionRequest) : undefined,
      });
    })),
  };
}

export function loadState(storageKey = prototypeStorageKey): State {
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (saved) return parseState(saved) ?? createDemoState();
  } catch {
    return createDemoState();
  }

  return createDemoState();
}

export function saveState(state: State, storageKey = prototypeStorageKey): void {
  try {
    // Replace the original entry so attached media are stored only once.
    window.localStorage.setItem(storageKey, JSON.stringify({ version: storageVersion, ...state }));
  } catch (error) {
    if (error instanceof Error && error.name === 'QuotaExceededError') {
      throw new Error('O navegador ficou sem espaço para guardar os dados. Experimenta anexar ficheiros mais pequenos.');
    }

    throw new Error('O navegador não conseguiu guardar as alterações.');
  }
}

function randomHex(byteCount: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function makeInviteCode(groups: Group[]): string {
  let code = randomHex(4).toUpperCase();
  while (groups.some((group) => group.code?.toUpperCase() === code)) code = randomHex(4).toUpperCase();
  return code;
}

export function createGroup(state: State, input: GroupInput, actor: Person = currentUser): { state: State; group: Group } {
  const name = input.name.trim();
  if (!name) throw new Error('Escreve o nome do grupo.');

  const roles: Role[] = [];
  if (input.model !== 'assembly') {
    if (input.termMonths !== undefined && !isGroupTermMonths(input.termMonths)) {
      throw new Error('Escolhe uma duração entre 1 e 12 meses.');
    }
    const offices = input.offices.map((office) => office.trim()).filter(Boolean);
    if (offices.length > maximumGroupOffices) throw new Error(getGroupOfficeLimitMessage(input.model));
    const presidential = input.model === 'presidential';
    roles.push({ id: crypto.randomUUID(), title: presidential ? 'Presidente' : 'Rei', personId: actor.id, kind: presidential ? 'president' : 'king' });
    const position = presidential ? 'Ministro' : 'Conselheiro';
    for (const area of offices) {
      roles.push({ id: crypto.randomUUID(), title: `${position} · ${area}`, kind: presidential ? 'minister' : 'councilor' });
    }
  }

  const group: Group = {
    id: randomHex(16),
    name,
    description: input.description.trim(),
    visibility: input.visibility,
    model: input.model,
    termMonths: input.model === 'assembly' ? undefined : input.termMonths ?? maximumGroupTermMonths,
    cover: coverImages[state.groups.length % coverImages.length],
    photo: input.photo,
    flag: input.flag,
    anthem: input.anthem,
    members: [actor],
    roles,
    code: makeInviteCode(state.groups),
    createdAt: new Date().toISOString(),
    rules: createRules(input, actor),
  };

  return { state: { ...state, groups: [...state.groups, group] }, group };
}

function joinOrRequestMembership(state: State, group: Group, actor: Person): GroupJoinResult {
  if (group.archived) throw new Error('Este grupo está encerrado.');
  if (isGroupMember(group, actor.id)) return { state, group, status: 'joined' };

  const direct = !requiresAdmissionApproval(group);
  const updated = direct ? approveDirectAdmission({ ...group, members: [...group.members, actor] }, actor.id)
    : requestAdmission(group, actor);
  return {
    state: { ...state, groups: state.groups.map((candidate) => candidate.id === group.id ? updated : candidate) },
    group: updated,
    status: direct ? 'joined' : 'requested',
  };
}

export function joinGroup(state: State, id: string, actor: Person = currentUser): GroupJoinResult {
  const resolvedId = resolveGroupId(id);
  const group = state.groups.find((candidate) => candidate.id === resolvedId);
  if (!group) throw new Error('Não foi possível encontrar esse grupo.');
  if (group.visibility === 'private' && !isGroupMember(group, actor.id)) {
    throw new Error('Este grupo é privado. Usa um código de convite para aderir.');
  }

  return joinOrRequestMembership(state, group, actor);
}

export function joinByCode(state: State, code: string, actor: Person = currentUser): GroupJoinResult {
  const normalized = code.trim().toUpperCase();
  const group = normalized && state.groups.find((candidate) => candidate.code?.toUpperCase() === normalized);
  if (!group) throw new Error('Código inválido. Confirma o código de convite e tenta novamente.');

  return joinOrRequestMembership(state, group, actor);
}

export function getCover(group: Group): string {
  return group.photo || group.cover || coverImages[0];
}

export function formatModel(model: Model): string {
  return governance[model].label;
}
