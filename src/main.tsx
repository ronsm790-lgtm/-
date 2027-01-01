import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {
  clearAllServiceWorkerCaches,
  installBootRecoveryHandlers,
  registerServiceWorker,
} from './lib/pwa.ts';

installBootRecoveryHandlers();
registerServiceWorker();

const rootEl = document.getElementById('root')!;
try {
  createRoot(rootEl).render(<App />);
} catch {
  rootEl.innerHTML =
    '<div dir="rtl" style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F4F6F9;font-family:system-ui,sans-serif;padding:20px;box-sizing:border-box;"><div style="max-width:420px;width:100%;background:#fff;border:1px solid #E2E8F0;border-radius:16px;padding:28px 24px;text-align:center;"><h2 style="color:#0B1F3A;margin:0 0 10px;font-size:18px;">تعذر تشغيل الواجهة مؤقتاً</h2><p style="color:#475569;font-size:13px;line-height:1.7;margin:0 0 18px;">قد تكون هناك ملفات قديمة مخزنة مؤقتاً بعد التحديث. اضغط الزر أدناه لتحديث البوابة.</p><button id="retry-boot-btn" type="button" style="width:100%;min-height:44px;border:0;border-radius:10px;background:#0B1F3A;color:#fff;font-size:13px;font-weight:700;cursor:pointer;">تحديث البوابة الآن</button></div></div>';
  const btn = document.getElementById('retry-boot-btn');
  if (btn) {
    btn.addEventListener('click', () => {
      void clearAllServiceWorkerCaches().finally(() => window.location.reload());
    });
  }
}
