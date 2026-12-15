import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';
import { activateServiceWorkerUpdate, startServiceWorker, subscribeToConnectivity } from './pwa';
import './pwa.css';

export function PwaStatus() {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => subscribeToConnectivity(setOnline), []);
  useEffect(() => startServiceWorker((readyRegistration) => {
    setRegistration(readyRegistration);
    setUpdateReady(true);
  }), []);

  const update = () => {
    if (registration) activateServiceWorkerUpdate(registration);
    else window.location.reload();
  };

  return (
    <div className="pwa-status" aria-live="polite">
      {!online && (
        <p className="pwa-status__notice">
          <CloudOff size={18} aria-hidden="true" />
          <span>Estás offline. Podes consultar o que já foi guardado, mas as alterações precisam de ligação.</span>
        </p>
      )}
      {updateReady && (
        <div className="pwa-status__notice pwa-status__notice--update">
          <RefreshCw size={18} aria-hidden="true" />
          <span>Há uma nova versão da Tertúlia.</span>
          <button className="button button--primary pwa-status__button" type="button" onClick={update}>
            Atualizar
          </button>
        </div>
      )}
    </div>
  );
}
