import { useEffect, useRef, useState } from 'react';
import { getAgeFromBirthDate, getEmailError } from './accounts';
import type { AccountProfileInput } from './accounts';
import { getNationalityCode } from './nationalities';
import { validatePasswordStrength } from './passwords';

export { getEmailError };

export function getProfileInputErrors(input: AccountProfileInput) {
  const birthDate = input.birthDate.trim();
  return {
    name: input.name.trim() ? undefined : 'Escreve o teu nome.',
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

export function useAccountValidation<Name extends string>(errors: Partial<Record<Name, string>>) {
  const formRef = useRef<HTMLFormElement>(null);
  const [visited, setVisited] = useState<Partial<Record<Name, true>>>({});
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    if (attempts > 0) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);

  function field(name: Name) {
    return {
      error: attempts > 0 || visited[name] ? errors[name] : undefined,
      onBlur: () => setVisited((current) => current[name] ? current : { ...current, [name]: true }),
    };
  }

  function check() {
    if (!Object.values(errors).some(Boolean)) return true;
    setAttempts((current) => current + 1);
    return false;
  }

  function reset() {
    setVisited({});
    setAttempts(0);
  }

  return { formRef, field, check, reset };
}
