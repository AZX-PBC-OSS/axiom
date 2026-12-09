import { createContext, useContext } from 'react';
import type { Context } from 'react';
import { renderValueText, useTimeslotClockProjector } from '@azx-pbc/axiom-react';
import type {
  BufferRefusalReason,
  TimeslotClockProjection,
  TimeslotClockProjector,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import {
  DECIMAL_TEXT_PATTERN,
  INSTANT_PATTERN,
  MEDIA_EXTENSION_TYPES,
  assertNever,
  isDurationUnit,
  isRecord,
  tryParsePlainDate,
} from '@azx-pbc/axiom-runtime';
import type { DurationUnit, FieldAccess, Primitive } from '@azx-pbc/axiom-runtime';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import type { PluralCategory } from '@azx-pbc/axiom-runtime/messages';
import type { OfflineRefusal, PublishRefusal } from '@azx-pbc/axiom-runtime/cache';
import { hostCopyLocale } from './locale.js';
import type { HostCopyLocale } from './locale.js';
import { isTimeslotRecord, isValidTimeslotRecord } from './timeslot.js';

/**
 * The host's copy for the failures an artifact states no message key for.
 *
 * The runtime and the bindings deliberately invent no i18n key for `required`, `invalid-value`,
 * `access` or a refused screen, because an artifact that never declared one cannot be given one
 * here. A host must therefore supply the words — and must supply them *per locale*, or a Spanish
 * form shows a Spanish label inside an English sentence. This module is that host: one small
 * catalogue for the nine locales the shipped copy carries, and an English default for a locale it
 * has not been given.
 *
 * The sentences the reference renderer also paints are **its** words, not this example's:
 * `required`, `cardinality`, `mediaConstraint`, `rowCount`, `invalidValue`, `unavailableOption`,
 * `emptyOptions`, `noMatches`, `undeterminedOption`, `loadMoreOptions`, `deferredValue`,
 * `notEditable`, `rowKey`, `sectionToggle`, the wizard checkpoints (`stepsLabel`,
 * `stepAnnouncement`, `stepStateCurrent`, `stepStateComplete`, `stepStateUnvisited`,
 * `stepStateBlocked`), the row controls (`rowsEmpty`, `nestedListRefused`, `rowAdded`,
 * `rowRemoved`, `rowAtPosition`, `requiredMarker`, `addRow`, `removeRow`, `rowRemoveFailed`,
 * `rowAddFailed`, `rowRefused`), `loadingOptions`, `optionsFailed`, the ranking and stepper
 * controls (`rankMoveUp`, `rankMoveDown`, `rankRemove`, `rankMoved`, `integerStep`), the address
 * and coordinate labels (`addressLine1`, `addressLine2`, `addressCity`, `addressRegion`,
 * `addressPostalCode`, `addressCountry`, `coordinateLatitude`, `coordinateLongitude`,
 * `coordinateRange`, `coordinateOutOfRange`, `coordinateNotDecimal`), the device capture actions
 * (`signed`, `captureSignature`, `captureFailed`, `signerFailed`, `signatureUnavailable`,
 * `attachMedia`, `removeMedia`, `mediaFailed`, `scanBarcode`, `barcodeScanning`, `barcodeFailed`,
 * `positionCapture`, `positionRequesting`, `positionIdleHint`, `positionManualHint`,
 * `positionDenied`, `positionUnavailable`, `positionTimedOut`, `positionFailed`,
 * `positionInvalidReading`), `formRenderError`, `durationUnit`, and `buffer` must read exactly as
 * `@azx-pbc/axiom-web`'s `FormCopy` does.
 * This example cannot import that package (it is the DOM renderer, and a native bundle must not
 * carry `react-dom`), so the table is duplicated deliberately and `test/a11y/copy-parity.test.ts`
 * holds every shared key to the reference catalogue. A change to a sentence belongs in both
 * tables; the gate fails until it is made.
 *
 * `display` is a value formatter rather than a sentence. It matches `@azx-pbc/axiom-web` across
 * booleans, lists, decimals, money amounts, quantities, durations, addresses, coordinates, media
 * references, signatures, civil dates, UTC instants, and row-array counts across all nine locales
 * without calling `Intl`. A
 * `timeslot` is the one value it formats and the reference renderer's `FormCopy` leaves to its
 * schedule picker: a device paints the offered option's text, and the wire's ISO window is not
 * prose. `display` therefore derives both the date words and the clock range from the window's UTC
 * start and end instants, keeping the date and clock self-consistent across midnight without
 * inventing a timezone.
 *
 * This example owns twenty-seven keys absent from `FormCopy`, pinned by `NATIVE_OWNED` in
 * `test/a11y/copy-parity.test.ts`: `screenUnavailable` (states the screen id when no artifact
 * catalogue is at hand), `optionsNeedDependencies` (prompts for unanswered host-source
 * prerequisite fields), `searchOptions` (combobox search label and placeholder), `stepPrevious`
 * and `stepNext` (wizard step navigation buttons), `positionClear` (clears a recorded coordinate),
 * `timeFormat` and `instantFormat` (inline format hints for buffered time and UTC instant entry),
 * and the nineteen offline cache screen keys (`cacheLoading`, `cacheOpenFailed`,
 * `cacheOpenFailedDetail`, `cacheReopenFailed`, `cacheOffline`, `cacheRetry`, `cacheSubmit`,
 * `cacheSubmitWriteFailed`, `cacheSubmitInvalid`, `cacheSavedQueued`, `cacheSavedExisting`,
 * `cacheDraftTitle`, `cacheDraftBody`, `cacheDraftResume`, `cacheDraftDiscard`,
 * `cacheDraftDiscardFailed`, `cacheDraftReadFailed`, `cacheRefusal`, `cachePublishRefusal`).
 *
 * The two ports below follow the same rule. A buffered entry refuses with a stable reason key,
 * which the host translates here; and a boolean or a list has no locale-neutral spelling, so the
 * host supplies the text through `display`, which the provider receives as `valueDisplay`.
 */
export interface HostCopy {
  /**
   * A binding the record does not satisfy.
   *
   * A row-scoped binding passes the row's key, because several rows of one record share a label:
   * "Make is required" in a summary names the field but not which of three rows it is about. A
   * host-assigned `row_<n>` key is not natural-language material and is not spoken.
   */
  readonly required: (label: string, rowName?: string) => string;
  /** A repeating record outside its declared entry count. A minimum of zero states nothing. */
  readonly cardinality: (
    label: string,
    bound: 'minItems' | 'maxItems',
    count: number,
    limit: number,
  ) => string | undefined;
  /** A captured media value outside its declared type or byte bound. */
  readonly mediaConstraint: (
    label: string,
    member: 'accept' | 'minBytes' | 'maxBytes',
    limit: readonly string[] | number,
    value: string | number,
  ) => string;
  /** An array whose declared `rowsFrom` count differs from its length, or was refused. */
  readonly rowCount: (
    label: string,
    expected: number,
    actual: number,
    source: string,
    reason?: 'integer' | 'negative' | 'ceiling',
    ceiling?: number,
  ) => string;
  /** A selection the field's domain no longer offers. */
  readonly invalidValue: (label: string) => string;
  /** A held selection the domain offers and this record may not choose. */
  readonly unavailableOption: (label: string) => string;
  /** A host domain that resolved without offering an option. */
  readonly emptyOptions: () => string;
  /** Shown when a combobox search matches no offered option. */
  readonly noMatches: () => string;
  /** Accessible label for a combobox option search input. */
  readonly searchOptions: (label: string) => string;
  /** A host option source whose prerequisite fields have not been answered yet. */
  readonly optionsNeedDependencies: (labels: readonly string[]) => string;
  /**
   * An offered code whose availability is still an open question, `RULES-7.1.1`.
   *
   * It is a different answer from `unavailableOption`: the record may hold the code, and the
   * device cannot yet say whether it may. The cause names which question is open — a server
   * handoff, or an answer this device does not hold.
   */
  readonly undeterminedOption: (
    label: string,
    optionLabel: string,
    cause: 'deferred' | 'unknown',
  ) => string;
  /** A picker whose domain is still loading. */
  readonly loadingOptions: () => string;
  /** A picker whose domain failed to load; the loader's detail stays out of reader prose. */
  readonly optionsFailed: () => string;
  /** The reader-controlled action that asks a host option source for its next page. */
  readonly loadMoreOptions: () => string;
  /** The visible handoff beside a value this device did not receive. */
  readonly deferredValue: () => string;
  /**
   * Fallback sentence when a compiled message could not be interpolated because one or more of its
   * parameters read a withheld binding (`RULES-1.1.8`) and no host missing-argument handler
   * supplied replacement prose.
   */
  readonly withheldMessage: () => string;
  /** A required field the reader has not yet visited or answered. */
  readonly notAnswered: (label: string, rowName?: string) => string;
  /** A binding whose resolved access withholds the write, in the words of the withholding. */
  readonly notEditable: (label: string, access: FieldAccess) => string;
  /** A reserved row key another row already holds, naming the field it belongs to. */
  readonly rowKey: (label: string, rowName?: string) => string;
  /** The collapse toggle a collapsible section or group renders. */
  readonly sectionToggle: (title: string | undefined, expanded: boolean) => string;
  /** The accessible name of the wizard's step navigation. */
  readonly stepsLabel: () => string;
  /** One checkpoint named by its place in the flow: position, total, and title. */
  readonly stepAnnouncement: (position: number, total: number, title: string) => string;
  /** The cursor's page, read after the title so the state is never colour alone. */
  readonly stepStateCurrent: () => string;
  /** A page the reader has visited and left clean. */
  readonly stepStateComplete: () => string;
  /** A page the reader has not reached. */
  readonly stepStateUnvisited: () => string;
  /** The count a blocked checkpoint states, visible and announced. */
  readonly stepStateBlocked: (count: number) => string;
  /** The wizard button that moves to the previous visible step. */
  readonly stepPrevious: () => string;
  /** The wizard button that moves to the next visible step. */
  readonly stepNext: () => string;
  /** A repeating record with no committed rows. */
  readonly rowsEmpty: () => string;
  /** An array declared inside another array's row, which v1 cannot address. */
  readonly nestedListRefused: () => string;
  /** The polite announcement after a row is appended. */
  readonly rowAdded: (position: number, total: number) => string;
  /** The polite count after a row is removed. */
  readonly rowRemoved: (count: number) => string;
  /** A row's name when the host assigned no natural key. */
  readonly rowAtPosition: (position: number) => string;
  /** The accessible label suffix for a required field (`required`, `obligatorio`, etc.). */
  readonly requiredMarker: () => string;
  /** The add-row button. */
  readonly addRow: () => string;
  /** The remove-row button, naming the row it removes. */
  readonly removeRow: (name: string) => string;
  /** A structural refusal on removal; the engine's detail is rendered apart from it. */
  readonly rowRemoveFailed: () => string;
  /** A structural refusal on append; the engine's detail is rendered apart from it. */
  readonly rowAddFailed: () => string;
  /** The fallback when a structural refusal is not an `Error`. */
  readonly rowRefused: () => string;
  /** Moves one ranked item earlier in the respondent's order. */
  readonly rankMoveUp: (label: string) => string;
  /** Moves one ranked item later in the respondent's order. */
  readonly rankMoveDown: (label: string) => string;
  /** Removes one ranked item from the respondent's order. */
  readonly rankRemove: (label: string) => string;
  /** The polite announcement after a row or ranked item moves position. */
  readonly rankMoved: (label: string, position: number, total: number) => string;
  /** Accessible label for a numeric or slider stepper button. */
  readonly integerStep: (label: string, direction: 'increase' | 'decrease') => string;
  /** Labels and inline validation messages for manual coordinate entry. */
  readonly coordinateLatitude: () => string;
  readonly coordinateLongitude: () => string;
  readonly coordinateRange: (low: string, high: string) => string;
  readonly coordinateOutOfRange: (member: string, low: string, high: string) => string;
  readonly coordinateNotDecimal: (member: string) => string;
  /** Clears a recorded coordinate value. */
  readonly positionClear: (label: string) => string;
  /** Format hint when a local time entry cannot be parsed. */
  readonly timeFormat: () => string;
  /** Format hint when a UTC instant entry cannot be parsed. */
  readonly instantFormat: () => string;
  /** Labels for the six declared members of an `address` record (`MODEL-2.1.25`). */
  readonly addressLine1: () => string;
  readonly addressLine2: () => string;
  readonly addressCity: () => string;
  readonly addressRegion: () => string;
  readonly addressPostalCode: () => string;
  readonly addressCountry: () => string;
  /**
   * A captured signature as a person reads it: `Signed`, the time it was captured and how many
   * fields it covers. The signature's id is an internal reference and is never this text.
   */
  readonly signed: (at: string | undefined, covered: number | undefined) => string;
  /** The host action that asks the signer for a signature over the record as shown. */
  readonly captureSignature: (label: string) => string;
  /** A capture the signer did not answer; the host's detail is rendered apart from it. */
  readonly captureFailed: () => string;
  /** A signer that threw or rejected without a message of its own. */
  readonly signerFailed: () => string;
  /** The host action that opens the media picker or camera for a `media_capture` field. */
  readonly attachMedia: () => string;
  /** The control that clears an attached media reference, naming the field or file. */
  readonly removeMedia: (name: string) => string;
  /** A media capture that did not complete; the host's detail is rendered apart from it. */
  readonly mediaFailed: () => string;
  /** The host action that reads a barcode for one field, naming the field it reads it for. */
  readonly scanBarcode: (label: string) => string;
  /** The state of a scan the host has not answered yet. */
  readonly barcodeScanning: () => string;
  /** A scan that ended in nothing usable; the host's detail is rendered apart from it. */
  readonly barcodeFailed: () => string;
  /** The host action that requests the device's current position for a `map` field. */
  readonly positionCapture: (label: string) => string;
  /** Shown while the device is waiting for a position reading. */
  readonly positionRequesting: () => string;
  /** Instructional hint when both GPS capture and manual coordinate entry are available. */
  readonly positionIdleHint: () => string;
  /** Instructional hint when only manual coordinate entry is available. */
  readonly positionManualHint: () => string;
  /** Shown when location permission was denied. */
  readonly positionDenied: () => string;
  /** Shown when the device cannot provide a position reading. */
  readonly positionUnavailable: () => string;
  /** Shown when the position request timed out. */
  readonly positionTimedOut: () => string;
  /** Shown when the position provider threw or rejected. */
  readonly positionFailed: () => string;
  /** Shown when the device returned coordinates outside the valid range. */
  readonly positionInvalidReading: () => string;
  /**
   * A block-severity screen that did not pass.
   *
   * Native-only: see the module docblock. The Web renderer states the screen's own message key;
   * this example states the screen id because it carries no artifact catalogue.
   */
  readonly screenUnavailable: (screenId: string) => string;
  /**
   * A form whose subtree threw while painting, shown in place of the subtree.
   *
   * `FormProvider`'s default fallback is built from DOM elements, so on React Native it paints
   * nothing rather than crash; a host that wants a visible fallback passes
   * `renderNativeFormError` as `renderError`, and this is the sentence it paints. It says the
   * answers are still held because the provider kept the record: only the painted subtree was
   * replaced.
   */
  readonly formRenderError: () => string;
  /** The localized unit label shown beside a duration entry (`minutes`, `hours`, `seconds`). */
  readonly durationUnit: (unit: DurationUnit) => string;
  /** One refused buffered entry, from the stable reason key the layer states. */
  readonly buffer: (
    reason: BufferRefusalReason | ExtraBufferReason,
    params: BufferParams,
  ) => string;
  /** The locale text for a value whose canonical spelling is not display text. */
  readonly display: ValueDisplay;
  /** The cached form's loading line, shown before the artifact is admitted. */
  readonly cacheLoading: () => string;
  /** The title shown when the cached copy cannot be opened at all. */
  readonly cacheOpenFailed: () => string;
  /** The sentence for a generic open failure, naming no code and no digest. */
  readonly cacheOpenFailedDetail: () => string;
  /**
   * A replacement store that could not take over, stated over the form it left standing.
   *
   * It is not `cacheOpenFailed`: the form is open and the answers are on screen, so the sentence
   * says the store could not be reopened and that nothing typed was lost. The retry control sits
   * beside it, so the sentence itself does not ask for one.
   */
  readonly cacheReopenFailed: () => string;
  /** The title shown when the offline gate refuses the held copy. */
  readonly cacheOffline: () => string;
  /** The retry control on the failed and refused branches. */
  readonly cacheRetry: () => string;
  /** The cached form's submit control. */
  readonly cacheSubmit: () => string;
  /** A submit whose queue, draft or report write was refused; input stays on screen. */
  readonly cacheSubmitWriteFailed: () => string;
  /** A submit the form's own validation blocks. */
  readonly cacheSubmitInvalid: () => string;
  /** A submission the device stored and will send when it is back online. */
  readonly cacheSavedQueued: () => string;
  /** A submission that was already stored, and will send when back online. */
  readonly cacheSavedExisting: () => string;
  /** The title of the saved-answers choice offered before the form mounts. */
  readonly cacheDraftTitle: () => string;
  /** The saved-answers choice, naming when the draft was kept. */
  readonly cacheDraftBody: (updatedAt: string) => string;
  /** The control that resumes the saved answers. */
  readonly cacheDraftResume: () => string;
  /** The control that discards the saved answers and starts fresh. */
  readonly cacheDraftDiscard: () => string;
  /**
   * A discard the store refused, so the saved answers are still on the device.
   *
   * It is not the submit-write sentence: nothing was submitted, and the work at risk is the
   * answers the reader asked to delete rather than the ones on screen.
   */
  readonly cacheDraftDiscardFailed: () => string;
  /**
   * The store could not answer whether saved answers exist, so the screen offers a retry.
   *
   * Opening an empty form here would overwrite them on the next submit, so the screen says the
   * answers could not be read rather than quietly treating them as absent.
   */
  readonly cacheDraftReadFailed: () => string;
  /** A signature the device cannot perform, in words as well as read-only. */
  readonly signatureUnavailable: (label: string) => string;
  /** One offline-gate refusal, with per-reason action language and no code. */
  readonly cacheRefusal: (refusal: OfflineRefusal) => string;
  /** One publish refusal, with per-reason action language and no digest. */
  readonly cachePublishRefusal: (refusal: PublishRefusal) => string;
}

type CopyTable = HostCopy;

/** The values a buffer refusal message interpolates. */
export type BufferParams = Readonly<Record<string, string | number>> | undefined;

/**
 * The refusal keys the web layer states where the parser's key would name the wrong family.
 *
 * The native package renders the same `buffer` door, so the table is closed over them too: a host
 * that forwards one of these keys reads a sentence rather than a printed key, and the parity gate
 * holds every one to the reference catalogue.
 */
export type ExtraBufferReason =
  | 'buffer.quantity.scale_exceeded'
  | 'buffer.percentage.digits'
  | 'buffer.percentage.no_point'
  | 'buffer.percentage.not_safe'
  | 'buffer.integer.minimum'
  | 'buffer.integer.maximum'
  | 'buffer.integer.range'
  | 'buffer.integer.step';

/** One locale's words for every refusal the buffer layer can state. */
type BufferWords = Readonly<
  Record<BufferRefusalReason | ExtraBufferReason, (params: BufferParams) => string>
>;

/** A count's forms, keyed by the CLDR category the vendored registry selects. */
type PluralForms = Readonly<Partial<Record<PluralCategory, string>>> & {
  readonly other: string;
};

/** The form a count selects in one locale, from the runtime's vendored CLDR registry. */
function countForm(locale: HostCopyLocale, count: number, forms: PluralForms): string {
  return forms[cardinalCategory(locale, count)] ?? forms.other;
}

/**
 * A count with the noun it counts, mirroring the reference catalogue.
 *
 * Arabic's dual already means two, so a formal sentence writes `صفان` or `صفين` and never the
 * numeral before it; every other category keeps the numeral.
 */
function countedText(locale: HostCopyLocale, count: number, forms: PluralForms): string {
  const noun = countForm(locale, count, forms);
  return locale === 'ar' && cardinalCategory(locale, count) === 'two'
    ? noun
    : `${String(count)} ${noun}`;
}

const BUFFER_COPY: Readonly<Record<HostCopyLocale, BufferWords>> = {
  en: {
    'buffer.decimal.one_point': () => 'Use one decimal point.',
    'buffer.decimal.digits': () => 'Use digits only, with an optional leading minus.',
    'buffer.decimal.fraction_digits': () => 'Use digits after the decimal point.',
    'buffer.decimal.not_canonical': () => 'That number cannot be stored exactly as typed.',
    'buffer.integer.digits': () => 'Use whole digits only.',
    'buffer.integer.no_point': () => 'A whole number has no decimal point.',
    'buffer.integer.not_safe': () => 'That whole number is too large to store safely.',
    'buffer.money.not_amount': () => 'Enter an amount.',
    'buffer.money.scale_exceeded': (params) =>
      `Use at most ${String(params?.['scale'] ?? 0)} decimal places.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `Use at most ${String(params?.['scale'] ?? 0)} decimal places.`,
    'buffer.percentage.digits': () =>
      'Use whole digits only for the percentage, with an optional leading minus.',
    'buffer.percentage.no_point': () => 'A percentage has no decimal point.',
    'buffer.percentage.not_safe': () => 'That percentage is too large to store safely.',
    'buffer.integer.minimum': (params) => `Enter ${String(params?.['minimum'] ?? 0)} or more.`,
    'buffer.integer.maximum': (params) => `Enter ${String(params?.['maximum'] ?? 0)} or less.`,
    'buffer.integer.range': (params) =>
      `Enter ${String(params?.['minimum'] ?? 0)} to ${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `Enter a multiple of ${String(params?.['step'] ?? 1)}, or type the answer.`,
    'buffer.phone.e164': () => 'Use an international number, such as +14155550123.',
    'buffer.date.nonexistent_day': () => 'That day does not exist.',
    'buffer.date.format': () => 'Use the format YYYY-MM-DD.',
  },
  es: {
    'buffer.decimal.one_point': () => 'Usa un solo punto decimal.',
    'buffer.decimal.digits': () => 'Usa solo dígitos, con un signo menos inicial opcional.',
    'buffer.decimal.fraction_digits': () => 'Usa dígitos después del punto decimal.',
    'buffer.decimal.not_canonical': () =>
      'Ese número no se puede guardar exactamente como lo escribiste.',
    'buffer.integer.digits': () => 'Usa solo dígitos enteros.',
    'buffer.integer.no_point': () => 'Un número entero no lleva punto decimal.',
    'buffer.integer.not_safe': () =>
      'Ese número entero es demasiado grande para guardarlo con seguridad.',
    'buffer.money.not_amount': () => 'Introduce un importe.',
    'buffer.money.scale_exceeded': (params) =>
      `Usa como máximo ${String(params?.['scale'] ?? 0)} decimales.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `Usa como máximo ${String(params?.['scale'] ?? 0)} decimales para la cantidad.`,
    'buffer.percentage.digits': () =>
      'Usa solo dígitos enteros para el porcentaje, con un signo menos inicial opcional.',
    'buffer.percentage.no_point': () => 'Un porcentaje no lleva punto decimal.',
    'buffer.percentage.not_safe': () =>
      'Ese porcentaje es demasiado grande para guardarlo con seguridad.',
    'buffer.integer.minimum': (params) => `Introduce ${String(params?.['minimum'] ?? 0)} o más.`,
    'buffer.integer.maximum': (params) => `Introduce ${String(params?.['maximum'] ?? 0)} o menos.`,
    'buffer.integer.range': (params) =>
      `Introduce un valor entre ${String(params?.['minimum'] ?? 0)} y ${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `El paso declarado es ${String(params?.['step'] ?? 1)}; escribe la respuesta.`,
    'buffer.phone.e164': () => 'Usa un número internacional, por ejemplo +14155550123.',
    'buffer.date.nonexistent_day': () => 'Ese día no existe.',
    'buffer.date.format': () => 'Usa el formato AAAA-MM-DD.',
  },
  pt: {
    'buffer.decimal.one_point': () => 'Usa apenas um ponto decimal.',
    'buffer.decimal.digits': () => 'Usa apenas dígitos, com um sinal de menos inicial opcional.',
    'buffer.decimal.fraction_digits': () => 'Usa dígitos depois do ponto decimal.',
    'buffer.decimal.not_canonical': () =>
      'Esse número não pode ser guardado exatamente como escrito.',
    'buffer.integer.digits': () => 'Usa apenas dígitos inteiros.',
    'buffer.integer.no_point': () => 'Um número inteiro não tem ponto decimal.',
    'buffer.integer.not_safe': () =>
      'Esse número inteiro é demasiado grande para guardar com segurança.',
    'buffer.money.not_amount': () => 'Introduz um valor.',
    'buffer.money.scale_exceeded': (params) =>
      `Usa no máximo ${String(params?.['scale'] ?? 0)} casas decimais.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `Usa no máximo ${String(params?.['scale'] ?? 0)} casas decimais para a quantidade.`,
    'buffer.percentage.digits': () =>
      'Usa apenas dígitos inteiros para a percentagem, com um sinal de menos inicial opcional.',
    'buffer.percentage.no_point': () => 'Uma percentagem não tem ponto decimal.',
    'buffer.percentage.not_safe': () =>
      'Essa percentagem é demasiado grande para guardar com segurança.',
    'buffer.integer.minimum': (params) => `Introduz ${String(params?.['minimum'] ?? 0)} ou mais.`,
    'buffer.integer.maximum': (params) => `Introduz ${String(params?.['maximum'] ?? 0)} ou menos.`,
    'buffer.integer.range': (params) =>
      `Introduz um valor entre ${String(params?.['minimum'] ?? 0)} e ${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `O passo declarado é ${String(params?.['step'] ?? 1)}; escreve a resposta.`,
    'buffer.phone.e164': () => 'Usa um número internacional, por exemplo +14155550123.',
    'buffer.date.nonexistent_day': () => 'Esse dia não existe.',
    'buffer.date.format': () => 'Usa o formato AAAA-MM-DD.',
  },
  ar: {
    'buffer.decimal.one_point': () => 'استخدم نقطة عشرية واحدة.',
    'buffer.decimal.digits': () => 'استخدم الأرقام فقط، مع إشارة سالب اختيارية في البداية.',
    'buffer.decimal.fraction_digits': () => 'استخدم أرقامًا بعد النقطة العشرية.',
    'buffer.decimal.not_canonical': () => 'لا يمكن تخزين هذا الرقم تمامًا كما كُتب.',
    'buffer.integer.digits': () => 'استخدم أرقامًا صحيحة فقط.',
    'buffer.integer.no_point': () => 'العدد الصحيح لا يحتوي على نقطة عشرية.',
    'buffer.integer.not_safe': () => 'هذا العدد الصحيح أكبر من أن يُخزَّن بأمان.',
    'buffer.money.not_amount': () => 'أدخل مبلغًا.',
    'buffer.money.scale_exceeded': (params) =>
      `استخدم ${String(params?.['scale'] ?? 0)} منازل عشرية كحد أقصى.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `استخدم ${String(params?.['scale'] ?? 0)} منازل عشرية كحد أقصى للكمية.`,
    'buffer.percentage.digits': () =>
      'استخدم أرقامًا صحيحة فقط للنسبة المئوية، مع إشارة سالب اختيارية في البداية.',
    'buffer.percentage.no_point': () => 'النسبة المئوية لا تحتوي على نقطة عشرية.',
    'buffer.percentage.not_safe': () => 'هذه النسبة المئوية أكبر من أن تُخزَّن بأمان.',
    'buffer.integer.minimum': (params) => `أدخل ${String(params?.['minimum'] ?? 0)} أو أكثر.`,
    'buffer.integer.maximum': (params) => `أدخل ${String(params?.['maximum'] ?? 0)} أو أقل.`,
    'buffer.integer.range': (params) =>
      `أدخل قيمة بين ${String(params?.['minimum'] ?? 0)} و${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `الخطوة المعلنة هي ${String(params?.['step'] ?? 1)}؛ اكتب الإجابة.`,
    'buffer.phone.e164': () => 'استخدم رقمًا دوليًا، مثل +14155550123.',
    'buffer.date.nonexistent_day': () => 'هذا اليوم غير موجود.',
    'buffer.date.format': () => 'استخدم الصيغة YYYY-MM-DD.',
  },
  fr: {
    'buffer.decimal.one_point': () => 'Utilisez un seul point décimal.',
    'buffer.decimal.digits': () =>
      'Utilisez uniquement des chiffres, avec un signe moins initial facultatif.',
    'buffer.decimal.fraction_digits': () => 'Utilisez des chiffres après le point décimal.',
    'buffer.decimal.not_canonical': () =>
      'Ce nombre ne peut pas être enregistré exactement tel que saisi.',
    'buffer.integer.digits': () => 'Utilisez uniquement des chiffres entiers.',
    'buffer.integer.no_point': () => "Un nombre entier n'a pas de point décimal.",
    'buffer.integer.not_safe': () =>
      'Ce nombre entier est trop grand pour être enregistré en toute sécurité.',
    'buffer.money.not_amount': () => 'Saisissez un montant.',
    'buffer.money.scale_exceeded': (params) =>
      `Utilisez au maximum ${String(params?.['scale'] ?? 0)} décimales.`,
    'buffer.quantity.scale_exceeded': (params) =>
      `Utilisez au maximum ${String(params?.['scale'] ?? 0)} décimales pour la quantité.`,
    'buffer.percentage.digits': () =>
      'Utilisez uniquement des chiffres entiers pour le pourcentage, avec un signe moins initial facultatif.',
    'buffer.percentage.no_point': () => "Un pourcentage n'a pas de point décimal.",
    'buffer.percentage.not_safe': () =>
      'Ce pourcentage est trop grand pour être enregistré en toute sécurité.',
    'buffer.integer.minimum': (params) => `Saisissez ${String(params?.['minimum'] ?? 0)} ou plus.`,
    'buffer.integer.maximum': (params) => `Saisissez ${String(params?.['maximum'] ?? 0)} ou moins.`,
    'buffer.integer.range': (params) =>
      `Saisissez une valeur entre ${String(params?.['minimum'] ?? 0)} et ${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `Le pas déclaré est de ${String(params?.['step'] ?? 1)} ; saisissez la réponse.`,
    'buffer.phone.e164': () => 'Utilisez un numéro international, par exemple +14155550123.',
    'buffer.date.nonexistent_day': () => "Ce jour n'existe pas.",
    'buffer.date.format': () => 'Utilisez le format AAAA-MM-JJ.',
  },
  de: {
    'buffer.decimal.one_point': () => 'Verwenden Sie genau ein Dezimaltrennzeichen.',
    'buffer.decimal.digits': () => 'Verwenden Sie nur Ziffern; ein führendes Minus ist optional.',
    'buffer.decimal.fraction_digits': () => 'Verwenden Sie Ziffern nach dem Dezimaltrennzeichen.',
    'buffer.decimal.not_canonical': () =>
      'Diese Zahl lässt sich nicht genau so speichern, wie sie eingegeben wurde.',
    'buffer.integer.digits': () => 'Verwenden Sie nur Ziffern ohne Nachkommastellen.',
    'buffer.integer.no_point': () => 'Eine ganze Zahl hat kein Dezimaltrennzeichen.',
    'buffer.integer.not_safe': () => 'Diese ganze Zahl ist zu groß, um sie sicher zu speichern.',
    'buffer.money.not_amount': () => 'Geben Sie einen Betrag ein.',
    'buffer.money.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('de', scale, {
        one: `Verwenden Sie höchstens ${String(scale)} Nachkommastelle.`,
        other: `Verwenden Sie höchstens ${String(scale)} Nachkommastellen.`,
      });
    },
    'buffer.quantity.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('de', scale, {
        one: `Verwenden Sie höchstens ${String(scale)} Nachkommastelle für die Menge.`,
        other: `Verwenden Sie höchstens ${String(scale)} Nachkommastellen für die Menge.`,
      });
    },
    'buffer.percentage.digits': () =>
      'Verwenden Sie für den Prozentsatz nur Ziffern ohne Nachkommastellen; ein führendes Minus ist optional.',
    'buffer.percentage.no_point': () => 'Ein Prozentsatz hat kein Dezimaltrennzeichen.',
    'buffer.percentage.not_safe': () =>
      'Dieser Prozentsatz ist zu groß, um ihn sicher zu speichern.',
    'buffer.integer.minimum': (params) =>
      `Geben Sie ${String(params?.['minimum'] ?? 0)} oder mehr ein.`,
    'buffer.integer.maximum': (params) =>
      `Geben Sie ${String(params?.['maximum'] ?? 0)} oder weniger ein.`,
    'buffer.integer.range': (params) =>
      `Geben Sie ${String(params?.['minimum'] ?? 0)} bis ${String(params?.['maximum'] ?? 0)} ein.`,
    'buffer.integer.step': (params) =>
      `Die angegebene Schrittweite ist ${String(params?.['step'] ?? 1)}; geben Sie die Antwort ein.`,
    'buffer.phone.e164': () =>
      'Verwenden Sie eine internationale Nummer, zum Beispiel +14155550123.',
    'buffer.date.nonexistent_day': () => 'Diesen Tag gibt es nicht.',
    'buffer.date.format': () => 'Verwenden Sie das Format JJJJ-MM-TT.',
  },
  ru: {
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
    'buffer.integer.step': (params) =>
      `Заданный шаг приращения: ${String(params?.['step'] ?? 1)}; введите ответ.`,
    'buffer.phone.e164': () => 'Укажите международный номер, например +14155550123.',
    'buffer.date.nonexistent_day': () => 'Такого дня не существует.',
    'buffer.date.format': () => 'Используйте формат ГГГГ-ММ-ДД.',
  },
  it: {
    'buffer.decimal.one_point': () => 'Usa un solo separatore decimale.',
    'buffer.decimal.digits': () => 'Usa solo cifre; il segno meno iniziale è facoltativo.',
    'buffer.decimal.fraction_digits': () => 'Dopo il separatore decimale servono delle cifre.',
    'buffer.decimal.not_canonical': () =>
      'Questo numero non può essere salvato esattamente come è stato digitato.',
    'buffer.integer.digits': () => 'Usa solo cifre senza decimali.',
    'buffer.integer.no_point': () => 'Un numero intero non ha separatore decimale.',
    'buffer.integer.not_safe': () =>
      'Questo numero intero è troppo grande per essere salvato in modo sicuro.',
    'buffer.money.not_amount': () => 'Inserisci un importo.',
    'buffer.money.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('it', scale, {
        one: `Usa al massimo ${String(scale)} decimale.`,
        other: `Usa al massimo ${String(scale)} decimali.`,
      });
    },
    'buffer.quantity.scale_exceeded': (params) => {
      const scale = Number(params?.['scale'] ?? 0);
      return countForm('it', scale, {
        one: `Usa al massimo ${String(scale)} decimale per la quantità.`,
        other: `Usa al massimo ${String(scale)} decimali per la quantità.`,
      });
    },
    'buffer.percentage.digits': () =>
      'Usa solo cifre intere per la percentuale, con un segno meno iniziale facoltativo.',
    'buffer.percentage.no_point': () => 'Una percentuale non ha separatore decimale.',
    'buffer.percentage.not_safe': () =>
      'Questa percentuale è troppo grande per essere salvata in modo sicuro.',
    'buffer.integer.minimum': (params) => `Inserisci ${String(params?.['minimum'] ?? 0)} o più.`,
    'buffer.integer.maximum': (params) => `Inserisci ${String(params?.['maximum'] ?? 0)} o meno.`,
    'buffer.integer.range': (params) =>
      `Inserisci un valore tra ${String(params?.['minimum'] ?? 0)} e ${String(params?.['maximum'] ?? 0)}.`,
    'buffer.integer.step': (params) =>
      `L'incremento dichiarato è ${String(params?.['step'] ?? 1)}; digita la risposta.`,
    'buffer.phone.e164': () => 'Usa un numero internazionale, per esempio +14155550123.',
    'buffer.date.nonexistent_day': () => 'Quel giorno non esiste.',
    'buffer.date.format': () => 'Usa il formato AAAA-MM-GG.',
  },
  zh: {
    'buffer.decimal.one_point': () => '请只使用一个小数点。',
    'buffer.decimal.digits': () => '请只填写数字，可在开头添加负号。',
    'buffer.decimal.fraction_digits': () => '小数点后请填写数字。',
    'buffer.decimal.not_canonical': () => '该数字无法按所填内容原样保存。',
    'buffer.integer.digits': () => '请只填写整数。',
    'buffer.integer.no_point': () => '整数不带小数点。',
    'buffer.integer.not_safe': () => '该整数过大，无法安全保存。',
    'buffer.money.not_amount': () => '请填写金额。',
    'buffer.money.scale_exceeded': (params) =>
      `最多保留 ${String(params?.['scale'] ?? 0)} 位小数。`,
    'buffer.quantity.scale_exceeded': (params) =>
      `数量最多保留 ${String(params?.['scale'] ?? 0)} 位小数。`,
    'buffer.percentage.digits': () => '百分比请只填写整数，可在开头添加负号。',
    'buffer.percentage.no_point': () => '百分比不带小数点。',
    'buffer.percentage.not_safe': () => '该百分比过大，无法安全保存。',
    'buffer.integer.minimum': (params) => `请填写不小于 ${String(params?.['minimum'] ?? 0)} 的值。`,
    'buffer.integer.maximum': (params) => `请填写不大于 ${String(params?.['maximum'] ?? 0)} 的值。`,
    'buffer.integer.range': (params) =>
      `请填写 ${String(params?.['minimum'] ?? 0)} 到 ${String(params?.['maximum'] ?? 0)} 之间的值。`,
    'buffer.integer.step': (params) =>
      `声明的步长为 ${String(params?.['step'] ?? 1)}；请填写答案。`,
    'buffer.phone.e164': () => '请填写国际号码，例如 +14155550123。',
    'buffer.date.nonexistent_day': () => '该日期不存在。',
    'buffer.date.format': () => '请使用 YYYY-MM-DD 的格式。',
  },
};

/** One refusal in the host's words. Both keys and locales are closed, so no key can be printed. */
function bufferText(
  locale: HostCopyLocale,
  reason: BufferRefusalReason | ExtraBufferReason,
  params: BufferParams,
): string {
  return BUFFER_COPY[locale][reason](params);
}

/** The words a locale uses for a boolean. */
const YES_NO: Readonly<Record<HostCopyLocale, { readonly yes: string; readonly no: string }>> = {
  en: { yes: 'Yes', no: 'No' },
  es: { yes: 'Sí', no: 'No' },
  pt: { yes: 'Sim', no: 'Não' },
  fr: { yes: 'Oui', no: 'Non' },
  ar: { yes: 'نعم', no: 'لا' },
  de: { yes: 'Ja', no: 'Nein' },
  it: { yes: 'sì', no: 'no' },
  ru: { yes: 'да', no: 'нет' },
  zh: { yes: '是', no: '否' },
};

/** The punctuation that separates the members of a list in each catalogue. */
const LIST_SEPARATOR: Readonly<Record<HostCopyLocale, string>> = {
  en: ', ',
  es: ', ',
  pt: ', ',
  fr: ', ',
  ar: '، ',
  de: ', ',
  it: ', ',
  ru: ', ',
  zh: '、',
};

/** The marks one locale prints between digits, and when it starts grouping (CLDR 48). */
interface NumberMechanics {
  readonly group: string;
  readonly decimal: string;
  readonly minimumGroupingDigits: 1 | 2;
}

const NUMBER_MECHANICS: Readonly<Record<HostCopyLocale, NumberMechanics>> = Object.freeze({
  en: { group: ',', decimal: '.', minimumGroupingDigits: 1 },
  es: { group: '.', decimal: ',', minimumGroupingDigits: 2 },
  fr: { group: '\u202F', decimal: ',', minimumGroupingDigits: 1 },
  de: { group: '.', decimal: ',', minimumGroupingDigits: 1 },
  ru: { group: '\u00A0', decimal: ',', minimumGroupingDigits: 1 },
  it: { group: '.', decimal: ',', minimumGroupingDigits: 2 },
  zh: { group: ',', decimal: '.', minimumGroupingDigits: 1 },
  ar: { group: ',', decimal: '.', minimumGroupingDigits: 1 },
  pt: { group: '.', decimal: ',', minimumGroupingDigits: 1 },
});

function isDecimalText(value: string): boolean {
  return value !== '-0' && DECIMAL_TEXT_PATTERN.test(value);
}

function isCanonicalMoneyAmount(value: string): boolean {
  return /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(value) && value !== '-0';
}

function groupWhole(digits: string, mark: string, minimumGroupingDigits: 1 | 2): string {
  if (digits.length < 3 + minimumGroupingDigits) return digits;
  let grouped = '';
  for (let end = digits.length; end > 0; end -= 3) {
    const start = Math.max(0, end - 3);
    const chunk = digits.slice(start, end);
    grouped = grouped === '' ? chunk : `${chunk}${mark}${grouped}`;
  }
  return grouped;
}

function groupCanonicalNumericText(text: string, locale: HostCopyLocale): string {
  const marks = NUMBER_MECHANICS[locale];
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const point = unsigned.indexOf('.');
  const whole = point === -1 ? unsigned : unsigned.slice(0, point);
  const fraction = point === -1 ? '' : unsigned.slice(point + 1);
  const grouped = groupWhole(whole, marks.group, marks.minimumGroupingDigits);
  const sign = negative ? '-' : '';
  const decimal = fraction === '' ? '' : `${marks.decimal}${fraction}`;
  return `${sign}${grouped}${decimal}`;
}

function formatNumericText(text: string, locale: HostCopyLocale): string {
  if (isDecimalText(text) || isCanonicalMoneyAmount(text)) {
    return groupCanonicalNumericText(text, locale);
  }
  return text;
}

/** Formatting-context wide month names matching `@azx-pbc/axiom-web` (`date-fns` tables). */
const MONTH_NAMES: Readonly<Record<Exclude<HostCopyLocale, 'zh'>, readonly string[]>> =
  Object.freeze({
    en: [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ],
    es: [
      'enero',
      'febrero',
      'marzo',
      'abril',
      'mayo',
      'junio',
      'julio',
      'agosto',
      'septiembre',
      'octubre',
      'noviembre',
      'diciembre',
    ],
    pt: [
      'janeiro',
      'fevereiro',
      'março',
      'abril',
      'maio',
      'junho',
      'julho',
      'agosto',
      'setembro',
      'outubro',
      'novembro',
      'dezembro',
    ],
    fr: [
      'janvier',
      'février',
      'mars',
      'avril',
      'mai',
      'juin',
      'juillet',
      'août',
      'septembre',
      'octobre',
      'novembre',
      'décembre',
    ],
    ar: [
      'يناير',
      'فبراير',
      'مارس',
      'أبريل',
      'مايو',
      'يونيو',
      'يوليو',
      'أغسطس',
      'سبتمبر',
      'أكتوبر',
      'نوفمبر',
      'ديسمبر',
    ],
    de: [
      'Januar',
      'Februar',
      'März',
      'April',
      'Mai',
      'Juni',
      'Juli',
      'August',
      'September',
      'Oktober',
      'November',
      'Dezember',
    ],
    it: [
      'gennaio',
      'febbraio',
      'marzo',
      'aprile',
      'maggio',
      'giugno',
      'luglio',
      'agosto',
      'settembre',
      'ottobre',
      'novembre',
      'dicembre',
    ],
    ru: [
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
    ],
  });

const INSTANT_DATE_TIME_GLUE: Readonly<Record<HostCopyLocale, string>> = Object.freeze({
  en: ', ',
  es: ', ',
  fr: ', ',
  de: ', ',
  ru: ', ',
  it: ', ',
  zh: ' ',
  ar: '، ',
  pt: ', ',
});

function formatDateParts(locale: HostCopyLocale, year: number, month: number, day: number): string {
  const paddedYear = String(year).padStart(4, '0');
  if (locale === 'zh') {
    return `${paddedYear}年${String(month)}月${String(day)}日`;
  }
  const monthText = MONTH_NAMES[locale][month - 1] ?? String(month);
  switch (locale) {
    case 'es':
    case 'pt':
      return `${String(day)} de ${monthText} de ${paddedYear}`;
    case 'de':
      return `${String(day)}. ${monthText} ${paddedYear}`;
    case 'en':
    case 'fr':
    case 'ru':
    case 'it':
    case 'ar':
      return `${String(day)} ${monthText} ${paddedYear}`;
  }
}

function isCivilDateText(value: string): boolean {
  return tryParsePlainDate(value) !== undefined;
}

function isInstantText(value: string): boolean {
  return INSTANT_PATTERN.test(value) && tryParsePlainDate(value.slice(0, 10)) !== undefined;
}

function formatCivilDate(date: string, locale: HostCopyLocale): string {
  return formatDateParts(
    locale,
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)),
    Number(date.slice(8, 10)),
  );
}

/** The clock a canonical instant states, dropping the seconds a whole minute does not need. */
function instantClock(instant: string): string {
  const clock = instant.slice(11, 16);
  return instant.slice(17, 19) === '00' ? clock : `${clock}:${instant.slice(17, 19)}`;
}

function formatInstantText(instant: string, locale: HostCopyLocale): string {
  const dateText = formatDateParts(
    locale,
    Number(instant.slice(0, 4)),
    Number(instant.slice(5, 7)),
    Number(instant.slice(8, 10)),
  );
  return `${dateText}${INSTANT_DATE_TIME_GLUE[locale]}${instantClock(instant)} UTC`;
}

const DRAFT_UTC_INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/u;

/** Formats a draft timestamp (canonical or whole-second ISO UTC instant, or civil date) in locale text. */
function formatDraftTimestamp(updatedAt: string, locale: HostCopyLocale): string {
  if (
    DRAFT_UTC_INSTANT_PATTERN.test(updatedAt) &&
    tryParsePlainDate(updatedAt.slice(0, 10)) !== undefined
  ) {
    return formatInstantText(updatedAt, locale);
  }
  if (isCivilDateText(updatedAt)) {
    return formatCivilDate(updatedAt, locale);
  }
  return updatedAt;
}

/**
 * Localized duration-unit labels, matching `@azx-pbc/axiom-web`.
 *
 * These are the words a duration entry's unit affix shows: a bare unit name, not a count, so
 * they carry no plural forms and no numeral.
 */
const DURATION_UNIT_LABELS: Readonly<
  Record<HostCopyLocale, Readonly<Record<DurationUnit, string>>>
> = Object.freeze({
  en: Object.freeze({ hours: 'hours', minutes: 'minutes', seconds: 'seconds' }),
  es: Object.freeze({ hours: 'horas', minutes: 'minutos', seconds: 'segundos' }),
  pt: Object.freeze({ hours: 'horas', minutes: 'minutos', seconds: 'segundos' }),
  fr: Object.freeze({ hours: 'heures', minutes: 'minutes', seconds: 'secondes' }),
  ar: Object.freeze({ hours: 'ساعات', minutes: 'دقائق', seconds: 'ثوانٍ' }),
  de: Object.freeze({ hours: 'Stunden', minutes: 'Minuten', seconds: 'Sekunden' }),
  it: Object.freeze({ hours: 'ore', minutes: 'minuti', seconds: 'secondi' }),
  ru: Object.freeze({ hours: 'часы', minutes: 'минуты', seconds: 'секунды' }),
  zh: Object.freeze({ hours: '小时', minutes: '分钟', seconds: '秒' }),
});

/** Localized plural forms for duration units, matching `@azx-pbc/axiom-web`. */
const DURATION_UNIT_FORMS: Readonly<
  Record<HostCopyLocale, Readonly<Record<DurationUnit, PluralForms>>>
> = Object.freeze({
  en: Object.freeze({
    hours: { one: 'hour', other: 'hours' },
    minutes: { one: 'minute', other: 'minutes' },
    seconds: { one: 'second', other: 'seconds' },
  }),
  es: Object.freeze({
    hours: { one: 'hora', other: 'horas' },
    minutes: { one: 'minuto', other: 'minutos' },
    seconds: { one: 'segundo', other: 'segundos' },
  }),
  pt: Object.freeze({
    hours: { one: 'hora', other: 'horas' },
    minutes: { one: 'minuto', other: 'minutos' },
    seconds: { one: 'segundo', other: 'segundos' },
  }),
  fr: Object.freeze({
    hours: { one: 'heure', other: 'heures' },
    minutes: { one: 'minute', other: 'minutes' },
    seconds: { one: 'seconde', other: 'secondes' },
  }),
  ar: Object.freeze({
    hours: { zero: 'ساعات', one: 'ساعة', two: 'ساعتان', few: 'ساعات', many: 'ساعة', other: 'ساعة' },
    minutes: {
      zero: 'دقائق',
      one: 'دقيقة',
      two: 'دقيقتان',
      few: 'دقائق',
      many: 'دقيقة',
      other: 'دقيقة',
    },
    seconds: {
      zero: 'ثوانٍ',
      one: 'ثانية',
      two: 'ثانيتان',
      few: 'ثوانٍ',
      many: 'ثانية',
      other: 'ثانية',
    },
  }),
  de: Object.freeze({
    hours: { one: 'Stunde', other: 'Stunden' },
    minutes: { one: 'Minute', other: 'Minuten' },
    seconds: { one: 'Sekunde', other: 'Sekunden' },
  }),
  it: Object.freeze({
    hours: { one: 'ora', other: 'ore' },
    minutes: { one: 'minuto', other: 'minuti' },
    seconds: { one: 'secondo', other: 'secondi' },
  }),
  ru: Object.freeze({
    hours: { one: 'час', few: 'часа', many: 'часов', other: 'часов' },
    minutes: { one: 'минута', few: 'минуты', many: 'минут', other: 'минут' },
    seconds: { one: 'секунда', few: 'секунды', many: 'секунд', other: 'секунд' },
  }),
  zh: Object.freeze({
    hours: { other: '小时' },
    minutes: { other: '分钟' },
    seconds: { other: '秒' },
  }),
});

function quantityTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
): string | undefined {
  const amount = value['value'];
  const unit = value['unit'];
  if (typeof amount !== 'string' || typeof unit !== 'string') return undefined;
  return `${formatNumericText(amount, locale)} ${unit}`;
}

function durationTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
): string | undefined {
  const amount = value['amount'];
  const unit = value['unit'];
  if (typeof amount !== 'number' || !Number.isFinite(amount) || !isDurationUnit(unit)) {
    return undefined;
  }
  const noun = countForm(locale, amount, DURATION_UNIT_FORMS[locale][unit]);
  if (locale === 'ar' && cardinalCategory(locale, amount) === 'two') {
    return noun;
  }
  return `${formatNumericText(String(amount), locale)} ${noun}`;
}

/** How a list of records reads when no entry has a scalar spelling of its own. */
const ROW_NOUNS: Readonly<Record<HostCopyLocale, PluralForms>> = Object.freeze({
  en: { one: 'row', other: 'rows' },
  es: { one: 'fila', other: 'filas' },
  pt: { one: 'linha', other: 'linhas' },
  fr: { one: 'ligne', other: 'lignes' },
  ar: { zero: 'صفوف', one: 'صف', two: 'صفان', few: 'صفوف', many: 'صفًا', other: 'صف' },
  de: { one: 'Zeile', other: 'Zeilen' },
  it: { one: 'riga', other: 'righe' },
  ru: { one: 'строка', few: 'строки', many: 'строк', other: 'строк' },
  zh: { other: '行' },
});

/** Currency symbols shared with `@azx-pbc/axiom-web`; unknown codes print beside the amount. */
const CURRENCY_SYMBOLS: ReadonlyMap<string, string> = new Map<string, string>([
  ['USD', '$'],
  ['AUD', '$'],
  ['CAD', '$'],
  ['NZD', '$'],
  ['SGD', '$'],
  ['HKD', '$'],
  ['EUR', '€'],
  ['GBP', '£'],
  ['JPY', '¥'],
  ['CNY', '¥'],
  ['INR', '₹'],
]);

/** CLDR 48 currency mark placement and spacing per locale, matching `@azx-pbc/axiom-web`. */
const MONEY_MARK: Readonly<
  Record<HostCopyLocale, { readonly side: 'before' | 'after'; readonly gap: string }>
> = Object.freeze({
  en: { side: 'before', gap: '' },
  zh: { side: 'before', gap: '' },
  pt: { side: 'before', gap: '\u00A0' },
  es: { side: 'after', gap: '\u00A0' },
  fr: { side: 'after', gap: '\u00A0' },
  ar: { side: 'after', gap: '\u00A0' },
  de: { side: 'after', gap: '\u00A0' },
  it: { side: 'after', gap: '\u00A0' },
  ru: { side: 'after', gap: '\u00A0' },
});

/** The metre symbol one catalogue prints beside a coordinate accuracy radius. */
const METRE_SYMBOL: Readonly<Record<HostCopyLocale, string>> = Object.freeze({
  en: 'm',
  es: 'm',
  pt: 'm',
  fr: 'm',
  ar: 'م',
  de: 'm',
  it: 'm',
  ru: 'м',
  zh: '米',
});

function moneyText(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
): string | undefined {
  const minor = value['minor'];
  const currency = value['currency'];
  const scale = value['scale'];
  if (typeof minor !== 'string' || typeof currency !== 'string' || typeof scale !== 'number') {
    return undefined;
  }
  const negative = minor.startsWith('-');
  const digits = (negative ? minor.slice(1) : minor).padStart(scale + 1, '0');
  const whole = scale === 0 ? digits : digits.slice(0, digits.length - scale);
  const fraction = scale === 0 ? '' : `.${digits.slice(digits.length - scale)}`;
  const canonical = `${negative ? '-' : ''}${whole}${fraction}`;
  const amount = groupCanonicalNumericText(canonical, locale);
  const sign = amount.startsWith('-') ? '-' : '';
  const unsigned = sign === '' ? amount : amount.slice(1);
  const symbol = CURRENCY_SYMBOLS.get(currency);
  const { side, gap } = MONEY_MARK[locale];
  const mark = symbol ?? currency;
  const space = symbol === undefined ? '\u00A0' : gap;
  const placed = side === 'before' ? `${mark}${space}${unsigned}` : `${unsigned}${space}${mark}`;
  return `${sign}${placed}`;
}

function addressTextFor(
  locale: HostCopyLocale,
  value: Readonly<Record<string, unknown>>,
): string | undefined {
  const line1 = value['line1'];
  const city = value['city'];
  const country = value['country'];
  if (typeof line1 !== 'string' || typeof city !== 'string' || typeof country !== 'string') {
    return undefined;
  }
  // A postal code a country never issued is no segment at all; a present one that is not text
  // is a malformed record, so the port refuses it rather than coercing a display.
  const postalCode = value['postalCode'];
  if (postalCode !== undefined && typeof postalCode !== 'string') return undefined;
  const parts = [line1];
  const line2 = value['line2'];
  if (typeof line2 === 'string') parts.push(line2);
  parts.push(city);
  const region = value['region'];
  if (typeof region === 'string') parts.push(region);
  if (postalCode !== undefined) parts.push(postalCode);
  parts.push(country);
  return parts.filter((part) => part !== '').join(LIST_SEPARATOR[locale]);
}

function coordinateTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
): string | undefined {
  const latitude = value['latitude'];
  const longitude = value['longitude'];
  if (typeof latitude !== 'string' || typeof longitude !== 'string') return undefined;
  const pair = `${latitude}${LIST_SEPARATOR[locale]}${longitude}`;
  const accuracy = value['accuracy'];
  return typeof accuracy === 'string'
    ? `${pair} ±${formatNumericText(accuracy, locale)} ${METRE_SYMBOL[locale]}`
    : pair;
}

