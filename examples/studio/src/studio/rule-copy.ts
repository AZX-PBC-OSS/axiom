import type { StudioChromeLocale } from './chrome-locales.js';
import type {
  ConditionEditorLabels,
  ReferencePickerLabels,
  RuleBuilderLabels,
  RuleListLabels,
  RuleProblem,
  RuleSentenceLabels,
  RuleTemplateId,
  ValidationEditorLabels,
  ValidationOperator,
} from '@azx-pbc/axiom-form-builder';
import {
  DEFAULT_CONDITION_EDITOR_LABELS,
  DEFAULT_REFERENCE_PICKER_LABELS,
  DEFAULT_RULE_BUILDER_LABELS,
  DEFAULT_RULE_LIST_LABELS,
  DEFAULT_RULE_SENTENCE_LABELS,
  DEFAULT_VALIDATION_EDITOR_LABELS,
} from '@azx-pbc/axiom-form-builder';
import { counted } from './count.js';
import { validationProblemSentence } from './validation-problems.js';

/**
 * The rule surfaces' whole vocabulary, per language.
 *
 * The package ships these components with English defaults; a host that carries more than one
 * language owes its authors every word, and a half-filled catalogue silently falls back to English
 * one control at a time. So each language states the *complete* label object, typed as the
 * package's own interface: a member added to `RuleBuilderLabels` upstream fails typecheck here
 * rather than reaching a Spanish author as an English sentence.
 *
 * English is the package's reference catalogue plus this host's own words where the studio says
 * something plainer, or where the engine's word for a thing ("condition") is one the studio's
 * plain-language gate refuses to show an administrator.
 */

/** The templates whose draft carries a nested condition tree, and so render guidance under it. */
const CONDITION_HELP_TEMPLATES = [
  'require',
  'show-hide',
  'calculate-count',
  'calculate-any',
  'calculate-all',
  'block-submission',
] as const;

type ConditionHelpTemplate = (typeof CONDITION_HELP_TEMPLATES)[number];

/** The comparison words a sentence states, keyed by the operator they name. */
type SentenceOperatorKey = keyof RuleSentenceLabels['operator'];

/** Every rule builder label required and defined, so optional host overrides cannot stay omitted. */
type CompleteRuleBuilderLabels = {
  readonly [Key in keyof Required<RuleBuilderLabels>]: Exclude<RuleBuilderLabels[Key], undefined>;
};

/** One language's catalogues for the rule builder, the check list and the conditions they read. */
export interface RuleSurfaceWords {
  readonly builder: CompleteRuleBuilderLabels;
  readonly condition: ConditionEditorLabels;
  readonly validation: ValidationEditorLabels;
  readonly referencePicker: ReferencePickerLabels;
  readonly list: RuleListLabels;
  readonly sentence: RuleSentenceLabels;
}

/** A template's name and description, stated completely so a new template cannot be missed. */
interface TemplateWords {
  readonly names: Readonly<Record<RuleTemplateId, string>>;
  readonly descriptions: Readonly<Record<RuleTemplateId, string>>;
}

/** The English problem sentence for a draft that is not ready, in the studio's plain words. */
function enRuleProblem(problem: RuleProblem): string {
  switch (problem.code) {
    case 'missing-field':
      return 'Choose a question.';
    case 'missing-table':
      return 'Choose a table.';
    case 'missing-column':
      return 'Choose a column.';
    case 'missing-section':
      return 'Choose a section.';
    case 'table-columns-missing':
      return 'That table has no columns.';
    case 'missing-message-key':
      return 'Give this check a message.';
    case 'missing-source':
      return 'Write the formula this check calculates.';
    case 'key-count':
      return `This table takes ${counted('en', problem.expected, '{count} key field', '{count} key fields')}, not ${String(problem.actual)}.`;
    case 'expression':
      switch (problem.problem.code) {
        case 'missing-operand':
          return 'Choose a value to compare with.';
        case 'empty-list':
          return 'Add at least one value to the list.';
        case 'invalid-literal':
          return problem.problem.detail;
        case 'unprintable':
          return `This check cannot be shown: ${problem.problem.detail}`;
        case 'missing-field':
          return `There is no question or row field named ${problem.problem.fieldId}.`;
        case 'missing-table':
          return 'That table is no longer in the form.';
        case 'unsupported-primitive':
          return 'This answer cannot be typed here.';
      }
  }
}

const EN_TEMPLATES: TemplateWords = {
  names: {
    require: 'Make a question required',
    'show-hide': 'Show or hide a question',
    'calculate-total': 'Add up a column',
    'calculate-count': 'Count matching rows',
    'calculate-any': 'At least one row matches',
    'calculate-all': 'Every row matches',
    'calculate-formula': 'Calculate from a formula',
    check: 'Check a value',
    'no-duplicate': 'No duplicate values',
    'block-submission': 'Allow submission only when',
    'choose-from-table': 'Choose a value from a table',
  },
  descriptions: {
    require: 'Always, or only while another answer allows it.',
    'show-hide': 'A question or a section, while another answer allows it.',
    'calculate-total': 'The total of a column across a table.',
    'calculate-count': 'How many rows match.',
    'calculate-any': 'Whether any row matches.',
    'calculate-all': 'Whether all rows match.',
    'calculate-formula': 'A calculation you write as a formula.',
    check: 'A check and the message it shows.',
    'no-duplicate': 'A column in a table must be unique.',
    'block-submission': 'Submission is blocked unless this is true.',
    'choose-from-table': 'Look up a table and require a row.',
  },
};

const EN_CONDITION_HELP: Readonly<Record<ConditionHelpTemplate, string>> = {
  require: 'The question is required only while this is true.',
  'show-hide': 'The question is shown or hidden while this is true.',
  'calculate-count': 'Only rows that match this are counted.',
  'calculate-any': 'At least one row must match this.',
  'calculate-all': 'Every row must match this.',
  'block-submission':
    'Submission is allowed only while this is true. Submission is blocked while it is false.',
};

