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

  it('renders the reviewed terms with the minimum age placeholder', () => {
    render(<LegalPage document="terms" />);

    expect(screen.getByRole('heading', { name: 'Termos de Utilização' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Moderação e denúncias' })).toBeTruthy();
    expect(screen.getByText(/pelo menos TBD anos/i)).toBeTruthy();
    expect(screen.getByText(/contacto@tertuliazanza\.pt/i)).toBeTruthy();
  });

  it('links to both legal documents with the account action styling', () => {
    render(<LegalLinks />);

    const privacy = screen.getByRole('link', { name: 'Privacidade' });
    const terms = screen.getByRole('link', { name: 'Termos' });
    expect(privacy.getAttribute('href')).toBe('#/privacidade');
    expect(terms.getAttribute('href')).toBe('#/termos');
    expect(privacy.className).toContain('button button--quiet');
    expect(terms.className).toContain('button button--quiet');
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
