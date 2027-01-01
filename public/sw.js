const CACHE_VERSION = 'almuntadhar-pwa-v32';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const NAVIGATE_TIMEOUT_MS = 10000;

function isValidResponseForPath(pathname, response) {
  if (!response || !response.ok) return false;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  if (/\.(?:js|mjs|cjs)$/i.test(pathname)) {
    return ct.includes('javascript') || ct.includes('ecmascript');
  }
  if (/\.css$/i.test(pathname)) {
    return ct.includes('text/css');
  }
  if (/\.json$/i.test(pathname)) {
    return ct.includes('json');
  }
  if (/\.(?:png|jpg|jpeg|webp|gif|svg|ico)$/i.test(pathname)) {
    return !ct.includes('text/html');
  }
  return true;
}

function isHtmlResponse(response) {
  if (!response || !response.ok) return false;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  return ct.includes('text/html');
}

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

function normalizeSameOriginAssetUrl(raw) {
  const value = (raw || '').trim();
  if (!value || value.startsWith('#') || value.startsWith('data:') || value.startsWith('mailto:')) {
    return null;
  }
  try {
    const resolved = new URL(value, self.location.origin);
    if (resolved.origin !== self.location.origin) {
      return { external: true, url: resolved };
    }
    if (
      resolved.pathname.endsWith('/assets/app-icon.png') ||
      resolved.pathname.startsWith('/src/') ||
      resolved.pathname.startsWith('/node_modules/') ||
      resolved.pathname.startsWith('/@') ||
      resolved.pathname.includes('.vite/') ||
      resolved.pathname.includes('/assets/aistudio/Screenshot') ||
      resolved.pathname.includes('/assets/aistudio/Picsart_')
    ) {
      return null;
    }
    return { external: false, url: resolved, key: `${resolved.pathname}${resolved.search}` };
  } catch {
    return null;
  }
}

function extractShellAssetUrls(htmlText) {
  const scriptAndStyleUrls = new Set();
  const sameOriginUrls = new Set();
  const externalFontCssUrls = new Set();

  // 1) Explicitly extract all <script ... src="..."> tags
  const scriptTagRegex = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))[^>]*>/gi;
  let match;
  while ((match = scriptTagRegex.exec(htmlText)) !== null) {
    const raw = match[1] || match[2] || match[3] || '';
    const parsed = normalizeSameOriginAssetUrl(raw);
    if (parsed && !parsed.external) {
      scriptAndStyleUrls.add(parsed.key);
    }
  }

  // 2) Explicitly extract all <link ... rel="stylesheet"|"modulepreload" ... href="..."> tags (any attribute order)
  const linkTagRegex = /<link\b[^>]*>/gi;
  while ((match = linkTagRegex.exec(htmlText)) !== null) {
    const tag = match[0];
    const relMatch = /\brel\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i.exec(tag);
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i.exec(tag);
    if (!hrefMatch) continue;
    const rel = (relMatch ? relMatch[1] || relMatch[2] || relMatch[3] || '' : '').toLowerCase();
    const href = hrefMatch[1] || hrefMatch[2] || hrefMatch[3] || '';
    const parsed = normalizeSameOriginAssetUrl(href);
    if (!parsed) continue;

    const isStylesheet = /\bstylesheet\b/.test(rel);
    const isModulePreload = /\bmodulepreload\b/.test(rel);
    if (parsed.external) {
      if (isStylesheet && parsed.url.hostname === 'fonts.googleapis.com') {
        externalFontCssUrls.add(parsed.url.href);
      }
      continue;
    }

    if (isStylesheet || isModulePreload) {
      scriptAndStyleUrls.add(parsed.key);
    } else if (/\b(?:icon|apple-touch-icon|manifest)\b/.test(rel)) {
      sameOriginUrls.add(parsed.key);
    }
  }

  return {
    scriptAndStyleUrls: Array.from(scriptAndStyleUrls),
    sameOriginUrls: Array.from(sameOriginUrls),
    externalFontCssUrls: Array.from(externalFontCssUrls),
  };
}