const EN_OPERATORS: Readonly<Record<ValidationOperator, string>> = {
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
  equals: 'equals',
  not_equals: 'does not equal',
  greater_than: 'greater than',
  less_than: 'less than',
  greater_or_equal: 'greater than or equal',
  less_or_equal: 'less than or equal',
  contains: 'contains',
  starts_with: 'starts with',
  ends_with: 'ends with',
  one_of: 'is one of',
  not_one_of: 'is not one of',
  between: 'between',
  matches_pattern: 'matches pattern',
};

const EN_SENTENCE_OPERATORS: Readonly<Record<SentenceOperatorKey, string>> = {
  equals: 'equals',
  not_equals: 'does not equal',
  greater_than: 'is greater than',
  less_than: 'is less than',
  greater_or_equal: 'is greater than or equal to',
  less_or_equal: 'is less than or equal to',
  contains: 'contains',
  starts_with: 'starts with',
  ends_with: 'ends with',
};

const EN: RuleSurfaceWords = {
  builder: {
    ...DEFAULT_RULE_BUILDER_LABELS,
    condition: 'What must be true',
    expression: 'What must be true',
    diagnosticsLabel: 'Problems with this check',
    hardHelp: 'People cannot submit while this is false.',
    severity: 'Severity',
    severityBlock: 'Block submission',
    severityWarn: 'Warn',
    severityInfo: 'Info',
    overrideField: 'Override question (optional)',
    noOverrideField: 'None (always calculated)',
    templateLabel: (template) => EN_TEMPLATES.names[template.id],
    templateDescription: (template) => EN_TEMPLATES.descriptions[template.id],
    conditionHelp: EN_CONDITION_HELP,
    problem: enRuleProblem,
  },
  condition: {
    ...DEFAULT_CONDITION_EDITOR_LABELS,
    condition: 'What must be true',
  },
  validation: {
    ...DEFAULT_VALIDATION_EDITOR_LABELS,
    expression: 'What must be true',
    operators: EN_OPERATORS,
  },
  referencePicker: DEFAULT_REFERENCE_PICKER_LABELS,
  list: {
    ...DEFAULT_RULE_LIST_LABELS,
    expression: 'What must be true',
  },
  sentence: {
    ...DEFAULT_RULE_SENTENCE_LABELS,
    advanced: 'A check this editor cannot show',
    operator: EN_SENTENCE_OPERATORS,
  },
};

const ES_TEMPLATES: TemplateWords = {
  names: {
    require: 'Hacer obligatoria una pregunta',
    'show-hide': 'Mostrar u ocultar una pregunta',
    'calculate-total': 'Sumar una columna',
    'calculate-count': 'Contar las filas que coinciden',
    'calculate-any': 'Al menos una fila coincide',
    'calculate-all': 'Todas las filas coinciden',
    'calculate-formula': 'Calcular con una fórmula',
    check: 'Comprobar un valor',
    'no-duplicate': 'Sin valores duplicados',
    'block-submission': 'Permitir el envío solo cuando',
    'choose-from-table': 'Elegir un valor de una tabla',
  },
  descriptions: {
    require: 'Siempre, o solo mientras otra respuesta lo permite.',
    'show-hide': 'Una pregunta o una sección, mientras otra respuesta lo permite.',
    'calculate-total': 'El total de una columna en una tabla.',
    'calculate-count': 'Cuántas filas coinciden.',
    'calculate-any': 'Si alguna fila coincide.',
    'calculate-all': 'Si todas las filas coinciden.',
    'calculate-formula': 'Un cálculo que escribes como fórmula.',
    check: 'Una comprobación y el mensaje que muestra.',
    'no-duplicate': 'Una columna de una tabla debe ser única.',
    'block-submission': 'El envío se bloquea a menos que esto sea cierto.',
    'choose-from-table': 'Busca en una tabla y exige una fila.',
  },
};

const ES_CONDITION_HELP: Readonly<Record<ConditionHelpTemplate, string>> = {
  require: 'La pregunta es obligatoria solo mientras esto sea cierto.',
  'show-hide': 'La pregunta se muestra u oculta mientras esto sea cierto.',
  'calculate-count': 'Solo se cuentan las filas que coinciden con esto.',
  'calculate-any': 'Al menos una fila debe coincidir con esto.',
  'calculate-all': 'Todas las filas deben coincidir con esto.',
  'block-submission':
    'El envío se permite solo mientras esto sea cierto. Se bloquea mientras sea falso.',
};

const ES_OPERATORS: Readonly<Record<ValidationOperator, string>> = {
  is_empty: 'está vacío',
  is_not_empty: 'no está vacío',
  equals: 'es igual a',
  not_equals: 'no es igual a',
  greater_than: 'es mayor que',
  less_than: 'es menor que',
  greater_or_equal: 'es mayor o igual que',
  less_or_equal: 'es menor o igual que',
  contains: 'contiene',
  starts_with: 'empieza por',
  ends_with: 'termina en',
  one_of: 'es uno de',
  not_one_of: 'no es uno de',
  between: 'está entre',
  matches_pattern: 'coincide con el patrón',
};

const ES_SENTENCE_OPERATORS: Readonly<Record<SentenceOperatorKey, string>> = {
  equals: 'es igual a',
  not_equals: 'no es igual a',
  greater_than: 'es mayor que',
  less_than: 'es menor que',
  greater_or_equal: 'es mayor o igual que',
  less_or_equal: 'es menor o igual que',
  contains: 'contiene',
  starts_with: 'empieza por',
  ends_with: 'termina en',
};

