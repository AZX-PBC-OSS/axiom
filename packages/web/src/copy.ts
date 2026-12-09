import { createContext, useContext } from 'react';
import type { Context } from 'react';
import { renderValueText, useTimeslotClockProjector } from '@azx-pbc/axiom-react';
import { assertNever, isDurationUnit, isRecord } from '@azx-pbc/axiom-runtime';
import { cardinalCategory } from '@azx-pbc/axiom-runtime/messages';
import type { PluralCategory } from '@azx-pbc/axiom-runtime/messages';
import type {
  BufferRefusalReason,
  RenderTranslate,
  TimeslotClockProjector,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import type { DurationUnit, FieldAccess, Primitive, WireValue } from '@azx-pbc/axiom-runtime';
import { COUNTRY_NAMES } from './format/country-names.js';
import type { CountryLocale } from './format/country-names.js';
import { formatBytes } from './format/bytes.js';
import {
  formatCivilDate,
  formatInstant,
  isCivilDateString,
  isInstantString,
} from './format/date.js';
import { DEFAULT_DIGIT_POLICY } from './format/digits.js';
import { LOCALES, resolveLocale } from './format/locale.js';
import type { Locale } from './format/locale.js';
import {
  mediaTypeNameIn,
  mediaTypePluralIn,
  mediaTypeSeparatorIn,
  mediaTypeShortName,
} from './format/media-type.js';
import { isCanonicalMoneyText } from './format/money.js';
import { formatDecimal, groupCanonicalNumericText, isDecimalString } from './format/number.js';
import {
  projectTimeslotSlot,
  projectedWindowLabel,
  slotOf,
  utcWindowLabel,
} from './schedule/clock.js';

/**
 * The host's copy for the failures an artifact states no message key for.
 *
 * The runtime and the bindings deliberately invent no i18n key for `required`, `invalid-value`,
 * `access` or a refused screen, because an artifact that never declared one cannot be given one
 * here. A host must therefore supply the words — and must supply them *per locale*, or a Spanish
 * form shows a Spanish label inside an English sentence. This module is that host: one catalogue
 * for each of the nine shipped locales, and an English default for a tag outside them.
 *
 * The two ports below follow the same rule. A buffered entry refuses with a stable reason key,
 * which the host translates here; and a boolean or a list has no locale-neutral spelling, so the
 * host supplies the text through `display`, which the provider receives as `valueDisplay`.
 */
export interface FormCopy {
  /**
   * A binding the record does not satisfy.
   *
   * A row-scoped binding passes the row's resolved display name, because several rows of one
   * record share a label: "Make is required" in a summary names the field but not which of three
   * rows it is about. A key the host minted has no display name and is omitted, never printed.
   */
  readonly required: (label: string, rowName?: string) => string;
  /**
   * A repeating record outside its declared entry count. The count and the limit are the engine's
   * numbers, so the sentence never re-reads the record to restate them.
   *
   * A minimum of zero cannot fail, so it states nothing: the caller renders no sentence rather
   * than a rule about no entries.
   */
  readonly cardinality: (
    label: string,
    bound: 'minItems' | 'maxItems',
    count: number,
    limit: number,
  ) => string | undefined;
  /** A selection the field's domain no longer offers. */
  readonly invalidValue: (label: string) => string;
  /**
   * An offered option this record may not choose, `RULES-7.1.6`.
   *
   * It is a different cause from `invalidValue`, so the words are different too: the value is in
   * the list, and this record cannot hold it. A declaration that states its own reason, and a host
   * page that states one, carry the sentence instead of this fallback.
   */
  readonly unavailableOption: (label: string) => string;
  /** An offered option whose availability is still an open question, named by its label. */
  readonly undeterminedOption: (
    label: string,
    optionLabel: string,
    cause: 'deferred' | 'unknown',
  ) => string;
  /** A selected value a domain refuses when the summary cannot name the field it belongs to. */
  readonly invalidSelection: () => string;
  /** The withheld value itself, announced beside the host's visible stand-in. */
  readonly withheldValue: () => string;
  /**
   * Non-disclosing fallback sentence for a rule, gate, screen, or option-availability message whose
   * parameters were withheld and had no host `onMissingArgument` override.
   */
  readonly withheldMessage: () => string;
  /**
   * A value the server withheld, stated where a control would otherwise look empty.
   *
   * Deferral is not absence: the record holds a value, the server chose not to send it, and the
   * user may still answer the field. The sentence says which of those facts applies.
   */
  readonly deferredValue: () => string;
  /** A binding whose resolved access withholds the write. */
  /** Why a value is withheld, in the words of the withholding rather than one blanket sentence. */
  readonly notEditable: (label: string, access: FieldAccess) => string;
  /** A reserved row key another row already holds, named by the row's resolved display name. */
  readonly rowKey: (label: string, rowName?: string) => string;
  /**
   * A blocking fact the form is not painting yet, because the user has not supplied what would
   * make it answerable. It is a count, not a failure sentence, so it accuses nobody.
   */
  readonly unanswered: (count: number) => string;
  /**
   * One requirement with no answer yet, named so the summary can link to the control that would
   * answer it. A question, not a failure: it deliberately does not use the `required` sentence.
   */
  readonly notAnswered: (label: string, rowName?: string) => string;
  /**
   * The polite announcement after a row is appended: the position it landed at and the new
   * total, so a reader who is moved into the row also learns the list grew.
   */
  readonly rowAdded: (position: number, total: number) => string;
  /** The quiet heading above the painted failure list. */
  readonly summaryHeading: () => string;
  /** The word a screen reader hears beside a required label's asterisk. */
  readonly requiredMarker: () => string;
  /**
   * A captured signature as a person reads it: `Signed`, the time it was captured and how many
   * fields it covers. The signature's id is an internal reference and is never this text.
   */
  readonly signed: (at: string | undefined, covered: number | undefined) => string;
  /** A captured media value outside its declared type or byte bound. */
  readonly mediaConstraint: (
    label: string,
    member: 'accept' | 'minBytes' | 'maxBytes',
    limit: readonly string[] | number,
    value: string | number,
  ) => string;
  /**
   * What one media type is called in a sentence: `JPEG`, `a ZIP file`, never `image/jpeg`.
   *
   * A declaration and a file both state a wire spelling, and neither is a word a person reads.
   * The port is on the catalogue so a host can name a type its own product vocabulary knows.
   */
  readonly mediaTypeName: (mediaType: string) => string;
  /**
   * An array whose `rowsFrom` count differs from its length, or whose count expression was
   * refused (`MODEL-2.1.22`). The expression is shown as the artifact stated it.
   */
  readonly rowCount: (
    label: string,
    expected: number,
    actual: number,
    source: string,
    reason?: 'integer' | 'negative' | 'ceiling',
    ceiling?: number,
  ) => string;
  /** The host action that asks the signer for a signature over the record as shown. */
  readonly captureSignature: (label: string) => string;
  /** A capture the signer did not answer. The host's own detail is rendered apart from it. */
  readonly captureFailed: () => string;
  /** A signer that threw or rejected without a message of its own. */
  readonly signerFailed: () => string;
  /** A signature the device cannot perform, stated beside the read-only value. */
  readonly signatureUnavailable: (label: string) => string;
  /** The action that opens the host's file picker for one media field. */
  readonly attachMedia: () => string;
  /** The action that removes a captured media reference, naming it. */
  readonly removeMedia: (name: string) => string;
  /** A capture the host refused or failed; the host's detail is rendered apart from it. */
  readonly mediaFailed: () => string;
  /** A file larger than the declared `maxBytes`; the sizes are host-formatted. */
  readonly mediaTooLarge: (size: string, limit: string) => string;
  /** A host storage refusal where the file's size is not known. */
  readonly mediaServerRefused: () => string;
  /** The host action that reads a barcode for one field, naming the field it reads it for. */
  readonly scanBarcode: (label: string) => string;
  /** The state of a scan the host has not answered yet. */
  readonly barcodeScanning: () => string;
  /**
   * A scan that ended in nothing usable, stating the manual path that is still available.
   *
   * It names no cause beyond the failure because the host's own reason, when it gives one, is
   * rendered apart from the sentence.
   */
  readonly barcodeFailed: () => string;
  /**
   * A form whose subtree threw while painting, shown in place of the subtree.
   *
   * `FormProvider` keeps the session while the painted tree is replaced, so the sentence says
   * the answers are still held: nothing the reader entered was discarded with the subtree.
   * `renderWebFormError` paints this on a Web form that stated no `renderError` of its own.
   */
  readonly formRenderError: () => string;
  /** The collapse toggle a collapsible section or group renders. */
  readonly sectionToggle: (title: string | undefined, expanded: boolean) => string;
  /** The accessible name of the wizard's step navigation. */
  readonly stepsLabel: () => string;
  /** The live announcement after a step change. */
  readonly stepAnnouncement: (position: number, total: number, title: string) => string;
  /** The cursor's page, read after the title so the state is never colour alone. */
  readonly stepStateCurrent: () => string;
  /** A page the reader has visited and left clean. */
  readonly stepStateComplete: () => string;
  /** A page the reader has not reached. */
  readonly stepStateUnvisited: () => string;
  /** The visible count a blocked checkpoint states. */
  readonly stepStateBlocked: (count: number) => string;
  /** A repeating record with no committed rows. */
  readonly rowsEmpty: () => string;
  /** An array declared inside a row, which v1 cannot address; said instead of thrown. */
  readonly nestedListRefused: () => string;
  /** The polite count after a row is removed. */
  readonly rowRemoved: (count: number) => string;
  /** A row's group name: its position and, when it holds one, its natural key. */
  readonly rowHeading: (position: number, key: string) => string;
  /** A row's name when the host assigned no natural key. */
  readonly rowAtPosition: (position: number) => string;
  /** The add-row button. */
  readonly addRow: () => string;
  /** The remove-row button, naming the row it removes. */
  readonly removeRow: (name: string) => string;
  /** A structural refusal on removal; the engine's detail is rendered apart from it. */
  readonly rowRemoveFailed: () => string;
  /** A structural refusal on append; the engine's detail is rendered apart from it. */
  readonly rowAddFailed: () => string;
  /** A write the session refused, stated beside the control whose value was left unchanged. */
  readonly writeRefused: () => string;
  /** The fallback when a structural refusal is not an `Error`. */
  readonly rowRefused: () => string;
  /** A picker whose domain is still loading. */
  readonly loadingOptions: () => string;
  /** A picker whose domain failed to load; the loader's detail is rendered apart from it. */
  readonly optionsFailed: () => string;
  /** The action that asks a paginated domain for its next page. */
  readonly loadMoreOptions: () => string;
  /** The ordered-list controls. Each takes the item it acts on. */
  readonly rankMoveUp: (label: string) => string;
  readonly rankMoveDown: (label: string) => string;
  readonly rankRemove: (label: string) => string;
  /** The picker's placeholder that adds an item to the ranking. */
  readonly rankAdd: () => string;
  /** An empty ranking's instruction. */
  readonly rankEmpty: () => string;
  /** The add picker's name: the field it belongs to, then the action it offers. */
  readonly rankAddTo: (label: string) => string;
  /** The polite announcement after a move: the item, its new position and the total. */
  readonly rankMoved: (label: string, position: number, total: number) => string;
  /** The polite announcement after a removal, and how many entries remain. */
  readonly rankRemoved: (label: string, remaining: number) => string;
  /**
   * The two halves of a quantity's accessible name.
   *
   * A quantity is one measurement in two controls — the amount and its unit — so each states
   * which half it is, joined to the field's own label. Two controls with one name would make a
   * reader's "Amount" and "Unit" indistinguishable.
   */
  readonly quantityAmount: (label: string) => string;
  readonly quantityUnit: (label: string) => string;
  /** The stepper buttons of a whole-number quantity. */
  readonly quantityStep: (label: string, direction: 'increase' | 'decrease') => string;
  /**
   * The two stepper buttons of an integer entry.
   *
   * The amount is not in the name: the declared step can be 5 or 25, and a sentence that said
   * "by one" would lie about it. The label names the field, which is what a reader needs when
   * several integers share a form.
   */
  readonly integerStep: (label: string, direction: 'increase' | 'decrease') => string;
  /** The percentage sign a percentage entry shows beside its amount. */
  readonly percentageSign: () => string;
  /** The localized unit label shown beside a duration entry (`minutes`, `hours`, `seconds`). */
  readonly durationUnit: (unit: DurationUnit) => string;
  /**
   * The six members of an address editor. Each is a visible label; the field's own label is the
   * group's legend, and `memberScope` is the hidden half that keeps a reader who lands on
   * "Line 1" aware of which address it belongs to.
   */
  readonly addressLine1: () => string;
  readonly addressLine2: () => string;
  readonly addressCity: () => string;
  readonly addressRegion: () => string;
  readonly addressPostalCode: () => string;
  readonly addressCountry: () => string;
  /** The country picker's "no choice" entry. */
  readonly addressCountryPlaceholder: () => string;
  /** A member control's scope, appended to its own visible label for assistive technology. */
  readonly memberScope: (label: string) => string;
  /**
   * The localised name of an ISO 3166-1 alpha-2 code, or the code itself when the platform's CLDR
   * data does not name it. The control never prints a bare code as though it were a country.
   */
  readonly countryName: (code: string) => string;
  /** The two manual coordinate members, and the words that state their range. */
  readonly coordinateLatitude: () => string;
  readonly coordinateLongitude: () => string;
  readonly coordinateRange: (low: string, high: string) => string;
  readonly coordinateOutOfRange: (member: string, low: string, high: string) => string;
  readonly coordinateNotDecimal: (member: string) => string;
  /**
   * The capture action and the states it can end in.
   *
   * A denial, a missing device and a timeout are different facts, so each gets its own sentence
   * and each names the manual path that is still available.
   */
  readonly positionCapture: (label: string) => string;
  readonly positionRequesting: () => string;
  readonly positionIdleHint: () => string;
  /** The instruction a page with no capture port offers: the manual path is the only path. */
  readonly positionManualHint: () => string;
  readonly positionDenied: () => string;
  readonly positionUnavailable: () => string;
  readonly positionTimedOut: () => string;
  readonly positionFailed: () => string;
  readonly positionInvalidReading: () => string;
  readonly positionAccuracyLabel: () => string;
  readonly positionCapturedAtLabel: () => string;
  readonly positionMetres: (metres: string) => string;
  readonly positionCapturedAt: (iso: string) => string;
  /**
   * One refused buffered entry, from the stable reason key the layer states.
   *
   * The web layer also restates through this door: a quantity or percentage refusal the parser's
   * key would misname, and the bounds and step an integer entry states in words.
   */
  readonly buffer: (reason: BufferRefusalReason | WebBufferReason, params: BufferParams) => string;
  /** The locale text for a value whose canonical spelling is not display text. */
  readonly display: ValueDisplay;
  /** The "no choice" entry of a choice picker, which clears the answer. */
  readonly selectPlaceholder: () => string;
  /** The freeform tags rule, and the count it announces when entries commit. */
  readonly freeformTagsHint: () => string;
  readonly freeformTagsCount: (count: number) => string;
  /** A loaded picker whose domain offers nothing, stated apart from the loading sentence. */
  readonly emptyOptions: () => string;
  /**
   * A search whose page came back empty.
   *
   * It says the reader's text matched nothing, which is a different answer from a source that
   * offers no values at all: the second sentence must not accuse the reader's words.
   */
  readonly noMatches: () => string;
  /**
   * The marker appended to an option the declaration still offers but no longer recommends.
   *
   * A deprecated option stays selectable, so the marker is text rather than a disabled state:
   * the visible label and the screen reader hear the same words.
   */
  readonly deprecatedSuffix: () => string;
  /**
   * The one sentence a filtering combobox states about its own contract: typing narrows the
   * list and Enter chooses the highlighted option, where a native select commits on selection.
   */
  readonly comboboxHint: () => string;
}

type CopyTable = FormCopy;

/** The values a buffer refusal message interpolates. */
type BufferParams = Readonly<Record<string, string | number>> | undefined;

/**
 * A reason the web layer states where the parser's key would name the wrong family.
 *
 * The parser keeps its own keys: the web layer restates an over-scale quantity and a
 * whole-number refusal on a percentage, and states the bounds and step an integer entry
 * carries, through the same door with the numbers they name.
 */
export type WebBufferReason =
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
  Record<BufferRefusalReason | WebBufferReason, (params: BufferParams) => string>
>;

/** A count's forms, keyed by the CLDR category the vendored registry selects. */
type PluralForms = Readonly<Partial<Record<PluralCategory, string>>> & {
  readonly other: string;
};

/**
 * The form a count selects in one locale.
 *
 * The registry is the runtime's own vendored CLDR contract, never the host's `Intl.PluralRules`:
 * a device upgrade cannot move a branch, and a language whose rules the registry carries is read
 * with the same answer on Node, in a browser and on Hermes. `other` is the fallback a category the
 * sentence does not list reads, which is CLDR's own closure rule.
 */
function countForm(locale: CountryLocale, count: number, forms: PluralForms): string {
  return forms[cardinalCategory(locale, count)] ?? forms.other;
}

/**
 * A count with the noun it counts.
 *
 * Arabic's dual already means two, so a formal sentence writes `صفان` or `صفين` and never the
 * numeral before it; every other category keeps the numeral. The helper reads the same category
 * the form does, so the frames that name a count state one convention rather than two.
 */
function countedText(locale: CountryLocale, count: number, forms: PluralForms): string {
  const noun = countForm(locale, count, forms);
  return locale === 'ar' && cardinalCategory(locale, count) === 'two'
    ? noun
    : `${String(count)} ${noun}`;
}

const BUFFER_COPY: Readonly<Record<FormCopyLocale, BufferWords>> = {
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
  // Native review: the three `buffer.decimal.*` sentences name a separator without seeing the
  // parser. German writes a comma; if the field accepts only a full stop, this wording misleads.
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
    // `Schritt` is the wizard step in this catalogue (`Schritte`, `Schritt 1 von 3`), so the
    // numeric increment names itself: `Schrittweite`.
    'buffer.integer.step': (params) =>
      `Die angegebene Schrittweite ist ${String(params?.['step'] ?? 1)}; geben Sie die Antwort ein.`,
    'buffer.phone.e164': () =>
      'Verwenden Sie eine internationale Nummer, zum Beispiel +14155550123.',
    'buffer.date.nonexistent_day': () => 'Diesen Tag gibt es nicht.',
    'buffer.date.format': () => 'Verwenden Sie das Format JJJJ-MM-TT.',
  },
  // Native review: the three `buffer.decimal.*` sentences name a separator without seeing the
  // parser. Russian writes a comma; if the field accepts only a full stop, this wording misleads.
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
    // Native review on `приращения`: `шаг` alone is the wizard step in this catalogue
    // (`Шаги`, `Шаг 1 из 3`), so the numeric increment is spelled out.
    'buffer.integer.step': (params) =>
      `Заданный шаг приращения: ${String(params?.['step'] ?? 1)}; введите ответ.`,
    'buffer.phone.e164': () => 'Укажите международный номер, например +14155550123.',
    'buffer.date.nonexistent_day': () => 'Такого дня не существует.',
    'buffer.date.format': () => 'Используйте формат ГГГГ-ММ-ДД.',
  },
  // Native review: the three `buffer.decimal.*` sentences name a separator without seeing the
  // parser. Italian writes a comma; if the field accepts only a full stop, this wording misleads.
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
    // `passo` is the wizard step in this catalogue (`Passi`, `Passo 1 di 3`), so the numeric
    // increment names itself: `incremento`.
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

