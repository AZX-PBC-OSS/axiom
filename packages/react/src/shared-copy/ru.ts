import { assertNever } from '@azx-pbc/axiom-runtime';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import type { BufferWords } from './buffer.js';
import type { DurationUnitLabels } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import type {
  MediaConstraint,
  MediaConstraintFormatters,
  MediaSentences,
} from './media-constraint-core.js';
import { bindMediaConstraint } from './media-constraint-core.js';
import { countForm } from './plural.js';
import { signedTimeTextWithOrder } from './signature-core.js';

// The three `buffer.decimal.*` sentences name a separator without seeing the parser. Russian
// writes a comma; if the field accepts only a full stop, this wording misleads.
/** The Russian words for one refused buffered entry. */
const BUFFER_WORDS = Object.freeze<BufferWords>({
  'buffer.decimal.one_point': () => 'Используйте один десятичный разделитель.',
  'buffer.decimal.digits': () => 'Используйте только цифры, минус в начале необязателен.',
  'buffer.decimal.fraction_digits': () => 'После десятичного разделителя нужны цифры.',
  'buffer.decimal.not_canonical': () =>
    'Это число нельзя сохранить точно в том виде, в каком оно введено.',
  'buffer.integer.digits': () => 'Используйте только цифры без дробной части.',
  'buffer.integer.no_point': () => 'В целом числе нет десятичного разделителя.',
  'buffer.integer.not_safe': () => 'Это целое число слишком велико для надёжного сохранения.',
  'buffer.money.not_amount': () => 'Укажите сумму.',
  'buffer.money.scale_exceeded': (params) => {
    const scale = Number(params?.['scale'] ?? 0);
    return countForm('ru', scale, {
      one: `Используйте не более ${String(scale)} знака после запятой.`,
      few: `Используйте не более ${String(scale)} знаков после запятой.`,
      many: `Используйте не более ${String(scale)} знаков после запятой.`,
      other: `Используйте не более ${String(scale)} знаков после запятой.`,
    });
  },
  'buffer.quantity.scale_exceeded': (params) => {
    const scale = Number(params?.['scale'] ?? 0);
    return countForm('ru', scale, {
      one: `Используйте не более ${String(scale)} знака после запятой для количества.`,
      few: `Используйте не более ${String(scale)} знаков после запятой для количества.`,
      many: `Используйте не более ${String(scale)} знаков после запятой для количества.`,
      other: `Используйте не более ${String(scale)} знаков после запятой для количества.`,
    });
  },
  'buffer.percentage.digits': () =>
    'Для процента используйте только целые цифры, минус в начале необязателен.',
  'buffer.percentage.no_point': () => 'У процента нет десятичного разделителя.',
  'buffer.percentage.not_safe': () => 'Этот процент слишком велик для надёжного сохранения.',
  'buffer.integer.minimum': (params) => `Введите ${String(params?.['minimum'] ?? 0)} или больше.`,
  'buffer.integer.maximum': (params) => `Введите ${String(params?.['maximum'] ?? 0)} или меньше.`,
  'buffer.integer.range': (params) =>
    `Введите от ${String(params?.['minimum'] ?? 0)} до ${String(params?.['maximum'] ?? 0)}.`,
  // `шаг` alone is the wizard step in this catalogue (`Шаги`, `Шаг 1 из 3`), so the numeric
  // increment names itself: `приращения`.
  'buffer.integer.step': (params) =>
    `Заданный шаг приращения: ${String(params?.['step'] ?? 1)}; введите ответ.`,
  'buffer.phone.e164': () => 'Укажите международный номер, например +14155550123.',
  'buffer.date.nonexistent_day': () => 'Такого дня не существует.',
  'buffer.date.format': () => 'Используйте формат ГГГГ-ММ-ДД.',
});

/** The Russian unit name a duration control shows beside its entry. */
const DURATION_UNIT_LABELS = Object.freeze<DurationUnitLabels>({
  hours: 'часы',
  minutes: 'минуты',
  seconds: 'секунды',
});

/** The Russian frames a media constraint sentence is written in. */
const MEDIA_SENTENCES = Object.freeze<MediaSentences>({
  accepted: (label, admitted, fileType) =>
    `${label} принимает ${admitted}. Этот файл: ${fileType}.`,
  bytes: (label, member, size, bound) =>
    member === 'minBytes'
      ? `${label}: ${size}; минимум ${bound}.`
      : `${label}: ${size}; максимум ${bound}.`,
});

/**
 * A captured instant as the short civil reading a Russian signature line states:
 * `02.09.2026 11:00 UTC`.
 */
export function signedTimeText(iso: string): string {
  return signedTimeTextWithOrder(iso, 'day-dot');
}