function esRuleProblem(problem: RuleProblem): string {
  switch (problem.code) {
    case 'missing-field':
      return 'Elige una pregunta.';
    case 'missing-table':
      return 'Elige una tabla.';
    case 'missing-column':
      return 'Elige una columna.';
    case 'missing-section':
      return 'Elige una sección.';
    case 'table-columns-missing':
      return 'Esa tabla no tiene columnas.';
    case 'missing-message-key':
      return 'Escribe un mensaje para esta comprobación.';
    case 'missing-source':
      return 'Escribe la fórmula que calcula esta comprobación.';
    case 'key-count':
      return `Esta tabla admite ${counted('es', problem.expected, '{count} campo clave', '{count} campos clave')}, no ${String(problem.actual)}.`;
    case 'expression':
      return validationProblemSentence('es', problem.problem);
  }
}

const ES: RuleSurfaceWords = {
  builder: {
    template: 'Qué hace',
    ruleId: 'Nombre de la comprobación (opcional)',
    ruleIdHelp: 'Un nombre corto para volver a encontrar esta comprobación.',
    ruleIdPlaceholder: 'limite_ambiente',
    messageKey: 'Nombre del mensaje',
    message: 'Mensaje',
    messagePlaceholder: 'Escribe el mensaje que verá la gente.',
    messageHelp: 'Las palabras que verá la gente cuando se aplique esta comprobación.',
    messageRequiredError: 'Escribe el mensaje que verá la gente.',
    messagePreview: 'Mensaje que verá la gente',
    noMessageYet: 'Aún no hay mensaje',
    field: 'Pregunta',
    totalField: 'Pregunta que totalizar',
    target: 'Se aplica a',
    targetField: 'Una pregunta',
    targetSection: 'Una sección',
    visibility: 'Acción',
    show: 'Mostrar',
    hide: 'Ocultar',
    table: 'Tabla',
    column: 'Columna',
    noOutputColumn: 'Sin columna de salida',
    condition: 'Qué debe cumplirse',
    formula: 'Fórmula',
    addReference: 'Insertar una pregunta',
    hard: 'Un bloqueo firme no se puede omitir',
    hardHelp: 'La gente no puede enviar mientras esto sea falso.',
    preview: 'Qué dirá esta comprobación',
    sentence: 'Esta comprobación dice',
    expression: 'Qué debe cumplirse',
    advanced: 'Avanzado',
    commit: 'Añadir comprobación',
    ready: 'Listo para añadir.',
    notReady: 'Aún no está listo.',
    problemsLabel: 'Por qué esta comprobación no está lista',
    diagnosticsLabel: 'Problemas con esta comprobación',
    noTables: 'Añade una pregunta de tabla para usar esta plantilla.',
    keyField: 'Columna que identifica una fila',
    outputColumn: 'Columna de salida (opcional)',
    chooseTable: 'Elige una tabla',
    noField: 'No hay ninguna pregunta que elegir.',
    noColumn: 'Esta tabla no tiene columnas.',
    severity: 'Gravedad',
    severityBlock: 'Bloquear el envío',
    severityWarn: 'Avisar',
    severityInfo: 'Información',
    overrideField: 'Pregunta de anulación (opcional)',
    noOverrideField: 'Ninguna (siempre calculada)',
    templateLabel: (template) => ES_TEMPLATES.names[template.id],
    templateDescription: (template) => ES_TEMPLATES.descriptions[template.id],
    conditionHelp: ES_CONDITION_HELP,
    problem: esRuleProblem,
  },
  condition: {
    condition: 'Qué debe cumplirse',
    mode: 'Combinar',
    predicateMode: 'Una sola condición',
    andMode: 'Todas estas',
    orMode: 'Alguna de estas',
    notMode: 'No esta condición',
    first: 'Primera condición',
    second: 'Segunda condición',
    nested: 'Condición que negar',
  },
  validation: {
    field: 'Pregunta',
    operator: 'Es',
    operandMode: 'Comparar con',
    valueMode: 'Un valor',
    fieldMode: 'Otra pregunta',
    listMode: 'Una lista de valores',
    tableMode: 'Una tabla',
    value: 'Valor',
    chooseField: 'Elige la pregunta con la que comparar',
    chooseListField: 'Elige una pregunta de lista',
    chooseTable: 'Elige una tabla',
    addValue: 'Añadir otro valor',
    removeValue: (index) => `Eliminar el valor ${String(index + 1)}`,
    lower: 'Desde',
    upper: 'Hasta',
    pattern: 'Patrón',
    patternPlaceholder: 'A[0-9]{3}',
    advanced: 'Avanzado',
    expression: 'Qué debe cumplirse',
    expressionValid: 'Parece correcto.',
    expressionInvalid: 'Aún no está terminado.',
    noFields: 'Elige una pregunta para empezar.',
    noneNeeded: 'Esta comparación no necesita ningún valor.',
    emptyList: 'Añade al menos un valor.',
    chooseValue: 'Elige…',
    yes: 'Sí',
    no: 'No',
    // A placeholder is an example value (`42`, `2026-01-31`): the numbers and the ISO spelling
    // are the language's format, so this one member is the package's in every language.
    placeholder: DEFAULT_VALIDATION_EDITOR_LABELS.placeholder,
    problem: (problem) => validationProblemSentence('es', problem),
    operators: ES_OPERATORS,
  },
  referencePicker: {
    label: 'Insertar una pregunta',
    placeholder: 'Buscar preguntas',
    empty: 'Este formulario aún no tiene preguntas.',
    noResults: 'Ninguna pregunta coincide con esa búsqueda.',
    ungrouped: 'Preguntas',
    tokenHint: 'Nombre corto',
    choose: (label) => `Insertar ${label}`,
  },
  list: {
    empty: 'Aún no hay comprobaciones.',
    expression: 'Qué debe cumplirse',
    advanced: 'Avanzado',
    message: 'Mensaje',
    edit: (ruleText) => `Editar ${ruleText}`,
    remove: (ruleText) => `Eliminar ${ruleText}`,
    editText: 'Editar',
    removeText: 'Eliminar',
    status: {
      pass: 'Se cumple',
      fail: 'No se cumple',
      'not-answered': 'Sin responder',
    },
    kind: {
      validate: 'Comprobación',
      visible: 'Mostrar u ocultar',
      required: 'Obligatoria',
      enabled: 'Activar o desactivar',
      compute: 'Calcular',
      defaultCompute: 'Valor inicial',
      gate: 'Bloqueo de envío',
      screen: 'Pantalla de aviso',
    },
    severity: {
      block: 'Bloquea el envío',
      warn: 'Aviso',
      info: 'Nota',
    },
  },
  sentence: {
    and: 'y',
    or: 'o',
    not: 'no',
    always: 'siempre',
    advanced: 'Una comprobación que este editor no puede mostrar',
    listAnd: (items) => {
      if (items.length === 0) return '';
      if (items.length === 1) return items[0] ?? '';
      const head = items.slice(0, -1).join(', ');
      return `${head} y ${items[items.length - 1] ?? ''}`;
    },
    operator: ES_SENTENCE_OPERATORS,
    required: (field) => `Exigir ${field}`,
    requiredWhen: (field, condition) => `Exigir ${field} cuando ${condition}`,
    visibleAlways: (fields) => `Mostrar siempre ${fields}`,
    visibleWhen: (fields, condition) => `Mostrar ${fields} cuando ${condition}`,
    hiddenWhen: (fields, condition) => `Ocultar ${fields} cuando ${condition}`,
    calculateTotal: (field, column, table) => `Poner en ${field} el total de ${column} en ${table}`,
    calculateCount: (field, table, condition) =>
      `Poner en ${field} el número de filas de ${table} donde ${condition}`,
    calculateAny: (field, table, condition) =>
      `Poner en ${field} sí cuando alguna fila de ${table} cumpla ${condition}`,
    calculateAll: (field, table, condition) =>
      `Poner en ${field} sí cuando todas las filas de ${table} cumplan ${condition}`,
    calculateFormula: (field, source) => `Calcular ${field} como ${source}`,
    check: (condition) => `Comprobar ${condition}`,
    unique: (column, table) => `Sin ${column} duplicado en ${table}`,
    gate: (conditions) =>
      conditions.length === 0
        ? 'Bloquear el envío'
        : `Bloquear el envío a menos que ${conditions.join(' y ')}`,
    gateWhen: (conditions, activeWhen) =>
      `Bloquear el envío a menos que ${conditions.join(' y ')} cuando ${activeWhen}`,
    screen: (field, condition) =>
      field === undefined
        ? `Mostrar un aviso cuando ${condition}`
        : `Mostrar un aviso en ${field} cuando ${condition}`,
    enable: (field, condition) => `Permitir responder ${field} cuando ${condition}`,
    default: (field, source) => `Empezar ${field} en ${source}`,
    isNot: (operand) => `no es ${operand}`,
    isEmpty: (operand) => `${operand} está vacío`,
    isNotEmpty: (operand) => `${operand} no está vacío`,
    isBetween: (value, lower, upper) => `${value} está entre ${lower} y ${upper}`,
    isOneOf: (value, candidates) => `${value} es uno de ${candidates}`,
    isNotOneOf: (value, candidates) => `${value} no es uno de ${candidates}`,
    matches: (value, pattern) => `${value} coincide con el patrón ${pattern}`,
    noDuplicate: (column, table) => `Sin ${column} duplicado en ${table}`,
  },
};

