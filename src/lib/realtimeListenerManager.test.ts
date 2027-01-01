import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RealtimeListenerRegistry,
  areValuesStructurallyEqual,
  executeOptimisticMutation,
  mergeSilentCollection,
  type VisibilityAdapter,
} from './realtimeListenerManager.ts';

function createMockVisibilityAdapter(initiallyHidden = false): {
  adapter: VisibilityAdapter;
  setHidden: (hidden: boolean) => void;
  listenerCount: () => number;
} {
  let hidden = initiallyHidden;
  const listeners = new Set<() => void>();
  return {
    adapter: {
      isHidden: () => hidden,
      onVisibilityChange: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
    setHidden: (nextHidden: boolean) => {
      hidden = nextHidden;
      for (const cb of Array.from(listeners)) {
        cb();
      }
    },
    listenerCount: () => listeners.size,
  };
}

test('deduplicates concurrent subscribers on the same channel key and disposes on last unsubscribe', () => {
  const mockVis = createMockVisibilityAdapter(false);
  const registry = new RealtimeListenerRegistry(mockVis.adapter);

  let attachCount = 0;
  let detachCount = 0;
  let pushData: ((v: number[]) => void) | null = null;

  const receivedA: number[][] = [];
  const receivedB: number[][] = [];

  const unsubA = registry.subscribe<number[]>({
    key: 'grades:student:1001',
    attach: ({ onData }) => {
      attachCount += 1;
      pushData = onData;
      return () => {
        detachCount += 1;
        pushData = null;
      };
    },
    onData: (val) => receivedA.push(val),
  });

  const unsubB = registry.subscribe<number[]>({
    key: 'grades:student:1001',
    attach: () => {
      attachCount += 1;
      return () => {
        detachCount += 1;
      };
    },
    onData: (val) => receivedB.push(val),
  });

  assert.equal(attachCount, 1);
  assert.equal(registry.getStats().activeChannels, 1);
  assert.equal(registry.getStats().attachedListeners, 1);
  assert.equal(registry.getStats().totalSubscribers, 2);

  pushData!([90, 95]);
  assert.deepEqual(receivedA, [[90, 95]]);
  assert.deepEqual(receivedB, [[90, 95]]);

  // Duplicate identical payload should be suppressed silently (no redundant re-render)
  pushData!([90, 95]);
  assert.equal(receivedA.length, 1);
  assert.equal(receivedB.length, 1);

  // Late subscriber receives last value synchronously without attaching a second listener
  const receivedC: number[][] = [];
  const unsubC = registry.subscribe<number[]>({
    key: 'grades:student:1001',
    attach: () => {
      attachCount += 1;
      return () => {};
    },
    onData: (val) => receivedC.push(val),
  });
  assert.equal(attachCount, 1);
  assert.deepEqual(receivedC, [[90, 95]]);

  unsubA();
  assert.equal(detachCount, 0);
  unsubB();
  assert.equal(detachCount, 0);
  unsubC();
  assert.equal(detachCount, 1);
  assert.equal(registry.getStats().activeChannels, 0);
  assert.equal(mockVis.listenerCount(), 0);
});

test('pauses all listeners when app moves to background and resumes active ones on foreground', () => {
  const mockVis = createMockVisibilityAdapter(false);
  const registry = new RealtimeListenerRegistry(mockVis.adapter);

  let annAttach = 0;
  let annDetach = 0;
  let schedAttach = 0;
  let schedDetach = 0;

  const unsubAnn = registry.subscribe<string>({
    key: 'announcements:pub',
    attach: () => {
      annAttach += 1;
      return () => {
        annDetach += 1;
      };
    },
    onData: () => {},
  });

  const unsubSched = registry.subscribe<string>({
    key: 'schedules:weekly',
    attach: () => {
      schedAttach += 1;
      return () => {
        schedDetach += 1;
      };
    },
    onData: () => {},
  });

  assert.equal(annAttach, 1);
  assert.equal(schedAttach, 1);
  assert.equal(registry.getStats().attachedListeners, 2);

  // Simulate moving app to background / screen lock
  mockVis.setHidden(true);
  assert.equal(annDetach, 1);
  assert.equal(schedDetach, 1);
  assert.equal(registry.getStats().attachedListeners, 0);
  assert.equal(registry.getStats().paused, true);

  // Unsubscribe schedules while hidden -> should NOT re-attach when returning to foreground
  unsubSched();

  // Simulate returning to foreground
  mockVis.setHidden(false);
  assert.equal(annAttach, 2);
  assert.equal(schedAttach, 1);
  assert.equal(registry.getStats().attachedListeners, 1);
  assert.equal(registry.getStats().paused, false);

  unsubAnn();
  assert.equal(annDetach, 2);
  assert.equal(registry.getStats().activeChannels, 0);
});

test('delays attaching listener if page starts hidden until visibility returns', () => {
  const mockVis = createMockVisibilityAdapter(true);
  const registry = new RealtimeListenerRegistry(mockVis.adapter);
  let attached = 0;

  const unsub = registry.subscribe<string>({
    key: 'notifications:recent',
    attach: () => {
      attached += 1;
      return () => {};
    },
    onData: () => {},
  });

  assert.equal(attached, 0);
  mockVis.setHidden(false);
  assert.equal(attached, 1);
  unsub();
});

test('disposeByPrefix cleans up role-scoped listeners on logout or role switch', () => {
  const mockVis = createMockVisibilityAdapter(false);
  const registry = new RealtimeListenerRegistry(mockVis.adapter);

  let detachedStudent = 0;
  let detachedPublic = 0;

  registry.subscribe({
    key: 'student:12345:grades',
    attach: () => () => {
      detachedStudent += 1;
    },
    onData: () => {},
  });

  const unsubPub = registry.subscribe({
    key: 'public:announcements',
    attach: () => () => {
      detachedPublic += 1;
    },
    onData: () => {},
  });

  registry.disposeByPrefix('student:');
  assert.equal(detachedStudent, 1);
  assert.equal(detachedPublic, 0);
  assert.equal(registry.getStats().activeChannels, 1);

  unsubPub();
  assert.equal(detachedPublic, 1);
});

test('areValuesStructurallyEqual and mergeSilentCollection preserve references for unchanged data', () => {
  const prev = [
    { id: 1, title: 'إعلان', meta: { tags: ['all'] } },
    { id: 2, title: 'جدول', meta: { tags: ['c1'] } },
  ];
  const identicalCopy = [
    { id: 1, title: 'إعلان', meta: { tags: ['all'] } },
    { id: 2, title: 'جدول', meta: { tags: ['c1'] } },
  ];
  const modified = [
    { id: 1, title: 'إعلان محدث', meta: { tags: ['all'] } },
    { id: 2, title: 'جدول', meta: { tags: ['c1'] } },
  ];

  assert.equal(areValuesStructurallyEqual(prev, identicalCopy), true);
  assert.equal(areValuesStructurallyEqual(prev, modified), false);

  const keptRef = mergeSilentCollection({ prev, next: identicalCopy });
  assert.equal(keptRef, prev);

  const updatedRef = mergeSilentCollection({ prev, next: modified });
  assert.equal(updatedRef, modified);
});

test('executeOptimisticMutation applies immediately and rolls back on non-offline failure', async () => {
  let state = ['old'];
  let committed = false;

  await assert.rejects(
    executeOptimisticMutation({
      snapshotPrev: () => [...state],
      applyOptimistic: () => {
        state = ['new', ...state];
        assert.deepEqual(state, ['new', 'old']);
      },
      commit: async () => {
        throw new Error('PERMISSION_DENIED');
      },
      rollback: (prev) => {
        state = prev;
      },
      shouldPreserveOnError: () => false,
    }),
    /PERMISSION_DENIED/
  );
  assert.deepEqual(state, ['old']);

  // Preserves optimistic state when error is offline-queued
  await assert.rejects(
    executeOptimisticMutation({
      snapshotPrev: () => [...state],
      applyOptimistic: () => {
        state = ['offline-saved', ...state];
        committed = true;
      },
      commit: async () => {
        throw new Error('offline');
      },
      rollback: (prev) => {
        state = prev;
      },
      shouldPreserveOnError: (err) => String((err as Error)?.message) === 'offline',
    }),
    /offline/
  );
  assert.equal(committed, true);
  assert.deepEqual(state, ['offline-saved', 'old']);
});

test('pauses listeners when offline and resumes only when both online and foregrounded', () => {
  let hidden = false;
  let online = true;
  const visListeners = new Set<() => void>();
  const connListeners = new Set<() => void>();

  const registry = new RealtimeListenerRegistry({
    isHidden: () => hidden,
    isOnline: () => online,
    onVisibilityChange: (cb) => {
      visListeners.add(cb);
      return () => visListeners.delete(cb);
    },
    onConnectivityChange: (cb) => {
      connListeners.add(cb);
      return () => connListeners.delete(cb);
    },
  });

  let attachCount = 0;
  let detachCount = 0;
  const unsub = registry.subscribe({
    key: 'announcements:live',
    attach: () => {
      attachCount += 1;
      return () => {
        detachCount += 1;
      };
    },
    onData: () => {},
  });

  assert.equal(attachCount, 1);
  assert.equal(registry.getStats().paused, false);

  // Going offline detaches active listener immediately
  online = false;
  for (const cb of connListeners) cb();
  assert.equal(detachCount, 1);
  assert.equal(registry.getStats().paused, true);
  assert.equal(registry.getStats().attachedListeners, 0);

  // Coming back online while still hidden keeps listener paused
  hidden = true;
  online = true;
  for (const cb of connListeners) cb();
  assert.equal(attachCount, 1);
  assert.equal(registry.getStats().paused, true);

  // Returning to foreground while online re-attaches listener
  hidden = false;
  for (const cb of visListeners) cb();
  assert.equal(attachCount, 2);
  assert.equal(registry.getStats().paused, false);

  unsub();
  assert.equal(detachCount, 2);
  assert.equal(connListeners.size, 0);
});
