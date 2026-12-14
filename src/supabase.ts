import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { getEmailError, normalizedEmail, prepareProfileDetails, profileInitials } from './accounts';
import type { AccountPasswordInput, AccountProfile, AccountProfileInput, AccountRegistrationInput, Gender } from './accounts';
import { incorrectCurrentPasswordMessage, validatePasswordStrength } from './passwords';
import type { Group, GroupInput, Person, Role } from './domain';
import type { EventInput, EventResponse, EventScope, SharedCalendar } from './activity';
import type { ElectionDraft, ExecutiveSnapshot } from './governance';
import type { SharedElectionState } from './sharedElections';
import type { OfficialContent } from './officialContent';
import type { OfficialNotification } from './officialNotifications';
import type { ZanzaAwardState } from './ZanzaAwardPanel';
import type { ZanzaCouncilState } from './ZanzaCouncilPanel';
import type { GroupExpulsionsState } from './GroupMembersPanel';
import type { GroupMemberJourneys } from './GroupMemberDirectory';
import type { PresidentialNicknameRound } from './PresidentialNickname';
import type { GroupMotionsState, MotionKind } from './GroupMotionsPanel';
import type { ConstitutionState } from './GroupConstitutionPanel';
import type { AgendaPollsState } from './AgendaPollsPanel';
import type { EventPostAction, SharedSocialSection, SharedSocialState } from './sharedSocial';
import type { AdminGossipPost } from './adminGossip';
import { isSupabasePublicKey } from './supabaseKey';

type ProfileRow = {
  id: string;
  display_name: string;
  birth_date: string;
  gender: Gender;
  nationality: string;
  bio: string | null;
  avatar_initials?: string | null;
};

