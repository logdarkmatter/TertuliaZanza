import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-500.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/dm-sans/latin-700.css';
import { App } from './App';
import { ErrorBoundary } from './ErrorBoundary';
import { PwaStatus } from './PwaStatus';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary page>
      <App />
      <PwaStatus />
    </ErrorBoundary>
  </StrictMode>,
);
