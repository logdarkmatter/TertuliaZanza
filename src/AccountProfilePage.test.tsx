import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountProfilePage } from './AccountProfilePage';

const profile = {
  id: 'ines-almeida',
  name: 'Inês Almeida',
  initials: 'IA',
  color: '#d7e3ca',
  email: 'ines@example.pt',
};

describe('AccountProfilePage account deletion', () => {
  it('focuses the name field when the profile details open', () => {
    render(
      <AccountProfilePage
        section="details"
        profile={profile}
        groups={[]}
        hasPassword
        onSaveAvatar={vi.fn()}
        onSave={vi.fn()}
        onChangePassword={vi.fn()}
        onLogout={vi.fn()}
        onDeleteAccount={vi.fn()}
      />,
    );

    expect(document.activeElement).toBe(screen.getByLabelText('Nome'));
  });

  it('requires the confirmation word before deleting the account', async () => {
    const onDeleteAccount = vi.fn().mockResolvedValue(undefined);
    render(
      <AccountProfilePage
        section="security"
        profile={profile}
        groups={[]}
        hasPassword
        onSaveAvatar={vi.fn()}
        onSave={vi.fn()}
        onChangePassword={vi.fn()}
        onLogout={vi.fn()}
        onDeleteAccount={onDeleteAccount}
      />,
    );

    const button = screen.getByRole('button', { name: /eliminar conta definitivamente/i }) as HTMLButtonElement;
    const confirmation = screen.getByLabelText(/escreve ELIMINAR para confirmar/i);

    expect(button.disabled).toBe(true);
    fireEvent.change(confirmation, { target: { value: 'eliminar' } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);

    await waitFor(() => expect(onDeleteAccount).toHaveBeenCalledTimes(1));
  });

  it('shows the error returned by the deletion flow', async () => {
    const onDeleteAccount = vi.fn().mockResolvedValue('Passa primeiro o cargo de titular a outro membro.');
    render(
      <AccountProfilePage
        section="security"
        profile={profile}
        groups={[]}
        hasPassword
        onSaveAvatar={vi.fn()}
        onSave={vi.fn()}
        onChangePassword={vi.fn()}
        onLogout={vi.fn()}
        onDeleteAccount={onDeleteAccount}
      />,
    );

    fireEvent.change(screen.getByLabelText(/escreve ELIMINAR para confirmar/i), { target: { value: 'ELIMINAR' } });
    fireEvent.click(screen.getByRole('button', { name: /eliminar conta definitivamente/i }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toContain('Passa primeiro o cargo');
  });
});
