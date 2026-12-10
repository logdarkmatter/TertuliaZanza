import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Archive, Crown, Globe2, KeyRound, Landmark, LockKeyhole, Plus, UsersRound, X } from 'lucide-react';
import { FieldError, FieldLabel, RequiredMark } from './AccountFields';
import { requiresAdmissionApproval } from './admissions';
import { getGroupOfficeLimitMessage, governance, groupDescriptionLimit, maximumGroupOffices, maximumGroupTermMonths } from './domain';
import type { GroupInput, Model, Visibility } from './domain';
import { useFormValidation } from './formValidation';
import { IdentityMediaFields, useIdentityMedia } from './IdentityMediaFields';
import { constitutionTextLimit, decreeTextLimit, decreeTitleLimit } from './rules';
import type { DecreeDraft } from './rules';
import { RuleTextEditor } from './RuleTextEditor';
import { GroupTermDurationField } from './GroupTermSettings';
import type { AccountClient } from './supabase';
import './dialogs.css';
import './rules.css';

type DialogFrameProps = {
  title: string;
  description: string;
  icon: ReactNode;
  onClose: () => void;
  children: ReactNode;
  compact?: boolean;
  pending?: boolean;
};

function DialogFrame({ title, description, icon, onClose, children, compact, pending }: DialogFrameProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const descriptionId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const opener = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();

    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={compact ? 'td-dialog td-dialog--compact' : 'td-dialog'}
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        // File inputs also emit a cancel event that bubbles to the dialog.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!pending) onClose();
      }}
    >
      <div className="td-dialog__frame">
        <header className="td-dialog__header">
          <span className="td-dialog__icon" aria-hidden="true">{icon}</span>
          <button className="td-dialog__icon-button" type="button" onClick={onClose} aria-label="Fechar" disabled={pending}>
            <X size={20} aria-hidden="true" />
          </button>
          <h2 id={headingId}>{title}</h2>
          <p id={descriptionId}>{description}</p>
        </header>
        {children}
      </div>
    </dialog>
  );
}

type DialogResult = string | void | Promise<string | void>;

function useDialogSubmission(failureMessage: string) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function runSubmission(action: () => DialogResult) {
    if (pending) return false;
    setError('');
    setPending(true);
    try {
      const result = await action();
      setError(result ?? '');
      return !result;
    } catch {
      setError(failureMessage);
      return false;
    } finally {
      setPending(false);
    }
  }

  return { error, setError, pending, runSubmission };
}

const visibilityOptions = [
  { value: 'private', label: 'Privado', description: 'É preciso um convite para encontrar o grupo.', Icon: LockKeyhole },
  { value: 'public', label: 'Público', description: 'O grupo aparece em Descobrir.', Icon: Globe2 },
] as const;

const modelOptions = [
  { value: 'assembly', Icon: UsersRound },
  { value: 'monarchy', Icon: Crown },
  { value: 'presidential', Icon: Landmark },
] as const;

type OfficeModel = Exclude<Model, 'assembly'>;
type OfficeDraft = { id: number; name: string };

const officeLabels = {
  presidential: {
    title: 'Ministérios',
    add: 'Adicionar ministério',
    name: 'Nome do ministério',
    remove: 'Remover ministério',
    placeholder: 'Ex. Cultura',
  },
  monarchy: {
    title: 'Lugares de conselheiro',
    add: 'Adicionar lugar de conselheiro',
    name: 'Nome do lugar de conselheiro',
    remove: 'Remover lugar de conselheiro',
    placeholder: 'Ex. Encontros',
  },
} satisfies Record<OfficeModel, Record<string, string>>;

type CreateDialogProps = {
  onClose: () => void;
  onSubmit: (input: GroupInput, invitePresident: boolean) => DialogResult;
  canInvitePresident?: boolean;
  initialDraft?: GroupInput;
  client?: AccountClient;
};

