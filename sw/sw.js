/* Paybill Reconcile service worker. The build injects the version and the file lists. */
const VERSION = '__VERSION__';
const CACHE = `paybill-${VERSION}`;
const SHELL = __SHELL__;
const ENGINE = __ENGINE__;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(SHELL.map((u) => new URL(u, self.registration.scope).toString())),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('paybill-') && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// The database engine and the sample files are large and only needed after the first screen, so the page asks for
// them to be cached once it is idle. Until then they are cached the first time they are used.
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'warm') return;
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        ENGINE.map((u) => {
          const url = new URL(u, self.registration.scope).toString();
          return cache.match(url).then((hit) => hit || cache.add(url).catch(() => undefined));
        }),
      ),
    ),
  );
});

const shellUrl = () => new URL('./', self.registration.scope).toString();

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(shellUrl());
        const refresh = fetch(shellUrl())
          .then((res) => {
            if (res.ok) cache.put(shellUrl(), res.clone());
            return res;
          })
          .catch(() => null);
        if (cached) {
          event.waitUntil(refresh);
          return cached;
        }
        return (await refresh) || Response.error();
      }),
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
