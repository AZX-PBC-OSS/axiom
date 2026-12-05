import { describe, expect, it } from 'vitest';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import { formCopy } from '../copy.js';
import { humanSize } from '../media.js';

/**
 * The locale mechanics three refusals depend on: the signature's civil time, money grouping and
 * a count's CLDR category.
 *
 * These are not sentences a translator writes, so the parity gate cannot see them by comparing a
 * sample against English. German and Russian read a grouped amount and a date differently from an
 * English-shaped formatter, and Russian selects a third row noun at five. The cases pin each
 * locale's answer against the vendored tables rather than against the host's ICU.
 */
describe('the signature civil time', () => {
  it.each([
    ['en', '01/09/2026 09:30 UTC'],
    ['es', '01/09/2026 09:30 UTC'],
    ['pt', '01/09/2026 09:30 UTC'],
    ['fr', '01/09/2026 09:30 UTC'],
    ['ar', '01/09/2026 09:30 UTC'],
    ['de', '01.09.2026 09:30 UTC'],
    ['it', '01/09/2026 09:30 UTC'],
    ['ru', '01.09.2026 09:30 UTC'],
    ['zh', '2026/09/01 09:30 UTC'],
  ] as const)('%s states the locale date order', (locale, expected) => {
    expect(formCopy(locale).positionCapturedAt('2026-09-01T09:30:00.000Z')).toBe(expected);
  });

  it('keeps the date order inside the signed line', () => {
    expect(formCopy('de').signed('2026-09-01T09:30', 2)).toBe(
      'Unterschrieben · 01.09.2026 09:30 UTC · 2 Felder umfasst',
    );
    expect(formCopy('zh').signed('2026-09-01T09:30', 2)).toBe(
      '已签名 · 2026/09/01 09:30 UTC · 覆盖 2 个字段',
    );
  });

  it('leaves a value it cannot read unchanged', () => {
    expect(formCopy('de').positionCapturedAt('not-an-instant')).toBe('not-an-instant');
  });
});

describe('money display', () => {
  const amount: WireValue = { minor: '123400', currency: 'EUR', scale: 2 };

  // Read from CLDR 48 through Node 26.13.0's ICU when the placement table was authored. The
  // grouping follows CLDR's minimumGroupingDigits: Spanish and Italian leave a four-digit amount
  // ungrouped, while every other shipped locale groups it. The mark's side and gap are the
  // language's.
  it.each([
    ['en', '€1,234.00'],
    ['es', '1234,00\u00A0€'],
    ['pt', '€\u00A01.234,00'],
    ['fr', '1\u202F234,00\u00A0€'],
    ['ar', '1,234.00\u00A0€'],
    ['de', '1.234,00\u00A0€'],
    ['it', '1234,00\u00A0€'],
    ['ru', '1\u00A0234,00\u00A0€'],
    ['zh', '€1,234.00'],
  ] as const)('%s writes the mark on its own side of the grouped amount', (locale, expected) => {
    expect(formCopy(locale).display(amount)).toBe(expected);
  });

  it('leads a negative value with the sign, in every placement', () => {
    expect(formCopy('en').display({ minor: '-1234', currency: 'USD', scale: 0 })).toBe('-$1,234');
    expect(formCopy('pt').display({ minor: '-123400', currency: 'EUR', scale: 2 })).toBe(
      '-€\u00A01.234,00',
    );
    expect(formCopy('de').display({ minor: '-123400', currency: 'USD', scale: 2 })).toBe(
      '-1.234,00\u00A0$',
    );
    expect(formCopy('ru').display({ minor: '-123400', currency: 'EUR', scale: 2 })).toBe(
      '-1\u00A0234,00\u00A0€',
    );
    expect(formCopy('zh').display({ minor: '-123400', currency: 'USD', scale: 2 })).toBe(
      '-$1,234.00',
    );
  });

  it('prints a code it knows no mark for beside the amount, on the locale side', () => {
    expect(formCopy('de').display({ minor: '123400', currency: 'XYZ', scale: 2 })).toBe(
      '1.234,00\u00A0XYZ',
    );
    expect(formCopy('en').display({ minor: '123400', currency: 'XYZ', scale: 2 })).toBe(
      'XYZ\u00A01,234.00',
    );
  });
});

