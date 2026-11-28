import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';

/**
 * One written mistake earns one diagnostic, even where the metaschema refuses it twice.
 *
 * The closed field definition states member admissibility as `allOf` clauses. A message key bound
 * to a bound the primitive does not admit matches two of them: the clause that refuses the member
 * for a non-`string` (or unbounded) primitive, and the clause that refuses it because no bound of
 * that name is declared. The validator reports both, and an author reading two identical lines
 * cannot tell whether they made one mistake or two. The compiler reports the cause once, by
 * `(code, path, detail)`.
 */

interface BoundCase {
  readonly label: string;
  readonly field: Readonly<Record<string, unknown>>;
  readonly bound: 'minLength' | 'maxLength' | 'minimum' | 'maximum';
  readonly messageKey: string;
  /** The repair the message-key refusal must state. */
  readonly repair: string;
}

const CASES: readonly BoundCase[] = [
  {
    label: 'a minLength bound and its sentence on an integer field',
    field: {
      fieldId: 'f_x',
      primitive: 'integer',
      control: 'integer',
      minLength: 1,
      minLengthMessageKey: 'm.len_min',
    },
    bound: 'minLength',
    messageKey: 'minLengthMessageKey',
    repair: 'remove `minLengthMessageKey`',
  },
  {
    label: 'a maxLength bound and its sentence on an integer field',
    field: {
      fieldId: 'f_x',
      primitive: 'integer',
      control: 'integer',
      maxLength: 5,
      maxLengthMessageKey: 'm.len_max',
    },
    bound: 'maxLength',
    messageKey: 'maxLengthMessageKey',
    repair: 'remove `maxLengthMessageKey`',
  },
  {
    label: 'a minimum bound and its sentence on a string field',
    field: {
      fieldId: 'f_x',
      primitive: 'string',
      control: 'text',
      minimum: 1,
      minimumMessageKey: 'm.min',
    },
    bound: 'minimum',
    messageKey: 'minimumMessageKey',
    repair: 'remove `minimumMessageKey`',
  },
  {
    label: 'a maximum bound and its sentence on a string field',
    field: {
      fieldId: 'f_x',
      primitive: 'string',
      control: 'text',
      maximum: 5,
      maximumMessageKey: 'm.max',
    },
    bound: 'maximum',
    messageKey: 'maximumMessageKey',
    repair: 'remove `maximumMessageKey`',
  },
];

function documentWith(field: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({
    schemaId: 's_bound_message_keys',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    messages: { 'm.len_min': { en: 'Too short.' }, 'm.len_max': { en: 'Too long.' } },
    rules: [],
  });
}

function diagnosticsOf(field: Readonly<Record<string, unknown>>): readonly SchemaDiagnostic[] {
  const compiled = compile(documentWith(field));
  if (compiled.ok) throw new Error('expected the declaration to be refused');
  return compiled.diagnostics;
}

function at(diagnostics: readonly SchemaDiagnostic[], path: string): readonly SchemaDiagnostic[] {
  return diagnostics.filter((diagnostic) => diagnostic.path === path);
}

describe('a message key bound to the wrong primitive', () => {
  it.each(CASES)('states one cause per mistake: $label', ({ field, bound, messageKey, repair }) => {
    const diagnostics = diagnosticsOf(field);

    // The bound itself is refused once, at its own member.
    const bounds = at(diagnostics, `$.fields[0].${bound}`);
    expect(bounds).toHaveLength(1);

    // The sentence bound to it is refused once too, and the repair names the member to remove.
    const keys = at(diagnostics, `$.fields[0].${messageKey}`);
    expect(keys).toHaveLength(1);
    expect(keys[0]?.detail).toContain(repair);

    // Nothing else is reported twice: one (code, path, detail) triple is one cause.
    const triples = diagnostics.map(
      (diagnostic) => `${diagnostic.code}\u0000${diagnostic.path}\u0000${diagnostic.detail}`,
    );
    expect(new Set(triples).size).toBe(triples.length);
  });
});
