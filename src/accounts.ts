import { getGroupLeaderId } from './domain';
import type { Person, State } from './domain';
import { incorrectCurrentPasswordMessage, validatePasswordStrength } from './passwords';
import { getNationalityCode } from './nationalities';

export type Gender = 'male' | 'female' | 'other' | 'prefer_not_to_say';

export type AccountProfile = Person & {
  customInitials?: string;
  email?: string;
  bio?: string;
  birthDate?: string;
  gender?: Gender;
  nationality?: string;
};

type PasswordCredential = { salt: string; hash: string };
export type StoredAccount = AccountProfile & { credential?: PasswordCredential; deleted?: boolean };
export type AccountProfileInput = {
  name: string;
  email: string;
  bio: string;
  birthDate: string;
  gender: Gender | '';
  nationality: string;
  customInitials?: string;
};
export type AccountRegistrationInput = AccountProfileInput & { password: string };
export type AccountPasswordInput = { currentPassword: string; newPassword: string };

const demoAccountId = 'ines-almeida';
const demoEmail = 'ines@demo.tertulia.test';
const passwordIterations = 600_000;
const lisbonCalendar = new Intl.DateTimeFormat('pt-PT', {
  timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function normalizedEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function getEmailError(email: string): string | undefined {
  const address = normalizedEmail(email);
  if (!address) return 'Escreve o teu e-mail.';
  if (!/^[^\s@]+@[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)*$/.test(address)) {
    return 'Escreve um endereço de e-mail válido.';
  }
}

function normalizedName(name: string): string {
  const displayName = name.trim();
  if (!displayName) throw new Error('Escreve o teu nome.');
  return displayName;
}

function validatedEmail(state: State, email: string, accountId?: string): string {
  const error = getEmailError(email);
  if (error) throw new Error(error);
  const address = normalizedEmail(email);

  if ((address === demoEmail && accountId !== demoAccountId) || state.profiles?.some((profile) => (
    profile.id !== accountId && profile.email && normalizedEmail(profile.email) === address
  ))) {
    throw new Error('Já existe uma conta de teste com esse e-mail. Podes entrar com esse endereço.');
  }
  return address;
}

export function profileInitials(name: string): string {
  const words = name.trim().split(/\s+/);
  const first = Array.from(words[0])[0] ?? '';
  const last = words.length > 1 ? Array.from(words[words.length - 1])[0] : '';
  return `${first}${last}`.toLocaleUpperCase('pt-PT');
}

function normalizedInitials(value?: string) {
  return value?.trim().toLocaleUpperCase('pt-PT').normalize('NFC') || undefined;
}

export function getInitialsError(value?: string) {
  const initials = normalizedInitials(value);
  if (initials && !/^\p{L}{1,4}$/u.test(initials)) return 'Escreve até quatro letras.';
}

function isGender(value: unknown): value is Gender {
  return value === 'male' || value === 'female' || value === 'other' || value === 'prefer_not_to_say';
}

function validatedGender(value: Gender | ''): Gender {
  if (!isGender(value)) throw new Error('Escolhe uma opção em Género.');
  return value;
}

function isCredential(value: unknown): value is PasswordCredential {
  if (!value || typeof value !== 'object') return false;
  const credential = value as Record<string, unknown>;
  return typeof credential.salt === 'string' && /^[a-f0-9]{32}$/.test(credential.salt) &&
    typeof credential.hash === 'string' && /^[a-f0-9]{64}$/.test(credential.hash);
}

export function isAccountProfile(value: unknown): value is StoredAccount {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const profile = value as Record<string, unknown>;
  return ['id', 'name', 'initials', 'color'].every((key) => typeof profile[key] === 'string') &&
    ['email', 'bio', 'birthDate', 'nationality'].every((key) => profile[key] === undefined || typeof profile[key] === 'string') &&
    (profile.customInitials === undefined || (typeof profile.customInitials === 'string' && !getInitialsError(profile.customInitials))) &&
    (profile.gender === undefined || isGender(profile.gender)) &&
    (profile.deleted === undefined || typeof profile.deleted === 'boolean') &&
    (profile.credential === undefined || isCredential(profile.credential));
}

export function getAgeFromBirthDate(birthDate: string, now = new Date()): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || birthDate.startsWith('0000')) return undefined;
  const date = new Date(`${birthDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== birthDate) return undefined;

  const parts = lisbonCalendar.formatToParts(now);
  const part = (type: 'day' | 'month' | 'year') => Number(parts.find((entry) => entry.type === type)?.value);
  const [year, month, day] = birthDate.split('-').map(Number);
  const beforeBirthday = part('month') < month || (part('month') === month && part('day') < day);
  const age = part('year') - year - Number(beforeBirthday);
  return age >= 0 ? age : undefined;
}

function validatedBirthDate(value: string): string {
  const birthDate = value.trim();
  if (getAgeFromBirthDate(birthDate) === undefined) throw new Error('Escolhe uma data de nascimento válida.');
  return birthDate;
}

function validatedNationality(value: string): string {
  const nationality = getNationalityCode(value);
  if (!nationality) throw new Error('Escolhe um país na lista de nacionalidades.');
  return nationality;
}

export function prepareProfileDetails(input: Pick<AccountProfileInput, 'name' | 'birthDate' | 'gender' | 'nationality' | 'bio' | 'customInitials'>) {
  const initialsError = getInitialsError(input.customInitials);
  if (initialsError) throw new Error(initialsError);
  return {
    name: normalizedName(input.name),
    birthDate: validatedBirthDate(input.birthDate),
    gender: validatedGender(input.gender),
    nationality: validatedNationality(input.nationality),
    bio: input.bio.trim() || undefined,
    customInitials: normalizedInitials(input.customInitials),
  };
}

function publicProfile(account: StoredAccount): AccountProfile {
  const { email, bio, birthDate, gender, nationality, customInitials } = account;
  return { ...toPerson(account), email, bio, birthDate, gender, nationality, customInitials };
}

export function getAccountProfile(state: State, actor: Person): AccountProfile {
  const saved = state.profiles?.find((profile) => profile.id === actor.id);
  if (saved) return publicProfile(saved);
  return { ...toPerson(actor), email: actor.id === demoAccountId ? demoEmail : undefined };
}

function toPerson({ id, name, initials, color }: Person): Person {
  return { id, name, initials, color };
}

function findStoredAccountByEmail(state: State, email: string, demoUser: Person): StoredAccount | undefined {
  const address = normalizedEmail(email);
  if (!address) return undefined;
  const saved = state.profiles?.find((profile) => !profile.deleted && profile.email && normalizedEmail(profile.email) === address);
  if (saved) return saved;
  const savedDemo = state.profiles?.find((profile) => profile.id === demoAccountId);
  return address === demoEmail && !savedDemo?.email && !savedDemo?.deleted ? savedDemo ?? demoUser : undefined;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function derivePasswordHash(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = Uint8Array.from(salt.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
  const hash = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: passwordIterations }, key, 256);
  return bytesToHex(new Uint8Array(hash));
}

async function createCredential(password: string): Promise<PasswordCredential> {
  const validation = validatePasswordStrength(password);
  if (validation) throw new Error(validation);
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await derivePasswordHash(password, salt) };
}

function credentialsMatch(first?: PasswordCredential, second?: PasswordCredential): boolean {
  return first?.salt === second?.salt && first?.hash === second?.hash;
}

export async function authenticateAccount(
  state: State,
  email: string,
  password: string,
  demoUser: Person,
  readLatest?: () => State,
): Promise<Person | undefined> {
  const account = findStoredAccountByEmail(state, email, demoUser);
  if (!account) return undefined;
  const { credential } = account;
  if (credential) {
    if (!password || await derivePasswordHash(password, credential.salt) !== credential.hash) return undefined;
  } else if (password) {
    return undefined;
  }

  const latest = findStoredAccountByEmail(readLatest?.() ?? state, email, demoUser);
  if (latest?.id === account.id && credentialsMatch(latest.credential, credential)) return toPerson(latest);
  return undefined;
}

function saveProfile(state: State, profile: StoredAccount): State {
  const profiles = state.profiles ?? [];
  const nextProfiles = profiles.some((entry) => entry.id === profile.id)
    ? profiles.map((entry) => entry.id === profile.id ? profile : entry)
    : [...profiles, profile];
  return { ...state, profiles: nextProfiles };
}

export async function registerAccount(
  state: State,
  input: AccountRegistrationInput,
  readLatest?: () => State,
): Promise<{ state: State; profile: AccountProfile }> {
  const details = prepareProfileDetails(input);
  const email = validatedEmail(state, input.email);
  const credential = await createCredential(input.password);
  const latest = readLatest?.() ?? state;
  if (latest !== state) validatedEmail(latest, input.email);
  const account: StoredAccount = {
    id: crypto.randomUUID(),
    ...details,
    initials: details.customInitials ?? profileInitials(details.name),
    color: '#d7e3ca',
    email,
    credential,
  };
  return { state: saveProfile(latest, account), profile: publicProfile(account) };
}

export function updateAccountProfile(state: State, actor: Person, input: AccountProfileInput): { state: State; profile: AccountProfile } {
  const previous = getAccountProfile(state, actor);
  const details = prepareProfileDetails(input);
  const profile: AccountProfile = {
    ...previous,
    ...details,
    initials: details.customInitials ?? profileInitials(details.name),
    email: validatedEmail(state, input.email, actor.id),
  };
  const credential = state.profiles?.find((entry) => entry.id === actor.id)?.credential;
  return { state: saveProfile(updateGroupMemberIdentity(state, profile), { ...profile, credential }), profile };
}

export function updateGroupMemberIdentity(state: State, { id, name, initials }: Person): State {
  const groups = state.groups.map((group) => {
    const needsUpdate = (person: Person) => person.id === id && (person.name !== name || person.initials !== initials);
    const member = group.members.some(needsUpdate);
    const hasPendingRequest = group.admissionRequests?.some((request) => request.status === 'pending' && needsUpdate(request.applicant));
    if (!member && !hasPendingRequest) return group;

    return {
      ...group,
      members: member ? group.members.map((entry) => needsUpdate(entry) ? { ...entry, name, initials } : entry) : group.members,
      admissionRequests: hasPendingRequest ? group.admissionRequests?.map((request) => (
        request.status === 'pending' && needsUpdate(request.applicant)
          ? { ...request, applicant: { ...request.applicant, name, initials } } : request
      )) : group.admissionRequests,
    };
  });
  return groups.some((group, index) => group !== state.groups[index]) ? { ...state, groups } : state;
}

export function hasAccountPassword(state: State, actorId: string): boolean {
  return Boolean(state.profiles?.find((profile) => profile.id === actorId)?.credential);
}

export async function changeAccountPassword(
  state: State,
  actor: Person,
  input: AccountPasswordInput,
  readLatest?: () => State,
): Promise<State> {
  const existing = state.profiles?.find((profile) => profile.id === actor.id);
  if (!getAccountProfile(state, actor).email) {
    throw new Error('Guarda um e-mail no perfil antes de definires uma palavra-passe.');
  }
  if (existing?.credential && (!input.currentPassword ||
    await derivePasswordHash(input.currentPassword, existing.credential.salt) !== existing.credential.hash)) {
    throw new Error(incorrectCurrentPasswordMessage);
  }

  const credential = await createCredential(input.newPassword);
  const latest = readLatest?.() ?? state;
  const current = latest.profiles?.find((profile) => profile.id === actor.id);
  if (!credentialsMatch(existing?.credential, current?.credential)) {
    throw new Error('A palavra-passe mudou entretanto. Tenta novamente.');
  }
  return saveProfile(latest, { ...getAccountProfile(latest, actor), credential });
}

export function deleteDemoAccount(state: State, actor: Person): State {
  const ownedGroup = state.groups.find((group) => !group.archived
    && (getGroupLeaderId(group) === actor.id || group.governance?.delegateId === actor.id));
  if (ownedGroup) {
    throw new Error('Passa primeiro o cargo de titular a outro membro antes de eliminares a conta.');
  }

  const anonymiseName = (authorId: string, authorName: string) => (
    authorId === actor.id ? 'Membro eliminado' : authorName
  );
  const groups = state.groups.map((group) => {
    const member = group.members.some((entry) => entry.id === actor.id);
    const rules = group.rules ? {
      decrees: group.rules.decrees.map((decree) => ({
        ...decree,
        versions: decree.versions.map((version) => version.authorId === actor.id
          ? { ...version, authorName: 'Membro eliminado' } : version),
      })),
      constitution: group.rules.constitution.map((version) => version.authorId === actor.id
        ? { ...version, authorName: 'Membro eliminado' } : version),
    } : group.rules;
    const activity = group.activity ? {
      ...group.activity,
      events: group.activity.events?.map((event) => {
        if (!event.responses || !(actor.id in event.responses)) return event;
        const responses = { ...event.responses };
        delete responses[actor.id];
        return { ...event, responses };
      }),
      eventPosts: group.activity.eventPosts && Object.fromEntries(Object.entries(group.activity.eventPosts).map(([eventId, posts]) => [
        eventId,
        posts.map((post) => post.authorId === actor.id ? { ...post, authorName: 'Membro eliminado' } : post),
      ])),
      notifications: group.activity.notifications?.map((notification) => ({
        ...notification,
        recipientIds: notification.recipientIds.filter((id) => id !== actor.id),
      })).filter((notification) => notification.recipientIds.length > 0),
      gossipQuota: group.activity.gossipQuota?.filter((quota) => quota.memberId !== actor.id),
    } : group.activity;

    return {
      ...group,
      memberCount: group.memberCount === undefined ? undefined : Math.max(0, group.memberCount - (member ? 1 : 0)),
      members: group.members.filter((entry) => entry.id !== actor.id),
      roles: group.roles.map((role) => role.personId === actor.id ? { ...role, personId: undefined } : role),
      admissionRequests: group.admissionRequests?.filter((request) => request.applicant.id !== actor.id)
        .map((request) => {
          if (!(actor.id in request.votes)) return request;
          const votes = { ...request.votes };
          delete votes[actor.id];
          return { ...request, votes };
        }),
      communications: group.communications?.map((communication) => ({
        ...communication,
        authorName: anonymiseName(communication.authorId, communication.authorName),
      })),
      decreeProposals: group.decreeProposals?.map((proposal) => ({
        ...proposal,
        authorName: anonymiseName(proposal.authorId, proposal.authorName),
      })),
      rules,
      activity,
      governance: group.governance ? {
        ...group.governance,
        delegateId: group.governance.delegateId === actor.id ? undefined : group.governance.delegateId,
        history: group.governance.history.map((snapshot) => ({
          ...snapshot,
          memberNames: snapshot.memberNames
            ? { ...snapshot.memberNames, ...(snapshot.memberNames[actor.id] ? { [actor.id]: 'Membro eliminado' } : {}) }
            : snapshot.memberNames,
        })),
      } : group.governance,
    };
  });

  const anonymized: StoredAccount = {
    id: actor.id,
    name: 'Membro eliminado',
    initials: 'ME',
    customInitials: 'ME',
    color: '#d7e3ca',
    deleted: true,
  };
  const profiles = state.profiles ?? [];
  const nextProfiles = profiles.some((profile) => profile.id === actor.id)
    ? profiles.map((profile) => profile.id === actor.id ? anonymized : profile)
    : [...profiles, anonymized];
  return { ...state, groups, profiles: nextProfiles };
}
