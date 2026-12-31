// Application Bootstrap & Smart Service Worker Lifecycle
// - On Local PC (127.0.0.1 / localhost): Unregisters any old Service Worker so disk edits load 100% live.
// - On iPhone PWA (HTTPS GitHub Pages): Registers SW with updateViaCache:'none' and auto-reloads when a new version activates.

import { h, createRoot } from './lib/ui.js';
import { App } from './App.js';

const container = document.getElementById('app');
const root = createRoot(container);
root.render(h(App));

const isLocalhost =
  location.hostname === '127.0.0.1' || location.hostname === 'localhost';

if ('serviceWorker' in navigator) {
  if (isLocalhost) {
    // Remove any legacy Service Worker on local PC so updates on disk appear immediately
    const hadLocalSwController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.getRegistrations().then((regs) => {
      if (regs.length > 0) {
        Promise.all(regs.map((r) => r.unregister())).then(async () => {
          if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
          if (hadLocalSwController) {
            window.location.reload();
          }
        });
      }
    });
  } else if (location.protocol === 'https:') {
    let refreshing = false;
    const hadController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !refreshing) {
        refreshing = true;
        window.location.reload();
      }
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          reg.update().catch(() => {});
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              reg.update().catch(() => {});
            }
          });
        })
        .catch(() => {});
    });
  }
}
