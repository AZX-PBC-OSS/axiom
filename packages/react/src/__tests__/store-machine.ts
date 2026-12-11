import fc from 'fast-check';
import { expect } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { AxiomError, WriteRefusedError, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, CompiledSchema, FieldAccess, WireValue } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';

/**
 * The reference machine for `FormStore`.
 *
 * The operations are the session's own public surface — the methods `handle()` exposes and the
 * array controls `arrayControls()` returns — never an internal field. The model keeps only what
 * the invariants need: the baseline record, the previous values snapshot and the operation that
 * is about to run. A generated sequence is replayed by the same functions, so a regression case
 * is the sequence rather than a transcript of one.
 */

type ScalarField = 'f_name' | 'f_qty' | 'f_flag';

const SCALARS: readonly ScalarField[] = ['f_name', 'f_qty', 'f_flag'];

type AccessState = Extract<FieldAccess, 'read_write' | 'read_only' | 'hidden' | 'write_only'>;

export type StoreOp =
  | { readonly kind: 'setName'; readonly value: string }
  | { readonly kind: 'setQty'; readonly value: number }
  | { readonly kind: 'setFlag'; readonly value: boolean }
  | { readonly kind: 'applyName'; readonly value: string }
  | { readonly kind: 'discardName'; readonly value: string }
  | { readonly kind: 'setNull'; readonly field: ScalarField }
  | { readonly kind: 'removeValue'; readonly field: ScalarField }
  | { readonly kind: 'blur'; readonly field: ScalarField }
  | { readonly kind: 'append'; readonly key: string; readonly note: string }
  | { readonly kind: 'insert'; readonly index: number; readonly key: string; readonly note: string }
  | { readonly kind: 'removeFirst' }
  | { readonly kind: 'moveFirst'; readonly toIndex: number }
  | { readonly kind: 'renameFirst'; readonly key: string }
  | { readonly kind: 'reset' }
  | { readonly kind: 'access'; readonly access: AccessState }
  | { readonly kind: 'submit' };

const KEY = fc.stringMatching(/^[a-z0-9]{1,4}$/u);
const NOTE = fc.oneof(fc.constant(''), fc.constant('bad'), fc.string({ maxLength: 6 }));

export const storeOpArbitrary: fc.Arbitrary<StoreOp> = fc.oneof(
  fc.record({ kind: fc.constant('setName' as const), value: fc.string({ maxLength: 8 }) }),
  fc.record({ kind: fc.constant('setQty' as const), value: fc.integer({ min: -5, max: 5 }) }),
  fc.record({ kind: fc.constant('setFlag' as const), value: fc.boolean() }),
  fc.record({ kind: fc.constant('applyName' as const), value: fc.string({ maxLength: 8 }) }),
  fc.record({ kind: fc.constant('discardName' as const), value: fc.string({ maxLength: 8 }) }),
  fc.record({
    kind: fc.constant('setNull' as const),
    field: fc.constantFrom(...SCALARS),
  }),
  fc.record({
    kind: fc.constant('removeValue' as const),
    field: fc.constantFrom(...SCALARS),
  }),
  fc.record({ kind: fc.constant('blur' as const), field: fc.constantFrom(...SCALARS) }),
  fc.record({ kind: fc.constant('append' as const), key: KEY, note: NOTE }),
  fc.record({
    kind: fc.constant('insert' as const),
    index: fc.integer({ min: 0, max: 3 }),
    key: KEY,
    note: NOTE,
  }),
  fc.record({ kind: fc.constant('removeFirst' as const) }),
  fc.record({ kind: fc.constant('moveFirst' as const), toIndex: fc.integer({ min: 0, max: 3 }) }),
  fc.record({
    kind: fc.constant('renameFirst' as const),
    key: fc.oneof(fc.constant(''), KEY),
  }),
  fc.record({ kind: fc.constant('reset' as const) }),
  fc.record({
    kind: fc.constant('access' as const),
    access: fc.constantFrom('read_write', 'read_only', 'hidden', 'write_only'),
  }),
  fc.record({ kind: fc.constant('submit' as const) }),
);

