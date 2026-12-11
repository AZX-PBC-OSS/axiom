import type { DurationUnit, FieldAccess } from '@azx-pbc/axiom-runtime';
import type { BufferRefusalReason } from '../store/parse-print.js';
import type { BufferParams, RestatedBufferReason } from './buffer.js';

/**
 * The sentences every Axiom renderer states in the same words, in the same nine locales.
 *
 * A sentence belongs here when nothing about it is the renderer's: a label, a count, a refusal or
 * a control name reads the same on a browser and on a device, and a translation belongs in one
 * place or it drifts. A renderer keeps what only it can state, which is how the record's value is
 * written in the reader's marks (`display`) and what a media constraint sentence says about one
 * file (`mediaConstraint`, built by `createMediaConstraint`).
 *
 * Every member is a module-static function per locale, so `formCopy(locale)[key]` and
 * `hostCopy(locale)[key]` are the same reference for all nine locales: a host that compares the
 * two catalogues sees one table, not two that happen to agree today. The device renderer publishes
 * the restated buffer reasons under its own name, `ExtraBufferReason`.
 */
export interface SharedFormCopy {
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
  /** Why a value is withheld, in the words of the withholding rather than one blanket sentence. */
  readonly notEditable: (label: string, access: FieldAccess) => string;
  /** A reserved row key another row already holds, named by the row's resolved display name. */
  readonly rowKey: (label: string, rowName?: string) => string;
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
  /** The word a screen reader hears beside a required label's asterisk. */
  readonly requiredMarker: () => string;
  /**
   * A captured signature as a person reads it: `Signed`, the time it was captured and how many
   * fields it covers. The signature's id is an internal reference and is never this text.
   */
  readonly signed: (at: string | undefined, covered: number | undefined) => string;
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
   * the answers are still held: nothing the reader entered was discarded with the subtree. A
   * renderer paints this on a form that stated no `renderError` of its own.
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
  /** The polite announcement after a move: the item, its new position and the total. */
  readonly rankMoved: (label: string, position: number, total: number) => string;
  /**
   * The two stepper buttons of an integer entry.
   *
   * The amount is not in the name: the declared step can be 5 or 25, and a sentence that said
   * "by one" would lie about it. The label names the field, which is what a reader needs when
   * several integers share a form.
   */
  readonly integerStep: (label: string, direction: 'increase' | 'decrease') => string;
  /** The localized unit label shown beside a duration entry (`minutes`, `hours`, `seconds`). */
  readonly durationUnit: (unit: DurationUnit) => string;
  /**
   * The six members of an address editor. Each is a visible label; the field's own label is the
   * group's legend, so a reader who lands on "Line 1" still knows which address it belongs to.
   */
  readonly addressLine1: () => string;
  readonly addressLine2: () => string;
  readonly addressCity: () => string;
  readonly addressRegion: () => string;
  readonly addressPostalCode: () => string;
  readonly addressCountry: () => string;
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
  /**
   * One refused buffered entry, from the stable reason key the layer states.
   *
   * A renderer also restates through this door: a quantity or percentage refusal the parser's key
   * would misname, and the bounds and step an integer entry states in words.
   */
  readonly buffer: (
    reason: BufferRefusalReason | RestatedBufferReason,
    params: BufferParams,
  ) => string;
  /** A loaded picker whose domain offers nothing, stated apart from the loading sentence. */
  readonly emptyOptions: () => string;
  /**
   * A search whose page came back empty.
   *
   * It says the reader's text matched nothing, which is a different answer from a source that
   * offers no values at all: the second sentence must not accuse the reader's words.
   */
  readonly noMatches: () => string;
}
