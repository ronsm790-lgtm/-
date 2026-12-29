import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLocalDraftKey,
  clearLocalDraftEntries,
  clearLocalDraftEntryIfMatches,
  clearLocalDraftKey,
  countLocalDraftEntries,
  readLocalDraftMap,
  writeLocalDraftBatch,
  writeLocalDraftEntry,
} from './silentLocalDrafts.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('buildLocalDraftKey produces deterministic scoped keys', () => {
  const key = buildLocalDraftKey({
    kind: 'teacher_grades',
    owner: 'TeacherOne',
    yearId: 2,
    classId: 4,
    sectionId: 1,
    subjectId: 9,
    examId: 12,
    extra: 'term_effort',
  });
  assert.equal(key, 'almuntadhar_local_draft_v1:teacher_grades:teacherone:2:4:1:9:12:term_effort');
});

test('write/read/count local draft entries persist safely across reloads', () => {
  const storage = createMemoryStorage();
  const key = buildLocalDraftKey({
    kind: 'teacher_grades',
    owner: 't1',
    yearId: 1,
    classId: 1,
    sectionId: 1,
    subjectId: 1,
    examId: 5,
  });

  writeLocalDraftEntry(key, 101, { rawInput: '88', cleanNotes: 'ممتاز' }, storage, 1000);
  writeLocalDraftBatch(
    key,
    {
      '102': { rawInput: '75', cleanNotes: '' },
      '103': { rawInput: '', cleanNotes: 'غائب' },
    },
    storage,
    1005
  );

  assert.equal(countLocalDraftEntries(key, storage), 3);
  const loaded = readLocalDraftMap<{ rawInput: string; cleanNotes: string }>(key, storage);
  assert.equal(loaded['101'].value.rawInput, '88');
  assert.equal(loaded['101'].updatedAt, 1000);
  assert.equal(loaded['102'].value.rawInput, '75');
  assert.equal(loaded['103'].value.cleanNotes, 'غائب');
});

test('clearLocalDraftEntryIfMatches preserves newer edits typed during an in-flight save', () => {
  const storage = createMemoryStorage();
  const key = buildLocalDraftKey({
    kind: 'teacher_grades',
    owner: 't1',
    yearId: 1,
    classId: 1,
    sectionId: 1,
    subjectId: 1,
    examId: 5,
  });

  // Teacher typed '95' while '88' was being sent to the server
  writeLocalDraftEntry(key, 101, { rawInput: '95', cleanNotes: '' }, storage, 2000);

  // Server confirmed '88' -> MUST NOT wipe '95'!
  const removedOld = clearLocalDraftEntryIfMatches<{ rawInput: string; cleanNotes: string }>(
    key,
    101,
    (v) => v.rawInput === '88' && v.cleanNotes === '',
    storage
  );
  assert.equal(removedOld, false);
  assert.equal(readLocalDraftMap<{ rawInput: string }>(key, storage)['101'].value.rawInput, '95');

  // Server confirmed '95' -> clears cleanly and removes empty key
  const removedMatch = clearLocalDraftEntryIfMatches<{ rawInput: string; cleanNotes: string }>(
    key,
    101,
    (v) => v.rawInput === '95' && v.cleanNotes === '',
    storage
  );
  assert.equal(removedMatch, true);
  assert.equal(storage.getItem(key), null);
});

test('clearLocalDraftEntries and clearLocalDraftKey handle corrupted JSON safely', () => {
  const storage = createMemoryStorage();
  const key = 'almuntadhar_local_draft_v1:test';
  storage.setItem(key, '{bad-json');
  assert.deepEqual(readLocalDraftMap(key, storage), {});

  writeLocalDraftBatch(key, { '1': { a: 1 }, '2': { a: 2 } }, storage);
  clearLocalDraftEntries(key, [1], storage);
  assert.equal(countLocalDraftEntries(key, storage), 1);

  clearLocalDraftKey(key, storage);
  assert.equal(countLocalDraftEntries(key, storage), 0);
});
