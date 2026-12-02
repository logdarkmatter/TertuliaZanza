import { getAgeFromBirthDate, getEmailError, getInitialsError } from './accounts';
import type { AccountProfileInput } from './accounts';
import { getNationalityCode } from './nationalities';
import { validatePasswordStrength } from './passwords';

export { getEmailError };
export { useFormValidation as useAccountValidation } from './formValidation';

export function getProfileInputErrors(input: AccountProfileInput) {
  const birthDate = input.birthDate.trim();
  return {
    name: input.name.trim() ? undefined : 'Escreve o teu nome.',
    customInitials: getInitialsError(input.customInitials),
    email: getEmailError(input.email),
    birthDate: !birthDate ? 'Indica a tua data de nascimento.'
      : getAgeFromBirthDate(birthDate) === undefined ? 'Escolhe uma data de nascimento válida.' : undefined,
    gender: input.gender ? undefined : 'Escolhe uma opção em Género.',
    nationality: getNationalityCode(input.nationality) ? undefined : 'Escolhe um país na lista de nacionalidades.',
  };
}

export function getNewPasswordError(password: string) {
  return password.trim() ? validatePasswordStrength(password) : 'Escreve uma palavra-passe.';
}

export function getPasswordConfirmationError(password: string, confirmation: string) {
  if (!confirmation) return 'Confirma a palavra-passe.';
  if (password && password !== confirmation) return 'As palavras-passe não coincidem.';
}
