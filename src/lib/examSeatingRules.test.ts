import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addBenchToColumn,
  addColumnToSector,
  addSectorToHall,
  assignExamSeatNumbersAuto,
  autoDistributeStudentsToHalls,
  checkDuplicateExamSeatNumber,
  chunkHallSectorsForPrint,
  clearClassAssignments,
  computeHallCapacity,
  createDefaultHallTemplate,
  enumerateHallSeats,
  filterEligibleClassesForExamSeating,
  filterEligibleStudentsForExamSeating,
  filterHallsForDesignerExam,
  getColumnStudentSlotsCount,
  groupAssignmentsForPrint,
  moveColumnAcrossSectors,
  placeOrMoveStudentToSeat,
  prepareExamHallTemplateForFirestore,
  prepareExamSeatAssignmentForFirestore,
  prepareExamSeatingPlanForFirestore,
  removeBenchFromColumn,
  removeSectorFromHall,
  reorderBenchesInColumn,
  reorderColumnsInSector,
  reorderSectorsInHall,
  resolveStudentPublishedSeating,
  setColumnBenchesBatch,
  setColumnStudentSlotsCount,
  updateBenchSeatsCount,
  validateAssignmentsForPlan,
} from './examSeatingRules.ts';
import type {
  ExamSeatingPlan,
  SchoolClass,
  Student,
} from '../types/school.ts';

const SAMPLE_CLASSES: SchoolClass[] = [
  { id: 1, name: 'الرابع العلمي', isMinisterial: false, displayOrder: 1, createdAt: '' },
  { id: 2, name: 'الخامس العلمي', isMinisterial: false, displayOrder: 2, createdAt: '' },
  { id: 3, name: 'السادس العلمي', isMinisterial: true, displayOrder: 3, createdAt: '' },
];

const SAMPLE_STUDENTS: Student[] = [
  { id: 101, academicYearId: 1, fullName: 'أحمد علي', inquiryCode: 'ID101', classId: 1, className: 'الرابع العلمي', sectionId: 1, sectionName: 'أ', isActive: true, parentWhatsapp: '', notes: '', createdAt: '', updatedAt: '' },
  { id: 102, academicYearId: 1, fullName: 'باقر حسن', inquiryCode: 'ID102', classId: 1, className: 'الرابع العلمي', sectionId: 2, sectionName: 'ب', isActive: true, parentWhatsapp: '', notes: '', createdAt: '', updatedAt: '' },
  { id: 201, academicYearId: 1, fullName: 'جعفر كريم', inquiryCode: 'ID201', classId: 2, className: 'الخامس العلمي', sectionId: 1, sectionName: 'أ', isActive: true, parentWhatsapp: '', notes: '', createdAt: '', updatedAt: '' },
  { id: 202, academicYearId: 1, fullName: 'حيدر صادق', inquiryCode: 'ID202', classId: 2, className: 'الخامس العلمي', sectionId: 1, sectionName: 'أ', isActive: true, parentWhatsapp: '', notes: '', createdAt: '', updatedAt: '' },
  { id: 301, academicYearId: 1, fullName: 'زيد طارق', inquiryCode: 'ID301', classId: 3, className: 'السادس العلمي', sectionId: 1, sectionName: 'أ', isActive: true, parentWhatsapp: '', notes: '', createdAt: '', updatedAt: '' },
  { id: 302, academicYearId: 1, fullName: 'سجاد نجم', inquiryCode: 'ID302', classId: 3, className: 'السادس العلمي', sectionId: 1, sectionName: 'أ', isActive: false, parentWhatsapp: '', notes: '', createdAt: '', updatedAt: '' },
];

test('midyear includes grades 4, 5, 6 while final restricts strictly to grades 4 and 5 only', () => {
  const midyearClasses = filterEligibleClassesForExamSeating(SAMPLE_CLASSES, 'midyear');
  assert.deepEqual(
    midyearClasses.map((c) => c.id),
    [1, 2, 3]
  );

  const finalClasses = filterEligibleClassesForExamSeating(SAMPLE_CLASSES, 'final');
  assert.deepEqual(
    finalClasses.map((c) => c.id),
    [1, 2]
  );

  const midyearStudents = filterEligibleStudentsForExamSeating(
    SAMPLE_STUDENTS,
    SAMPLE_CLASSES,
    'midyear',
    1
  );
  // 5 active students across 4/5/6 (inactive 302 excluded)
  assert.equal(midyearStudents.length, 5);
  assert.equal(midyearStudents.some((s) => s.id === 301), true);

  const finalStudents = filterEligibleStudentsForExamSeating(
    SAMPLE_STUDENTS,
    SAMPLE_CLASSES,
    'final',
    1
  );
  assert.equal(finalStudents.length, 4);
  assert.equal(finalStudents.some((s) => s.classId === 3), false);
});

