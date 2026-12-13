import { assertNever } from '@azx-pbc/axiom-runtime';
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

// The three `buffer.decimal.*` sentences name a separator without seeing the parser. German
// writes a comma; if the field accepts only a full stop, this wording misleads.
/** The German words for one refused buffered entry. */
const BUFFER_WORDS = Object.freeze<BufferWords>({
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
  'buffer.percentage.not_safe': () => 'Dieser Prozentsatz ist zu groß, um ihn sicher zu speichern.',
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
  'buffer.phone.e164': () => 'Verwenden Sie eine internationale Nummer, zum Beispiel +14155550123.',
  'buffer.date.nonexistent_day': () => 'Diesen Tag gibt es nicht.',
  'buffer.date.format': () => 'Verwenden Sie das Format JJJJ-MM-TT.',
});

/** The German unit name a duration control shows beside its entry. */
const DURATION_UNIT_LABELS = Object.freeze<DurationUnitLabels>({
  hours: 'Stunden',
  minutes: 'Minuten',
  seconds: 'Sekunden',
});

/** The German frames a media constraint sentence is written in. */
const MEDIA_SENTENCES = Object.freeze<MediaSentences>({
  accepted: (label, admitted, fileType) =>
    `${label} akzeptiert ${admitted}. Die Datei ist ${fileType}.`,
  bytes: (label, member, size, bound) =>
    member === 'minBytes'
      ? `${label}: ${size}; das Minimum ist ${bound}.`
      : `${label}: ${size}; das Maximum ist ${bound}.`,
});

/**
 * A captured instant as the short civil reading a German signature line states:
 * `02.09.2026 11:00 UTC`.
 */
export function signedTimeText(iso: string): string {
  return signedTimeTextWithOrder(iso, 'day-dot');
}

/** The German media constraint sentence, bound to a renderer's byte and media-type tables. */
export function createMediaConstraint(formatters: MediaConstraintFormatters): MediaConstraint {
  return bindMediaConstraint('de', MEDIA_SENTENCES, formatters);
}

