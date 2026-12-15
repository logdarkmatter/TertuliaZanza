import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  requestServiceWorkerUpdate,
  serviceWorkerUrl,
  shouldRegisterServiceWorker,
  subscribeToConnectivity,
  watchServiceWorkerUpdates,
} from './pwa';

type FakeWorker = EventTarget & {
  state: ServiceWorkerState;
  postMessage: ReturnType<typeof vi.fn>;
};

type FakeRegistration = EventTarget & {
  waiting: FakeWorker | null;
  installing: FakeWorker | null;
};

function createWorker(state: ServiceWorkerState): FakeWorker {
  const worker = new EventTarget() as unknown as FakeWorker;
  worker.state = state;
  worker.postMessage = vi.fn();
  return worker;
}

function createRegistration({
  waiting = null,
  installing = null,
}: {
  waiting?: FakeWorker | null;
  installing?: FakeWorker | null;
} = {}): FakeRegistration {
  const registration = new EventTarget() as unknown as FakeRegistration;
  registration.waiting = waiting;
  registration.installing = installing;
  return registration;
}

function setController(controller: object | null) {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { controller },
  });
}

afterEach(() => {
  delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
  delete (navigator as unknown as { onLine?: boolean }).onLine;
});

describe('shouldRegisterServiceWorker', () => {
  it('requires a production build with service worker support', () => {
    expect(shouldRegisterServiceWorker({ production: true, supportsServiceWorker: true })).toBe(true);
    expect(shouldRegisterServiceWorker({ production: false, supportsServiceWorker: true })).toBe(false);
    expect(shouldRegisterServiceWorker({ production: true, supportsServiceWorker: false })).toBe(false);
  });

  it('points at the worker inside the deployment base', () => {
    expect(serviceWorkerUrl).toBe('/sw.js');
  });
});

describe('subscribeToConnectivity', () => {
  it('reports the initial state and follows browser events', () => {
    const onChange = vi.fn();
    const stop = subscribeToConnectivity(onChange);

    expect(onChange).toHaveBeenLastCalledWith(true);

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    window.dispatchEvent(new Event('offline'));
    expect(onChange).toHaveBeenLastCalledWith(false);

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('online'));
    expect(onChange).toHaveBeenLastCalledWith(true);

    stop();
    window.dispatchEvent(new Event('offline'));
    expect(onChange).toHaveBeenCalledTimes(3);
  });
});

describe('watchServiceWorkerUpdates', () => {
  it('reports a waiting worker when the page is already controlled', () => {
    setController({});
    const waiting = createWorker('installed');
    const registration = createRegistration({ waiting });
    const onUpdate = vi.fn();

    const stop = watchServiceWorkerUpdates(registration as unknown as ServiceWorkerRegistration, onUpdate);

    expect(onUpdate).toHaveBeenCalledWith(registration);
    stop();
  });

  it('does not report the first installation as an update', () => {
    setController(null);
    const waiting = createWorker('installed');
    const registration = createRegistration({ waiting });
    const onUpdate = vi.fn();

    const stop = watchServiceWorkerUpdates(registration as unknown as ServiceWorkerRegistration, onUpdate);

    expect(onUpdate).not.toHaveBeenCalled();
    stop();
  });

  it('reports a worker that finishes installing', () => {
    setController({});
    const registration = createRegistration();
    const onUpdate = vi.fn();
    const stop = watchServiceWorkerUpdates(registration as unknown as ServiceWorkerRegistration, onUpdate);
    const installing = createWorker('installing');

    registration.installing = installing;
    registration.dispatchEvent(new Event('updatefound'));
    registration.waiting = installing;
    registration.installing = null;
    installing.state = 'installed';
    installing.dispatchEvent(new Event('statechange'));

    expect(onUpdate).toHaveBeenCalledWith(registration);
    stop();
  });

  it('stops listening after cleanup', () => {
    setController({});
    const registration = createRegistration();
    const onUpdate = vi.fn();
    const installing = createWorker('installing');
    registration.installing = installing;
    const stop = watchServiceWorkerUpdates(registration as unknown as ServiceWorkerRegistration, onUpdate);

    registration.dispatchEvent(new Event('updatefound'));
    stop();
    registration.waiting = installing;
    installing.state = 'installed';
    installing.dispatchEvent(new Event('statechange'));

    expect(onUpdate).not.toHaveBeenCalled();
  });
});

describe('requestServiceWorkerUpdate', () => {
  it('asks the waiting worker to activate', () => {
    const waiting = createWorker('installed');
    const registration = createRegistration({ waiting });

    expect(requestServiceWorkerUpdate(registration as unknown as ServiceWorkerRegistration)).toBe(true);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('reports when there is no waiting worker', () => {
    expect(requestServiceWorkerUpdate(createRegistration() as unknown as ServiceWorkerRegistration)).toBe(false);
  });
});
