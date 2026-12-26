import type { FieldRef } from '@azx-pbc/axiom-runtime';
import { bindingKey } from './bindings.js';

/**
 * What one publish delivered, and what the pass behind it evaluated.
 *
 * The binding keys are the ones this publish actually notified; the evaluation counts are
 * copied from the engine's own last-pass trace rather than counted here, so a test that reads
 * this seam cannot be satisfied by a store-side counter that disagrees with the pass.
 */
export interface PublishTrace {
  readonly bindings: readonly string[];
  /** The array fields whose structure or mutation permissions this publish delivered. */
  readonly arrays: readonly string[];
  readonly ruleEvaluations: Readonly<Record<string, number>>;
  /**
   * Whether committed record values, rows, or a session reset changed since the previous publish.
   *
   * Conservative and O(1): `true` after committed value writes, structural array edits, applied
   * proposals containing record/row operations, or `reset()`; `false` on non-record publishes
   * (blur, submit bookkeeping, declined proposals, option-page loads, prop/context/env/access
   * reconfigures, or unchanged publishes).
   */
  readonly recordChanged: boolean;
}

/** The trace of a session before its first committed publish. */
export const EMPTY_PUBLISH_TRACE: PublishTrace = Object.freeze({
  bindings: Object.freeze([]),
  arrays: Object.freeze([]),
  ruleEvaluations: Object.freeze({}),
  recordChanged: false,
});

interface Registration {
  readonly ref: FieldRef;
  readonly listeners: Set<() => void>;
}

/**
 * The form session's field subscriptions. Every listener is registered against one binding and
 * released by the function `subscribe` returns; the release is idempotent, and an empty set is
 * dropped with its key so a form that mounts and unmounts controls keeps no dead entry.
 */
export class FieldSubscriptions {
  private readonly registrations = new Map<string, Registration>();

  /** Registers `listener` for one binding; the returned release is idempotent. */
  subscribe(ref: FieldRef, listener: () => void): () => void {
    const key = bindingKey(ref.fieldId, ref.rowKey);
    let registration = this.registrations.get(key);
    if (registration === undefined) {
      registration = { ref, listeners: new Set() };
      this.registrations.set(key, registration);
    }
    registration.listeners.add(listener);
    return (): void => {
      const current = this.registrations.get(key);
      if (current === undefined) return;
      current.listeners.delete(listener);
      // The map is keyed by binding, so an empty set has to go with it: a form that mounts
      // and unmounts controls would otherwise keep one dead entry per binding, forever.
      if (current.listeners.size === 0) this.registrations.delete(key);
    };
  }

  /** How many listeners one binding currently has, so a leak can be counted rather than assumed. */
  count(ref: FieldRef): number {
    return this.registrations.get(bindingKey(ref.fieldId, ref.rowKey))?.listeners.size ?? 0;
  }

  /**
   * Tells every subscribed binding the predicate says changed, and names them.
   *
   * Every listener is collected before any runs, because a listener may release itself — or a
   * sibling's subscription — while being notified.
   */
  publish(hasChanged: (key: string, ref: FieldRef) => boolean): readonly string[] {
    const pending: (() => void)[] = [];
    const notified: string[] = [];
    for (const [key, registration] of this.registrations) {
      if (!hasChanged(key, registration.ref)) continue;
      notified.push(key);
      for (const listener of registration.listeners) pending.push(listener);
    }
    for (const listener of pending) listener();
    return notified;
  }
}

/**
 * The array-structure channel: one subscriber set per array field, notified only when that
 * container's ordered identity or mutation permissions changed.
 *
 * The field channel cannot serve this: the container's own value changes on every row edit, so
 * a list subscribed there would re-render each row on every keystroke. Rows subscribe to their
 * own binding through `useField`; the list subscribes here.
 */
export class ArraySubscriptions {
  private readonly listeners = new Map<string, Set<() => void>>();

  subscribe(fieldId: string, listener: () => void): () => void {
    let set = this.listeners.get(fieldId);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(fieldId, set);
    }
    set.add(listener);
    return (): void => {
      const current = this.listeners.get(fieldId);
      if (current === undefined) return;
      current.delete(listener);
      if (current.size === 0) this.listeners.delete(fieldId);
    };
  }

  /** Notifies every array whose view changed, naming the fields this publish delivered. */
  publish(hasChanged: (fieldId: string) => boolean): readonly string[] {
    const pending: (() => void)[] = [];
    const notified: string[] = [];
    for (const [fieldId, set] of this.listeners) {
      if (!hasChanged(fieldId)) continue;
      notified.push(fieldId);
      for (const listener of set) pending.push(listener);
    }
    for (const listener of pending) listener();
    return notified;
  }
}
