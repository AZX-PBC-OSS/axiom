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

/** The Portuguese words for one refused buffered entry. */
const BUFFER_WORDS = Object.freeze<BufferWords>({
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
});

/** The Portuguese unit name a duration control shows beside its entry. */
const DURATION_UNIT_LABELS = Object.freeze<DurationUnitLabels>({
  hours: 'horas',
  minutes: 'minutos',
  seconds: 'segundos',
});

/** The Portuguese frames a media constraint sentence is written in. */
const MEDIA_SENTENCES = Object.freeze<MediaSentences>({
  accepted: (label, admitted, fileType) => `${label} aceita ${admitted}. O ficheiro é ${fileType}.`,
  bytes: (label, member, size, bound) =>
    member === 'minBytes'
      ? `${label} pesa ${size}; o mínimo é ${bound}.`
      : `${label} pesa ${size}; o limite é ${bound}.`,
});

/**
 * A captured instant as the short civil reading a Portuguese signature line states:
 * `02/09/2026 11:00 UTC`.
 */
export function signedTimeText(iso: string): string {
  return signedTimeTextWithOrder(iso, 'day-first');
}

/** The Portuguese media constraint sentence, bound to a renderer's byte and media-type tables. */
export function createMediaConstraint(formatters: MediaConstraintFormatters): MediaConstraint {
  return bindMediaConstraint('pt', MEDIA_SENTENCES, formatters);
}

/** The Portuguese sentences, frozen where they are written. */
const SHARED_COPY: SharedFormCopy = Object.freeze<SharedFormCopy>({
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
  invalidValue: (label) => `${label} já não oferece esse valor`,
  unavailableOption: (label) => `${label} não pode ser escolhido com este registo`,
  undeterminedOption: (label, optionLabel, cause) =>
    cause === 'deferred'
      ? `Não foi possível verificar se ${optionLabel} está disponível para ${label}. O servidor ainda não respondeu.`
      : `Não foi possível verificar se ${optionLabel} está disponível para ${label}. A verificação não pôde ser resolvida aqui.`,
  withheldMessage: () => 'Esta entrada não cumpre um requisito restrito.',
  deferredValue: () => 'Pendente: o servidor retirou este valor, por isso não foi respondido aqui.',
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
  notAnswered: (label, rowName) =>
    rowName === undefined
      ? `${label} ainda precisa de uma resposta.`
      : `${label} em ${rowName} ainda precisa de uma resposta.`,
  rowAdded: (position, total) => `Linha ${String(position)} de ${String(total)} adicionada.`,
  requiredMarker: () => 'obrigatório',
  signed: (at, covered) => {
    const parts = ['Assinado'];
    if (at !== undefined) parts.push(signedTimeText(at));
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
  rowCount: (label, expected, actual, source, reason, ceiling) => {
    const noun = (value: number): string =>
      countForm('pt', value, { one: 'linha', other: 'linhas' });
    return reason === undefined
      ? `${label}: eram esperadas ${String(expected)} ${noun(expected)} de ${source}; o registo tem ${String(actual)} ${noun(actual)}.`
      : reason === 'ceiling'
        ? `${label}: a contagem ${source} excede o limite de ${String(ceiling ?? expected)}.`
        : `${label}: a contagem ${source} não é um número inteiro válido.`;
  },
  captureSignature: (label) => `Assinar ${label}`,
  captureFailed: () => 'Nenhuma assinatura foi capturada.',
  signerFailed: () => 'O painel de assinatura deixou de responder.',
  signatureUnavailable: (label) => `${label} não pode ser assinado neste dispositivo.`,
  attachMedia: () => 'Anexar ficheiro',
  removeMedia: (name) => `Remover ${name}`,
  mediaFailed: () => 'O ficheiro não foi anexado.',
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
  rowAtPosition: (position) => `na posição ${String(position)}`,
  addRow: () => 'Adicionar linha',
  removeRow: (name) => `Remover a linha ${name}`,
  rowRemoveFailed: () => 'A linha não foi removida.',
  rowAddFailed: () => 'A linha não foi adicionada.',
  rowRefused: () => 'o registo recusou a alteração',
  loadingOptions: () => 'A carregar opções…',
  optionsFailed: () => 'As opções não foram carregadas.',
  loadMoreOptions: () => 'Carregar mais opções',
  rankMoveUp: (label) => `Mover ${label} para cima`,
  rankMoveDown: (label) => `Mover ${label} para baixo`,
  rankRemove: (label) => `Remover ${label}`,
  rankMoved: (label, position, total) =>
    `${label} está agora na posição ${String(position)} de ${String(total)}.`,
  integerStep: (label, direction) =>
    direction === 'increase' ? `Aumentar ${label}` : `Diminuir ${label}`,
  durationUnit: (unit) => DURATION_UNIT_LABELS[unit],
  addressLine1: () => 'Linha 1',
  addressLine2: () => 'Linha 2',
  addressCity: () => 'Cidade',
  addressRegion: () => 'Região / estado',
  addressPostalCode: () => 'Código postal',
  addressCountry: () => 'País',
  coordinateLatitude: () => 'Latitude',
  coordinateLongitude: () => 'Longitude',
  coordinateRange: (low, high) => `Entre ${low} e ${high}`,
  coordinateOutOfRange: (member, low, high) => `${member} tem de estar entre ${low} e ${high}.`,
  coordinateNotDecimal: (member) => `${member}: usa um número decimal, por exemplo -33.8688.`,
  positionCapture: (label) => `Usar a minha localização para ${label}`,
  positionRequesting: () => 'A pedir a tua localização…',
  positionIdleHint: () => 'Usa a tua localização atual ou introduz as coordenadas abaixo.',
  positionManualHint: () => 'Introduz as coordenadas abaixo.',
  positionDenied: () => 'A permissão de localização foi recusada. Introduz as coordenadas abaixo.',
  positionUnavailable: () =>
    'Este dispositivo não consegue fornecer uma localização. Introduz as coordenadas abaixo.',
  positionTimedOut: () =>
    'O pedido de localização excedeu o tempo de espera. Introduz as coordenadas abaixo.',
  positionFailed: () => 'Não foi possível ler a localização.',
  positionInvalidReading: () =>
    'O dispositivo devolveu uma posição fora do intervalo válido. Introduz as coordenadas abaixo.',
  buffer: (reason, params) => BUFFER_WORDS[reason](params),
  emptyOptions: () => 'Não há opções oferecidas.',
  noMatches: () => 'Nenhuma opção corresponde a essa pesquisa.',
});

/** The Portuguese sentences this catalogue shares with every renderer, as one frozen singleton. */
export function sharedFormCopy(): SharedFormCopy {
  return SHARED_COPY;
}
