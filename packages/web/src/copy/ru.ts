/**
 * `@azx-pbc/axiom-web/copy/ru`: the Russian catalogue, and its own country-name table.
 *
 * A single-locale host imports this door rather than the aggregate `@azx-pbc/axiom-web/copy`,
 * so its bundle carries one language's sentences, one calendar table and one region table.
 * `formCopy()` is the aggregate door's own catalogue for Russian, so a form that reads both
 * states one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import {
  createMediaConstraint,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy/ru';
import { countForm } from '@azx-pbc/axiom-react/copy/mechanics';
import { ru } from 'date-fns/locale/ru';
import { COUNTRY_NAMES } from '../format/country-names/ru.js';
import type { CountryNames } from '../format/country-names/types.js';
import {
  createLocaleFormCopy,
  MEDIA_FORMATTERS,
  NO_COUNTRY_NAMES,
  projectShippedFormCopy,
} from './core.js';
import type { FormCopy, FormCopyOptions, LocaleFormCopySpec, OwnedFormCopy } from './core.js';

export type { FormCopy, FormCopyOptions, HostCopy } from './core.js';

/** The sentences only this renderer states, in Russian. */
const OWNED: OwnedFormCopy = {
  invalidSelection: () => 'Выбранное значение больше не предлагается',
  withheldValue: () => 'Значение не передано.',
  unanswered: (count) =>
    countForm('ru', count, {
      one: `Без ответа: ${String(count)} пункт.`,
      few: `Без ответа: ${String(count)} пункта.`,
      many: `Без ответа: ${String(count)} пунктов.`,
      other: `Без ответа: ${String(count)} пунктов.`,
    }),
  summaryHeading: () => 'Проверьте форму',
  mediaTooLarge: (size, limit) => `Размер файла: ${size}; предел: ${limit}.`,
  mediaServerRefused: () => 'Сервер отклонил этот файл.',
  rowHeading: (position, key) =>
    key === '' ? `Строка ${String(position)}` : `Строка ${String(position)}: ${key}`,
  writeRefused: () => 'Изменение отклонено, значение осталось прежним.',
  rankAdd: () => 'Добавить вариант…',
  rankEmpty: () => 'Выберите вариант для упорядочивания.',
  rankAddTo: (label) => `${label}: добавить вариант`,
  rankRemoved: (label, remaining) =>
    remaining === 0
      ? `Удалено: ${label}. Список пуст.`
      : countForm('ru', remaining, {
          one: `Удалено: ${label}. Остался ${String(remaining)} вариант.`,
          few: `Удалено: ${label}. Осталось ${String(remaining)} варианта.`,
          many: `Удалено: ${label}. Осталось ${String(remaining)} вариантов.`,
          other: `Удалено: ${label}. Осталось ${String(remaining)} вариантов.`,
        }),
  quantityAmount: (label) => `${label}: количество`,
  quantityUnit: (label) => `${label}: единица`,
  quantityStep: (label, direction) =>
    direction === 'increase' ? `Увеличить на единицу: ${label}` : `Уменьшить на единицу: ${label}`,
  percentageSign: () => '%',
  addressCountryPlaceholder: () => 'Выберите страну…',
  memberScope: (label) => `в поле «${label}»`,
  positionAccuracyLabel: () => 'Точность',
  positionCapturedAtLabel: () => 'Получено',
  positionCapturedAt: (iso) => signedTimeText(iso),
  selectPlaceholder: () => 'Выберите вариант…',
  freeformTagsHint: () => 'Разделяйте элементы запятыми.',
  freeformTagsCount: (count) =>
    countForm('ru', count, {
      one: `${String(count)} элемент.`,
      few: `${String(count)} элемента.`,
      many: `${String(count)} элементов.`,
      other: `${String(count)} элементов.`,
    }),
  deprecatedSuffix: () => ' (устарело)',
  comboboxHint: () =>
    'Введите текст, чтобы сузить список, затем нажмите Enter, чтобы выбрать выделенный вариант.',
};

/** The parts of a Russian catalogue, with the region table the caller states. */
function spec(countryNames: CountryNames): LocaleFormCopySpec {
  return {
    locale: 'ru',
    calendar: ru,
    shared: sharedFormCopy(),
    mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
    owned: OWNED,
    countryNames,
  };
}

/** The address-complete Russian catalogue, built once. */
let SHIPPED: FormCopy | undefined;

/**
 * The Russian catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function formCopy(projectTimeslot?: TimeslotClockProjector): FormCopy {
  SHIPPED ??= createLocaleFormCopy(spec(COUNTRY_NAMES));
  return projectTimeslot === undefined ? SHIPPED : projectShippedFormCopy(SHIPPED, projectTimeslot);
}

/**
 * A fresh Russian catalogue, with the host's region table when it states one.
 *
 * A host-composed catalogue is still recognised as a shipped one, so `useFormCopy` projects it
 * onto the provider's display clock instead of leaving its timeslots unformatted.
 */
export function createFormCopy(options?: FormCopyOptions): FormCopy {
  return createLocaleFormCopy(spec(options?.countryNames ?? NO_COUNTRY_NAMES));
}

export { COUNTRY_NAMES as countryNames };