describe('a count in a new locale', () => {
  it('selects the German one and other forms', () => {
    expect(formCopy('de').unanswered(1)).toBe('1 Eintrag ist noch nicht beantwortet.');
    expect(formCopy('de').unanswered(2)).toBe('2 Einträge sind noch nicht beantwortet.');
    expect(formCopy('de').buffer('buffer.money.scale_exceeded', { scale: 1 })).toBe(
      'Verwenden Sie höchstens 1 Nachkommastelle.',
    );
    expect(formCopy('de').buffer('buffer.money.scale_exceeded', { scale: 2 })).toBe(
      'Verwenden Sie höchstens 2 Nachkommastellen.',
    );
  });

  it('selects the Russian one, few and many forms', () => {
    expect(formCopy('ru').unanswered(1)).toBe('Без ответа: 1 пункт.');
    expect(formCopy('ru').unanswered(2)).toBe('Без ответа: 2 пункта.');
    expect(formCopy('ru').unanswered(5)).toBe('Без ответа: 5 пунктов.');
    // CLDR selects `one` for 21, 31 and 101, so the count is interpolated rather than written
    // into the sentence: a literal 1 in the arm would print "1 пункт" at twenty-one.
    expect(formCopy('ru').unanswered(21)).toBe('Без ответа: 21 пункт.');
    expect(formCopy('ru').buffer('buffer.money.scale_exceeded', { scale: 1 })).toContain('1 знака');
    expect(formCopy('ru').buffer('buffer.money.scale_exceeded', { scale: 2 })).toContain(
      '2 знаков',
    );
    expect(formCopy('ru').rowRemoved(1)).toBe('Строка удалена. Осталась 1 строка.');
    expect(formCopy('ru').rowRemoved(21)).toBe('Строка удалена. Осталась 21 строка.');
    expect(formCopy('ru').rowRemoved(2)).toBe('Строка удалена. Осталось 2 строки.');
    expect(formCopy('ru').rowRemoved(5)).toBe('Строка удалена. Осталось 5 строк.');
    expect(formCopy('ru').freeformTagsCount(21)).toBe('21 элемент.');
  });

  it('agrees the Russian row count with the category the registry selected', () => {
    expect(formCopy('ru').rowCount('Строки', 1, 3, 'rows_rule')).toBe(
      'Строки: по выражению rows_rule ожидалась 1 строка, в записи 3 строки.',
    );
    expect(formCopy('ru').rowCount('Строки', 2, 3, 'rows_rule')).toBe(
      'Строки: по выражению rows_rule ожидалось 2 строки, в записи 3 строки.',
    );
    expect(formCopy('ru').rowCount('Строки', 21, 3, 'rows_rule')).toBe(
      'Строки: по выражению rows_rule ожидалась 21 строка, в записи 3 строки.',
    );
    expect(formCopy('ru').rowCount('Строки', 5, 3, 'rows_rule')).toBe(
      'Строки: по выражению rows_rule ожидалось 5 строк, в записи 3 строки.',
    );
    expect(formCopy('ru').rowCount('Строки', 0, 3, 'rows_rule')).toBe(
      'Строки: по выражению rows_rule ожидалось 0 строк, в записи 3 строки.',
    );
  });

  it('selects the Italian one and other forms, and Chinese one frame', () => {
    expect(formCopy('it').freeformTagsCount(1)).toBe('1 voce.');
    expect(formCopy('it').freeformTagsCount(2)).toBe('2 voci.');
    expect(formCopy('zh').unanswered(1)).toBe('还有 1 项未回答。');
    expect(formCopy('zh').unanswered(5)).toBe('还有 5 项未回答。');
    expect(formCopy('zh').freeformTagsCount(1)).toBe('1 条。');
    expect(formCopy('zh').freeformTagsCount(2)).toBe('2 条。');
  });
});