type ProfileDetails = Omit<ProfileRow, 'id' | 'avatar_initials'>;
export type SharedGroupWorkspace = { groups: Group[]; people: Person[]; isAdmin: boolean };
export type SharedGroupJoin = { groupId: string; status: 'joined' | 'requested' };
export type PresidentialDraft = { id: string; name: string; token: string; status: 'pending' | 'accepted' | 'declined'; nomineeName: string | null };
export type PresidentialInvite = {
  name: string; creatorName: string; status: PresidentialDraft['status'] | 'activated';
  verificationCode: string | null; groupId: string | null;
};
type GroupIdentifier = { p_group_id: string };
type AdmissionIdentifier = GroupIdentifier & { p_request_id: string };
type Database = {
  public: {
    Tables: { profiles: { Row: ProfileRow; Insert: never; Update: Partial<Omit<ProfileRow, 'id'>>; Relationships: [] } };
    Views: Record<string, never>;
    Functions: {
      tz_group_workspace: { Args: Record<never, never>; Returns: SharedGroupWorkspace };
      tz_create_group: { Args: GroupIdentifier & { p_input: GroupInput }; Returns: SharedGroupJoin };
      tz_create_presidential_draft: { Args: { p_draft_id: string; p_input: GroupInput }; Returns: string };
      tz_presidential_drafts: { Args: Record<never, never>; Returns: PresidentialDraft[] };
      tz_presidential_invite: { Args: { p_token: string; p_accept?: boolean }; Returns: PresidentialInvite };
      tz_replace_presidential_invite: { Args: { p_draft_id: string; p_token: string }; Returns: string };
      tz_confirm_first_president: { Args: { p_draft_id: string; p_token: string; p_verification_code: string }; Returns: string };
      tz_read_presidential_draft: { Args: { p_draft_id: string; p_token: string }; Returns: GroupInput };
      tz_edit_presidential_draft: { Args: { p_draft_id: string; p_token: string; p_input: GroupInput }; Returns: string };
      tz_delete_presidential_draft: { Args: { p_draft_id: string; p_token: string }; Returns: undefined };
      tz_leave_group: { Args: GroupIdentifier; Returns: undefined };
      tz_group_expulsions: { Args: GroupIdentifier; Returns: GroupExpulsionsState | null };
      tz_group_member_journeys: { Args: GroupIdentifier; Returns: GroupMemberJourneys };
      tz_group_member_journeys_with_appointments: { Args: GroupIdentifier; Returns: GroupMemberJourneys };
      tz_group_member_journeys_with_current_ministers: { Args: GroupIdentifier; Returns: GroupMemberJourneys };
      tz_start_group_expulsion: { Args: GroupIdentifier & { p_member_id: string }; Returns: undefined };
      tz_vote_group_expulsion: { Args: GroupIdentifier & { p_expulsion_id: string; p_approved: boolean }; Returns: undefined };
      tz_group_motions: { Args: GroupIdentifier; Returns: GroupMotionsState };
      tz_group_constitution: { Args: GroupIdentifier; Returns: ConstitutionState };
      tz_open_constitution_ballot: {
        Args: GroupIdentifier & { p_base_version: number; p_text: string; p_duration_minutes: number };
        Returns: undefined;
      };
      tz_vote_constitution_ballot: {
        Args: GroupIdentifier & { p_ballot_id: string; p_approved: boolean };
        Returns: undefined;
      };
      tz_propose_group_motion: { Args: GroupIdentifier & { p_kind: MotionKind; p_office_id: string; p_reason: string }; Returns: undefined };
      tz_support_group_motion: { Args: GroupIdentifier & { p_motion_id: string }; Returns: undefined };
      tz_cancel_group_motion: { Args: GroupIdentifier & { p_motion_id: string }; Returns: undefined };
      tz_open_group_motion: { Args: GroupIdentifier & { p_motion_id: string; p_present_ids: string[]; p_duration_minutes: number }; Returns: undefined };
      tz_vote_group_motion: { Args: GroupIdentifier & { p_motion_id: string; p_approved: boolean }; Returns: undefined };
      tz_handover_group: { Args: GroupIdentifier & { p_successor_id: string; p_expected_revision: number }; Returns: undefined };
      tz_group_handover_history: { Args: GroupIdentifier; Returns: { startedAt: string; history: ExecutiveSnapshot[] } };
      tz_group_presidential_nicknames: { Args: GroupIdentifier; Returns: PresidentialNicknameRound[] };
      tz_propose_presidential_nickname: {
        Args: GroupIdentifier & { p_handover_id: string; p_nickname: string }; Returns: undefined;
      };
      tz_vote_presidential_nickname: {
        Args: GroupIdentifier & { p_handover_id: string; p_option_id: string }; Returns: undefined;
      };
      tz_group_elections: { Args: GroupIdentifier; Returns: SharedElectionState };
      tz_update_group_term_months: { Args: GroupIdentifier & { p_term_months: number }; Returns: undefined };
      tz_propose_election: { Args: GroupIdentifier & { p_draft: ElectionDraft }; Returns: undefined };
      tz_support_election: { Args: GroupIdentifier & { p_election_id: string }; Returns: undefined };
      tz_withdraw_election: { Args: GroupIdentifier & { p_election_id: string }; Returns: undefined };
      tz_vote_in_election: { Args: GroupIdentifier & { p_election_id: string; p_option_id: string }; Returns: undefined };
      tz_group_zanza_awards: { Args: GroupIdentifier; Returns: ZanzaAwardState };
      tz_start_zanza_award: { Args: GroupIdentifier & { p_year: number; p_duration_minutes: number }; Returns: undefined };
      tz_support_zanza_award: { Args: GroupIdentifier & { p_round_id: string }; Returns: undefined };
      tz_withdraw_zanza_award: { Args: GroupIdentifier & { p_round_id: string }; Returns: undefined };
      tz_vote_zanza_award: { Args: GroupIdentifier & { p_round_id: string; p_candidate_id: string }; Returns: undefined };
      tz_publish_zanza_award: { Args: GroupIdentifier & { p_round_id: string }; Returns: undefined };
      tz_decide_zanza_award: { Args: GroupIdentifier & { p_round_id: string; p_candidate_id: string }; Returns: undefined };
      tz_accredit_zanza_award: { Args: GroupIdentifier & { p_round_id: string }; Returns: undefined };
      tz_group_zanza_council: { Args: GroupIdentifier; Returns: ZanzaCouncilState };
      tz_nominate_zanza_council: { Args: GroupIdentifier & { p_nominees: Record<string, string>; p_duration_minutes: number }; Returns: undefined };
      tz_vote_zanza_council: { Args: GroupIdentifier & { p_nominee_id: string; p_approved: boolean }; Returns: undefined };
      tz_shared_calendars: { Args: Record<never, never>; Returns: Record<string, SharedCalendar> };
      tz_save_shared_event: { Args: GroupIdentifier & { p_event_id: string; p_input: EventInput; p_create: boolean }; Returns: undefined };
      tz_respond_shared_event: { Args: GroupIdentifier & { p_event_id: string; p_response: EventResponse }; Returns: undefined };
      tz_cancel_shared_event: { Args: GroupIdentifier & { p_event_id: string }; Returns: undefined };
      tz_cancel_shared_event_scope: { Args: GroupIdentifier & { p_event_id: string; p_scope: EventScope }; Returns: undefined };
      tz_group_agenda_polls: { Args: GroupIdentifier; Returns: AgendaPollsState };
      tz_open_agenda_poll: {
        Args: GroupIdentifier & { p_poll_id: string; p_question: string; p_options: string[]; p_duration_hours: number; p_event_id: string | null };
        Returns: undefined;
      };
      tz_vote_agenda_poll: { Args: GroupIdentifier & { p_poll_id: string; p_option: number }; Returns: undefined };
      tz_group_shared_social: { Args: GroupIdentifier & { p_section: SharedSocialSection }; Returns: SharedSocialState };
      tz_write_event_post: {
        Args: GroupIdentifier & { p_event_id: string; p_post_id: string; p_action: EventPostAction; p_text: string | null };
        Returns: undefined;
      };
      tz_publish_shared_gossip: { Args: GroupIdentifier & { p_text: string }; Returns: undefined };
      tz_admin_gossip_posts: { Args: { p_group_id: string | null }; Returns: AdminGossipPost[] };
      tz_moderate_gossip: { Args: { p_post_id: string; p_hidden: boolean; p_reason: string | null }; Returns: undefined };
      tz_delete_account: { Args: { p_user_id: string }; Returns: undefined };
      tz_group_official_content: { Args: GroupIdentifier; Returns: OfficialContent };
      tz_official_notifications: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_expulsions: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_motions: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_admissions: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_elections: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_term_settings: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_council_terms: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_agenda_polls: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_model_changes: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_admission_inbox: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_presidential_nicknames: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_official_notifications_with_zanza_awards: { Args: Record<never, never>; Returns: OfficialNotification[] };
      tz_submit_decree: {
        Args: GroupIdentifier & { p_decree_id: string | null; p_version: number; p_title: string; p_text: string; p_proposal: boolean };
        Returns: undefined;
      };
      tz_decide_decree: { Args: GroupIdentifier & { p_proposal_id: string; p_approved: boolean }; Returns: undefined };
      tz_publish_communication: { Args: GroupIdentifier & { p_title: string; p_text: string }; Returns: undefined };
      tz_join_group: { Args: { p_group_id?: string; p_code?: string }; Returns: SharedGroupJoin };
      tz_vote_on_admission: { Args: AdmissionIdentifier & { p_vote: 'yes' | 'no' }; Returns: unknown };
      tz_decide_admission: { Args: AdmissionIdentifier & { p_approved: boolean }; Returns: unknown };
      tz_set_group_archived: { Args: GroupIdentifier & { p_archived: boolean }; Returns: { groupId: string; archived: boolean } };
      tz_update_group_executive: {
        Args: GroupIdentifier & { p_roles: Role[]; p_expected_revision: number; p_delegate_id: string | null };
        Returns: { groupId: string; executiveRevision: number };
      };
      tz_update_group_identity: {
        Args: GroupIdentifier & { p_identity: Partial<Record<'name' | 'description' | 'photo' | 'flag' | 'anthem', string | null>> };
        Returns: { groupId: string };
      };
    };
  };
};

