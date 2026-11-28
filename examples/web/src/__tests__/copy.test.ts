// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { formCopy } from '@azx-pbc/axiom-web';

/**
 * The host's own words for the states the engine only describes as data.
 *
 * Two facts a user acts on, in every locale the adapter ships: a `write_only` field is editable,
 * so it must not be called "not editable"; and the three withholdings are different situations, so
 * one sentence for all of them hides the difference from the person it applies to.
 */

const LOCALES = ['en', 'es', 'pt', 'fr', 'ar'] as const;
const WITHHOLDINGS = ['masked', 'hidden', 'write_only'] as const;

describe('the copy for a withheld value', () => {
  it.each(LOCALES)('%s names the withholding rather than one blanket state', (locale) => {
    const copy = formCopy(locale);
    const said = WITHHOLDINGS.map((access) => copy.notEditable('Amount', access));

    expect(new Set(said).size, `${locale}: ${said.join(' | ')}`).toBe(WITHHOLDINGS.length);
    for (const sentence of said) expect(sentence).toContain('Amount');
  });

  it.each(LOCALES)('%s never calls a write-only field "not editable"', (locale) => {
    const copy = formCopy(locale);
    const writeOnly = copy.notEditable('Amount', 'write_only');
    const readOnly = copy.notEditable('Amount', 'read_only');

    expect(writeOnly).not.toBe(readOnly);
    // A host that ships the same sentence for both tells a user they cannot change a field the
    // engine lets them append to.
    expect(writeOnly.toLowerCase()).not.toMatch(
      /not editable|no se puede editar|não é editável|n'est pas modifiable/u,
    );
  });
});