/** The German sentences, frozen where they are written. */
const SHARED_COPY: SharedFormCopy = Object.freeze<SharedFormCopy>({
  required: (label, rowName) =>
    rowName === undefined ? `${label} ist erforderlich` : `${label} in ${rowName} ist erforderlich`,
  cardinality: (label, bound, count, limit) => {
    // Ein Minimum von null kann nicht verletzt werden; es gibt keinen Satz dazu.
    if (bound === 'minItems' && limit === 0) return undefined;
    const limitNoun = countForm('de', limit, { one: 'Zeile', other: 'Zeilen' });
    const countNoun = countForm('de', count, { one: 'Zeile', other: 'Zeilen' });
    return bound === 'minItems'
      ? `${label} braucht mindestens ${String(limit)} ${limitNoun}. Es hat ${String(count)} ${countNoun}.`
      : `${label} erlaubt höchstens ${String(limit)} ${limitNoun}. Es hat ${String(count)} ${countNoun}.`;
  },
  invalidValue: (label) => `${label}: Dieser Wert wird nicht mehr angeboten`,
  unavailableOption: (label) => `${label}: Diese Option ist für diesen Datensatz nicht wählbar`,
  undeterminedOption: (label, optionLabel, cause) =>
    cause === 'deferred'
      ? `${optionLabel} konnte für ${label} noch nicht geprüft werden. Der Server hat noch nicht geantwortet.`
      : `${optionLabel} konnte für ${label} nicht geprüft werden. Die Prüfung ließ sich hier nicht entscheiden.`,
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
  notAnswered: (label, rowName) =>
    rowName === undefined
      ? `${label} braucht noch eine Antwort.`
      : `${label} in ${rowName} braucht noch eine Antwort.`,
  rowAdded: (position, total) => `Zeile ${String(position)} von ${String(total)} hinzugefügt.`,
  requiredMarker: () => 'erforderlich',
  signed: (at, covered) => {
    const parts = ['Unterschrieben'];
    if (at !== undefined) parts.push(signedTimeText(at));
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
  captureSignature: (label) => `${label} unterschreiben`,
  captureFailed: () => 'Es wurde keine Unterschrift erfasst.',
  signerFailed: () => 'Das Signaturfeld reagiert nicht mehr.',
  signatureUnavailable: (label) => `${label} kann auf diesem Gerät nicht unterschrieben werden.`,
  attachMedia: () => 'Datei anhängen',
  removeMedia: (name) => `${name} entfernen`,
  mediaFailed: () => 'Die Datei wurde nicht angehängt.',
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
  rowAtPosition: (position) => `an Position ${String(position)}`,
  addRow: () => 'Zeile hinzufügen',
  removeRow: (name) => `Zeile ${name} entfernen`,
  rowRemoveFailed: () => 'Die Zeile wurde nicht entfernt.',
  rowAddFailed: () => 'Die Zeile wurde nicht hinzugefügt.',
  rowRefused: () => 'der Datensatz hat die Änderung abgelehnt',
  loadingOptions: () => 'Optionen werden geladen…',
  optionsFailed: () => 'Die Optionen wurden nicht geladen.',
  loadMoreOptions: () => 'Weitere Optionen laden',
  rankMoveUp: (label) => `${label} nach oben verschieben`,
  rankMoveDown: (label) => `${label} nach unten verschieben`,
  rankRemove: (label) => `${label} entfernen`,
  rankMoved: (label, position, total) =>
    `${label} steht jetzt an Position ${String(position)} von ${String(total)}.`,
  integerStep: (label, direction) =>
    direction === 'increase' ? `${label} erhöhen` : `${label} verringern`,
  durationUnit: (unit) => DURATION_UNIT_LABELS[unit],
  addressLine1: () => 'Adresszeile 1',
  addressLine2: () => 'Adresszeile 2',
  addressCity: () => 'Ort',
  addressRegion: () => 'Region / Bundesland',
  addressPostalCode: () => 'Postleitzahl',
  addressCountry: () => 'Land',
  coordinateLatitude: () => 'Breitengrad',
  coordinateLongitude: () => 'Längengrad',
  coordinateRange: (low, high) => `Zwischen ${low} und ${high}`,
  coordinateOutOfRange: (member, low, high) => `${member} muss zwischen ${low} und ${high} liegen.`,
  coordinateNotDecimal: (member) =>
    `${member}: Geben Sie eine Dezimalzahl ein, zum Beispiel -33.8688.`,
  positionCapture: (label) => `Meinen Standort für ${label} verwenden`,
  positionRequesting: () => 'Standort wird abgefragt…',
  positionIdleHint: () =>
    'Verwenden Sie Ihren aktuellen Standort oder geben Sie die Koordinaten unten ein.',
  positionManualHint: () => 'Geben Sie die Koordinaten unten ein.',
  positionDenied: () => 'Der Standortzugriff wurde abgelehnt. Geben Sie die Koordinaten unten ein.',
  positionUnavailable: () =>
    'Dieses Gerät kann keinen Standort liefern. Geben Sie die Koordinaten unten ein.',
  positionTimedOut: () =>
    'Die Standortabfrage hat zu lange gedauert. Geben Sie die Koordinaten unten ein.',
  positionFailed: () => 'Der Standort konnte nicht gelesen werden.',
  positionInvalidReading: () =>
    'Das Gerät hat eine Position außerhalb des gültigen Bereichs geliefert. Geben Sie die Koordinaten unten ein.',
  buffer: (reason, params) => BUFFER_WORDS[reason](params),
  emptyOptions: () => 'Es werden keine Optionen angeboten.',
  noMatches: () => 'Keine Option entspricht dieser Suche.',
});

/** The German sentences this catalogue shares with every renderer, as one frozen singleton. */
export function sharedFormCopy(): SharedFormCopy {
  return SHARED_COPY;
}