/**
 * The category every count frame selects, at the counts where a language's branches differ.
 *
 * Arabic and Russian are asserted as whole sentences, because their category changes the verb and
 * the adjective as well as the noun, and an arm that repeats another would still pass a noun-only
 * check. The other seven are asserted by count and noun, which is where a `count === 1` branch
 * shows itself: Portuguese and French put zero in `one`, so a literal `1` in that arm prints the
 * wrong number before any other count is reached.
 */
const COUNT_CASES = [0, 1, 2, 5, 21] as const;

type CountKey =
  | 'unanswered'
  | 'freeformTagsCount'
  | 'rowRemoved'
  | 'rankRemoved'
  | 'signed'
  | 'cardinality';

type OtherLocale = 'en' | 'es' | 'pt' | 'fr' | 'de' | 'it' | 'zh';

/** The noun each count frame states in the seven languages whose only branch is one/other. */
const NOUN_FORMS: Readonly<
  Record<CountKey, Readonly<Record<OtherLocale, { readonly one: string; readonly other: string }>>>
> = {
  unanswered: {
    en: { one: 'item', other: 'items' },
    es: { one: 'elemento', other: 'elementos' },
    pt: { one: 'item', other: 'itens' },
    fr: { one: 'élément', other: 'éléments' },
    de: { one: 'Eintrag', other: 'Einträge' },
    it: { one: 'elemento', other: 'elementi' },
    zh: { one: '项', other: '项' },
  },
  freeformTagsCount: {
    en: { one: 'entry', other: 'entries' },
    es: { one: 'entrada', other: 'entradas' },
    pt: { one: 'entrada', other: 'entradas' },
    fr: { one: 'entrée', other: 'entrées' },
    de: { one: 'Eintrag', other: 'Einträge' },
    it: { one: 'voce', other: 'voci' },
    zh: { one: '条', other: '条' },
  },
  rowRemoved: {
    en: { one: 'row', other: 'rows' },
    es: { one: 'fila', other: 'filas' },
    pt: { one: 'linha', other: 'linhas' },
    fr: { one: 'ligne', other: 'lignes' },
    de: { one: 'Zeile', other: 'Zeilen' },
    it: { one: 'riga', other: 'righe' },
    zh: { one: '行', other: '行' },
  },
  rankRemoved: {
    en: { one: 'option', other: 'options' },
    es: { one: 'opción', other: 'opciones' },
    pt: { one: 'opção', other: 'opções' },
    fr: { one: 'option', other: 'options' },
    de: { one: 'Option', other: 'Optionen' },
    it: { one: 'opzione', other: 'opzioni' },
    zh: { one: '选项', other: '选项' },
  },
  signed: {
    en: { one: 'field', other: 'fields' },
    es: { one: 'campo', other: 'campos' },
    pt: { one: 'campo', other: 'campos' },
    fr: { one: 'champ', other: 'champs' },
    de: { one: 'Feld', other: 'Felder' },
    it: { one: 'campo', other: 'campi' },
    zh: { one: '字段', other: '字段' },
  },
  cardinality: {
    en: { one: 'entry', other: 'entries' },
    es: { one: 'fila', other: 'filas' },
    pt: { one: 'linha', other: 'linhas' },
    fr: { one: 'ligne', other: 'lignes' },
    de: { one: 'Zeile', other: 'Zeilen' },
    it: { one: 'riga', other: 'righe' },
    zh: { one: '行', other: '行' },
  },
};

/** The sentence one count frame states, so the noun can be read without repeating the call. */
function countSentence(key: CountKey, locale: OtherLocale, count: number): string {
  const copy = formCopy(locale);
  switch (key) {
    case 'unanswered':
      return copy.unanswered(count);
    case 'freeformTagsCount':
      return copy.freeformTagsCount(count);
    case 'rowRemoved':
      return copy.rowRemoved(count);
    case 'rankRemoved':
      return copy.rankRemoved('A', count);
    case 'signed':
      return copy.signed(undefined, count);
    case 'cardinality':
      return copy.cardinality('Rows', 'minItems', count, count) ?? '';
  }
}

