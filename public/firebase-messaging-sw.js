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
  const notificationTitle = payload.notification?.title || 'إشعار جديد من إعدادية المنتظر';
  const notificationOptions = {
    body: payload.notification?.body || 'لديك تحديث جديد في النظام.',
    icon: '/assets/aistudio/school_logo_original_f35f0f97.jpg',
    data: payload.data
  };

  self.registration.showNotification(notificationTitle, notificationOptions);
});
