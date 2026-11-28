import { expect } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { AxiomError, WriteRefusedError, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, CompiledSchema, FieldAccess, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFieldArray, useFormHandle } from '@azx-pbc/axiom-react';
import type { FieldArray, FormHandle, PublishTrace } from '@azx-pbc/axiom-react';
import { act, cleanup, createElement as e, render } from '../a11y/support.js';

/**
 * Public-door replay harness for store-session regression cases under `test/regressions/store/`.
 *
 * Drives the exact same schema, baseline record, operations and invariants through the built
 * `@azx-pbc/axiom-react` (`FormProvider`, `useFormHandle`, `useField`, `useFieldArray`),
 * `@azx-pbc/axiom-compiler` (`compile`), and `@azx-pbc/axiom-runtime` doors so root regressions
 * never import `packages/react/src/`.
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
  | { readonly kind: 'reset' }
  | { readonly kind: 'access'; readonly access: AccessState }
  | { readonly kind: 'submit' };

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

const ACCESS = [
  { fieldId: 'f_name', access: 'read_write' as const },
  { fieldId: 'f_qty', access: 'read_write' as const },
  { fieldId: 'f_flag', access: 'read_write' as const },
  { fieldId: 'f_rows', access: 'read_write' as const },
  { fieldId: 'f_key', access: 'read_write' as const },
  { fieldId: 'f_note', access: 'read_write' as const },
];

export interface MountedStoreSession {
  readonly handle: () => FormHandle;
  readonly blurField: (field: ScalarField) => void;
  readonly rows: () => FieldArray;
  readonly unmountFieldListeners: () => void;
  readonly recentBindings: () => readonly string[];
  readonly clearTraces: () => void;
  readonly dispose: () => void;
}

/** Mounts a real `FormProvider` over the regression schema and exposes its public hooks. */
export function openStoreSession(): MountedStoreSession {
  let currentHandle: FormHandle | undefined;
  let currentRows: FieldArray | undefined;
  const blurCallbacks = new Map<ScalarField, () => void>();
  const traces: PublishTrace[] = [];

  function HandleReader(): ReturnType<typeof e> {
    currentHandle = useFormHandle();
    currentRows = useFieldArray('f_rows');
    return e('span');
  }

  function FieldListeners(): ReturnType<typeof e> {
    const name = useField('f_name');
    const qty = useField('f_qty');
    const flag = useField('f_flag');
    blurCallbacks.set('f_name', name.onBlur);
    blurCallbacks.set('f_qty', qty.onBlur);
    blurCallbacks.set('f_flag', flag.onBlur);
    return e('span', null, name.text);
  }

  function Page({ listen }: { readonly listen: boolean }): ReturnType<typeof e> {
    return e(
      FormProvider,
      {
        compiled: COMPILED,
        access: ACCESS,
        initialValues: BASELINE,
        idPrefix: 'store-replay',
        onPublish: (trace: PublishTrace) => {
          traces.push(trace);
        },
      },
      e(HandleReader),
      listen ? e(FieldListeners) : null,
    );
  }

  const view = render(e(Page, { listen: true }));

  return {
    handle: () => {
      if (currentHandle === undefined) throw new Error('FormProvider did not mount a handle');
      return currentHandle;
    },
    blurField: (field) => {
      const blur = blurCallbacks.get(field);
      if (blur === undefined) throw new Error(`no blur handler mounted for ${field}`);
      blur();
    },
    rows: () => {
      if (currentRows === undefined) throw new Error('FormProvider did not mount array controls');
      return currentRows;
    },
    unmountFieldListeners: () => {
      view.rerender(e(Page, { listen: false }));
    },
    recentBindings: () => traces.at(-1)?.bindings ?? [],
    clearTraces: () => {
      traces.length = 0;
    },
    dispose: () => {
      cleanup();
    },
  };
}

function memberText(value: unknown): string {
  return value === undefined ? 'absent' : canonicalizeRestricted(value);
}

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

/** Runs one operation through the public handle and array controls inside React `act`. */
export async function applyOperation(session: MountedStoreSession, op: StoreOp): Promise<void> {
  const handle = session.handle();
  try {
    await act(async () => {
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
          session.blurField(op.field);
          return;
        case 'append':
          session.rows().append({ f_key: op.key, f_note: op.note });
          return;
        case 'insert': {
          const rows = session.rows().rows;
          session
            .rows()
            .insert(Math.min(op.index, rows.length), { f_key: op.key, f_note: op.note });
          return;
        }
        case 'removeFirst': {
          const [first] = session.rows().rows;
          if (first !== undefined) session.rows().remove(first.rowKey);
          return;
        }
        case 'moveFirst': {
          const rows = session.rows().rows;
          if (rows.length >= 2) {
            session.rows().move(0, Math.min(op.toIndex, rows.length - 1));
          }
          return;
        }
        case 'reset':
          handle.reset();
          return;
        case 'access':
          handle.setAccess(accessOverlay(op.access));
          return;
        case 'submit':
          await handle.handleSubmit(
            () => undefined,
            () => undefined,
          );
          return;
      }
    });
  } catch (error) {
    if (error instanceof WriteRefusedError || error instanceof AxiomError) return;
    throw error;
  }
}

function targetOf(op: StoreOp): ScalarField | undefined {
  switch (op.kind) {
    case 'setName':
    case 'applyName':
      return 'f_name';
    case 'setQty':
      return 'f_qty';
    case 'setFlag':
      return 'f_flag';
    case 'setNull':
    case 'removeValue':
      return op.field;
    default:
      return undefined;
  }
}

/** Asserts the session invariants after one operation. */
export function checkAfter(
  session: MountedStoreSession,
  op: StoreOp,
  before: Readonly<Record<string, unknown>>,
): void {
  const after = session.handle().getValues();
  const summary = session.handle().getState();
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
  } else if (op.kind === 'append' || op.kind === 'insert' || op.kind === 'removeFirst') {
    for (const field of SCALARS) {
      expect(memberText(after[field]), `operation ${op.kind} moved ${field}`).toBe(
        memberText(before[field]),
      );
    }
  } else if (op.kind === 'moveFirst') {
    for (const field of SCALARS) {
      expect(memberText(after[field]), 'a row move moved a scalar').toBe(memberText(before[field]));
    }
  } else {
    expect(recordText(after), `operation ${op.kind} moved the record`).toBe(recordText(before));
  }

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

/** A deep copy of a values snapshot, narrowed without a cast. */
export function snapshotOf(session: MountedStoreSession): Readonly<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(JSON.stringify(session.handle().getValues()));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('session values snapshot did not round-trip as an object');
  }
  return Object.fromEntries(Object.entries(parsed));
}
