import { describe, expect, it } from 'vitest';
import { AxiomError } from '@azx-pbc/axiom-runtime';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { messageFormatter } from '../store/messages.js';
import { compiledSessionSource } from '../session-source.js';

/**
 * A message with an argument the record has not decided yet.
 *
 * Rule params name record fields, and a computed field that is absent is omitted from the
 * params. The catalogue branch still names it, so the formatter sees a missing argument during a
 * perfectly legal render — after a row is added, before the writer has decided the total. It
 * must fall back the way an unformattable value already does, not throw and take the page down.
 */

const TOTAL: CompiledMessage = {
  source: 'The total must equal {total}.',
  locale: 'en',
  nodes: [
    { kind: 'content', value: 'The total must equal ' },
    { kind: 'argument', name: 'total' },
    { kind: 'content', value: '.' },
  ],
};

const SCHEMA: CompiledSchema = {
  schemaId: 'react_message_missing_argument',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_total', primitive: 'decimal', control: 'decimal' }],
  messages: { 'validate.total_matches': { en: TOTAL } },
};

describe('a message argument the record has not supplied', () => {
  const source = compiledSessionSource(SCHEMA);

  it('falls back to the message key instead of throwing', () => {
    const format = messageFormatter(source, undefined);
    expect(() => format('validate.total_matches', {})).not.toThrow();
    expect(format('validate.total_matches', {})).toBe('validate.total_matches');
  });

  it('still formats the message when the argument is present', () => {
    const format = messageFormatter(source, undefined);
    expect(format('validate.total_matches', { total: '24' })).toBe('The total must equal 24.');
  });

  it('surfaces non-missing-argument failures instead of falling back to the raw key', () => {
    const invalidLocaleFormat = messageFormatter(source, 'en/US');
    expect(() => invalidLocaleFormat('validate.total_matches', { total: '24' })).toThrow(
      /invalid_tag/,
    );

    const badHostFormatter = messageFormatter(source, undefined, () => Number.NaN);
    expect(() => badHostFormatter('validate.total_matches', { total: '24' })).toThrow(
      /must be a finite number/,
    );

    const selectMissingOther: CompiledSchema = {
      ...SCHEMA,
      messages: {
        'validate.select_broken': {
          en: {
            source: '{kind, select, a {A}}',
            locale: 'en',
            nodes: [
              {
                kind: 'select',
                name: 'kind',
                cases: { a: [{ kind: 'content', value: 'A' }] },
              },
            ],
          },
        },
        'validate.stray_pound': {
          en: {
            source: '#',
            locale: 'en',
            nodes: [{ kind: 'pound' }],
          },
        },
      },
    };
    const brokenFormat = messageFormatter(compiledSessionSource(selectMissingOther), undefined);
    expect(() => brokenFormat('validate.select_broken', { kind: 'b' })).toThrow(/has no `other`/);
    expect(() => brokenFormat('validate.stray_pound', {})).toThrow(/outside a plural branch/);

    // An unrelated host formatter error that happens to spell `missing message argument` in its
    // detail must not be swallowed as a missing-argument fallback.
    const throwingHostFormatter = messageFormatter(source, undefined, () => {
      throw new AxiomError('ENGINE_ERROR', 'missing message argument');
    });
    expect(() => throwingHostFormatter('validate.total_matches', { total: '24' })).toThrow(
      /missing message argument/,
    );
  });
});