/** Whether a record matches the wire shape of a captured `media_ref` value. */
function isMediaRefRecord(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof value['id'] === 'string' &&
    typeof value['mime'] === 'string' &&
    typeof value['byteSize'] === 'number' &&
    typeof value['sha256'] === 'string'
  );
}

/**
 * The short display name for one media type from the closed table, or empty text when unknown.
 *
 * Mirrors `@azx-pbc/axiom-web`'s `mediaTypeShortName`: raw MIME strings and unknown subtypes are
 * never echoed to the reader.
 */
function friendlyMediaType(mime: string): string {
  const named = namedMediaType(mime);
  if (named === undefined) return '';
  return named.shortName ?? named.name;
}

/**
 * Formats a captured `media_ref` as `<name> · <type> · <size>` (omitting absent members).
 *
 * The wire `id` is an internal storage handle, never a human-facing label, so unnamed references
 * state their friendly type and localized size rather than leaking `id`.
 */
function mediaRefTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
  primitive?: Primitive,
): string | undefined {
  if (primitive !== 'media_ref' && !isMediaRefRecord(value)) return undefined;
  const rawName = value['name'];
  const rawFilename = value['filename'];
  const name =
    typeof rawName === 'string' && rawName !== ''
      ? rawName
      : typeof rawFilename === 'string' && rawFilename !== ''
        ? rawFilename
        : '';
  const mime = typeof value['mime'] === 'string' ? value['mime'] : '';
  const type = mime === '' ? '' : friendlyMediaType(mime);
  const byteSize = value['byteSize'];
  const size =
    typeof byteSize === 'number' && Number.isFinite(byteSize) ? bytesText(byteSize, locale) : '';
  const line = [name, type, size].filter((part) => part !== '').join(' · ');
  return line === '' ? MEDIA_NOUNS[locale].file : line;
}