/** The Russian media constraint sentence, bound to a renderer's byte and media-type tables. */
export function createMediaConstraint(formatters: MediaConstraintFormatters): MediaConstraint {
  return bindMediaConstraint('ru', MEDIA_SENTENCES, formatters);
}

/** The Russian sentences, frozen where they are written. */
const SHARED_COPY: SharedFormCopy = Object.freeze<SharedFormCopy>({
  required: (label, rowName) =>
    rowName === undefined
      ? `${label}: обязательное поле`
      : `${label} в строке ${rowName}: обязательное поле`,
  cardinality: (label, bound, count, limit) => {
    // Минимум ноль нарушить нельзя, поэтому предложения нет.
    if (bound === 'minItems' && limit === 0) return undefined;
    const limitNoun = countForm('ru', limit, {
      one: 'строки',
      few: 'строк',
      many: 'строк',
      other: 'строк',
    });
    const countNoun = countForm('ru', count, {
      one: 'строка',
      few: 'строки',
      many: 'строк',
      other: 'строк',
    });
    return bound === 'minItems'
      ? `${label}: нужно не меньше ${String(limit)} ${limitNoun}. Сейчас в записи ${String(count)} ${countNoun}.`
      : `${label}: допускается не больше ${String(limit)} ${limitNoun}. Сейчас в записи ${String(count)} ${countNoun}.`;
  },
  invalidValue: (label) => `${label}: такое значение больше не предлагается`,
  unavailableOption: (label) => `${label}: этот вариант нельзя выбрать в этой записи`,
  undeterminedOption: (label, optionLabel, cause) =>
    cause === 'deferred'
      ? `Не удалось проверить, доступен ли ${optionLabel} для ${label}. Сервер ещё не ответил.`
      : `Не удалось проверить, доступен ли ${optionLabel} для ${label}. Здесь проверку выполнить нельзя.`,
  withheldMessage: () => 'Это значение не соответствует ограниченному требованию.',
  deferredValue: () => 'Отложено: сервер не передал это значение, поэтому здесь ответа нет.',
  notEditable: (label, access) => {
    switch (access) {
      case 'masked':
        return `${label}: значение скрыто от вас`;
      case 'hidden':
        return `${label}: значение не отображается`;
      case 'write_only':
        return `${label}: значение можно ввести, но нельзя прочитать`;
      case 'read_only':
      case 'read_write':
        return `${label}: изменить нельзя`;
      default:
        return assertNever(access);
    }
  },
  rowKey: (label, rowName) =>
    rowName === undefined
      ? `${label}: две строки используют один ключ. Измените одну, чтобы строки различались.`
      : `${label}: другая строка уже использует ${rowName}. Выберите другой.`,
  notAnswered: (label, rowName) =>
    rowName === undefined
      ? `${label}: ответа пока нет.`
      : `${label} в строке ${rowName}: ответа пока нет.`,
  rowAdded: (position, total) => `Добавлена строка ${String(position)} из ${String(total)}.`,
  requiredMarker: () => 'обязательно',
  signed: (at, covered) => {
    const parts = ['Подписано'];
    if (at !== undefined) parts.push(signedTimeText(at));
    if (covered !== undefined) {
      parts.push(
        countForm('ru', covered, {
          one: `охвачено ${String(covered)} поле`,
          few: `охвачено ${String(covered)} поля`,
          many: `охвачено ${String(covered)} полей`,
          other: `охвачено ${String(covered)} полей`,
        }),
      );
    }
    return parts.join(' · ');
  },
  rowCount: (label, expected, actual, source, reason, ceiling) => {
    // A count of one needs the feminine singular verb and noun; every other category takes
    // `ожидалось` and the counting form the registry selected, so `21 строка` and `22 строки`
    // agree the way the language does rather than the way English would.
    const one = cardinalCategory('ru', expected) === 'one';
    const noun = countForm('ru', expected, {
      one: 'строка',
      few: 'строки',
      many: 'строк',
      other: 'строк',
    });
    const verb = one ? 'ожидалась' : 'ожидалось';
    const actualNoun = countForm('ru', actual, {
      one: 'строка',
      few: 'строки',
      many: 'строк',
      other: 'строк',
    });
    return reason === undefined
      ? `${label}: по выражению ${source} ${verb} ${String(expected)} ${noun}, в записи ${String(actual)} ${actualNoun}.`
      : reason === 'ceiling'
        ? `${label}: число строк по выражению ${source} больше предела ${String(ceiling ?? expected)}.`
        : `${label}: число строк по выражению ${source} не является целым числом.`;
  },
  captureSignature: (label) => `Подписать: ${label}`,
  captureFailed: () => 'Подпись не получена.',
  signerFailed: () => 'Поле подписи перестало отвечать.',
  signatureUnavailable: (label) => `Подписать ${label} на этом устройстве нельзя.`,
  attachMedia: () => 'Прикрепить файл',
  removeMedia: (name) => `Удалить: ${name}`,
  mediaFailed: () => 'Файл не прикреплён.',
  scanBarcode: (label) => `Сканировать штрихкод для ${label}`,
  barcodeScanning: () => 'Сканирование штрихкода…',
  barcodeFailed: () => 'Не удалось отсканировать штрихкод. Введите код вручную.',
  formRenderError: () => 'Не удалось показать эту форму. Введённые ответы сохранены.',
  sectionToggle: (title, expanded) =>
    title === undefined
      ? expanded
        ? 'Свернуть раздел'
        : 'Развернуть раздел'
      : expanded
        ? `${title}: свернуть`
        : `${title}: развернуть`,
  stepsLabel: () => 'Шаги',
  stepAnnouncement: (position, total, title) =>
    `Шаг ${String(position)} из ${String(total)}: ${title}`,
  stepStateCurrent: () => 'текущая страница',
  stepStateComplete: () => 'завершена',
  stepStateUnvisited: () => 'ещё не открыта',
  stepStateBlocked: (count) =>
    countForm('ru', count, {
      one: `Исправить: ${String(count)}`,
      few: `Исправить: ${String(count)}`,
      many: `Исправить: ${String(count)}`,
      other: `Исправить: ${String(count)}`,
    }),
  rowsEmpty: () => 'Строк нет.',
  nestedListRefused: () =>
    'В этом списке есть строки внутри строк, а эта версия пока не умеет их показывать. Перенесите внутренний список на верхний уровень формы.',
  rowRemoved: (count) =>
    count === 0
      ? 'Строка удалена. Список пуст.'
      : countForm('ru', count, {
          one: `Строка удалена. Осталась ${String(count)} строка.`,
          few: `Строка удалена. Осталось ${String(count)} строки.`,
          many: `Строка удалена. Осталось ${String(count)} строк.`,
          other: `Строка удалена. Осталось ${String(count)} строк.`,
        }),
  rowAtPosition: (position) => `на позиции ${String(position)}`,
  addRow: () => 'Добавить строку',
  removeRow: (name) => `Удалить строку: ${name}`,
  rowRemoveFailed: () => 'Строка не удалена.',
  rowAddFailed: () => 'Строка не добавлена.',
  rowRefused: () => 'запись отклонила изменение',
  loadingOptions: () => 'Загружаем варианты…',
  optionsFailed: () => 'Варианты не загрузились.',
  loadMoreOptions: () => 'Загрузить ещё варианты',
  rankMoveUp: (label) => `Переместить выше: ${label}`,
  rankMoveDown: (label) => `Переместить ниже: ${label}`,
  rankRemove: (label) => `Удалить: ${label}`,
  rankMoved: (label, position, total) =>
    `${label}: теперь на позиции ${String(position)} из ${String(total)}.`,
  integerStep: (label, direction) =>
    direction === 'increase' ? `Увеличить: ${label}` : `Уменьшить: ${label}`,
  durationUnit: (unit) => DURATION_UNIT_LABELS[unit],
  addressLine1: () => 'Строка адреса 1',
  addressLine2: () => 'Строка адреса 2',
  addressCity: () => 'Город',
  addressRegion: () => 'Регион / область',
  addressPostalCode: () => 'Почтовый индекс',
  addressCountry: () => 'Страна',
  coordinateLatitude: () => 'Широта',
  coordinateLongitude: () => 'Долгота',
  coordinateRange: (low, high) => `От ${low} до ${high}`,
  coordinateOutOfRange: (member, low, high) =>
    `${member}: значение должно быть от ${low} до ${high}.`,
  coordinateNotDecimal: (member) => `${member}: укажите десятичное число, например -33.8688.`,
  positionCapture: (label) => `Использовать моё местоположение: ${label}`,
  positionRequesting: () => 'Запрашиваем местоположение…',
  positionIdleHint: () => 'Используйте текущее местоположение или укажите координаты ниже.',
  positionManualHint: () => 'Укажите координаты ниже.',
  positionDenied: () => 'Доступ к местоположению запрещён. Укажите координаты ниже.',
  positionUnavailable: () =>
    'Это устройство не может определить местоположение. Укажите координаты ниже.',
  positionTimedOut: () => 'Время ожидания местоположения истекло. Укажите координаты ниже.',
  positionFailed: () => 'Не удалось получить местоположение.',
  positionInvalidReading: () =>
    'Устройство вернуло координаты вне допустимого диапазона. Укажите координаты ниже.',
  buffer: (reason, params) => BUFFER_WORDS[reason](params),
  emptyOptions: () => 'Варианты не предлагаются.',
  noMatches: () => 'Ни один вариант не соответствует этому поиску.',
});

/** The Russian sentences this catalogue shares with every renderer, as one frozen singleton. */
export function sharedFormCopy(): SharedFormCopy {
  return SHARED_COPY;
}
