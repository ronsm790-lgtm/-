const CACHE_VERSION = 'almuntadhar-pwa-v21';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.png',
  '/favicon.ico',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/assets/aistudio/school_logo_original_f35f0f97.jpg',
];

const BYPASS_HOSTS = [
  'firestore.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebasestorage.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'firebase.googleapis.com',
  'firebaseapp.com',
  'web.app',
  'accounts.google.com',
  'apis.google.com',
  'oauth2.googleapis.com',
  'www.googleapis.com',
  'www.gstatic.com',
  'ssl.gstatic.com',
  'clients2.google.com',
  'play.google.com',
];

function extractShellAssetUrls(htmlText) {
  const sameOriginUrls = new Set();
  const externalFontCssUrls = new Set();
  const attrRegex = /(?:src|href)=["']([^"']+)["']/gi;
  let match;
  while ((match = attrRegex.exec(htmlText)) !== null) {
    const raw = (match[1] || '').trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('data:') || raw.startsWith('mailto:')) {
      continue;
    }
    try {
      const resolved = new URL(raw, self.location.origin);
      if (
        resolved.origin === self.location.origin &&
        !resolved.pathname.endsWith('/assets/app-icon.png') &&
        !resolved.pathname.startsWith('/src/') &&
        !resolved.pathname.startsWith('/node_modules/') &&
        !resolved.pathname.startsWith('/@')
      ) {
        sameOriginUrls.add(`${resolved.pathname}${resolved.search}`);
      } else if (resolved.hostname === 'fonts.googleapis.com') {
        externalFontCssUrls.add(resolved.href);
      }
    } catch {
      // ignore invalid URL
    }
  }
  return {
    sameOriginUrls: Array.from(sameOriginUrls),
    externalFontCssUrls: Array.from(externalFontCssUrls),
  };
}

