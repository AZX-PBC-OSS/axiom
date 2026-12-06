// @vitest-environment jsdom
/**
 * The two answers a control needs to choose an affordance without guessing:
 *
 * - `mayWrite` states whether the session's write guard would accept a user write, so a
 *   checkbox, a select or a Pressable can be painted non-interactive instead of throwing
 *   `WriteRefusedError` out of an event handler.
 * - `maskedText` states the static text a `masked` binding renders in place of an input, so a
 *   control never shows an empty disabled control for a value it may not read.
 */
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, renderFieldText, useField } from '@azx-pbc/axiom-react';
import type { FieldProps } from '@azx-pbc/axiom-react';

afterEach(cleanup);

const SCHEMA: CompiledSchema = {
  schemaId: 'react_affordance_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_rw', primitive: 'string', control: 'text' },
    { fieldId: 'f_ro', primitive: 'string', control: 'text' },
    { fieldId: 'f_mask', primitive: 'string', control: 'text' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_computed', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_gated', primitive: 'string', control: 'text' },
    { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    { fieldId: 'f_hidden_rule', primitive: 'string', control: 'text' },
    { fieldId: 'f_sig', primitive: 'signature_ref' },
  ],
  rules: [
    {
      ruleId: 'r_computed',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_computed',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'decimal', value: '7' },
    },
    {
      ruleId: 'r_gated',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_gated',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
    {
      ruleId: 'r_hidden',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_hidden_rule',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rw', access: 'read_write' },
  { fieldId: 'f_ro', access: 'read_only' },
  { fieldId: 'f_mask', access: 'masked' },
  { fieldId: 'f_secret', access: 'write_only' },
  { fieldId: 'f_computed', access: 'read_write' },
  { fieldId: 'f_gated', access: 'read_write' },
  { fieldId: 'f_hidden', access: 'hidden' },
  { fieldId: 'f_hidden_rule', access: 'read_write' },
  { fieldId: 'f_sig', access: 'read_write' },
];

const VALUES: Readonly<Record<string, WireValue>> = {
  f_rw: 'editable',
  f_ro: 'readable',
  f_mask: 'SENTINEL-MASKED',
  f_secret: 'SENTINEL-WRITE-ONLY',
  f_computed: '3',
  f_gated: 'gated',
  f_hidden: 'hidden',
  f_hidden_rule: 'not-on-screen',
};

const FIELDS = [
  'f_rw',
  'f_ro',
  'f_mask',
  'f_secret',
  'f_computed',
  'f_gated',
  'f_hidden',
  'f_hidden_rule',
  'f_sig',
] as const;

function mount(): Map<string, FieldProps> {
  const fields = new Map<string, FieldProps>();
  function FieldReader({ fieldId }: { readonly fieldId: string }): ReactElement {
    fields.set(fieldId, useField(fieldId));
    return <span data-testid={fieldId} />;
  }
  render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={VALUES}
      access={ACCESS}
      maskedDisplay={{ f_mask: '••••' }}
    >
      {FIELDS.map((fieldId) => (
        <FieldReader key={fieldId} fieldId={fieldId} />
      ))}
    </FormProvider>,
  );
  return fields;
}

function fieldOf(fields: Map<string, FieldProps>, fieldId: string): FieldProps {
  const field = fields.get(fieldId);
  if (field === undefined) throw new Error(`${fieldId} never rendered`);
  return field;
}

/** The access and rule states, and the one write answer each must state. */
const MAY_WRITE: readonly (readonly [string, boolean])[] = [
  ['f_rw', true],
  ['f_ro', false],
  ['f_mask', false],
  ['f_secret', true],
  ['f_computed', false],
  ['f_gated', false],
  ['f_hidden', false],
  ['f_hidden_rule', false],
  ['f_sig', false],
] as const;

