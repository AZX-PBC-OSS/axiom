import { describe, expect, it } from 'vitest';
import { hostCopy } from '@azx-pbc/axiom-native/copy';

/**
 * The plural mechanics of the sentences this example duplicates from `@azx-pbc/axiom-web`.
 *
 * A CLDR `one` arm is selected by 1, 21, 31 and 101 in Russian, so an arm that writes a literal
 * `1` into its sentence prints the wrong number as soon as the count is twenty-one. The parity
 * gate compares one sample per key and cannot see this, because it reads the key at two; these
 * cases read the arm a literal would break.
 *
 * `unanswered` and `freeformTagsCount` are `FormCopy`-only keys with no native counterpart, so
 * the row sentence is the only shared count with a `one` arm here. Its reference is asserted in
 * `packages/web/src/__tests__/copy-locale.test.ts`.
 */
describe('a count in the native catalogue', () => {
  it('selects the Russian one form at one and at twenty-one', () => {
    expect(hostCopy('ru').rowRemoved(1)).toBe('Строка удалена. Осталась 1 строка.');
    expect(hostCopy('ru').rowRemoved(21)).toBe('Строка удалена. Осталась 21 строка.');
  });

  it('selects the Russian few and many forms for the other counts', () => {
    expect(hostCopy('ru').rowRemoved(2)).toBe('Строка удалена. Осталось 2 строки.');
    expect(hostCopy('ru').rowRemoved(5)).toBe('Строка удалена. Осталось 5 строк.');
  });

  it('keeps the empty list out of the plural forms', () => {
    expect(hostCopy('ru').rowRemoved(0)).toBe('Строка удалена. Список пуст.');
  });

  it('states the Arabic dual rather than the plural', () => {
    expect(hostCopy('ar').rowRemoved(2)).toBe('تمت إزالة الصف. بقي صفان.');
    expect(hostCopy('ar').cardinality('Rows', 'minItems', 2, 2)).toBe(
      'Rows يحتاج إلى صفين على الأقل. فيه صفين.',
    );
  });

  it('puts the Arabic maximum in the genitive its preposition governs', () => {
    expect(hostCopy('ar').cardinality('Rows', 'maxItems', 3, 2)).toBe(
      'Rows يسمح بـ صفين كحد أقصى. فيه 3 صفوف.',
    );
    expect(hostCopy('ar').cardinality('Rows', 'maxItems', 4, 3)).toBe(
      'Rows يسمح بـ 3 صفوف كحد أقصى. فيه 4 صفوف.',
    );
    expect(hostCopy('ar').cardinality('Rows', 'maxItems', 12, 11)).toBe(
      'Rows يسمح بـ 11 صفًا كحد أقصى. فيه 12 صفًا.',
    );
  });

  it('states nothing for a minimum of zero', () => {
    expect(hostCopy('ar').cardinality('Rows', 'minItems', 0, 0)).toBeUndefined();
  });

  it('joins a two-value Arabic list with the Arabic comma', () => {
    expect(hostCopy('ar').display([true, false])).toBe('نعم، لا');
  });
});

describe('the native locale resolver', () => {
  it.each([
    ['PT', 'pt'],
    ['es_MX', 'es'],
    ['  es  ', 'es'],
    ['pt-BR', 'pt'],
  ] as const)('reads %s as the shipped %s catalogue', (tag, locale) => {
    expect(hostCopy(tag)).toBe(hostCopy(locale));
  });

  it('reads an unknown tag as English', () => {
    expect(hostCopy('ja')).toBe(hostCopy('en'));
    expect(hostCopy('  xx-YY  ')).toBe(hostCopy('en'));
  });
});