test('interactive hall geometry mutators support sectors, columns (سرر), variable benches & seats, and reordering', () => {
  let hall = createDefaultHallTemplate({
    id: 'hall_1',
    name: 'قاعة 1',
    code: '1',
    sectorsCount: 2,
    columnsPerSector: 2,
    benchesPerColumn: 3,
    seatsPerBench: 2,
  });

  // 2 sectors * 2 cols * 3 benches * 2 seats = 24 seats
  assert.equal(computeHallCapacity(hall).seatsCount, 24);

  // Add a 3rd sector and rename
  hall = addSectorToHall(hall, 'القطاع الثالث');
  assert.equal(hall.sectors.length, 3);
  hall = reorderSectorsInHall(hall, 2, 0);
  assert.equal(hall.sectors[0].name, 'القطاع الثالث');

  // Remove sector back to 2
  hall = removeSectorFromHall(hall, hall.sectors[0].id);
  assert.equal(hall.sectors.length, 2);

  // Add column (السرة الوسطى) to sector 0 and reorder
  const sec0 = hall.sectors[0];
  hall = addColumnToSector(hall, sec0.id, 'السرة الوسطى', 4, 3);
  assert.equal(hall.sectors[0].columns.length, 3);
  hall = reorderColumnsInSector(hall, sec0.id, 2, 1);
  assert.equal(hall.sectors[0].columns[1].name, 'السرة الوسطى');

  // Move column across sectors
  hall = moveColumnAcrossSectors(
    hall,
    hall.sectors[0].id,
    hall.sectors[0].columns[1].id,
    hall.sectors[1].id
  );
  assert.equal(hall.sectors[0].columns.length, 2);
  assert.equal(hall.sectors[1].columns.length, 3);

  // Variable benches & seats per bench
  const colId = hall.sectors[0].columns[0].id;
  hall = addBenchToColumn(hall, hall.sectors[0].id, colId, 3);
  assert.equal(hall.sectors[0].columns[0].benches.length, 4);
  const targetBench = hall.sectors[0].columns[0].benches[3];
  hall = updateBenchSeatsCount(hall, hall.sectors[0].id, colId, targetBench.id, 4);
  hall = reorderBenchesInColumn(hall, hall.sectors[0].id, colId, 3, 0);
  assert.equal(hall.sectors[0].columns[0].benches[0].seatsCount, 4);
  hall = removeBenchFromColumn(hall, hall.sectors[0].id, colId, hall.sectors[0].columns[0].benches[0].id);
  assert.equal(hall.sectors[0].columns[0].benches.length, 3);

  // Batch resize benches inside a column
  hall = setColumnBenchesBatch(hall, hall.sectors[0].id, colId, 2, 1);
  assert.equal(hall.sectors[0].columns[0].benches.length, 2);
  assert.equal(hall.sectors[0].columns[0].benches[0].seatsCount, 1);

  // Default hall creates 3 adjacent columns per sector with 10 sequential slots each
  const defaultHall = createDefaultHallTemplate({ name: 'قاعة رقم (1)', code: '1' });
  assert.equal(defaultHall.sectors.length, 2);
  assert.equal(defaultHall.sectors[0].name, 'القطاع رقم (1)');
  assert.deepEqual(
    defaultHall.sectors[0].columns.map((c) => c.name),
    ['السرة اليمنى', 'السرة الوسطى', 'السرة اليسرى']
  );
  assert.equal(getColumnStudentSlotsCount(defaultHall.sectors[0].columns[0]), 10);
  const resized = setColumnStudentSlotsCount(
    defaultHall,
    defaultHall.sectors[0].id,
    defaultHall.sectors[0].columns[0].id,
    14
  );
  assert.equal(getColumnStudentSlotsCount(resized.sectors[0].columns[0]), 14);
});

