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

// The three `buffer.decimal.*` sentences name a separator without seeing the parser. Italian
// writes a comma; if the field accepts only a full stop, this wording misleads.
/** The Italian words for one refused buffered entry. */
const BUFFER_WORDS = Object.freeze<BufferWords>({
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
});

/** The Italian unit name a duration control shows beside its entry. */
const DURATION_UNIT_LABELS = Object.freeze<DurationUnitLabels>({
  hours: 'ore',
  minutes: 'minuti',
  seconds: 'secondi',
});

/** The Italian frames a media constraint sentence is written in. */
const MEDIA_SENTENCES = Object.freeze<MediaSentences>({
  accepted: (label, admitted, fileType) => `${label} accetta ${admitted}. Il file è ${fileType}.`,
  bytes: (label, member, size, bound) =>
    member === 'minBytes'
      ? `${label}: ${size}; il minimo è ${bound}.`
      : `${label}: ${size}; il massimo è ${bound}.`,
});

/**
 * A captured instant as the short civil reading an Italian signature line states:
 * `02/09/2026 11:00 UTC`.
 */
export function signedTimeText(iso: string): string {
  return signedTimeTextWithOrder(iso, 'day-first');
}

/** The Italian media constraint sentence, bound to a renderer's byte and media-type tables. */
export function createMediaConstraint(formatters: MediaConstraintFormatters): MediaConstraint {
  return bindMediaConstraint('it', MEDIA_SENTENCES, formatters);
}

/** The Italian sentences, frozen where they are written. */
const SHARED_COPY: SharedFormCopy = Object.freeze<SharedFormCopy>({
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
  invalidValue: (label) => `${label}: questo valore non è più tra le opzioni`,
  unavailableOption: (label) =>
    `${label}: questa opzione non è selezionabile per questa registrazione`,
  undeterminedOption: (label, optionLabel, cause) =>
    cause === 'deferred'
      ? `Non è stato possibile verificare se ${optionLabel} è disponibile per ${label}. Il server non ha ancora risposto.`
      : `Non è stato possibile verificare se ${optionLabel} è disponibile per ${label}. Il controllo non è stato risolto qui.`,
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
  notAnswered: (label, rowName) =>
    rowName === undefined
      ? `${label} aspetta ancora una risposta.`
      : `${label} in ${rowName} aspetta ancora una risposta.`,
  rowAdded: (position, total) => `Aggiunta la riga ${String(position)} di ${String(total)}.`,
  requiredMarker: () => 'obbligatorio',
  signed: (at, covered) => {
    const parts = ['Firmato'];
    if (at !== undefined) parts.push(signedTimeText(at));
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
  captureSignature: (label) => `Firma ${label}`,
  captureFailed: () => 'Nessuna firma è stata acquisita.',
  signerFailed: () => 'Il riquadro della firma non risponde più.',
  signatureUnavailable: (label) => `${label}: firma non disponibile su questo dispositivo.`,
  attachMedia: () => 'Allega file',
  removeMedia: (name) => `Rimuovi ${name}`,
  mediaFailed: () => 'Il file non è stato allegato.',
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
  rowAtPosition: (position) => `in posizione ${String(position)}`,
  addRow: () => 'Aggiungi riga',
  removeRow: (name) => `Rimuovi la riga ${name}`,
  rowRemoveFailed: () => 'La riga non è stata rimossa.',
  rowAddFailed: () => 'La riga non è stata aggiunta.',
  rowRefused: () => 'la registrazione ha rifiutato la modifica',
  loadingOptions: () => 'Caricamento delle opzioni…',
  optionsFailed: () => 'Le opzioni non sono state caricate.',
  loadMoreOptions: () => 'Carica altre opzioni',
  rankMoveUp: (label) => `Sposta ${label} in alto`,
  rankMoveDown: (label) => `Sposta ${label} in basso`,
  rankRemove: (label) => `Rimuovi ${label}`,
  rankMoved: (label, position, total) =>
    `${label} è ora in posizione ${String(position)} di ${String(total)}.`,
  integerStep: (label, direction) =>
    direction === 'increase' ? `Aumenta ${label}` : `Riduci ${label}`,
  durationUnit: (unit) => DURATION_UNIT_LABELS[unit],
  addressLine1: () => 'Indirizzo, riga 1',
  addressLine2: () => 'Indirizzo, riga 2',
  addressCity: () => 'Città',
  addressRegion: () => 'Regione / provincia',
  addressPostalCode: () => 'Codice postale',
  addressCountry: () => 'Paese',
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
  buffer: (reason, params) => BUFFER_WORDS[reason](params),
  emptyOptions: () => 'Nessuna opzione disponibile.',
  noMatches: () => 'Nessuna opzione corrisponde a questa ricerca.',
});

/** The Italian sentences this catalogue shares with every renderer, as one frozen singleton. */
export function sharedFormCopy(): SharedFormCopy {
  return SHARED_COPY;
}
