import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountAccess } from './AccountAccess';
import { PasswordRecovery } from './PasswordRecovery';

const accessProps = { onLogin: vi.fn(), onRegister: vi.fn() };

describe('AccountAccess initial focus', () => {
  it('focuses the email field when signing in', () => {
    render(<AccountAccess mode="login" {...accessProps} />);

    expect(document.activeElement).toBe(screen.getByLabelText('E-mail'));
  });

  it('focuses the email field when registering', () => {
    render(<AccountAccess mode="register" {...accessProps} />);

    expect(document.activeElement).toBe(screen.getByLabelText('E-mail'));
  });

  it('focuses the email field when requesting a password recovery link', () => {
    render(<PasswordRecovery stage="request" onSubmit={vi.fn()} onBack={vi.fn()} />);

    expect(document.activeElement).toBe(screen.getByLabelText('E-mail'));
  });
});
