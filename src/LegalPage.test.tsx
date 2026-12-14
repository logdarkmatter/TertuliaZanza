import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LegalLinks, LegalPage } from './LegalPage';

describe('legal pages', () => {
  it('renders the privacy policy with the provisional notice', () => {
    render(<LegalPage document="privacy" />);

    expect(screen.getByRole('heading', { name: 'Política de Privacidade' })).toBeTruthy();
    expect(screen.getByText(/Nota provisória/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /termos de utilização/i }).getAttribute('href')).toBe('#/termos');
    expect(screen.getByRole('link', { name: /voltar à ajuda/i }).getAttribute('href')).toBe('#/help');
  });

  it('links to both legal documents', () => {
    render(<LegalLinks />);

    expect(screen.getByRole('link', { name: 'Privacidade' }).getAttribute('href')).toBe('#/privacidade');
    expect(screen.getByRole('link', { name: 'Termos' }).getAttribute('href')).toBe('#/termos');
  });
});