export type AccountClient = SupabaseClient<Database>;

const baseProfileColumns = 'id,display_name,birth_date,gender,nationality,bio';
const profileColumns = `${baseProfileColumns},avatar_initials`;

function getAccountConfiguration():
  { mode: 'demo' } | { mode: 'unconfigured' } | { mode: 'supabase'; client: AccountClient; project: string } {
  const projectUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!projectUrl && !key && (import.meta.env.DEV || import.meta.env.VITE_ACCOUNT_MODE === 'demo')) {
    return { mode: 'demo' };
  }
  if (!projectUrl || !key || !isSupabasePublicKey(key)) return { mode: 'unconfigured' };

  try {
    const url = new URL(projectUrl);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return { mode: 'unconfigured' };
    const client = createClient<Database>(projectUrl, key, {
      auth: { flowType: 'implicit' },
    });
    return { mode: 'supabase', client, project: url.host };
  } catch {
    return { mode: 'unconfigured' };
  }
}

export const accountConfiguration = getAccountConfiguration();

export function getAuthRedirectUrl() {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin);
  url.searchParams.set('auth', 'confirm');
  return url.href;
}

export function getAuthErrorMessage(error: { code?: string }, fallback: string) {
  switch (error.code) {
    case 'email_not_confirmed': return 'Confirma o teu e-mail antes de iniciar sessão.';
    case 'invalid_credentials': return 'O e-mail ou a palavra-passe estão incorretos.';
    case 'current_password_invalid': return incorrectCurrentPasswordMessage;
    case 'current_password_required': return 'Introduz a palavra-passe atual.';
    case 'weak_password': return 'Escolhe uma palavra-passe mais forte e tenta novamente.';
    case 'same_password': return 'Escolhe uma palavra-passe diferente da atual.';
    case 'user_already_exists':
    case 'email_exists': return 'Já existe uma conta com este endereço de e-mail.';
    case 'email_address_invalid': return 'Escreve um endereço de e-mail válido.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit': return 'Foram feitas demasiadas tentativas. Espera um pouco e tenta novamente.';
    case 'reauthentication_needed': return 'Volta a iniciar sessão antes de alterares a palavra-passe.';
    default: return fallback;
  }
}