const PT_TEMPLATES: TemplateWords = {
  names: {
    require: 'Tornar uma pergunta obrigatória',
    'show-hide': 'Mostrar ou ocultar uma pergunta',
    'calculate-total': 'Somar uma coluna',
    'calculate-count': 'Contar as linhas que coincidem',
    'calculate-any': 'Pelo menos uma linha coincide',
    'calculate-all': 'Todas as linhas coincidem',
    'calculate-formula': 'Calcular com uma fórmula',
    check: 'Verificar um valor',
    'no-duplicate': 'Sem valores duplicados',
    'block-submission': 'Permitir o envio apenas quando',
    'choose-from-table': 'Escolher um valor de uma tabela',
  },
  descriptions: {
    require: 'Sempre, ou apenas enquanto outra resposta o permite.',
    'show-hide': 'Uma pergunta ou uma secção, enquanto outra resposta o permite.',
    'calculate-total': 'O total de uma coluna numa tabela.',
    'calculate-count': 'Quantas linhas coincidem.',
    'calculate-any': 'Se alguma linha coincide.',
    'calculate-all': 'Se todas as linhas coincidem.',
    'calculate-formula': 'Um cálculo que escreves como fórmula.',
    check: 'Uma verificação e a mensagem que mostra.',
    'no-duplicate': 'Uma coluna de uma tabela tem de ser única.',
    'block-submission': 'O envio é bloqueado a menos que isto seja verdadeiro.',
    'choose-from-table': 'Procura numa tabela e exige uma linha.',
  },
};

const PT_CONDITION_HELP: Readonly<Record<ConditionHelpTemplate, string>> = {
  require: 'A pergunta é obrigatória apenas enquanto isto for verdadeiro.',
  'show-hide': 'A pergunta é mostrada ou ocultada enquanto isto for verdadeiro.',
  'calculate-count': 'Apenas são contadas as linhas que coincidem com isto.',
  'calculate-any': 'Pelo menos uma linha tem de coincidir com isto.',
  'calculate-all': 'Todas as linhas têm de coincidir com isto.',
  'block-submission':
    'O envio é permitido apenas enquanto isto for verdadeiro. É bloqueado enquanto for falso.',
};

const PT_OPERATORS: Readonly<Record<ValidationOperator, string>> = {
  is_empty: 'está vazio',
  is_not_empty: 'não está vazio',
  equals: 'é igual a',
  not_equals: 'não é igual a',
  greater_than: 'é maior do que',
  less_than: 'é menor do que',
  greater_or_equal: 'é maior ou igual a',
  less_or_equal: 'é menor ou igual a',
  contains: 'contém',
  starts_with: 'começa por',
  ends_with: 'termina em',
  one_of: 'é um de',
  not_one_of: 'não é um de',
  between: 'está entre',
  matches_pattern: 'coincide com o padrão',
};

