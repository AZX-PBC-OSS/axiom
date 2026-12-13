/**
 * `@azx-pbc/axiom-native/copy/ru`: the Russian catalogue, one language and no sibling.
 *
 * A host that already knows its language imports this door rather than the aggregate
 * `@azx-pbc/axiom-native/copy`, so its Metro bundle instantiates one language's sentences and
 * one catalogue engine, not nine. `hostCopy()` returns the aggregate door's own object for this
 * language, so a form that reads both gets one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { createMediaConstraint, sharedFormCopy } from '@azx-pbc/axiom-react/copy/ru';
import type { MediaConstraintFormatters } from '@azx-pbc/axiom-react/copy/ru';
import { createLocaleHostCopy, projectShippedHostCopy } from './core.js';
import type { HostCopy, LocaleHostCopySpec, OwnedHostCopy } from './core.js';
import { bytesText, draftTimestampText } from './display.js';
import type { DateWords, DisplayWords } from './display.js';
import { mediaTypeNameIn, mediaTypePluralIn } from './media.js';
import type { MediaWords } from './media.js';

export type { BufferParams, ExtraBufferReason, HostCopy, HostCopyLocale } from './core.js';

/** The words Russian answers a boolean with. */
const YES_NO: { readonly yes: string; readonly no: string } = { yes: 'да', no: 'нет' };

/** What separates the members of a list in Russian. */
const LIST_SEPARATOR: string = ', ';

/** The marks Russian prints between digits, and when it starts grouping. */
const NUMERIC: DisplayWords['numeric'] = {
  group: '\u00A0',
  decimal: ',',
  minimumGroupingDigits: 1,
};

/** The month names Russian reads, January first. */
const MONTHS: readonly string[] = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

/** What Russian places between a date and the clock that follows it. */
const INSTANT_GLUE: string = ', ';

/** The unit names Russian reads for a duration. */
const DURATION_FORMS: DisplayWords['durationUnits'] = Object.freeze({
  hours: { one: 'час', few: 'часа', many: 'часов', other: 'часов' },
  minutes: { one: 'минута', few: 'минуты', many: 'минут', other: 'минут' },
  seconds: { one: 'секунда', few: 'секунды', many: 'секунд', other: 'секунд' },
});

/** The noun a list of unspellable records is counted with. */
const ROW_NOUNS: DisplayWords['rowNouns'] = {
  one: 'строка',
  few: 'строки',
  many: 'строк',
  other: 'строк',
};

/** Where Russian places a currency mark beside the amount. */
const MONEY: DisplayWords['money'] = { side: 'after', gap: '\u00A0' };

/** The metre symbol beside a coordinate accuracy radius. */
const METRE: string = 'м';

/** The byte-size unit symbols Russian prints. */
const BYTE_UNITS: DisplayWords['byteUnits'] = Object.freeze({
  b: 'Б',
  scaled: ['КБ', 'МБ', 'ГБ', 'ТБ'] as const,
});

/** How Russian writes a civil date, and the glue before a clock. */
const DATE: DateWords = {
  kind: 'named',
  months: MONTHS,
  style: 'day-month-year',
  dateTimeGlue: INSTANT_GLUE,
};

/** The media nouns Russian names a file with. */
const MEDIA_NOUNS: MediaWords['nouns'] = {
  image: 'изображение',
  audio: 'аудиофайл',
  video: 'видео',
  file: 'файл',
};

/** The plural of each media noun. */
const MEDIA_PLURALS: MediaWords['plurals'] = {
  image: 'изображения',
  audio: 'аудиофайлы',
  video: 'видеофайлы',
  file: 'файлы',
};

/** What Russian calls a type this field does not take. */
const UNKNOWN_TYPE: { readonly one: string; readonly many: string } = {
  one: 'тип, который это поле не принимает',
  many: 'другие типы файлов',
};

/** How Russian frames a media type in a sentence. */
const MEDIA: MediaWords = {
  nouns: MEDIA_NOUNS,
  plurals: MEDIA_PLURALS,
  unknownType: UNKNOWN_TYPE.one,
  unknownTypes: UNKNOWN_TYPE.many,
  separator: ' или ',
  grammar: { kind: 'noun-first' },
};

/** The Russian value vocabulary the display port and the media constraint sentence read. */
const DISPLAY: DisplayWords = {
  yes: YES_NO.yes,
  no: YES_NO.no,
  listSeparator: LIST_SEPARATOR,
  numeric: NUMERIC,
  date: DATE,
  durationUnits: DURATION_FORMS,
  rowNouns: ROW_NOUNS,
  money: MONEY,
  metreSymbol: METRE,
  byteUnits: BYTE_UNITS,
};

