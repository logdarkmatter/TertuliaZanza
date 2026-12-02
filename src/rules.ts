import type { Person } from './domain';

export type RuleVersion = {
  version: number;
  text: string;
  publishedAt: string;
  authorId: string;
  authorName: string;
};

export type DecreeVersion = RuleVersion & { title: string };
export type Decree = { id: string; versions: DecreeVersion[] };
export type DecreeDraft = { title: string; text: string };

export type GroupRules = {
  decrees: Decree[];
  constitution: RuleVersion[];
};

type RuleAuthor = Pick<Person, 'id' | 'name'>;
type InitialRules = { initialDecrees?: DecreeDraft[]; initialConstitution?: string };

export const decreeTitleLimit = 120;
export const decreeTextLimit = 3000;
export const constitutionTextLimit = 8000;

function emptyRules(): GroupRules {
  return { decrees: [], constitution: [] };
}

function requiredText(value: string, limit: number, error: string) {
  const text = value.trim();
  if (!text || text.length > limit) throw new Error(error);
  return text;
}

function constitutionText(value: string) {
  return requiredText(value, constitutionTextLimit, `Escreve uma constituição com até ${constitutionTextLimit} caracteres.`);
}

export function normalizeDecree(draft: DecreeDraft): DecreeDraft {
  return {
    title: requiredText(draft.title, decreeTitleLimit, `Cada decreto precisa de um título com até ${decreeTitleLimit} caracteres.`),
    text: requiredText(draft.text, decreeTextLimit, `Cada decreto precisa de um texto com até ${decreeTextLimit} caracteres.`),
  };
}

function buildVersion(text: string, version: number, author: RuleAuthor, publishedAt = new Date().toISOString()): RuleVersion {
  return { version, text, publishedAt, authorId: author.id, authorName: author.name };
}

function buildDecree(draft: DecreeDraft, author: RuleAuthor, publishedAt?: string): Decree {
  const { title, text } = normalizeDecree(draft);
  return { id: crypto.randomUUID(), versions: [{ ...buildVersion(text, 1, author, publishedAt), title }] };
}

export function createRules(input: InitialRules, actor: RuleAuthor): GroupRules | undefined {
  const publishedAt = new Date().toISOString();
  const decrees = (input.initialDecrees ?? []).map((draft) => buildDecree(draft, actor, publishedAt));
  const initialText = input.initialConstitution?.trim();
  const constitution = initialText ? [buildVersion(constitutionText(initialText), 1, actor, publishedAt)] : [];
  if (!decrees.length && !constitution.length) return;
  return { decrees, constitution };
}

export function publishDecree(rules: GroupRules | undefined, draft: DecreeDraft, actor: RuleAuthor): GroupRules {
  const current = rules ?? emptyRules();
  return { ...current, decrees: [...current.decrees, buildDecree(draft, actor)] };
}

export function reviseDecree(rules: GroupRules | undefined, id: string, previousVersion: number, draft: DecreeDraft, actor: RuleAuthor): GroupRules {
  const current = rules ?? emptyRules();
  const decree = current.decrees.find((entry) => entry.id === id);
  const latest = decree?.versions.at(-1);
  if (!decree || !latest) throw new Error('Decreto indisponível.');
  if (latest.version !== previousVersion) throw new Error('Há uma versão mais recente. Abre de novo a edição.');

  const { title, text } = normalizeDecree(draft);
  if (latest.title === title && latest.text === text) throw new Error('Altera o título ou o texto antes de publicar.');
  const updated = { ...decree, versions: [...decree.versions, { ...buildVersion(text, latest.version + 1, actor), title }] };
  return { ...current, decrees: current.decrees.map((entry) => entry.id === id ? updated : entry) };
}

export function publishConstitution(rules: GroupRules | undefined, text: string, previousVersion: number, actor: RuleAuthor): GroupRules {
  const current = rules ?? emptyRules();
  const latest = current.constitution.at(-1);
  if ((latest?.version ?? 0) !== previousVersion) throw new Error('Há uma versão mais recente. Abre de novo a edição.');

  const normalized = constitutionText(text);
  if (latest?.text === normalized) throw new Error('Altera o texto antes de publicar uma nova versão.');
  return { ...current, constitution: [...current.constitution, buildVersion(normalized, previousVersion + 1, actor)] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isVersion(value: unknown, index: number): value is RuleVersion {
  return isRecord(value) && value.version === index + 1 && typeof value.text === 'string' &&
    typeof value.publishedAt === 'string' && Number.isFinite(Date.parse(value.publishedAt)) &&
    typeof value.authorId === 'string' && typeof value.authorName === 'string';
}

export function isGroupRules(value: unknown): value is GroupRules {
  return isRecord(value) && Array.isArray(value.constitution) && value.constitution.every(isVersion) &&
    Array.isArray(value.decrees) && value.decrees.every((decree: unknown) => (
      isRecord(decree) && typeof decree.id === 'string' && Array.isArray(decree.versions) &&
      decree.versions.length > 0 && decree.versions.every((version: unknown, index: number) => (
        isRecord(version) && typeof version.title === 'string' && isVersion(version, index)
      ))
    ));
}

export function createDemoRules(): GroupRules {
  const author = { id: 'ines-almeida', name: 'Inês Almeida' };
  const publishedAt = '2026-11-27T18:00:00.000Z';
  return {
    constitution: [buildVersion(
      'O Clube do Pôr do Sol junta amigos para caminhar, descobrir sítios novos e partilhar fins de tarde.\n\nTodos os membros podem sugerir encontros e votar nas eleições. O executivo organiza os planos e publica as decisões do grupo.',
      1, author, publishedAt,
    )],
    decrees: [{
      id: 'meeting-point',
      versions: [{
        ...buildVersion('Quem propõe um encontro publica a hora e o ponto de encontro na agenda. Se o plano mudar, avisa o grupo.', 1, author, publishedAt),
        title: 'Ponto de encontro combinado',
      }],
    }],
  };
}
