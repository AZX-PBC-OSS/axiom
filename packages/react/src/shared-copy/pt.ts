import { assertNever } from '@azx-pbc/axiom-runtime';
import { bufferCopy } from './buffer.js';
import { DURATION_UNIT_LABELS } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import { countForm } from './plural.js';
import { SIGNED_COPY } from './signature.js';

/** The Portuguese sentences this catalogue shares with every renderer. */
export const pt: SharedFormCopy = {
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
  signed: SIGNED_COPY.pt,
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
  durationUnit: (unit) => DURATION_UNIT_LABELS.pt[unit],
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
  buffer: (reason, params) => bufferCopy('pt', reason, params),
  emptyOptions: () => 'Não há opções oferecidas.',
  noMatches: () => 'Nenhuma opção corresponde a essa pesquisa.',
};
