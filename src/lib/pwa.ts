import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const ACTIVE_SW_CACHE_PATTERN = /^almuntadhar-pwa-v(\d+)/;
const MIN_PRESERVED_SW_VERSION = 30;

function isLegacyCacheKey(key: string): boolean {
  const match = ACTIVE_SW_CACHE_PATTERN.exec(key);
  if (!match) return false;
  return Number(match[1]) < MIN_PRESERVED_SW_VERSION;
}

export function registerServiceWorker(): void {
  if (typeof window === 'undefined') {
    return;
  }

  // Only purge genuinely obsolete pre-v30 SW caches and stray dev module entries.
  // Never delete the currently active Service Worker cache!
  if ('caches' in window) {
    window.caches
      .keys()
      .then(async (keys) => {
        for (const key of keys) {
          if (isLegacyCacheKey(key)) {
            await window.caches.delete(key).catch(() => {});
          } else if (ACTIVE_SW_CACHE_PATTERN.test(key)) {
            const cache = await window.caches.open(key).catch(() => null);
            if (cache) {
              const reqs = await cache.keys();
              for (const req of reqs) {
                const p = new URL(req.url).pathname;
                if (
                  p.startsWith('/node_modules/') ||
                  p.startsWith('/src/') ||
                  p.startsWith('/@') ||
                  p.includes('.vite/')
                ) {
                  await cache.delete(req).catch(() => {});
                }
              }
            }
          }
        }
      })
      .catch(() => {});
  }

  if (!('serviceWorker' in navigator)) {
    return;
  }

  const doRegister = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        if (navigator.onLine !== false) {
          void registration.update().catch(() => {});
        }
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              installing.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
      })
      .catch(() => {
        // SW registration failure should never block portal startup
      });

    if (navigator.onLine !== false) {
      navigator.serviceWorker
        .register('/firebase-messaging-sw.js')
        .then((registration) => {
          void registration.update().catch(() => {});
        })
        .catch(() => {
          // Firebase Messaging SW fallback handled at token registration time
        });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', doRegister, { once: true });
  } else {
    doRegister();
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const standaloneMatch =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(standaloneMatch);

    const ua = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(ua);
    setIsIOS(isIOSDevice);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [justReconnected, setJustReconnected] = useState(false);

  useEffect(() => {
    let timer: number | null = null;
    const handleOnline = () => {
      setIsOnline(true);
      setJustReconnected(true);
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => setJustReconnected(false), 4500);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setJustReconnected(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      if (timer) window.clearTimeout(timer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return { isOnline, justReconnected };
}
