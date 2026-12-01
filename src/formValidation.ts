import { useEffect, useRef, useState } from 'react';
import type { FocusEvent } from 'react';

export function useFormValidation<Name extends string>(errors: Partial<Record<Name, string>>) {
  const formRef = useRef<HTMLFormElement>(null);
  const [visited, setVisited] = useState<Partial<Record<Name, true>>>({});
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    if (attempts === 0) return;
    const control = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const details = control?.closest('details');
    if (details) details.open = true;
    control?.focus();
  }, [attempts]);

  function field(name: Name) {
    return {
      error: attempts > 0 || visited[name] ? errors[name] : undefined,
      onBlur: (event?: FocusEvent<HTMLElement>) => {
        const nextControl = event?.relatedTarget;
        // Let submit reveal errors without moving the button while it is being clicked.
        if (nextControl instanceof HTMLButtonElement && nextControl.type === 'submit' && nextControl.form === formRef.current) return;
        setVisited((current) => current[name] ? current : { ...current, [name]: true });
      },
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
