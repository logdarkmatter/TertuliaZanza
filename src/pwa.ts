export const serviceWorkerUrl = `${import.meta.env.BASE_URL}sw.js`;

export function shouldRegisterServiceWorker({
  production = import.meta.env.PROD,
  supportsServiceWorker = typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
}: {
  production?: boolean;
  supportsServiceWorker?: boolean;
} = {}): boolean {
  return production && supportsServiceWorker;
}

export function subscribeToConnectivity(onChange: (online: boolean) => void): () => void {
  const update = () => onChange(navigator.onLine);
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
  return () => {
    window.removeEventListener('online', update);
    window.removeEventListener('offline', update);
  };
}

export function watchServiceWorkerUpdates(
  registration: ServiceWorkerRegistration,
  onUpdate: (registration: ServiceWorkerRegistration) => void,
): () => void {
  const stateHandlers = new Map<ServiceWorker, () => void>();
  let stopped = false;

  const notifyIfReady = () => {
    if (stopped || !registration.waiting || !navigator.serviceWorker?.controller) return;
    onUpdate(registration);
  };

  const watchInstalling = () => {
    const installing = registration.installing;
    if (!installing || stateHandlers.has(installing)) return;
    const onStateChange = () => {
      if (installing.state === 'installed') notifyIfReady();
    };
    stateHandlers.set(installing, onStateChange);
    installing.addEventListener('statechange', onStateChange);
  };

  registration.addEventListener('updatefound', watchInstalling);
  watchInstalling();
  notifyIfReady();

  return () => {
    stopped = true;
    registration.removeEventListener('updatefound', watchInstalling);
    stateHandlers.forEach((handler, worker) => worker.removeEventListener('statechange', handler));
    stateHandlers.clear();
  };
}

export function startServiceWorker(
  onUpdate: (registration: ServiceWorkerRegistration) => void,
): () => void {
  if (!shouldRegisterServiceWorker()) return () => {};

  let stopped = false;
  let stopWatching: (() => void) | undefined;

  const register = () => {
    if (stopped) return;
    navigator.serviceWorker
      .register(serviceWorkerUrl, { scope: import.meta.env.BASE_URL })
      .then((registration) => {
        if (stopped) return;
        stopWatching = watchServiceWorkerUpdates(registration, onUpdate);
        void registration.update().catch(() => {});
      })
      .catch(() => {
        // The app stays usable without a service worker.
      });
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });

  return () => {
    stopped = true;
    window.removeEventListener('load', register);
    stopWatching?.();
  };
}

export function requestServiceWorkerUpdate(registration: ServiceWorkerRegistration): boolean {
  const waiting = registration.waiting;
  if (!waiting) return false;
  waiting.postMessage({ type: 'SKIP_WAITING' });
  return true;
}

export function activateServiceWorkerUpdate(registration: ServiceWorkerRegistration): void {
  if (!requestServiceWorkerUpdate(registration)) {
    window.location.reload();
    return;
  }

  let reloading = false;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  };
  const onControllerChange = () => {
    window.clearTimeout(timer);
    reload();
  };

  navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
  const timer = window.setTimeout(() => {
    navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    reload();
  }, 4000);
}
