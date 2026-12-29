/* Service worker: cache do app (PWA) + exibição de notificações push.
   O envio do push depende da Edge Function agendada (ver README). */
const CACHE = 'quadro-demandas-v4';
const ASSETS = [
  '.', 'index.html', 'styles.css?v=20261229-2', 'app.js?v=20261229-2', 'alerts.js?v=20261229-2', 'config.js?v=20261229-2',
  'manifest.webmanifest', 'icons/icon.svg', 'privacidade.html', 'termos.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Nunca cachear chamadas ao Supabase (dados precisam ser sempre atuais).
  if (url.hostname.endsWith('.supabase.co') || event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || caches.match('index.html')))
  );
});

self.addEventListener('push', (event) => {
  let data = { title: 'Quadro de Demandas', body: 'Você tem demandas para conferir.' };
  try { data = Object.assign(data, event.data ? event.data.json() : {}); } catch (e) { /* texto puro */ }
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: 'icons/icon.svg',
    badge: 'icons/icon.svg',
    tag: data.tag || 'quadro-demandas',
    data: { url: data.url || '.' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '.';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) { client.navigate(target); return client.focus(); }
      }
      return self.clients.openWindow(target);
    })
  );
});
