import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { showUpdateBanner, watchForUpdate } from './lib/swUpdate';
import './ui/styles.css';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        watchForUpdate(navigator.serviceWorker, reg, () => showUpdateBanner(document));
        // The database engine and the sample files are cached once the page is idle or the first interaction happens.
        let warmed = false;
        const warm = () => {
          if (warmed) return;
          warmed = true;
          void navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'warm' }));
        };
        window.addEventListener('pointerdown', warm, { once: true });
        window.addEventListener('keydown', warm, { once: true });
        setTimeout(warm, 12_000);
      })
      .catch(() => undefined);
  });
}