/**
 * Thrown when a host `TimeslotClockProjector` returns a malformed non-`undefined` projection.
 *
 * A projector that declines to project a slot returns `undefined` (falling back to UTC); returning
 * an object with an invalid civil date, out-of-range or non-integer minutes, or a non-string
 * `zoneLabel` is a host contract error that fails loudly rather than painting corrupt clock text.
 */
class InvalidTimeslotClockProjectionError extends Error {
  override readonly name = 'InvalidTimeslotClockProjectionError';
}

function isMinuteOfDay(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1439;
}

/** Validates a non-`undefined` `TimeslotClockProjection` returned by a host projector. */
function validateTimeslotClockProjection(projection: unknown): TimeslotClockProjection {
  if (!isRecord(projection)) {
    throw new InvalidTimeslotClockProjectionError(
      'TimeslotClockProjector must return a projection object or undefined.',
    );
  }
  const localDate = projection['localDate'];
  if (typeof localDate !== 'string' || tryParsePlainDate(localDate) === undefined) {
    throw new InvalidTimeslotClockProjectionError(
      `TimeslotClockProjection.localDate must be a valid civil date (YYYY-MM-DD); received ${String(localDate)}.`,
    );
  }
  const startMinutes = projection['startMinutes'];
  if (!isMinuteOfDay(startMinutes)) {
    throw new InvalidTimeslotClockProjectionError(
      `TimeslotClockProjection.startMinutes must be an integer in 0..1439; received ${String(startMinutes)}.`,
    );
  }
  const endMinutes = projection['endMinutes'];
  if (!isMinuteOfDay(endMinutes)) {
    throw new InvalidTimeslotClockProjectionError(
      `TimeslotClockProjection.endMinutes must be an integer in 0..1439; received ${String(endMinutes)}.`,
    );
  }
  const zoneLabel = projection['zoneLabel'];
  if (zoneLabel !== undefined && typeof zoneLabel !== 'string') {
    throw new InvalidTimeslotClockProjectionError(
      `TimeslotClockProjection.zoneLabel must be a string or undefined; received ${typeof zoneLabel}.`,
    );
  }
  return {
    localDate,
    startMinutes,
    endMinutes,
    ...(zoneLabel === undefined ? {} : { zoneLabel }),
  };
}

/** Formats minutes since midnight (`0..1439`) as `HH:MM` using pure integer arithmetic. */
function formatMinutesClock(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

/**
 * A timeslot as a projected clock label (when the host installed a `TimeslotClockProjector` that
 * answers for this slot) or a self-consistent UTC label otherwise.
 *
 * Without a projector, `localDate` is the service-local civil date, so pairing it with digits
 * marked `UTC` could shift a cross-midnight slot to a different day. Deriving both the date words
 * and the clock digits from the UTC instants keeps the fallback honest without a timezone
 * database; a host projector supplies its own civil date, minute range, and optional zone label.
 */
function timeslotTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
  projectTimeslot?: TimeslotClockProjector,
): string | undefined {
  if (!isValidTimeslotRecord(value)) return undefined;
  if (projectTimeslot !== undefined) {
    const raw = projectTimeslot(value);
    if (raw !== undefined) {
      const projected = validateTimeslotClockProjection(raw);
      const dateText = formatCivilDate(projected.localDate, locale);
      const startText = formatMinutesClock(projected.startMinutes);
      const endText = formatMinutesClock(projected.endMinutes);
      const zone = projected.zoneLabel?.trim();
      const suffix = zone === undefined || zone === '' ? '' : ` ${zone}`;
      return `${dateText}${INSTANT_DATE_TIME_GLUE[locale]}${startText}–${endText}${suffix}`;
    }
  }
  const { start, end } = value;
  return `${formatCivilDate(start.slice(0, 10), locale)}${INSTANT_DATE_TIME_GLUE[locale]}${instantClock(start)}–${instantClock(end)} UTC`;
}

/** The order a locale writes the three date parts in a numeric signature line. */
type SignedDateOrder = 'day-first' | 'year-first' | 'day-dot';

const SIGNED_DATE_ORDER: Readonly<Record<HostCopyLocale, SignedDateOrder>> = {
  en: 'day-first',
  es: 'day-first',
  pt: 'day-first',
  fr: 'day-first',
  ar: 'day-first',
  de: 'day-dot',
  it: 'day-first',
  ru: 'day-dot',
  zh: 'year-first',
};

/**
 * A captured instant as the short civil reading a signature line states: `02/09/2026 11:00 UTC`,
 * `02.09.2026 11:00 UTC` or `2026/09/02 11:00 UTC`, by the locale's own order.
 */
function signedTimeText(iso: string, locale: HostCopyLocale): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/u.exec(iso);
  if (match === null) return iso;
  const year = match[1] ?? '';
  const month = match[2] ?? '';
  const day = match[3] ?? '';
  const order = SIGNED_DATE_ORDER[locale];
  let date: string;
  switch (order) {
    case 'year-first':
      date = `${year}/${month}/${day}`;
      break;
    case 'day-dot':
      date = `${day}.${month}.${year}`;
      break;
    case 'day-first':
      date = `${day}/${month}/${year}`;
      break;
    default:
      return assertNever(order);
  }
  return `${date} ${match[4] ?? ''}:${match[5] ?? ''} UTC`;
}

/** One locale's attestation formatter for a captured signature. */
type SignedFormatter = (at: string | undefined, covered: number | undefined) => string;

/** Per-locale signature attestation lines, matching `@azx-pbc/axiom-web` verbatim. */
const SIGNED_COPY: Readonly<Record<HostCopyLocale, SignedFormatter>> = {
  en: (at, covered) => {
    const parts = ['Signed'];
    if (at !== undefined) parts.push(signedTimeText(at, 'en'));
    if (covered !== undefined) {
      parts.push(
        countForm('en', covered, {
          one: `${String(covered)} field covered`,
          other: `${String(covered)} fields covered`,
        }),
      );
    }
    return parts.join(' · ');
  },
  es: (at, covered) => {
    const parts = ['Firmado'];
    if (at !== undefined) parts.push(signedTimeText(at, 'es'));
    if (covered !== undefined) {
      parts.push(
        countForm('es', covered, {
          one: `${String(covered)} campo cubierto`,
          other: `${String(covered)} campos cubiertos`,
        }),
      );
    }
    return parts.join(' · ');
  },
  pt: (at, covered) => {
    const parts = ['Assinado'];
    if (at !== undefined) parts.push(signedTimeText(at, 'pt'));
    if (covered !== undefined) {
      parts.push(
        countForm('pt', covered, {
          one: `${String(covered)} campo coberto`,
          other: `${String(covered)} campos cobertos`,
        }),
      );
    }
    return parts.join(' · ');
  },
  ar: (at, covered) => {
    const parts = ['موقّع'];
    if (at !== undefined) parts.push(signedTimeText(at, 'ar'));
    if (covered !== undefined) {
      parts.push(
        countedText('ar', covered, {
          zero: 'حقول مغطاة',
          one: 'حقل مغطى',
          two: 'حقلان مغطيان',
          few: 'حقول مغطاة',
          many: 'حقلًا مغطى',
          other: 'حقل مغطى',
        }),
      );
    }
    return parts.join(' · ');
  },
  fr: (at, covered) => {
    const parts = ['Signé'];
    if (at !== undefined) parts.push(signedTimeText(at, 'fr'));
    if (covered !== undefined) {
      parts.push(
        countForm('fr', covered, {
          one: `${String(covered)} champ couvert`,
          other: `${String(covered)} champs couverts`,
        }),
      );
    }
    return parts.join(' · ');
  },
  de: (at, covered) => {
    const parts = ['Unterschrieben'];
    if (at !== undefined) parts.push(signedTimeText(at, 'de'));
    if (covered !== undefined) {
      parts.push(
        countForm('de', covered, {
          one: `${String(covered)} Feld umfasst`,
          other: `${String(covered)} Felder umfasst`,
        }),
      );
    }
    return parts.join(' · ');
  },
  it: (at, covered) => {
    const parts = ['Firmato'];
    if (at !== undefined) parts.push(signedTimeText(at, 'it'));
    if (covered !== undefined) {
      parts.push(
        countForm('it', covered, {
          one: `${String(covered)} campo coperto`,
          other: `${String(covered)} campi coperti`,
        }),
      );
    }
    return parts.join(' · ');
  },
  ru: (at, covered) => {
    const parts = ['Подписано'];
    if (at !== undefined) parts.push(signedTimeText(at, 'ru'));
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
  zh: (at, covered) => {
    const parts = ['已签名'];
    if (at !== undefined) parts.push(signedTimeText(at, 'zh'));
    if (covered !== undefined) {
      parts.push(countForm('zh', covered, { other: `覆盖 ${String(covered)} 个字段` }));
    }
    return parts.join(' · ');
  },
};

/** Reads an own property without consulting the prototype chain. */
function ownMember(value: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.hasOwn(value, key) ? value[key] : undefined;
}

/** Whether a record matches the wire shape of a captured `signature_ref` value. */
function isSignatureRefRecord(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof ownMember(value, 'id') === 'string' &&
    typeof ownMember(value, 'mediaRefId') === 'string' &&
    typeof ownMember(value, 'signerRole') === 'string' &&
    typeof ownMember(value, 'signedAt') === 'string' &&
    typeof ownMember(value, 'dataHash') === 'string'
  );
}

/**
 * Formats a captured `signature_ref` through the locale's `signed` formatter.
 *
 * The wire `id` is an internal storage handle and is never output here.
 */
function signatureRefTextFor(
  value: Readonly<Record<string, unknown>>,
  signed: SignedFormatter,
  primitive?: Primitive,
): string | undefined {
  if (primitive !== 'signature_ref' && !isSignatureRefRecord(value)) return undefined;
  const rawSignedAt = ownMember(value, 'signedAt');
  const signedAt = typeof rawSignedAt === 'string' && rawSignedAt !== '' ? rawSignedAt : undefined;
  const rawTargets = ownMember(value, 'coveredTargets');
  const covered = Array.isArray(rawTargets) ? rawTargets.length : undefined;
  return signed(signedAt, covered);
}

/** Formats one structured wire record (money, address, coordinate, quantity, duration, media, signature, or timeslot). */
function structuredRecordText(
  value: Readonly<Record<string, unknown>>,
  locale: HostCopyLocale,
  primitive?: Primitive,
  projectTimeslot?: TimeslotClockProjector,
): string | undefined {
  return (
    moneyText(value, locale) ??
    addressTextFor(locale, value) ??
    coordinateTextFor(value, locale) ??
    quantityTextFor(value, locale) ??
    durationTextFor(value, locale) ??
    mediaRefTextFor(value, locale, primitive) ??
    signatureRefTextFor(value, SIGNED_COPY[locale], primitive) ??
    timeslotTextFor(value, locale, projectTimeslot)
  );
}

/**
 * The host's display text for booleans, lists, decimals, money amounts, addresses, coordinates,
 * quantities, durations, timeslots, dates, UTC instants, and row-array counts, without touching
 * `Intl`.
 *
 * Plain string primitives (such as a year `"2026"` or reference `"1234567"`) are never re-grouped.
 */
function displayFor(
  locale: HostCopyLocale,
  projectTimeslot?: TimeslotClockProjector,
): ValueDisplay {
  const words = YES_NO[locale];
  const separator = LIST_SEPARATOR[locale];
  const nouns = ROW_NOUNS[locale];
  const display: ValueDisplay = (value, primitive, itemPrimitive) => {
    if (isRecord(value) && primitive !== 'record') {
      const structured = structuredRecordText(value, locale, primitive, projectTimeslot);
      if (structured !== undefined) return structured;
    }
    if (typeof value === 'string') {
      if (primitive === 'decimal') {
        return isDecimalText(value) ? groupCanonicalNumericText(value, locale) : undefined;
      }
      if (primitive === 'date') {
        return isCivilDateText(value) ? formatCivilDate(value, locale) : undefined;
      }
      if (primitive === 'instant') {
        return isInstantText(value) ? formatInstantText(value, locale) : undefined;
      }
      if (primitive !== undefined) return undefined;
      if (isCivilDateText(value)) return formatCivilDate(value, locale);
      if (isInstantText(value)) return formatInstantText(value, locale);
      if (value.includes('.') && isDecimalText(value)) {
        return groupCanonicalNumericText(value, locale);
      }
      return undefined;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      const text = String(value);
      if (isDecimalText(text)) return groupCanonicalNumericText(text, locale);
    }
    if (typeof value === 'boolean') return value ? words.yes : words.no;
    if (Array.isArray(value)) {
      // A declared repeating-record array (`itemPrimitive === 'record'`) always summarizes as a
      // row count even when row member keys overlap with structured primitives such as duration.
      // Untyped arrays format structured value lists (money[], quantity[], duration[], address[],
      // coordinate[], media_ref[], signature_ref[], and timeslot[]) per item instead of summarizing
      // as rows, so a record this port can spell is never counted as an unreadable row. A record
      // shaped like a timeslot stays one even when its window is unreadable: it is a slot the
      // device cannot police, not a repeating record.
      const isRowArray =
        value.length > 0 &&
        (itemPrimitive === 'record'
          ? value.every(isRecord)
          : itemPrimitive === undefined &&
            value.every(
              (entry) =>
                isRecord(entry) &&
                !isMediaRefRecord(entry) &&
                !isSignatureRefRecord(entry) &&
                !isTimeslotRecord(entry) &&
                structuredRecordText(entry, locale) === undefined,
            ));
      if (isRowArray) {
        return countedText(locale, value.length, nouns);
      }
      return value
        .map((entry) =>
          entry === null
            ? ''
            : (display(entry, itemPrimitive) ?? renderValueText(entry, undefined, itemPrimitive)),
        )
        .join(separator);
    }
    return undefined;
  };
  return display;
}

/** The byte base this module's sizes use: 1000, not 1024, matching `@azx-pbc/axiom-web`. */
const BYTE_BASE = 1000;

interface ByteUnits {
  readonly b: string;
  readonly scaled: readonly [string, string, string, string];
}

const LATIN_BYTE_UNITS: ByteUnits = Object.freeze({
  b: 'B',
  scaled: ['KB', 'MB', 'GB', 'TB'] as const,
});