test('auto-distribution mixes classes, prevents double booking, validates duplicate seat numbers, and supports move/swap', () => {
  const hall = createDefaultHallTemplate({
    id: 'hall_a',
    name: 'القاعة الأولى',
    code: 'H1',
    sectorsCount: 1,
    columnsPerSector: 2,
    benchesPerColumn: 2,
    seatsPerBench: 2, // 8 seats
  });

  const plan: ExamSeatingPlan = {
    id: 'plan_midyear_1',
    academicYearId: 1,
    examKind: 'midyear',
    examId: null,
    examTitle: 'امتحان نصف السنة',
    eligibleClassIds: [1, 2, 3],
    participatingHallIds: [hall.id],
    hallSnapshots: { [hall.id]: hall },
    seatNumberConfig: { prefix: 'M-', startNumber: 101, step: 1, zeroPad: 3 },
    status: 'published',
    updatedBy: 'owner',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  const dist = autoDistributeStudentsToHalls({
    plan,
    students: SAMPLE_STUDENTS,
    classes: SAMPLE_CLASSES,
    existingAssignments: [],
    strategy: 'alternate_classes',
    fillMode: 'redistribute_all',
    actorUsername: 'owner',
  });

  assert.equal(dist.assignments.length, 5);
  assert.equal(dist.unplacedStudents.length, 0);
  assert.deepEqual(
    dist.assignments.map((a) => a.examSeatNumber),
    ['M-101', 'M-102', 'M-103', 'M-104', 'M-105']
  );

  // Alternating classes means seat 0 and seat 1 don't share the same classId
  assert.notEqual(dist.assignments[0].classId, dist.assignments[1].classId);

  // Validation passes cleanly
  assert.equal(validateAssignmentsForPlan(plan, dist.assignments).length, 0);

  // Duplicate seat number check catches collision
  const dup = checkDuplicateExamSeatNumber(dist.assignments, dist.assignments[1].studentId, 'M-101');
  assert.equal(dup.duplicate, true);

  // Moving to an occupied seat without swap is blocked
  const slots = enumerateHallSeats(hall);
  const blockedMove = placeOrMoveStudentToSeat({
    plan,
    assignments: dist.assignments,
    student: SAMPLE_STUDENTS[0],
    targetSlot: slots[1],
    classes: SAMPLE_CLASSES,
    swapIfOccupied: false,
    actorUsername: 'owner',
  });
  assert.equal(blockedMove.ok, false);

  // Moving with swapIfOccupied swaps seats cleanly with zero duplicates
  const swapped = placeOrMoveStudentToSeat({
    plan,
    assignments: dist.assignments,
    student: SAMPLE_STUDENTS[0],
    targetSlot: slots[1],
    classes: SAMPLE_CLASSES,
    swapIfOccupied: true,
    actorUsername: 'owner',
  });
  assert.equal(swapped.ok, true);
  assert.equal(validateAssignmentsForPlan(plan, swapped.assignments).length, 0);

  // Re-numbering preserves manual seat number edits without creating duplicates
  const withManual = swapped.assignments.map((a, idx) =>
    idx === 0 ? { ...a, examSeatNumber: 'M-102', isManualSeatNumber: true } : a
  );
  const renumbered = assignExamSeatNumbersAuto({
    assignments: withManual,
    hallOrderIds: plan.participatingHallIds,
    hallSnapshots: plan.hallSnapshots,
    config: plan.seatNumberConfig,
    preserveManual: true,
    actorUsername: 'owner',
  });
  assert.equal(validateAssignmentsForPlan(plan, renumbered).length, 0);
});

test('student-only inquiry returns highlighted seating ONLY for student role and blocks parent/guest completely', () => {
  const hall = createDefaultHallTemplate({
    id: 'hall_b',
    name: 'قاعة المختبر',
    code: 'H2',
  });

  const plan: ExamSeatingPlan = {
    id: 'plan_final_1',
    academicYearId: 1,
    examKind: 'final',
    examId: null,
    examTitle: 'الامتحان النهائي',
    eligibleClassIds: [1, 2],
    participatingHallIds: [hall.id],
    hallSnapshots: { [hall.id]: hall },
    occupiedSlotKeysByHall: { [hall.id]: ['hall_b::sec_1::col_1::bn_1::1'] },
    seatNumberConfig: { prefix: '', startNumber: 500, step: 1, zeroPad: 0 },
    status: 'published',
    updatedBy: 'owner',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  const slots = enumerateHallSeats(hall);
  const assignment = {
    id: 'seat_1',
    planId: plan.id,
    academicYearId: 1,
    examKind: 'final' as const,
    examTitle: plan.examTitle,
    planStatus: 'published' as const,
    studentId: 101,
    studentNationalId: 'ID101',
    studentFullName: 'أحمد علي',
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 1,
    sectionName: 'أ',
    hallId: hall.id,
    hallName: hall.name,
    hallCode: hall.code,
    sectorId: slots[0].sectorId,
    sectorName: slots[0].sectorName,
    columnId: slots[0].columnId,
    columnName: slots[0].columnName,
    benchId: slots[0].benchId,
    benchNumber: slots[0].benchNumber,
    seatIndex: slots[0].seatIndex,
    seatSlotKey: slots[0].seatSlotKey,
    examSeatNumber: '500',
    updatedBy: 'owner',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  // Student role succeeds
  const studentResult = resolveStudentPublishedSeating({
    viewerRole: 'student',
    studentNationalId: 'ID101',
    plans: [plan],
    assignments: [assignment],
  });
  assert.equal(studentResult.length, 1);
  assert.equal(studentResult[0].assignment.examSeatNumber, '500');
  assert.ok(studentResult[0].hall);

  // Parent & guest MUST get empty array (zero access!)
  assert.equal(
    resolveStudentPublishedSeating({
      viewerRole: 'parent',
      studentNationalId: 'ID101',
      plans: [plan],
      assignments: [assignment],
    }).length,
    0
  );
  assert.equal(
    resolveStudentPublishedSeating({
      viewerRole: 'guest',
      studentNationalId: 'ID101',
      plans: [plan],
      assignments: [assignment],
    }).length,
    0
  );

  // Print grouping splits cleanly by hall, class, and section
  assert.equal(groupAssignmentsForPrint([assignment], 'hall').length, 1);
  assert.equal(groupAssignmentsForPrint([assignment], 'class').length, 1);
  assert.equal(groupAssignmentsForPrint([assignment], 'section').length, 1);
});

test('hall designer filtering scopes halls by chosen examKind while preserving shared legacy halls', () => {
  const midyearHall = createDefaultHallTemplate({
    id: 'h_mid',
    name: 'قاعة نصف السنة 1',
    code: '1',
    examKind: 'midyear',
  });
  const finalHall = createDefaultHallTemplate({
    id: 'h_fin',
    name: 'قاعة النهائي 1',
    code: '2',
    examKind: 'final',
  });
  const sharedHall = createDefaultHallTemplate({
    id: 'h_shared',
    name: 'قاعة مشتركة',
    code: '3',
  });

  const midyearVisible = filterHallsForDesignerExam(
    [midyearHall, finalHall, sharedHall],
    'midyear'
  );
  assert.deepEqual(
    midyearVisible.map((h) => h.id),
    ['h_mid', 'h_shared']
  );

  const finalVisible = filterHallsForDesignerExam(
    [midyearHall, finalHall, sharedHall],
    'final'
  );
  assert.deepEqual(
    finalVisible.map((h) => h.id),
    ['h_fin', 'h_shared']
  );
});

function assertFlatAndDefined(val: unknown, path = 'root'): void {
  assert.notEqual(val, undefined, `Unexpected undefined at ${path}`);
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i += 1) {
      assert.equal(Array.isArray(val[i]), false, `Nested array at ${path}[${i}]`);
      assertFlatAndDefined(val[i], `${path}[${i}]`);
    }
    return;
  }
  if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) {
      assertFlatAndDefined(v, `${path}.${k}`);
    }
  }
}

