async (page) => {
  const URL = 'http://localhost:3000';
  const errors = [];
  page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`CONSOLE: ${m.text()}`); });

  const adminUser = {
    id: 1,
    username: 'director',
    fullName: 'الأستاذ عدي عبدالكاظم',
    role: 'owner',
    isActive: true,
    assignments: [],
    permissions: {
      manageStructure: true, manageStudents: true, manageGrades: true, publishGrades: true,
      manageImportExport: true, manageAnnouncements: true, manageSettings: true, manageSchedules: true,
    },
  };
  const year = { id: 1, name: '2026-2027', isCurrent: true, isArchived: false, attendanceLessonsPerDay: 6, attendanceLessonsToDay: 4 };
  const structure = {
    academicYears: [year],
    classes: [{ id: 1, name: 'السادس العلمي', isMinisterial: true, sortOrder: 1 }],
    sections: [{ id: 1, classId: 1, name: 'أ', sortOrder: 1 }],
    subjects: [
      { id: 1, name: 'التربية الإسلامية', maxScore: 100, sortOrder: 1 },
      { id: 2, name: 'الرياضيات', maxScore: 100, sortOrder: 2 },
    ],
    exams: [{ id: 1, academicYearId: 1, name: 'الشهر الأول (ف1)', type: 'monthly', isActive: true, sortOrder: 1 }],
  };
  const students = [
    { id: 101, academicYearId: 1, fullName: 'أحمد علي حسن الجبوري', inquiryCode: '20261001001', classId: 1, className: 'السادس العلمي', sectionId: 1, sectionName: 'أ', isActive: true, notes: '', createdAt: '2026-10-01T08:00:00Z', updatedAt: '2026-10-01T08:00:00Z' },
    { id: 102, academicYearId: 1, fullName: 'حسن محمد كريم الشمري', inquiryCode: '20261001002', classId: 1, className: 'السادس العلمي', sectionId: 1, sectionName: 'أ', isActive: true, notes: '', createdAt: '2026-10-01T08:00:00Z', updatedAt: '2026-10-01T08:00:00Z' },
    { id: 103, academicYearId: 1, fullName: 'مصطفى جعفر صادق التميمي', inquiryCode: '20261001003', classId: 1, className: 'السادس العلمي', sectionId: 1, sectionName: 'أ', isActive: true, notes: '', createdAt: '2026-10-01T08:00:00Z', updatedAt: '2026-10-01T08:00:00Z' },
  ];
  const auditLogs = [
    { id: 9001, actorUsername: 'director', actorName: 'الأستاذ عدي عبدالكاظم', actorRole: 'owner', operationType: 'delete', action: 'student_deleted', entityType: 'student', entityId: '20261009999', targetLabel: 'سجاد خالد محمود', summary: 'حذف سجل الطالب سجاد خالد محمود نهائياً من السادس العلمي', createdAt: '2026-12-22T09:15:30.000Z' },
    { id: 9002, actorUsername: 'teacher_math', actorName: 'الأستاذ علي جاسم', actorRole: 'teacher', operationType: 'entry', action: 'save_grades', entityType: 'grades', entityId: '2', targetLabel: 'الرياضيات - الشهر الأول', summary: 'إدخال 32 درجة لطلبة السادس العلمي شعبة أ', createdAt: '2026-12-22T08:40:12.000Z' },
    { id: 9003, actorUsername: 'director', actorName: 'الأستاذ عدي عبدالكاظم', actorRole: 'owner', operationType: 'publish', action: 'publish_grades', entityType: 'grades', entityId: '1', targetLabel: 'التربية الإسلامية', summary: 'نشر درجات الشهر الأول على بوابة الطلبة', createdAt: '2026-12-21T14:22:05.000Z' },
  ];
  const settings = {
    schoolName: 'إعدادية المنتظر للبنين', republicHeader: 'جمهورية العراق', ministryHeader: 'وزارة التربية', directorate: 'المديرية العامة لتربية واسط',
    academicYear: '2026-2027', contactInfo: '', footerText: '', printNote: 'معتمد للطباعة الرسمية على ورق A4',
    emblemUrl: '/assets/aistudio/school_logo_original_f35f0f97.jpg', ministrySealUrl: '', primaryColor: '#0B1F3A', accentColor: '#C59B27', publicSyncMode: 'all_updates',
  };
  const snapshot = {
    updatedAt: '2026-12-22T09:00:00Z',
    stats: { totalStudents: 3, totalClasses: 1, totalSections: 1, totalSubjects: 2, totalExams: 1, publishedGrades: 1, unpublishedGrades: 1 },
    alerts: [], auditLogs, classes: structure.classes, sections: structure.sections, subjects: structure.subjects, exams: structure.exams, academicYears: [year], selectedYearId: 1, students, announcements: [],
  };

  await page.addInitScript(({ adminUser, settings, structure, students, snapshot, auditLogs }) => {
    const token = 'test_tok_redesign_2026';
    const wrap = (data) => ({ v: 1, savedAt: new Date().toISOString(), data });
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    window.localStorage.setItem('al_muntadhar_admin_token', token);
    window.localStorage.setItem('almuntadhar_offline_cache_v1:admin_session', JSON.stringify(wrap({ tokenPrefix: token.slice(0, 16), admin: adminUser })));
    window.localStorage.setItem('almuntadhar_offline_cache_v1:admin_snapshot:current', JSON.stringify(wrap(snapshot)));
    window.localStorage.setItem('almuntadhar_offline_cache_v1:admin_snapshot:1', JSON.stringify(wrap(snapshot)));
    window.localStorage.setItem('almuntadhar_offline_cache_v1:bootstrap:current', JSON.stringify(wrap({ settings, academicYears: structure.academicYears, selectedYear: structure.academicYears[0], exams: structure.exams, announcements: [] })));
    const req = window.indexedDB.open('al_muntadhar_local_db_v1', 2);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('collections')) db.createObjectStore('collections');
    };
    req.onsuccess = (e) => {
      const db = e.target.result;
      const tx = db.transaction(['kv', 'collections'], 'readwrite');
      const kv = tx.objectStore('kv');
      const cols = tx.objectStore('collections');
      kv.put(token, 'al_muntadhar_admin_token');
      kv.put(wrap({ tokenPrefix: token.slice(0, 16), admin: adminUser }), 'admin_session');
      kv.put(wrap(snapshot), 'admin_snapshot:current');
      kv.put(wrap(snapshot), 'admin_snapshot:1');
      kv.put(structure, 'school_structure_v1');
      kv.put(settings, 'school_settings_v1');
      kv.put(wrap({ settings, academicYears: structure.academicYears, selectedYear: structure.academicYears[0], exams: structure.exams, announcements: [] }), 'bootstrap:current');
      cols.put(students, 'all_students_v1');
      cols.put(auditLogs, 'audit_logs_v1');
      cols.put([], 'all_grades_y1');
      cols.put([], 'all_attendance_daily_v1');
      cols.put([], 'all_attendance_direct_v1');
    };
  }, { adminUser, settings, structure, students, snapshot, auditLogs });

  // Desktop 1440x900
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(URL + '/admin', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);

  await page.locator('aside nav button', { hasText: 'الإدارة' }).first().click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: '.playwright-cli/desktop_admin_subtabs.png' });

  await page.getByTestId('open-operations-log-btn').click();
  await page.waitForTimeout(500);
  const dLogTable = await page.getByTestId('operations-log-table').isVisible();
  const dLogText = await page.getByTestId('operations-log-table').innerText();
  const logHasRawSnake = dLogText.includes('student_deleted');
  const logHasArabicDelete = dLogText.includes('حذف طالب');
  await page.screenshot({ path: '.playwright-cli/desktop_operations_log.png' });

  await page.locator('aside nav button', { hasText: 'الطلبة' }).first().click();
  await page.waitForTimeout(500);
  const studentsTxt = await page.locator('main').innerText();
  const studentsHasVoice = studentsTxt.includes('الإدخال الصوتي');
  const deleteBtnHeight = await page.locator('[data-testid^="delete-student-btn-"]').first().evaluate((el) => Math.round(el.getBoundingClientRect().height)).catch(() => 0);
  const studentsOverflow = await page.evaluate(() => ({ docScroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  await page.screenshot({ path: '.playwright-cli/desktop_students.png' });

  // Open delete student confirmation modal
  const deleteBtn = page.locator('[data-testid^="delete-student-btn-"]').first();
  let deleteModalVisible = false;
  if (await deleteBtn.isVisible().catch(() => false)) {
    await deleteBtn.click();
    await page.waitForTimeout(250);
    deleteModalVisible = await page.getByTestId('delete-student-confirm-modal').isVisible();
    await page.getByRole('button', { name: 'إلغاء' }).first().click();
    await page.waitForTimeout(200);
  }

  await page.locator('aside nav button', { hasText: 'الدرجات' }).first().click();
  await page.waitForTimeout(500);
  const gradesTxt = await page.locator('main').innerText();
  const gradesHasVoice = gradesTxt.includes('الإدخال الصوتي') || gradesTxt.includes('رصد صوتي');
  await page.screenshot({ path: '.playwright-cli/desktop_grades_hub.png' });

  await page.locator('aside nav button', { hasText: 'الغيابات' }).first().click();
  await page.waitForTimeout(800);
  const dAttOverflow = await page.evaluate(() => ({ docScroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  await page.screenshot({ path: '.playwright-cli/desktop_attendance.png' });

  // Tablet 768x1024
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(500);
  const tAttOverflow = await page.evaluate(() => ({ docScroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  await page.screenshot({ path: '.playwright-cli/tablet_attendance.png' });

  // Mobile 375x812
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(600);
  const mAttOverflow = await page.evaluate(() => ({ docScroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  await page.screenshot({ path: '.playwright-cli/mobile_attendance.png' });

  await page.getByTestId('admin-bottom-nav').getByRole('button', { name: 'الإدارة' }).click();
  await page.waitForTimeout(500);
  await page.getByTestId('open-operations-log-btn').click();
  await page.waitForTimeout(500);
  const mLogCards = await page.getByTestId('operations-log-cards').isVisible();
  const mobileDupTrailingVisible = await page.getByTestId('open-operations-log-btn').isVisible().catch(() => false);
  const mLogOverflow = await page.evaluate(() => ({ docScroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  await page.screenshot({ path: '.playwright-cli/mobile_operations_log.png' });

  return {
    dLogTable,
    logHasRawSnake,
    logHasArabicDelete,
    mLogCards,
    mobileDupTrailingVisible,
    deleteBtnHeight,
    deleteModalVisible,
    studentsHasVoice,
    gradesHasVoice,
    studentsOverflow,
    dAttOverflow,
    tAttOverflow,
    mAttOverflow,
    mLogOverflow,
    errors,
  };
}
