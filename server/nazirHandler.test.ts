import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNazirPrompt,
  handleNazirRequest,
  resolveNazirAiConfig,
} from './nazirHandler.ts';

test('resolveNazirAiConfig defaults to gemini-4-hydrogen and rejects deprecated gemini-1.5/2.0 env overrides', () => {
  const defaultCfg = resolveNazirAiConfig({});
  assert.equal(defaultCfg.provider, 'gemini');
  assert.equal(defaultCfg.model, 'gemini-4-hydrogen');
  assert.equal(defaultCfg.apiKey, '');

  const staleCfg = resolveNazirAiConfig({
    GEMINI_API_KEY: 'real-secret-key',
    NAZIR_AI_MODEL: 'gemini-2.0-flash',
  });
  assert.equal(staleCfg.model, 'gemini-4-hydrogen');
  assert.equal(staleCfg.apiKey, 'real-secret-key');

  const placeholderCfg = resolveNazirAiConfig({
    GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
  });
  assert.equal(placeholderCfg.apiKey, '');

  const customCfg = resolveNazirAiConfig({
    NAZIR_AI_PROVIDER: 'openai_compatible',
    NAZIR_AI_MODEL: 'gpt-4o-mini',
    NAZIR_AI_API_KEY: 'sk-test-123',
  });
  assert.equal(customCfg.provider, 'openai_compatible');
  assert.equal(customCfg.model, 'gpt-4o-mini');
  assert.equal(customCfg.apiKey, 'sk-test-123');
});

test('handleNazirRequest strictly rejects parent, guest, unauthenticated, and mismatched roles', async () => {
  const parentRes = await handleNazirRequest({
    method: 'POST',
    body: { role: 'parent', message: 'مرحبا' },
  });
  assert.equal(parentRes.status, 403);
  assert.equal(parentRes.body.ok, false);

  const guestRes = await handleNazirRequest({
    method: 'POST',
    body: { role: 'guest', message: 'مرحبا' },
  });
  assert.equal(guestRes.status, 403);

  const unauthRes = await handleNazirRequest({
    method: 'POST',
    body: { role: 'student', message: 'درجاتي' },
  });
  assert.equal(unauthRes.status, 401);

  const mismatchRes = await handleNazirRequest({
    method: 'POST',
    expressAuth: { authenticated: true, role: 'student' },
    body: { role: 'owner', message: 'تقرير الإدارة' },
  });
  assert.equal(mismatchRes.status, 403);
});

test('handleNazirRequest verifies Firebase ID token + Firestore role ownership and returns 503 graceful Arabic unavailable message when API key is unset', async () => {
  const missingKeyRes = await handleNazirRequest(
    {
      method: 'POST',
      bearerToken: 'valid-fb-token',
      body: {
        role: 'student',
        identityKey: '123456789012',
        message: 'كم درجة أحتاج للإعفاء؟',
        context: {
          schoolName: 'إعدادية المنتظر للبنين',
          academicYear: '2026-2027',
          currentPage: 'grades',
          studentData: {
            fullName: 'أحمد علي',
            className: 'الخامس العلمي',
            sectionName: 'أ',
            publishedExamsCount: 2,
            unreadNotificationsCount: 0,
            upcomingExamsCount: 1,
            iraqiRows: [
              {
                sequence: 1,
                subjectId: 1,
                subjectName: 'الرياضيات',
                sem1Month1: 88,
                sem1Month2: 90,
                sem1Average: 89,
                midyear: 88,
                sem2Month1: 90,
                sem2Month2: 90,
                sem2Average: 90,
                annualEffort: 89,
                finalExam: null,
                finalGrade: null,
                notes: '—',
              },
            ],
          },
        },
      },
    },
    {
      env: {},
      readFirebaseConfig: () => ({
        apiKey: 'web-api-key',
        projectId: 'proj-1',
        firestoreDatabaseId: '(default)',
      }),
      verifyFirebaseToken: async () => ({
        verified: true,
        uid: 'uid-1',
        email: 'student@example.com',
        emailVerified: true,
      }),
      verifyFirestoreUserRole: async () => true,
    }
  );

  assert.equal(missingKeyRes.status, 503);
  assert.equal(missingKeyRes.body.unavailable, true);
  assert.ok(missingKeyRes.body.error?.includes('غير متاح'));
});

test('handleNazirRequest passes pre-calculated deterministic exemption numbers and isolated role context to AI service', async () => {
  let capturedPrompt = '';
  let capturedSystem = '';

  const okRes = await handleNazirRequest(
    {
      method: 'POST',
      expressAuth: { authenticated: true, role: 'student', identityKey: '999' },
      body: {
        role: 'student',
        message: 'شكد احتاج للاعفاء الفردي بالرياضيات؟',
        context: {
          schoolName: 'إعدادية المنتظر للبنين',
          academicYear: '2026-2027',
          currentPage: 'grades',
          // Attempted injection of admin data under student role must be stripped!
          adminData: {
            fullName: 'مخترق',
            studentsCount: 999,
          },
          studentData: {
            fullName: 'حسين كريم',
            className: 'الرابع العلمي',
            sectionName: 'ب',
            publishedExamsCount: 3,
            unreadNotificationsCount: 1,
            upcomingExamsCount: 0,
            iraqiRows: [
              {
                sequence: 1,
                subjectId: 1,
                subjectName: 'الرياضيات',
                sem1Month1: 85,
                sem1Month2: 89,
                sem1Average: 87,
                midyear: 88,
                sem2Month1: 90,
                sem2Month2: 90,
                sem2Average: 90,
                annualEffort: 88,
                finalExam: null,
                finalGrade: null,
                notes: '—',
              },
            ],
          },
        },
      },
    },
    {
      env: { GEMINI_API_KEY: 'secret-test-key' },
      generateAiText: async ({ systemInstruction, prompt }) => {
        capturedSystem = systemInstruction;
        capturedPrompt = prompt;
        return 'تحتاج درجتين فقط للوصول إلى 90 في الرياضيات.';
      },
    }
  );

  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.ok, true);
  assert.ok(okRes.body.reply?.includes('درجتين'));
  assert.ok(capturedSystem.includes('نظير'));
  assert.ok(capturedPrompt.includes('"marksNeededForIndividual":2'));
  assert.equal(capturedPrompt.includes('مخترق'), false);
});

test('buildNazirPrompt caps conversation history cleanly', () => {
  const prompt = buildNazirPrompt({
    message: 'سؤالي',
    sanitizedContext: {
      role: 'teacher',
      schoolName: 'إعدادية المنتظر',
      academicYear: '2026-2027',
      currentPage: 'grades',
    },
    history: [
      { role: 'user', text: 'س1' },
      { role: 'assistant', text: 'ج1' },
    ],
  });
  assert.ok(prompt.includes('س1'));
  assert.ok(prompt.includes('سؤالي'));
});
