import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';

/**
 * Every rule slot that decides an outcome is typed `boolean | null`.
 *
 * A condition the compiler admits but the evaluator cannot decide is the worst kind of artifact:
 * it validates, it ships, and every evaluation is `UNKNOWN` with an `ENGINE_ERROR`. For a gate's
 * `activeWhen` it is worse still — only a definite `false` deactivates a gate, so a wrong-typed
 * condition leaves the gate in force and blocks the record the author meant to release.
 *
 * `null` is legitimate: it is the empty value of every domain and evaluates to `UNKNOWN`. Every
 * other type is refused at compile, at the slot the author wrote, with the repair that names a
 * comparison.
 */

const FIELDS = [
  { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_b', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_text', primitive: 'string', control: 'text' },
] as const;

const MESSAGES = { m: { en: 'A message.' } } as const;

function document(
  rules: readonly unknown[],
  fields: readonly unknown[] = FIELDS,
  extra: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify({
    schemaId: 'condition_types',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    messages: MESSAGES,
    rules,
    ...extra,
  });
}

/** The refusal a slot's own path states, so another rule's complaint cannot stand in for it. */
function refusalAt(source: string, path: string): SchemaDiagnostic {
  const result = compile(source);
  if (result.ok) throw new Error(`the document compiled; expected a refusal at ${path}`);
  const found = result.diagnostics.find((diagnostic) => diagnostic.path === path);
  if (found === undefined) {
    throw new Error(
      `no diagnostic at ${path}; got ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)
        .join(', ')}`,
    );
  }
  return found;
}

/** One condition slot, with the document that carries it. */
interface Slot {
  readonly label: string;
  readonly path: string;
  readonly rules: (condition: string) => readonly unknown[];
  readonly fields?: (condition: string) => readonly unknown[];
  readonly extra?: Readonly<Record<string, unknown>>;
}

const VALIDATE = (condition: string): unknown => ({
  ruleId: 'r_validate',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_text',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm',
  expr: condition,
});

const SCREEN = (condition: string, extra: Readonly<Record<string, unknown>> = {}): unknown => ({
  ruleId: 'r_screen',
  kind: 'screen',
  scope: 'record',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm',
  expr: condition,
  ...extra,
});

const GATE = (
  condition: string,
  extra: Readonly<Record<string, unknown>> = {},
  itemCondition = 'f_b',
): unknown => ({
  ruleId: 'r_gate',
  kind: 'gate',
  scope: 'record',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm',
  expr: condition,
  gate: {
    hard: false,
    items: [{ itemId: 'i_one', expr: itemCondition, messageKey: 'm' }],
    ...extra,
  },
});

const GATE_PRIMARY = { primaryGateId: 'r_gate' } as const;
const SCREEN_PRIMARY = { primaryScreenId: 'r_screen' } as const;

const SLOTS: readonly Slot[] = [
  {
    label: 'a validate condition',
    path: '$.rules[0].expr',
    rules: (condition) => [VALIDATE(condition)],
  },
  {
    label: 'a visible condition',
    path: '$.rules[0].expr',
    rules: (condition) => [
      {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_text',
        evaluateOn: 'client',
        expr: condition,
      },
    ],
  },
  {
    label: 'a required condition',
    path: '$.rules[0].expr',
    rules: (condition) => [
      {
        ruleId: 'r_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_text',
        evaluateOn: 'client',
        expr: condition,
      },
    ],
  },
  {
    label: 'an enabled condition',
    path: '$.rules[0].expr',
    rules: (condition) => [
      {
        ruleId: 'r_enabled',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_text',
        evaluateOn: 'client',
        expr: condition,
      },
    ],
  },
  {
    label: 'a gate condition',
    path: '$.rules[0].expr',
    rules: (condition) => [GATE(condition)],
    extra: GATE_PRIMARY,
  },
  {
    label: 'a gate item condition',
    path: '$.rules[0].gate.items[0].expr',
    rules: (condition) => [GATE('f_b', {}, condition)],
    extra: GATE_PRIMARY,
  },
  {
    label: 'a gate activeWhen',
    path: '$.rules[0].gate.activeWhen',
    rules: (condition) => [GATE('f_b', { activeWhen: condition })],
    extra: GATE_PRIMARY,
  },
  {
    label: 'a screen condition',
    path: '$.rules[0].expr',
    rules: (condition) => [SCREEN(condition)],
    extra: SCREEN_PRIMARY,
  },
  {
    label: 'a screen referWhen',
    path: '$.rules[0].referWhen',
    rules: (condition) => [SCREEN('f_b', { referWhen: condition })],
    extra: SCREEN_PRIMARY,
  },
  {
    label: 'a screen reason condition',
    path: '$.rules[0].reasons[0].when',
    rules: (condition) => [
      SCREEN('f_b', {
        reasons: [{ code: 'REVIEW_ONE', messageKey: 'm', when: condition }],
      }),
    ],
    extra: SCREEN_PRIMARY,
  },
  {
    label: 'a requiredWhen declaration',
    path: '$.fields[2].requiredWhen',
    rules: () => [],
    fields: (condition) =>
      FIELDS.map((field, index) =>
        index === 2 ? { ...field, requiredWhen: condition, requiredMessageKey: 'm' } : field,
      ),
  },
  {
    label: 'a visibleWhen declaration',
    path: '$.fields[2].visibleWhen',
    rules: () => [],
    fields: (condition) =>
      FIELDS.map((field, index) => (index === 2 ? { ...field, visibleWhen: condition } : field)),
  },
];

function sourceOf(slot: Slot, condition: string): string {
  return document(
    slot.rules(condition),
    slot.fields === undefined ? FIELDS : slot.fields(condition),
    slot.extra ?? {},
  );
}

describe('a condition slot accepts a boolean', () => {
  it.each(SLOTS)('$label compiles when it compares', (slot) => {
    expect(compile(sourceOf(slot, 'f_a > 0')).ok).toBe(true);
  });

  it.each(SLOTS)('$label compiles when it is the empty value', (slot) => {
    expect(compile(sourceOf(slot, 'null')).ok).toBe(true);
  });

  it.each(SLOTS)('$label refuses an integer with the repair that names a comparison', (slot) => {
    const diagnostic = refusalAt(sourceOf(slot, 'f_a'), slot.path);
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.expected).toBe('boolean');
    expect(diagnostic.detail).toMatch(
      /must produce a boolean outcome; this expression produces integer, which decides nothing/,
    );
    expect(diagnostic.detail).toContain('`f_a == 0`');
  });

  it.each(SLOTS)('$label refuses text with the same sentence', (slot) => {
    const diagnostic = refusalAt(sourceOf(slot, 'f_text'), slot.path);
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.detail).toMatch(
      /must produce a boolean outcome; this expression produces string, which decides nothing/,
    );
  });
});
