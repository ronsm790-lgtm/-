importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyDTGSx37dSpEhqYam465e3sncRBslNqpAU",
  authDomain: "mntzr2023-56d09.firebaseapp.com",
  projectId: "mntzr2023-56d09",
  storageBucket: "mntzr2023-56d09.firebasestorage.app",
  messagingSenderId: "44927317875",
  appId: "1:44927317875:web:e2997ec6df043cf70ff706"
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const data = (payload && payload.data) || {};
  const notif = (payload && payload.notification) || {};

  const notificationTitle =
    notif.title ||
    data.title ||
    'إشعار جديد من إعدادية المنتظر';

  const notificationBody =
    notif.body ||
    data.body ||
    'لديك تحديث جديد في النظام.';

  const targetUrl = data.url || '/';
  const navigationTarget = data.navigationTarget || 'home';
  const notificationId = data.notificationId || data.tag || `fcm_${Date.now()}`;

  return self.registration.showNotification(notificationTitle, {
    body: notificationBody,
    icon: '/icon-192.png',
    badge: '/favicon.png',
    dir: 'rtl',
    lang: 'ar',
    tag: String(data.tag || notificationId),
    renotify: true,
    requireInteraction: false,
    data: {
      url: targetUrl,
      navigationTarget,
      notificationId,
    },
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const targetUrl = String(data.url || '/');
  const navigationTarget = String(data.navigationTarget || 'home');
  const notificationId = String(data.notificationId || '');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({
            type: 'FCM_NOTIFICATION_CLICK',
            url: targetUrl,
            navigationTarget,
            notificationId,
          });
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
