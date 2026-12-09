import { fieldKey } from '@azx-pbc/axiom-runtime';
import { createContext, useCallback, useContext } from 'react';
import type { Context } from 'react';

/**
 * A focusable native control registered with `InputChainRegistry`.
 *
 * Kept structural rather than referencing `TextInputInstance` from `react-native` so the published
 * declarations stay free of `react-native`'s ambient DOM-conflicting globals in web,
 * `react-native-web`, and monorepo TypeScript builds. Built-in `TextInput` refs and custom host
 * controls exposing `focus` (and optionally `blur`) satisfy this shape directly.
 */
export interface InputChainTarget {
  readonly focus?: (() => boolean | void) | undefined;
  readonly blur?: (() => void) | undefined;
}

/**
 * Per-form focus registry.
 *
 * Each mounted `LayoutTree` creates its own registry so two `FormProvider` trees on one screen
 * never collide in a module-global map. A host that paints the announced error summary beside the
 * form shares one registry between the two with `FormFocusProvider`, which is what lets a summary
 * item move focus to the control it names. Registration happens in a callback ref at commit time
 * and focus moves only from an event handler or effect, so render never reads or writes mutable
 * refs.
 *
 * Inputs supply a dot-separated structural render-order path (for example `"0.0.1.0"` for row 1,
 * member 0 inside section 0's first child) so dynamically appended or reordered repeating rows
 * stay ahead of trailing fields instead of sorting by mount timestamp.
 */