describe('mayWrite: the one write answer an affordance gates on', () => {
  it.each(MAY_WRITE)('%s: mayWrite is %s', (fieldId, expected) => {
    const fields = mount();
    expect(fieldOf(fields, fieldId).mayWrite).toBe(expected);
  });

  it('is true exactly when a user write is not refused by the guard', () => {
    const fields = mount();
    for (const [fieldId, expected] of MAY_WRITE) {
      const field = fieldOf(fields, fieldId);
      if (!expected) continue;
      // A gated affordance must never offer a write the session refuses. These fields carry a
      // readable string, so the only possible refusal is the guard's.
      expect(() => {
        act(() => {
          field.setValue('written');
        });
      }, fieldId).not.toThrow();
    }
  });

  it('states false for every access and rule state a write guard refuses', () => {
    const fields = mount();
    // `f_hidden_rule` is the one false answer the guard would accept: the access permits the
    // write, but a `visible` rule keeps the binding off the screen, so no affordance offers it.
    for (const fieldId of ['f_ro', 'f_mask', 'f_computed', 'f_gated', 'f_hidden', 'f_sig']) {
      const field = fieldOf(fields, fieldId);
      // A canonical value, so the refusal is the guard's rather than the wire parser's.
      const value = fieldId === 'f_computed' ? '7' : 'refused';
      expect(() => {
        act(() => {
          field.setValue(value);
        });
      }, fieldId).toThrow(WriteRefusedError);
    }
  });

  it('separates "may write" from "is enabled": a writer-owned value and a signature are enabled', () => {
    const fields = mount();
    // `enabled` states the access and enabled rules; the engine refuses these two before the
    // guard is asked, so only `mayWrite` can answer for an affordance.
    expect(fieldOf(fields, 'f_computed').enabled).toBe(true);
    expect(fieldOf(fields, 'f_computed').mayWrite).toBe(false);
    expect(fieldOf(fields, 'f_sig').enabled).toBe(true);
    expect(fieldOf(fields, 'f_sig').mayWrite).toBe(false);
  });
});

describe('maskedText: the static answer a masked control renders', () => {
  it('carries the host mask as text, and never the value it stands in for', () => {
    const fields = mount();
    const masked = fieldOf(fields, 'f_mask');
    expect(masked.access).toBe('masked');
    expect(masked.value).toBeUndefined();
    expect(masked.maskedText).toBe('••••');
    expect(masked.text).toBe('••••');
    expect(renderFieldText(masked)).toBe('••••');
    expect(masked.mayWrite).toBe(false);
    // The sentinel value never reaches any display answer.
    expect(JSON.stringify(masked)).not.toContain('SENTINEL-MASKED');
  });

  it('is present exactly for a masked binding, and is empty when the host supplies no mask', () => {
    const fields = mount();
    for (const fieldId of FIELDS) {
      if (fieldId === 'f_mask') continue;
      expect(fieldOf(fields, fieldId).maskedText, fieldId).toBeUndefined();
    }
    // A masked binding still states the member, so a control has one branch and never an input.
    expect(fieldOf(fields, 'f_mask').maskedText).not.toBeUndefined();
  });

  it('renders the mask instead of an input, which is the rule a control follows', () => {
    function Control({ fieldId }: { readonly fieldId: string }): ReactElement {
      const field = useField(fieldId);
      // The documented rule: a masked binding is never an input and never a buffer.
      return field.maskedText === undefined ? (
        <input aria-label={fieldId} value={field.text} onChange={() => undefined} />
      ) : (
        <span data-testid={fieldId}>{field.maskedText}</span>
      );
    }
    const { container } = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={VALUES}
        access={ACCESS}
        maskedDisplay={{ f_mask: '••••' }}
      >
        <Control fieldId="f_mask" />
        <Control fieldId="f_rw" />
      </FormProvider>,
    );
    expect(container.querySelector('[data-testid="f_mask"]')?.textContent).toBe('••••');
    expect(container.querySelector('input[aria-label="f_mask"]')).toBeNull();
    expect(container.querySelector('input[aria-label="f_rw"]')).not.toBeNull();
  });
});