const PT_SENTENCE_OPERATORS: Readonly<Record<SentenceOperatorKey, string>> = {
  equals: 'é igual a',
  not_equals: 'não é igual a',
  greater_than: 'é maior do que',
  less_than: 'é menor do que',
  greater_or_equal: 'é maior ou igual a',
  less_or_equal: 'é menor ou igual a',
  contains: 'contém',
  starts_with: 'começa por',
  ends_with: 'termina em',
};

function ptRuleProblem(problem: RuleProblem): string {
  switch (problem.code) {
    case 'missing-field':
      return 'Escolhe uma pergunta.';
    case 'missing-table':
      return 'Escolhe uma tabela.';
    case 'missing-column':
      return 'Escolhe uma coluna.';
    case 'missing-section':
      return 'Escolhe uma secção.';
    case 'table-columns-missing':
      return 'Essa tabela não tem colunas.';
    case 'missing-message-key':
      return 'Escreve uma mensagem para esta verificação.';
    case 'missing-source':
      return 'Escreve a fórmula que esta verificação calcula.';
    case 'key-count':
      return `Esta tabela aceita ${counted('pt', problem.expected, '{count} campo chave', '{count} campos chave')}, não ${String(problem.actual)}.`;
    case 'expression':
      return validationProblemSentence('pt', problem.problem);
  }
}

