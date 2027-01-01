importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging-compat.js');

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
  const data = payload.data || {};
  const category = String(data.category || '');
  const target = String(data.navigationTarget || '');
  const customTitle = String(data.title || (payload.notification && payload.notification.title) || '').trim();
  const customBody = String(data.body || (payload.notification && payload.notification.body) || '').trim();
  let notificationTitle = 'لديك إشعار جديد';
  if (category === 'announcement' || target === 'home') {
    notificationTitle = 'تم نشر إعلان أو تبليغ جديد';
  } else if (
    category === 'grade' ||
    category === 'grade_published' ||
    category === 'grade_saved' ||
    target === 'grades'
  ) {
    notificationTitle = customTitle || 'تم نشر درجتك';
  } else if (
    category === 'objection' ||
    category === 'objection_published' ||
    category === 'objection_resolved'
  ) {
    notificationTitle = 'تم تحديث نتيجة الاعتراض';
  } else if (category === 'schedule_published' || category === 'schedule_updated' || target === 'schedules') {
    notificationTitle = 'تم تحديث الجدول الدراسي';
  } else if (category === 'exam_postponed' || category === 'exam_cancelled') {
    notificationTitle = 'تم تحديث جدول الامتحانات';
  } else if (category === 'attendance' || target === 'attendance') {
    notificationTitle = 'تم تحديث سجل الغيابات';
  } else if (category === 'inquiry_reply' || category === 'inquiry_new' || target === 'inquiries') {
    notificationTitle = 'لديك رسالة أو رد جديد';
  }

  const hasCustomGradeBody =
    (category === 'grade_published' || target === 'grades') &&
    customBody &&
    customBody !== 'افتح الإشعار للانتقال إلى القسم المختص.' &&
    customBody !== 'افتح البوابة المدرسية للاطلاع على التفاصيل.';

  const notificationOptions = {
    body: hasCustomGradeBody ? customBody : 'افتح البوابة المدرسية للاطلاع على التفاصيل.',
    icon: '/icon-192.png',
    badge: '/favicon.png',
    dir: 'rtl',
    lang: 'ar',
    data
  };

  self.registration.showNotification(notificationTitle, notificationOptions);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (let i = 0; i < windowClients.length; i++) {
        const client = windowClients[i];
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow('/');
      }
    })
  );
});
