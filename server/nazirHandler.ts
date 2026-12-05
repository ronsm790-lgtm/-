import { GoogleGenAI } from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';
import {
  isNazirAllowedRole,
  sanitizeNazirContext,
  type NazirAllowedRole,
  type NazirSanitizedContext,
} from '../src/lib/nazirRules.ts';

export type NazirAiProvider = 'gemini' | 'openai_compatible';

export interface NazirAiConfig {
  provider: NazirAiProvider;
  model: string;
  apiKey: string;
  openAiEndpoint?: string;
}

export interface NazirExpressAuth {
  authenticated: boolean;
  role: NazirAllowedRole | 'parent' | 'guest';
  identityKey?: string;
  displayName?: string;
}

export interface NazirRequestBody {
  message: string;
  role?: unknown;
  identityKey?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  context?: Record<string, unknown>;
}

export interface NazirHandlerResult {
  status: number;
  body: {
    ok: boolean;
    reply?: string;
    unavailable?: boolean;
    provider?: string;
    model?: string;
    error?: string;
  };
}

export interface NazirFirebaseConfig {
  apiKey: string;
  projectId: string;
  firestoreDatabaseId: string;
}

export interface NazirHandlerDeps {
  env?: Record<string, string | undefined>;
  readFirebaseConfig?: () => NazirFirebaseConfig;
  verifyFirebaseToken?: (
    idToken: string,
    apiKey: string
  ) => Promise<{
    verified: boolean;
    uid?: string;
    email?: string;
    emailVerified?: boolean;
  }>;
  verifyFirestoreUserRole?: (params: {
    idToken: string;
    uid: string;
    email?: string;
    claimedRole: NazirAllowedRole;
    identityKey?: string;
    fbConfig: NazirFirebaseConfig;
    env: Record<string, string | undefined>;
  }) => Promise<boolean>;
  generateAiText?: (params: {
    config: NazirAiConfig;
    systemInstruction: string;
    prompt: string;
  }) => Promise<string>;
}

const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

export function resolveNazirAiConfig(
  env: Record<string, string | undefined> = process.env
): NazirAiConfig {
  const rawProvider = String(env.NAZIR_AI_PROVIDER || 'gemini')
    .trim()
    .toLowerCase();
  const provider: NazirAiProvider =
    rawProvider === 'openai_compatible' || rawProvider === 'openai'
      ? 'openai_compatible'
      : 'gemini';

  const rawModel = String(
    env.NAZIR_AI_MODEL || env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL
  ).trim();
  // Guard against deprecated legacy models even if stale env is present
  const isDeprecatedGemini =
    provider === 'gemini' &&
    (/gemini-1\.[05]/i.test(rawModel) || /gemini-2\.0/i.test(rawModel));
  const model = isDeprecatedGemini || !rawModel ? DEFAULT_GEMINI_MODEL : rawModel;

  const rawKey =
    provider === 'openai_compatible'
      ? String(env.NAZIR_AI_API_KEY || env.OPENAI_API_KEY || '').trim()
      : String(env.GEMINI_API_KEY || '').trim();

  const isPlaceholder =
    !rawKey ||
    rawKey === 'MY_GEMINI_API_KEY' ||
    rawKey.startsWith('REPLACE_WITH') ||
    rawKey.includes('YOUR_');

  return {
    provider,
    model,
    apiKey: isPlaceholder ? '' : rawKey,
    openAiEndpoint: String(
      env.NAZIR_AI_ENDPOINT || 'https://api.openai.com/v1/chat/completions'
    ).trim(),
  };
}

export function defaultReadFirebaseConfig(
  env: Record<string, string | undefined> = process.env
): NazirFirebaseConfig {
  const fromEnv = {
    apiKey: String(env.FIREBASE_WEB_API_KEY || env.VITE_FIREBASE_API_KEY || '').trim(),
    projectId: String(env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || '').trim(),
    firestoreDatabaseId: String(
      env.FIREBASE_DATABASE_ID || env.VITE_FIREBASE_DATABASE_ID || '(default)'
    ).trim(),
  };
  if (fromEnv.apiKey && fromEnv.projectId) {
    return fromEnv;
  }

  try {
    const candidates = [
      path.resolve(process.cwd(), 'firebase-applet-config.json'),
      path.resolve(process.cwd(), '..', '..', 'firebase-applet-config.json'),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        return {
          apiKey: fromEnv.apiKey || String(parsed?.apiKey || ''),
          projectId: fromEnv.projectId || String(parsed?.projectId || ''),
          firestoreDatabaseId:
            fromEnv.firestoreDatabaseId !== '(default)'
              ? fromEnv.firestoreDatabaseId
              : String(parsed?.firestoreDatabaseId || '(default)'),
        };
      }
    }
  } catch {
    // ignore missing config
  }
  return fromEnv;
}