/** Byte-size unit symbols across all nine shipped locales, matching `@azx-pbc/axiom-web`. */
const BYTE_UNITS: Readonly<Record<HostCopyLocale, ByteUnits>> = Object.freeze({
  en: LATIN_BYTE_UNITS,
  es: LATIN_BYTE_UNITS,
  pt: LATIN_BYTE_UNITS,
  de: LATIN_BYTE_UNITS,
  it: LATIN_BYTE_UNITS,
  fr: Object.freeze({ b: 'o', scaled: ['ko', 'Mo', 'Go', 'To'] as const }),
  ru: Object.freeze({ b: 'Б', scaled: ['КБ', 'МБ', 'ГБ', 'ТБ'] as const }),
  ar: Object.freeze({
    b: 'بايت',
    scaled: ['كيلوبايت', 'ميغابايت', 'غيغابايت', 'تيرابايت'] as const,
  }),
  zh: Object.freeze({ b: '字节', scaled: ['KB', 'MB', 'GB', 'TB'] as const }),
});

/**
 * A byte count as the size a sentence states, in the locale's marks and unit symbols.
 *
 * The bound and the offending size pass through the same function, which is what makes
 * `Photo is 12 MB; the limit is 5 MB` compare two sizes rather than two integer byte counts.
 * Scales from B through TB (base 1000), promotes 999.95 rounding carries into the next unit, and
 * returns empty text for negative or non-finite counts, matching `@azx-pbc/axiom-web`.
 */
function bytesText(bytes: number, locale: HostCopyLocale): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const units = BYTE_UNITS[locale];
  let value = bytes;
  let unitIndex = 0;
  while (unitIndex < units.scaled.length && value >= BYTE_BASE) {
    value /= BYTE_BASE;
    unitIndex += 1;
  }
  let rounded = Math.round(value * 10) / 10;
  // Rounding can carry 999.95 into the next unit. Promote that carry before rendering so the
  // reader never sees 1,000 of a unit when the larger unit states the same size more clearly.
  if (rounded >= BYTE_BASE && unitIndex < units.scaled.length) {
    rounded /= BYTE_BASE;
    unitIndex += 1;
  }
  const unit =
    unitIndex === 0
      ? units.b
      : (units.scaled[unitIndex - 1] ?? units.scaled[units.scaled.length - 1]);
  const canonical = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  const text = groupCanonicalNumericText(canonical, locale);
  return `${text} ${unit}`;
}

/** The offending size and the declared bound, each in the sentence's own units. */
function mediaSizeParts(
  limit: readonly string[] | number,
  value: string | number,
  locale: HostCopyLocale,
): { readonly size: string; readonly bound: string } {
  return {
    size: typeof value === 'number' ? bytesText(value, locale) : value,
    bound: typeof limit === 'number' ? bytesText(limit, locale) : limit.join(', '),
  };
}

/**
 * The locales this catalogue carries, in the order the tables state them.
 *
 * It is the same order and set as `@azx-pbc/axiom-web`'s `FORM_COPY_LOCALES`; the parity gate holds
 * the two lists equal, so a locale the reference renderer carries and this example does not is a
 * failing case rather than a silent English fallback. The tuple and the tag resolver that reads it
 * live in `locale.ts`, because the confirmation panel's chrome is keyed by the same nine.
 */
export { HOST_COPY_LOCALES } from './locale.js';
export type { HostCopyLocale } from './locale.js';

/*
 * Media types as words, mirroring `@azx-pbc/axiom-web`'s `format/media-type` door.
 *
 * A native bundle must not carry the DOM renderer, so this table is duplicated rather than
 * imported; `test/a11y/copy-parity.test.ts` holds the resulting sentences equal to the
 * reference's in every locale, which is what keeps the two copies one decision.
 */

type MediaNoun = 'image' | 'audio' | 'video' | 'file';

interface MediaTypeName {
  readonly name: string;
  /** The badge/line label when it differs from the sentence name (for example `TXT` vs `plain-text`). */
  readonly shortName?: string;
  readonly noun: MediaNoun;
}

const MEDIA_TYPES: ReadonlyMap<string, MediaTypeName> = new Map<string, MediaTypeName>([
  ['image/jpeg', { name: 'JPEG', noun: 'image' }],
  ['image/jpg', { name: 'JPEG', noun: 'image' }],
  ['image/png', { name: 'PNG', noun: 'image' }],
  ['image/gif', { name: 'GIF', noun: 'image' }],
  ['image/webp', { name: 'WebP', noun: 'image' }],
  ['image/heic', { name: 'HEIC', noun: 'image' }],
  ['image/heif', { name: 'HEIF', noun: 'image' }],
  ['image/svg+xml', { name: 'SVG', noun: 'image' }],
  ['image/bmp', { name: 'BMP', noun: 'image' }],
  ['image/tiff', { name: 'TIFF', noun: 'image' }],
  ['image/avif', { name: 'AVIF', noun: 'image' }],
  ['audio/mpeg', { name: 'MP3', noun: 'audio' }],
  ['audio/aac', { name: 'AAC', noun: 'audio' }],
  ['audio/mp4', { name: 'M4A', noun: 'audio' }],
  ['audio/ogg', { name: 'Ogg', noun: 'audio' }],
  ['audio/opus', { name: 'Opus', noun: 'audio' }],
  ['audio/wav', { name: 'WAV', noun: 'audio' }],
  ['audio/x-wav', { name: 'WAV', noun: 'audio' }],
  ['audio/webm', { name: 'WebM', noun: 'audio' }],
  ['audio/flac', { name: 'FLAC', noun: 'audio' }],
  ['video/mp4', { name: 'MP4', noun: 'video' }],
  ['video/webm', { name: 'WebM', noun: 'video' }],
  ['video/quicktime', { name: 'QuickTime', noun: 'video' }],
  ['video/ogg', { name: 'Ogg', noun: 'video' }],
  ['application/pdf', { name: 'PDF', noun: 'file' }],
  ['application/zip', { name: 'ZIP', noun: 'file' }],
  ['application/json', { name: 'JSON', noun: 'file' }],
  ['application/xml', { name: 'XML', noun: 'file' }],
  ['text/plain', { name: 'plain-text', shortName: 'TXT', noun: 'file' }],
  ['text/csv', { name: 'CSV', noun: 'file' }],
  ['application/msword', { name: 'Word', noun: 'file' }],
  [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    { name: 'Word', noun: 'file' },
  ],
  ['application/vnd.ms-excel', { name: 'Excel', noun: 'file' }],
  [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    { name: 'Excel', noun: 'file' },
  ],
  ['application/octet-stream', { name: 'binary', shortName: 'Binary', noun: 'file' }],
]);

interface NounWords {
  readonly image: string;
  readonly imagePlural: string;
  readonly audio: string;
  readonly audioPlural: string;
  readonly video: string;
  readonly videoPlural: string;
  readonly file: string;
  readonly filePlural: string;
}

const MEDIA_NOUNS: Readonly<Record<HostCopyLocale, NounWords>> = {
  en: {
    image: 'image',
    imagePlural: 'images',
    audio: 'audio file',
    audioPlural: 'audio files',
    video: 'video',
    videoPlural: 'videos',
    file: 'file',
    filePlural: 'files',
  },
  es: {
    image: 'imagen',
    imagePlural: 'imágenes',
    audio: 'archivo de audio',
    audioPlural: 'archivos de audio',
    video: 'vídeo',
    videoPlural: 'vídeos',
    file: 'archivo',
    filePlural: 'archivos',
  },
  pt: {
    image: 'imagem',
    imagePlural: 'imagens',
    audio: 'ficheiro de áudio',
    audioPlural: 'ficheiros de áudio',
    video: 'vídeo',
    videoPlural: 'vídeos',
    file: 'ficheiro',
    filePlural: 'ficheiros',
  },
  fr: {
    image: 'image',
    imagePlural: 'images',
    audio: 'fichier audio',
    audioPlural: 'fichiers audio',
    video: 'vidéo',
    videoPlural: 'vidéos',
    file: 'fichier',
    filePlural: 'fichiers',
  },
  ar: {
    image: 'صورة',
    imagePlural: 'صور',
    audio: 'ملف صوتي',
    audioPlural: 'ملفات صوتية',
    video: 'فيديو',
    videoPlural: 'مقاطع فيديو',
    file: 'ملف',
    filePlural: 'ملفات',
  },
  de: {
    image: 'Bild',
    imagePlural: 'Bilder',
    audio: 'Audiodatei',
    audioPlural: 'Audiodateien',
    video: 'Video',
    videoPlural: 'Videos',
    file: 'Datei',
    filePlural: 'Dateien',
  },
  it: {
    image: 'immagine',
    imagePlural: 'immagini',
    audio: 'file audio',
    audioPlural: 'file audio',
    video: 'video',
    videoPlural: 'video',
    file: 'file',
    filePlural: 'file',
  },
  ru: {
    image: 'изображение',
    imagePlural: 'изображения',
    audio: 'аудиофайл',
    audioPlural: 'аудиофайлы',
    video: 'видео',
    videoPlural: 'видеофайлы',
    file: 'файл',
    filePlural: 'файлы',
  },
  zh: {
    image: '图片',
    imagePlural: '图片',
    audio: '音频文件',
    audioPlural: '音频文件',
    video: '视频',
    videoPlural: '视频',
    file: '文件',
    filePlural: '文件',
  },
};

const UNKNOWN_TYPE: Readonly<
  Record<HostCopyLocale, { readonly one: string; readonly many: string }>
> = {
  en: {
    one: 'a type this field does not take',
    many: 'other file types',
  },
  es: {
    one: 'un tipo que este campo no admite',
    many: 'otros tipos de archivo',
  },
  pt: {
    one: 'um tipo que este campo não aceita',
    many: 'outros tipos de ficheiro',
  },
  fr: {
    one: "un type que ce champ n'accepte pas",
    many: "d'autres types de fichier",
  },
  ar: {
    one: 'نوع لا يقبله هذا الحقل',
    many: 'أنواع ملفات أخرى',
  },
  de: {
    one: 'ein Typ, den dieses Feld nicht annimmt',
    many: 'andere Dateitypen',
  },
  it: {
    one: 'un tipo che questo campo non accetta',
    many: 'altri tipi di file',
  },
  ru: {
    one: 'тип, который это поле не принимает',
    many: 'другие типы файлов',
  },
  zh: {
    one: '此字段不接受的文件类型',
    many: '其他文件类型',
  },
};

const MEDIA_GENDER: Readonly<Record<HostCopyLocale, Readonly<Record<MediaNoun, 'f' | 'm' | 'n'>>>> =
  {
    en: { image: 'n', audio: 'n', video: 'n', file: 'n' },
    es: { image: 'f', audio: 'm', video: 'm', file: 'm' },
    pt: { image: 'f', audio: 'm', video: 'm', file: 'm' },
    fr: { image: 'f', audio: 'm', video: 'f', file: 'm' },
    ar: { image: 'f', audio: 'm', video: 'm', file: 'm' },
    de: { image: 'n', audio: 'f', video: 'n', file: 'f' },
    it: { image: 'f', audio: 'm', video: 'm', file: 'm' },
    ru: { image: 'n', audio: 'm', video: 'n', file: 'm' },
    zh: { image: 'n', audio: 'n', video: 'n', file: 'n' },
  };

function mediaTypeOf(entry: string): string {
  const trimmed = entry.trim().toLowerCase();
  const base = (trimmed.split(';')[0] ?? '').trim();
  return base.startsWith('.') ? (MEDIA_EXTENSION_TYPES.get(base) ?? '') : base;
}

/**
 * The English type names that are read as letters rather than as a word.
 *
 * Every one begins with a letter whose spoken name starts with a vowel sound (`em`, `es`, `ex`),
 * so the sentence needs `an`. The list is closed because the table it describes is: an
 * orthographic rule over capitalized names cannot tell a spelled initialism (`MP3`) from an
 * acronym a reader says as a word (`FLAC`, `WAV`, `ZIP`), and calling `an FLAC audio file` is
 * the defect such a rule produces. A name this set does not carry takes the article its first
 * letter asks for.
 */
const LETTER_READ_NAMES: ReadonlySet<string> = new Set(['M4A', 'MP3', 'MP4', 'SVG', 'XML']);

function namedMediaType(entry: string): MediaTypeName | undefined {
  const type = mediaTypeOf(entry);
  return type === '' ? undefined : MEDIA_TYPES.get(type);
}

function mediaArticle(locale: HostCopyLocale, noun: MediaNoun, name: string): string {
  switch (locale) {
    case 'en':
      // A vowel letter is a vowel sound here (`an Opus`, `an AVIF`); the closed set is what names
      // the letters whose written form does not show the sound.
      return /^[aeiou]/iu.test(name) || LETTER_READ_NAMES.has(name) ? 'an' : 'a';
    case 'es':
      return MEDIA_GENDER.es[noun] === 'f' ? 'una' : 'un';
    case 'pt':
      return MEDIA_GENDER.pt[noun] === 'f' ? 'uma' : 'um';
    case 'fr':
      return MEDIA_GENDER.fr[noun] === 'f' ? 'une' : 'un';
    case 'de':
      return MEDIA_GENDER.de[noun] === 'f' ? 'eine' : 'ein';
    case 'it':
      return MEDIA_GENDER.it[noun] === 'f' ? 'una' : 'un';
    case 'ar':
    case 'ru':
    case 'zh':
      return '';
  }
}

function mediaNameFirst(locale: HostCopyLocale): boolean {
  return locale === 'en' || locale === 'zh';
}

function mediaTypeNameIn(locale: HostCopyLocale, mediaType: string): string {
  const named = namedMediaType(mediaType);
  if (named === undefined) return UNKNOWN_TYPE[locale].one;
  const noun = MEDIA_NOUNS[locale][named.noun];
  const article = mediaArticle(locale, named.noun, named.name);
  if (mediaNameFirst(locale)) {
    return article === '' ? `${named.name} ${noun}` : `${article} ${named.name} ${noun}`;
  }
  if (locale === 'de') return `${article} ${named.name}-${noun}`;
  if (locale === 'it' && article === 'una' && /^[aeiou]/iu.test(noun)) {
    return `un'${noun} ${named.name}`;
  }
  return article === '' ? `${noun} ${named.name}` : `${article} ${noun} ${named.name}`;
}

function mediaPluralOf(locale: HostCopyLocale, noun: MediaNoun): string {
  switch (noun) {
    case 'image':
      return MEDIA_NOUNS[locale].imagePlural;
    case 'audio':
      return MEDIA_NOUNS[locale].audioPlural;
    case 'video':
      return MEDIA_NOUNS[locale].videoPlural;
    case 'file':
      return MEDIA_NOUNS[locale].filePlural;
  }
}

function mediaTypePluralIn(locale: HostCopyLocale, mediaType: string): string {
  const named = namedMediaType(mediaType);
  if (named === undefined) return UNKNOWN_TYPE[locale].many;
  const noun = mediaPluralOf(locale, named.noun);
  if (mediaNameFirst(locale)) return `${named.name} ${noun}`;
  if (locale === 'de') return `${named.name}-${noun}`;
  return `${noun} ${named.name}`;
}

function mediaSeparatorIn(locale: HostCopyLocale): string {
  switch (locale) {
    case 'en':
      return ' or ';
    case 'es':
      return ' o ';
    case 'pt':
      return ' ou ';
    case 'fr':
      return ' ou ';
    case 'ar':
      return ' أو ';
    case 'de':
      return ' oder ';
    case 'it':
      return ' o ';
    case 'ru':
      return ' или ';
    case 'zh':
      return '或';
  }
}

