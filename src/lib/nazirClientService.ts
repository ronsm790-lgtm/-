import { apiFetch, getFirebaseIdToken, setFirebaseIdToken } from './api.ts';
import { auth } from './firebase.ts';
import {
  isNazirAllowedRole,
  sanitizeNazirContext,
  type NazirAllowedRole,
  type NazirSanitizedContext,
  type NazirStudentExemptionAnalysis,
} from './nazirRules.ts';

export interface NazirChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface NazirAskResponse {
  ok: boolean;
  reply?: string;
  unavailable?: boolean;
  provider?: string;
  model?: string;
  error?: string;
}

async function ensureFreshFirebaseToken(): Promise<string | null> {
  try {
    const current = auth.currentUser;
    if (current) {
      const fresh = await current.getIdToken();
      if (fresh) {
        setFirebaseIdToken(fresh);
        return fresh;
      }
    }
  } catch {
    // ignore refresh errors and fall back to cached token / express session
  }
  return getFirebaseIdToken();
}

export async function askNazirAssistant(params: {
  role: NazirAllowedRole;
  identityKey?: string;
  message: string;
  history?: NazirChatTurn[];
  contextPayload: Parameters<typeof sanitizeNazirContext>[0];
}): Promise<NazirAskResponse> {
  if (!isNazirAllowedRole(params.role)) {
    return {
      ok: false,
      error: 'المساعد الذكي «نظير» متاح حصراً للطلبة والمدرسين وإدارة المدرسة.',
    };
  }

  const fbToken = await ensureFreshFirebaseToken();
  const headers: Record<string, string> = {};
  if (fbToken) {
    headers['Authorization'] = `Bearer ${fbToken}`;
  }

  try {
    const data = await apiFetch<NazirAskResponse>('/api/nazir-ai', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        role: params.role,
        identityKey: params.identityKey,
        message: params.message,
        history: (params.history || []).slice(-6),
        context: params.contextPayload,
      }),
    });
    return data;
  } catch (err: any) {
    const status = err?.status;
    const payload = err?.data;
    if (status === 503 || payload?.unavailable) {
      return {
        ok: false,
        unavailable: true,
        error:
          payload?.error ||
          'المساعد الذكي «نظير» غير متاح مؤقتاً. جميع أقسام البوابة وحاسبة الإعفاء التلقائية مستمرة بالعمل بشكل طبيعي.',
      };
    }
    return {
      ok: false,
      unavailable: true,
      error:
        payload?.error ||
        err?.message ||
        'تعذر الاتصال بالمساعد الذكي مؤقتاً. تأكد من اتصالك بالإنترنت وحاول مجدداً.',
    };
  }
}

export function buildDeterministicOfflineFallbackReply(params: {
  question: string;
  role: NazirAllowedRole;
  sanitizedContext: NazirSanitizedContext | null;
  exemptionAnalysis?: NazirStudentExemptionAnalysis | null;
}): string | null {
  const q = String(params.question || '').toLowerCase();
  const ctx = params.sanitizedContext;

  if (params.role === 'student' && ctx?.student) {
    if (q.includes('اعف') || q.includes('إعف') || q.includes('كم درج') || q.includes('شكد')) {
      const ex = params.exemptionAnalysis || ctx.student.exemptionAnalysis;
      if (!ex) return null;
      const lines = [ex.summaryArabic];
      if (ex.individualExemptSubjects.length > 0) {
        lines.push(`المواد المستوفية للإعفاء الفردي حالياً: ${ex.individualExemptSubjects.join('، ')}.`);
      }
      if (ex.closestToIndividualSubject) {
        lines.push(
          `أقرب مادة للإعفاء الفردي: ${ex.closestToIndividualSubject.subjectName} (سعي ${ex.closestToIndividualSubject.annualEffort}، تحتاج ${ex.closestToIndividualSubject.marksNeeded} درجة للوصول إلى ${ex.rules.individualMin}).`
        );
      }
      return lines.join('\n');
    }
    if (q.includes('غياب') || q.includes('انذار') || q.includes('إنذار')) {
      const days = ctx.student.effectiveAbsentDays;
      if (typeof days === 'number') {
        return `مجموع أيام غيابك الفعلي المنشورة حالياً: (${days}) يوم — الحالة: ${ctx.student.warningLabel || 'اعتيادي'}.`;
      }
    }
  }

  if (params.role === 'teacher' && ctx?.teacher) {
    if (q.includes('صف') || q.includes('شعب') || q.includes('جدول') || q.includes('ماد')) {
      return `نطاقك المخصص حالياً يشمل (${ctx.teacher.assignedScopesCount}) تكليف دراسي، وبإجمالي (${ctx.teacher.assignedStudentsCount}) طالب، مع (${ctx.teacher.openInquiriesCount}) استفسار مفتوح.`;
    }
  }

  if ((params.role === 'owner' || params.role === 'supervisor') && ctx?.admin) {
    const a = ctx.admin;
    const parts: string[] = [];
    if (typeof a.studentsCount === 'number') parts.push(`الطلبة: ${a.studentsCount}`);
    if (typeof a.teachersCount === 'number') parts.push(`المدرسون: ${a.teachersCount}`);
    if (typeof a.pendingObjectionsCount === 'number') {
      parts.push(`اعتراضات معلقة: ${a.pendingObjectionsCount}`);
    }
    if (typeof a.openInquiriesCount === 'number') {
      parts.push(`استفسارات مفتوحة: ${a.openInquiriesCount}`);
    }
    if (a.validationAlertsSummary) {
      parts.push(`تنبيهات تدقيق البيانات: ${a.validationAlertsSummary.totalWarnings}`);
    }
    if (parts.length > 0) {
      return `ملخص فوري ضمن صلاحياتك: ${parts.join(' • ')}.`;
    }
  }

  return null;
}
