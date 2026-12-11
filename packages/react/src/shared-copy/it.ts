import { assertNever } from '@azx-pbc/axiom-runtime';
import { bufferCopy } from './buffer.js';
import { DURATION_UNIT_LABELS } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import { countForm } from './plural.js';
import { SIGNED_COPY } from './signature.js';

/** The Italian sentences this catalogue shares with every renderer. */
export const it: SharedFormCopy = {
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
  signed: SIGNED_COPY.it,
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
  durationUnit: (unit) => DURATION_UNIT_LABELS.it[unit],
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
  buffer: (reason, params) => bufferCopy('it', reason, params),
  emptyOptions: () => 'Nessuna opzione disponibile.',
  noMatches: () => 'Nessuna opzione corrisponde a questa ricerca.',
};