const CATALOGUE: Readonly<Record<HostCopyLocale, CopyTable>> = {
  en: {
    required: (label, rowName) =>
      rowName === undefined ? `${label} is required` : `${label} in ${rowName} is required`,
    cardinality: (label, bound, count, limit) => {
      if (bound === 'minItems' && limit === 0) return undefined;
      const limitNoun = countForm('en', limit, { one: 'entry', other: 'entries' });
      const countNoun = countForm('en', count, { one: 'entry', other: 'entries' });
      return bound === 'minItems'
        ? `${label} needs at least ${String(limit)} ${limitNoun}. It has ${String(count)} ${countNoun}.`
        : `${label} allows at most ${String(limit)} ${limitNoun}. It has ${String(count)} ${countNoun}.`;
    },
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('en', entry)).join(mediaSeparatorIn('en'))
          : String(limit);
        return `${label} takes ${admitted}. The file is ${mediaTypeNameIn('en', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'en');
      return member === 'minBytes'
        ? `${label} is ${size}; the minimum is ${bound}.`
        : `${label} is ${size}; the limit is ${bound}.`;
    },
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      const expectedNoun = countForm('en', expected, { one: 'row', other: 'rows' });
      const actualNoun = countForm('en', actual, { one: 'row', other: 'rows' });
      return reason === undefined
        ? `${label}: expected ${String(expected)} ${expectedNoun} from ${source}; the record has ${String(actual)} ${actualNoun}.`
        : reason === 'ceiling'
          ? `${label}: the row count ${source} exceeds the limit of ${String(ceiling ?? expected)}.`
          : `${label}: the row count ${source} is not a valid whole number.`;
    },
    invalidValue: (label) => `${label} no longer has that choice. Pick another one.`,
    unavailableOption: (label) => `${label} is not available for this answer. Pick another option.`,
    emptyOptions: () => 'This field has no options.',
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Complete the required earlier fields to see options.'
        : `Answer ${labels.join(LIST_SEPARATOR.en)} first to see options.`,
    undeterminedOption: (label, optionLabel, cause) => {
      const because =
        cause === 'deferred'
          ? 'The server has not answered yet.'
          : 'The check could not be answered here.';
      return `Could not check whether ${optionLabel} is available for ${label}. ${because}`;
    },
    loadingOptions: () => 'Loading options…',
    optionsFailed: () => 'The options did not load.',
    loadMoreOptions: () => 'Load more options',
    deferredValue: () => 'The server did not send this value. You can still answer the field.',
    withheldMessage: () => 'This entry does not meet a restricted requirement.',
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} still needs an answer.`
        : `${label} in ${rowName} still needs an answer.`,
    notEditable: (label, access) => {
      switch (access) {
        case 'masked':
          return `${label} is hidden here.`;
        case 'hidden':
          return `${label} is not shown.`;
        case 'write_only':
          return `You can add ${label}, but you cannot read it back.`;
        case 'read_only':
        case 'read_write':
          return `${label} is not editable`;
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: two rows share the same key. Change one so each row is distinct.`
        : `${label}: another row already uses ${rowName}. Pick a different one.`,
    sectionToggle: (title, expanded) =>
      title === undefined
        ? `${expanded ? 'Hide' : 'Show'} this section`
        : `${expanded ? 'Hide' : 'Show'} ${title}`,
    stepsLabel: () => 'Steps',
    stepAnnouncement: (position, total, title) =>
      `Step ${String(position)} of ${String(total)}: ${title}`,
    stepStateCurrent: () => 'current step',
    stepStateComplete: () => 'complete',
    stepStateUnvisited: () => 'not started',
    stepStateBlocked: (count) =>
      countForm('en', count, {
        one: `${String(count)} problem to fix`,
        other: `${String(count)} problems to fix`,
      }),
    rowsEmpty: () => 'No rows yet.',
    nestedListRefused: () =>
      'This list contains another list, and this form cannot show that yet. Move the inner list to the top level.',
    rowRemoved: (count) =>
      count === 0
        ? 'Row removed. No rows remain.'
        : countForm('en', count, {
            one: `Row removed. ${String(count)} row remains.`,
            other: `Row removed. ${String(count)} rows remain.`,
          }),
    rowAtPosition: (position) => `row ${String(position)}`,
    addRow: () => 'Add row',
    removeRow: (name) => `Remove row ${name}`,
    rowRemoveFailed: () => 'The row was not removed.',
    rowAddFailed: () => 'The row was not added.',
    rowRefused: () => 'the form did not accept the change',
    signed: SIGNED_COPY.en,
    captureSignature: (label) => `Sign ${label}`,
    captureFailed: () => 'No signature was captured.',
    signerFailed: () => 'The signature pad stopped responding.',
    attachMedia: () => 'Attach file',
    removeMedia: (name) => `Remove ${name}`,
    mediaFailed: () => 'The file was not attached.',
    scanBarcode: (label) => `Scan barcode for ${label}`,
    barcodeScanning: () => 'Scanning barcode…',
    barcodeFailed: () => 'The barcode could not be scanned. Enter the code manually instead.',
    positionCapture: (label) => `Use my location for ${label}`,
    positionRequesting: () => 'Requesting your location…',
    positionIdleHint: () => 'Use your current location, or enter the coordinates below.',
    positionManualHint: () => 'Enter the coordinates below.',
    positionDenied: () => 'Location permission was denied. Enter the coordinates below instead.',
    positionUnavailable: () =>
      'This device cannot provide a location. Enter the coordinates below instead.',
    positionTimedOut: () => 'The location request timed out. Enter the coordinates below instead.',
    positionFailed: () => 'The location could not be read.',
    positionInvalidReading: () =>
      'The device returned a position outside the valid range. Enter the coordinates below instead.',
    screenUnavailable: (_screenId) =>
      'This form cannot be submitted yet. One of its checks could not be decided, so try again when the connection returns.',
    formRenderError: () =>
      'This form could not be displayed. The answers already entered are still held.',
    durationUnit: (unit) => DURATION_UNIT_LABELS.en[unit],
    buffer: (reason, params) => bufferText('en', reason, params),
    display: displayFor('en'),
    requiredMarker: () => 'required',
    rankMoveUp: (label) => `Move ${label} up`,
    rankMoveDown: (label) => `Move ${label} down`,
    rankRemove: (label) => `Remove ${label}`,
    rankMoved: (label, position, total) =>
      `${label} is now at position ${String(position)} of ${String(total)}.`,
    rowAdded: (position, total) => {
      const noun = countForm('en', total, { one: 'row', other: 'rows' });
      return `Row ${String(position)} added. The list now has ${String(total)} ${noun}.`;
    },
    integerStep: (label, direction) =>
      direction === 'increase' ? `Increase ${label}` : `Decrease ${label}`,
    coordinateLatitude: () => 'Latitude',
    coordinateLongitude: () => 'Longitude',
    coordinateRange: (low, high) => `Between ${low} and ${high}`,
    coordinateOutOfRange: (member, low, high) =>
      `Enter a ${member.toLowerCase()} between ${low} and ${high}.`,
    coordinateNotDecimal: (member) => `${member}: enter a decimal number, for example -33.8688.`,
    positionClear: (label) => `Clear ${label}`,
    noMatches: () => 'No options match that search.',
    searchOptions: (label) => `Search ${label}`,
    stepPrevious: () => 'Previous',
    stepNext: () => 'Next',
    timeFormat: () => 'Use the format HH:MM or HH:MM:SS.',
    instantFormat: () => 'Use the format YYYY-MM-DDTHH:mm:ss.sssZ.',
    addressLine1: () => 'Line 1',
    addressLine2: () => 'Line 2',
    addressCity: () => 'City',
    addressRegion: () => 'Region / state',
    addressPostalCode: () => 'Postal code',
    addressCountry: () => 'Country',
    cacheLoading: () => 'Opening the cached form…',
    cacheOpenFailed: () => 'This form cannot be opened from the cache.',
    cacheOpenFailedDetail: () =>
      'The saved copy could not be read. Try again, and check for an update if it keeps failing.',
    cacheReopenFailed: () =>
      'The cache could not be reopened. Your answers are still on this screen.',
    cacheOffline: () => 'This form cannot be opened offline.',
    cacheRetry: () => 'Try again',
    cacheSubmit: () => 'Submit',
    cacheSubmitWriteFailed: () =>
      'The cache refused the write. Your answers are still on this screen, so try again.',
    cacheSubmitInvalid: () =>
      'The form could not be submitted. Check the highlighted fields and try again.',
    cacheSavedQueued: () => 'Saved on this device. It will send when you are back online.',
    cacheSavedExisting: () =>
      'This was already saved on this device. It will send when you are back online.',
    cacheDraftTitle: () => 'Resume your saved answers?',
    cacheDraftBody: (updatedAt) =>
      `You have saved answers from ${formatDraftTimestamp(updatedAt, 'en')}. You can resume them or start fresh.`,
    cacheDraftResume: () => 'Resume saved answers',
    cacheDraftDiscard: () => 'Start fresh',
    cacheDraftDiscardFailed: () =>
      'Your saved answers could not be deleted. They are still on this device, so try again.',
    cacheDraftReadFailed: () =>
      'Your saved answers could not be read. Nothing was replaced on this device, so try again.',
    signatureUnavailable: (label) => `${label} cannot be signed on this device.`,
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'The saved form does not match the expected copy. Check for an update and try again.';
        case 'no_record_date':
          return 'This form needs a record date to open offline. Open it with a date set.';
        case 'table_digest_missing':
          return 'A table this form needs cannot be verified on this device. Check for an update and try again.';
        case 'table_digest_mismatch':
          return 'A saved table does not match the form that pins it. Check for an update and try again.';
        case 'table_missing':
          return 'A table this form needs is not saved on this device yet. Check for an update and try again.';
        case 'table_stale':
          return 'A saved table is out of date for this record. Check for an update and try again.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'The saved form does not match the expected copy, so it was not installed. Check for an update and try again.';
        case 'artifact_conflict':
          return 'A different copy of this form is already saved on this device. Check for an update and try again.';
        case 'dataset_digest_mismatch':
          return 'A table does not match the form that pins it, so nothing was installed. Check for an update and try again.';
        case 'dataset_conflict':
          return 'A different copy of a table is already saved on this device. Check for an update and try again.';
        case 'dataset_unpinned':
          return 'The update carries a table this form does not use, so nothing was installed. Check for an update and try again.';
      }
    },
  },
  es: {
    required: (label, rowName) =>
      rowName === undefined ? `${label} es obligatorio` : `${label} en ${rowName} es obligatorio`,
    cardinality: (label, bound, count, limit) => {
      if (bound === 'minItems' && limit === 0) return undefined;
      const noun = (value: number): string =>
        countForm('es', value, { one: 'fila', other: 'filas' });
      return bound === 'minItems'
        ? `${label} necesita al menos ${String(limit)} ${noun(limit)}. Tiene ${String(count)} ${noun(count)}.`
        : `${label} permite como máximo ${String(limit)} ${noun(limit)}. Tiene ${String(count)} ${noun(count)}.`;
    },
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('es', entry)).join(mediaSeparatorIn('es'))
          : String(limit);
        return `${label} acepta ${admitted}. El archivo es ${mediaTypeNameIn('es', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'es');
      return member === 'minBytes'
        ? `${label} pesa ${size}; el mínimo es ${bound}.`
        : `${label} pesa ${size}; el límite es ${bound}.`;
    },
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      const noun = (value: number): string =>
        countForm('es', value, { one: 'fila', other: 'filas' });
      return reason === undefined
        ? `${label}: se esperaban ${String(expected)} ${noun(expected)} de ${source}; el registro tiene ${String(actual)} ${noun(actual)}.`
        : reason === 'ceiling'
          ? `${label}: el recuento ${source} supera el límite de ${String(ceiling ?? expected)}.`
          : `${label}: el recuento ${source} no es un número entero válido.`;
    },
    invalidValue: (label) => `${label} ya no ofrece ese valor`,
    unavailableOption: (label) => `${label} no se puede elegir con este registro`,
    emptyOptions: () => 'No se ofrece ninguna opción.',
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Completa los campos previos necesarios para ver las opciones.'
        : `Responde primero a ${labels.join(LIST_SEPARATOR.es)} para ver las opciones.`,
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `No se pudo comprobar si ${optionLabel} está disponible para ${label}. El servidor aún no ha respondido.`
        : `No se pudo comprobar si ${optionLabel} está disponible para ${label}. La comprobación no se pudo resolver aquí.`,
    loadingOptions: () => 'Cargando opciones…',
    optionsFailed: () => 'Las opciones no se cargaron.',
    loadMoreOptions: () => 'Cargar más opciones',
    deferredValue: () =>
      'Pendiente: el servidor retuvo este valor, así que aquí no se ha respondido.',
    withheldMessage: () => 'Esta entrada no cumple con un requisito restringido.',
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} aún necesita una respuesta.`
        : `${label} en ${rowName} aún necesita una respuesta.`,
    notEditable: (label, access) => {
      switch (access) {
        case 'masked':
          return `${label}: el valor está oculto para ti`;
        case 'hidden':
          return `${label}: el valor no se muestra`;
        case 'write_only':
          return `${label}: puedes añadir un valor pero no volver a leerlo`;
        case 'read_only':
        case 'read_write':
          return `${label} no se puede editar`;
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: dos filas comparten la misma clave. Cambia una para que cada fila sea distinta.`
        : `${label}: otra fila ya usa ${rowName}. Elige una diferente.`,
    sectionToggle: (title, expanded) =>
      title === undefined
        ? `${expanded ? 'Ocultar' : 'Mostrar'} sección`
        : `${title}: ${expanded ? 'ocultar' : 'mostrar'}`,
    stepsLabel: () => 'Pasos',
    stepAnnouncement: (position, total, title) =>
      `Paso ${String(position)} de ${String(total)}: ${title}`,
    stepStateCurrent: () => 'página actual',
    stepStateComplete: () => 'completada',
    stepStateUnvisited: () => 'aún no visitada',
    stepStateBlocked: (count) =>
      countForm('es', count, {
        one: `${String(count)} por corregir`,
        other: `${String(count)} por corregir`,
      }),
    rowsEmpty: () => 'No hay filas.',
    nestedListRefused: () =>
      'Esta lista contiene filas dentro de filas, y esta versión aún no puede mostrarlo. Mueve la lista interior al nivel superior del formulario.',
    rowRemoved: (count) =>
      count === 0
        ? 'Fila eliminada. No quedan filas.'
        : countForm('es', count, {
            one: `Fila eliminada. ${String(count)} fila queda.`,
            other: `Fila eliminada. ${String(count)} filas quedan.`,
          }),
    rowAtPosition: (position) => `en la posición ${String(position)}`,
    addRow: () => 'Añadir fila',
    removeRow: (name) => `Eliminar la fila ${name}`,
    rowRemoveFailed: () => 'La fila no se eliminó.',
    rowAddFailed: () => 'La fila no se añadió.',
    rowRefused: () => 'el registro rechazó el cambio',
    signed: SIGNED_COPY.es,
    captureSignature: (label) => `Firmar ${label}`,
    captureFailed: () => 'No se capturó ninguna firma.',
    signerFailed: () => 'El panel de firma dejó de responder.',
    attachMedia: () => 'Adjuntar archivo',
    removeMedia: (name) => `Quitar ${name}`,
    mediaFailed: () => 'El archivo no se adjuntó.',
    scanBarcode: (label) => `Escanear el código de barras de ${label}`,
    barcodeScanning: () => 'Escaneando el código de barras…',
    barcodeFailed: () =>
      'No se pudo escanear el código de barras. Introduce el código manualmente.',
    positionCapture: (label) => `Usar mi ubicación para ${label}`,
    positionRequesting: () => 'Solicitando tu ubicación…',
    positionIdleHint: () => 'Usa tu ubicación actual o introduce las coordenadas abajo.',
    positionManualHint: () => 'Introduce las coordenadas abajo.',
    positionDenied: () => 'Se denegó el permiso de ubicación. Introduce las coordenadas abajo.',
    positionUnavailable: () =>
      'Este dispositivo no puede proporcionar una ubicación. Introduce las coordenadas abajo.',
    positionTimedOut: () =>
      'La solicitud de ubicación agotó el tiempo de espera. Introduce las coordenadas abajo.',
    positionFailed: () => 'No se pudo leer la ubicación.',
    positionInvalidReading: () =>
      'El dispositivo devolvió una posición fuera del rango válido. Introduce las coordenadas abajo.',
    screenUnavailable: (screenId) => `Este formulario no se puede enviar (${screenId}).`,
    formRenderError: () =>
      'No se pudo mostrar este formulario. Las respuestas ya introducidas se conservan.',
    durationUnit: (unit) => DURATION_UNIT_LABELS.es[unit],
    buffer: (reason, params) => bufferText('es', reason, params),
    display: displayFor('es'),
    requiredMarker: () => 'obligatorio',
    rankMoveUp: (label) => `Subir ${label}`,
    rankMoveDown: (label) => `Bajar ${label}`,
    rankRemove: (label) => `Quitar ${label}`,
    rankMoved: (label, position, total) =>
      `${label} ahora está en la posición ${String(position)} de ${String(total)}.`,
    rowAdded: (position, total) => `Fila ${String(position)} de ${String(total)} añadida.`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Aumentar ${label}` : `Disminuir ${label}`,
    coordinateLatitude: () => 'Latitud',
    coordinateLongitude: () => 'Longitud',
    coordinateRange: (low, high) => `Entre ${low} y ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} debe estar entre ${low} y ${high}.`,
    coordinateNotDecimal: (member) => `${member}: usa un número decimal, por ejemplo -33.8688.`,
    positionClear: (label) => `Borrar ${label}`,
    noMatches: () => 'Ninguna opción coincide con esa búsqueda.',
    searchOptions: (label) => `Buscar en ${label}`,
    stepPrevious: () => 'Anterior',
    stepNext: () => 'Siguiente',
    timeFormat: () => 'Usa el formato HH:MM o HH:MM:SS.',
    instantFormat: () => 'Usa el formato AAAA-MM-DDTHH:mm:ss.sssZ.',
    addressLine1: () => 'Línea 1',
    addressLine2: () => 'Línea 2',
    addressCity: () => 'Ciudad',
    addressRegion: () => 'Región / provincia',
    addressPostalCode: () => 'Código postal',
    addressCountry: () => 'País',
    cacheLoading: () => 'Abriendo el formulario guardado…',
    cacheOpenFailed: () => 'Este formulario no se puede abrir desde la memoria.',
    cacheOpenFailedDetail: () =>
      'La copia guardada no se pudo leer. Inténtalo de nuevo y busca una actualización si sigue fallando.',
    cacheReopenFailed: () =>
      'No se pudo volver a abrir la memoria. Tus respuestas siguen en esta pantalla.',
    cacheOffline: () => 'Este formulario no se puede abrir sin conexión.',
    cacheRetry: () => 'Reintentar',
    cacheSubmit: () => 'Enviar',
    cacheSubmitWriteFailed: () =>
      'La memoria rechazó el guardado. Tus respuestas siguen en esta pantalla, así que inténtalo de nuevo.',
    cacheSubmitInvalid: () =>
      'El formulario no se pudo enviar. Revisa los campos marcados e inténtalo de nuevo.',
    cacheSavedQueued: () =>
      'Guardado en este dispositivo. Se enviará cuando vuelvas a tener conexión.',
    cacheSavedExisting: () =>
      'Esto ya estaba guardado en este dispositivo. Se enviará cuando vuelvas a tener conexión.',
    cacheDraftTitle: () => '¿Quieres continuar con tus respuestas guardadas?',
    cacheDraftBody: (updatedAt) =>
      `Tienes respuestas guardadas de ${formatDraftTimestamp(updatedAt, 'es')}. Puedes continuar con ellas o empezar de nuevo.`,
    cacheDraftResume: () => 'Continuar con las respuestas guardadas',
    cacheDraftDiscard: () => 'Empezar de nuevo',
    cacheDraftDiscardFailed: () =>
      'No se pudieron borrar tus respuestas guardadas. Siguen en este dispositivo, así que inténtalo de nuevo.',
    cacheDraftReadFailed: () =>
      'No se pudieron leer tus respuestas guardadas. No se reemplazó nada en este dispositivo, así que inténtalo de nuevo.',
    signatureUnavailable: (label) => `${label} no se puede firmar en este dispositivo.`,
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'El formulario guardado no coincide con la copia esperada. Busca una actualización e inténtalo de nuevo.';
        case 'no_record_date':
          return 'Este formulario necesita una fecha de registro para abrirse sin conexión. Ábrelo con una fecha indicada.';
        case 'table_digest_missing':
          return 'Una tabla que este formulario necesita no se puede verificar en este dispositivo. Busca una actualización e inténtalo de nuevo.';
        case 'table_digest_mismatch':
          return 'Una tabla guardada no coincide con el formulario que la usa. Busca una actualización e inténtalo de nuevo.';
        case 'table_missing':
          return 'Una tabla que este formulario necesita aún no está guardada en este dispositivo. Busca una actualización e inténtalo de nuevo.';
        case 'table_stale':
          return 'Una tabla guardada está desactualizada para este registro. Busca una actualización e inténtalo de nuevo.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'El formulario guardado no coincide con la copia esperada, así que no se instaló. Busca una actualización e inténtalo de nuevo.';
        case 'artifact_conflict':
          return 'Ya hay otra copia de este formulario guardada en este dispositivo. Busca una actualización e inténtalo de nuevo.';
        case 'dataset_digest_mismatch':
          return 'Una tabla no coincide con el formulario que la usa, así que no se instaló nada. Busca una actualización e inténtalo de nuevo.';
        case 'dataset_conflict':
          return 'Ya hay otra copia de una tabla guardada en este dispositivo. Busca una actualización e inténtalo de nuevo.';
        case 'dataset_unpinned':
          return 'La actualización trae una tabla que este formulario no usa, así que no se instaló nada. Busca una actualización e inténtalo de nuevo.';
      }
    },
  },
  pt: {
    required: (label, rowName) =>
      rowName === undefined ? `${label} é obrigatório` : `${label} em ${rowName} é obrigatório`,
    cardinality: (label, bound, count, limit) => {
      if (bound === 'minItems' && limit === 0) return undefined;
      const noun = (value: number): string =>
        countForm('pt', value, { one: 'linha', other: 'linhas' });
      return bound === 'minItems'
        ? `${label} precisa de pelo menos ${String(limit)} ${noun(limit)}. Tem ${String(count)} ${noun(count)}.`
        : `${label} permite no máximo ${String(limit)} ${noun(limit)}. Tem ${String(count)} ${noun(count)}.`;
    },
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('pt', entry)).join(mediaSeparatorIn('pt'))
          : String(limit);
        return `${label} aceita ${admitted}. O ficheiro é ${mediaTypeNameIn('pt', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'pt');
      return member === 'minBytes'
        ? `${label} pesa ${size}; o mínimo é ${bound}.`
        : `${label} pesa ${size}; o limite é ${bound}.`;
    },
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      const noun = (value: number): string =>
        countForm('pt', value, { one: 'linha', other: 'linhas' });
      return reason === undefined
        ? `${label}: eram esperadas ${String(expected)} ${noun(expected)} de ${source}; o registo tem ${String(actual)} ${noun(actual)}.`
        : reason === 'ceiling'
          ? `${label}: a contagem ${source} excede o limite de ${String(ceiling ?? expected)}.`
          : `${label}: a contagem ${source} não é um número inteiro válido.`;
    },
    invalidValue: (label) => `${label} já não oferece esse valor`,
    unavailableOption: (label) => `${label} não pode ser escolhido com este registo`,
    emptyOptions: () => 'Não há opções oferecidas.',
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Preenche os campos anteriores necessários para ver as opções.'
        : `Responde primeiro a ${labels.join(LIST_SEPARATOR.pt)} para ver as opções.`,
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `Não foi possível verificar se ${optionLabel} está disponível para ${label}. O servidor ainda não respondeu.`
        : `Não foi possível verificar se ${optionLabel} está disponível para ${label}. A verificação não pôde ser resolvida aqui.`,
    loadingOptions: () => 'A carregar opções…',
    optionsFailed: () => 'As opções não foram carregadas.',
    loadMoreOptions: () => 'Carregar mais opções',
    deferredValue: () =>
      'Pendente: o servidor retirou este valor, por isso não foi respondido aqui.',
    withheldMessage: () => 'Esta entrada não cumpre um requisito restrito.',
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} ainda precisa de uma resposta.`
        : `${label} em ${rowName} ainda precisa de uma resposta.`,
    notEditable: (label, access) => {
      switch (access) {
        case 'masked':
          return `${label}: o valor está oculto para si`;
        case 'hidden':
          return `${label}: o valor não é mostrado`;
        case 'write_only':
          return `${label}: pode adicionar um valor mas não pode voltar a lê-lo`;
        case 'read_only':
        case 'read_write':
          return `${label} não é editável`;
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: duas linhas partilham a mesma chave. Altere uma para que cada linha seja distinta.`
        : `${label}: outra linha já usa ${rowName}. Escolha uma diferente.`,
    sectionToggle: (title, expanded) =>
      title === undefined
        ? `${expanded ? 'Ocultar' : 'Mostrar'} secção`
        : `${title}: ${expanded ? 'ocultar' : 'mostrar'}`,
    stepsLabel: () => 'Passos',
    stepAnnouncement: (position, total, title) =>
      `Passo ${String(position)} de ${String(total)}: ${title}`,
    stepStateCurrent: () => 'página atual',
    stepStateComplete: () => 'concluída',
    stepStateUnvisited: () => 'ainda não visitada',
    stepStateBlocked: (count) =>
      countForm('pt', count, {
        one: `${String(count)} por corrigir`,
        other: `${String(count)} por corrigir`,
      }),
    rowsEmpty: () => 'Nenhuma linha.',
    nestedListRefused: () =>
      'Esta lista contém linhas dentro de linhas, e esta versão ainda não o consegue mostrar. Move a lista interior para o nível superior do formulário.',
    rowRemoved: (count) =>
      count === 0
        ? 'Linha removida. Nenhuma linha permanece.'
        : countForm('pt', count, {
            one: `Linha removida. ${String(count)} linha permanece.`,
            other: `Linha removida. ${String(count)} linhas permanecem.`,
          }),
    rowAtPosition: (position) => `na posição ${String(position)}`,
    addRow: () => 'Adicionar linha',
    removeRow: (name) => `Remover a linha ${name}`,
    rowRemoveFailed: () => 'A linha não foi removida.',
    rowAddFailed: () => 'A linha não foi adicionada.',
    rowRefused: () => 'o registo recusou a alteração',
    signed: SIGNED_COPY.pt,
    captureSignature: (label) => `Assinar ${label}`,
    captureFailed: () => 'Nenhuma assinatura foi capturada.',
    signerFailed: () => 'O painel de assinatura deixou de responder.',
    attachMedia: () => 'Anexar ficheiro',
    removeMedia: (name) => `Remover ${name}`,
    mediaFailed: () => 'O ficheiro não foi anexado.',
    scanBarcode: (label) => `Ler o código de barras de ${label}`,
    barcodeScanning: () => 'A ler o código de barras…',
    barcodeFailed: () => 'Não foi possível ler o código de barras. Introduza o código manualmente.',
    positionCapture: (label) => `Usar a minha localização para ${label}`,
    positionRequesting: () => 'A pedir a tua localização…',
    positionIdleHint: () => 'Usa a tua localização atual ou introduz as coordenadas abaixo.',
    positionManualHint: () => 'Introduz as coordenadas abaixo.',
    positionDenied: () =>
      'A permissão de localização foi recusada. Introduz as coordenadas abaixo.',
    positionUnavailable: () =>
      'Este dispositivo não consegue fornecer uma localização. Introduz as coordenadas abaixo.',
    positionTimedOut: () =>
      'O pedido de localização excedeu o tempo de espera. Introduz as coordenadas abaixo.',
    positionFailed: () => 'Não foi possível ler a localização.',
    positionInvalidReading: () =>
      'O dispositivo devolveu uma posição fora do intervalo válido. Introduz as coordenadas abaixo.',
    screenUnavailable: (screenId) => `Este formulário não pode ser submetido (${screenId}).`,
    formRenderError: () =>
      'Não foi possível exibir este formulário. As respostas já introduzidas continuam guardadas.',
    durationUnit: (unit) => DURATION_UNIT_LABELS.pt[unit],
    buffer: (reason, params) => bufferText('pt', reason, params),
    display: displayFor('pt'),
    requiredMarker: () => 'obrigatório',
    rankMoveUp: (label) => `Mover ${label} para cima`,
    rankMoveDown: (label) => `Mover ${label} para baixo`,
    rankRemove: (label) => `Remover ${label}`,
    rankMoved: (label, position, total) =>
      `${label} está agora na posição ${String(position)} de ${String(total)}.`,
    rowAdded: (position, total) => `Linha ${String(position)} de ${String(total)} adicionada.`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Aumentar ${label}` : `Diminuir ${label}`,
    coordinateLatitude: () => 'Latitude',
    coordinateLongitude: () => 'Longitude',
    coordinateRange: (low, high) => `Entre ${low} e ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} tem de estar entre ${low} e ${high}.`,
    coordinateNotDecimal: (member) => `${member}: usa um número decimal, por exemplo -33.8688.`,
    positionClear: (label) => `Limpar ${label}`,
    noMatches: () => 'Nenhuma opção corresponde a essa pesquisa.',
    searchOptions: (label) => `Pesquisar em ${label}`,
    stepPrevious: () => 'Anterior',
    stepNext: () => 'Seguinte',
    timeFormat: () => 'Usa o formato HH:MM ou HH:MM:SS.',
    instantFormat: () => 'Usa o formato AAAA-MM-DDTHH:mm:ss.sssZ.',
    addressLine1: () => 'Linha 1',
    addressLine2: () => 'Linha 2',
    addressCity: () => 'Cidade',
    addressRegion: () => 'Região / estado',
    addressPostalCode: () => 'Código postal',
    addressCountry: () => 'País',
    cacheLoading: () => 'A abrir o formulário guardado…',
    cacheOpenFailed: () => 'Este formulário não pode ser aberto a partir da memória.',
    cacheOpenFailedDetail: () =>
      'A cópia guardada não pôde ser lida. Tenta de novo e procura uma atualização se continuar a falhar.',
    cacheReopenFailed: () =>
      'Não foi possível reabrir a memória. As tuas respostas continuam neste ecrã.',
    cacheOffline: () => 'Este formulário não pode ser aberto sem ligação.',
    cacheRetry: () => 'Tentar de novo',
    cacheSubmit: () => 'Enviar',
    cacheSubmitWriteFailed: () =>
      'A memória recusou o guardado. As tuas respostas continuam neste ecrã, por isso tenta de novo.',
    cacheSubmitInvalid: () =>
      'O formulário não pôde ser enviado. Revê os campos assinalados e tenta de novo.',
    cacheSavedQueued: () =>
      'Guardado neste dispositivo. Será enviado quando voltares a ter ligação.',
    cacheSavedExisting: () =>
      'Isto já estava guardado neste dispositivo. Será enviado quando voltares a ter ligação.',
    cacheDraftTitle: () => 'Queres continuar com as tuas respostas guardadas?',
    cacheDraftBody: (updatedAt) =>
      `Tens respostas guardadas de ${formatDraftTimestamp(updatedAt, 'pt')}. Podes continuar com elas ou começar de novo.`,
    cacheDraftResume: () => 'Continuar com as respostas guardadas',
    cacheDraftDiscard: () => 'Começar de novo',
    cacheDraftDiscardFailed: () =>
      'Não foi possível apagar as tuas respostas guardadas. Continuam neste dispositivo, por isso tenta de novo.',
    cacheDraftReadFailed: () =>
      'Não foi possível ler as tuas respostas guardadas. Nada foi substituído neste dispositivo, por isso tenta de novo.',
    signatureUnavailable: (label) => `${label} não pode ser assinado neste dispositivo.`,
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'O formulário guardado não corresponde à cópia esperada. Procura uma atualização e tenta de novo.';
        case 'no_record_date':
          return 'Este formulário precisa de uma data de registo para abrir sem ligação. Abre-o com uma data indicada.';
        case 'table_digest_missing':
          return 'Uma tabela de que este formulário precisa não pode ser verificada neste dispositivo. Procura uma atualização e tenta de novo.';
        case 'table_digest_mismatch':
          return 'Uma tabela guardada não corresponde ao formulário que a usa. Procura uma atualização e tenta de novo.';
        case 'table_missing':
          return 'Uma tabela de que este formulário precisa ainda não está guardada neste dispositivo. Procura uma atualização e tenta de novo.';
        case 'table_stale':
          return 'Uma tabela guardada está desatualizada para este registo. Procura uma atualização e tenta de novo.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'O formulário guardado não corresponde à cópia esperada, por isso não foi instalado. Procura uma atualização e tenta de novo.';
        case 'artifact_conflict':
          return 'Já existe outra cópia deste formulário guardada neste dispositivo. Procura uma atualização e tenta de novo.';
        case 'dataset_digest_mismatch':
          return 'Uma tabela não corresponde ao formulário que a usa, por isso nada foi instalado. Procura uma atualização e tenta de novo.';
        case 'dataset_conflict':
          return 'Já existe outra cópia de uma tabela guardada neste dispositivo. Procura uma atualização e tenta de novo.';
        case 'dataset_unpinned':
          return 'A atualização traz uma tabela que este formulário não usa, por isso nada foi instalado. Procura uma atualização e tenta de novo.';
      }
    },
  },
  ar: {
    required: (label, rowName) =>
      rowName === undefined ? `${label} مطلوب` : `${label} في ${rowName} مطلوب`,
    cardinality: (label, bound, count, limit) => {
      if (bound === 'minItems' && limit === 0) return undefined;
      // The minimum is the nominative subject of `يلزم`, so its dual is `صفان`; `بـ` governs the
      // genitive, so a maximum dual is `صفين`. `يحتوي على` also governs the genitive. No dual
      // states a numeral, while every other category keeps its count.
      const nounForms = (dual: string): PluralForms => ({
        zero: 'صفوف',
        one: 'صف',
        two: dual,
        few: 'صفوف',
        many: 'صفًا',
        other: 'صف',
      });
      const minimumText = countedText('ar', limit, nounForms('صفين'));
      const maximumText = countedText('ar', limit, nounForms('صفين'));
      const countText = countedText('ar', count, nounForms('صفين'));
      return bound === 'minItems'
        ? `${label} يحتاج إلى ${minimumText} على الأقل. فيه ${countText}.`
        : `${label} يسمح بـ ${maximumText} كحد أقصى. فيه ${countText}.`;
    },
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('ar', entry)).join(mediaSeparatorIn('ar'))
          : String(limit);
        return `${label} يقبل ${admitted}. هذا الملف ${mediaTypeNameIn('ar', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'ar');
      return member === 'minBytes'
        ? `${label} حجمه ${size}؛ الحد الأدنى ${bound}.`
        : `${label} حجمه ${size}؛ الحد الأقصى ${bound}.`;
    },
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      // `كان` puts its predicate in the accusative, so the expected dual is `صفين`; the actual
      // count follows `يحتوي على`, which governs the genitive, so its dual is the same form.
      // The dual states no numeral; every other category keeps its count.
      const expectedText = countedText('ar', expected, {
        zero: 'صفوف',
        one: 'صف',
        two: 'صفين',
        few: 'صفوف',
        many: 'صفًا',
        other: 'صف',
      });
      const actualText = countedText('ar', actual, {
        zero: 'صفوف',
        one: 'صف',
        two: 'صفين',
        few: 'صفوف',
        many: 'صفًا',
        other: 'صف',
      });
      return reason === undefined
        ? `${label}: كان المتوقع ${expectedText} من ${source}؛ السجل يحتوي على ${actualText}.`
        : reason === 'ceiling'
          ? `${label}: عدد الصفوف ${source} يتجاوز الحد ${String(ceiling ?? expected)}.`
          : `${label}: عدد الصفوف ${source} ليس عددًا صحيحًا صالحًا.`;
    },
    invalidValue: (label) => `${label} لم يعد يعرض هذه القيمة`,
    unavailableOption: (label) => `${label} لا يمكن اختياره مع هذا السجل`,
    emptyOptions: () => 'لا توجد خيارات معروضة.',
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'أكمل الحقول السابقة المطلوبة لعرض الخيارات.'
        : `أجب عن ${labels.join(LIST_SEPARATOR.ar)} أولًا لعرض الخيارات.`,
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `تعذّر التحقق من توفر ${optionLabel} في ${label}. لم يردّ الخادم بعد.`
        : `تعذّر التحقق من توفر ${optionLabel} في ${label}. لم يُحسم الفحص هنا.`,
    loadingOptions: () => 'جارٍ تحميل الخيارات…',
    optionsFailed: () => 'لم تُحمَّل الخيارات.',
    loadMoreOptions: () => 'تحميل المزيد من الخيارات',
    deferredValue: () => 'مؤجّل — حجب الخادم هذه القيمة، لذلك لم تُجب هنا.',
    withheldMessage: () => 'لا يستوفي هذا الإدخال متطلبًا مقيدًا.',
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} لا يزال بحاجة إلى إجابة.`
        : `${label} في ${rowName} لا يزال بحاجة إلى إجابة.`,
    notEditable: (label, access) => {
      switch (access) {
        case 'masked':
          return `${label}: القيمة مخفية عنك`;
        case 'hidden':
          return `${label}: القيمة غير معروضة`;
        case 'write_only':
          return `${label}: يمكنك إضافة قيمة لكن لا يمكنك قراءتها مرة أخرى`;
        case 'read_only':
        case 'read_write':
          return `${label} غير قابل للتحرير`;
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: صفّان يستخدمان المفتاح نفسه. غيّر أحدهما ليكون كل صف مميزًا.`
        : `${label}: صف آخر يستخدم ${rowName} بالفعل. اختر اسمًا مختلفًا.`,
    sectionToggle: (title, expanded) =>
      title === undefined
        ? `${expanded ? 'إخفاء' : 'إظهار'} القسم`
        : `${title}: ${expanded ? 'إخفاء' : 'إظهار'}`,
    stepsLabel: () => 'الخطوات',
    stepAnnouncement: (position, total, title) =>
      `الخطوة ${String(position)} من ${String(total)}: ${title}`,
    stepStateCurrent: () => 'الصفحة الحالية',
    stepStateComplete: () => 'مكتملة',
    stepStateUnvisited: () => 'لم تُزر بعد',
    stepStateBlocked: (count) =>
      countForm('ar', count, {
        // The element is the subject of the phrase, so the dual is `عنصران`.
        zero: `${String(count)} عناصر للإصلاح`,
        one: 'عنصر واحد للإصلاح',
        two: 'عنصران للإصلاح',
        few: `${String(count)} عناصر للإصلاح`,
        many: `${String(count)} عنصرًا للإصلاح`,
        other: `${String(count)} عنصر للإصلاح`,
      }),
    rowsEmpty: () => 'لا توجد صفوف.',
    nestedListRefused: () =>
      'هذه القائمة تحتوي على صفوف داخل صفوف، ولا يعرض هذا الإصدار ذلك بعد. انقل القائمة الداخلية إلى المستوى الأعلى من النموذج.',
    rowRemoved: (count) =>
      count === 0
        ? 'تمت إزالة الصف. لم تبقَ صفوف.'
        : `تمت إزالة الصف. بقي ${countedText('ar', count, {
            // The remaining row is the nominative subject of `بقي`, so the dual is `صفان`
            // with no numeral; every other category keeps its count.
            one: 'صف',
            two: 'صفان',
            few: 'صفوف',
            many: 'صفًا',
            other: 'صف',
          })}.`,
    rowAtPosition: (position) => `في الموضع ${String(position)}`,
    addRow: () => 'إضافة صف',
    removeRow: (name) => `إزالة الصف ${name}`,
    rowRemoveFailed: () => 'لم تُزل الصف.',
    rowAddFailed: () => 'لم تُضف الصف.',
    rowRefused: () => 'رفض السجل التغيير',
    signed: SIGNED_COPY.ar,
    captureSignature: (label) => `توقيع ${label}`,
    captureFailed: () => 'لم يُلتقط أي توقيع.',
    signerFailed: () => 'توقّف لوح التوقيع عن الاستجابة.',
    attachMedia: () => 'إرفاق ملف',
    removeMedia: (name) => `إزالة ${name}`,
    mediaFailed: () => 'لم يُرفق الملف.',
    scanBarcode: (label) => `مسح الرمز الشريطي لـ ${label}`,
    barcodeScanning: () => 'جارٍ مسح الرمز الشريطي…',
    barcodeFailed: () => 'تعذّر مسح الرمز الشريطي. أدخل الرمز يدويًا.',
    positionCapture: (label) => `استخدم موقعي الحالي لـ ${label}`,
    positionRequesting: () => 'جارٍ طلب موقعك…',
    positionIdleHint: () => 'استخدم موقعك الحالي أو أدخل الإحداثيات أدناه.',
    positionManualHint: () => 'أدخل الإحداثيات أدناه.',
    positionDenied: () => 'تم رفض إذن الموقع. أدخل الإحداثيات أدناه.',
    positionUnavailable: () => 'لا يمكن لهذا الجهاز تحديد الموقع. أدخل الإحداثيات أدناه.',
    positionTimedOut: () => 'انتهت مهلة طلب الموقع. أدخل الإحداثيات أدناه.',
    positionFailed: () => 'تعذّرت قراءة الموقع.',
    positionInvalidReading: () => 'أعاد الجهاز موضعًا خارج النطاق الصالح. أدخل الإحداثيات أدناه.',
    screenUnavailable: (screenId) => `لا يمكن إرسال هذا النموذج (${screenId}).`,
    formRenderError: () => 'تعذّر عرض هذا النموذج. الإجابات المُدخلة ما زالت محفوظة.',
    durationUnit: (unit) => DURATION_UNIT_LABELS.ar[unit],
    buffer: (reason, params) => bufferText('ar', reason, params),
    display: displayFor('ar'),
    requiredMarker: () => 'مطلوب',
    rankMoveUp: (label) => `نقل ${label} لأعلى`,
    rankMoveDown: (label) => `نقل ${label} لأسفل`,
    rankRemove: (label) => `إزالة ${label}`,
    rankMoved: (label, position, total) =>
      `${label} أصبح الآن في الموضع ${String(position)} من ${String(total)}.`,
    rowAdded: (position, total) => `تمت إضافة الصف ${String(position)} من ${String(total)}.`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `زيادة ${label}` : `إنقاص ${label}`,
    coordinateLatitude: () => 'خط العرض',
    coordinateLongitude: () => 'خط الطول',
    coordinateRange: (low, high) => `بين ${low} و${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} يجب أن يكون بين ${low} و${high}.`,
    coordinateNotDecimal: (member) => `${member}: أدخل رقمًا عشريًا، مثل -33.8688.`,
    positionClear: (label) => `مسح ${label}`,
    noMatches: () => 'لا يوجد أي خيار يطابق هذا البحث.',
    searchOptions: (label) => `البحث في ${label}`,
    stepPrevious: () => 'السابق',
    stepNext: () => 'التالي',
    timeFormat: () => 'استخدم الصيغة HH:MM أو HH:MM:SS.',
    instantFormat: () => 'استخدم الصيغة YYYY-MM-DDTHH:mm:ss.sssZ.',
    addressLine1: () => 'السطر 1',
    addressLine2: () => 'السطر 2',
    addressCity: () => 'المدينة',
    addressRegion: () => 'المنطقة / الولاية',
    addressPostalCode: () => 'الرمز البريدي',
    addressCountry: () => 'الدولة',
    cacheLoading: () => 'جارٍ فتح النموذج المحفوظ…',
    cacheOpenFailed: () => 'تعذّر فتح هذا النموذج من الذاكرة.',
    cacheOpenFailedDetail: () =>
      'تعذّرت قراءة النسخة المحفوظة. حاول مجددًا، وابحث عن تحديث إذا استمر الفشل.',
    cacheReopenFailed: () => 'تعذّرت إعادة فتح الذاكرة. إجاباتك ما زالت على هذه الشاشة.',
    cacheOffline: () => 'تعذّر فتح هذا النموذج دون اتصال.',
    cacheRetry: () => 'حاول مجددًا',
    cacheSubmit: () => 'إرسال',
    cacheSubmitWriteFailed: () =>
      'رفضت الذاكرة الحفظ. إجاباتك ما زالت على هذه الشاشة، لذا حاول مجددًا.',
    cacheSubmitInvalid: () => 'تعذّر إرسال النموذج. راجع الحقول المميزة وحاول مجددًا.',
    cacheSavedQueued: () => 'تم الحفظ على هذا الجهاز. سيتم الإرسال عند عودة الاتصال.',
    cacheSavedExisting: () => 'هذا محفوظ مسبقًا على هذا الجهاز. سيتم الإرسال عند عودة الاتصال.',
    cacheDraftTitle: () => 'هل تريد متابعة إجاباتك المحفوظة؟',
    cacheDraftBody: (updatedAt) =>
      `لديك إجابات محفوظة من ${formatDraftTimestamp(updatedAt, 'ar')}. يمكنك متابعتها أو البدء من جديد.`,
    cacheDraftResume: () => 'متابعة الإجابات المحفوظة',
    cacheDraftDiscard: () => 'البدء من جديد',
    cacheDraftDiscardFailed: () =>
      'تعذّر حذف إجاباتك المحفوظة. ما زالت على هذا الجهاز، فحاول مجددًا.',
    cacheDraftReadFailed: () =>
      'تعذّرت قراءة إجاباتك المحفوظة. لم يُستبدل شيء على هذا الجهاز، فحاول مجددًا.',
    signatureUnavailable: (label) => `تعذّر توقيع ${label} على هذا الجهاز.`,
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'النموذج المحفوظ لا يطابق النسخة المتوقعة. ابحث عن تحديث وحاول مجددًا.';
        case 'no_record_date':
          return 'يحتاج هذا النموذج إلى تاريخ سجل ليُفتح دون اتصال. افتحه مع تحديد تاريخ.';
        case 'table_digest_missing':
          return 'تعذّر التحقق من جدول يحتاجه هذا النموذج على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
        case 'table_digest_mismatch':
          return 'جدول محفوظ لا يطابق النموذج الذي يستخدمه. ابحث عن تحديث وحاول مجددًا.';
        case 'table_missing':
          return 'جدول يحتاجه هذا النموذج غير محفوظ بعد على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
        case 'table_stale':
          return 'جدول محفوظ قديم بالنسبة لهذا السجل. ابحث عن تحديث وحاول مجددًا.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'النسخة المحفوظة لا تطابق النسخة المتوقعة، لذلك لم يتم التثبيت. ابحث عن تحديث وحاول مجددًا.';
        case 'artifact_conflict':
          return 'توجد مسبقًا نسخة مختلفة من هذا النموذج على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
        case 'dataset_digest_mismatch':
          return 'جدول لا يطابق النموذج الذي يستخدمه، لذلك لم يتم تثبيت شيء. ابحث عن تحديث وحاول مجددًا.';
        case 'dataset_conflict':
          return 'توجد مسبقًا نسخة مختلفة من جدول على هذا الجهاز. ابحث عن تحديث وحاول مجددًا.';
        case 'dataset_unpinned':
          return 'يحمل التحديث جدولًا لا يستخدمه هذا النموذج، لذلك لم يتم تثبيت شيء. ابحث عن تحديث وحاول مجددًا.';
      }
    },
  },
  fr: {
    required: (label, rowName) =>
      rowName === undefined
        ? `${label} est obligatoire`
        : `${label} dans ${rowName} est obligatoire`,
    cardinality: (label, bound, count, limit) => {
      if (bound === 'minItems' && limit === 0) return undefined;
      const noun = (value: number): string =>
        countForm('fr', value, { one: 'ligne', other: 'lignes' });
      return bound === 'minItems'
        ? `${label} a besoin d'au moins ${String(limit)} ${noun(limit)}. Il en contient ${String(count)}.`
        : `${label} autorise au plus ${String(limit)} ${noun(limit)}. Il en contient ${String(count)}.`;
    },
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('fr', entry)).join(mediaSeparatorIn('fr'))
          : String(limit);
        return `${label} accepte ${admitted}. Le fichier est ${mediaTypeNameIn('fr', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'fr');
      return member === 'minBytes'
        ? `${label} pèse ${size} ; le minimum est ${bound}.`
        : `${label} pèse ${size} ; la limite est ${bound}.`;
    },
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      const noun = (value: number): string =>
        countForm('fr', value, { one: 'ligne', other: 'lignes' });
      return reason === undefined
        ? `${label} : ${String(expected)} ${noun(expected)} étaient attendues de ${source} ; l'enregistrement en contient ${String(actual)} ${noun(actual)}.`
        : reason === 'ceiling'
          ? `${label} : le compte ${source} dépasse la limite de ${String(ceiling ?? expected)}.`
          : `${label} : le compte ${source} n'est pas un nombre entier valide.`;
    },
    invalidValue: (label) => `${label} n'offre plus cette valeur`,
    unavailableOption: (label) => `${label} ne peut pas être choisi avec cet enregistrement`,
    emptyOptions: () => 'Aucune option offerte.',
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Renseignez d’abord les champs préalables pour afficher les options.'
        : `Renseignez d’abord ${labels.join(LIST_SEPARATOR.fr)} pour afficher les options.`,
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `Impossible de vérifier si ${optionLabel} est disponible pour ${label}. Le serveur n'a pas encore répondu.`
        : `Impossible de vérifier si ${optionLabel} est disponible pour ${label}. La vérification n'a pas pu être tranchée ici.`,
    loadingOptions: () => 'Chargement des options…',
    optionsFailed: () => "Les options n'ont pas été chargées.",
    loadMoreOptions: () => 'Charger plus d’options',
    deferredValue: () =>
      "En attente : le serveur a retenu cette valeur, elle n'a donc pas été renseignée ici.",
    withheldMessage: () => 'Cette saisie ne satisfait pas une exigence restreinte.',
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} attend encore une réponse.`
        : `${label} dans ${rowName} attend encore une réponse.`,
    notEditable: (label, access) => {
      switch (access) {
        case 'masked':
          return `${label} : la valeur vous est cachée`;
        case 'hidden':
          return `${label} : la valeur n'est pas affichée`;
        case 'write_only':
          return `${label} : vous pouvez saisir une valeur sans pouvoir la relire`;
        case 'read_only':
        case 'read_write':
          return `${label} n'est pas modifiable`;
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label} : deux lignes partagent la même clé. Modifiez-en une pour que chaque ligne soit distincte.`
        : `${label} : une autre ligne utilise déjà ${rowName}. Choisissez-en un autre.`,
    sectionToggle: (title, expanded) =>
      title === undefined
        ? `${expanded ? 'Masquer' : 'Afficher'} la section`
        : `${title} : ${expanded ? 'masquer' : 'afficher'}`,
    stepsLabel: () => 'Étapes',
    stepAnnouncement: (position, total, title) =>
      `Étape ${String(position)} sur ${String(total)} : ${title}`,
    stepStateCurrent: () => 'page actuelle',
    stepStateComplete: () => 'terminée',
    stepStateUnvisited: () => 'pas encore visitée',
    stepStateBlocked: (count) =>
      countForm('fr', count, {
        one: `${String(count)} à corriger`,
        other: `${String(count)} à corriger`,
      }),
    rowsEmpty: () => 'Aucune ligne.',
    nestedListRefused: () =>
      'Cette liste contient des lignes imbriquées, que cette version ne sait pas encore afficher. Déplacez la liste intérieure au niveau supérieur du formulaire.',
    rowRemoved: (count) =>
      count === 0
        ? 'Ligne supprimée. Aucune ligne ne reste.'
        : countForm('fr', count, {
            one: `Ligne supprimée. ${String(count)} ligne reste.`,
            other: `Ligne supprimée. ${String(count)} lignes restent.`,
          }),
    rowAtPosition: (position) => `à la position ${String(position)}`,
    addRow: () => 'Ajouter une ligne',
    removeRow: (name) => `Supprimer la ligne ${name}`,
    rowRemoveFailed: () => "La ligne n'a pas été supprimée.",
    rowAddFailed: () => "La ligne n'a pas été ajoutée.",
    rowRefused: () => "l'enregistrement a refusé la modification",
    signed: SIGNED_COPY.fr,
    captureSignature: (label) => `Signer ${label}`,
    captureFailed: () => "Aucune signature n'a été capturée.",
    signerFailed: () => 'Le pavé de signature ne répond plus.',
    attachMedia: () => 'Joindre un fichier',
    removeMedia: (name) => `Retirer ${name}`,
    mediaFailed: () => "Le fichier n'a pas été joint.",
    scanBarcode: (label) => `Scanner le code-barres de ${label}`,
    barcodeScanning: () => 'Lecture du code-barres…',
    barcodeFailed: () => "Le code-barres n'a pas pu être scanné. Saisissez le code manuellement.",
    positionCapture: (label) => `Utiliser ma position pour ${label}`,
    positionRequesting: () => 'Demande de votre position…',
    positionIdleHint: () =>
      'Utilisez votre position actuelle ou saisissez les coordonnées ci-dessous.',
    positionManualHint: () => 'Saisissez les coordonnées ci-dessous.',
    positionDenied: () =>
      "L'autorisation de localisation a été refusée. Saisissez les coordonnées ci-dessous.",
    positionUnavailable: () =>
      'Cet appareil ne peut pas fournir de position. Saisissez les coordonnées ci-dessous.',
    positionTimedOut: () =>
      'La demande de localisation a expiré. Saisissez les coordonnées ci-dessous.',
    positionFailed: () => "La position n'a pas pu être lue.",
    positionInvalidReading: () =>
      "L'appareil a renvoyé une position hors de la plage valide. Saisissez les coordonnées ci-dessous.",
    screenUnavailable: (screenId) => `Ce formulaire ne peut pas être envoyé (${screenId}).`,
    formRenderError: () =>
      'Ce formulaire n’a pas pu être affiché. Les réponses déjà saisies sont conservées.',
    durationUnit: (unit) => DURATION_UNIT_LABELS.fr[unit],
    buffer: (reason, params) => bufferText('fr', reason, params),
    display: displayFor('fr'),
    requiredMarker: () => 'obligatoire',
    rankMoveUp: (label) => `Monter ${label}`,
    rankMoveDown: (label) => `Descendre ${label}`,
    rankRemove: (label) => `Retirer ${label}`,
    rankMoved: (label, position, total) =>
      `${label} est maintenant à la position ${String(position)} sur ${String(total)}.`,
    rowAdded: (position, total) => `Ligne ${String(position)} sur ${String(total)} ajoutée.`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Augmenter ${label}` : `Diminuer ${label}`,
    coordinateLatitude: () => 'Latitude',
    coordinateLongitude: () => 'Longitude',
    coordinateRange: (low, high) => `Entre ${low} et ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} doit être entre ${low} et ${high}.`,
    coordinateNotDecimal: (member) =>
      `${member} : saisissez un nombre décimal, par exemple -33.8688.`,
    positionClear: (label) => `Effacer ${label}`,
    noMatches: () => 'Aucune option ne correspond à cette recherche.',
    searchOptions: (label) => `Rechercher dans ${label}`,
    stepPrevious: () => 'Précédent',
    stepNext: () => 'Suivant',
    timeFormat: () => 'Utilisez le format HH:MM ou HH:MM:SS.',
    instantFormat: () => 'Utilisez le format AAAA-MM-JJTHH:mm:ss.sssZ.',
    addressLine1: () => 'Ligne 1',
    addressLine2: () => 'Ligne 2',
    addressCity: () => 'Ville',
    addressRegion: () => 'Région / état',
    addressPostalCode: () => 'Code postal',
    addressCountry: () => 'Pays',
    cacheLoading: () => 'Ouverture du formulaire enregistré…',
    cacheOpenFailed: () => 'Ce formulaire ne peut pas être ouvert depuis la mémoire.',
    cacheOpenFailedDetail: () =>
      "La copie enregistrée n'a pas pu être lue. Réessayez, et cherchez une mise à jour si cela persiste.",
    cacheReopenFailed: () =>
      "La mémoire n'a pas pu être rouverte. Vos réponses sont toujours sur cet écran.",
    cacheOffline: () => 'Ce formulaire ne peut pas être ouvert hors connexion.',
    cacheRetry: () => 'Réessayer',
    cacheSubmit: () => 'Envoyer',
    cacheSubmitWriteFailed: () =>
      "La mémoire a refusé l'enregistrement. Vos réponses sont toujours sur cet écran, alors réessayez.",
    cacheSubmitInvalid: () =>
      'Le formulaire a été bloqué. Vérifiez les champs signalés et réessayez.',
    cacheSavedQueued: () => 'Enregistré sur cet appareil. Il sera envoyé à votre retour en ligne.',
    cacheSavedExisting: () =>
      'Ceci était déjà enregistré sur cet appareil. Il sera envoyé à votre retour en ligne.',
    cacheDraftTitle: () => 'Reprendre vos réponses enregistrées ?',
    cacheDraftBody: (updatedAt) =>
      `Vous avez des réponses enregistrées du ${formatDraftTimestamp(updatedAt, 'fr')}. Vous pouvez les reprendre ou recommencer.`,
    cacheDraftResume: () => 'Reprendre les réponses enregistrées',
    cacheDraftDiscard: () => 'Recommencer',
    cacheDraftDiscardFailed: () =>
      "Vos réponses enregistrées n'ont pas pu être supprimées. Elles sont toujours sur cet appareil, alors réessayez.",
    cacheDraftReadFailed: () =>
      "Vos réponses enregistrées n'ont pas pu être lues. Rien n'a été remplacé sur cet appareil, alors réessayez.",
    signatureUnavailable: (label) => `${label} ne peut pas être signé sur cet appareil.`,
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'Le formulaire enregistré ne correspond pas à la copie attendue. Cherchez une mise à jour et réessayez.';
        case 'no_record_date':
          return "Ce formulaire a besoin d'une date d'enregistrement pour s'ouvrir hors connexion. Ouvrez-le avec une date renseignée.";
        case 'table_digest_missing':
          return 'Un tableau dont ce formulaire a besoin ne peut pas être vérifié sur cet appareil. Cherchez une mise à jour et réessayez.';
        case 'table_digest_mismatch':
          return "Un tableau enregistré ne correspond pas au formulaire qui l'utilise. Cherchez une mise à jour et réessayez.";
        case 'table_missing':
          return "Un tableau dont ce formulaire a besoin n'est pas encore enregistré sur cet appareil. Cherchez une mise à jour et réessayez.";
        case 'table_stale':
          return 'Un tableau enregistré est périmé pour cet enregistrement. Cherchez une mise à jour et réessayez.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return "Le formulaire enregistré ne correspond pas à la copie attendue, donc il n'a pas été installé. Cherchez une mise à jour et réessayez.";
        case 'artifact_conflict':
          return 'Une autre copie de ce formulaire est déjà enregistrée sur cet appareil. Cherchez une mise à jour et réessayez.';
        case 'dataset_digest_mismatch':
          return "Un tableau ne correspond pas au formulaire qui l'utilise, donc rien n'a été installé. Cherchez une mise à jour et réessayez.";
        case 'dataset_conflict':
          return "Une autre copie d'un tableau est déjà enregistrée sur cet appareil. Cherchez une mise à jour et réessayez.";
        case 'dataset_unpinned':
          return "La mise à jour apporte un tableau que ce formulaire n'utilise pas, donc rien n'a été installé. Cherchez une mise à jour et réessayez.";
      }
    },
  },
  // The shared sentences come from the pending translation draft. The cache frame is not in that
  // draft: it is written here so the device never falls back to English, and is reported for
  // native review with the catalogue. Shared ambiguities: the decimal separator, `signerFailed`
  // naming a component, `nestedListRefused` assuming a form top level.
  de: {
    required: (label, rowName) =>
      rowName === undefined
        ? `${label} ist erforderlich`
        : `${label} in ${rowName} ist erforderlich`,
    cardinality: (label, bound, count, limit) => {
      if (bound === 'minItems' && limit === 0) return undefined;
      const limitNoun = countForm('de', limit, { one: 'Zeile', other: 'Zeilen' });
      const countNoun = countForm('de', count, { one: 'Zeile', other: 'Zeilen' });
      return bound === 'minItems'
        ? `${label} braucht mindestens ${String(limit)} ${limitNoun}. Es hat ${String(count)} ${countNoun}.`
        : `${label} erlaubt höchstens ${String(limit)} ${limitNoun}. Es hat ${String(count)} ${countNoun}.`;
    },
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('de', entry)).join(mediaSeparatorIn('de'))
          : String(limit);
        return `${label} akzeptiert ${admitted}. Die Datei ist ${mediaTypeNameIn('de', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'de');
      return member === 'minBytes'
        ? `${label}: ${size}; das Minimum ist ${bound}.`
        : `${label}: ${size}; das Maximum ist ${bound}.`;
    },
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      const expectedClause = countForm('de', expected, {
        one: `Erwartet war ${String(expected)} Zeile`,
        other: `Erwartet waren ${String(expected)} Zeilen`,
      });
      const actualNoun = countForm('de', actual, { one: 'Zeile', other: 'Zeilen' });
      return reason === undefined
        ? `${label}: ${expectedClause} aus ${source}; der Datensatz hat ${String(actual)} ${actualNoun}.`
        : reason === 'ceiling'
          ? `${label}: Die Zeilenzahl aus ${source} überschreitet die Grenze von ${String(ceiling ?? expected)}.`
          : `${label}: Die Zeilenzahl aus ${source} ist keine ganze Zahl.`;
    },
    invalidValue: (label) => `${label}: Dieser Wert wird nicht mehr angeboten`,
    unavailableOption: (label) => `${label}: Diese Option ist für diesen Datensatz nicht wählbar`,
    emptyOptions: () => 'Es werden keine Optionen angeboten.',
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Füllen Sie zuerst die erforderlichen vorherigen Felder aus, um Optionen anzuzeigen.'
        : `Beantworten Sie zuerst ${labels.join(LIST_SEPARATOR.de)}, um Optionen anzuzeigen.`,
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `${optionLabel} konnte für ${label} noch nicht geprüft werden. Der Server hat noch nicht geantwortet.`
        : `${optionLabel} konnte für ${label} nicht geprüft werden. Die Prüfung ließ sich hier nicht entscheiden.`,
    loadingOptions: () => 'Optionen werden geladen…',
    optionsFailed: () => 'Die Optionen wurden nicht geladen.',
    loadMoreOptions: () => 'Weitere Optionen laden',
    deferredValue: () =>
      'Aufgeschoben: Der Server hat diesen Wert zurückgehalten, deshalb steht hier keine Antwort.',
    withheldMessage: () => 'Diese Eingabe erfüllt eine eingeschränkte Anforderung nicht.',
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} braucht noch eine Antwort.`
        : `${label} in ${rowName} braucht noch eine Antwort.`,
    notEditable: (label, access) => {
      switch (access) {
        case 'masked':
          return `${label}: Der Wert ist für Sie nicht sichtbar`;
        case 'hidden':
          return `${label}: Der Wert wird nicht angezeigt`;
        case 'write_only':
          return `${label}: Sie können einen Wert eingeben, ihn aber nicht wieder lesen`;
        case 'read_only':
        case 'read_write':
          return `${label} ist nicht bearbeitbar`;
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: Zwei Zeilen teilen denselben Schlüssel. Ändern Sie einen, damit jede Zeile eindeutig ist.`
        : `${label}: Eine andere Zeile verwendet bereits ${rowName}. Wählen Sie einen anderen.`,
    sectionToggle: (title, expanded) =>
      title === undefined
        ? expanded
          ? 'Abschnitt ausblenden'
          : 'Abschnitt einblenden'
        : expanded
          ? `${title}: ausblenden`
          : `${title}: einblenden`,
    stepsLabel: () => 'Schritte',
    stepAnnouncement: (position, total, title) =>
      `Schritt ${String(position)} von ${String(total)}: ${title}`,
    stepStateCurrent: () => 'aktuelle Seite',
    stepStateComplete: () => 'abgeschlossen',
    stepStateUnvisited: () => 'noch nicht geöffnet',
    stepStateBlocked: (count) =>
      countForm('de', count, {
        one: `${String(count)} zu beheben`,
        other: `${String(count)} zu beheben`,
      }),
    rowsEmpty: () => 'Keine Zeilen.',
    nestedListRefused: () =>
      'Diese Liste enthält Zeilen innerhalb von Zeilen, und diese Version kann das noch nicht anzeigen. Verschieben Sie die innere Liste auf die oberste Ebene des Formulars.',
    rowRemoved: (count) =>
      count === 0
        ? 'Zeile entfernt. Die Liste ist leer.'
        : countForm('de', count, {
            one: 'Zeile entfernt. Es bleibt 1 Zeile.',
            other: `Zeile entfernt. Es bleiben ${String(count)} Zeilen.`,
          }),
    rowAtPosition: (position) => `an Position ${String(position)}`,
    addRow: () => 'Zeile hinzufügen',
    removeRow: (name) => `Zeile ${name} entfernen`,
    rowRemoveFailed: () => 'Die Zeile wurde nicht entfernt.',
    rowAddFailed: () => 'Die Zeile wurde nicht hinzugefügt.',
    rowRefused: () => 'der Datensatz hat die Änderung abgelehnt',
    signed: SIGNED_COPY.de,
    captureSignature: (label) => `${label} unterschreiben`,
    captureFailed: () => 'Es wurde keine Unterschrift erfasst.',
    signerFailed: () => 'Das Signaturfeld reagiert nicht mehr.',
    attachMedia: () => 'Datei anhängen',
    removeMedia: (name) => `${name} entfernen`,
    mediaFailed: () => 'Die Datei wurde nicht angehängt.',
    scanBarcode: (label) => `Barcode für ${label} scannen`,
    barcodeScanning: () => 'Barcode wird gescannt…',
    barcodeFailed: () =>
      'Der Barcode konnte nicht gescannt werden. Geben Sie den Code stattdessen manuell ein.',
    positionCapture: (label) => `Meinen Standort für ${label} verwenden`,
    positionRequesting: () => 'Standort wird abgefragt…',
    positionIdleHint: () =>
      'Verwenden Sie Ihren aktuellen Standort oder geben Sie die Koordinaten unten ein.',
    positionManualHint: () => 'Geben Sie die Koordinaten unten ein.',
    positionDenied: () =>
      'Der Standortzugriff wurde abgelehnt. Geben Sie die Koordinaten unten ein.',
    positionUnavailable: () =>
      'Dieses Gerät kann keinen Standort liefern. Geben Sie die Koordinaten unten ein.',
    positionTimedOut: () =>
      'Die Standortabfrage hat zu lange gedauert. Geben Sie die Koordinaten unten ein.',
    positionFailed: () => 'Der Standort konnte nicht gelesen werden.',
    positionInvalidReading: () =>
      'Das Gerät hat eine Position außerhalb des gültigen Bereichs geliefert. Geben Sie die Koordinaten unten ein.',
    screenUnavailable: (screenId) => `Dieses Formular kann nicht abgesendet werden (${screenId}).`,
    formRenderError: () =>
      'Dieses Formular konnte nicht angezeigt werden. Die bereits eingegebenen Antworten bleiben erhalten.',
    durationUnit: (unit) => DURATION_UNIT_LABELS.de[unit],
    buffer: (reason, params) => bufferText('de', reason, params),
    display: displayFor('de'),
    requiredMarker: () => 'erforderlich',
    rankMoveUp: (label) => `${label} nach oben verschieben`,
    rankMoveDown: (label) => `${label} nach unten verschieben`,
    rankRemove: (label) => `${label} entfernen`,
    rankMoved: (label, position, total) =>
      `${label} steht jetzt an Position ${String(position)} von ${String(total)}.`,
    rowAdded: (position, total) => `Zeile ${String(position)} von ${String(total)} hinzugefügt.`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `${label} erhöhen` : `${label} verringern`,
    coordinateLatitude: () => 'Breitengrad',
    coordinateLongitude: () => 'Längengrad',
    coordinateRange: (low, high) => `Zwischen ${low} und ${high}`,
    coordinateOutOfRange: (member, low, high) =>
      `${member} muss zwischen ${low} und ${high} liegen.`,
    coordinateNotDecimal: (member) =>
      `${member}: Geben Sie eine Dezimalzahl ein, zum Beispiel -33.8688.`,
    positionClear: (label) => `${label} löschen`,
    noMatches: () => 'Keine Option entspricht dieser Suche.',
    searchOptions: (label) => `${label} durchsuchen`,
    stepPrevious: () => 'Zurück',
    stepNext: () => 'Weiter',
    timeFormat: () => 'Verwenden Sie das Format HH:MM oder HH:MM:SS.',
    instantFormat: () => 'Verwenden Sie das Format JJJJ-MM-TTTHH:mm:ss.sssZ.',
    addressLine1: () => 'Adresszeile 1',
    addressLine2: () => 'Adresszeile 2',
    addressCity: () => 'Ort',
    addressRegion: () => 'Region / Bundesland',
    addressPostalCode: () => 'Postleitzahl',
    addressCountry: () => 'Land',
    cacheLoading: () => 'Das gespeicherte Formular wird geöffnet…',
    cacheOpenFailed: () => 'Dieses Formular kann nicht aus dem lokalen Speicher geöffnet werden.',
    cacheOpenFailedDetail: () =>
      'Die gespeicherte Kopie konnte nicht gelesen werden. Versuchen Sie es erneut und suchen Sie nach einer Aktualisierung, wenn es weiter fehlschlägt.',
    cacheReopenFailed: () =>
      'Der lokale Speicher konnte nicht erneut geöffnet werden. Ihre Antworten bleiben auf diesem Bildschirm.',
    cacheOffline: () => 'Dieses Formular kann offline nicht geöffnet werden.',
    cacheRetry: () => 'Erneut versuchen',
    cacheSubmit: () => 'Absenden',
    cacheSubmitWriteFailed: () =>
      'Der lokale Speicher hat das Schreiben abgelehnt. Ihre Antworten bleiben auf diesem Bildschirm; versuchen Sie es erneut.',
    cacheSubmitInvalid: () =>
      'Das Formular konnte nicht abgesendet werden. Prüfen Sie die markierten Felder und versuchen Sie es erneut.',
    cacheSavedQueued: () =>
      'Auf diesem Gerät gespeichert. Es wird gesendet, sobald Sie wieder online sind.',
    cacheSavedExisting: () =>
      'Dies war bereits auf diesem Gerät gespeichert. Es wird gesendet, sobald Sie wieder online sind.',
    cacheDraftTitle: () => 'Gespeicherte Antworten fortsetzen?',
    cacheDraftBody: (updatedAt) =>
      `Sie haben gespeicherte Antworten vom ${formatDraftTimestamp(updatedAt, 'de')}. Sie können sie fortsetzen oder neu beginnen.`,
    cacheDraftResume: () => 'Gespeicherte Antworten fortsetzen',
    cacheDraftDiscard: () => 'Neu beginnen',
    cacheDraftDiscardFailed: () =>
      'Ihre gespeicherten Antworten konnten nicht gelöscht werden. Sie liegen weiterhin auf diesem Gerät; versuchen Sie es erneut.',
    cacheDraftReadFailed: () =>
      'Ihre gespeicherten Antworten konnten nicht gelesen werden. Auf diesem Gerät wurde nichts ersetzt; versuchen Sie es erneut.',
    signatureUnavailable: (label) => `${label} kann auf diesem Gerät nicht unterschrieben werden.`,
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'Das gespeicherte Formular stimmt nicht mit der erwarteten Kopie überein. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'no_record_date':
          return 'Dieses Formular benötigt ein Datensatzdatum, um offline geöffnet werden zu können. Öffnen Sie es mit einem gesetzten Datum.';
        case 'table_digest_missing':
          return 'Eine Tabelle, die dieses Formular benötigt, kann auf diesem Gerät nicht geprüft werden. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'table_digest_mismatch':
          return 'Eine gespeicherte Tabelle stimmt nicht mit dem Formular überein, das sie bindet. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'table_missing':
          return 'Eine Tabelle, die dieses Formular benötigt, ist auf diesem Gerät noch nicht gespeichert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'table_stale':
          return 'Eine gespeicherte Tabelle ist für diesen Datensatz veraltet. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'Das gespeicherte Formular stimmt nicht mit der erwarteten Kopie überein, daher wurde es nicht installiert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'artifact_conflict':
          return 'Eine andere Kopie dieses Formulars ist bereits auf diesem Gerät gespeichert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'dataset_digest_mismatch':
          return 'Eine Tabelle stimmt nicht mit dem Formular überein, das sie bindet, daher wurde nichts installiert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'dataset_conflict':
          return 'Eine andere Kopie einer Tabelle ist bereits auf diesem Gerät gespeichert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
        case 'dataset_unpinned':
          return 'Die Aktualisierung enthält eine Tabelle, die dieses Formular nicht verwendet, daher wurde nichts installiert. Suchen Sie nach einer Aktualisierung und versuchen Sie es erneut.';
      }
    },
  },
  // The shared sentences come from the pending translation draft. The cache frame is not in that
  // draft: it is written here so the device never falls back to English, and is reported for
  // native review with the catalogue. Shared ambiguities: the decimal separator, `signerFailed`
  // naming a component, `nestedListRefused` assuming a form top level.
  it: {
    required: (label, rowName) =>
      rowName === undefined
        ? `${label}: campo obbligatorio`
        : `${label} in ${rowName}: campo obbligatorio`,
    cardinality: (label, bound, count, limit) => {
      if (bound === 'minItems' && limit === 0) return undefined;
      const limitNoun = countForm('it', limit, { one: 'riga', other: 'righe' });
      const countNoun = countForm('it', count, { one: 'riga', other: 'righe' });
      return bound === 'minItems'
        ? `${label} richiede almeno ${String(limit)} ${limitNoun}. Ne ha ${String(count)} ${countNoun}.`
        : `${label} consente al massimo ${String(limit)} ${limitNoun}. Ne ha ${String(count)} ${countNoun}.`;
    },
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('it', entry)).join(mediaSeparatorIn('it'))
          : String(limit);
        return `${label} accetta ${admitted}. Il file è ${mediaTypeNameIn('it', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'it');
      return member === 'minBytes'
        ? `${label}: ${size}; il minimo è ${bound}.`
        : `${label}: ${size}; il massimo è ${bound}.`;
    },
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      const expectedClause = countForm('it', expected, {
        one: `da ${source} ci si aspettava ${String(expected)} riga`,
        other: `da ${source} ci si aspettavano ${String(expected)} righe`,
      });
      const actualNoun = countForm('it', actual, { one: 'riga', other: 'righe' });
      return reason === undefined
        ? `${label}: ${expectedClause} e la registrazione ne ha ${String(actual)} ${actualNoun}.`
        : reason === 'ceiling'
          ? `${label}: il numero di righe da ${source} supera il limite di ${String(ceiling ?? expected)}.`
          : `${label}: il numero di righe da ${source} non è un numero intero valido.`;
    },
    invalidValue: (label) => `${label}: questo valore non è più tra le opzioni`,
    unavailableOption: (label) =>
      `${label}: questa opzione non è selezionabile per questa registrazione`,
    emptyOptions: () => 'Nessuna opzione disponibile.',
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Compila prima i campi precedenti necessari per vedere le opzioni.'
        : `Rispondi prima a ${labels.join(LIST_SEPARATOR.it)} per vedere le opzioni.`,
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `Non è stato possibile verificare se ${optionLabel} è disponibile per ${label}. Il server non ha ancora risposto.`
        : `Non è stato possibile verificare se ${optionLabel} è disponibile per ${label}. Il controllo non è stato risolto qui.`,
    loadingOptions: () => 'Caricamento delle opzioni…',
    optionsFailed: () => 'Le opzioni non sono state caricate.',
    loadMoreOptions: () => 'Carica altre opzioni',
    deferredValue: () =>
      "Rinviato: il server ha trattenuto questo valore, quindi qui non c'è una risposta.",
    withheldMessage: () => 'Questa voce non soddisfa un requisito riservato.',
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} aspetta ancora una risposta.`
        : `${label} in ${rowName} aspetta ancora una risposta.`,
    notEditable: (label, access) => {
      switch (access) {
        case 'masked':
          return `${label}: il valore non ti è visibile`;
        case 'hidden':
          return `${label}: il valore non viene mostrato`;
        case 'write_only':
          return `${label}: puoi inserire un valore ma non rileggerlo`;
        case 'read_only':
        case 'read_write':
          return `${label} non è modificabile`;
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: due righe usano la stessa chiave. Cambiane una perché ogni riga sia distinta.`
        : `${label}: un'altra riga usa già ${rowName}. Scegline una diversa.`,
    sectionToggle: (title, expanded) =>
      title === undefined
        ? expanded
          ? 'Nascondi la sezione'
          : 'Mostra la sezione'
        : expanded
          ? `${title}: nascondi`
          : `${title}: mostra`,
    stepsLabel: () => 'Passi',
    stepAnnouncement: (position, total, title) =>
      `Passo ${String(position)} di ${String(total)}: ${title}`,
    stepStateCurrent: () => 'pagina corrente',
    stepStateComplete: () => 'completata',
    stepStateUnvisited: () => 'non ancora aperta',
    stepStateBlocked: (count) =>
      countForm('it', count, {
        one: `${String(count)} da correggere`,
        other: `${String(count)} da correggere`,
      }),
    rowsEmpty: () => 'Nessuna riga.',
    nestedListRefused: () =>
      'Questa lista contiene righe dentro righe e questa versione non è ancora in grado di mostrarle. Sposta la lista interna al primo livello del modulo.',
    rowRemoved: (count) =>
      count === 0
        ? 'Riga rimossa. La lista è vuota.'
        : countForm('it', count, {
            one: 'Riga rimossa. Resta 1 riga.',
            other: `Riga rimossa. Restano ${String(count)} righe.`,
          }),
    rowAtPosition: (position) => `in posizione ${String(position)}`,
    addRow: () => 'Aggiungi riga',
    removeRow: (name) => `Rimuovi la riga ${name}`,
    rowRemoveFailed: () => 'La riga non è stata rimossa.',
    rowAddFailed: () => 'La riga non è stata aggiunta.',
    rowRefused: () => 'la registrazione ha rifiutato la modifica',
    signed: SIGNED_COPY.it,
    captureSignature: (label) => `Firma ${label}`,
    captureFailed: () => 'Nessuna firma è stata acquisita.',
    signerFailed: () => 'Il riquadro della firma non risponde più.',
    attachMedia: () => 'Allega file',
    removeMedia: (name) => `Rimuovi ${name}`,
    mediaFailed: () => 'Il file non è stato allegato.',
    scanBarcode: (label) => `Scansiona il codice a barre di ${label}`,
    barcodeScanning: () => 'Scansione del codice a barre…',
    barcodeFailed: () =>
      'Non è stato possibile scansionare il codice a barre. Inserisci il codice manualmente.',
    positionCapture: (label) => `Usa la mia posizione per ${label}`,
    positionRequesting: () => 'Richiesta della posizione…',
    positionIdleHint: () => 'Usa la posizione attuale oppure inserisci le coordinate qui sotto.',
    positionManualHint: () => 'Inserisci le coordinate qui sotto.',
    positionDenied: () =>
      "L'accesso alla posizione è stato negato. Inserisci le coordinate qui sotto.",
    positionUnavailable: () =>
      'Questo dispositivo non può fornire la posizione. Inserisci le coordinate qui sotto.',
    positionTimedOut: () =>
      'La richiesta della posizione è scaduta. Inserisci le coordinate qui sotto.',
    positionFailed: () => 'Non è stato possibile leggere la posizione.',
    positionInvalidReading: () =>
      "Il dispositivo ha restituito una posizione fuori dall'intervallo valido. Inserisci le coordinate qui sotto.",
    screenUnavailable: (screenId) => `Questo modulo non può essere inviato (${screenId}).`,
    formRenderError: () =>
      'Non è stato possibile mostrare questo modulo. Le risposte già inserite sono conservate.',
    durationUnit: (unit) => DURATION_UNIT_LABELS.it[unit],
    buffer: (reason, params) => bufferText('it', reason, params),
    display: displayFor('it'),
    requiredMarker: () => 'obbligatorio',
    rankMoveUp: (label) => `Sposta ${label} in alto`,
    rankMoveDown: (label) => `Sposta ${label} in basso`,
    rankRemove: (label) => `Rimuovi ${label}`,
    rankMoved: (label, position, total) =>
      `${label} è ora in posizione ${String(position)} di ${String(total)}.`,
    rowAdded: (position, total) => `Aggiunta la riga ${String(position)} di ${String(total)}.`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Aumenta ${label}` : `Riduci ${label}`,
    coordinateLatitude: () => 'Latitudine',
    coordinateLongitude: () => 'Longitudine',
    coordinateRange: (low, high) => `Tra ${low} e ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} deve essere tra ${low} e ${high}.`,
    coordinateNotDecimal: (member) =>
      `${member}: inserisci un numero decimale, per esempio -33.8688.`,
    positionClear: (label) => `Cancella ${label}`,
    noMatches: () => 'Nessuna opzione corrisponde a questa ricerca.',
    searchOptions: (label) => `Cerca in ${label}`,
    stepPrevious: () => 'Precedente',
    stepNext: () => 'Avanti',
    timeFormat: () => 'Usa il formato HH:MM o HH:MM:SS.',
    instantFormat: () => 'Usa il formato AAAA-MM-GGTHH:mm:ss.sssZ.',
    addressLine1: () => 'Indirizzo, riga 1',
    addressLine2: () => 'Indirizzo, riga 2',
    addressCity: () => 'Città',
    addressRegion: () => 'Regione / provincia',
    addressPostalCode: () => 'Codice postale',
    addressCountry: () => 'Paese',
    cacheLoading: () => 'Apertura del modulo salvato…',
    cacheOpenFailed: () => "Questo modulo non può essere aperto dall'archivio locale.",
    cacheOpenFailedDetail: () =>
      'Non è stato possibile leggere la copia salvata. Riprova e cerca un aggiornamento se il problema continua.',
    cacheReopenFailed: () =>
      "Non è stato possibile riaprire l'archivio locale. Le tue risposte sono ancora su questa schermata.",
    cacheOffline: () => 'Questo modulo non può essere aperto senza connessione.',
    cacheRetry: () => 'Riprova',
    cacheSubmit: () => 'Invia',
    cacheSubmitWriteFailed: () =>
      "L'archivio locale ha rifiutato il salvataggio. Le tue risposte sono ancora su questa schermata, quindi riprova.",
    cacheSubmitInvalid: () =>
      'Il modulo non è stato inviato. Controlla i campi evidenziati e riprova.',
    cacheSavedQueued: () => 'Salvato su questo dispositivo. Sarà inviato quando torni online.',
    cacheSavedExisting: () =>
      'Era già salvato su questo dispositivo. Sarà inviato quando torni online.',
    cacheDraftTitle: () => 'Riprendere le risposte salvate?',
    cacheDraftBody: (updatedAt) =>
      `Hai risposte salvate del ${formatDraftTimestamp(updatedAt, 'it')}. Puoi riprenderle o ricominciare.`,
    cacheDraftResume: () => 'Riprendi le risposte salvate',
    cacheDraftDiscard: () => 'Ricomincia',
    cacheDraftDiscardFailed: () =>
      'Non è stato possibile eliminare le tue risposte salvate. Sono ancora su questo dispositivo, quindi riprova.',
    cacheDraftReadFailed: () =>
      'Non è stato possibile leggere le tue risposte salvate. Nulla è stato sostituito su questo dispositivo, quindi riprova.',
    signatureUnavailable: (label) => `${label}: firma non disponibile su questo dispositivo.`,
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return 'Il modulo salvato non corrisponde alla copia prevista. Cerca un aggiornamento e riprova.';
        case 'no_record_date':
          return 'Questo modulo richiede una data di registrazione per aprirsi offline. Aprilo dopo aver impostato una data.';
        case 'table_digest_missing':
          return 'Una tabella necessaria a questo modulo non può essere verificata su questo dispositivo. Cerca un aggiornamento e riprova.';
        case 'table_digest_mismatch':
          return 'Una tabella salvata non corrisponde al modulo che la usa. Cerca un aggiornamento e riprova.';
        case 'table_missing':
          return 'Una tabella necessaria a questo modulo non è ancora salvata su questo dispositivo. Cerca un aggiornamento e riprova.';
        case 'table_stale':
          return 'Una tabella salvata non è aggiornata per questa registrazione. Cerca un aggiornamento e riprova.';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return 'Il modulo salvato non corrisponde alla copia prevista, quindi non è stato installato. Cerca un aggiornamento e riprova.';
        case 'artifact_conflict':
          return "Un'altra copia di questo modulo è già salvata su questo dispositivo. Cerca un aggiornamento e riprova.";
        case 'dataset_digest_mismatch':
          return 'Una tabella non corrisponde al modulo che la usa, quindi non è stato installato nulla. Cerca un aggiornamento e riprova.';
        case 'dataset_conflict':
          return "Un'altra copia di una tabella è già salvata su questo dispositivo. Cerca un aggiornamento e riprova.";
        case 'dataset_unpinned':
          return "L'aggiornamento contiene una tabella che questo modulo non usa, quindi non è stato installato nulla. Cerca un aggiornamento e riprova.";
      }
    },
  },
  // The shared sentences come from the pending translation draft. The cache frame is not in that
  // draft: it is written here so the device never falls back to English, and is reported for
  // native review with the catalogue. Shared ambiguities: the decimal separator, `seal` as
  // `заверить`, `signerFailed` naming a component, `nestedListRefused` assuming a form top level.
  ru: {
    required: (label, rowName) =>
      rowName === undefined
        ? `${label}: обязательное поле`
        : `${label} в строке ${rowName}: обязательное поле`,
    cardinality: (label, bound, count, limit) => {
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
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('ru', entry)).join(mediaSeparatorIn('ru'))
          : String(limit);
        return `${label} принимает ${admitted}. Этот файл: ${mediaTypeNameIn('ru', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'ru');
      return member === 'minBytes'
        ? `${label}: ${size}; минимум ${bound}.`
        : `${label}: ${size}; максимум ${bound}.`;
    },
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      // The reference frame, mirrored: a count of one takes the feminine singular verb and noun,
      // every other category takes `ожидалось` and the counting form the registry selected, so
      // `21 строка` and `22 строки` agree the way the language does rather than the way English
      // would. The parity gate holds this key equal to `FormCopy`, so the two cannot drift.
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
    invalidValue: (label) => `${label}: такое значение больше не предлагается`,
    unavailableOption: (label) => `${label}: этот вариант нельзя выбрать в этой записи`,
    emptyOptions: () => 'Варианты не предлагаются.',
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? 'Сначала заполните необходимые предыдущие поля, чтобы увидеть варианты.'
        : `Сначала заполните ${labels.join(LIST_SEPARATOR.ru)}, чтобы увидеть варианты.`,
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `Не удалось проверить, доступен ли ${optionLabel} для ${label}. Сервер ещё не ответил.`
        : `Не удалось проверить, доступен ли ${optionLabel} для ${label}. Здесь проверку выполнить нельзя.`,
    loadingOptions: () => 'Загружаем варианты…',
    optionsFailed: () => 'Варианты не загрузились.',
    loadMoreOptions: () => 'Загрузить ещё варианты',
    deferredValue: () => 'Отложено: сервер не передал это значение, поэтому здесь ответа нет.',
    withheldMessage: () => 'Это значение не соответствует ограниченному требованию.',
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label}: ответа пока нет.`
        : `${label} в строке ${rowName}: ответа пока нет.`,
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
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: две строки используют один ключ. Измените одну, чтобы строки различались.`
        : `${label}: другая строка уже использует ${rowName}. Выберите другой.`,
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
    signed: SIGNED_COPY.ru,
    captureSignature: (label) => `Подписать: ${label}`,
    captureFailed: () => 'Подпись не получена.',
    signerFailed: () => 'Поле подписи перестало отвечать.',
    attachMedia: () => 'Прикрепить файл',
    removeMedia: (name) => `Удалить: ${name}`,
    mediaFailed: () => 'Файл не прикреплён.',
    scanBarcode: (label) => `Сканировать штрихкод для ${label}`,
    barcodeScanning: () => 'Сканирование штрихкода…',
    barcodeFailed: () => 'Не удалось отсканировать штрихкод. Введите код вручную.',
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
    screenUnavailable: (screenId) => `Эту форму нельзя отправить (${screenId}).`,
    formRenderError: () => 'Не удалось показать эту форму. Введённые ответы сохранены.',
    durationUnit: (unit) => DURATION_UNIT_LABELS.ru[unit],
    buffer: (reason, params) => bufferText('ru', reason, params),
    display: displayFor('ru'),
    requiredMarker: () => 'обязательно',
    rankMoveUp: (label) => `Переместить выше: ${label}`,
    rankMoveDown: (label) => `Переместить ниже: ${label}`,
    rankRemove: (label) => `Удалить: ${label}`,
    rankMoved: (label, position, total) =>
      `${label}: теперь на позиции ${String(position)} из ${String(total)}.`,
    rowAdded: (position, total) => `Добавлена строка ${String(position)} из ${String(total)}.`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Увеличить: ${label}` : `Уменьшить: ${label}`,
    coordinateLatitude: () => 'Широта',
    coordinateLongitude: () => 'Долгота',
    coordinateRange: (low, high) => `От ${low} до ${high}`,
    coordinateOutOfRange: (member, low, high) =>
      `${member}: значение должно быть от ${low} до ${high}.`,
    coordinateNotDecimal: (member) => `${member}: укажите десятичное число, например -33.8688.`,
    positionClear: (label) => `Очистить: ${label}`,
    noMatches: () => 'Ни один вариант не соответствует этому поиску.',
    searchOptions: (label) => `Поиск: ${label}`,
    stepPrevious: () => 'Назад',
    stepNext: () => 'Далее',
    timeFormat: () => 'Используйте формат ЧЧ:ММ или ЧЧ:ММ:СС.',
    instantFormat: () => 'Используйте формат ГГГГ-ММ-ДДTЧЧ:мм:сс.сссZ.',
    addressLine1: () => 'Строка адреса 1',
    addressLine2: () => 'Строка адреса 2',
    addressCity: () => 'Город',
    addressRegion: () => 'Регион / область',
    addressPostalCode: () => 'Почтовый индекс',
    addressCountry: () => 'Страна',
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
      `У вас есть сохранённые ответы от ${formatDraftTimestamp(updatedAt, 'ru')}. Их можно продолжить или начать заново.`,
    cacheDraftResume: () => 'Продолжить сохранённые ответы',
    cacheDraftDiscard: () => 'Начать заново',
    cacheDraftDiscardFailed: () =>
      'Не удалось удалить сохранённые ответы. Они остаются на этом устройстве, поэтому повторите попытку.',
    cacheDraftReadFailed: () =>
      'Не удалось прочитать сохранённые ответы. На этом устройстве ничего не заменено, поэтому повторите попытку.',
    signatureUnavailable: (label) => `Подписать ${label} на этом устройстве нельзя.`,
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
  },
  // The shared sentences come from the pending translation draft. The cache frame is not in that
  // draft: it is written here so it never falls back to English, and is reported for native review
  // with the catalogue. Shared ambiguities: Chinese punctuation and spacing, `signerFailed`
  // naming a component, `nestedListRefused` assuming a form top level.
  zh: {
    required: (label, rowName) =>
      rowName === undefined ? `${label}为必填项` : `${rowName}中的${label}为必填项`,
    cardinality: (label, bound, count, limit) => {
      if (bound === 'minItems' && limit === 0) return undefined;
      const noun = (value: number): string => countForm('zh', value, { other: '行' });
      return bound === 'minItems'
        ? `${label}至少需要 ${String(limit)} ${noun(limit)}。当前有 ${String(count)} ${noun(count)}。`
        : `${label}最多允许 ${String(limit)} ${noun(limit)}。当前有 ${String(count)} ${noun(count)}。`;
    },
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('zh', entry)).join(mediaSeparatorIn('zh'))
          : String(limit);
        return `${label}接受${admitted}。此文件是${mediaTypeNameIn('zh', String(value))}。`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'zh');
      return member === 'minBytes'
        ? `${label}：${size}，最小为 ${bound}。`
        : `${label}：${size}，最大为 ${bound}。`;
    },
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      const noun = (value: number): string => countForm('zh', value, { other: '行' });
      return reason === undefined
        ? `${label}：按 ${source} 应为 ${String(expected)} ${noun(expected)}，当前记录有 ${String(actual)} ${noun(actual)}。`
        : reason === 'ceiling'
          ? `${label}：按 ${source} 计算的行数超过上限 ${String(ceiling ?? expected)}。`
          : `${label}：按 ${source} 计算的行数不是有效的整数。`;
    },
    invalidValue: (label) => `${label}：不再提供该值`,
    unavailableOption: (label) => `${label}：此记录不能选择该选项`,
    emptyOptions: () => '没有可用的选项。',
    optionsNeedDependencies: (labels) =>
      labels.length === 0
        ? '请先填写所需的前置字段以查看选项。'
        : `请先填写${labels.join(LIST_SEPARATOR.zh)}以查看选项。`,
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `无法确认${optionLabel}是否可用于${label}。服务器尚未答复。`
        : `无法确认${optionLabel}是否可用于${label}。此处无法完成这项检查。`,
    loadingOptions: () => '正在加载选项……',
    optionsFailed: () => '选项未加载。',
    loadMoreOptions: () => '加载更多选项',
    deferredValue: () => '已延后：服务器未提供该值，因此此处尚无答复。',
    withheldMessage: () => '此输入不符合受限要求。',
    notAnswered: (label, rowName) =>
      rowName === undefined ? `${label}尚未回答。` : `${rowName}中的${label}尚未回答。`,
    notEditable: (label, access) => {
      switch (access) {
        case 'masked':
          return `${label}：该值对你不可见。`;
        case 'hidden':
          return `${label}：该值不显示。`;
        case 'write_only':
          return `${label}：可以填写，但无法读回。`;
        case 'read_only':
        case 'read_write':
          return `${label}不可编辑`;
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}：有两行使用了同一个键。请修改其中一行，使每行各不相同。`
        : `${label}：另一行已使用${rowName}。请换一个。`,
    sectionToggle: (title, expanded) =>
      title === undefined
        ? expanded
          ? '收起区块'
          : '展开区块'
        : expanded
          ? `${title}：收起`
          : `${title}：展开`,
    stepsLabel: () => '步骤',
    stepAnnouncement: (position, total, title) =>
      `第 ${String(position)} 步，共 ${String(total)} 步：${title}`,
    stepStateCurrent: () => '当前页',
    stepStateComplete: () => '已完成',
    stepStateUnvisited: () => '未访问',
    stepStateBlocked: (count) => countForm('zh', count, { other: `待修正 ${String(count)} 项` }),
    rowsEmpty: () => '没有行。',
    nestedListRefused: () => '该列表包含行内行，当前版本尚不支持显示。请将内层列表移到表单的顶层。',
    rowRemoved: (count) =>
      count === 0
        ? '已删除该行，列表为空。'
        : countForm('zh', count, { other: `已删除该行，还剩 ${String(count)} 行。` }),
    rowAtPosition: (position) => `位于第 ${String(position)} 行`,
    addRow: () => '添加行',
    removeRow: (name) => `删除该行：${name}`,
    rowRemoveFailed: () => '未删除该行。',
    rowAddFailed: () => '未添加行。',
    rowRefused: () => '记录拒绝了该修改',
    signed: SIGNED_COPY.zh,
    captureSignature: (label) => `签署${label}`,
    captureFailed: () => '未获取到签名。',
    signerFailed: () => '签名面板已停止响应。',
    attachMedia: () => '添加文件',
    removeMedia: (name) => `移除${name}`,
    mediaFailed: () => '文件未添加。',
    scanBarcode: (label) => `扫描${label}的条形码`,
    barcodeScanning: () => '正在扫描条形码……',
    barcodeFailed: () => '无法扫描条形码。请手动输入代码。',
    positionCapture: (label) => `使用我的位置填写${label}`,
    positionRequesting: () => '正在获取位置……',
    positionIdleHint: () => '可以使用当前位置，也可以在下方填写坐标。',
    positionManualHint: () => '请在下方填写坐标。',
    positionDenied: () => '位置权限已被拒绝。请在下方填写坐标。',
    positionUnavailable: () => '此设备无法提供位置。请在下方填写坐标。',
    positionTimedOut: () => '获取位置超时。请在下方填写坐标。',
    positionFailed: () => '无法获取位置。',
    positionInvalidReading: () => '设备返回的位置超出有效范围。请在下方填写坐标。',
    screenUnavailable: (screenId) => `无法提交此表单（${screenId}）。`,
    formRenderError: () => '无法显示此表单。已填写的答案仍会保留。',
    durationUnit: (unit) => DURATION_UNIT_LABELS.zh[unit],
    buffer: (reason, params) => bufferText('zh', reason, params),
    display: displayFor('zh'),
    requiredMarker: () => '必填',
    rankMoveUp: (label) => `上移${label}`,
    rankMoveDown: (label) => `下移${label}`,
    rankRemove: (label) => `移除${label}`,
    rankMoved: (label, position, total) =>
      `${label} 现在位于第 ${String(position)} 位，共 ${String(total)} 项。`,
    rowAdded: (position, total) => `已添加第 ${String(position)} 行，共 ${String(total)} 行。`,
    integerStep: (label, direction) => (direction === 'increase' ? `增加${label}` : `减少${label}`),
    coordinateLatitude: () => '纬度',
    coordinateLongitude: () => '经度',
    coordinateRange: (low, high) => `${low} 至 ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member}必须介于 ${low} 和 ${high} 之间。`,
    coordinateNotDecimal: (member) => `${member}：请填写小数，例如 -33.8688。`,
    positionClear: (label) => `清除${label}`,
    noMatches: () => '没有匹配该搜索的选项。',
    searchOptions: (label) => `搜索${label}`,
    stepPrevious: () => '上一步',
    stepNext: () => '下一步',
    timeFormat: () => '请使用 HH:MM 或 HH:MM:SS 的格式。',
    instantFormat: () => '请使用 YYYY-MM-DDTHH:mm:ss.sssZ 的格式。',
    addressLine1: () => '地址行 1',
    addressLine2: () => '地址行 2',
    addressCity: () => '城市',
    addressRegion: () => '省/州',
    addressPostalCode: () => '邮政编码',
    addressCountry: () => '国家',
    cacheLoading: () => '正在打开已保存的表单……',
    cacheOpenFailed: () => '无法从本地存储打开此表单。',
    cacheOpenFailedDetail: () => '无法读取已保存的副本。请重试；如果仍然失败，请检查更新。',
    cacheReopenFailed: () => '无法重新打开本地存储。你的回答仍在此屏幕上。',
    cacheOffline: () => '无法离线打开此表单。',
    cacheRetry: () => '重试',
    cacheSubmit: () => '提交',
    cacheSubmitWriteFailed: () => '本地存储拒绝写入。你的回答仍在此屏幕上，请重试。',
    cacheSubmitInvalid: () => '表单无法提交。请检查标记的字段并重试。',
    cacheSavedQueued: () => '已保存到此设备，网络恢复后发送。',
    cacheSavedExisting: () => '此内容之前已保存到此设备，网络恢复后发送。',
    cacheDraftTitle: () => '继续已保存的回答？',
    // Native review on 保存过 versus 保存于: `保存过` marks the act (answers saved at some point),
    // where `保存于 ${updatedAt}` would read as the timestamp being the save instant.
    cacheDraftBody: (updatedAt) =>
      `你在 ${formatDraftTimestamp(updatedAt, 'zh')} 保存过回答。可以继续，也可以重新开始。`,
    cacheDraftResume: () => '继续已保存的回答',
    cacheDraftDiscard: () => '重新开始',
    cacheDraftDiscardFailed: () => '无法删除已保存的回答。它们仍在此设备上，请重试。',
    cacheDraftReadFailed: () => '无法读取已保存的回答。此设备上的内容未被替换，请重试。',
    signatureUnavailable: (label) => `${label}无法在此设备上签名。`,
    cacheRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_hash':
          return '已保存的表单与预期副本不一致。请检查更新并重试。';
        case 'no_record_date':
          return '此表单需要记录日期才能离线打开。请在设置日期后打开。';
        case 'table_digest_missing':
          return '此表单需要的表格无法在此设备上验证。请检查更新并重试。';
        case 'table_digest_mismatch':
          return '已保存的表格与此表单不一致。请检查更新并重试。';
        case 'table_missing':
          return '此表单需要的表格尚未保存到此设备。请检查更新并重试。';
        case 'table_stale':
          return '已保存的表格对此记录已过期。请检查更新并重试。';
      }
    },
    cachePublishRefusal: (refusal) => {
      switch (refusal.reason) {
        case 'artifact_digest_mismatch':
          return '已保存的表单与预期副本不一致，因此未安装。请检查更新并重试。';
        case 'artifact_conflict':
          return '此设备上已存在另一个表单副本。请检查更新并重试。';
        case 'dataset_digest_mismatch':
          return '表格与此表单不一致，因此未安装任何内容。请检查更新并重试。';
        case 'dataset_conflict':
          return '此设备上已存在另一个表格副本。请检查更新并重试。';
        case 'dataset_unpinned':
          return '更新包含此表单未使用的表格，因此未安装任何内容。请检查更新并重试。';
      }
    },
  },
};