async function precacheAppShell() {
  const cache = await caches.open(SHELL_CACHE);

  await Promise.allSettled(
    PRECACHE_URLS.map((url) =>
      cache.add(new Request(url, { cache: 'reload' })).catch(() => null)
    )
  );

  const extraUrls = new Set();
  const fontCssUrls = new Set();

  try {
    const manifestRes = await fetch('/precache-manifest.json', { cache: 'reload' });
    if (manifestRes && manifestRes.ok) {
      const list = await manifestRes.json();
      if (Array.isArray(list)) {
        list.forEach((item) => {
          if (typeof item === 'string' && item.startsWith('/')) {
            extraUrls.add(item);
          }
        });
      }
    }
  } catch {
    // dev mode does not require precache-manifest.json
  }

  try {
    const htmlRes = await fetch('/index.html', { cache: 'reload' });
    if (htmlRes && htmlRes.ok) {
      await cache.put('/index.html', htmlRes.clone()).catch(() => {});
      await cache.put('/', htmlRes.clone()).catch(() => {});
      const htmlText = await htmlRes.text();
      const extracted = extractShellAssetUrls(htmlText);
      extracted.sameOriginUrls.forEach((u) => extraUrls.add(u));
      extracted.externalFontCssUrls.forEach((u) => fontCssUrls.add(u));
    }
  } catch {
    // ignore HTML discovery error if offline during registration
  }

  if (extraUrls.size > 0) {
    await Promise.allSettled(
      Array.from(extraUrls).map((url) =>
        cache.add(new Request(url, { cache: 'reload' })).catch(() => null)
      )
    );
  }

  if (fontCssUrls.size > 0) {
    const runtimeCache = await caches.open(RUNTIME_CACHE);
    await Promise.allSettled(
      Array.from(fontCssUrls).map((url) => runtimeCache.add(url).catch(() => null))
    );
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheAppShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== RUNTIME_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(async () => {
        // Clean out any accidental module scripts from active caches
        for (const cacheName of [SHELL_CACHE, RUNTIME_CACHE]) {
          try {
            const cache = await caches.open(cacheName);
            const requests = await cache.keys();
            for (const req of requests) {
              const reqUrl = new URL(req.url);
              if (
                reqUrl.pathname.startsWith('/node_modules/') ||
                reqUrl.pathname.startsWith('/src/') ||
                reqUrl.pathname.startsWith('/@') ||
                reqUrl.pathname.includes('.vite/') ||
                reqUrl.searchParams.has('v') ||
                reqUrl.searchParams.has('t') ||
                reqUrl.searchParams.has('import')
              ) {
                await cache.delete(req);
              }
            }
          } catch {
            // cache open safe ignore
          }
        }
      })
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function shouldBypassRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) return true;
  if (BYPASS_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
    return true;
  }
  // Bypass ALL cross-origin requests except Google Fonts so Auth/API requests never fail via SW
  if (
    url.origin !== self.location.origin &&
    url.hostname !== 'fonts.googleapis.com' &&
    url.hostname !== 'fonts.gstatic.com'
  ) {
    return true;
  }
  // NEVER cache Vite dev server bundles, node_modules, source code, or versioned module requests
  if (
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.includes('.vite/') ||
    url.searchParams.has('v') ||
    url.searchParams.has('t') ||
    url.searchParams.has('import')
  ) {
    return true;
  }
  return false;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassRequest(request, url)) {
    return;
  }

  // SPA navigation: Network-First with fast offline fallback to cached /index.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && url.origin === self.location.origin) {
            const copy = response.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => {
                cache.put('/index.html', copy.clone()).catch(() => {});
                if (url.pathname === '/' || url.pathname === '/admin') {
                  cache.put(url.pathname, copy).catch(() => {});
                }
              })
              .catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const shell = await caches.open(SHELL_CACHE);
          const exact = await shell.match(url.pathname, { ignoreVary: true });
          if (exact) return exact;
          const indexCached = await shell.match('/index.html', {
            ignoreSearch: true,
            ignoreVary: true,
          });
          if (indexCached) return indexCached;
          const rootCached = await shell.match('/', { ignoreVary: true });
          if (rootCached) return rootCached;
          return (
            (await caches.match('/index.html', { ignoreSearch: true, ignoreVary: true })) ||
            Response.error()
          );
        })
    );
    return;
  }

  // Google Fonts: Cache-First for fast offline Arabic typography
  if (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  ) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(request, { ignoreVary: true });
        if (cached) return cached;
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && (networkResponse.ok || networkResponse.type === 'opaque')) {
            cache.put(request, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          if (cached) return cached;
          if (url.hostname === 'fonts.googleapis.com') {
            return new Response('', {
              status: 200,
              headers: { 'Content-Type': 'text/css; charset=utf-8' },
            });
          }
          return Response.error();
        }
      })
    );
    return;
  }

  // Same-origin static assets (JS, CSS, images, icons, fonts): Cache-First / Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (runtimeCache) => {
        const shellCache = await caches.open(SHELL_CACHE);
        const cached =
          (await shellCache.match(request, { ignoreVary: true })) ||
          (await runtimeCache.match(request, { ignoreVary: true })) ||
          (await caches.match(request, { ignoreVary: true }));

        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              runtimeCache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }

        const networkResponse = await networkPromise;
        if (networkResponse) return networkResponse;

        return (
          (await shellCache.match(request, { ignoreSearch: true, ignoreVary: true })) ||
          (await runtimeCache.match(request, { ignoreSearch: true, ignoreVary: true })) ||
          (await caches.match(request, { ignoreSearch: true, ignoreVary: true })) ||
          Response.error()
        );
      })
    );
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { notification: { title: 'بوابة إعدادية المنتظر للبنين', body: event.data ? event.data.text() : 'لديك إشعار جديد' } };
  }
  const notif = payload.notification || payload.data || {};
  const title = notif.title || 'بوابة إعدادية المنتظر للبنين';
  const body = notif.body || 'يرجى فتح البوابة للاطلاع على التحديث الجديد.';
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/favicon.png',
      dir: 'rtl',
      lang: 'ar',
      data: { url: notif.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