test('Firestore exam seating serializers eliminate undefined, normalize empty hallCode/sectionName/isManualSeatNumber, and preserve flat structure', () => {
  const hall = createDefaultHallTemplate({
    id: 'hall_clean',
    name: 'قاعة (1)',
    code: '',
    examKind: 'midyear',
  });
  const cleanHall = prepareExamHallTemplateForFirestore(hall);
  assertFlatAndDefined(cleanHall, 'hall');
  assert.equal(cleanHall.code, '1');
  assert.equal(cleanHall.examKind, 'midyear');

  const plan: ExamSeatingPlan = {
    id: 'plan_y1_midyear',
    academicYearId: 1,
    examKind: 'midyear',
    examId: null,
    examTitle: 'امتحان نصف السنة',
    eligibleClassIds: [1, 2, 3],
    participatingHallIds: [hall.id],
    hallSnapshots: { [hall.id]: hall },
    occupiedSlotKeysByHall: { [hall.id]: ['hall_clean::sec_1::col_1::bn_1::1'] },
    seatNumberConfig: { prefix: 'م-', startNumber: 1, step: 1, zeroPad: 0 },
    status: 'draft',
    updatedBy: 'owner',
    createdAt: '2026-12-12T00:00:00Z',
    updatedAt: '2026-12-12T00:00:00Z',
  };
  const cleanPlan = prepareExamSeatingPlanForFirestore(plan);
  assertFlatAndDefined(cleanPlan, 'plan');

  const cleanAssignment = prepareExamSeatAssignmentForFirestore({
    id: 'plan_y1_midyear__stu_101',
    planId: plan.id,
    academicYearId: 1,
    examKind: 'midyear',
    examTitle: plan.examTitle,
    planStatus: 'draft',
    studentId: 101,
    studentNationalId: 'ID101',
    studentFullName: 'أحمد علي',
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 1,
    sectionName: '',
    hallId: hall.id,
    hallName: hall.name,
    hallCode: '',
    sectorId: 'sec_1',
    sectorName: 'القطاع رقم (1)',
    columnId: 'col_1',
    columnName: 'السرة اليمنى',
    benchId: 'bn_1',
    benchNumber: 1,
    seatIndex: 1,
    seatSlotKey: 'hall_clean::sec_1::col_1::bn_1::1',
    examSeatNumber: '1',
    updatedBy: 'owner',
    updatedAt: '2026-12-12T00:00:00Z',
  });
  assertFlatAndDefined(cleanAssignment, 'assignment');
  assert.equal(cleanAssignment.sectionName, '—');
  assert.equal(cleanAssignment.isManualSeatNumber, false);
});

