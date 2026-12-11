import { assertNever } from '@azx-pbc/axiom-runtime';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import { bufferCopy } from './buffer.js';
import { DURATION_UNIT_LABELS } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import { countForm } from './plural.js';
import { SIGNED_COPY } from './signature.js';

/** The Russian sentences this catalogue shares with every renderer. */
export const ru: SharedFormCopy = {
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
  signed: SIGNED_COPY.ru,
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
  durationUnit: (unit) => DURATION_UNIT_LABELS.ru[unit],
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
  buffer: (reason, params) => bufferCopy('ru', reason, params),
  emptyOptions: () => 'Варианты не предлагаются.',
  noMatches: () => 'Ни один вариант не соответствует этому поиску.',
};
