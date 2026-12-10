const minimumPasswordLength = 8;
export const incorrectCurrentPasswordMessage = 'A palavra-passe atual está incorreta.';

const passwordRequirements = [
  { id: 'length', label: `Pelo menos ${minimumPasswordLength} caracteres`, test: (password: string) => Array.from(password).length >= minimumPasswordLength },
  { id: 'uppercase', label: 'Uma letra maiúscula', test: (password: string) => /\p{Lu}/u.test(password) },
  { id: 'lowercase', label: 'Uma letra minúscula', test: (password: string) => /\p{Ll}/u.test(password) },
  { id: 'digits', label: 'Dois algarismos', test: (password: string) => /[0-9][\s\S]*[0-9]/.test(password) },
  { id: 'symbol', label: 'Um símbolo, como ! ou @', test: (password: string) => /[\p{P}\p{S}]/u.test(password) },
];

export function getPasswordRequirements(password: string) {
  return passwordRequirements.map(({ id, label, test }) => ({ id, label, met: test(password) }));
}

export function validatePasswordStrength(password: string): string | undefined {
  if (passwordRequirements.every(({ test }) => test(password))) return undefined;
  return 'Escolhe uma palavra-passe que cumpra todos os requisitos indicados.';
}