/**
 * Per-projector cache of localized `HostCopy` instances (at most nine locale entries per live
 * projector). Slot projection results themselves are never cached here.
 */
const PROJECTED_CATALOGUES = new WeakMap<TimeslotClockProjector, Map<HostCopyLocale, HostCopy>>();

/**
 * The host copy for one locale, falling back to English for a locale it does not carry.
 *
 * Without a `projectTimeslot` projector, returns the module-static singleton for that locale with
 * zero allocation. With a projector, caches the derived `HostCopy` per `(projector, locale)` pair
 * in a `WeakMap` so live projectors allocate at most nine wrappers and are collected when released.
 */
export function hostCopy(locale?: string, projectTimeslot?: TimeslotClockProjector): HostCopy {
  const resolved: HostCopyLocale = locale === undefined ? 'en' : (hostCopyLocale(locale) ?? 'en');
  if (projectTimeslot === undefined) return CATALOGUE[resolved];
  let byLocale = PROJECTED_CATALOGUES.get(projectTimeslot);
  if (byLocale === undefined) {
    byLocale = new Map<HostCopyLocale, HostCopy>();
    PROJECTED_CATALOGUES.set(projectTimeslot, byLocale);
  }
  const cached = byLocale.get(resolved);
  if (cached !== undefined) return cached;
  const projected: HostCopy = Object.freeze({
    ...CATALOGUE[resolved],
    display: displayFor(resolved, projectTimeslot),
  });
  byLocale.set(resolved, projected);
  return projected;
}

