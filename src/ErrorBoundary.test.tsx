import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

let fail = true;

function FragilePage() {
  if (fail) throw new Error('render failed');
  return <p>Página recuperada</p>;
}

describe('ErrorBoundary', () => {
  it('shows a friendly fallback and focuses it', () => {
    fail = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<ErrorBoundary page><FragilePage /></ErrorBoundary>);

    const heading = screen.getByRole('heading', { name: 'Não foi possível mostrar esta página.' });
    expect(heading).toBeTruthy();
    expect(document.activeElement).toBe(heading);
    expect(screen.getByRole('button', { name: /tentar novamente/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /voltar ao início/i }).getAttribute('href')).toBe('#/');
  });

  it('retries rendering the children', () => {
    fail = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<ErrorBoundary><FragilePage /></ErrorBoundary>);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));

    expect(screen.getByText('Página recuperada')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Não foi possível mostrar esta página.' })).toBeNull();
  });
});