export interface InputChainRegistry {
  readonly register: (key: string, target: InputChainTarget, order?: string) => void;
  readonly unregister: (key: string) => void;
  readonly focusAfter: (key: string) => void;
  /**
   * Moves focus to the control registered for one binding, answering whether one was mounted.
   *
   * A summary item paints itself as a control only while this answers, so a shortcut to a field
   * never becomes a press that goes nowhere.
   */
  readonly focusBinding: (key: string) => boolean;
  /** The binding keys a mounted control has registered, identity-stable until the next commit. */
  readonly focusableBindings: () => ReadonlySet<string>;
  /** Notified when a control registers or unregisters, so a shortcut can appear or retire. */
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * The key one control registers under: the canonical runtime binding key for the field and row.
 *
 * Delegating to `fieldKey` preserves row-key wire types (so `7` and `"7"` stay distinct) and
 * matches `field.bindingKey`, which lets `ErrorSummary` resolve row-scoped targets directly.
 */
export function bindingKeyOf(fieldId: string, rowKey?: string | number): string {
  return rowKey === undefined ? fieldKey({ fieldId }) : fieldKey({ fieldId, rowKey });
}

interface ChainEntry {
  readonly key: string;
  readonly target: InputChainTarget;
  readonly order: string | undefined;
  readonly seq: number;
}

/** Compares two dot-separated non-negative integer tree paths lexicographically by segment. */
function compareOrderPath(left: string, right: string): number {
  if (left === right) return 0;
  const leftParts = left.split('.');
  const rightParts = right.split('.');
  const length = Math.min(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const leftNum = Number(leftParts[index]);
    const rightNum = Number(rightParts[index]);
    if (leftNum !== rightNum) return leftNum - rightNum;
  }
  return leftParts.length - rightParts.length;
}

function compareEntries(left: ChainEntry, right: ChainEntry): number {
  if (left.order !== undefined && right.order !== undefined) {
    const cmp = compareOrderPath(left.order, right.order);
    if (cmp !== 0) return cmp;
    return left.seq - right.seq;
  }
  if (left.order !== undefined) return -1;
  if (right.order !== undefined) return 1;
  return left.seq - right.seq;
}

/**
 * A snapshot of no registered controls.
 *
 * Exported so a summary painted outside any form tree can answer with one identity-stable empty
 * snapshot instead of inventing its own, which `useSyncExternalStore` would treat as a change.
 */
export const NO_FOCUSABLE_BINDINGS: ReadonlySet<string> = new Set<string>();

/** Creates an isolated focus registry for one form tree. */
export function createInputChain(): InputChainRegistry {
  let nextSeq = 0;
  const entries = new Map<string, ChainEntry>();
  const listeners = new Set<() => void>();
  let focusable: ReadonlySet<string> = NO_FOCUSABLE_BINDINGS;
  let focusableIsStale = false;
  // A snapshot has to keep its identity between changes, so it is rebuilt on the next read after
  // a registration rather than on every registration: a form mounts all of its controls in one
  // commit, and a subscriber re-rendering per control would be work nobody asked for.
  const changed = (): void => {
    focusableIsStale = true;
    for (const listener of listeners) listener();
  };
  return {
    register(key, target, order) {
      const existing = entries.get(key);
      const seq = existing === undefined ? nextSeq++ : existing.seq;
      entries.set(key, { key, target, order, seq });
      changed();
    },
    unregister(key) {
      if (entries.delete(key)) changed();
    },
    focusAfter(key) {
      const current = entries.get(key);
      if (current === undefined) return;
      const ordered = [...entries.values()].sort(compareEntries);
      const index = ordered.findIndex((entry) => entry.key === key);
      const next = index >= 0 ? ordered[index + 1] : undefined;
      const target = next === undefined ? current.target : next.target;
      const method = Reflect.get(target, next === undefined ? 'blur' : 'focus');
      if (typeof method === 'function') Reflect.apply(method, target, []);
    },
    focusBinding(key) {
      const entry = entries.get(key);
      if (entry === undefined) return false;
      const focus = Reflect.get(entry.target, 'focus');
      if (typeof focus !== 'function') return false;
      const moved: unknown = Reflect.apply(focus, entry.target, []);
      return moved !== false;
    },
    focusableBindings() {
      if (!focusableIsStale) return focusable;
      focusable = new Set(entries.keys());
      focusableIsStale = false;
      return focusable;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The active form tree's focus registry, or `undefined` outside a `LayoutTree`. */
export const InputChainContext: Context<InputChainRegistry | undefined> = createContext<
  InputChainRegistry | undefined
>(undefined);

/**
 * The enclosing control's dot-separated structural order path within `LayoutTree`, or `undefined`
 * when rendered standalone outside a `LayoutTree`.
 */
export const InputOrderContext: Context<string | undefined> = createContext<string | undefined>(
  undefined,
);

/** The registration ref and advance callback returned by `useInputChain`. */
export interface InputChainHandle {
  readonly setInputRef: (target: InputChainTarget | null) => void;
  readonly focusNext: () => void;
}

/**
 * Registers one control in its enclosing form's focus and return-key chain.
 *
 * Built-in controls and custom host controls call this hook with `(field.fieldId, field.rowKey)`
 * and attach `setInputRef` to their focusable ref so `ErrorSummary` items and return-key
 * navigation can move focus directly to the control.
 */
export function useInputChain(
  fieldId: string,
  rowKey?: string | number,
  subOrder?: number,
): InputChainHandle {
  const chain = useContext(InputChainContext);
  const baseOrder = useContext(InputOrderContext);
  const order =
    baseOrder === undefined
      ? undefined
      : subOrder === undefined
        ? baseOrder
        : `${baseOrder}.${String(subOrder)}`;
  const key = bindingKeyOf(fieldId, rowKey);
  // A callback ref registers at commit time, never during render: React calls it with the
  // mounted input and with null on unmount, and the stable identity below keeps a re-render
  // from unregistering and re-registering the same link unless its structural order moved.
  const setInputRef = useCallback(
    (target: InputChainTarget | null): void => {
      if (chain === undefined) return;
      if (target === null) chain.unregister(key);
      else chain.register(key, target, order);
    },
    [chain, key, order],
  );
  const focusNext = (): void => {
    chain?.focusAfter(key);
  };
  return { setInputRef, focusNext };
}
