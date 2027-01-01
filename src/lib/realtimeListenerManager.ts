export interface VisibilityAdapter {
  isHidden: () => boolean;
  onVisibilityChange: (listener: () => void) => () => void;
  isOnline?: () => boolean;
  onConnectivityChange?: (listener: () => void) => () => void;
}

export interface ManagedListenerOptions<T> {
  key: string;
  attach: (handlers: {
    onData: (value: T) => void;
    onError: (error: unknown) => void;
  }) => () => void;
  onData: (value: T) => void;
  onError?: (error: unknown) => void;
  isEqual?: (prev: T, next: T) => boolean;
  enabled?: boolean;
}

interface SubscriberEntry<T> {
  onData: (value: T) => void;
  onError?: (error: unknown) => void;
}

interface ChannelEntry<T> {
  key: string;
  attach: (handlers: {
    onData: (value: T) => void;
    onError: (error: unknown) => void;
  }) => () => void;
  isEqual: (prev: T, next: T) => boolean;
  subscribers: Set<SubscriberEntry<T>>;
  rawUnsub: (() => void) | null;
  attached: boolean;
  hasValue: boolean;
  lastValue: T | undefined;
}

/**
 * Deterministic deep equality check for plain data payloads so identical
 * Firestore snapshots do not trigger redundant React re-renders, scroll
 * jumps, or closed dialogs.
 */
export function areValuesStructurallyEqual(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (depth > 16) return false;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!areValuesStructurallyEqual(a[i], b[i], depth + 1)) return false;
    }
    return true;
  }

  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
    if (!areValuesStructurallyEqual(objA[key], objB[key], depth + 1)) return false;
  }
  return true;
}

export function mergeSilentCollection<T>(params: {
  prev: T[];
  next: T[];
  isEqual?: (a: T[], b: T[]) => boolean;
}): T[] {
  const eq = params.isEqual ?? areValuesStructurallyEqual;
  return eq(params.prev, params.next) ? params.prev : params.next;
}

export async function executeOptimisticMutation<TSnapshot, TResult>(params: {
  snapshotPrev: () => TSnapshot;
  applyOptimistic: () => void;
  commit: () => Promise<TResult>;
  rollback: (previous: TSnapshot) => void;
  shouldPreserveOnError?: (error: unknown) => boolean;
}): Promise<TResult> {
  const prev = params.snapshotPrev();
  params.applyOptimistic();
  try {
    return await params.commit();
  } catch (error) {
    if (!params.shouldPreserveOnError?.(error)) {
      params.rollback(prev);
    }
    throw error;
  }
}

export function createBrowserVisibilityAdapter(): VisibilityAdapter {
  return {
    isHidden: () => {
      if (typeof document === 'undefined') return false;
      return document.visibilityState === 'hidden' || Boolean(document.hidden);
    },
    isOnline: () => {
      if (typeof navigator === 'undefined') return true;
      return navigator.onLine !== false;
    },
    onVisibilityChange: (listener: () => void) => {
      if (typeof document === 'undefined' && typeof window === 'undefined') {
        return () => {};
      }
      const handle = () => listener();
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handle);
      }
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', handle);
        window.addEventListener('pageshow', handle);
      }
      return () => {
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handle);
        }
        if (typeof window !== 'undefined') {
          window.removeEventListener('pagehide', handle);
          window.removeEventListener('pageshow', handle);
        }
      };
    },
    onConnectivityChange: (listener: () => void) => {
      if (typeof window === 'undefined') return () => {};
      const handle = () => listener();
      window.addEventListener('online', handle);
      window.addEventListener('offline', handle);
      return () => {
        window.removeEventListener('online', handle);
        window.removeEventListener('offline', handle);
      };
    },
  };
}

export class RealtimeListenerRegistry {
  private readonly channels = new Map<string, ChannelEntry<any>>();
  private readonly visibility: VisibilityAdapter;
  private visibilityUnsub: (() => void) | null = null;
  private connectivityUnsub: (() => void) | null = null;
  private paused = false;

  constructor(visibility: VisibilityAdapter = createBrowserVisibilityAdapter()) {
    this.visibility = visibility;
    this.paused = this.shouldPause();
  }

  private isOfflineNow(): boolean {
    return typeof this.visibility.isOnline === 'function' ? !this.visibility.isOnline() : false;
  }

  private shouldPause(): boolean {
    return this.visibility.isHidden() || this.isOfflineNow();
  }

  private syncPauseState(): void {
    if (this.shouldPause()) {
      this.pauseAll();
    } else {
      this.resumeAll();
    }
  }

  private ensureVisibilityBound(): void {
    if (!this.visibilityUnsub) {
      this.visibilityUnsub = this.visibility.onVisibilityChange(() => {
        this.syncPauseState();
      });
    }
    if (!this.connectivityUnsub && typeof this.visibility.onConnectivityChange === 'function') {
      this.connectivityUnsub = this.visibility.onConnectivityChange(() => {
        this.syncPauseState();
      });
    }
  }

