import { createContext } from 'react';
import type { Context } from 'react';
import type { TextInputInstance } from 'react-native';

/**
 * Per-form return-key focus chain.
 *
 * Each mounted `LayoutTree` creates its own registry so two `FormProvider` trees on one screen
 * never collide in a module-global map. Registration happens in a callback ref at commit time and
 * focus moves only from `onSubmitEditing`, so render never reads or writes mutable refs.
 *
 * Inputs supply a dot-separated structural render-order path (for example `"0.0.1.0"` for row 1,
 * member 0 inside section 0's first child) so dynamically appended or reordered repeating rows
 * stay ahead of trailing fields instead of sorting by mount timestamp.
 */
export interface InputChainRegistry {
  readonly register: (key: string, target: TextInputInstance, order?: string) => void;
  readonly unregister: (key: string) => void;
  readonly focusAfter: (key: string) => void;
}

interface ChainEntry {
  readonly key: string;
  readonly target: TextInputInstance;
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

/** Creates an isolated return-key registry for one form tree. */
export function createInputChain(): InputChainRegistry {
  let nextSeq = 0;
  const entries = new Map<string, ChainEntry>();
  return {
    register(key, target, order) {
      const existing = entries.get(key);
      const seq = existing === undefined ? nextSeq++ : existing.seq;
      entries.set(key, { key, target, order, seq });
    },
    unregister(key) {
      entries.delete(key);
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
  };
}

/** The active form tree's return-key registry, or `undefined` outside a `LayoutTree`. */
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