/** Active locale tag for copy auto-localization; `undefined` defaults to English. */
export const LocaleContext: Context<string | undefined> = createContext<string | undefined>(
  undefined,
);

/** The active locale tag from the nearest `LocaleContext.Provider`, or `undefined`. */
export function useLocale(): string | undefined {
  return useContext(LocaleContext);
}

/**
 * Module-private frozen sentinel distinct by identity from `CATALOGUE.en` (`hostCopy('en')`).
 *
 * Keeps `HostCopyContext` backwards-compatible (`Context<HostCopy>`) while letting `useHostCopy()`
 * distinguish an omitted provider (auto-localize via `LocaleContext` + auto-project timeslots via
 * `useTimeslotClockProjector()`) from an explicit `<HostCopyContext.Provider value={hostCopy('en')}>`.
 */
const DEFAULT_HOST_COPY: HostCopy = Object.freeze({ ...CATALOGUE.en });

/** The copy the rendered tree reads; omit a provider to auto-localize from `LocaleContext`. */
export const HostCopyContext: Context<HostCopy> = createContext<HostCopy>(DEFAULT_HOST_COPY);

/** The host copy in force for the tree being rendered. */
export function useHostCopy(): HostCopy {
  const provided = useContext(HostCopyContext);
  const locale = useLocale();
  const projectTimeslot = useTimeslotClockProjector();
  return provided === DEFAULT_HOST_COPY ? hostCopy(locale, projectTimeslot) : provided;
}
