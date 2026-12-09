import { describe, expect, it } from 'vitest';
import type { OutputUnit } from '@cfworker/json-schema';
import { validatorDiagnostic } from '../schema/metaschema.js';

/**
 * The sentences a form author reads when the closed metaschema refuses a document.
 *
 * `keyword` and `path` stay the machine-readable answer; only `detail` is prose. These pin
 * every keyword the diagnostic builder restates, including the ones no document in the
 * authoring fixtures reaches, so a rewording cannot leave one arm behind.
 */

function diagnosticOf(unit: Omit<OutputUnit, 'instanceLocation'>): {
  readonly code: string;
  readonly path: string;
  readonly keyword?: string;
  readonly detail: string;
} {
  return validatorDiagnostic({ ...unit, instanceLocation: '' }, {});
}

interface WordingCase {
  readonly keyword: string;
  readonly error: string;
  readonly detail: string;
}

const CASES: readonly WordingCase[] = [
  {
    keyword: 'unevaluatedProperties',
    error: 'Property "extra" does not match unevaluated properties schema.',
    detail: '`extra` is not a member of this object; remove it or use an admitted member.',
  },
  {
    keyword: 'additionalProperties',
    error: 'Property "extra" does not match additional properties schema.',
    detail: '`extra` is not a member of this object; remove it or use an admitted member.',
  },
  {
    keyword: 'minItems',
    error: 'Array has too few items (0 < 1).',
    detail: 'the list needs at least 1 entry; it holds 0.',
  },
  {
    keyword: 'maxItems',
    error: 'Array has too many items (9 > 4).',
    detail: 'the list needs at most 4 entries; it holds 9.',
  },
  {
    keyword: 'minLength',
    error: 'String is too short (0 < 1).',
    detail: 'the text has 0 characters; the minimum is 1.',
  },
  {
    keyword: 'maxLength',
    error: 'String is too long (9 > 4).',
    detail: 'the text has 9 characters; the maximum is 4.',
  },
  {
    keyword: 'minimum',
    error: '-1 is less than 0.',
    detail: 'the value is -1; the smallest admitted value is 0.',
  },
  {
    keyword: 'exclusiveMinimum',
    error: '-1 is less than 0.',
    detail: 'the value is -1; it must be greater than 0.',
  },
  {
    keyword: 'maximum',
    error: '9 is greater than 4.',
    detail: 'the value is 9; the largest admitted value is 4.',
  },
  {
    keyword: 'uniqueItems',
    error: 'Duplicate items at indexes 0 and 1.',
    detail: 'two entries hold the same value, at positions 1 and 2.',
  },
  {
    keyword: 'type',
    error: 'Instance type "string" is invalid. Expected "integer".',
    detail: 'this member holds an integer; the document states text.',
  },
  {
    keyword: 'const',
    error: 'Instance does not match 1.',
    detail: 'this member must be 1.',
  },
  {
    keyword: 'pattern',
    error: 'String does not match pattern.',
    detail: 'the text must match the declared pattern.',
  },
  {
    keyword: 'anyOf',
    error: 'Instance does not match any subschemas.',
    detail:
      'this member matches none of the admitted forms; remove it, or write the form the schema names here',
  },
  {
    keyword: 'oneOf',
    error: 'Instance does not match exactly one subschema (2 matches).',
    detail: 'this member matches 2 admitted forms; it must match exactly one.',
  },
  {
    keyword: 'dependentRequired',
    error: 'Instance has "locales" but does not have "defaultLocale".',
    detail: 'the object declares `locales`, so it must also declare `defaultLocale`.',
  },
];

describe('the metaschema refusal in the words an author acts on', () => {
  it.each(CASES)('$keyword reads $detail', ({ keyword, error, detail }) => {
    const diagnostic = diagnosticOf({
      keyword,
      keywordLocation: '#/$defs/example',
      error,
    });
    expect(diagnostic.detail).toBe(detail);
    // The structured answer is unaffected by the prose.
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe('$');
    expect(diagnostic.keyword).toBe(keyword);
  });

  it('keeps the identifier grammar when the pattern is the identifier pattern', () => {
    const diagnostic = diagnosticOf({
      keyword: 'pattern',
      keywordLocation: '#/$defs/identifier/pattern',
      error: 'String does not match pattern.',
    });
    expect(diagnostic.detail).toBe(
      'the text must match ^[a-z][a-z0-9_]{0,63}$ — a lower-case identifier: a letter first, then lower-case letters, digits or underscores',
    );
  });

  it.each(['unevaluatedProperties', 'additionalProperties'] as const)(
    'bounds an over-long astral member name on direct %s diagnostics',
    (keyword) => {
      const prefix = `${'m'.repeat(63)}\u{1F600}`;
      const longMember = `${prefix}${'z'.repeat(100)}`;
      const diagnostic = diagnosticOf({
        keyword,
        keywordLocation: '#/$defs/example',
        error: `Property "${longMember}" does not match schema.`,
      });
      expect(diagnostic.detail).toBe(
        `\`${prefix}...\` is not a member of this object; remove it or use an admitted member.`,
      );
    },
  );
});