  private teardownVisibilityIfIdle(): void {
    if (this.channels.size === 0) {
      if (this.visibilityUnsub) {
        this.visibilityUnsub();
        this.visibilityUnsub = null;
      }
      if (this.connectivityUnsub) {
        this.connectivityUnsub();
        this.connectivityUnsub = null;
      }
    }
  }

  private attachChannel<T>(channel: ChannelEntry<T>): void {
    if (channel.attached || channel.subscribers.size === 0 || this.paused) {
      return;
    }
    channel.attached = true;
    try {
      const unsub = channel.attach({
        onData: (nextVal: T) => {
          if (channel.hasValue && channel.isEqual(channel.lastValue as T, nextVal)) {
            return;
          }
          channel.hasValue = true;
          channel.lastValue = nextVal;
          for (const sub of Array.from(channel.subscribers)) {
            try {
              sub.onData(nextVal);
            } catch {
              // Isolate subscriber errors
            }
          }
        },
        onError: (err: unknown) => {
          for (const sub of Array.from(channel.subscribers)) {
            try {
              sub.onError?.(err);
            } catch {
              // Isolate error callback issues
            }
          }
        },
      });
      // Handle the rare case where caller unsubscribed synchronously inside attach()
      if (!channel.attached || channel.subscribers.size === 0) {
        channel.attached = false;
        channel.rawUnsub = null;
        unsub();
        return;
      }
      channel.rawUnsub = unsub;
    } catch (err) {
      channel.attached = false;
      channel.rawUnsub = null;
      for (const sub of Array.from(channel.subscribers)) {
        try {
          sub.onError?.(err);
        } catch {
          // ignore
        }
      }
    }
  }

  private detachChannel<T>(channel: ChannelEntry<T>): void {
    channel.attached = false;
    const rawUnsub = channel.rawUnsub;
    channel.rawUnsub = null;
    if (rawUnsub) {
      try {
        rawUnsub();
      } catch {
        // ignore unsubscribe errors
      }
    }
  }

  subscribe<T>(options: ManagedListenerOptions<T>): () => void {
    if (options.enabled === false) {
      return () => {};
    }

    this.ensureVisibilityBound();
    this.paused = this.shouldPause();

    const subscriber: SubscriberEntry<T> = {
      onData: options.onData,
      onError: options.onError,
    };

    let channel = this.channels.get(options.key) as ChannelEntry<T> | undefined;
    if (!channel) {
      channel = {
        key: options.key,
        attach: options.attach,
        isEqual: options.isEqual ?? ((a, b) => areValuesStructurallyEqual(a, b)),
        subscribers: new Set<SubscriberEntry<T>>(),
        rawUnsub: null,
        attached: false,
        hasValue: false,
        lastValue: undefined,
      };
      this.channels.set(options.key, channel);
    }

    channel.subscribers.add(subscriber);

    if (channel.hasValue) {
      try {
        subscriber.onData(channel.lastValue as T);
      } catch {
        // ignore
      }
    }

    if (!channel.attached && !this.paused) {
      this.attachChannel(channel);
    }

    let cleanedUp = false;
    return () => {
      if (cleanedUp) return;
      cleanedUp = true;
      const target = this.channels.get(options.key) as ChannelEntry<T> | undefined;
      if (!target) return;
      target.subscribers.delete(subscriber);
      if (target.subscribers.size === 0) {
        this.detachChannel(target);
        this.channels.delete(options.key);
      }
      this.teardownVisibilityIfIdle();
    };
  }

  pauseAll(): void {
    if (this.paused) return;
    this.paused = true;
    for (const channel of this.channels.values()) {
      if (channel.attached) {
        this.detachChannel(channel);
      }
    }
  }

  resumeAll(): void {
    if (this.shouldPause()) return;
    if (!this.paused) {
      // Even if not marked paused, ensure any active channel that missed initial attach is attached
      for (const channel of this.channels.values()) {
        if (!channel.attached && channel.subscribers.size > 0) {
          this.attachChannel(channel);
        }
      }
      return;
    }
    this.paused = false;
    for (const channel of this.channels.values()) {
      if (channel.subscribers.size > 0 && !channel.attached) {
        this.attachChannel(channel);
      }
    }
  }

  disposeByPrefix(prefix: string): void {
    for (const [key, channel] of Array.from(this.channels.entries())) {
      if (key.startsWith(prefix)) {
        this.detachChannel(channel);
        channel.subscribers.clear();
        this.channels.delete(key);
      }
    }
    this.teardownVisibilityIfIdle();
  }

  disposeAll(): void {
    for (const channel of this.channels.values()) {
      this.detachChannel(channel);
      channel.subscribers.clear();
    }
    this.channels.clear();
    this.teardownVisibilityIfIdle();
  }

  getStats(): {
    activeChannels: number;
    attachedListeners: number;
    totalSubscribers: number;
    paused: boolean;
  } {
    let attachedListeners = 0;
    let totalSubscribers = 0;
    for (const ch of this.channels.values()) {
      if (ch.attached) attachedListeners += 1;
      totalSubscribers += ch.subscribers.size;
    }
    return {
      activeChannels: this.channels.size,
      attachedListeners,
      totalSubscribers,
      paused: this.paused,
    };
  }
}

export const realtimeListeners = new RealtimeListenerRegistry();