const PT: RuleSurfaceWords = {
  builder: {
    template: 'O que faz',
    ruleId: 'Nome da verificação (opcional)',
    ruleIdHelp: 'Um nome curto para voltares a encontrar esta verificação.',
    ruleIdPlaceholder: 'limite_ambiente',
    messageKey: 'Nome da mensagem',
    message: 'Mensagem',
    messagePlaceholder: 'Escreve a mensagem que as pessoas vão ver.',
    messageHelp: 'As palavras que as pessoas vão ver quando esta verificação se aplicar.',
    messageRequiredError: 'Escreve a mensagem que as pessoas vão ver.',
    messagePreview: 'Mensagem que as pessoas vão ver',
    noMessageYet: 'Ainda não há mensagem',
    field: 'Pergunta',
    totalField: 'Pergunta a totalizar',
    target: 'Aplica-se a',
    targetField: 'Uma pergunta',
    targetSection: 'Uma secção',
    visibility: 'Ação',
    show: 'Mostrar',
    hide: 'Ocultar',
    table: 'Tabela',
    column: 'Coluna',
    noOutputColumn: 'Sem coluna de saída',
    condition: 'O que tem de ser verdadeiro',
    formula: 'Fórmula',
    addReference: 'Inserir uma pergunta',
    hard: 'Um bloqueio firme não pode ser ignorado',
    hardHelp: 'As pessoas não podem enviar enquanto isto for falso.',
    preview: 'O que esta verificação vai dizer',
    sentence: 'Esta verificação diz',
    expression: 'O que tem de ser verdadeiro',
    advanced: 'Avançado',
    commit: 'Adicionar verificação',
    ready: 'Pronto para adicionar.',
    notReady: 'Ainda não está pronto.',
    problemsLabel: 'Porque esta verificação não está pronta',
    diagnosticsLabel: 'Problemas com esta verificação',
    noTables: 'Adiciona uma pergunta de tabela para usar este modelo.',
    keyField: 'Coluna que identifica uma linha',
    outputColumn: 'Coluna de saída (opcional)',
    chooseTable: 'Escolhe uma tabela',
    noField: 'Não há nenhuma pergunta para escolher.',
    noColumn: 'Esta tabela não tem colunas.',
    severity: 'Gravidade',
    severityBlock: 'Bloquear o envio',
    severityWarn: 'Avisar',
    severityInfo: 'Informação',
    overrideField: 'Pergunta de substituição (opcional)',
    noOverrideField: 'Nenhuma (sempre calculada)',
    templateLabel: (template) => PT_TEMPLATES.names[template.id],
    templateDescription: (template) => PT_TEMPLATES.descriptions[template.id],
    conditionHelp: PT_CONDITION_HELP,
    problem: ptRuleProblem,
  },
  condition: {
    condition: 'O que tem de ser verdadeiro',
    mode: 'Combinar',
    predicateMode: 'Uma só condição',
    andMode: 'Todas estas',
    orMode: 'Alguma destas',
    notMode: 'Não esta condição',
    first: 'Primeira condição',
    second: 'Segunda condição',
    nested: 'Condição a negar',
  },
  validation: {
    field: 'Pergunta',
    operator: 'É',
    operandMode: 'Comparar com',
    valueMode: 'Um valor',
    fieldMode: 'Outra pergunta',
    listMode: 'Uma lista de valores',
    tableMode: 'Uma tabela',
    value: 'Valor',
    chooseField: 'Escolhe a pergunta com que comparar',
    chooseListField: 'Escolhe uma pergunta de lista',
    chooseTable: 'Escolhe uma tabela',
    addValue: 'Adicionar outro valor',
    removeValue: (index) => `Remover o valor ${String(index + 1)}`,
    lower: 'De',
    upper: 'Até',
    pattern: 'Padrão',
    patternPlaceholder: 'A[0-9]{3}',
    advanced: 'Avançado',
    expression: 'O que tem de ser verdadeiro',
    expressionValid: 'Parece correto.',
    expressionInvalid: 'Ainda não está terminado.',
    noFields: 'Escolhe uma pergunta para começar.',
    noneNeeded: 'Esta comparação não precisa de nenhum valor.',
    emptyList: 'Adiciona pelo menos um valor.',
    chooseValue: 'Escolhe…',
    yes: 'Sim',
    no: 'Não',
    // A placeholder is an example value (`42`, `2026-01-31`): the numbers and the ISO spelling
    // are the language's format, so this one member is the package's in every language.
    placeholder: DEFAULT_VALIDATION_EDITOR_LABELS.placeholder,
    problem: (problem) => validationProblemSentence('pt', problem),
    operators: PT_OPERATORS,
  },
  referencePicker: {
    label: 'Inserir uma pergunta',
    placeholder: 'Procurar perguntas',
    empty: 'Este formulário ainda não tem perguntas.',
    noResults: 'Nenhuma pergunta corresponde a essa procura.',
    ungrouped: 'Perguntas',
    tokenHint: 'Nome curto',
    choose: (label) => `Inserir ${label}`,
  },
  list: {
    empty: 'Ainda não há verificações.',
    expression: 'O que tem de ser verdadeiro',
    advanced: 'Avançado',
    message: 'Mensagem',
    edit: (ruleText) => `Editar ${ruleText}`,
    remove: (ruleText) => `Remover ${ruleText}`,
    editText: 'Editar',
    removeText: 'Remover',
    status: {
      pass: 'Cumpre-se',
      fail: 'Não se cumpre',
      'not-answered': 'Sem resposta',
    },
    kind: {
      validate: 'Verificação',
      visible: 'Mostrar ou ocultar',
      required: 'Obrigatória',
      enabled: 'Ativar ou desativar',
      compute: 'Calcular',
      defaultCompute: 'Valor inicial',
      gate: 'Bloqueio de envio',
      screen: 'Ecrã de aviso',
    },
    severity: {
      block: 'Bloqueia o envio',
      warn: 'Aviso',
      info: 'Nota',
    },
  },
  sentence: {
    and: 'e',
    or: 'ou',
    not: 'não',
    always: 'sempre',
    advanced: 'Uma verificação que este editor não consegue mostrar',
    listAnd: (items) => {
      if (items.length === 0) return '';
      if (items.length === 1) return items[0] ?? '';
      const head = items.slice(0, -1).join(', ');
      return `${head} e ${items[items.length - 1] ?? ''}`;
    },
    operator: PT_SENTENCE_OPERATORS,
    required: (field) => `Exigir ${field}`,
    requiredWhen: (field, condition) => `Exigir ${field} quando ${condition}`,
    visibleAlways: (fields) => `Mostrar sempre ${fields}`,
    visibleWhen: (fields, condition) => `Mostrar ${fields} quando ${condition}`,
    hiddenWhen: (fields, condition) => `Ocultar ${fields} quando ${condition}`,
    calculateTotal: (field, column, table) => `Pôr em ${field} o total de ${column} em ${table}`,
    calculateCount: (field, table, condition) =>
      `Pôr em ${field} o número de linhas de ${table} onde ${condition}`,
    calculateAny: (field, table, condition) =>
      `Pôr em ${field} sim quando alguma linha de ${table} cumpra ${condition}`,
    calculateAll: (field, table, condition) =>
      `Pôr em ${field} sim quando todas as linhas de ${table} cumpram ${condition}`,
    calculateFormula: (field, source) => `Calcular ${field} como ${source}`,
    check: (condition) => `Verificar ${condition}`,
    unique: (column, table) => `Sem ${column} duplicado em ${table}`,
    gate: (conditions) =>
      conditions.length === 0
        ? 'Bloquear o envio'
        : `Bloquear o envio a menos que ${conditions.join(' e ')}`,
    gateWhen: (conditions, activeWhen) =>
      `Bloquear o envio a menos que ${conditions.join(' e ')} quando ${activeWhen}`,
    screen: (field, condition) =>
      field === undefined
        ? `Mostrar um aviso quando ${condition}`
        : `Mostrar um aviso em ${field} quando ${condition}`,
    enable: (field, condition) => `Permitir responder ${field} quando ${condition}`,
    default: (field, source) => `Começar ${field} em ${source}`,
    isNot: (operand) => `não é ${operand}`,
    isEmpty: (operand) => `${operand} está vazio`,
    isNotEmpty: (operand) => `${operand} não está vazio`,
    isBetween: (value, lower, upper) => `${value} está entre ${lower} e ${upper}`,
    isOneOf: (value, candidates) => `${value} é um de ${candidates}`,
    isNotOneOf: (value, candidates) => `${value} não é um de ${candidates}`,
    matches: (value, pattern) => `${value} coincide com o padrão ${pattern}`,
    noDuplicate: (column, table) => `Sem ${column} duplicado em ${table}`,
  },
};

const FR_TEMPLATES: TemplateWords = {
  names: {
    require: 'Rendre une question obligatoire',
    'show-hide': 'Afficher ou masquer une question',
    'calculate-total': 'Additionner une colonne',
    'calculate-count': 'Compter les lignes correspondantes',
    'calculate-any': 'Au moins une ligne correspond',
    'calculate-all': 'Toutes les lignes correspondent',
    'calculate-formula': 'Calculer avec une formule',
    check: 'Vérifier une valeur',
    'no-duplicate': 'Aucune valeur en double',
    'block-submission': 'Autoriser l’envoi seulement quand',
    'choose-from-table': 'Choisir une valeur dans un tableau',
  },
  descriptions: {
    require: 'Toujours, ou seulement tant qu’une autre réponse le permet.',
    'show-hide': 'Une question ou une section, tant qu’une autre réponse le permet.',
    'calculate-total': 'Le total d’une colonne dans un tableau.',
    'calculate-count': 'Combien de lignes correspondent.',
    'calculate-any': 'Si une ligne au moins correspond.',
    'calculate-all': 'Si toutes les lignes correspondent.',
    'calculate-formula': 'Un calcul que vous écrivez comme formule.',
    check: 'Une vérification et le message qu’elle affiche.',
    'no-duplicate': 'Une colonne d’un tableau doit être unique.',
    'block-submission': 'L’envoi est bloqué sauf si ceci est vrai.',
    'choose-from-table': 'Chercher dans un tableau et exiger une ligne.',
  },
};