export function CreateGroupDialog({ onClose, onSubmit, canInvitePresident, initialDraft, client }: CreateDialogProps) {
  const editing = initialDraft !== undefined;
  const [name, setName] = useState(initialDraft?.name ?? '');
  const [description, setDescription] = useState(initialDraft?.description ?? '');
  const [visibility, setVisibility] = useState<Visibility>(initialDraft?.visibility ?? 'private');
  const [model, setModel] = useState<Model>('presidential');
  const [termMonths, setTermMonths] = useState(initialDraft?.termMonths ?? maximumGroupTermMonths);
  const [nominatePresident, setNominatePresident] = useState(false);
  const invitePresident = editing || Boolean(canInvitePresident && model === 'presidential' && nominatePresident);
  const [officeDrafts, setOfficeDrafts] = useState<Record<OfficeModel, OfficeDraft[]>>(() => ({
    presidential: initialDraft?.offices?.map((name, id) => ({ id, name })) ?? [], monarchy: [],
  }));
  const [decreeDrafts, setDecreeDrafts] = useState<(DecreeDraft & { id: number })[]>(() =>
    initialDraft?.initialDecrees?.map((decree, id) => ({ ...decree, id })) ?? []);
  const [initialConstitution, setInitialConstitution] = useState(initialDraft?.initialConstitution ?? '');
  const identityEditor = useIdentityMedia(initialDraft, client);
  const { error: formError, setError: setFormError, pending, runSubmission } = useDialogSubmission(
    editing ? 'Não foi possível guardar as alterações. Tenta novamente.' : 'Não foi possível criar o grupo. Tenta novamente.',
  );
  const nextOfficeId = useRef(officeDrafts.presidential.length);
  const officeFocus = useRef<number | 'add' | null>(null);
  const nextDecreeId = useRef(decreeDrafts.length);
  const decreeFocus = useRef<number | 'add' | null>(null);
  const fieldId = useId();
  const fieldErrors: Record<string, string | undefined> = {
    name: name.trim() ? undefined : 'Escreve o nome do grupo.',
  };
  for (const decree of decreeDrafts) {
    if (!decree.title.trim()) fieldErrors[`decree-${decree.id}`] = 'Escreve o título do decreto.';
    if (!decree.text.trim()) fieldErrors[`decree-text-${decree.id}`] = 'Escreve o texto do decreto.';
  }
  const validation = useFormValidation(fieldErrors);
  const nameField = validation.field('name');

  useLayoutEffect(() => {
    if (officeFocus.current === null) return;
    document.getElementById(`${fieldId}-office-${officeFocus.current}`)?.focus();
    officeFocus.current = null;
  }, [fieldId, officeDrafts]);

  useLayoutEffect(() => {
    if (decreeFocus.current === null) return;
    document.getElementById(`${fieldId}-decree-${decreeFocus.current}`)?.focus();
    decreeFocus.current = null;
  }, [fieldId, decreeDrafts]);

  function addOffice(officeModel: OfficeModel) {
    if (officeDrafts[officeModel].length >= maximumGroupOffices) return;
    const office = { id: nextOfficeId.current++, name: '' };
    officeFocus.current = office.id;
    setOfficeDrafts((previous) => ({ ...previous, [officeModel]: [...previous[officeModel], office] }));
  }

  function changeOffice(officeModel: OfficeModel, id: number, officeName: string) {
    setOfficeDrafts((previous) => ({
      ...previous,
      [officeModel]: previous[officeModel].map((office) => office.id === id ? { ...office, name: officeName } : office),
    }));
  }

  function removeOffice(officeModel: OfficeModel, id: number, index: number) {
    const offices = officeDrafts[officeModel];
    officeFocus.current = offices[index + 1]?.id ?? offices[index - 1]?.id ?? 'add';
    setOfficeDrafts((previous) => ({
      ...previous,
      [officeModel]: previous[officeModel].filter((office) => office.id !== id),
    }));
  }

  function addDecree() {
    const draft = { id: nextDecreeId.current++, title: '', text: '' };
    decreeFocus.current = draft.id;
    setDecreeDrafts((previous) => [...previous, draft]);
  }

  function changeDecree(id: number, field: keyof DecreeDraft, value: string) {
    setDecreeDrafts((previous) => previous.map((decree) => decree.id === id ? { ...decree, [field]: value } : decree));
  }

  function removeDecree(id: number, index: number) {
    decreeFocus.current = decreeDrafts[index + 1]?.id ?? decreeDrafts[index - 1]?.id ?? 'add';
    setDecreeDrafts((previous) => previous.filter((decree) => decree.id !== id));
    setFormError('');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || identityEditor.reading !== null) return;
    setFormError('');
    if (!validation.check()) return;

    const offices = model === 'assembly' ? [] : officeDrafts[model].map((office) => office.name.trim()).filter(Boolean);
    if (offices.length > maximumGroupOffices) {
      setFormError(getGroupOfficeLimitMessage(model));
      return;
    }
    void runSubmission(() => identityEditor.prepareValues().then((identity) => onSubmit({
      name: name.trim(),
      description: description.trim(),
      visibility,
      model,
      termMonths: client && model !== 'assembly' ? termMonths : undefined,
      offices,
      ...identity,
      initialDecrees: decreeDrafts.map(({ title, text }) => ({ title, text })),
      initialConstitution,
    }, invitePresident), (error) => error instanceof Error ? error.message : 'Não foi possível enviar o hino.'));
  }

  return (
    <DialogFrame
      title={editing ? 'Editar rascunho' : 'Criar grupo'}
      description={editing ? 'Ao guardar alterações, o convite atual é substituído e a pessoa terá de aceitar de novo.'
        : 'Dá um nome ao teu grupo e escolhe como os membros o vão gerir.'}
      icon={<Plus size={22} />}
      onClose={onClose}
      pending={pending}
    >
      <form className="td-dialog__form" ref={validation.formRef} onSubmit={submit} onChange={() => setFormError('')} noValidate>
        <div className="td-dialog__body">
          <fieldset className="td-dialog__fields" disabled={pending} aria-busy={pending}>
            <div className="td-field">
              <FieldLabel htmlFor={`${fieldId}-name`} required>Nome do grupo</FieldLabel>
              <input id={`${fieldId}-name`} name="name" data-initial-focus required maxLength={64} value={name}
                onChange={(event) => setName(event.target.value)} onBlur={nameField.onBlur}
                aria-invalid={nameField.error ? true : undefined} aria-describedby={nameField.error ? `${fieldId}-name-error` : undefined}
                placeholder="Ex. Clube do Pôr do Sol" />
              <FieldError id={`${fieldId}-name-error`} error={nameField.error} />
            </div>
            <div className="group-description-editor">
              <RuleTextEditor label="Descrição" rows={3} maxLength={groupDescriptionLimit} showCharacterCount value={description}
                onChange={(value) => { setDescription(value); setFormError(''); }} placeholder="O que é que junta este grupo de amigos?" />
            </div>

            <fieldset className="td-choices">
              <legend>Visibilidade <RequiredMark /></legend>
              <div className="td-choices__options td-choices__options--two">
                {visibilityOptions.map(({ value, label, description: optionDescription, Icon }) => (
                  <label className="td-choice" key={value}>
                    <input name="visibility" type="radio" value={value} checked={visibility === value} required onChange={() => setVisibility(value)} aria-labelledby={`${fieldId}-${value}`} aria-describedby={`${fieldId}-${value}-hint`} />
                    <Icon size={18} aria-hidden="true" />
                    <span className="td-choice__label" id={`${fieldId}-${value}`}>{label}</span>
                    <span className="td-choice__description" id={`${fieldId}-${value}-hint`}>{optionDescription}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {!editing && <fieldset className="td-choices" aria-describedby={`${fieldId}-admission-hint`}>
              <legend>Modelo de governação <RequiredMark /></legend>
              <div className="td-choices__options td-choices__options--three">
                {modelOptions.map(({ value, Icon }) => (
                  <label className="td-choice" key={value}>
                    <input name="model" type="radio" value={value} checked={model === value} required onChange={() => setModel(value)} aria-labelledby={`${fieldId}-${value}`} aria-describedby={`${fieldId}-${value}-hint`} />
                    <Icon size={18} aria-hidden="true" />
                    <span className="td-choice__label" id={`${fieldId}-${value}`}>{governance[value].label}</span>
                    <span className="td-choice__description" id={`${fieldId}-${value}-hint`}>{governance[value].description}</span>
                  </label>
                ))}
              </div>
              <p id={`${fieldId}-admission-hint`} className="td-field__hint group-detail__model-admission">
                {visibility === 'public' && 'Qualquer pessoa pode aderir em Descobrir ou com um código de convite.'}
                {visibility === 'private' && (requiresAdmissionApproval({ visibility, model })
                  ? `A entrada exige um código de convite, o apoio de 51% dos membros e a aprovação final ${model === 'monarchy' ? 'do rei' : 'do presidente'} em funções.`
                  : 'Quem tiver o código de convite pode aderir diretamente.')}
              </p>
            </fieldset>}

            {client && model !== 'assembly' && <GroupTermDurationField model={model} months={termMonths} onChange={setTermMonths} className="td-field" />}

            {canInvitePresident && model === 'presidential' && (
              <fieldset className="td-choices">
                <legend>Primeira presidência <RequiredMark /></legend>
                <div className="td-choices__options td-choices__options--two">
                  <label className="td-choice">
                    <input type="radio" name="firstPresident" checked={!nominatePresident} onChange={() => setNominatePresident(false)} />
                    <Crown size={18} aria-hidden="true" />
                    <span className="td-choice__label">Sou o primeiro presidente</span>
                  </label>
                  <label className="td-choice">
                    <input type="radio" name="firstPresident" checked={nominatePresident} onChange={() => setNominatePresident(true)} />
                    <UsersRound size={18} aria-hidden="true" />
                    <span className="td-choice__label">Convidar o primeiro presidente</span>
                  </label>
                </div>
                {invitePresident && <p className="td-field__hint">O grupo fica em rascunho até a pessoa aceitar e confirmares a nomeação.</p>}
              </fieldset>
            )}

            {model !== 'assembly' && (
              <fieldset className="td-choices" aria-describedby={`${fieldId}-offices-hint`}>
                <legend>{officeLabels[model].title} <span className="td-optional">Opcional</span></legend>
                <div className="td-offices">
                  <p id={`${fieldId}-offices-hint`} className="td-field__hint">
                    {getGroupOfficeLimitMessage(model)} Podes preencher os cargos mais tarde.
                  </p>
                  {officeDrafts[model].length > 0 && (
                    <ul className="td-offices__list">
                      {officeDrafts[model].map((office, index) => (
                        <li key={office.id} className="td-field td-offices__row">
                          <input
                            id={`${fieldId}-office-${office.id}`}
                            name="offices"
                            maxLength={240}
                            aria-label={`${officeLabels[model].name} ${index + 1}`}
                            placeholder={officeLabels[model].placeholder}
                            value={office.name}
                            onChange={(event) => changeOffice(model, office.id, event.target.value)}
                          />
                          <button
                            className="td-dialog__icon-button"
                            type="button"
                            onClick={() => removeOffice(model, office.id, index)}
                            aria-label={`${officeLabels[model].remove} ${index + 1}`}
                          >
                            <X size={18} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button
                    id={`${fieldId}-office-add`}
                    className="td-action td-action--secondary td-offices__add"
                    type="button"
                    disabled={officeDrafts[model].length >= maximumGroupOffices}
                    onClick={() => addOffice(model)}
                  >
                    <Plus size={17} aria-hidden="true" /> {officeLabels[model].add}
                  </button>
                </div>
              </fieldset>
            )}

            <details className="td-media rules-creation">
              <summary>Decretos e constituição <span className="td-optional">Opcional</span></summary>
              <div className="rules-creation__body">
                {decreeDrafts.map((decree, index) => {
                  const titleKey = `decree-${decree.id}`;
                  const titleId = `${fieldId}-${titleKey}`;
                  const titleField = validation.field(titleKey);
                  return (
                    <div className="rules-creation__draft" key={decree.id}>
                      <div className="td-field">
                        <FieldLabel htmlFor={titleId} required>Título do decreto {index + 1}</FieldLabel>
                        <input id={titleId} required maxLength={decreeTitleLimit} value={decree.title} onBlur={titleField.onBlur}
                          aria-invalid={titleField.error ? true : undefined} aria-describedby={titleField.error ? `${titleId}-error` : undefined}
                          onChange={(event) => changeDecree(decree.id, 'title', event.target.value)} />
                        <FieldError id={`${titleId}-error`} error={titleField.error} />
                      </div>
                      <button type="button" className="td-dialog__icon-button" aria-label={`Remover decreto ${index + 1}`}
                        onClick={() => removeDecree(decree.id, index)}>
                        <X size={18} aria-hidden="true" />
                      </button>
                      <div className="rules-creation__text">
                        <RuleTextEditor label={`Texto do decreto ${index + 1}`} id={`${fieldId}-decree-text-${decree.id}`} rows={3}
                          required {...validation.field(`decree-text-${decree.id}`)}
                          maxLength={decreeTextLimit} value={decree.text} onChange={(text) => changeDecree(decree.id, 'text', text)} />
                      </div>
                    </div>
                  );
                })}
                <button type="button" id={`${fieldId}-decree-add`} className="td-action td-action--secondary td-offices__add"
                  onClick={addDecree}>
                  <Plus size={17} aria-hidden="true" /> Adicionar decreto
                </button>
                <RuleTextEditor label="Constituição inicial" rows={4} maxLength={constitutionTextLimit}
                  value={initialConstitution} onChange={setInitialConstitution} />
              </div>
            </details>

            <details className="td-media">
              <summary>Identidade visual e hino <span className="td-optional">Opcional</span></summary>
              <IdentityMediaFields editor={identityEditor} />
            </details>
          </fieldset>
        </div>

        <footer className="td-dialog__footer">
          {formError && <p className="td-error" role="alert">{formError}</p>}
          <p className="td-dialog__status" role="status">{pending && (invitePresident ? 'A guardar o rascunho…' : 'A criar o grupo…')}</p>
          <div className="td-dialog__actions">
            <button className="td-action td-action--secondary" type="button" onClick={onClose} disabled={pending}>Cancelar</button>
            <button className="td-action td-action--primary" type="submit" disabled={pending || identityEditor.reading !== null}>
              {editing ? 'Guardar alterações' : invitePresident ? 'Guardar rascunho' : 'Criar grupo'}
            </button>
          </div>
        </footer>
      </form>
    </DialogFrame>
  );
}

type CodeDialogProps = {
  initialCode?: string;
  isHosted?: boolean;
  onClose: () => void;
  onSubmit: (code: string) => DialogResult;
};

export function JoinCodeDialog({ initialCode = '', isHosted, onClose, onSubmit }: CodeDialogProps) {
  const [code, setCode] = useState(initialCode);
  const { error, setError, pending, runSubmission } = useDialogSubmission('Não foi possível usar o código de convite. Tenta novamente.');
  const errorId = useId();
  const hintId = useId();
  const hint = initialCode ? 'O código veio no link do convite.' : !isHosted && <>Para experimentar, usa <strong>CONVITE</strong>.</>;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!code.trim()) {
      setError('Escreve o código de convite.');
      return;
    }

    void runSubmission(() => onSubmit(code.trim()));
  }

  return (
    <DialogFrame
      title="Entrar com código"
      description={initialCode ? 'Confirma o convite. O modelo do grupo determina se a entrada precisa de aprovação.' : 'Introduz o código do grupo. O modelo determina se a entrada precisa de aprovação.'}
      icon={<KeyRound size={22} />}
      onClose={onClose}
      pending={pending}
      compact
    >
      <form className="td-dialog__form" onSubmit={submit}>
        <div className="td-dialog__body">
          <label className="td-field">
            <span>Código de convite</span>
            <input
              className="td-code-input"
              name="code"
              data-initial-focus
              required
              disabled={pending}
              maxLength={32}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                setError('');
              }}
              aria-invalid={Boolean(error)}
              aria-describedby={[hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined}
              placeholder="Código"
            />
          </label>
          {hint && <p id={hintId} className="td-field__hint">{hint}</p>}
          {error && <p id={errorId} className="td-error" role="alert">{error}</p>}
        </div>
        <footer className="td-dialog__footer">
          <p className="td-dialog__status" role="status">{pending && 'A verificar o convite…'}</p>
          <div className="td-dialog__actions">
            <button className="td-action td-action--secondary" type="button" onClick={onClose} disabled={pending}>Cancelar</button>
            <button className="td-action td-action--primary" type="submit" disabled={pending}>Continuar</button>
          </div>
        </footer>
      </form>
    </DialogFrame>
  );
}

export function GroupConfirmationDialog({ title, description, confirmLabel, pendingMessage, failureMessage, icon, onClose, onConfirm }: {
  title: string; description: string; confirmLabel: string; pendingMessage: string; failureMessage: string; icon: ReactNode;
  onClose: () => void; onConfirm: () => DialogResult;
}) {
  const { error, pending, runSubmission } = useDialogSubmission(failureMessage);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await runSubmission(onConfirm)) onClose();
  }

  return (
    <DialogFrame title={title} description={description} icon={icon} onClose={onClose} pending={pending} compact>
      <form className="td-dialog__form" onSubmit={confirm}>
        <footer className="td-dialog__footer">
          {error && <p className="td-error" role="alert">{error}</p>}
          <p className="td-dialog__status" role="status">{pending && pendingMessage}</p>
          <div className="td-dialog__actions">
            <button className="td-action td-action--secondary" data-initial-focus type="button" onClick={onClose} disabled={pending}>Cancelar</button>
            <button className="td-action group-detail__closure-confirm" type="submit" disabled={pending}>{confirmLabel}</button>
          </div>
        </footer>
      </form>
    </DialogFrame>
  );
}

export function CloseGroupDialog({ name, onClose, onConfirm }: { name: string; onClose: () => void; onConfirm: () => DialogResult }) {
  return <GroupConfirmationDialog title="Encerrar grupo" description={`${name} será arquivado. A administração pode reativá-lo.`}
    confirmLabel="Confirmar encerramento" pendingMessage="A encerrar o grupo…"
    failureMessage="Não foi possível encerrar o grupo. Tenta novamente." icon={<Archive size={22} />}
    onClose={onClose} onConfirm={onConfirm} />;
}
