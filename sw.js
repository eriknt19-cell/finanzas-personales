const CACHE_NAME = 'finanzas-personales-v9-1798540490429';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icon.svg',
  './styles/main.css',
  './src/main.js',
  './src/App.js',
  './src/lib/ui.js',
  './src/lib/xlsx.js',
  './src/db/database.js',
  './src/db/cloudSync.js',
  './src/domain/formatters.js',
  './src/domain/budgetEngine.js',
  './src/domain/investmentEngine.js',
  './src/domain/isinNavService.js',
  './src/importers/fondosExcelImporter.js',
  './src/importers/backupService.js',
  './src/components/Charts.js',
  './src/components/BudgetView.js',
  './src/components/InvestmentsView.js',
  './src/components/ExpenseAnalyticsView.js',
  './src/components/BackupModal.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await Promise.all(
          ASSETS.map(async (asset) => {
            const req = new Request(asset, { cache: 'reload' });
            const res = await fetch(req);
            if (res.ok) {
              await cache.put(asset, res);
            }
          })
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (
    url.pathname.endsWith('/api/data') ||
    url.pathname.endsWith('/api/isin-nav') ||
    url.pathname.endsWith('/nav-feed.json') ||
    url.hostname === 'api.github.com'
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(event.request).then((exact) => exact || caches.match(event.request, { ignoreSearch: true }))
      )
  );
});