const FR_CONDITION_HELP: Readonly<Record<ConditionHelpTemplate, string>> = {
  require: 'La question n’est obligatoire que tant que ceci est vrai.',
  'show-hide': 'La question est affichée ou masquée tant que ceci est vrai.',
  'calculate-count': 'Seules les lignes qui correspondent à ceci sont comptées.',
  'calculate-any': 'Au moins une ligne doit correspondre à ceci.',
  'calculate-all': 'Toutes les lignes doivent correspondre à ceci.',
  'block-submission':
    'L’envoi n’est autorisé que tant que ceci est vrai. Il est bloqué tant que c’est faux.',
};

const FR_OPERATORS: Readonly<Record<ValidationOperator, string>> = {
  is_empty: 'est vide',
  is_not_empty: 'n’est pas vide',
  equals: 'est égal à',
  not_equals: 'n’est pas égal à',
  greater_than: 'est supérieur à',
  less_than: 'est inférieur à',
  greater_or_equal: 'est supérieur ou égal à',
  less_or_equal: 'est inférieur ou égal à',
  contains: 'contient',
  starts_with: 'commence par',
  ends_with: 'se termine par',
  one_of: 'est l’un de',
  not_one_of: 'n’est aucun de',
  between: 'est entre',
  matches_pattern: 'correspond au modèle',
};

const FR_SENTENCE_OPERATORS: Readonly<Record<SentenceOperatorKey, string>> = {
  equals: 'est égal à',
  not_equals: 'n’est pas égal à',
  greater_than: 'est supérieur à',
  less_than: 'est inférieur à',
  greater_or_equal: 'est supérieur ou égal à',
  less_or_equal: 'est inférieur ou égal à',
  contains: 'contient',
  starts_with: 'commence par',
  ends_with: 'se termine par',
};

function frRuleProblem(problem: RuleProblem): string {
  switch (problem.code) {
    case 'missing-field':
      return 'Choisissez une question.';
    case 'missing-table':
      return 'Choisissez un tableau.';
    case 'missing-column':
      return 'Choisissez une colonne.';
    case 'missing-section':
      return 'Choisissez une section.';
    case 'table-columns-missing':
      return 'Ce tableau n’a aucune colonne.';
    case 'missing-message-key':
      return 'Donnez un message à cette vérification.';
    case 'missing-source':
      return 'Écrivez la formule que cette vérification calcule.';
    case 'key-count':
      return `Ce tableau prend ${counted('fr', problem.expected, '{count} champ clé', '{count} champs clés')}, pas ${String(problem.actual)}.`;
    case 'expression':
      return validationProblemSentence('fr', problem.problem);
  }
}