async function putAssetIntoShellCache(cache, assetUrl) {
  try {
    const res = await fetch(new Request(assetUrl, { cache: 'reload' }));
    const p = new URL(assetUrl, self.location.origin).pathname;
    if (isValidResponseForPath(p, res)) {
      await cache.put(assetUrl, res);
    }
  } catch {
    // ignore individual asset precache error while offline
  }
}

async function precacheAppShell() {
  const cache = await caches.open(SHELL_CACHE);

  await Promise.allSettled(
    PRECACHE_URLS.map((url) => putAssetIntoShellCache(cache, url))
  );

  const coreShellUrls = new Set();
  const extraUrls = new Set();
  const fontCssUrls = new Set();

  // Fetch /index.html and explicitly cache all same-origin <script src> and <link rel="stylesheet" href> tags into SHELL_CACHE
  try {
    const htmlRes = await fetch(new Request('/index.html', { cache: 'reload' }));
    if (htmlRes && htmlRes.ok && isHtmlResponse(htmlRes)) {
      await cache.put('/index.html', htmlRes.clone()).catch(() => {});
      await cache.put('/', htmlRes.clone()).catch(() => {});
      const htmlText = await htmlRes.text();
      const extracted = extractShellAssetUrls(htmlText);
      extracted.scriptAndStyleUrls.forEach((u) => coreShellUrls.add(u));
      extracted.sameOriginUrls.forEach((u) => extraUrls.add(u));
      extracted.externalFontCssUrls.forEach((u) => fontCssUrls.add(u));
    }
  } catch {
    // ignore HTML discovery error if offline during registration
  }

  try {
    const manifestRes = await fetch(new Request('/precache-manifest.json', { cache: 'reload' }));
    if (manifestRes && manifestRes.ok) {
      const list = await manifestRes.json();
      if (Array.isArray(list)) {
        list.forEach((item) => {
          const parsed = typeof item === 'string' ? normalizeSameOriginAssetUrl(item) : null;
          if (parsed && !parsed.external) {
            if (/\.(?:js|mjs|cjs|css)$/i.test(parsed.url.pathname)) {
              coreShellUrls.add(parsed.key);
            } else {
              extraUrls.add(parsed.key);
            }
          }
        });
      }
    }
  } catch {
    // dev mode does not require precache-manifest.json
  }

  if (coreShellUrls.size > 0) {
    await Promise.allSettled(
      Array.from(coreShellUrls).map((url) => putAssetIntoShellCache(cache, url))
    );
  }

  if (extraUrls.size > 0) {
    await Promise.allSettled(
      Array.from(extraUrls).map((url) => putAssetIntoShellCache(cache, url))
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
        // Clean out any accidental module scripts or poisoned HTML entries from active caches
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
                continue;
              }
              const matched = await cache.match(req);
              if (matched && !isValidResponseForPath(reqUrl.pathname, matched)) {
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

function buildEmergencyOfflineShell() {
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>بوابة إعدادية المنتظر للبنين</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F4F6F9;color:#0B1F3A;font-family:system-ui,-apple-system,sans-serif;padding:20px;box-sizing:border-box}
    .card{max-width:420px;width:100%;background:#fff;border:1px solid #E2E8F0;border-radius:16px;padding:28px 24px;text-align:center;box-shadow:0 8px 30px rgba(11,31,58,.08)}
    .badge{display:inline-flex;align-items:center;gap:8px;padding:6px 14px;border-radius:999px;background:#0B1F3A;color:#FDE68A;font-size:12px;font-weight:700;margin-bottom:16px}
    h1{font-size:18px;margin:0 0 10px}
    p{font-size:13px;line-height:1.8;color:#475569;margin:0 0 20px}
    button{width:100%;min-height:44px;border:0;border-radius:10px;background:#0B1F3A;color:#fff;font-size:13px;font-weight:700;cursor:pointer}
  </style>
</head>
<body>
  <main class="card">
    <div class="badge">وضع عدم الاتصال</div>
    <h1>بوابة إعدادية المنتظر للبنين</h1>
    <p>وضع عدم الاتصال - بانتظار أول اتصال بالإنترنت لمزامنة البيانات.</p>
    <button type="button" onclick="location.reload()">إعادة المحاولة</button>
  </main>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('navigate-timeout'));
      }
    }, timeoutMs);
    fetch(request)
      .then((res) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(res);
        }
      })
      .catch((err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
  });
}

async function resolveCachedNavigationShell(pathname) {
  const shell = await caches.open(SHELL_CACHE);
  const candidates = [
    await shell.match('/index.html', { ignoreSearch: true, ignoreVary: true }),
    await shell.match(pathname, { ignoreSearch: true, ignoreVary: true }),
    await shell.match('/', { ignoreSearch: true, ignoreVary: true }),
    await caches.match('/index.html', { ignoreSearch: true, ignoreVary: true }),
    await caches.match('/', { ignoreSearch: true, ignoreVary: true }),
  ];
  for (const res of candidates) {
    if (res && isHtmlResponse(res)) {
      return res;
    }
  }
  return buildEmergencyOfflineShell();
}

function buildOfflineSubresourceFallback(pathname) {
  if (/\.css$/i.test(pathname)) {
    return new Response('', {
      status: 200,
      headers: { 'Content-Type': 'text/css; charset=utf-8' },
    });
  }
  if (/\.(?:js|mjs|cjs)$/i.test(pathname)) {
    return new Response('', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'application/javascript; charset=utf-8' },
    });
  }
  if (/\.json$/i.test(pathname)) {
    return new Response('{}', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  if (/\.(?:png|jpg|jpeg|webp|gif|svg|ico)$/i.test(pathname)) {
    const transparentSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
    return new Response(transparentSvg, {
      status: 200,
      headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' },
    });
  }
  if (/\.(?:woff2?|ttf|eot|otf)$/i.test(pathname)) {
    return new Response(null, {
      status: 204,
      statusText: 'Offline Font Skipped',
    });
  }
  return new Response('', {
    status: 503,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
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

  // SPA navigation: Network-First with timeout and guaranteed fallback to SHELL_CACHE index.html
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetchWithTimeout(request, NAVIGATE_TIMEOUT_MS);
          if (response && response.ok && url.origin === self.location.origin && isHtmlResponse(response)) {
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
            return response;
          }
          // Non-ok (e.g. 5xx) or non-HTML navigation response: fall back to cached shell
          return resolveCachedNavigationShell(url.pathname);
        } catch {
          return resolveCachedNavigationShell(url.pathname);
        }
      })()
    );
    return;
  }

  // Google Fonts: Cache-First with safe non-ERR_FAILED offline fallbacks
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
          if (url.hostname === 'fonts.googleapis.com') {
            return new Response('', {
              status: 200,
              headers: { 'Content-Type': 'text/css; charset=utf-8' },
            });
          }
          return new Response(null, {
            status: 204,
            statusText: 'Offline Font Skipped',
          });
        }
      })
    );
    return;
  }

  // Same-origin static assets (JS, CSS, images, icons, fonts): validate MIME and never return ERR_FAILED offline
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (runtimeCache) => {
        const shellCache = await caches.open(SHELL_CACHE);
        let cached =
          (await shellCache.match(request, { ignoreVary: true })) ||
          (await shellCache.match(request, { ignoreSearch: true, ignoreVary: true })) ||
          (await runtimeCache.match(request, { ignoreVary: true })) ||
          (await runtimeCache.match(request, { ignoreSearch: true, ignoreVary: true })) ||
          (await caches.match(request, { ignoreSearch: true, ignoreVary: true }));

        if (cached && !isValidResponseForPath(url.pathname, cached)) {
          await shellCache.delete(request).catch(() => {});
          await runtimeCache.delete(request).catch(() => {});
          cached = undefined;
        }

        const networkPromise = fetch(request)
          .then((response) => {
            if (isValidResponseForPath(url.pathname, response)) {
              const targetCache = /\.(?:js|mjs|cjs|css)$/i.test(url.pathname)
                ? shellCache
                : runtimeCache;
              targetCache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }

        const networkResponse = await networkPromise;
        if (networkResponse) {
          return networkResponse;
        }

        return buildOfflineSubresourceFallback(url.pathname);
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