/** The sentences only this renderer states, in Russian. */
const OWNED: OwnedHostCopy = {
  optionsNeedDependencies: (labels) =>
    labels.length === 0
      ? 'Сначала заполните необходимые предыдущие поля, чтобы увидеть варианты.'
      : `Сначала заполните ${labels.join(LIST_SEPARATOR)}, чтобы увидеть варианты.`,
  screenUnavailable: (screenId) => `Эту форму нельзя отправить (${screenId}).`,
  positionClear: (label) => `Очистить: ${label}`,
  searchOptions: (label) => `Поиск: ${label}`,
  stepPrevious: () => 'Назад',
  stepNext: () => 'Далее',
  timeFormat: () => 'Используйте формат ЧЧ:ММ или ЧЧ:ММ:СС.',
  instantFormat: () => 'Используйте формат ГГГГ-ММ-ДДTЧЧ:мм:сс.сссZ.',
  cacheLoading: () => 'Открываем сохранённую форму…',
  cacheOpenFailed: () => 'Эту форму нельзя открыть из локального хранилища.',
  cacheOpenFailedDetail: () =>
    'Не удалось прочитать сохранённую копию. Повторите попытку и проверьте наличие обновлений, если ошибка останется.',
  cacheReopenFailed: () =>
    'Не удалось снова открыть локальное хранилище. Ваши ответы остаются на этом экране.',
  cacheOffline: () => 'Эту форму нельзя открыть без сети.',
  cacheRetry: () => 'Повторить',
  cacheSubmit: () => 'Отправить',
  cacheSubmitWriteFailed: () =>
    'Локальное хранилище отказало в записи. Ваши ответы остаются на этом экране, поэтому повторите попытку.',
  cacheSubmitInvalid: () =>
    'Форму не удалось отправить. Проверьте отмеченные поля и повторите попытку.',
  cacheSavedQueued: () => 'Сохранено на этом устройстве. Отправим, когда появится связь.',
  cacheSavedExisting: () =>
    'Это уже было сохранено на этом устройстве. Отправим, когда появится связь.',
  cacheDraftTitle: () => 'Продолжить сохранённые ответы?',
  cacheDraftBody: (updatedAt) =>
    `У вас есть сохранённые ответы от ${draftTimestampText(updatedAt, DATE)}. Их можно продолжить или начать заново.`,
  cacheDraftResume: () => 'Продолжить сохранённые ответы',
  cacheDraftDiscard: () => 'Начать заново',
  cacheDraftDiscardFailed: () =>
    'Не удалось удалить сохранённые ответы. Они остаются на этом устройстве, поэтому повторите попытку.',
  cacheDraftReadFailed: () =>
    'Не удалось прочитать сохранённые ответы. На этом устройстве ничего не заменено, поэтому повторите попытку.',
  cacheRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_hash':
        return 'Сохранённая форма не совпадает с ожидаемой копией. Проверьте наличие обновлений и повторите попытку.';
      case 'no_record_date':
        return 'Этой форме нужна дата записи, чтобы открыться без сети. Откройте её с указанной датой.';
      case 'table_digest_missing':
        return 'Таблицу, которая нужна этой форме, нельзя проверить на этом устройстве. Проверьте наличие обновлений и повторите попытку.';
      case 'table_digest_mismatch':
        return 'Сохранённая таблица не совпадает с формой, которая её использует. Проверьте наличие обновлений и повторите попытку.';
      case 'table_missing':
        return 'Таблица, которая нужна этой форме, ещё не сохранена на этом устройстве. Проверьте наличие обновлений и повторите попытку.';
      case 'table_stale':
        return 'Сохранённая таблица устарела для этой записи. Проверьте наличие обновлений и повторите попытку.';
    }
  },
  cachePublishRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_digest_mismatch':
        return 'Сохранённая форма не совпадает с ожидаемой копией, поэтому не установлена. Проверьте наличие обновлений и повторите попытку.';
      case 'artifact_conflict':
        return 'Другая копия этой формы уже сохранена на этом устройстве. Проверьте наличие обновлений и повторите попытку.';
      case 'dataset_digest_mismatch':
        return 'Таблица не совпадает с формой, которая её использует, поэтому ничего не установлено. Проверьте наличие обновлений и повторите попытку.';
      case 'dataset_conflict':
        return 'Другая копия таблицы уже сохранена на этом устройстве. Проверьте наличие обновлений и повторите попытку.';
      case 'dataset_unpinned':
        return 'Обновление содержит таблицу, которую эта форма не использует, поэтому ничего не установлено. Проверьте наличие обновлений и повторите попытку.';
    }
  },
};

/**
 * The byte and type tables this catalogue's media constraint sentence is bound to.
 *
 * Every formatter answers in this file's language, which is the only one its sentence states.
 */
const MEDIA_FORMATTERS: MediaConstraintFormatters = {
  formatBytes: (bytes) => bytesText(bytes, NUMERIC, BYTE_UNITS),
  mediaTypeName: (_locale, mediaType) => mediaTypeNameIn(MEDIA, mediaType),
  mediaTypePlural: (_locale, mediaType) => mediaTypePluralIn(MEDIA, mediaType),
  mediaTypeSeparator: () => MEDIA.separator,
};

/** Everything the Russian catalogue is composed from. */
const SPEC: LocaleHostCopySpec = {
  locale: 'ru',
  shared: sharedFormCopy(),
  mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
  owned: OWNED,
  display: DISPLAY,
  media: MEDIA,
};

/** The Russian catalogue, composed once from this file's words. */
const SHIPPED: HostCopy = createLocaleHostCopy(SPEC);

/**
 * The Russian catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function hostCopy(projectTimeslot?: TimeslotClockProjector): HostCopy {
  return projectTimeslot === undefined ? SHIPPED : projectShippedHostCopy(SHIPPED, projectTimeslot);
}
