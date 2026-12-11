import { assertNever } from '@azx-pbc/axiom-runtime';
import { bufferCopy } from './buffer.js';
import { DURATION_UNIT_LABELS } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import { countForm } from './plural.js';
import { SIGNED_COPY } from './signature.js';

/** The Spanish sentences this catalogue shares with every renderer. */
export const es: SharedFormCopy = {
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
  signed: SIGNED_COPY.es,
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
  durationUnit: (unit) => DURATION_UNIT_LABELS.es[unit],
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
  buffer: (reason, params) => bufferCopy('es', reason, params),
  emptyOptions: () => 'No se ofrece ninguna opción.',
  noMatches: () => 'Ninguna opción coincide con esa búsqueda.',
};