/** The noun a one/other language selects, read from the registry's own category. */
function expectedNoun(key: CountKey, locale: OtherLocale, count: number): string {
  const forms = NOUN_FORMS[key][locale];
  return cardinalCategory(locale, count) === 'one' ? forms.one : forms.other;
}

const OTHER_LOCALES = ['en', 'es', 'pt', 'fr', 'de', 'it', 'zh'] as const;

const COUNT_KEYS = [
  'unanswered',
  'freeformTagsCount',
  'rowRemoved',
  'rankRemoved',
  'signed',
  'cardinality',
] as const;

describe('every count frame selects the registry category', () => {
  it.each(
    COUNT_KEYS.flatMap((key) =>
      OTHER_LOCALES.flatMap((locale) =>
        COUNT_CASES.filter(
          (count) =>
            (key !== 'rowRemoved' && key !== 'rankRemoved' && key !== 'cardinality') || count !== 0,
        ).map((count) => [key, locale, count] as const),
      ),
    ),
  )('%s in %s at %i states the count and its noun', (key, locale, count) => {
    const sentence = countSentence(key, locale, count);
    expect(sentence).toContain(String(count));
    expect(sentence).toContain(expectedNoun(key, locale, count));
  });

  it.each([
    ['pt', 'unanswered', 0, '0 item', '0 item ainda não foi respondido.'],
    ['fr', 'unanswered', 0, '0 élément', "0 élément n'a pas encore de réponse."],
    ['fr', 'freeformTagsCount', 0, '0 entrée', '0 entrée.'],
  ] as const)('%s puts zero in the one arm of %s', (locale, key, count, noun, sentence) => {
    const read = countSentence(key, locale, count);
    expect(read).toContain(noun);
    expect(read).toBe(sentence);
  });

  it.each([
    ['en', 'Row removed. No rows remain.'],
    ['es', 'Fila eliminada. No quedan filas.'],
    ['pt', 'Linha removida. Nenhuma linha permanece.'],
    ['fr', 'Ligne supprimée. Aucune ligne ne reste.'],
    ['ar', 'تمت إزالة الصف. لم تبقَ صفوف.'],
    ['de', 'Zeile entfernt. Die Liste ist leer.'],
    ['it', 'Riga rimossa. La lista è vuota.'],
    ['ru', 'Строка удалена. Список пуст.'],
    ['zh', '已删除该行，列表为空。'],
  ] as const)('%s states the empty row list outside the plural arms', (locale, sentence) => {
    expect(formCopy(locale).rowRemoved(0)).toBe(sentence);
  });

  it.each([
    ['en', 'A removed. No options remain.'],
    ['es', 'A eliminado. No quedan opciones.'],
    ['pt', 'A removido. Não restam opções.'],
    ['fr', 'A retiré. Aucune option ne reste.'],
    ['ar', 'تمت إزالة A. لم تبقَ خيارات.'],
    ['de', 'A entfernt. Die Reihenfolge ist leer.'],
    ['it', "Rimosso: A. L'ordine è vuoto."],
    ['ru', 'Удалено: A. Список пуст.'],
    ['zh', '已移除A，列表为空。'],
  ] as const)('%s states the empty ranking outside the plural arms', (locale, sentence) => {
    expect(formCopy(locale).rankRemoved('A', 0)).toBe(sentence);
  });

  it.each([
    ['es', 1, '1 fila'],
    ['pt', 1, '1 linha'],
    ['fr', 1, '1 ligne'],
  ] as const)('%s cardinality(1) agrees the limit noun', (locale, count, fragment) => {
    expect(formCopy(locale).cardinality('Rows', 'minItems', 2, count) ?? '').toContain(fragment);
  });

  it.each([
    ['es', 1, '1 campo'],
    ['pt', 1, '1 campo'],
    ['fr', 1, '1 champ'],
  ] as const)('%s signed(1) agrees the field noun', (locale, count, fragment) => {
    expect(formCopy(locale).signed(undefined, count)).toContain(fragment);
  });
});