function profileFromRow(row: ProfileRow, email?: string): AccountProfile {
  return {
    id: row.id,
    name: row.display_name,
    initials: row.avatar_initials ?? profileInitials(row.display_name),
    customInitials: row.avatar_initials ?? undefined,
    color: '#d7e3ca',
    email,
    birthDate: row.birth_date,
    gender: row.gender,
    nationality: row.nationality,
    bio: row.bio ?? undefined,
  };
}

function profileDetails(details: ReturnType<typeof prepareProfileDetails>): ProfileDetails {
  return {
    display_name: details.name,
    birth_date: details.birthDate,
    gender: details.gender,
    nationality: details.nationality,
    bio: details.bio ?? null,
  };
}

function initialsColumnMissing(error?: { code: string } | null) {
  return error?.code === '42703' || error?.code === 'PGRST204';
}

export async function readSupabaseProfile(client: AccountClient, user: Pick<User, 'id' | 'email'>, signal: AbortSignal) {
  const result = await client.from('profiles').select(profileColumns).eq('id', user.id).abortSignal(signal).single();
  const { data, error } = initialsColumnMissing(result.error) && !signal.aborted
    ? await client.from('profiles').select(baseProfileColumns).eq('id', user.id).abortSignal(signal).single() : result;
  if (error || !data) throw new Error('Não foi possível carregar o teu perfil.');
  return profileFromRow(data, user.email);
}