/** One refusal in the host's words. Both tables are closed, so neither can print a key. */
function bufferText(
  locale: FormCopyLocale,
  reason: BufferRefusalReason | WebBufferReason,
  params: BufferParams,
): string {
  return BUFFER_COPY[locale][reason](params);
}

/** The words a locale uses for a boolean. */
const YES_NO: Readonly<Record<CountryLocale, { readonly yes: string; readonly no: string }>> = {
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

/**
 * How a list of records reads when no entry has a scalar spelling of its own.
 *
 * A summary card that lists a row array has no text for each row: a row is a record, and a
 * record's neutral spelling is nothing. Joining those blanks with a comma renders a separator
 * between nothing, so the count in the host's own words is the honest summary. The noun is
 * selected by the runtime's CLDR category, because Russian needs three forms and Chinese needs
 * one frame for every count. A category a language does not use repeats the form it does use.
 */
const ROW_NOUNS: Readonly<Record<CountryLocale, Readonly<Record<PluralCategory, string>>>> = {
  en: { zero: 'rows', one: 'row', two: 'rows', few: 'rows', many: 'rows', other: 'rows' },
  es: { zero: 'filas', one: 'fila', two: 'filas', few: 'filas', many: 'filas', other: 'filas' },
  pt: {
    zero: 'linhas',
    one: 'linha',
    two: 'linhas',
    few: 'linhas',
    many: 'linhas',
    other: 'linhas',
  },
  fr: {
    zero: 'lignes',
    one: 'ligne',
    two: 'lignes',
    few: 'lignes',
    many: 'lignes',
    other: 'lignes',
  },
  // The standalone summary names a count, so Arabic's dual is the nominative `صفان`; a phrase
  // governed by a preposition takes the oblique `صفين`, which the frames that need it state.
  // The many arm is the singular accusative of 11-99 and the other arm the singular of 100+.
  ar: { zero: 'صفوف', one: 'صف', two: 'صفان', few: 'صفوف', many: 'صفًا', other: 'صف' },
  de: {
    zero: 'Zeilen',
    one: 'Zeile',
    two: 'Zeilen',
    few: 'Zeilen',
    many: 'Zeilen',
    other: 'Zeilen',
  },
  it: { zero: 'righe', one: 'riga', two: 'righe', few: 'righe', many: 'righe', other: 'righe' },
  ru: { zero: 'строк', one: 'строка', two: 'строки', few: 'строки', many: 'строк', other: 'строк' },
  zh: { zero: '行', one: '行', two: '行', few: '行', many: '行', other: '行' },
};

/**
 * The mark a catalogue knows for one currency.
 *
 * A code that is absent is printed as the code itself beside the amount, so an ISO currency the
 * table has no mark for stays legible rather than disappearing. Placement is `MONEY_MARK`'s
 * business; this is only the mark.
 */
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

/**
 * Where a locale writes the currency mark, and the gap before it, in CLDR 48's own spelling.
 *
 * Authored from CLDR 48 through Node 26.13.0's ICU, the same source and version as the country
 * names, so the shipped path calls no `Intl`. English and Chinese write the mark first with no
 * gap, Portuguese writes it first after a no-break space, and the other six write it last after
 * one. Arabic's pattern also states a leading right-to-left mark; the renderer isolates the value
 * instead, so the table carries placement and nothing invisible.
 */
const MONEY_MARK: Readonly<
  Record<CountryLocale, { readonly side: 'before' | 'after'; readonly gap: string }>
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

/**
 * A money value as a person reads it: `$120.00`, `1234,00 €` or `€ 1.234,00`, and `AUD` beside
 * the amount when the catalogue knows no mark. The scale places the fraction and is never
 * printed; the currency is stated once.
 *
 * The amount is grouped by the vendored number table, not by a hand-written comma: German and
 * Russian write `1.234,00` and `1 234,00`, while Spanish and Italian leave a four-digit integer
 * ungrouped (`1234,00 €`) and group from five (`12.345,00 €`); an English grouping would state
 * the wrong number to the reader. Only the integer part is grouped; the fraction keeps its
 * declared scale. The sign leads the whole value in every locale, so a negative prefix currency
 * is `-$1.00`, never `$-1.00`.
 */
function moneyText(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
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
  const amount = groupCanonicalNumericText(canonical, locale, DEFAULT_DIGIT_POLICY);
  const sign = amount.startsWith('-') ? '-' : '';
  const unsigned = sign === '' ? amount : amount.slice(1);
  const symbol = CURRENCY_SYMBOLS.get(currency);
  const { side, gap } = MONEY_MARK[locale];
  const mark = symbol ?? currency;
  // A code is a word, not a mark: CLDR separates it from the digits in every locale, including
  // the two whose symbol sits flush against them.
  const space = symbol === undefined ? '\u00A0' : gap;
  const placed = side === 'before' ? `${mark}${space}${unsigned}` : `${unsigned}${space}${mark}`;
  return `${sign}${placed}`;
}

/**
 * The order a locale writes the three date parts in a numeric signature line.
 *
 * The month names a formatted date would use are not available in this short reading, so each
 * language states its own numeric order: the slash is day-first for the Latin, Arabic and
 * Portuguese catalogues, a full stop separates the German and Russian parts, and Chinese writes
 * the year first. No `Intl` call decides this: the table is the contract, as it is for every
 * other locale mechanic in this package.
 */
type SignedDateOrder = 'day-first' | 'year-first' | 'day-dot';

const SIGNED_DATE_ORDER: Readonly<Record<CountryLocale, SignedDateOrder>> = {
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
function signedTimeText(iso: string, locale: CountryLocale): string {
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

/**
 * Per-locale signature attestation lines, shared by `FormCopy.signed` and `FormCopy.display`.
 *
 * Keeping the nine formatters in one table ensures a signature control, a read-only readout, and
 * a summary card produce identical localized text without exposing the wire `id`.
 */
const SIGNED_COPY: Readonly<Record<CountryLocale, SignedFormatter>> = {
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
      // The phrase is a nominative subject, so the dual is `حقلان` with the dual adjective and
      // no numeral; every other category keeps its count.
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

/**
 * The localised name of an alpha-2 code, from the vendored CLDR table.
 *
 * The table is committed data, not a platform query: a device's ICU release would decide the
 * words, so two hosts could paint different country names for the same record. A code the table
 * does not carry is painted as its code rather than guessed.
 */
function countryNameFor(locale: CountryLocale, code: string): string {
  if (!/^[A-Z]{2}$/u.test(code)) return code;
  return COUNTRY_NAMES[locale][code] ?? code;
}

/**
 * An address as a person reads it, for a read-only value or a summary.
 *
 * The members are joined in postal order (lines, city, region, postal code, country), and the
 * country is its localised name, not the wire's code. A postal code a country never issued is
 * no segment at all; a postal code that is present but not text is a malformed record, which
 * answers `undefined` rather than a coerced display. A record that is not a complete address
 * answers `undefined`, so the generic renderer keeps the value it knows rather than this
 * guessing at a half-shaped record.
 */
function addressTextFor(
  locale: CountryLocale,
  value: Readonly<Record<string, unknown>>,
): string | undefined {
  const line1 = value['line1'];
  const city = value['city'];
  const country = value['country'];
  if (typeof line1 !== 'string' || typeof city !== 'string' || typeof country !== 'string') {
    return undefined;
  }
  const postalCode = value['postalCode'];
  if (postalCode !== undefined && typeof postalCode !== 'string') return undefined;
  const parts = [line1];
  const line2 = value['line2'];
  if (typeof line2 === 'string') parts.push(line2);
  parts.push(city);
  const region = value['region'];
  if (typeof region === 'string') parts.push(region);
  if (postalCode !== undefined) parts.push(postalCode);
  parts.push(countryNameFor(locale, country));
  return parts.filter((part) => part !== '').join(LIST_SEPARATOR[locale]);
}

/**
 * The metre symbol one catalogue already prints, shared by the radius and the reading.
 *
 * Russian and Arabic write their own letter and Chinese its own character; the other six keep the
 * international `m`. `positionMetres` and a captured coordinate state the same unit, so they read
 * one table rather than two spellings that could drift.
 */
const METRE_SYMBOL: Readonly<Record<CountryLocale, string>> = {
  en: 'm',
  es: 'm',
  pt: 'm',
  fr: 'm',
  ar: 'م',
  de: 'm',
  it: 'm',
  ru: 'м',
  zh: '米',
};

/** The punctuation that separates the members of a list in each catalogue. */
const LIST_SEPARATOR: Readonly<Record<CountryLocale, string>> = {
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

/** The list separator for a locale tag, defaulting to English outside the nine shipped locales. */
export function listSeparatorFor(locale: string | undefined): string {
  return LIST_SEPARATOR[resolveLocale(locale).language];
}

/**
 * Localized duration unit labels for a duration control's visible affix, keyed by wire unit code.
 */
const DURATION_UNIT_LABELS: Readonly<
  Record<CountryLocale, Readonly<Record<DurationUnit, string>>>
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

/**
 * CLDR plural forms for each duration unit, used when formatting a decided `{ amount, unit }`
 * duration in a summary readout or read-only display.
 */
const DURATION_UNIT_FORMS: Readonly<
  Record<CountryLocale, Readonly<Record<DurationUnit, PluralForms>>>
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

/** Canonical numeric text formatted in the locale's marks, leaving non-canonical text unchanged. */
function formatNumericText(text: string, locale: CountryLocale): string {
  if (isDecimalString(text)) return formatDecimal(text, locale);
  if (isCanonicalMoneyText(text)) {
    return groupCanonicalNumericText(text, locale, DEFAULT_DIGIT_POLICY);
  }
  return text;
}

/** A coordinate accuracy radius formatted in the locale's marks with its metre symbol. */
function positionMetresFor(locale: CountryLocale, metres: string): string {
  return `${formatNumericText(metres, locale)} ${METRE_SYMBOL[locale]}`;
}

/** A measured quantity `{ value, unit }` formatted in the locale's numeric marks. */
function quantityTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
): string | undefined {
  const amount = value['value'];
  const unit = value['unit'];
  if (typeof amount !== 'string' || typeof unit !== 'string') return undefined;
  return `${formatNumericText(amount, locale)} ${unit}`;
}

/** A decided duration `{ amount, unit }` formatted with the locale's numeric marks and plural noun. */
function durationTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
): string | undefined {
  const amount = value['amount'];
  const unit = value['unit'];
  if (typeof amount !== 'number' || !Number.isFinite(amount) || !isDurationUnit(unit)) {
    return undefined;
  }
  return durationPhrase(amount, unit, locale);
}

/**
 * A measured span in a locale's plural-aware words.
 *
 * A decided `{ amount, unit }` readout and a schedule window's length are the same vocabulary,
 * so both compose this one function rather than keeping a second noun table. Arabic's dual
 * already means two, so it states no numeral before the noun; every other category keeps one.
 */
export function durationPhrase(amount: number, unit: DurationUnit, locale: Locale): string {
  const noun = countForm(locale, amount, DURATION_UNIT_FORMS[locale][unit]);
  return locale === 'ar' && cardinalCategory(locale, amount) === 'two'
    ? noun
    : `${formatNumericText(String(amount), locale)} ${noun}`;
}

/** A coordinate as a person reads it: the pair, and its accuracy radius when one was captured. */
function coordinateTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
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

/** Whether a record matches the wire shape of a `timeslot` value (`{ slotId, localDate, start, end }`). */
function isTimeslotRecord(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof value['localDate'] === 'string' &&
    typeof value['start'] === 'string' &&
    typeof value['end'] === 'string'
  );
}

/** A captured `media_ref` as a person reads it: display name, friendly type and localized size, never storage id. */
function mediaRefTextFor(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
  primitive?: Primitive,
): string | undefined {
  if (primitive !== 'media_ref' && !isMediaRefRecord(value)) return undefined;
  const rawName = value['name'];
  const rawFilename = value['filename'];
  const name =
    typeof rawName === 'string' ? rawName : typeof rawFilename === 'string' ? rawFilename : '';
  const mime = typeof value['mime'] === 'string' ? value['mime'] : '';
  const bytes = value['byteSize'];
  const size =
    typeof bytes === 'number' && Number.isFinite(bytes) ? formatBytes(bytes, locale) : '';
  return [name, mediaTypeShortName(mime), size].filter((part) => part !== '').join(' · ');
}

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

/** Formats one structured wire record (money, address, coordinate, quantity, duration, media_ref, or signature_ref). */
function structuredRecordText(
  value: Readonly<Record<string, unknown>>,
  locale: CountryLocale,
  primitive?: Primitive,
): string | undefined {
  return (
    moneyText(value, locale) ??
    addressTextFor(locale, value) ??
    coordinateTextFor(value, locale) ??
    quantityTextFor(value, locale) ??
    durationTextFor(value, locale) ??
    mediaRefTextFor(value, locale, primitive) ??
    signatureRefTextFor(value, SIGNED_COPY[locale], primitive)
  );
}

const SHIPPED_FORM_DISPLAYS: WeakSet<ValueDisplay> = new WeakSet();
const SHIPPED_DISPLAY_PROJECTORS: WeakMap<ValueDisplay, TimeslotClockProjector> = new WeakMap();

/** Whether a display callback is one of this module's shipped `formCopy(locale).display` ports. */
export function isShippedFormDisplay(display: ValueDisplay): boolean {
  return SHIPPED_FORM_DISPLAYS.has(display);
}

/** The `TimeslotClockProjector` bound to a shipped `formCopy(locale, projector).display`, if any. */
export function projectorOfFormDisplay(
  display: ValueDisplay | undefined,
): TimeslotClockProjector | undefined {
  return display === undefined ? undefined : SHIPPED_DISPLAY_PROJECTORS.get(display);
}

/**
 * Translates one compiled message key while respecting withheld parameters.
 *
 * Host `SessionProps.onMissingArgument` gets first crack because `{ paramsWithheld: true }` is
 * forwarded into `translate`; static messages that do not reference the omitted parameter pass
 * through untouched; and if `translate` still fell back to the raw `key`, the non-disclosing
 * `withheldMessage()` sentence replaces it so built-in renderers never leak raw keys.
 */
export function translateMessage(
  translate: RenderTranslate,
  key: string,
  params: Readonly<Record<string, WireValue>> | undefined,
  paramsWithheld: true | undefined,
  withheldMessage: () => string,
): string {
  const rendered =
    paramsWithheld === true
      ? translate(key, params, { paramsWithheld: true })
      : params === undefined
        ? translate(key)
        : translate(key, params);
  return paramsWithheld === true && rendered === key ? withheldMessage() : rendered;
}

function displayFor(locale: CountryLocale, projectTimeslot?: TimeslotClockProjector): ValueDisplay {
  const words = YES_NO[locale];
  const nouns = ROW_NOUNS[locale];
  const display: ValueDisplay = (value, primitive, itemPrimitive) => {
    if (isRecord(value) && primitive !== 'record') {
      if (projectTimeslot !== undefined && (primitive === undefined || primitive === 'timeslot')) {
        const slot = slotOf(value);
        if (slot !== undefined) {
          const projected = projectTimeslotSlot(slot, projectTimeslot);
          return projected === undefined
            ? utcWindowLabel(slot, locale)
            : projectedWindowLabel(projected, locale);
        }
      }
      const structured = structuredRecordText(value, locale, primitive);
      if (structured !== undefined) return structured;
    }
    if (typeof value === 'string') {
      // When the binding's primitive is known, only format strings whose primitive calls for
      // locale formatting; a plain string such as "2026" or "1234567" is never re-grouped.
      if (primitive === 'decimal') {
        return isDecimalString(value) ? formatDecimal(value, locale) : undefined;
      }
      if (primitive === 'date') {
        return isCivilDateString(value) ? formatCivilDate(value, locale) : undefined;
      }
      if (primitive === 'instant') {
        return isInstantString(value) ? formatInstant(value, locale) : undefined;
      }
      if (primitive !== undefined) return undefined;
      // Untyped call (summary readout or direct `display` call): civil dates and UTC instants have
      // unambiguous syntax, and a string carrying a fractional point is a decimal rather than a
      // year or identifier such as "2026".
      if (isCivilDateString(value)) return formatCivilDate(value, locale);
      if (isInstantString(value)) return formatInstant(value, locale);
      if (value.includes('.') && isDecimalString(value)) return formatDecimal(value, locale);
      return undefined;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      const text = String(value);
      if (isDecimalString(text)) return formatDecimal(text, locale);
    }
    if (typeof value === 'boolean') return value ? words.yes : words.no;
    if (Array.isArray(value)) {
      // A declared repeating-record array (`itemPrimitive === 'record'`) always summarizes as a
      // row count, the empty array included: zero rows is what the count frame's zero category
      // exists to state, and the undecided dash would read as a value that does not exist. An
      // untyped array keeps the older shapes: it summarizes as rows only when it has entries and
      // none of them is a structured value (money[], quantity[], duration[], address[],
      // coordinate[], media_ref[], signature_ref[], and timeslot[] format per item instead of
      // summarizing).
      const isRowArray =
        itemPrimitive === 'record'
          ? value.every(isRecord)
          : itemPrimitive === undefined &&
            value.length > 0 &&
            value.every(
              (entry) =>
                isRecord(entry) &&
                !isMediaRefRecord(entry) &&
                !isSignatureRefRecord(entry) &&
                !isTimeslotRecord(entry) &&
                structuredRecordText(entry, locale) === undefined,
            );
      if (isRowArray) {
        return countedText(locale, value.length, nouns);
      }
      return value
        .map((entry) =>
          entry === null
            ? ''
            : (display(entry, itemPrimitive) ?? renderValueText(entry, undefined, itemPrimitive)),
        )
        .join(LIST_SEPARATOR[locale]);
    }
    return undefined;
  };
  SHIPPED_FORM_DISPLAYS.add(display);
  if (projectTimeslot !== undefined) {
    SHIPPED_DISPLAY_PROJECTORS.set(display, projectTimeslot);
  }
  return display;
}

/**
 * The offending size and the declared bound, each in the sentence's own units.
 *
 * The bound and the offending size pass through the same formatter, which is what makes
 * `Photo is 12 MB; the limit is 5 MB` compare two sizes rather than two integer byte counts, and
 * the same formatter the capture panel's file line reads, so the two never disagree at GB scale
 * and above.
 */
function mediaSizeParts(
  limit: readonly string[] | number,
  value: string | number,
  locale: CountryLocale,
): { readonly size: string; readonly bound: string } {
  return {
    size: typeof value === 'number' ? formatBytes(value, locale) : value,
    bound: typeof limit === 'number' ? formatBytes(limit, locale) : limit.join(', '),
  };
}

/**
 * The locales this catalogue carries: the chrome's own locale list, and nothing else.
 *
 * `formCopy` answers English for a locale not named here, so the list is the difference between
 * "translated" and "fell back". It is `LOCALES` itself rather than a second hand-listed copy, so
 * a locale the format tables gain is a locale this catalogue carries, and a divergence between
 * the two cannot compile. It is exported because the parity gate cannot enumerate a private
 * table: the check that every locale is complete reads this list, and the generated region
 * table's list against it.
 */
export const FORM_COPY_LOCALES: typeof LOCALES = LOCALES;

/** One locale the catalogue carries. */
export type FormCopyLocale = (typeof FORM_COPY_LOCALES)[number];

/** The catalogue's own spelling of a locale tag, or `undefined` when it is not carried. */
export function shippedLocale(tag: string | undefined): FormCopyLocale | undefined {
  if (tag === undefined) return undefined;
  const { language } = resolveLocale(tag);
  for (const locale of FORM_COPY_LOCALES) {
    if (locale === language) return locale;
  }
  return undefined;
}

const CATALOGUE: Readonly<Record<FormCopyLocale, CopyTable>> = {
  en: {
    required: (label, rowName) =>
      rowName === undefined ? `${label} is required` : `${label} in ${rowName} is required`,
    cardinality: (label, bound, count, limit) => {
      // A minimum of zero cannot block, so there is no sentence to state: the caller omits it.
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
          ? limit.map((entry) => mediaTypePluralIn('en', entry)).join(mediaTypeSeparatorIn('en'))
          : String(limit);
        return `${label} takes ${admitted}. The file is ${mediaTypeNameIn('en', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'en');
      return member === 'minBytes'
        ? `${label} is ${size}; the minimum is ${bound}.`
        : `${label} is ${size}; the limit is ${bound}.`;
    },
    mediaTypeName: (mediaType) => mediaTypeNameIn('en', mediaType),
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
    undeterminedOption: (label, optionLabel, cause) => {
      const because =
        cause === 'deferred'
          ? 'The server has not answered yet.'
          : 'The check could not be answered here.';
      return `Could not check whether ${optionLabel} is available for ${label}. ${because}`;
    },
    invalidSelection: () => 'One of your answers is no longer available. Pick another.',
    withheldValue: () => 'The server did not send this value.',
    withheldMessage: () => 'This entry does not meet a restricted requirement.',
    deferredValue: () => 'The server did not send this value. You can still answer the field.',
    notEditable: (label, access) => {
      // Three different withholdings, and only one of them means "you cannot change this". A
      // write-only field is editable by design; telling its user it is "not editable" states a
      // state they can act on wrongly.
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
        default:
          return assertNever(access);
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: two rows share the same key. Change one so each row is distinct.`
        : `${label}: another row already uses ${rowName}. Pick a different one.`,
    unanswered: (count) =>
      countForm('en', count, {
        one: `${String(count)} item is not answered yet.`,
        other: `${String(count)} items are not answered yet.`,
      }),
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} still needs an answer.`
        : `${label} in ${rowName} still needs an answer.`,
    rowAdded: (position, total) => {
      const noun = countForm('en', total, { one: 'row', other: 'rows' });
      return `Row ${String(position)} added. The list now has ${String(total)} ${noun}.`;
    },
    summaryHeading: () => 'Check these answers',
    requiredMarker: () => 'required',
    signed: SIGNED_COPY.en,
    captureSignature: (label) => `Sign ${label}`,
    captureFailed: () => 'No signature was captured.',
    signerFailed: () => 'The signature pad stopped responding.',
    signatureUnavailable: (label) => `${label} cannot be signed on this device.`,
    attachMedia: () => 'Attach file',
    removeMedia: (name) => `Remove ${name}`,
    mediaFailed: () => 'The file was not attached.',
    mediaTooLarge: (size, limit) => `This file is ${size}; the limit is ${limit}.`,
    mediaServerRefused: () => 'The server refused this file.',
    scanBarcode: (label) => `Scan barcode for ${label}`,
    barcodeScanning: () => 'Scanning barcode…',
    barcodeFailed: () => 'The barcode could not be scanned. Enter the code manually instead.',
    formRenderError: () =>
      'This form could not be displayed. The answers already entered are still held.',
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
    rowHeading: (position, key) =>
      key === '' ? `Row ${String(position)}` : `Row ${String(position)}: ${key}`,
    rowAtPosition: (position) => `row ${String(position)}`,
    addRow: () => 'Add row',
    removeRow: (name) => `Remove row ${name}`,
    rowRemoveFailed: () => 'The row was not removed.',
    rowAddFailed: () => 'The row was not added.',
    writeRefused: () => 'The change was not saved. The value is unchanged.',
    rowRefused: () => 'the form did not accept the change',
    loadingOptions: () => 'Loading options…',
    optionsFailed: () => 'The options did not load.',
    loadMoreOptions: () => 'Load more options',
    rankMoveUp: (label) => `Move ${label} up`,
    rankMoveDown: (label) => `Move ${label} down`,
    rankRemove: (label) => `Remove ${label}`,
    rankAdd: () => 'Add an option…',
    rankEmpty: () => 'Choose an option to rank.',
    rankAddTo: (label) => `Add an option to ${label}`,
    rankMoved: (label, position, total) =>
      `${label} is now at position ${String(position)} of ${String(total)}.`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} removed. No options remain.`
        : countForm('en', remaining, {
            one: `${label} removed. ${String(remaining)} option remains.`,
            other: `${label} removed. ${String(remaining)} options remain.`,
          }),
    quantityAmount: (label) => `${label}, amount`,
    quantityUnit: (label) => `${label}, unit`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Increase ${label}` : `Decrease ${label}`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Increase ${label}` : `Decrease ${label}`,
    percentageSign: () => '%',
    durationUnit: (unit) => DURATION_UNIT_LABELS.en[unit],
    addressLine1: () => 'Line 1',
    addressLine2: () => 'Line 2',
    addressCity: () => 'City',
    addressRegion: () => 'Region / state',
    addressPostalCode: () => 'Postal code',
    addressCountry: () => 'Country',
    addressCountryPlaceholder: () => 'Choose a country…',
    memberScope: (label) => `in ${label}`,
    countryName: (code) => countryNameFor('en', code),
    coordinateLatitude: () => 'Latitude',
    coordinateLongitude: () => 'Longitude',
    coordinateRange: (low, high) => `Between ${low} and ${high}`,
    coordinateOutOfRange: (member, low, high) =>
      `Enter a ${member.toLowerCase()} between ${low} and ${high}.`,
    coordinateNotDecimal: (member) => `${member}: enter a decimal number, for example -33.8688.`,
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
    positionAccuracyLabel: () => 'Accuracy',
    positionCapturedAtLabel: () => 'Captured',
    positionMetres: (metres) => positionMetresFor('en', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'en'),
    buffer: (reason, params) => bufferText('en', reason, params),
    display: displayFor('en'),
    selectPlaceholder: () => 'Choose an option…',
    freeformTagsHint: () => 'Separate entries with commas.',
    freeformTagsCount: (count) =>
      countForm('en', count, {
        one: `${String(count)} entry.`,
        other: `${String(count)} entries.`,
      }),
    emptyOptions: () => 'This field has no options.',
    noMatches: () => 'No options match that search.',
    deprecatedSuffix: () => ' (no longer recommended)',
    comboboxHint: () =>
      'Type to narrow the list, then press Enter to choose the highlighted option.',
  },
  es: {
    required: (label, rowName) =>
      rowName === undefined ? `${label} es obligatorio` : `${label} en ${rowName} es obligatorio`,
    cardinality: (label, bound, count, limit) => {
      // Un mínimo de cero no puede incumplirse, así que no hay frase que mostrar.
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
          ? limit.map((entry) => mediaTypePluralIn('es', entry)).join(mediaTypeSeparatorIn('es'))
          : String(limit);
        return `${label} acepta ${admitted}. El archivo es ${mediaTypeNameIn('es', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'es');
      return member === 'minBytes'
        ? `${label} pesa ${size}; el mínimo es ${bound}.`
        : `${label} pesa ${size}; el límite es ${bound}.`;
    },
    mediaTypeName: (mediaType) => mediaTypeNameIn('es', mediaType),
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
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `No se pudo comprobar si ${optionLabel} está disponible para ${label}. El servidor aún no ha respondido.`
        : `No se pudo comprobar si ${optionLabel} está disponible para ${label}. La comprobación no se pudo resolver aquí.`,
    invalidSelection: () => 'Ya no se ofrece un valor seleccionado',
    withheldValue: () => 'El valor está oculto.',
    withheldMessage: () => 'Esta entrada no cumple con un requisito restringido.',
    deferredValue: () =>
      'Pendiente: el servidor retuvo este valor, así que aquí no se ha respondido.',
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
        default:
          return assertNever(access);
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: dos filas comparten la misma clave. Cambia una para que cada fila sea distinta.`
        : `${label}: otra fila ya usa ${rowName}. Elige una diferente.`,
    unanswered: (count) =>
      countForm('es', count, {
        one: `${String(count)} elemento aún no está respondido.`,
        other: `${String(count)} elementos aún no están respondidos.`,
      }),
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} aún necesita una respuesta.`
        : `${label} en ${rowName} aún necesita una respuesta.`,
    rowAdded: (position, total) => `Fila ${String(position)} de ${String(total)} añadida.`,
    summaryHeading: () => 'Revisa el formulario',
    requiredMarker: () => 'obligatorio',
    signed: SIGNED_COPY.es,
    captureSignature: (label) => `Firmar ${label}`,
    captureFailed: () => 'No se capturó ninguna firma.',
    signerFailed: () => 'El panel de firma dejó de responder.',
    signatureUnavailable: (label) => `${label} no se puede firmar en este dispositivo.`,
    attachMedia: () => 'Adjuntar archivo',
    removeMedia: (name) => `Quitar ${name}`,
    mediaFailed: () => 'El archivo no se adjuntó.',
    mediaTooLarge: (size, limit) => `El archivo pesa ${size}; el límite es ${limit}.`,
    mediaServerRefused: () => 'El servidor rechazó el archivo.',
    scanBarcode: (label) => `Escanear el código de barras de ${label}`,
    barcodeScanning: () => 'Escaneando el código de barras…',
    barcodeFailed: () =>
      'No se pudo escanear el código de barras. Introduce el código manualmente.',
    formRenderError: () =>
      'No se pudo mostrar este formulario. Las respuestas ya introducidas se conservan.',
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
    rowHeading: (position, key) =>
      key === '' ? `Fila ${String(position)}` : `Fila ${String(position)}: ${key}`,
    rowAtPosition: (position) => `en la posición ${String(position)}`,
    addRow: () => 'Añadir fila',
    removeRow: (name) => `Eliminar la fila ${name}`,
    rowRemoveFailed: () => 'La fila no se eliminó.',
    rowAddFailed: () => 'La fila no se añadió.',
    writeRefused: () => 'Ese cambio se rechazó y el valor quedó como estaba.',
    rowRefused: () => 'el registro rechazó el cambio',
    loadingOptions: () => 'Cargando opciones…',
    optionsFailed: () => 'Las opciones no se cargaron.',
    loadMoreOptions: () => 'Cargar más opciones',
    rankMoveUp: (label) => `Subir ${label}`,
    rankMoveDown: (label) => `Bajar ${label}`,
    rankRemove: (label) => `Quitar ${label}`,
    rankAdd: () => 'Añadir una opción…',
    rankEmpty: () => 'Elige una opción para ordenar.',
    rankAddTo: (label) => `${label}: añadir una opción`,
    rankMoved: (label, position, total) =>
      `${label} ahora está en la posición ${String(position)} de ${String(total)}.`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} eliminado. No quedan opciones.`
        : countForm('es', remaining, {
            one: `${label} eliminado. Queda ${String(remaining)} opción.`,
            other: `${label} eliminado. Quedan ${String(remaining)} opciones.`,
          }),
    quantityAmount: (label) => `${label}: importe`,
    quantityUnit: (label) => `${label}: unidad`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Aumentar ${label} en uno` : `Disminuir ${label} en uno`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Aumentar ${label}` : `Disminuir ${label}`,
    percentageSign: () => '%',
    durationUnit: (unit) => DURATION_UNIT_LABELS.es[unit],
    addressLine1: () => 'Línea 1',
    addressLine2: () => 'Línea 2',
    addressCity: () => 'Ciudad',
    addressRegion: () => 'Región / provincia',
    addressPostalCode: () => 'Código postal',
    addressCountry: () => 'País',
    addressCountryPlaceholder: () => 'Elige un país…',
    memberScope: (label) => `en ${label}`,
    countryName: (code) => countryNameFor('es', code),
    coordinateLatitude: () => 'Latitud',
    coordinateLongitude: () => 'Longitud',
    coordinateRange: (low, high) => `Entre ${low} y ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} debe estar entre ${low} y ${high}.`,
    coordinateNotDecimal: (member) => `${member}: usa un número decimal, por ejemplo -33.8688.`,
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
    positionAccuracyLabel: () => 'Precisión',
    positionCapturedAtLabel: () => 'Capturada',
    positionMetres: (metres) => positionMetresFor('es', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'es'),
    buffer: (reason, params) => bufferText('es', reason, params),
    display: displayFor('es'),
    selectPlaceholder: () => 'Elige una opción…',
    freeformTagsHint: () => 'Separa las entradas con comas.',
    freeformTagsCount: (count) =>
      countForm('es', count, {
        one: `${String(count)} entrada.`,
        other: `${String(count)} entradas.`,
      }),
    emptyOptions: () => 'No se ofrece ninguna opción.',
    noMatches: () => 'Ninguna opción coincide con esa búsqueda.',
    deprecatedSuffix: () => ' (obsoleta)',
    comboboxHint: () =>
      'Escribe para acotar la lista y pulsa Intro para elegir la opción resaltada.',
  },
  pt: {
    required: (label, rowName) =>
      rowName === undefined ? `${label} é obrigatório` : `${label} em ${rowName} é obrigatório`,
    cardinality: (label, bound, count, limit) => {
      // Um mínimo de zero não pode falhar, por isso não há frase a mostrar.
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
          ? limit.map((entry) => mediaTypePluralIn('pt', entry)).join(mediaTypeSeparatorIn('pt'))
          : String(limit);
        return `${label} aceita ${admitted}. O ficheiro é ${mediaTypeNameIn('pt', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'pt');
      return member === 'minBytes'
        ? `${label} pesa ${size}; o mínimo é ${bound}.`
        : `${label} pesa ${size}; o limite é ${bound}.`;
    },
    mediaTypeName: (mediaType) => mediaTypeNameIn('pt', mediaType),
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
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `Não foi possível verificar se ${optionLabel} está disponível para ${label}. O servidor ainda não respondeu.`
        : `Não foi possível verificar se ${optionLabel} está disponível para ${label}. A verificação não pôde ser resolvida aqui.`,
    invalidSelection: () => 'Um valor selecionado já não é oferecido',
    withheldValue: () => 'O valor está oculto.',
    withheldMessage: () => 'Esta entrada não cumpre um requisito restrito.',
    deferredValue: () =>
      'Pendente: o servidor retirou este valor, por isso não foi respondido aqui.',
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
        default:
          return assertNever(access);
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: duas linhas partilham a mesma chave. Altere uma para que cada linha seja distinta.`
        : `${label}: outra linha já usa ${rowName}. Escolha uma diferente.`,
    unanswered: (count) =>
      countForm('pt', count, {
        one: `${String(count)} item ainda não foi respondido.`,
        other: `${String(count)} itens ainda não foram respondidos.`,
      }),
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} ainda precisa de uma resposta.`
        : `${label} em ${rowName} ainda precisa de uma resposta.`,
    rowAdded: (position, total) => `Linha ${String(position)} de ${String(total)} adicionada.`,
    summaryHeading: () => 'Verifique o formulário',
    requiredMarker: () => 'obrigatório',
    signed: SIGNED_COPY.pt,
    captureSignature: (label) => `Assinar ${label}`,
    captureFailed: () => 'Nenhuma assinatura foi capturada.',
    signerFailed: () => 'O painel de assinatura deixou de responder.',
    signatureUnavailable: (label) => `${label} não pode ser assinado neste dispositivo.`,
    attachMedia: () => 'Anexar ficheiro',
    removeMedia: (name) => `Remover ${name}`,
    mediaFailed: () => 'O ficheiro não foi anexado.',
    mediaTooLarge: (size, limit) => `O ficheiro tem ${size}; o limite é ${limit}.`,
    mediaServerRefused: () => 'O servidor recusou o ficheiro.',
    scanBarcode: (label) => `Ler o código de barras de ${label}`,
    barcodeScanning: () => 'A ler o código de barras…',
    barcodeFailed: () => 'Não foi possível ler o código de barras. Introduza o código manualmente.',
    formRenderError: () =>
      'Não foi possível exibir este formulário. As respostas já introduzidas continuam guardadas.',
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
    rowHeading: (position, key) =>
      key === '' ? `Linha ${String(position)}` : `Linha ${String(position)}: ${key}`,
    rowAtPosition: (position) => `na posição ${String(position)}`,
    addRow: () => 'Adicionar linha',
    removeRow: (name) => `Remover a linha ${name}`,
    rowRemoveFailed: () => 'A linha não foi removida.',
    rowAddFailed: () => 'A linha não foi adicionada.',
    writeRefused: () => 'Essa alteração foi recusada e o valor ficou como estava.',
    rowRefused: () => 'o registo recusou a alteração',
    loadingOptions: () => 'A carregar opções…',
    optionsFailed: () => 'As opções não foram carregadas.',
    loadMoreOptions: () => 'Carregar mais opções',
    rankMoveUp: (label) => `Mover ${label} para cima`,
    rankMoveDown: (label) => `Mover ${label} para baixo`,
    rankRemove: (label) => `Remover ${label}`,
    rankAdd: () => 'Adicionar uma opção…',
    rankEmpty: () => 'Escolhe uma opção para ordenar.',
    rankAddTo: (label) => `${label}: adicionar uma opção`,
    rankMoved: (label, position, total) =>
      `${label} está agora na posição ${String(position)} de ${String(total)}.`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} removido. Não restam opções.`
        : countForm('pt', remaining, {
            one: `${label} removido. Resta ${String(remaining)} opção.`,
            other: `${label} removido. Restam ${String(remaining)} opções.`,
          }),
    quantityAmount: (label) => `${label}: valor`,
    quantityUnit: (label) => `${label}: unidade`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Aumentar ${label} em um` : `Diminuir ${label} em um`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Aumentar ${label}` : `Diminuir ${label}`,
    percentageSign: () => '%',
    durationUnit: (unit) => DURATION_UNIT_LABELS.pt[unit],
    addressLine1: () => 'Linha 1',
    addressLine2: () => 'Linha 2',
    addressCity: () => 'Cidade',
    addressRegion: () => 'Região / estado',
    addressPostalCode: () => 'Código postal',
    addressCountry: () => 'País',
    addressCountryPlaceholder: () => 'Escolhe um país…',
    memberScope: (label) => `em ${label}`,
    countryName: (code) => countryNameFor('pt', code),
    coordinateLatitude: () => 'Latitude',
    coordinateLongitude: () => 'Longitude',
    coordinateRange: (low, high) => `Entre ${low} e ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} tem de estar entre ${low} e ${high}.`,
    coordinateNotDecimal: (member) => `${member}: usa um número decimal, por exemplo -33.8688.`,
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
    positionAccuracyLabel: () => 'Precisão',
    positionCapturedAtLabel: () => 'Capturada',
    positionMetres: (metres) => positionMetresFor('pt', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'pt'),
    buffer: (reason, params) => bufferText('pt', reason, params),
    display: displayFor('pt'),
    selectPlaceholder: () => 'Escolhe uma opção…',
    freeformTagsHint: () => 'Separa as entradas com vírgulas.',
    freeformTagsCount: (count) =>
      countForm('pt', count, {
        one: `${String(count)} entrada.`,
        other: `${String(count)} entradas.`,
      }),
    emptyOptions: () => 'Não há opções oferecidas.',
    noMatches: () => 'Nenhuma opção corresponde a essa pesquisa.',
    deprecatedSuffix: () => ' (obsoleta)',
    comboboxHint: () =>
      'Escreve para reduzir a lista e prime Enter para escolher a opção destacada.',
  },
  ar: {
    required: (label, rowName) =>
      rowName === undefined ? `${label} مطلوب` : `${label} في ${rowName} مطلوب`,
    cardinality: (label, bound, count, limit) => {
      // الحد الأدنى صفر لا يمكن أن يُخالف، فلا جملة تُعرض.
      if (bound === 'minItems' && limit === 0) return undefined;
      // `يلزم` governs a nominative subject, so a minimum dual is `صفان`; `بـ` governs the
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
          ? limit.map((entry) => mediaTypePluralIn('ar', entry)).join(mediaTypeSeparatorIn('ar'))
          : String(limit);
        return `${label} يقبل ${admitted}. هذا الملف ${mediaTypeNameIn('ar', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'ar');
      return member === 'minBytes'
        ? `${label} حجمه ${size}؛ الحد الأدنى ${bound}.`
        : `${label} حجمه ${size}؛ الحد الأقصى ${bound}.`;
    },
    mediaTypeName: (mediaType) => mediaTypeNameIn('ar', mediaType),
    rowCount: (label, expected, actual, source, reason, ceiling) => {
      // `كان` puts its predicate in the accusative, so the expected dual is `صفين`; `يحتوي على`
      // governs the genitive, so the actual dual is the same oblique form. The dual states no
      // numeral, while every other category keeps its count.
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
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `تعذّر التحقق من توفر ${optionLabel} في ${label}. لم يردّ الخادم بعد.`
        : `تعذّر التحقق من توفر ${optionLabel} في ${label}. لم يُحسم الفحص هنا.`,
    invalidSelection: () => 'لم تعد القيمة المحددة معروضة',
    withheldValue: () => 'القيمة محجوبة.',
    withheldMessage: () => 'لا يستوفي هذا الإدخال متطلبًا مقيدًا.',
    deferredValue: () => 'مؤجّل — حجب الخادم هذه القيمة، لذلك لم تُجب هنا.',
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
        default:
          return assertNever(access);
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: صفّان يستخدمان المفتاح نفسه. غيّر أحدهما ليكون كل صف مميزًا.`
        : `${label}: صف آخر يستخدم ${rowName} بالفعل. اختر اسمًا مختلفًا.`,
    unanswered: (count) =>
      countForm('ar', count, {
        // The element is the subject of the clause, so the dual is `عنصران`.
        zero: `${String(count)} عناصر لم تُجب بعد.`,
        one: 'عنصر واحد لم يُجب بعد.',
        two: 'عنصران لم يُجبا بعد.',
        few: `${String(count)} عناصر لم تُجب بعد.`,
        many: `${String(count)} عنصرًا لم يُجب بعد.`,
        other: `${String(count)} عنصر لم يُجب بعد.`,
      }),
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} لا يزال بحاجة إلى إجابة.`
        : `${label} في ${rowName} لا يزال بحاجة إلى إجابة.`,
    rowAdded: (position, total) => `تمت إضافة الصف ${String(position)} من ${String(total)}.`,
    summaryHeading: () => 'يرجى مراجعة النموذج',
    requiredMarker: () => 'مطلوب',
    signed: SIGNED_COPY.ar,
    captureSignature: (label) => `توقيع ${label}`,
    captureFailed: () => 'لم يُلتقط أي توقيع.',
    signerFailed: () => 'توقّف لوح التوقيع عن الاستجابة.',
    signatureUnavailable: (label) => `تعذّر توقيع ${label} على هذا الجهاز.`,
    attachMedia: () => 'إرفاق ملف',
    removeMedia: (name) => `إزالة ${name}`,
    mediaFailed: () => 'لم يُرفق الملف.',
    mediaTooLarge: (size, limit) => `حجم الملف ${size}؛ الحد ${limit}.`,
    mediaServerRefused: () => 'رفض الخادم هذا الملف.',
    scanBarcode: (label) => `مسح الرمز الشريطي لـ ${label}`,
    barcodeScanning: () => 'جارٍ مسح الرمز الشريطي…',
    barcodeFailed: () => 'تعذّر مسح الرمز الشريطي. أدخل الرمز يدويًا.',
    formRenderError: () => 'تعذّر عرض هذا النموذج. الإجابات المُدخلة ما زالت محفوظة.',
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
            // `بقي` leaves the remaining row as its nominative subject, so the dual is `صفان`
            // with no numeral; every other category keeps its count.
            one: 'صف',
            two: 'صفان',
            few: 'صفوف',
            many: 'صفًا',
            other: 'صف',
          })}.`,
    rowHeading: (position, key) =>
      key === '' ? `الصف ${String(position)}` : `الصف ${String(position)}: ${key}`,
    rowAtPosition: (position) => `في الموضع ${String(position)}`,
    addRow: () => 'إضافة صف',
    removeRow: (name) => `إزالة الصف ${name}`,
    rowRemoveFailed: () => 'لم تُزل الصف.',
    rowAddFailed: () => 'لم تُضف الصف.',
    writeRefused: () => 'رُفض هذا التغيير وبقيت القيمة كما كانت.',
    rowRefused: () => 'رفض السجل التغيير',
    loadingOptions: () => 'جارٍ تحميل الخيارات…',
    optionsFailed: () => 'لم تُحمَّل الخيارات.',
    loadMoreOptions: () => 'تحميل المزيد من الخيارات',
    rankMoveUp: (label) => `نقل ${label} لأعلى`,
    rankMoveDown: (label) => `نقل ${label} لأسفل`,
    rankRemove: (label) => `إزالة ${label}`,
    rankAdd: () => 'إضافة خيار…',
    rankEmpty: () => 'اختر خيارًا للترتيب.',
    rankAddTo: (label) => `${label}: إضافة خيار`,
    rankMoved: (label, position, total) =>
      `${label} أصبح الآن في الموضع ${String(position)} من ${String(total)}.`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `تمت إزالة ${label}. لم تبقَ خيارات.`
        : countForm('ar', remaining, {
            // The option is the nominative subject of `بقي`, so the dual is `خياران`.
            one: `تمت إزالة ${label}. بقي خيار واحد.`,
            two: `تمت إزالة ${label}. بقي خياران.`,
            few: `تمت إزالة ${label}. بقي ${String(remaining)} خيارات.`,
            many: `تمت إزالة ${label}. بقي ${String(remaining)} خيارًا.`,
            other: `تمت إزالة ${label}. بقي ${String(remaining)} خيار.`,
          }),
    quantityAmount: (label) => `${label}: المبلغ`,
    quantityUnit: (label) => `${label}: الوحدة`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `زيادة ${label} بمقدار واحد` : `إنقاص ${label} بمقدار واحد`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `زيادة ${label}` : `إنقاص ${label}`,
    percentageSign: () => '٪',
    durationUnit: (unit) => DURATION_UNIT_LABELS.ar[unit],
    addressLine1: () => 'السطر 1',
    addressLine2: () => 'السطر 2',
    addressCity: () => 'المدينة',
    addressRegion: () => 'المنطقة / الولاية',
    addressPostalCode: () => 'الرمز البريدي',
    addressCountry: () => 'الدولة',
    addressCountryPlaceholder: () => 'اختر دولة…',
    memberScope: (label) => `في ${label}`,
    countryName: (code) => countryNameFor('ar', code),
    coordinateLatitude: () => 'خط العرض',
    coordinateLongitude: () => 'خط الطول',
    coordinateRange: (low, high) => `بين ${low} و${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} يجب أن يكون بين ${low} و${high}.`,
    coordinateNotDecimal: (member) => `${member}: أدخل رقمًا عشريًا، مثل -33.8688.`,
    positionCapture: (label) => `استخدم موقعي الحالي لـ ${label}`,
    positionRequesting: () => 'جارٍ طلب موقعك…',
    positionIdleHint: () => 'استخدم موقعك الحالي أو أدخل الإحداثيات أدناه.',
    positionManualHint: () => 'أدخل الإحداثيات أدناه.',
    positionDenied: () => 'تم رفض إذن الموقع. أدخل الإحداثيات أدناه.',
    positionUnavailable: () => 'لا يمكن لهذا الجهاز تحديد الموقع. أدخل الإحداثيات أدناه.',
    positionTimedOut: () => 'انتهت مهلة طلب الموقع. أدخل الإحداثيات أدناه.',
    positionFailed: () => 'تعذّرت قراءة الموقع.',
    positionInvalidReading: () => 'أعاد الجهاز موضعًا خارج النطاق الصالح. أدخل الإحداثيات أدناه.',
    positionAccuracyLabel: () => 'الدقة',
    positionCapturedAtLabel: () => 'تم الالتقاط',
    positionMetres: (metres) => positionMetresFor('ar', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'ar'),
    buffer: (reason, params) => bufferText('ar', reason, params),
    display: displayFor('ar'),
    selectPlaceholder: () => 'اختر خيارًا…',
    freeformTagsHint: () => 'افصل بين الإدخالات بفواصل.',
    freeformTagsCount: (count) =>
      countForm('ar', count, {
        // A count standing alone states the nominative dual `إدخالان`.
        zero: `${String(count)} إدخالات.`,
        one: 'إدخال واحد.',
        two: 'إدخالان.',
        few: `${String(count)} إدخالات.`,
        many: `${String(count)} إدخالًا.`,
        other: `${String(count)} إدخال.`,
      }),
    emptyOptions: () => 'لا توجد خيارات معروضة.',
    noMatches: () => 'لا يوجد أي خيار يطابق هذا البحث.',
    deprecatedSuffix: () => ' (مهملة)',
    comboboxHint: () => 'اكتب لتضييق القائمة ثم اضغط Enter لاختيار الخيار المميز.',
  },
  fr: {
    required: (label, rowName) =>
      rowName === undefined
        ? `${label} est obligatoire`
        : `${label} dans ${rowName} est obligatoire`,
    cardinality: (label, bound, count, limit) => {
      // Un minimum de zéro ne peut pas être enfreint : aucune phrase à afficher.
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
          ? limit.map((entry) => mediaTypePluralIn('fr', entry)).join(mediaTypeSeparatorIn('fr'))
          : String(limit);
        return `${label} accepte ${admitted}. Le fichier est ${mediaTypeNameIn('fr', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'fr');
      return member === 'minBytes'
        ? `${label} pèse ${size} ; le minimum est ${bound}.`
        : `${label} pèse ${size} ; la limite est ${bound}.`;
    },
    mediaTypeName: (mediaType) => mediaTypeNameIn('fr', mediaType),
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
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `Impossible de vérifier si ${optionLabel} est disponible pour ${label}. Le serveur n'a pas encore répondu.`
        : `Impossible de vérifier si ${optionLabel} est disponible pour ${label}. La vérification n'a pas pu être tranchée ici.`,
    invalidSelection: () => "Une valeur sélectionnée n'est plus proposée",
    withheldValue: () => 'La valeur est masquée.',
    withheldMessage: () => 'Cette saisie ne satisfait pas une exigence restreinte.',
    deferredValue: () =>
      "En attente : le serveur a retenu cette valeur, elle n'a donc pas été renseignée ici.",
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
        default:
          return assertNever(access);
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label} : deux lignes partagent la même clé. Modifiez-en une pour que chaque ligne soit distincte.`
        : `${label} : une autre ligne utilise déjà ${rowName}. Choisissez-en un autre.`,
    unanswered: (count) =>
      countForm('fr', count, {
        one: `${String(count)} élément n'a pas encore de réponse.`,
        other: `${String(count)} éléments n'ont pas encore de réponse.`,
      }),
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} attend encore une réponse.`
        : `${label} dans ${rowName} attend encore une réponse.`,
    rowAdded: (position, total) => `Ligne ${String(position)} sur ${String(total)} ajoutée.`,
    summaryHeading: () => 'Vérifiez le formulaire',
    requiredMarker: () => 'obligatoire',
    signed: SIGNED_COPY.fr,
    captureSignature: (label) => `Signer ${label}`,
    captureFailed: () => "Aucune signature n'a été capturée.",
    signerFailed: () => 'Le pavé de signature ne répond plus.',
    signatureUnavailable: (label) => `${label} ne peut pas être signé sur cet appareil.`,
    attachMedia: () => 'Joindre un fichier',
    removeMedia: (name) => `Retirer ${name}`,
    mediaFailed: () => "Le fichier n'a pas été joint.",
    mediaTooLarge: (size, limit) => `Ce fichier pèse ${size} ; la limite est ${limit}.`,
    mediaServerRefused: () => 'Le serveur a refusé ce fichier.',
    scanBarcode: (label) => `Scanner le code-barres de ${label}`,
    barcodeScanning: () => 'Lecture du code-barres…',
    barcodeFailed: () => "Le code-barres n'a pas pu être scanné. Saisissez le code manuellement.",
    formRenderError: () =>
      'Ce formulaire n’a pas pu être affiché. Les réponses déjà saisies sont conservées.',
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
    rowHeading: (position, key) =>
      key === '' ? `Ligne ${String(position)}` : `Ligne ${String(position)} : ${key}`,
    rowAtPosition: (position) => `à la position ${String(position)}`,
    addRow: () => 'Ajouter une ligne',
    removeRow: (name) => `Supprimer la ligne ${name}`,
    rowRemoveFailed: () => "La ligne n'a pas été supprimée.",
    rowAddFailed: () => "La ligne n'a pas été ajoutée.",
    writeRefused: () => 'Cette modification a été refusée et la valeur est restée inchangée.',
    rowRefused: () => "l'enregistrement a refusé la modification",
    loadingOptions: () => 'Chargement des options…',
    optionsFailed: () => "Les options n'ont pas été chargées.",
    loadMoreOptions: () => 'Charger plus d’options',
    rankMoveUp: (label) => `Monter ${label}`,
    rankMoveDown: (label) => `Descendre ${label}`,
    rankRemove: (label) => `Retirer ${label}`,
    rankAdd: () => 'Ajouter une option…',
    rankEmpty: () => 'Choisissez une option à classer.',
    rankAddTo: (label) => `${label} : ajouter une option`,
    rankMoved: (label, position, total) =>
      `${label} est maintenant à la position ${String(position)} sur ${String(total)}.`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} retiré. Aucune option ne reste.`
        : countForm('fr', remaining, {
            one: `${label} retiré. ${String(remaining)} option reste.`,
            other: `${label} retiré. ${String(remaining)} options restent.`,
          }),
    quantityAmount: (label) => `${label} : montant`,
    quantityUnit: (label) => `${label} : unité`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Augmenter ${label} de un` : `Diminuer ${label} de un`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Augmenter ${label}` : `Diminuer ${label}`,
    percentageSign: () => '%',
    durationUnit: (unit) => DURATION_UNIT_LABELS.fr[unit],
    addressLine1: () => 'Ligne 1',
    addressLine2: () => 'Ligne 2',
    addressCity: () => 'Ville',
    addressRegion: () => 'Région / état',
    addressPostalCode: () => 'Code postal',
    addressCountry: () => 'Pays',
    addressCountryPlaceholder: () => 'Choisissez un pays…',
    memberScope: (label) => `dans ${label}`,
    countryName: (code) => countryNameFor('fr', code),
    coordinateLatitude: () => 'Latitude',
    coordinateLongitude: () => 'Longitude',
    coordinateRange: (low, high) => `Entre ${low} et ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} doit être entre ${low} et ${high}.`,
    coordinateNotDecimal: (member) =>
      `${member} : saisissez un nombre décimal, par exemple -33.8688.`,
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
    positionAccuracyLabel: () => 'Précision',
    positionCapturedAtLabel: () => 'Capturée',
    positionMetres: (metres) => positionMetresFor('fr', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'fr'),
    buffer: (reason, params) => bufferText('fr', reason, params),
    display: displayFor('fr'),
    selectPlaceholder: () => 'Choisissez une option…',
    freeformTagsHint: () => 'Séparez les entrées par des virgules.',
    freeformTagsCount: (count) =>
      countForm('fr', count, {
        one: `${String(count)} entrée.`,
        other: `${String(count)} entrées.`,
      }),
    emptyOptions: () => 'Aucune option offerte.',
    noMatches: () => 'Aucune option ne correspond à cette recherche.',
    deprecatedSuffix: () => ' (obsolète)',
    comboboxHint: () =>
      'Tapez pour réduire la liste, puis appuyez sur Entrée pour choisir l’option surlignée.',
  },
  // Native review, from the pending translation draft: `buffer.decimal.*` says
  // `Dezimaltrennzeichen` because the parser was not visible when the string was written;
  // `signerFailed` names a component;
  // `nestedListRefused` assumes a form top level the builder may not model; `addressRegion`
  // (`Bundesland`) is wrong for Switzerland; `deferredValue` could be `Zurückgestellt` instead of
  // `Aufgeschoben`. No variant is invented here.
  de: {
    required: (label, rowName) =>
      rowName === undefined
        ? `${label} ist erforderlich`
        : `${label} in ${rowName} ist erforderlich`,
    cardinality: (label, bound, count, limit) => {
      // Ein Minimum von null kann nicht verletzt werden; es gibt keinen Satz dazu.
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
          ? limit.map((entry) => mediaTypePluralIn('de', entry)).join(mediaTypeSeparatorIn('de'))
          : String(limit);
        return `${label} akzeptiert ${admitted}. Die Datei ist ${mediaTypeNameIn('de', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'de');
      return member === 'minBytes'
        ? `${label}: ${size}; das Minimum ist ${bound}.`
        : `${label}: ${size}; das Maximum ist ${bound}.`;
    },
    mediaTypeName: (mediaType) => mediaTypeNameIn('de', mediaType),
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
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `${optionLabel} konnte für ${label} noch nicht geprüft werden. Der Server hat noch nicht geantwortet.`
        : `${optionLabel} konnte für ${label} nicht geprüft werden. Die Prüfung ließ sich hier nicht entscheiden.`,
    invalidSelection: () => 'Ein ausgewählter Wert wird nicht mehr angeboten',
    withheldValue: () => 'Der Wert wird zurückgehalten.',
    withheldMessage: () => 'Diese Eingabe erfüllt eine eingeschränkte Anforderung nicht.',
    deferredValue: () =>
      'Aufgeschoben: Der Server hat diesen Wert zurückgehalten, deshalb steht hier keine Antwort.',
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
        default:
          return assertNever(access);
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: Zwei Zeilen teilen denselben Schlüssel. Ändern Sie einen, damit jede Zeile eindeutig ist.`
        : `${label}: Eine andere Zeile verwendet bereits ${rowName}. Wählen Sie einen anderen.`,
    unanswered: (count) =>
      countForm('de', count, {
        one: `${String(count)} Eintrag ist noch nicht beantwortet.`,
        other: `${String(count)} Einträge sind noch nicht beantwortet.`,
      }),
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} braucht noch eine Antwort.`
        : `${label} in ${rowName} braucht noch eine Antwort.`,
    rowAdded: (position, total) => `Zeile ${String(position)} von ${String(total)} hinzugefügt.`,
    summaryHeading: () => 'Bitte prüfen Sie das Formular',
    requiredMarker: () => 'erforderlich',
    signed: SIGNED_COPY.de,
    captureSignature: (label) => `${label} unterschreiben`,
    captureFailed: () => 'Es wurde keine Unterschrift erfasst.',
    signerFailed: () => 'Das Signaturfeld reagiert nicht mehr.',
    signatureUnavailable: (label) => `${label} kann auf diesem Gerät nicht unterschrieben werden.`,
    attachMedia: () => 'Datei anhängen',
    removeMedia: (name) => `${name} entfernen`,
    mediaFailed: () => 'Die Datei wurde nicht angehängt.',
    mediaTooLarge: (size, limit) => `Diese Datei ist ${size} groß; zulässig sind ${limit}.`,
    mediaServerRefused: () => 'Der Server hat diese Datei abgelehnt.',
    scanBarcode: (label) => `Barcode für ${label} scannen`,
    barcodeScanning: () => 'Barcode wird gescannt…',
    barcodeFailed: () =>
      'Der Barcode konnte nicht gescannt werden. Geben Sie den Code stattdessen manuell ein.',
    formRenderError: () =>
      'Dieses Formular konnte nicht angezeigt werden. Die bereits eingegebenen Antworten bleiben erhalten.',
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
            one: `Zeile entfernt. Es bleibt ${String(count)} Zeile.`,
            other: `Zeile entfernt. Es bleiben ${String(count)} Zeilen.`,
          }),
    rowHeading: (position, key) =>
      key === '' ? `Zeile ${String(position)}` : `Zeile ${String(position)}: ${key}`,
    rowAtPosition: (position) => `an Position ${String(position)}`,
    addRow: () => 'Zeile hinzufügen',
    removeRow: (name) => `Zeile ${name} entfernen`,
    rowRemoveFailed: () => 'Die Zeile wurde nicht entfernt.',
    rowAddFailed: () => 'Die Zeile wurde nicht hinzugefügt.',
    writeRefused: () => 'Diese Änderung wurde abgelehnt, und der Wert ist unverändert geblieben.',
    rowRefused: () => 'der Datensatz hat die Änderung abgelehnt',
    loadingOptions: () => 'Optionen werden geladen…',
    optionsFailed: () => 'Die Optionen wurden nicht geladen.',
    // Not in the pending translation draft; written here and reported for native review.
    loadMoreOptions: () => 'Weitere Optionen laden',
    rankMoveUp: (label) => `${label} nach oben verschieben`,
    rankMoveDown: (label) => `${label} nach unten verschieben`,
    rankRemove: (label) => `${label} entfernen`,
    rankAdd: () => 'Option hinzufügen…',
    rankEmpty: () => 'Wählen Sie eine Option zum Sortieren.',
    rankAddTo: (label) => `${label}: Option hinzufügen`,
    rankMoved: (label, position, total) =>
      `${label} steht jetzt an Position ${String(position)} von ${String(total)}.`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `${label} entfernt. Die Reihenfolge ist leer.`
        : countForm('de', remaining, {
            one: `${label} entfernt. Es bleibt ${String(remaining)} Option.`,
            other: `${label} entfernt. Es bleiben ${String(remaining)} Optionen.`,
          }),
    quantityAmount: (label) => `${label}: Wert`,
    quantityUnit: (label) => `${label}: Einheit`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `${label} um eins erhöhen` : `${label} um eins verringern`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `${label} erhöhen` : `${label} verringern`,
    percentageSign: () => '%',
    durationUnit: (unit) => DURATION_UNIT_LABELS.de[unit],
    addressLine1: () => 'Adresszeile 1',
    addressLine2: () => 'Adresszeile 2',
    addressCity: () => 'Ort',
    addressRegion: () => 'Region / Bundesland',
    addressPostalCode: () => 'Postleitzahl',
    addressCountry: () => 'Land',
    addressCountryPlaceholder: () => 'Land auswählen…',
    memberScope: (label) => `im Feld ${label}`,
    countryName: (code) => countryNameFor('de', code),
    coordinateLatitude: () => 'Breitengrad',
    coordinateLongitude: () => 'Längengrad',
    coordinateRange: (low, high) => `Zwischen ${low} und ${high}`,
    coordinateOutOfRange: (member, low, high) =>
      `${member} muss zwischen ${low} und ${high} liegen.`,
    coordinateNotDecimal: (member) =>
      `${member}: Geben Sie eine Dezimalzahl ein, zum Beispiel -33.8688.`,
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
    positionAccuracyLabel: () => 'Genauigkeit',
    positionCapturedAtLabel: () => 'Erfasst',
    positionMetres: (metres) => positionMetresFor('de', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'de'),
    buffer: (reason, params) => bufferText('de', reason, params),
    display: displayFor('de'),
    selectPlaceholder: () => 'Option wählen…',
    freeformTagsHint: () => 'Trennen Sie Einträge durch Kommas.',
    freeformTagsCount: (count) =>
      countForm('de', count, {
        one: `${String(count)} Eintrag.`,
        other: `${String(count)} Einträge.`,
      }),
    emptyOptions: () => 'Es werden keine Optionen angeboten.',
    noMatches: () => 'Keine Option entspricht dieser Suche.',
    deprecatedSuffix: () => ' (veraltet)',
    comboboxHint: () =>
      'Geben Sie Text ein, um die Liste einzugrenzen, und drücken Sie dann die Eingabetaste, um die markierte Option zu wählen.',
  },
  // Native review, from the pending translation draft: `buffer.decimal.*` names a separator the
  // parser may not accept; `signerFailed` names a component; `nestedListRefused` assumes a form
  // top level; `deferredValue` (`Rinviato`)
  // may read as "postponed by us". No variant is invented here.
  it: {
    required: (label, rowName) =>
      rowName === undefined
        ? `${label}: campo obbligatorio`
        : `${label} in ${rowName}: campo obbligatorio`,
    cardinality: (label, bound, count, limit) => {
      // Un minimo di zero non può essere violato: nessuna frase da mostrare.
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
          ? limit.map((entry) => mediaTypePluralIn('it', entry)).join(mediaTypeSeparatorIn('it'))
          : String(limit);
        return `${label} accetta ${admitted}. Il file è ${mediaTypeNameIn('it', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'it');
      return member === 'minBytes'
        ? `${label}: ${size}; il minimo è ${bound}.`
        : `${label}: ${size}; il massimo è ${bound}.`;
    },
    mediaTypeName: (mediaType) => mediaTypeNameIn('it', mediaType),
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
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `Non è stato possibile verificare se ${optionLabel} è disponibile per ${label}. Il server non ha ancora risposto.`
        : `Non è stato possibile verificare se ${optionLabel} è disponibile per ${label}. Il controllo non è stato risolto qui.`,
    invalidSelection: () => 'Un valore selezionato non è più tra le opzioni',
    withheldValue: () => 'Il valore è trattenuto.',
    withheldMessage: () => 'Questa voce non soddisfa un requisito riservato.',
    deferredValue: () =>
      "Rinviato: il server ha trattenuto questo valore, quindi qui non c'è una risposta.",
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
        default:
          return assertNever(access);
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}: due righe usano la stessa chiave. Cambiane una perché ogni riga sia distinta.`
        : `${label}: un'altra riga usa già ${rowName}. Scegline una diversa.`,
    unanswered: (count) =>
      countForm('it', count, {
        one: `${String(count)} elemento senza risposta.`,
        other: `${String(count)} elementi senza risposta.`,
      }),
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label} aspetta ancora una risposta.`
        : `${label} in ${rowName} aspetta ancora una risposta.`,
    rowAdded: (position, total) => `Aggiunta la riga ${String(position)} di ${String(total)}.`,
    summaryHeading: () => 'Controlla il modulo',
    requiredMarker: () => 'obbligatorio',
    signed: SIGNED_COPY.it,
    captureSignature: (label) => `Firma ${label}`,
    captureFailed: () => 'Nessuna firma è stata acquisita.',
    signerFailed: () => 'Il riquadro della firma non risponde più.',
    signatureUnavailable: (label) => `${label}: firma non disponibile su questo dispositivo.`,
    attachMedia: () => 'Allega file',
    removeMedia: (name) => `Rimuovi ${name}`,
    mediaFailed: () => 'Il file non è stato allegato.',
    mediaTooLarge: (size, limit) => `Questo file è ${size}; il limite è ${limit}.`,
    mediaServerRefused: () => 'Il server ha rifiutato questo file.',
    scanBarcode: (label) => `Scansiona il codice a barre di ${label}`,
    barcodeScanning: () => 'Scansione del codice a barre…',
    barcodeFailed: () =>
      'Non è stato possibile scansionare il codice a barre. Inserisci il codice manualmente.',
    formRenderError: () =>
      'Non è stato possibile mostrare questo modulo. Le risposte già inserite sono conservate.',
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
            one: `Riga rimossa. Resta ${String(count)} riga.`,
            other: `Riga rimossa. Restano ${String(count)} righe.`,
          }),
    rowHeading: (position, key) =>
      key === '' ? `Riga ${String(position)}` : `Riga ${String(position)}: ${key}`,
    rowAtPosition: (position) => `in posizione ${String(position)}`,
    addRow: () => 'Aggiungi riga',
    removeRow: (name) => `Rimuovi la riga ${name}`,
    rowRemoveFailed: () => 'La riga non è stata rimossa.',
    rowAddFailed: () => 'La riga non è stata aggiunta.',
    writeRefused: () => "La modifica è stata rifiutata e il valore è rimasto com'era.",
    rowRefused: () => 'la registrazione ha rifiutato la modifica',
    loadingOptions: () => 'Caricamento delle opzioni…',
    optionsFailed: () => 'Le opzioni non sono state caricate.',
    // Not in the pending translation draft; written here and reported for native review.
    loadMoreOptions: () => 'Carica altre opzioni',
    rankMoveUp: (label) => `Sposta ${label} in alto`,
    rankMoveDown: (label) => `Sposta ${label} in basso`,
    rankRemove: (label) => `Rimuovi ${label}`,
    rankAdd: () => "Aggiungi un'opzione…",
    rankEmpty: () => "Scegli un'opzione da ordinare.",
    rankAddTo: (label) => `${label}: aggiungi un'opzione`,
    rankMoved: (label, position, total) =>
      `${label} è ora in posizione ${String(position)} di ${String(total)}.`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `Rimosso: ${label}. L'ordine è vuoto.`
        : countForm('it', remaining, {
            one: `Rimosso: ${label}. Resta ${String(remaining)} opzione.`,
            other: `Rimosso: ${label}. Restano ${String(remaining)} opzioni.`,
          }),
    quantityAmount: (label) => `${label}: valore`,
    quantityUnit: (label) => `${label}: unità`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `Aumenta ${label} di uno` : `Riduci ${label} di uno`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Aumenta ${label}` : `Riduci ${label}`,
    percentageSign: () => '%',
    durationUnit: (unit) => DURATION_UNIT_LABELS.it[unit],
    addressLine1: () => 'Indirizzo, riga 1',
    addressLine2: () => 'Indirizzo, riga 2',
    addressCity: () => 'Città',
    addressRegion: () => 'Regione / provincia',
    addressPostalCode: () => 'Codice postale',
    addressCountry: () => 'Paese',
    addressCountryPlaceholder: () => 'Scegli un paese…',
    memberScope: (label) => `nel campo ${label}`,
    countryName: (code) => countryNameFor('it', code),
    coordinateLatitude: () => 'Latitudine',
    coordinateLongitude: () => 'Longitudine',
    coordinateRange: (low, high) => `Tra ${low} e ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member} deve essere tra ${low} e ${high}.`,
    coordinateNotDecimal: (member) =>
      `${member}: inserisci un numero decimale, per esempio -33.8688.`,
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
    positionAccuracyLabel: () => 'Precisione',
    positionCapturedAtLabel: () => 'Rilevata',
    positionMetres: (metres) => positionMetresFor('it', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'it'),
    buffer: (reason, params) => bufferText('it', reason, params),
    display: displayFor('it'),
    selectPlaceholder: () => "Scegli un'opzione…",
    freeformTagsHint: () => 'Separa le voci con le virgole.',
    freeformTagsCount: (count) =>
      countForm('it', count, {
        one: `${String(count)} voce.`,
        other: `${String(count)} voci.`,
      }),
    emptyOptions: () => 'Nessuna opzione disponibile.',
    noMatches: () => 'Nessuna opzione corrisponde a questa ricerca.',
    // Native review: the suffix follows a label whose grammatical gender is unknown, so `obsoleto`
    // (masculine) agreed with nothing in the sentence; `in disuso` is a prepositional phrase that
    // agrees with no noun.
    deprecatedSuffix: () => ' (in disuso)',
    comboboxHint: () =>
      "Digita per restringere la lista, poi premi Invio per scegliere l'opzione evidenziata.",
  },
  // Native review, from the pending translation draft: `buffer.decimal.*` names a separator the
  // parser may not accept; the `display` row nouns now select one, few and many through the CLDR
  // registry, but a reviewer should confirm the summary frame; `seal` is `заверить` (attest) and
  // `verifyMatch` depends on that choice; `signerFailed` names a component;
  // `nestedListRefused` assumes a form top level; `item` is
  // `пункт` in counts and `элемент` in the host chrome. No variant is invented here.
  ru: {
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
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('ru', entry)).join(mediaTypeSeparatorIn('ru'))
          : String(limit);
        return `${label} принимает ${admitted}. Этот файл: ${mediaTypeNameIn('ru', String(value))}.`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'ru');
      return member === 'minBytes'
        ? `${label}: ${size}; минимум ${bound}.`
        : `${label}: ${size}; максимум ${bound}.`;
    },
    mediaTypeName: (mediaType) => mediaTypeNameIn('ru', mediaType),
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
    invalidValue: (label) => `${label}: такое значение больше не предлагается`,
    unavailableOption: (label) => `${label}: этот вариант нельзя выбрать в этой записи`,
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `Не удалось проверить, доступен ли ${optionLabel} для ${label}. Сервер ещё не ответил.`
        : `Не удалось проверить, доступен ли ${optionLabel} для ${label}. Здесь проверку выполнить нельзя.`,
    invalidSelection: () => 'Выбранное значение больше не предлагается',
    withheldValue: () => 'Значение не передано.',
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
    unanswered: (count) =>
      countForm('ru', count, {
        one: `Без ответа: ${String(count)} пункт.`,
        few: `Без ответа: ${String(count)} пункта.`,
        many: `Без ответа: ${String(count)} пунктов.`,
        other: `Без ответа: ${String(count)} пунктов.`,
      }),
    notAnswered: (label, rowName) =>
      rowName === undefined
        ? `${label}: ответа пока нет.`
        : `${label} в строке ${rowName}: ответа пока нет.`,
    rowAdded: (position, total) => `Добавлена строка ${String(position)} из ${String(total)}.`,
    summaryHeading: () => 'Проверьте форму',
    requiredMarker: () => 'обязательно',
    signed: SIGNED_COPY.ru,
    captureSignature: (label) => `Подписать: ${label}`,
    captureFailed: () => 'Подпись не получена.',
    signerFailed: () => 'Поле подписи перестало отвечать.',
    signatureUnavailable: (label) => `Подписать ${label} на этом устройстве нельзя.`,
    attachMedia: () => 'Прикрепить файл',
    removeMedia: (name) => `Удалить: ${name}`,
    mediaFailed: () => 'Файл не прикреплён.',
    mediaTooLarge: (size, limit) => `Размер файла: ${size}; предел: ${limit}.`,
    mediaServerRefused: () => 'Сервер отклонил этот файл.',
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
    rowHeading: (position, key) =>
      key === '' ? `Строка ${String(position)}` : `Строка ${String(position)}: ${key}`,
    rowAtPosition: (position) => `на позиции ${String(position)}`,
    addRow: () => 'Добавить строку',
    removeRow: (name) => `Удалить строку: ${name}`,
    rowRemoveFailed: () => 'Строка не удалена.',
    rowAddFailed: () => 'Строка не добавлена.',
    writeRefused: () => 'Изменение отклонено, значение осталось прежним.',
    rowRefused: () => 'запись отклонила изменение',
    loadingOptions: () => 'Загружаем варианты…',
    optionsFailed: () => 'Варианты не загрузились.',
    // Not in the pending translation draft; written here and reported for native review.
    loadMoreOptions: () => 'Загрузить ещё варианты',
    rankMoveUp: (label) => `Переместить выше: ${label}`,
    rankMoveDown: (label) => `Переместить ниже: ${label}`,
    rankRemove: (label) => `Удалить: ${label}`,
    rankAdd: () => 'Добавить вариант…',
    rankEmpty: () => 'Выберите вариант для упорядочивания.',
    rankAddTo: (label) => `${label}: добавить вариант`,
    rankMoved: (label, position, total) =>
      `${label}: теперь на позиции ${String(position)} из ${String(total)}.`,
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
      direction === 'increase'
        ? `Увеличить на единицу: ${label}`
        : `Уменьшить на единицу: ${label}`,
    integerStep: (label, direction) =>
      direction === 'increase' ? `Увеличить: ${label}` : `Уменьшить: ${label}`,
    percentageSign: () => '%',
    durationUnit: (unit) => DURATION_UNIT_LABELS.ru[unit],
    addressLine1: () => 'Строка адреса 1',
    addressLine2: () => 'Строка адреса 2',
    addressCity: () => 'Город',
    addressRegion: () => 'Регион / область',
    addressPostalCode: () => 'Почтовый индекс',
    addressCountry: () => 'Страна',
    addressCountryPlaceholder: () => 'Выберите страну…',
    memberScope: (label) => `в поле «${label}»`,
    countryName: (code) => countryNameFor('ru', code),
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
    positionAccuracyLabel: () => 'Точность',
    positionCapturedAtLabel: () => 'Получено',
    positionMetres: (metres) => positionMetresFor('ru', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'ru'),
    buffer: (reason, params) => bufferText('ru', reason, params),
    display: displayFor('ru'),
    selectPlaceholder: () => 'Выберите вариант…',
    freeformTagsHint: () => 'Разделяйте элементы запятыми.',
    freeformTagsCount: (count) =>
      countForm('ru', count, {
        one: `${String(count)} элемент.`,
        few: `${String(count)} элемента.`,
        many: `${String(count)} элементов.`,
        other: `${String(count)} элементов.`,
      }),
    emptyOptions: () => 'Варианты не предлагаются.',
    noMatches: () => 'Ни один вариант не соответствует этому поиску.',
    deprecatedSuffix: () => ' (устарело)',
    comboboxHint: () =>
      'Введите текст, чтобы сузить список, затем нажмите Enter, чтобы выбрать выделенный вариант.',
  },
  // Native review, from the pending translation draft: punctuation is the Chinese six-dot
  // ellipsis, a declarative sentence ends with `。`, and a placeholder meets Chinese text with a
  // space; `signerFailed` names a component; `nestedListRefused` assumes a form top level; the
  // measure word belongs to the
  // noun (行, 项, 条, 个, 栏). No variant is invented here.
  zh: {
    required: (label, rowName) =>
      rowName === undefined ? `${label}为必填项` : `${rowName}中的${label}为必填项`,
    cardinality: (label, bound, count, limit) => {
      // 下限为零时不会被违反，因此没有要显示的句子。
      if (bound === 'minItems' && limit === 0) return undefined;
      const noun = (value: number): string => countForm('zh', value, { other: '行' });
      return bound === 'minItems'
        ? `${label}至少需要 ${String(limit)} ${noun(limit)}。当前有 ${String(count)} ${noun(count)}。`
        : `${label}最多允许 ${String(limit)} ${noun(limit)}。当前有 ${String(count)} ${noun(count)}。`;
    },
    mediaConstraint: (label, member, limit, value) => {
      if (member === 'accept') {
        const admitted = Array.isArray(limit)
          ? limit.map((entry) => mediaTypePluralIn('zh', entry)).join(mediaTypeSeparatorIn('zh'))
          : String(limit);
        return `${label}接受${admitted}。此文件是${mediaTypeNameIn('zh', String(value))}。`;
      }
      const { size, bound } = mediaSizeParts(limit, value, 'zh');
      return member === 'minBytes'
        ? `${label}：${size}，最小为 ${bound}。`
        : `${label}：${size}，最大为 ${bound}。`;
    },
    mediaTypeName: (mediaType) => mediaTypeNameIn('zh', mediaType),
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
    undeterminedOption: (label, optionLabel, cause) =>
      cause === 'deferred'
        ? `无法确认${optionLabel}是否可用于${label}。服务器尚未答复。`
        : `无法确认${optionLabel}是否可用于${label}。此处无法完成这项检查。`,
    invalidSelection: () => '已选的值不再提供',
    withheldValue: () => '该值未提供。',
    withheldMessage: () => '此输入不符合受限要求。',
    deferredValue: () => '已延后：服务器未提供该值，因此此处尚无答复。',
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
        default:
          return assertNever(access);
      }
    },
    rowKey: (label, rowName) =>
      rowName === undefined
        ? `${label}：有两行使用了同一个键。请修改其中一行，使每行各不相同。`
        : `${label}：另一行已使用${rowName}。请换一个。`,
    unanswered: (count) => countForm('zh', count, { other: `还有 ${String(count)} 项未回答。` }),
    notAnswered: (label, rowName) =>
      rowName === undefined ? `${label}尚未回答。` : `${rowName}中的${label}尚未回答。`,
    rowAdded: (position, total) => `已添加第 ${String(position)} 行，共 ${String(total)} 行。`,
    summaryHeading: () => '请检查表单',
    requiredMarker: () => '必填',
    signed: SIGNED_COPY.zh,
    captureSignature: (label) => `签署${label}`,
    captureFailed: () => '未获取到签名。',
    signerFailed: () => '签名面板已停止响应。',
    signatureUnavailable: (label) => `${label}无法在此设备上签名。`,
    attachMedia: () => '添加文件',
    removeMedia: (name) => `移除${name}`,
    mediaFailed: () => '文件未添加。',
    mediaTooLarge: (size, limit) => `该文件为 ${size}，上限为 ${limit}。`,
    mediaServerRefused: () => '服务器已拒绝该文件。',
    scanBarcode: (label) => `扫描${label}的条形码`,
    barcodeScanning: () => '正在扫描条形码……',
    barcodeFailed: () => '无法扫描条形码。请手动输入代码。',
    formRenderError: () => '无法显示此表单。已填写的答案仍会保留。',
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
    rowHeading: (position, key) =>
      key === '' ? `第 ${String(position)} 行` : `第 ${String(position)} 行：${key}`,
    rowAtPosition: (position) => `位于第 ${String(position)} 行`,
    addRow: () => '添加行',
    removeRow: (name) => `删除该行：${name}`,
    rowRemoveFailed: () => '未删除该行。',
    rowAddFailed: () => '未添加行。',
    writeRefused: () => '该修改已被拒绝，值保持原样。',
    rowRefused: () => '记录拒绝了该修改',
    loadingOptions: () => '正在加载选项……',
    optionsFailed: () => '选项未加载。',
    // Not in the pending translation draft; written here and reported for native review.
    loadMoreOptions: () => '加载更多选项',
    rankMoveUp: (label) => `上移${label}`,
    rankMoveDown: (label) => `下移${label}`,
    rankRemove: (label) => `移除${label}`,
    rankAdd: () => '添加选项……',
    rankEmpty: () => '请选择一个选项进行排序。',
    rankAddTo: (label) => `${label}：添加选项`,
    rankMoved: (label, position, total) =>
      `${label} 现在位于第 ${String(position)} 位，共 ${String(total)} 项。`,
    rankRemoved: (label, remaining) =>
      remaining === 0
        ? `已移除${label}，列表为空。`
        : countForm('zh', remaining, {
            other: `已移除${label}，还剩 ${String(remaining)} 个选项。`,
          }),
    quantityAmount: (label) => `${label}：数量`,
    quantityUnit: (label) => `${label}：单位`,
    quantityStep: (label, direction) =>
      direction === 'increase' ? `${label}加一` : `${label}减一`,
    integerStep: (label, direction) => (direction === 'increase' ? `增加${label}` : `减少${label}`),
    percentageSign: () => '%',
    durationUnit: (unit) => DURATION_UNIT_LABELS.zh[unit],
    // Native review: `行` is also the record row, so `地址行 1` can be read either way; the
    // alternative `地址第 1 行` reads as a row number of the address itself.
    addressLine1: () => '地址行 1',
    addressLine2: () => '地址行 2',
    addressCity: () => '城市',
    addressRegion: () => '省/州',
    addressPostalCode: () => '邮政编码',
    addressCountry: () => '国家',
    addressCountryPlaceholder: () => '请选择国家……',
    memberScope: (label) => `所属：${label}`,
    countryName: (code) => countryNameFor('zh', code),
    coordinateLatitude: () => '纬度',
    coordinateLongitude: () => '经度',
    coordinateRange: (low, high) => `${low} 至 ${high}`,
    coordinateOutOfRange: (member, low, high) => `${member}必须介于 ${low} 和 ${high} 之间。`,
    coordinateNotDecimal: (member) => `${member}：请填写小数，例如 -33.8688。`,
    positionCapture: (label) => `使用我的位置填写${label}`,
    positionRequesting: () => '正在获取位置……',
    positionIdleHint: () => '可以使用当前位置，也可以在下方填写坐标。',
    positionManualHint: () => '请在下方填写坐标。',
    positionDenied: () => '位置权限已被拒绝。请在下方填写坐标。',
    positionUnavailable: () => '此设备无法提供位置。请在下方填写坐标。',
    positionTimedOut: () => '获取位置超时。请在下方填写坐标。',
    positionFailed: () => '无法获取位置。',
    positionInvalidReading: () => '设备返回的位置超出有效范围。请在下方填写坐标。',
    positionAccuracyLabel: () => '精度',
    positionCapturedAtLabel: () => '获取时间',
    positionMetres: (metres) => positionMetresFor('zh', metres),
    positionCapturedAt: (iso) => signedTimeText(iso, 'zh'),
    buffer: (reason, params) => bufferText('zh', reason, params),
    display: displayFor('zh'),
    selectPlaceholder: () => '请选择一个选项……',
    freeformTagsHint: () => '多个条目请用英文逗号分隔。',
    freeformTagsCount: (count) => countForm('zh', count, { other: `${String(count)} 条。` }),
    emptyOptions: () => '没有可用的选项。',
    noMatches: () => '没有匹配该搜索的选项。',
    deprecatedSuffix: () => '（已弃用）',
    // Native review: this names the key by its English keycap label (`Enter`), which Chinese
    // keyboards print; `回车键` is the same key named by function, and the two are not
    // interchangeable the way a key name is.
    comboboxHint: () => '输入文字可缩小列表范围，然后按 Enter 键选择高亮选项。',
  },
};

const SHIPPED_UNPROJECTED_COPIES: WeakMap<FormCopy, Locale> = new WeakMap(
  LOCALES.map((locale) => [CATALOGUE[locale], locale] as const),
);

const PROJECTED_FORM_COPY: WeakMap<TimeslotClockProjector, Map<Locale, FormCopy>> = new WeakMap();
const SHIPPED_COPY_PROJECTORS: WeakMap<FormCopy, TimeslotClockProjector> = new WeakMap();

/** The shipped locale of an unprojected `formCopy(locale)` singleton, or `undefined`. */
export function shippedLocaleOfFormCopy(copy: FormCopy): Locale | undefined {
  return SHIPPED_UNPROJECTED_COPIES.get(copy);
}

/** The `TimeslotClockProjector` bound to a shipped `formCopy(locale, projector)` instance, if any. */
export function projectorOfFormCopy(copy: FormCopy): TimeslotClockProjector | undefined {
  return SHIPPED_COPY_PROJECTORS.get(copy);
}

/**
 * The published spelling of the host copy for one locale, falling back to English for a locale it
 * does not carry.
 *
 * When `projectTimeslot` is absent, returns the module-static locale singleton with zero
 * allocation. When `projectTimeslot` is provided, caches at most one projected `FormCopy` per
 * shipped locale per live projector in a `WeakMap` and never caches individual slot results.
 */
export function formCopy(locale?: string, projectTimeslot?: TimeslotClockProjector): FormCopy {
  const baseLocale: Locale = shippedLocale(locale) ?? 'en';
  const base = CATALOGUE[baseLocale];
  if (projectTimeslot === undefined) return base;
  let byLocale = PROJECTED_FORM_COPY.get(projectTimeslot);
  if (byLocale === undefined) {
    byLocale = new Map();
    PROJECTED_FORM_COPY.set(projectTimeslot, byLocale);
  }
  const cached = byLocale.get(baseLocale);
  if (cached !== undefined) return cached;
  const projected: FormCopy = {
    ...base,
    display: displayFor(baseLocale, projectTimeslot),
  };
  byLocale.set(baseLocale, projected);
  SHIPPED_COPY_PROJECTORS.set(projected, projectTimeslot);
  return projected;
}

/** The name the earlier reference adapter used; `FormCopy` is the published spelling. */
export type HostCopy = FormCopy;

/** The copy the rendered tree reads; the page supplies the provider for the selected locale. */
export const FormCopyContext: Context<FormCopy> = createContext<FormCopy>(formCopy(undefined));

/**
 * The copy in force for the tree, under the published name.
 *
 * When the enclosing provider supplies `projectTimeslot` and the active `FormCopyContext` is an
 * unprojected shipped catalogue singleton, upgrades it to the WeakMap-cached projected copy so
 * `copy.display` honours the session's display clock without clobbering custom host catalogues.
 */
export function useFormCopy(): FormCopy {
  const copy = useContext(FormCopyContext);
  const projectTimeslot = useTimeslotClockProjector();
  if (projectTimeslot === undefined) return copy;
  const baseLocale = SHIPPED_UNPROJECTED_COPIES.get(copy);
  return baseLocale === undefined ? copy : formCopy(baseLocale, projectTimeslot);
}

/** The host copy in force for the tree being rendered. */
export function useHostCopy(): FormCopy {
  return useFormCopy();
}
