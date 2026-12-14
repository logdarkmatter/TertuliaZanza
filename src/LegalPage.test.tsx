import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LegalLinks, LegalPage, PublicLegalPage } from './LegalPage';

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

  it('shows the same legal links in the public legal navigation', () => {
    render(<PublicLegalPage document="privacy" />);

    expect(screen.getByRole('link', { name: 'Entrar' }).getAttribute('href')).toBe('#/login');
    expect(screen.getByRole('link', { name: 'Criar conta' }).getAttribute('href')).toBe('#/register');
    expect(screen.getByRole('link', { name: 'Privacidade' }).getAttribute('href')).toBe('#/privacidade');
    expect(screen.getByRole('link', { name: 'Termos' }).getAttribute('href')).toBe('#/termos');
  });

  it('marks only the current legal document in the public navigation', () => {
    const { rerender } = render(<PublicLegalPage document="privacy" />);

    expect(screen.getByRole('link', { name: 'Privacidade' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Termos' }).getAttribute('aria-current')).toBeNull();

    rerender(<PublicLegalPage document="terms" />);

    expect(screen.getByRole('link', { name: 'Privacidade' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('link', { name: 'Termos' }).getAttribute('aria-current')).toBe('page');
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
