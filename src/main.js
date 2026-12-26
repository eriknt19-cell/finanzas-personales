// Application Bootstrap & Offline PWA Service Worker Registration
import { h, createRoot } from './lib/ui.js';
import { App } from './App.js';

const container = document.getElementById('app');
const root = createRoot(container);
root.render(h(App));

if ('serviceWorker' in navigator && (location.protocol === 'http:' || location.protocol === 'https:')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service worker optional in restricted contexts
    });
  });
}