async function defaultVerifyFirebaseToken(
  idToken: string,
  apiKey: string
): Promise<{
  verified: boolean;
  uid?: string;
  email?: string;
  emailVerified?: boolean;
}> {
  if (!idToken || !apiKey) return { verified: false };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!resp.ok) return { verified: false };
    const data = (await resp.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
      }>;
    };
    const user = data?.users?.[0];
    if (!user?.localId) return { verified: false };
    return {
      verified: true,
      uid: user.localId,
      email: user.email ? String(user.email).toLowerCase() : undefined,
      emailVerified: Boolean(user.emailVerified),
    };
  } catch {
    return { verified: false };
  }
}

async function fetchFirestoreDocFields(params: {
  idToken: string;
  projectId: string;
  databaseId: string;
  docPath: string;
}): Promise<Record<string, unknown> | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      params.projectId
    )}/databases/${encodeURIComponent(
      params.databaseId || '(default)'
    )}/documents/${params.docPath}`;
    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${params.idToken}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      fields?: Record<
        string,
        {
          stringValue?: string;
          booleanValue?: boolean;
        }
      >;
    };
    if (!json?.fields) return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(json.fields)) {
      if (v.stringValue !== undefined) out[k] = v.stringValue;
      else if (v.booleanValue !== undefined) out[k] = v.booleanValue;
    }
    return out;
  } catch {
    return null;
  }
}

async function defaultVerifyFirestoreUserRole(params: {
  idToken: string;
  uid: string;
  email?: string;
  claimedRole: NazirAllowedRole;
  identityKey?: string;
  fbConfig: NazirFirebaseConfig;
  env: Record<string, string | undefined>;
}): Promise<boolean> {
  const bootstrappedOwnerEmail = String(
    params.env.OWNER_GOOGLE_EMAIL || 'ronsm799@gmail.com'
  )
    .trim()
    .toLowerCase();

  if (
    (params.claimedRole === 'owner' || params.claimedRole === 'supervisor') &&
    params.email &&
    params.email === bootstrappedOwnerEmail
  ) {
    return true;
  }

  if (!params.fbConfig.projectId) {
    return false;
  }

  if (params.claimedRole === 'owner' || params.claimedRole === 'supervisor') {
    const adminDoc = await fetchFirestoreDocFields({
      idToken: params.idToken,
      projectId: params.fbConfig.projectId,
      databaseId: params.fbConfig.firestoreDatabaseId,
      docPath: `admins/${encodeURIComponent(params.uid)}`,
    });
    if (adminDoc && adminDoc.active === true) {
      return true;
    }
  }

  const cleanIdentity = String(params.identityKey || '').trim();
  if (!cleanIdentity) {
    return false;
  }

  if (params.claimedRole === 'student') {
    const userDoc = await fetchFirestoreDocFields({
      idToken: params.idToken,
      projectId: params.fbConfig.projectId,
      databaseId: params.fbConfig.firestoreDatabaseId,
      docPath: `users/${encodeURIComponent(`student_${cleanIdentity}`)}`,
    });
    if (!userDoc) return false;
    return (
      userDoc.role === 'student' &&
      userDoc.linkedGoogleUid === params.uid &&
      userDoc.isActive !== false
    );
  }

  const staffDoc = await fetchFirestoreDocFields({
    idToken: params.idToken,
    projectId: params.fbConfig.projectId,
    databaseId: params.fbConfig.firestoreDatabaseId,
    docPath: `users/${encodeURIComponent(`staff_${cleanIdentity.toLowerCase()}`)}`,
  });
  if (!staffDoc) return false;
  const linkedMatches = staffDoc.linkedGoogleUid === params.uid;
  const isStaffActive = staffDoc.isActive !== false;
  if (!linkedMatches || !isStaffActive) return false;

  if (params.claimedRole === 'teacher') {
    return (
      staffDoc.role === 'teacher' ||
      staffDoc.role === 'supervisor' ||
      staffDoc.role === 'owner'
    );
  }
  return staffDoc.role === 'owner' || staffDoc.role === 'supervisor';
}

async function defaultGenerateAiText(params: {
  config: NazirAiConfig;
  systemInstruction: string;
  prompt: string;
}): Promise<string> {
  if (params.config.provider === 'openai_compatible') {
    const endpoint =
      params.config.openAiEndpoint || 'https://api.openai.com/v1/chat/completions';
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.config.apiKey}`,
      },
      body: JSON.stringify({
        model: params.config.model,
        temperature: 0.3,
        messages: [
          { role: 'system', content: params.systemInstruction },
          { role: 'user', content: params.prompt },
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`AI provider returned status ${resp.status}`);
    }
    const json = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json?.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('Empty response from AI provider');
    return text;
  }

  const ai = new GoogleGenAI({
    apiKey: params.config.apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const response = await ai.models.generateContent({
    model: params.config.model,
    contents: params.prompt,
    config: {
      systemInstruction: params.systemInstruction,
      temperature: 0.3,
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error('Empty response from Gemini');
  }
  return text;
}

export function buildNazirSystemInstruction(role: NazirAllowedRole): string {
  const roleLabel =
    role === 'student'
      ? 'طالب'
      : role === 'teacher'
        ? 'مدرّس'
        : role === 'owner'
          ? 'مدير المدرسة'
          : 'مشرف إداري';

  return [
    'أنت «نظير – NAZIR»، المساعد الذكي المدرسي الرسمي لإعدادية المنتظر للبنين.',
    `المستخدم الحالي يحمل صفة: (${roleLabel}).`,
    'قواعد صارمة لا يجوز مخالفتها أبداً:',
    '1. أجب باللغة العربية الواضحة، وافهم اللهجة العراقية واستخدم لمسة عراقية مهذبة وطبيعية عند ملاءمتها، مع الحفاظ على الاحترام والوضوح.',
    '2. التزم حرفياً ببيانات السياق المُمررة لك فقط. يُمنع منعاً باتاً اختلاق درجات أو مواعيد أو إحصائيات أو أسماء غير موجودة في السياق.',
    '3. لا تقم بأي حسابات مدرسية من عندك: إذا تضمن السياق تحليل الإعفاء أو المعدلات أو الغيابات المحسوبة مسبقاً (exemptionAnalysis)، اشرح الأرقام المحسوبة كما هي بدقة ووضوح.',
    '4. إذا كانت الدرجات أو المعلومات المطلوبة ناقصة أو غير منشورة، وضّح للمستخدم أن البيانات غير مكتملة أو غير منشورة حالياً دون تخمين.',
    '5. التزم بصلاحيات الدور: لا تذكر أي بيانات تخص طلاباً آخرين للطالب، ولا تتجاوز نطاق المدرّس أو صلاحيات المشرف.',
    '6. اجعل إجاباتك مركّزة ومرتبة وسهلة القراءة داخل نافذة المساعد.',
  ].join('\n');
}

export function buildNazirPrompt(params: {
  message: string;
  sanitizedContext: NazirSanitizedContext;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
}): string {
  const historyLines = (params.history || [])
    .slice(-6)
    .map((h) => `${h.role === 'user' ? 'المستخدم' : 'نظير'}: ${String(h.text || '').slice(0, 600)}`)
    .join('\n');

  return [
    'السياق الرسمي الموثق والمحسوب من النظام (JSON):',
    JSON.stringify(params.sanitizedContext),
    historyLines ? `\nملخص المحادثة الأخيرة:\n${historyLines}` : '',
    `\nسؤال المستخدم الحالي:\n${params.message}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function handleNazirRequest(
  params: {
    method: string;
    bearerToken?: string | null;
    expressAuth?: NazirExpressAuth | null;
    body?: NazirRequestBody;
  },
  deps: NazirHandlerDeps = {}
): Promise<NazirHandlerResult> {
  const env = deps.env ?? process.env;
  const aiConfig = resolveNazirAiConfig(env);

  if (params.method === 'GET') {
    return {
      status: 200,
      body: {
        ok: true,
        unavailable: !aiConfig.apiKey,
        provider: aiConfig.provider,
        model: aiConfig.model,
      },
    };
  }

  if (params.method !== 'POST') {
    return {
      status: 405,
      body: { ok: false, error: 'الطريقة غير مدعومة.' },
    };
  }

  const body = params.body || ({} as NazirRequestBody);
  const claimedRole = body.role;

  // Immediate explicit block for parent / guest / unknown roles
  if (!isNazirAllowedRole(claimedRole)) {
    return {
      status: 403,
      body: {
        ok: false,
        error: 'المساعد الذكي «نظير» متاح حصراً للطلبة والمدرسين وإدارة المدرسة.',
      },
    };
  }

  const message = String(body.message || '').trim();
  if (!message || message.length > 2000) {
    return {
      status: 400,
      body: {
        ok: false,
        error: 'يرجى كتابة سؤال واضح (بحد أقصى ٢٠٠٠ حرف).',
      },
    };
  }

  // Server-side authentication verification
  let verifiedRole: NazirAllowedRole | null = null;

  if (params.expressAuth?.authenticated) {
    if (!isNazirAllowedRole(params.expressAuth.role)) {
      return {
        status: 403,
        body: {
          ok: false,
          error: 'غير مصرح لهذا الحساب باستخدام المساعد الذكي «نظير».',
        },
      };
    }
    if (params.expressAuth.role !== claimedRole) {
      return {
        status: 403,
        body: {
          ok: false,
          error: 'عدم تطابق في صلاحية الدور المطلوب.',
        },
      };
    }
    verifiedRole = params.expressAuth.role;
  } else {
    const idToken = String(params.bearerToken || '').trim();
    if (!idToken) {
      return {
        status: 401,
        body: {
          ok: false,
          error: 'يجب تسجيل الدخول بحساب طالب أو مدرس أو إدارة لاستخدام المساعد نظير.',
        },
      };
    }

    const fbConfig = (deps.readFirebaseConfig ?? defaultReadFirebaseConfig)(env);
    const verifyTokenFn = deps.verifyFirebaseToken ?? defaultVerifyFirebaseToken;
    const tokenRes = await verifyTokenFn(idToken, fbConfig.apiKey);

    if (!tokenRes.verified || !tokenRes.uid || !tokenRes.emailVerified) {
      return {
        status: 401,
        body: {
          ok: false,
          error: 'تعذر التحقق من جلسة المستخدم. يرجى إعادة تسجيل الدخول.',
        },
      };
    }

    const verifyRoleFn = deps.verifyFirestoreUserRole ?? defaultVerifyFirestoreUserRole;
    const roleAuthorized = await verifyRoleFn({
      idToken,
      uid: tokenRes.uid,
      email: tokenRes.email,
      claimedRole,
      identityKey: body.identityKey,
      fbConfig,
      env,
    });

    if (!roleAuthorized) {
      return {
        status: 403,
        body: {
          ok: false,
          error: 'تم رفض الوصول: الصلاحيات لا تطابق الدور المصرح به في السجل.',
        },
      };
    }
    verifiedRole = claimedRole;
  }

  // Strictly sanitize context by verified server role
  const rawCtx = (body.context || {}) as Record<string, unknown>;
  const sanitized = sanitizeNazirContext({
    role: verifiedRole,
    schoolName: String(rawCtx.schoolName || 'إعدادية المنتظر للبنين'),
    academicYear: String(rawCtx.academicYear || ''),
    currentPage: String(rawCtx.currentPage || ''),
    studentData:
      verifiedRole === 'student'
        ? (rawCtx.studentData as Parameters<typeof sanitizeNazirContext>[0]['studentData'])
        : undefined,
    teacherData:
      verifiedRole === 'teacher'
        ? (rawCtx.teacherData as Parameters<typeof sanitizeNazirContext>[0]['teacherData'])
        : undefined,
    adminData:
      verifiedRole === 'owner' || verifiedRole === 'supervisor'
        ? (rawCtx.adminData as Parameters<typeof sanitizeNazirContext>[0]['adminData'])
        : undefined,
  });

  if (!sanitized) {
    return {
      status: 403,
      body: {
        ok: false,
        error: 'الدور غير مخوّل لاستخدام نظير.',
      },
    };
  }

  if (!aiConfig.apiKey) {
    return {
      status: 503,
      body: {
        ok: false,
        unavailable: true,
        provider: aiConfig.provider,
        model: aiConfig.model,
        error:
          'المساعد الذكي «نظير» غير متاح مؤقتاً لعدم تهيئة مفتاح خدمة الذكاء الاصطناعي على الخادم. تستمر كافة خدمات البوابة وحاسبة الإعفاء التلقائية بالعمل بشكل طبيعي.',
      },
    };
  }

  try {
    const generateFn = deps.generateAiText ?? defaultGenerateAiText;
    const reply = await generateFn({
      config: aiConfig,
      systemInstruction: buildNazirSystemInstruction(verifiedRole),
      prompt: buildNazirPrompt({
        message,
        sanitizedContext: sanitized,
        history: Array.isArray(body.history) ? body.history : [],
      }),
    });

    return {
      status: 200,
      body: {
        ok: true,
        reply,
        provider: aiConfig.provider,
        model: aiConfig.model,
      },
    };
  } catch (err) {
    console.error('NAZIR AI backend error:', err instanceof Error ? err.message : err);
    return {
      status: 503,
      body: {
        ok: false,
        unavailable: true,
        provider: aiConfig.provider,
        model: aiConfig.model,
        error:
          'تعذر الاتصال بخدمة الذكاء الاصطناعي للمساعد «نظير» مؤقتاً. يمكنك مواصلة استخدام جميع أقسام البوابة والحاسبة التلقائية للإعفاء بشكل طبيعي.',
      },
    };
  }
}
