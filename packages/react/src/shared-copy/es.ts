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

/** The Spanish words for one refused buffered entry. */
const BUFFER_WORDS = Object.freeze<BufferWords>({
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
});

/** The Spanish unit name a duration control shows beside its entry. */
const DURATION_UNIT_LABELS = Object.freeze<DurationUnitLabels>({
  hours: 'horas',
  minutes: 'minutos',
  seconds: 'segundos',
});

/** The Spanish frames a media constraint sentence is written in. */
const MEDIA_SENTENCES = Object.freeze<MediaSentences>({
  accepted: (label, admitted, fileType) =>
    `${label} acepta ${admitted}. El archivo es ${fileType}.`,
  bytes: (label, member, size, bound) =>
    member === 'minBytes'
      ? `${label} pesa ${size}; el mínimo es ${bound}.`
      : `${label} pesa ${size}; el límite es ${bound}.`,
});

/**
 * A captured instant as the short civil reading a Spanish signature line states:
 * `02/09/2026 11:00 UTC`.
 */
export function signedTimeText(iso: string): string {
  return signedTimeTextWithOrder(iso, 'day-first');
}

/** The Spanish media constraint sentence, bound to a renderer's byte and media-type tables. */
export function createMediaConstraint(formatters: MediaConstraintFormatters): MediaConstraint {
  return bindMediaConstraint('es', MEDIA_SENTENCES, formatters);
}

/** The Spanish sentences, frozen where they are written. */
const SHARED_COPY: SharedFormCopy = Object.freeze<SharedFormCopy>({
  required: (label, rowName) =>
    rowName === undefined ? `${label} es obligatorio` : `${label} en ${rowName} es obligatorio`,
  cardinality: (label, bound, count, limit) => {
    // Un mínimo de cero no puede incumplirse, así que no hay frase que mostrar.
    if (bound === 'minItems' && limit === 0) return undefined;
    const noun = (value: number): string => countForm('es', value, { one: 'fila', other: 'filas' });
    return bound === 'minItems'
      ? `${label} necesita al menos ${String(limit)} ${noun(limit)}. Tiene ${String(count)} ${noun(count)}.`
      : `${label} permite como máximo ${String(limit)} ${noun(limit)}. Tiene ${String(count)} ${noun(count)}.`;
  },
  invalidValue: (label) => `${label} ya no ofrece ese valor`,
  unavailableOption: (label) => `${label} no se puede elegir con este registro`,
  undeterminedOption: (label, optionLabel, cause) =>
    cause === 'deferred'
      ? `No se pudo comprobar si ${optionLabel} está disponible para ${label}. El servidor aún no ha respondido.`
      : `No se pudo comprobar si ${optionLabel} está disponible para ${label}. La comprobación no se pudo resolver aquí.`,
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
  notAnswered: (label, rowName) =>
    rowName === undefined
      ? `${label} aún necesita una respuesta.`
      : `${label} en ${rowName} aún necesita una respuesta.`,
  rowAdded: (position, total) => `Fila ${String(position)} de ${String(total)} añadida.`,
  requiredMarker: () => 'obligatorio',
  signed: (at, covered) => {
    const parts = ['Firmado'];
    if (at !== undefined) parts.push(signedTimeText(at));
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
  rowCount: (label, expected, actual, source, reason, ceiling) => {
    const noun = (value: number): string => countForm('es', value, { one: 'fila', other: 'filas' });
    return reason === undefined
      ? `${label}: se esperaban ${String(expected)} ${noun(expected)} de ${source}; el registro tiene ${String(actual)} ${noun(actual)}.`
      : reason === 'ceiling'
        ? `${label}: el recuento ${source} supera el límite de ${String(ceiling ?? expected)}.`
        : `${label}: el recuento ${source} no es un número entero válido.`;
  },
  captureSignature: (label) => `Firmar ${label}`,
  captureFailed: () => 'No se capturó ninguna firma.',
  signerFailed: () => 'El panel de firma dejó de responder.',
  signatureUnavailable: (label) => `${label} no se puede firmar en este dispositivo.`,
  attachMedia: () => 'Adjuntar archivo',
  removeMedia: (name) => `Quitar ${name}`,
  mediaFailed: () => 'El archivo no se adjuntó.',
  scanBarcode: (label) => `Escanear el código de barras de ${label}`,
  barcodeScanning: () => 'Escaneando el código de barras…',
  barcodeFailed: () => 'No se pudo escanear el código de barras. Introduce el código manualmente.',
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
  rowAtPosition: (position) => `en la posición ${String(position)}`,
  addRow: () => 'Añadir fila',
  removeRow: (name) => `Eliminar la fila ${name}`,
  rowRemoveFailed: () => 'La fila no se eliminó.',
  rowAddFailed: () => 'La fila no se añadió.',
  rowRefused: () => 'el registro rechazó el cambio',
  loadingOptions: () => 'Cargando opciones…',
  optionsFailed: () => 'Las opciones no se cargaron.',
  loadMoreOptions: () => 'Cargar más opciones',
  rankMoveUp: (label) => `Subir ${label}`,
  rankMoveDown: (label) => `Bajar ${label}`,
  rankRemove: (label) => `Quitar ${label}`,
  rankMoved: (label, position, total) =>
    `${label} ahora está en la posición ${String(position)} de ${String(total)}.`,
  integerStep: (label, direction) =>
    direction === 'increase' ? `Aumentar ${label}` : `Disminuir ${label}`,
  durationUnit: (unit) => DURATION_UNIT_LABELS[unit],
  addressLine1: () => 'Línea 1',
  addressLine2: () => 'Línea 2',
  addressCity: () => 'Ciudad',
  addressRegion: () => 'Región / provincia',
  addressPostalCode: () => 'Código postal',
  addressCountry: () => 'País',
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
  buffer: (reason, params) => BUFFER_WORDS[reason](params),
  emptyOptions: () => 'No se ofrece ninguna opción.',
  noMatches: () => 'Ninguna opción coincide con esa búsqueda.',
});

/** The Spanish sentences this catalogue shares with every renderer, as one frozen singleton. */
export function sharedFormCopy(): SharedFormCopy {
  return SHARED_COPY;
}
