import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PwaStatus } from './PwaStatus';

const pwa = vi.hoisted(() => ({
  activateServiceWorkerUpdate: vi.fn(),
  startServiceWorker: vi.fn(),
  subscribeToConnectivity: vi.fn(),
}));

vi.mock('./pwa', () => pwa);

let connectivity: ((online: boolean) => void) | undefined;
let update: ((registration: ServiceWorkerRegistration) => void) | undefined;

beforeEach(() => {
  connectivity = undefined;
  update = undefined;
  pwa.subscribeToConnectivity.mockImplementation((onChange: (online: boolean) => void) => {
    connectivity = onChange;
    return vi.fn();
  });
  pwa.startServiceWorker.mockImplementation((onUpdate: (registration: ServiceWorkerRegistration) => void) => {
    update = onUpdate;
    return vi.fn();
  });
});

describe('PwaStatus', () => {
  it('renders no status while online and up to date', () => {
    const { container } = render(<PwaStatus />);

    expect(container.querySelector('.pwa-status')?.childElementCount).toBe(0);
  });

  it('shows the offline notice and hides it when the connection returns', () => {
    render(<PwaStatus />);

    expect(screen.queryByText(/Estás offline/)).toBeNull();

    act(() => connectivity?.(false));
    expect(screen.getByText(/Estás offline/)).toBeTruthy();

    act(() => connectivity?.(true));
    expect(screen.queryByText(/Estás offline/)).toBeNull();
  });

  it('offers the update reported by the service worker', () => {
    render(<PwaStatus />);
    const registration = { waiting: { postMessage: vi.fn() } } as unknown as ServiceWorkerRegistration;

    act(() => update?.(registration));
    expect(screen.getByText('Há uma nova versão da Tertúlia.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    expect(pwa.activateServiceWorkerUpdate).toHaveBeenCalledWith(registration);
  });
});