export async function registerSupabaseAccount(client: AccountClient, input: AccountRegistrationInput) {
  const validation = validatePasswordStrength(input.password);
  if (validation) throw new Error(validation);
  const details = profileDetails(prepareProfileDetails(input));
  const { error: schemaError } = await client.from('profiles').select('id').limit(0);
  // An anonymous account cannot read profiles. A missing table must stop signup before Auth writes a user.
  if (schemaError?.code === 'PGRST205' || schemaError?.code === '42P01') {
    throw new Error('O registo ainda está a ser preparado. Tenta novamente mais tarde.');
  }
  if (schemaError && schemaError.code !== '42501') {
    throw new Error('Não foi possível verificar se o registo está disponível. Tenta novamente.');
  }

  const { data, error } = await client.auth.signUp({
    email: normalizedEmail(input.email),
    password: input.password,
    options: { data: details, emailRedirectTo: getAuthRedirectUrl() },
  });
  if (error) throw new Error(getAuthErrorMessage(error, 'Não foi possível criar a conta. Tenta novamente.'));
  return data;
}

export async function saveSupabaseProfile(
  client: AccountClient, profile: AccountProfile, input: AccountProfileInput, onSaved: (profile: AccountProfile) => void,
) {
  const details = prepareProfileDetails(input);
  const patch = profileDetails(details);
  const email = normalizedEmail(input.email);
  const invalidEmail = getEmailError(email);
  if (invalidEmail) return invalidEmail;

  const result = await client.from('profiles').update({ ...patch, avatar_initials: details.customInitials ?? null })
    .eq('id', profile.id).select(profileColumns).single();
  if (details.customInitials && initialsColumnMissing(result.error)) return 'Ainda não é possível guardar iniciais personalizadas.';
  const { data, error } = initialsColumnMissing(result.error)
    ? await client.from('profiles').update(patch).eq('id', profile.id).select(baseProfileColumns).single() : result;
  if (error || !data) return 'Não foi possível guardar os dados do perfil.';
  onSaved(profileFromRow(data, profile.email));

  if (email === normalizedEmail(profile.email ?? '')) return undefined;
  const { data: session, error: sessionError } = await client.auth.getSession();
  if (sessionError || session.session?.user.id !== profile.id) {
    return 'Os dados do perfil foram guardados. Volta a iniciar sessão para alterares o e-mail.';
  }
  const { data: updated, error: emailError } = await client.auth.updateUser({ email }, { emailRedirectTo: getAuthRedirectUrl() });
  if (emailError) {
    return `Os dados do perfil foram guardados. ${getAuthErrorMessage(emailError, 'Não foi possível pedir a alteração de e-mail.')}`;
  }
  if (updated.user.email === email) {
    onSaved(profileFromRow(data, email));
    return undefined;
  }
  return { notice: 'Perfil atualizado. Verifica as caixas de correio para confirmares a alteração do endereço de e-mail.' };
}

export async function changeSupabasePassword(client: AccountClient, userId: string, input: AccountPasswordInput) {
  if (!input.currentPassword) return 'Introduz a palavra-passe atual.';
  const validation = validatePasswordStrength(input.newPassword);
  if (validation) return validation;
  const { data: session, error: sessionError } = await client.auth.getSession();
  if (sessionError || session.session?.user.id !== userId) return 'Volta a iniciar sessão para alterares a palavra-passe.';
  const { error } = await client.auth.updateUser({ current_password: input.currentPassword, password: input.newPassword });
  if (error) return getAuthErrorMessage(error, 'Não foi possível alterar a palavra-passe.');
  return undefined;
}

export async function deleteSupabaseAccount(client: AccountClient) {
  const fallback = 'Não foi possível eliminar a conta. Tenta novamente.';
  try {
    const { data, error } = await client.functions.invoke('delete-account', { method: 'POST' });
    if (error) {
      const response = (error as { context?: Response }).context;
      if (response) {
        const body = await response.json().catch(() => undefined) as { error?: unknown } | undefined;
        if (typeof body?.error === 'string') return body.error;
      }
      return error.message ? 'Não foi possível eliminar a conta. Tenta novamente.' : fallback;
    }
    if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') return data.error;
    return undefined;
  } catch {
    return fallback;
  }
}