const FR: RuleSurfaceWords = {
  builder: {
    template: 'Ce qu’elle fait',
    ruleId: 'Nom de la vérification (facultatif)',
    ruleIdHelp: 'Un nom court pour retrouver cette vérification.',
    ruleIdPlaceholder: 'limite_ambiante',
    messageKey: 'Nom du message',
    message: 'Message',
    messagePlaceholder: 'Écrivez le message que les personnes verront.',
    messageHelp: 'Les mots que les personnes verront quand cette vérification s’applique.',
    messageRequiredError: 'Écrivez le message que les personnes verront.',
    messagePreview: 'Message que les personnes verront',
    noMessageYet: 'Pas encore de message',
    field: 'Question',
    totalField: 'Question à totaliser',
    target: 'S’applique à',
    targetField: 'Une question',
    targetSection: 'Une section',
    visibility: 'Action',
    show: 'Afficher',
    hide: 'Masquer',
    table: 'Tableau',
    column: 'Colonne',
    noOutputColumn: 'Aucune colonne de sortie',
    condition: 'Ce qui doit être vrai',
    formula: 'Formule',
    addReference: 'Insérer une question',
    hard: 'Un blocage ferme ne peut pas être ignoré',
    hardHelp: 'Les personnes ne peuvent pas envoyer tant que ceci est faux.',
    preview: 'Ce que dira cette vérification',
    sentence: 'Cette vérification dit',
    expression: 'Ce qui doit être vrai',
    advanced: 'Avancé',
    commit: 'Ajouter la vérification',
    ready: 'Prêt à ajouter.',
    notReady: 'Pas encore prêt.',
    problemsLabel: 'Pourquoi cette vérification n’est pas prête',
    diagnosticsLabel: 'Problèmes avec cette vérification',
    noTables: 'Ajoutez une question de tableau pour utiliser ce modèle.',
    keyField: 'Colonne qui identifie une ligne',
    outputColumn: 'Colonne de sortie (facultatif)',
    chooseTable: 'Choisissez un tableau',
    noField: 'Il n’y a aucune question à choisir.',
    noColumn: 'Ce tableau n’a aucune colonne.',
    severity: 'Gravité',
    severityBlock: 'Bloquer l’envoi',
    severityWarn: 'Avertir',
    severityInfo: 'Information',
    overrideField: 'Question de remplacement (facultatif)',
    noOverrideField: 'Aucune (toujours calculée)',
    templateLabel: (template) => FR_TEMPLATES.names[template.id],
    templateDescription: (template) => FR_TEMPLATES.descriptions[template.id],
    conditionHelp: FR_CONDITION_HELP,
    problem: frRuleProblem,
  },
  condition: {
    condition: 'Ce qui doit être vrai',
    mode: 'Combiner',
    predicateMode: 'Une seule condition',
    andMode: 'Toutes celles-ci',
    orMode: 'L’une de celles-ci',
    notMode: 'Pas cette condition',
    first: 'Première condition',
    second: 'Deuxième condition',
    nested: 'Condition à nier',
  },
  validation: {
    field: 'Question',
    operator: 'Est',
    operandMode: 'Comparer avec',
    valueMode: 'Une valeur',
    fieldMode: 'Une autre question',
    listMode: 'Une liste de valeurs',
    tableMode: 'Un tableau',
    value: 'Valeur',
    chooseField: 'Choisissez la question à comparer',
    chooseListField: 'Choisissez une question de liste',
    chooseTable: 'Choisissez un tableau',
    addValue: 'Ajouter une autre valeur',
    removeValue: (index) => `Supprimer la valeur ${String(index + 1)}`,
    lower: 'De',
    upper: 'À',
    pattern: 'Modèle',
    patternPlaceholder: 'A[0-9]{3}',
    advanced: 'Avancé',
    expression: 'Ce qui doit être vrai',
    expressionValid: 'Cela semble correct.',
    expressionInvalid: 'Pas encore terminé.',
    noFields: 'Choisissez une question pour commencer.',
    noneNeeded: 'Cette comparaison ne demande aucune valeur.',
    emptyList: 'Ajoutez au moins une valeur.',
    chooseValue: 'Choisir…',
    yes: 'Oui',
    no: 'Non',
    // A placeholder is an example value (`42`, `2026-01-31`): the numbers and the ISO spelling
    // are the language's format, so this one member is the package's in every language.
    placeholder: DEFAULT_VALIDATION_EDITOR_LABELS.placeholder,
    problem: (problem) => validationProblemSentence('fr', problem),
    operators: FR_OPERATORS,
  },
  referencePicker: {
    label: 'Insérer une question',
    placeholder: 'Rechercher des questions',
    empty: 'Ce formulaire n’a pas encore de question.',
    noResults: 'Aucune question ne correspond à cette recherche.',
    ungrouped: 'Questions',
    tokenHint: 'Nom court',
    choose: (label) => `Insérer ${label}`,
  },
  list: {
    empty: 'Aucune vérification pour le moment.',
    expression: 'Ce qui doit être vrai',
    advanced: 'Avancé',
    message: 'Message',
    edit: (ruleText) => `Modifier ${ruleText}`,
    remove: (ruleText) => `Supprimer ${ruleText}`,
    editText: 'Modifier',
    removeText: 'Supprimer',
    status: {
      pass: 'Réussit',
      fail: 'Échoue',
      'not-answered': 'Sans réponse',
    },
    kind: {
      validate: 'Vérification',
      visible: 'Afficher ou masquer',
      required: 'Obligatoire',
      enabled: 'Activer ou désactiver',
      compute: 'Calculer',
      defaultCompute: 'Valeur initiale',
      gate: 'Blocage de l’envoi',
      screen: 'Écran d’avertissement',
    },
    severity: {
      block: 'Bloque l’envoi',
      warn: 'Avertissement',
      info: 'Note',
    },
  },
  sentence: {
    and: 'et',
    or: 'ou',
    not: 'non',
    always: 'toujours',
    advanced: 'Une vérification que cet éditeur ne peut pas afficher',
    listAnd: (items) => {
      if (items.length === 0) return '';
      if (items.length === 1) return items[0] ?? '';
      const head = items.slice(0, -1).join(', ');
      return `${head} et ${items[items.length - 1] ?? ''}`;
    },
    operator: FR_SENTENCE_OPERATORS,
    required: (field) => `Exiger ${field}`,
    requiredWhen: (field, condition) => `Exiger ${field} quand ${condition}`,
    visibleAlways: (fields) => `Toujours afficher ${fields}`,
    visibleWhen: (fields, condition) => `Afficher ${fields} quand ${condition}`,
    hiddenWhen: (fields, condition) => `Masquer ${fields} quand ${condition}`,
    calculateTotal: (field, column, table) =>
      `Mettre dans ${field} le total de ${column} dans ${table}`,
    calculateCount: (field, table, condition) =>
      `Mettre dans ${field} le nombre de lignes de ${table} où ${condition}`,
    calculateAny: (field, table, condition) =>
      `Mettre dans ${field} oui quand une ligne de ${table} satisfait ${condition}`,
    calculateAll: (field, table, condition) =>
      `Mettre dans ${field} oui quand toutes les lignes de ${table} satisfont ${condition}`,
    calculateFormula: (field, source) => `Calculer ${field} comme ${source}`,
    check: (condition) => `Vérifier ${condition}`,
    unique: (column, table) => `Aucun ${column} en double dans ${table}`,
    gate: (conditions) =>
      conditions.length === 0
        ? 'Bloquer l’envoi'
        : `Bloquer l’envoi sauf si ${conditions.join(' et ')}`,
    gateWhen: (conditions, activeWhen) =>
      `Bloquer l’envoi sauf si ${conditions.join(' et ')} quand ${activeWhen}`,
    screen: (field, condition) =>
      field === undefined
        ? `Afficher un avertissement quand ${condition}`
        : `Afficher un avertissement sur ${field} quand ${condition}`,
    enable: (field, condition) => `Permettre de répondre à ${field} quand ${condition}`,
    default: (field, source) => `Commencer ${field} à ${source}`,
    isNot: (operand) => `n’est pas ${operand}`,
    isEmpty: (operand) => `${operand} est vide`,
    isNotEmpty: (operand) => `${operand} n’est pas vide`,
    isBetween: (value, lower, upper) => `${value} est entre ${lower} et ${upper}`,
    isOneOf: (value, candidates) => `${value} est l’un de ${candidates}`,
    isNotOneOf: (value, candidates) => `${value} n’est aucun de ${candidates}`,
    matches: (value, pattern) => `${value} correspond au modèle ${pattern}`,
    noDuplicate: (column, table) => `Aucun ${column} en double dans ${table}`,
  },
};

/** The rule surfaces' words in each language the chrome carries. */
export const RULE_COPY: Readonly<Record<StudioChromeLocale, RuleSurfaceWords>> = {
  en: EN,
  es: ES,
  pt: PT,
  fr: FR,
};