test('per-class separate distribution preserves other classes on shared hall maps and prevents slot collisions', () => {
  const hall1 = createDefaultHallTemplate({
    id: 'h_shared_1',
    name: 'قاعة رقم (1)',
    code: '1',
    sectorsCount: 3,
    columnsPerSector: 2,
    benchesPerColumn: 2,
    seatsPerBench: 1, // 12 seats across 3 sectors
  });

  // Chunking puts 2 sectors per print page ([sec1, sec2], [sec3])
  const chunks = chunkHallSectorsForPrint(hall1, 2);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].length, 2);
  assert.equal(chunks[1].length, 1);

  const plan: ExamSeatingPlan = {
    id: 'plan_per_class_1',
    academicYearId: 1,
    examKind: 'midyear',
    examId: null,
    examTitle: 'امتحان نصف السنة',
    eligibleClassIds: [1, 2, 3],
    participatingHallIds: [hall1.id],
    hallSnapshots: { [hall1.id]: hall1 },
    seatNumberConfig: { prefix: '', startNumber: 1001, step: 1, zeroPad: 0 },
    status: 'published',
    updatedBy: 'owner',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  // Step 1: Distribute class 1 (الرابع العلمي) separately
  const step1 = autoDistributeStudentsToHalls({
    plan,
    students: SAMPLE_STUDENTS,
    classes: SAMPLE_CLASSES,
    existingAssignments: [],
    strategy: 'sequential_by_class',
    fillMode: 'redistribute_all',
    targetClassId: 1,
    actorUsername: 'owner',
  });
  assert.equal(step1.assignments.length, 2);
  assert.equal(step1.assignments.every((a) => a.classId === 1), true);

  // Step 2: Distribute class 2 (الخامس العلمي) separately onto the SAME hall map without touching class 1
  const step2 = autoDistributeStudentsToHalls({
    plan,
    students: SAMPLE_STUDENTS,
    classes: SAMPLE_CLASSES,
    existingAssignments: step1.assignments,
    strategy: 'sequential_by_class',
    fillMode: 'redistribute_all',
    targetClassId: 2,
    actorUsername: 'owner',
  });
  assert.equal(step2.assignments.length, 4);
  assert.equal(step2.assignments.filter((a) => a.classId === 1).length, 2);
  assert.equal(step2.assignments.filter((a) => a.classId === 2).length, 2);
  assert.equal(validateAssignmentsForPlan(plan, step2.assignments).length, 0);

  // Step 3: Clear ONLY class 1 preserves class 2 seats
  const afterClearClass1 = clearClassAssignments(step2.assignments, 1);
  assert.equal(afterClearClass1.length, 2);
  assert.equal(afterClearClass1.every((a) => a.classId === 2), true);

  // Step 4: Student inquiry resolves peers in the same hall for student role, while still blocking parent/guest
  const studentInquiry = resolveStudentPublishedSeating({
    viewerRole: 'student',
    studentNationalId: 'ID201',
    plans: [plan],
    assignments: step2.assignments,
  });
  assert.equal(studentInquiry.length, 1);
  assert.equal(studentInquiry[0].hallAssignments.length, 4);
  assert.equal(
    studentInquiry[0].hallAssignments.some((a) => a.studentFullName === 'أحمد علي'),
    true
  );
  assert.equal(
    resolveStudentPublishedSeating({
      viewerRole: 'parent',
      studentNationalId: 'ID201',
      plans: [plan],
      assignments: step2.assignments,
    }).length,
    0
  );
});