const DOCUMENT = {
  schemaId: 'systematic_store',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_qty',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.qty',
      expr: 'f_qty >= 0',
    },
  ],
  messages: { 'm.qty': { en: 'the quantity must not be negative' } },
} as const;

function compileFixture(): CompiledSchema {
  const result = compile(JSON.stringify(DOCUMENT));
  if (!result.ok) {
    throw new Error(
      `the store fixture did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

const COMPILED = compileFixture();

const BASELINE: Readonly<Record<string, WireValue>> = {
  f_name: 'ada',
  f_qty: 1,
  f_flag: false,
  f_rows: [{ f_key: 'a', f_note: 'one' }],
};

/** Every declaration, writable. A session with no access answer is not the subject here. */
const ACCESS = [
  { fieldId: 'f_name', access: 'read_write' as const },
  { fieldId: 'f_qty', access: 'read_write' as const },
  { fieldId: 'f_flag', access: 'read_write' as const },
  { fieldId: 'f_rows', access: 'read_write' as const },
  { fieldId: 'f_key', access: 'read_write' as const },
  { fieldId: 'f_note', access: 'read_write' as const },
];

export function openStore(): FormStore {
  return new FormStore(
    { compiled: COMPILED, access: ACCESS, initialValues: BASELINE },
    'systematic',
  );
}

/** One member's canonical spelling; an absent member is distinct from `null`. */
function memberText(value: unknown): string {
  return value === undefined ? 'absent' : canonicalizeRestricted(value);
}

/** The whole record's canonical spelling, used only where order does not matter. */
function recordText(record: Readonly<Record<string, unknown>>): string {
  return canonicalizeRestricted(record);
}

function accessOverlay(access: AccessState): AccessOverlay {
  return {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: 'f_name', access }],
  };
}

/** Runs one operation through the session's public surface. */
export async function applyOperation(store: FormStore, op: StoreOp): Promise<void> {
  const handle = store.handle();
  try {
    switch (op.kind) {
      case 'setName':
        handle.setValue('f_name', op.value);
        return;
      case 'setQty':
        handle.setValue('f_qty', op.value);
        return;
      case 'setFlag':
        handle.setValue('f_flag', op.value);
        return;
      case 'applyName':
      case 'discardName': {
        // A proposal is a change set the session derived; applying it writes it, declining it
        // writes nothing. Neither reaches the record through the operation's own value.
        const proposal = handle.propose([
          { kind: 'value', ref: { fieldId: 'f_name' }, value: op.value, origin: 'user' },
        ]);
        if (proposal.outcome === 'refused') return;
        if (op.kind === 'applyName') handle.applyProposal(proposal);
        else handle.discardProposal(proposal);
        return;
      }
      case 'setNull':
        handle.setNull(op.field);
        return;
      case 'removeValue':
        handle.removeValue(op.field);
        return;
      case 'blur':
        store.blurFor(op.field)();
        return;
      case 'append':
        store.arrayControls('f_rows').append({ f_key: op.key, f_note: op.note });
        return;
      case 'insert': {
        const rows = store.getArrayView('f_rows').rows;
        store
          .arrayControls('f_rows')
          .insert(Math.min(op.index, rows.length), { f_key: op.key, f_note: op.note });
        return;
      }
      case 'removeFirst': {
        const [first] = store.getArrayView('f_rows').rows;
        if (first !== undefined) store.arrayControls('f_rows').remove(first.rowKey);
        return;
      }
      case 'moveFirst': {
        const rows = store.getArrayView('f_rows').rows;
        if (rows.length >= 2) {
          store.arrayControls('f_rows').move(0, Math.min(op.toIndex, rows.length - 1));
        }
        return;
      }
      case 'renameFirst': {
        const [first] = store.getArrayView('f_rows').rows;
        if (first !== undefined) store.setValueFor('f_key', first.rowKey)(op.key);
        return;
      }
      case 'reset':
        handle.reset();
        return;
      case 'access':
        handle.setAccess(accessOverlay(op.access));
        return;
      case 'submit': {
        await handle.handleSubmit(
          () => undefined,
          () => undefined,
        );
        return;
      }
    }
  } catch (error) {
    // The array controls are the throwing writer surface: a duplicate natural key, a row that
    // is not addressable, a read-only container. A refusal is a legal answer to the operation,
    // and the invariant is that the record did not move — not that the call could not fail.
    if (error instanceof WriteRefusedError || error instanceof AxiomError) return;
    throw error;
  }
}

/** The scalar fields an operation may intentionally move. */
function targetOf(op: StoreOp): ScalarField | undefined {
  switch (op.kind) {
    case 'setName':
      return 'f_name';
    case 'setQty':
      return 'f_qty';
    case 'setFlag':
      return 'f_flag';
    case 'applyName':
      return 'f_name';
    case 'setNull':
    case 'removeValue':
      return op.field;
    default:
      return undefined;
  }
}

/**
 * Asserts the four invariants after one operation.
 *
 * The `before` record is the values snapshot taken before the call; the operation is the only
 * licence to move a value. A refusal is a legitimate outcome: the values then stay exactly as
 * they were, which is the "only when an operation says so" half.
 */
export function checkAfter(
  store: FormStore,
  op: StoreOp,
  before: Readonly<Record<string, unknown>>,
): void {
  const after = store.handle().getValues();
  const summary = store.handle().getState();
  const target = targetOf(op);

  if (op.kind === 'reset') {
    expect(recordText(after)).toBe(recordText(BASELINE));
  } else if (target !== undefined) {
    for (const field of SCALARS) {
      if (field === target) continue;
      expect(memberText(after[field]), `operation ${op.kind} moved ${field}`).toBe(
        memberText(before[field]),
      );
    }
    expect(memberText(after['f_rows']), `operation ${op.kind} moved f_rows`).toBe(
      memberText(before['f_rows']),
    );
    // The target is either the requested value (committed) or the value it had (refused).
    // Both are checked through the canonical spelling the wire contract already owns.
    const targetText = memberText(after[target]);
    const isRequested =
      (op.kind === 'setName' && targetText === memberText(op.value)) ||
      (op.kind === 'applyName' && targetText === memberText(op.value)) ||
      (op.kind === 'setQty' && targetText === memberText(op.value)) ||
      (op.kind === 'setFlag' && targetText === memberText(op.value)) ||
      (op.kind === 'setNull' && targetText === 'null') ||
      (op.kind === 'removeValue' && targetText === 'absent');
    expect(
      isRequested || targetText === memberText(before[target]),
      `operation ${op.kind} left ${target} at neither the requested nor the previous value`,
    ).toBe(true);
  } else if (
    op.kind === 'append' ||
    op.kind === 'insert' ||
    op.kind === 'removeFirst' ||
    op.kind === 'renameFirst'
  ) {
    for (const field of SCALARS) {
      expect(memberText(after[field]), `operation ${op.kind} moved ${field}`).toBe(
        memberText(before[field]),
      );
    }
  } else if (op.kind === 'moveFirst') {
    // A move reorders rows; the scalar record is untouched.
    for (const field of SCALARS) {
      expect(memberText(after[field]), 'a row move moved a scalar').toBe(memberText(before[field]));
    }
  } else {
    expect(recordText(after), `operation ${op.kind} moved the record`).toBe(recordText(before));
  }

  // Dirty is exactly "some value differs from the baseline", not a separate history.
  const changed = [
    SCALARS.some((field) => memberText(after[field]) !== memberText(BASELINE[field])),
    memberText(after['f_rows']) !== memberText(BASELINE['f_rows']),
  ].some(Boolean);
  expect(summary.isDirty, `dirty disagreed with the baseline after ${op.kind}`).toBe(changed);
  expect(summary.dirtyFields.length > 0).toBe(summary.isDirty);
  for (const field of SCALARS) {
    const moved = memberText(after[field]) !== memberText(BASELINE[field]);
    expect(summary.dirtyFields.includes(field), `${field} dirty flag disagreed`).toBe(moved);
  }
}

/** A deep copy of a values snapshot, so a later mutation cannot rewrite the comparison. */
export function snapshotOf(store: FormStore): Readonly<Record<string, unknown>> {
  return JSON.parse(JSON.stringify(store.handle().getValues())) as Readonly<
    Record<string, unknown>
  >;
}