describe('the whole sentence in the two languages with a full category system', () => {
  it.each([
    ['ar', 0, '0 عناصر لم تُجب بعد.'],
    ['ar', 1, 'عنصر واحد لم يُجب بعد.'],
    ['ar', 2, 'عنصران لم يُجبا بعد.'],
    ['ar', 5, '5 عناصر لم تُجب بعد.'],
    ['ar', 21, '21 عنصرًا لم يُجب بعد.'],
    ['ru', 0, 'Без ответа: 0 пунктов.'],
    ['ru', 1, 'Без ответа: 1 пункт.'],
    ['ru', 2, 'Без ответа: 2 пункта.'],
    ['ru', 5, 'Без ответа: 5 пунктов.'],
    ['ru', 21, 'Без ответа: 21 пункт.'],
  ] as const)('%s unanswered(%i)', (locale, count, sentence) => {
    expect(formCopy(locale).unanswered(count)).toBe(sentence);
  });

  it.each([
    ['ar', 0, '0 إدخالات.'],
    ['ar', 1, 'إدخال واحد.'],
    ['ar', 2, 'إدخالان.'],
    ['ar', 5, '5 إدخالات.'],
    ['ar', 21, '21 إدخالًا.'],
    ['ru', 0, '0 элементов.'],
    ['ru', 1, '1 элемент.'],
    ['ru', 2, '2 элемента.'],
    ['ru', 5, '5 элементов.'],
    ['ru', 21, '21 элемент.'],
  ] as const)('%s freeformTagsCount(%i)', (locale, count, sentence) => {
    expect(formCopy(locale).freeformTagsCount(count)).toBe(sentence);
  });

  it.each([
    ['ar', 0, 'تمت إزالة الصف. لم تبقَ صفوف.'],
    ['ar', 1, 'تمت إزالة الصف. بقي 1 صف.'],
    ['ar', 2, 'تمت إزالة الصف. بقي صفان.'],
    ['ar', 5, 'تمت إزالة الصف. بقي 5 صفوف.'],
    ['ar', 21, 'تمت إزالة الصف. بقي 21 صفًا.'],
    ['ru', 0, 'Строка удалена. Список пуст.'],
    ['ru', 1, 'Строка удалена. Осталась 1 строка.'],
    ['ru', 2, 'Строка удалена. Осталось 2 строки.'],
    ['ru', 5, 'Строка удалена. Осталось 5 строк.'],
    ['ru', 21, 'Строка удалена. Осталась 21 строка.'],
  ] as const)('%s rowRemoved(%i)', (locale, count, sentence) => {
    expect(formCopy(locale).rowRemoved(count)).toBe(sentence);
  });

  it.each([
    ['ar', 0, 'تمت إزالة A. لم تبقَ خيارات.'],
    ['ar', 1, 'تمت إزالة A. بقي خيار واحد.'],
    ['ar', 2, 'تمت إزالة A. بقي خياران.'],
    ['ar', 5, 'تمت إزالة A. بقي 5 خيارات.'],
    ['ar', 21, 'تمت إزالة A. بقي 21 خيارًا.'],
    ['ru', 0, 'Удалено: A. Список пуст.'],
    ['ru', 1, 'Удалено: A. Остался 1 вариант.'],
    ['ru', 2, 'Удалено: A. Осталось 2 варианта.'],
    ['ru', 5, 'Удалено: A. Осталось 5 вариантов.'],
    ['ru', 21, 'Удалено: A. Остался 21 вариант.'],
  ] as const)('%s rankRemoved("A", %i)', (locale, count, sentence) => {
    expect(formCopy(locale).rankRemoved('A', count)).toBe(sentence);
  });

  it.each([
    ['ar', 0, 'موقّع · 0 حقول مغطاة'],
    ['ar', 1, 'موقّع · 1 حقل مغطى'],
    ['ar', 2, 'موقّع · حقلان مغطيان'],
    ['ar', 5, 'موقّع · 5 حقول مغطاة'],
    ['ar', 21, 'موقّع · 21 حقلًا مغطى'],
    ['ru', 0, 'Подписано · охвачено 0 полей'],
    ['ru', 1, 'Подписано · охвачено 1 поле'],
    ['ru', 2, 'Подписано · охвачено 2 поля'],
    ['ru', 5, 'Подписано · охвачено 5 полей'],
    ['ru', 21, 'Подписано · охвачено 21 поле'],
  ] as const)('%s signed(undefined, %i)', (locale, count, sentence) => {
    expect(formCopy(locale).signed(undefined, count)).toBe(sentence);
  });

  it.each([
    ['ar', 1, 'Rows يحتاج إلى 1 صف على الأقل. فيه 1 صف.'],
    ['ar', 2, 'Rows يحتاج إلى صفين على الأقل. فيه صفين.'],
    ['ar', 5, 'Rows يحتاج إلى 5 صفوف على الأقل. فيه 5 صفوف.'],
    ['ar', 21, 'Rows يحتاج إلى 21 صفًا على الأقل. فيه 21 صفًا.'],
    ['ru', 1, 'Rows: нужно не меньше 1 строки. Сейчас в записи 1 строка.'],
    ['ru', 2, 'Rows: нужно не меньше 2 строк. Сейчас в записи 2 строки.'],
    ['ru', 5, 'Rows: нужно не меньше 5 строк. Сейчас в записи 5 строк.'],
    ['ru', 21, 'Rows: нужно не меньше 21 строки. Сейчас в записи 21 строка.'],
  ] as const)('%s cardinality("Rows", "minItems", %i)', (locale, count, sentence) => {
    expect(formCopy(locale).cardinality('Rows', 'minItems', count, count)).toBe(sentence);
  });

  it.each(['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const)(
    '%s states nothing for a minimum of zero',
    (locale) => {
      expect(formCopy(locale).cardinality('Rows', 'minItems', 0, 0)).toBeUndefined();
    },
  );

  it('puts the Arabic row count in the case its clause governs', () => {
    expect(formCopy('ar').rowCount('Rows', 2, 2, 'rows_rule')).toBe(
      'Rows: كان المتوقع صفين من rows_rule؛ السجل يحتوي على صفين.',
    );
  });

  it.each([
    ['minItems', 3, 2, 'Rows يحتاج إلى صفين على الأقل. فيه 3 صفوف.'],
    ['maxItems', 3, 2, 'Rows يسمح بـ صفين كحد أقصى. فيه 3 صفوف.'],
    ['maxItems', 4, 3, 'Rows يسمح بـ 3 صفوف كحد أقصى. فيه 4 صفوف.'],
    ['maxItems', 12, 11, 'Rows يسمح بـ 11 صفًا كحد أقصى. فيه 12 صفًا.'],
  ] as const)(
    'Arabic cardinality states %s with %i rows and a %i limit',
    (bound, count, limit, sentence) => {
      expect(formCopy('ar').cardinality('Rows', bound, count, limit)).toBe(sentence);
    },
  );
});

describe('the chrome row summary', () => {
  const rows = (count: number): readonly Record<string, string>[] =>
    Array.from({ length: count }, () => ({ label: 'attic' }));

  it('states the Arabic dual rather than the plural in the summary', () => {
    expect(formCopy('ar').display(rows(2))).toBe('صفان');
    expect(formCopy('ar').display([{}, {}])).toBe('صفان');
  });

  it('selects the Arabic many and other arms in the summary', () => {
    expect(formCopy('ar').display(rows(11))).toBe('11 صفًا');
    expect(formCopy('ar').display(rows(101))).toBe('101 صف');
  });
});

describe('a byte count and a coordinate in the locale', () => {
  it.each([
    ['en', 'Photo is 5.1 GB; the limit is 5 GB.'],
    ['es', 'Photo pesa 5,1 GB; el límite es 5 GB.'],
    ['pt', 'Photo pesa 5,1 GB; o limite é 5 GB.'],
    ['fr', 'Photo pèse 5,1 Go ; la limite est 5 Go.'],
    ['de', 'Photo: 5,1 GB; das Maximum ist 5 GB.'],
    ['it', 'Photo: 5,1 GB; il massimo è 5 GB.'],
    ['ru', 'Photo: 5,1 ГБ; максимум 5 ГБ.'],
    ['ar', 'Photo حجمه 5.1 غيغابايت؛ الحد الأقصى 5 غيغابايت.'],
    ['zh', 'Photo：5.1 GB，最大为 5 GB。'],
  ] as const)('%s scales a gigabyte count and bound through one unit', (locale, sentence) => {
    expect(
      formCopy(locale).mediaConstraint('Photo', 'maxBytes', 5_000_000_000, 5_100_000_000),
    ).toBe(sentence);
  });

  it.each([
    ['en', '5.1 GB', '1.4 MB', '2 TB'],
    ['es', '5,1 GB', '1,4 MB', '2 TB'],
    ['pt', '5,1 GB', '1,4 MB', '2 TB'],
    ['fr', '5,1 Go', '1,4 Mo', '2 To'],
    ['ar', '5.1 غيغابايت', '1.4 ميغابايت', '2 تيرابايت'],
    ['de', '5,1 GB', '1,4 MB', '2 TB'],
    ['it', '5,1 GB', '1,4 MB', '2 TB'],
    ['ru', '5,1 ГБ', '1,4 МБ', '2 ТБ'],
    ['zh', '5.1 GB', '1.4 MB', '2 TB'],
  ] as const)(
    '%s quotes the same exact size in constraints and capture display',
    (locale, gb, mb, tb) => {
      const cases = [
        [5_100_000_000, 5_000_000_000, gb],
        [1_400_000, 5_000_000, mb],
        [2_000_000_000_000, 1_000_000_000_000, tb],
      ] as const;
      for (const [bytes, limit, expected] of cases) {
        expect(humanSize(bytes, locale)).toBe(expected);
        expect(formCopy(locale).mediaConstraint('Photo', 'maxBytes', limit, bytes)).toContain(
          expected,
        );
      }
    },
  );

  it.each([
    [999_999, '1 MB'],
    [999_999_999, '1 GB'],
    [999_999_999_999, '1 TB'],
  ] as const)('promotes a rounded size across the %i-byte boundary', (bytes, expected) => {
    expect(humanSize(bytes)).toBe(expected);
    expect(formCopy('en').mediaConstraint('Photo', 'maxBytes', bytes - 1, bytes)).toBe(
      `Photo is ${expected}; the limit is ${expected}.`,
    );
  });

  it.each([
    ['en', 'Photo is 12.5 MB; the limit is 5 MB.'],
    ['es', 'Photo pesa 12,5 MB; el límite es 5 MB.'],
    ['pt', 'Photo pesa 12,5 MB; o limite é 5 MB.'],
    ['fr', 'Photo pèse 12,5 Mo ; la limite est 5 Mo.'],
    ['de', 'Photo: 12,5 MB; das Maximum ist 5 MB.'],
    ['it', 'Photo: 12,5 MB; il massimo è 5 MB.'],
    ['ru', 'Photo: 12,5 МБ; максимум 5 МБ.'],
    ['ar', 'Photo حجمه 12.5 ميغابايت؛ الحد الأقصى 5 ميغابايت.'],
    ['zh', 'Photo：12.5 MB，最大为 5 MB。'],
  ] as const)('%s writes the locale decimal mark and unit in a byte count', (locale, sentence) => {
    expect(formCopy(locale).mediaConstraint('Photo', 'maxBytes', 5_000_000, 12_500_000)).toBe(
      sentence,
    );
  });

  it.each([
    ['en', '9 B', '512 KB'],
    ['fr', '9 o', '512 ko'],
    ['ru', '9 Б', '512 КБ'],
    ['ar', '9 بايت', '512 كيلوبايت'],
    ['zh', '9 字节', '512 KB'],
  ] as const)('%s localizes byte and kilobyte units', (locale, bytesPart, kilobytesPart) => {
    const sentence = formCopy(locale).mediaConstraint('Photo', 'minBytes', 512_000, 9);
    expect(sentence).toContain(bytesPart);
    expect(sentence).toContain(kilobytesPart);
  });

  it.each([
    ['en', '-33.8688, 151.2093 ±12.5 m'],
    ['de', '-33.8688, 151.2093 ±12,5 m'],
    ['ar', '-33.8688، 151.2093 ±12.5 م'],
    ['ru', '-33.8688, 151.2093 ±12,5 м'],
    ['zh', '-33.8688、151.2093 ±12.5 米'],
  ] as const)(
    '%s formats a fractional coordinate accuracy in its own marks',
    (locale, sentence) => {
      expect(
        formCopy(locale).display({
          latitude: '-33.8688',
          longitude: '151.2093',
          accuracy: '12.5',
        }),
      ).toBe(sentence);
    },
  );

  it.each([
    ['en', '-33.8688, 151.2093 ±12 m'],
    ['ar', '-33.8688، 151.2093 ±12 م'],
    ['ru', '-33.8688, 151.2093 ±12 м'],
    ['zh', '-33.8688、151.2093 ±12 米'],
  ] as const)('%s joins and units a coordinate in its own marks', (locale, sentence) => {
    expect(
      formCopy(locale).display({
        latitude: '-33.8688',
        longitude: '151.2093',
        accuracy: '12',
      }),
    ).toBe(sentence);
  });
});

describe('a civil date in the display port', () => {
  it.each([
    ['en', '1 September 2026'],
    ['de', '1. September 2026'],
    ['ar', '1 سبتمبر 2026'],
    ['zh', '2026年9月1日'],
  ] as const)('%s spells an exact civil date', (locale, sentence) => {
    expect(formCopy(locale).display('2026-09-01')).toBe(sentence);
  });

  it('leaves text that merely contains a date to the canonical renderer', () => {
    expect(formCopy('en').display('Due 2026-09-01')).toBeUndefined();
    expect(formCopy('en').display('2026-09-01 ')).toBeUndefined();
    expect(formCopy('en').display('2026-02-30')).toBeUndefined();
  });
});

describe('list separators in the display port', () => {
  it('joins an Arabic address with the Arabic comma', () => {
    expect(
      formCopy('ar').display({
        line1: '1 Main St',
        city: 'Doha',
        postalCode: '12345',
        country: 'QA',
      }),
    ).toBe('1 Main St، Doha، 12345، قطر');
  });

  it('joins an Arabic scalar list with the Arabic comma', () => {
    expect(formCopy('ar').display(['one', 'two'])).toBe('one، two');
  });

  it('joins a Chinese address with the ideographic comma', () => {
    expect(
      formCopy('zh').display({
        line1: '中山路 1 号',
        city: '北京',
        postalCode: '100000',
        country: 'CN',
      }),
    ).toBe('中山路 1 号、北京、100000、中国');
  });

  it('joins a Chinese scalar list with the ideographic comma', () => {
    expect(formCopy('zh').display(['one', 'two'])).toBe('one、two');
  });
});

describe('an address with no postal code in the display port', () => {
  // A country that issues no postal codes states an address without one: the optional member
  // leaves no empty segment and no dangling separator, in the postal order every locale keeps.
  it.each([
    ['en', '1 Main St, Springfield, United States'],
    ['es', '1 Main St, Springfield, Estados Unidos'],
    ['pt', '1 Main St, Springfield, Estados Unidos'],
    ['fr', '1 Main St, Springfield, États-Unis'],
    ['ar', '1 Main St، Springfield، الولايات المتحدة'],
    ['de', '1 Main St, Springfield, Vereinigte Staaten'],
    ['it', '1 Main St, Springfield, Stati Uniti'],
    ['ru', '1 Main St, Springfield, Соединенные Штаты'],
    ['zh', '1 Main St、Springfield、美国'],
  ] as const)('%s formats the address cleanly without one', (locale, sentence) => {
    expect(
      formCopy(locale).display({ line1: '1 Main St', city: 'Springfield', country: 'US' }),
    ).toBe(sentence);
  });

  it('refuses a postal code that is present but not text', () => {
    expect(
      formCopy('en').display({
        line1: '1 Main St',
        city: 'Doha',
        postalCode: 12345,
        country: 'QA',
      }),
    ).toBeUndefined();
  });
});
