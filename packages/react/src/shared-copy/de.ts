import { assertNever } from '@azx-pbc/axiom-runtime';
import { bufferCopy } from './buffer.js';
import { DURATION_UNIT_LABELS } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import { countForm } from './plural.js';
import { SIGNED_COPY } from './signature.js';

/** The German sentences this catalogue shares with every renderer. */
export const de: SharedFormCopy = {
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
  signed: SIGNED_COPY.de,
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
  durationUnit: (unit) => DURATION_UNIT_LABELS.de[unit],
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
  buffer: (reason, params) => bufferCopy('de', reason, params),
  emptyOptions: () => 'Es werden keine Optionen angeboten.',
  noMatches: () => 'Keine Option entspricht dieser Suche.',
};
