import type {
  AuthoringCatalogue,
  AuthoringDocument,
  AuthoringField,
  AuthoringLayoutNode,
  AuthoringRule,
} from '@azx-pbc/axiom-builder';

/**
 * The capability corpus the visual projection, the impact walk and the advanced fallback are
 * measured against.
 *
 * Four documents, each a plausible form whose rules exercise every closed form of the visual
 * vocabulary: comparisons over declared fields, record members and context roots, list
 * membership, the three text matches, the presence, format and uniqueness checks, counts, date
 * windows, a capability and nested connectives. Each document also holds one or two rules whose
 * expression is outside the vocabulary — arithmetic, a string builtin, an aggregate — so the
 * advanced fallback is measured on the same corpus rather than asserted in isolation. A fifth
 * document carries gate and screen slots, and a separate advanced fixture holds the 65 cookbook
 * expressions the byte-preservation case pins.
 *
 * The documents are domain-free: a schedule, a checklist, a catalogue and a survey are form
 * shapes, not one client's vocabulary. Nothing here is a starter template — the builder ships
 * none — and every rule reads a declaration its own document states, so the projection is proven
 * against declarations rather than against a fixture's convenient names.
 *
 * The rules are written as source because that is what an authoring document holds, and each
 * corpus document is complete in one locale so it compiles: `impact.test.ts` compares the impact
 * walk with the compiled artifact's own dependency report, which needs an artifact.
 */

/** One corpus document, named by the form shape it states. */
export interface CorpusEntry {
  readonly name: string;
  readonly document: AuthoringDocument;
}

/** One declaration: the id, primitive and the semantic control it offers. */
function field(
  fieldId: string,
  primitive: AuthoringField['primitive'],
  control?: AuthoringField['control'],
): AuthoringField {
  return {
    fieldId,
    primitive,
    ...(control === undefined ? {} : { control }),
    labelKey: `field.${fieldId}`,
  };
}

/** A closed option domain, with a label key per code. */
function select(fieldId: string, codes: readonly string[]): AuthoringField {
  return {
    ...field(fieldId, 'string', 'select'),
    options: codes.map((code) => ({ code, labelKey: `option.${fieldId}.${code}` })),
  };
}

/** A freeform array of scalar items, identified by an assigned row key. */
function scalarArray(fieldId: string, control: AuthoringField['control']): AuthoringField {
  return {
    ...field(fieldId, 'array', control),
    items: { primitive: 'string' },
    rowKey: { mode: 'assigned' },
  };
}

/** A record array whose row identity is a declared member. */
function rows(
  fieldId: string,
  rowKeyFieldId: string,
  members: readonly AuthoringField[],
): AuthoringField {
  return {
    fieldId,
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: rowKeyFieldId },
    fields: members,
  };
}

/** One `validate` rule whose message the document states under `rule.<ruleId>`. */
function validate(
  ruleId: string,
  scope: AuthoringRule['scope'],
  expr: string,
  extra: Partial<AuthoringRule> = {},
): AuthoringRule {
  return {
    ruleId,
    kind: 'validate',
    scope,
    evaluateOn: 'client',
    severity: 'block',
    messageKey: `rule.${ruleId}`,
    expr,
    ...extra,
  };
}

/** One field-scoped `validate` rule: the field it constrains and the expression it checks. */
function on(fieldId: string, ruleId: string, expr: string): AuthoringRule {
  return validate(ruleId, 'field', expr, { fieldId });
}

/** Every message key the declarations and rules name, each complete in the one locale. */
function catalogue(
  fields: readonly AuthoringField[],
  rules: readonly AuthoringRule[],
): AuthoringCatalogue {
  const keys = new Set<string>();
  const visit = (declared: readonly AuthoringField[]): void => {
    for (const declaredField of declared) {
      if (declaredField.labelKey !== undefined) keys.add(declaredField.labelKey);
      for (const option of declaredField.options ?? []) keys.add(option.labelKey);
      if (declaredField.fields !== undefined) visit(declaredField.fields);
    }
  };
  visit(fields);
  for (const rule of rules) {
    if (rule.messageKey !== undefined) keys.add(rule.messageKey);
    for (const item of rule.gate?.items ?? []) keys.add(item.messageKey);
    for (const reason of rule.reasons ?? []) keys.add(reason.messageKey);
  }
  return Object.fromEntries([...keys].map((key) => [key, { en: `Text for ${key}.` }]));
}

function document(
  schemaId: string,
  fields: readonly AuthoringField[],
  rules: readonly AuthoringRule[],
  layout: readonly AuthoringLayoutNode[] = [],
  overrides: AuthoringCatalogue = {},
): AuthoringDocument {
  return {
    schemaId,
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields,
    layout,
    rules,
    messages: { ...catalogue(fields, rules), ...overrides },
  };
}

const SCHEDULE_FIELDS: readonly AuthoringField[] = [
  field('f_title', 'string', 'text'),
  field('f_slot_start', 'date', 'date'),
  field('f_slot_end', 'date', 'date'),
  field('f_count', 'integer', 'integer'),
  select('f_mode', ['standard', 'express']),
  field('f_contact_email', 'string', 'email'),
  field('f_contact_phone', 'string', 'phone'),
  field('f_notes', 'string', 'textarea'),
  rows('f_seats', 'f_person', [field('f_person', 'string', 'text')]),
];

const SCHEDULE_RULES: readonly AuthoringRule[] = [
  on('f_title', 'r_title_present', 'present(f_title)'),
  on('f_mode', 'r_mode_known', 'f_mode in ["standard", "express"]'),
  on('f_count', 'r_count_positive', 'f_count > 0'),
  validate('r_window_open', 'record', 'days_between(context.record_date, f_slot_start) >= 0'),
  validate('r_window_short', 'record', 'months_between(f_slot_start, f_slot_end) <= 3'),
  validate('r_window_ordered', 'record', 'days_between(f_slot_end, f_slot_start) > 0'),
  on('f_contact_email', 'r_email_shape', 'is_email(f_contact_email)'),
  on('f_contact_phone', 'r_phone_shape', 'is_phone(f_contact_phone)'),
  on('f_notes', 'r_notes_empty', 'empty(f_notes)'),
  validate('r_seats_distinct', 'record', 'is_unique(f_seats, f_person)'),
  validate('r_seats_bounded', 'record', 'len(f_seats) <= 6'),
  validate('r_cap_note', 'record', 'has_cap("reviewer")'),
  on('f_count', 'r_count_arithmetic', 'f_count + 1 > 1'),
];

const CHECKLIST_FIELDS: readonly AuthoringField[] = [
  field('f_code', 'string', 'text'),
  field('f_checked', 'boolean', 'switch'),
  select('f_grade', ['a', 'b', 'c']),
  field('f_photo', 'media_ref', 'media_capture'),
  scalarArray('f_tags', 'tags'),
  rows('f_rows', 'f_row', [
    field('f_row', 'string', 'text'),
    field('f_value', 'integer', 'integer'),
  ]),
  field('f_comment', 'string', 'textarea'),
];

const CHECKLIST_RULES: readonly AuthoringRule[] = [
  on('f_grade', 'r_grade_known', 'f_grade != "c"'),
  validate('r_tags_distinct', 'record', 'is_unique(f_tags)'),
  validate('r_rows_distinct', 'record', 'is_unique(f_rows, f_row)'),
  on('f_photo', 'r_photo_present', 'present(f_photo)'),
  on('f_code', 'r_code_prefix', 'starts_with(f_code, "CHK-")'),
  on('f_code', 'r_code_suffix', 'ends_with(f_code, "-A")'),
  on('f_comment', 'r_comment_contains', 'contains(f_comment, "ok")'),
  validate('r_rows_present', 'record', 'len(f_rows) >= 1'),
  on('f_checked', 'r_checked_yes', 'f_checked == true'),
  on('f_comment', 'r_comment_absent', 'absent(f_comment)'),
  on('f_comment', 'r_comment_lower', 'lower(f_comment) == "ok"'),
  {
    ruleId: 'r_row_value_bound',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_value',
    evaluateOn: 'client',
    severity: 'warn',
    messageKey: 'rule.r_row_value_bound',
    expr: '$it.f_value >= 0',
  },
];

const CATALOGUE_FIELDS: readonly AuthoringField[] = [
  field('f_name', 'string', 'text'),
  {
    ...field('f_price', 'money', 'money'),
    currency: 'AUD',
    scale: 2,
  },
  field('f_qty', 'integer', 'integer'),
  field('f_link', 'string', 'url'),
  field('f_start', 'date', 'date'),
  field('f_end', 'date', 'date'),
  field('f_cap', 'integer', 'integer'),
  select('f_kind', ['part', 'service']),
];

const CATALOGUE_RULES: readonly AuthoringRule[] = [
  on('f_kind', 'r_kind_known', 'f_kind in ["part", "service"]'),
  on('f_qty', 'r_qty_positive', 'f_qty >= 1'),
  on('f_link', 'r_link_shape', 'is_url(f_link)'),
  validate('r_window_length', 'record', 'days_between(f_start, f_end) > 0'),
  validate('r_cap_covers', 'record', 'f_cap >= f_qty'),
  validate(
    'r_price_floor',
    'record',
    'f_price > money { "minor": "100", "currency": "AUD", "scale": 2 }',
  ),
  on('f_qty', 'r_qty_bucket', 'f_qty in [1, 2, 3]'),
  on('f_name', 'r_name_present', 'present(f_name)'),
  validate('r_kind_service', 'record', 'not (f_kind == "part")'),
  on('f_qty', 'r_qty_doubled', 'f_qty * 2 > f_cap'),
];

const SURVEY_FIELDS: readonly AuthoringField[] = [
  field('f_rating', 'integer', 'integer'),
  field('f_comment', 'string', 'textarea'),
  field('f_email', 'string', 'email'),
  field('f_would_return', 'boolean', 'switch'),
  select('f_reason', ['a', 'b', 'c']),
  field('f_date', 'date', 'date'),
  field('f_notes', 'string', 'text'),
];

const SURVEY_RULES: readonly AuthoringRule[] = [
  on('f_rating', 'r_rating_floor', 'f_rating >= 1'),
  on('f_rating', 'r_rating_ceiling', 'f_rating <= 5'),
  on('f_email', 'r_email_shape', 'is_email(f_email)'),
  on('f_reason', 'r_reason_known', 'f_reason in ["a", "b"]'),
  on('f_would_return', 'r_return_yes', 'f_would_return == true'),
  on('f_comment', 'r_comment_present', 'present(f_comment)'),
  validate('r_recent', 'record', 'days_between(f_date, context.record_date) <= 30'),
  on('f_rating', 'r_rating_review', 'not (f_rating < 3)'),
  on('f_comment', 'r_double_negative', 'not (not (f_comment == "x"))'),
  validate(
    'r_mixed_connectives',
    'record',
    '(f_rating > 3 or f_would_return == true) and present(f_comment)',
  ),
  on('f_notes', 'r_notes_not_empty', 'f_notes != ""'),
  validate('r_notes_default', 'record', '(f_notes ?? "none") == "none"'),
];

const SURVEY_LAYOUT: readonly AuthoringLayoutNode[] = [
  {
    kind: 'section',
    titleKey: 'field.f_notes',
    children: [
      {
        kind: 'group',
        columns: 2,
        children: [
          { kind: 'field', fieldId: 'f_rating', colSpan: 1 },
          { kind: 'field', fieldId: 'f_comment', colSpan: 1 },
        ],
      },
      { kind: 'callout', tone: 'info', textKey: 'field.f_notes', visibleWhen: 'f_rating >= 4' },
      {
        kind: 'summary_card',
        titleKey: 'layout.summary.title',
        params: { score: 'f_rating' },
        fields: ['f_rating', 'f_comment'],
        readouts: [{ labelKey: 'layout.summary.readout', value: 'f_rating * 2' }],
      },
    ],
  },
];

const GATE_FIELDS: readonly AuthoringField[] = [
  field('f_score', 'integer', 'integer'),
  field('f_note', 'string', 'text'),
];

const GATE_MESSAGES: AuthoringCatalogue = {
  'rule.r_gate': { en: 'The record is not ready.' },
  'rule.r_screen': { en: 'The record needs review.' },
  'rule.r_threshold': { en: 'The score must be at least {bound}.' },
  'gate.i_score': { en: 'The score is too low.' },
  'gate.i_note': { en: 'A note is missing for {what}.' },
  'screen.r_screen.low': { en: 'The score is below {limit}.' },
};

/**
 * A document whose rules carry the payloads the other four do not: a gate with its items and
 * activation condition, a screen with a referral condition and a declared reason, and a rule
 * whose message binds a `params` expression.
 *
 * These are the slots the impact walk must name, so they are compiled here rather than asserted
 * from a hand-built shape: the slot list the builder enumerates is compared with the runtime's
 * own `ruleExpressions` for this document.
 */
const GATE_DOCUMENT: AuthoringDocument = {
  ...document(
    'gate_form',
    GATE_FIELDS,
    [
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'rule.r_gate',
        expr: 'f_score >= 1',
        gate: {
          hard: true,
          activeWhen: 'f_score > 0',
          items: [
            { itemId: 'i_score', expr: 'f_score >= 3', messageKey: 'gate.i_score' },
            {
              itemId: 'i_note',
              expr: 'present(f_note)',
              messageKey: 'gate.i_note',
              params: { what: 'f_note' },
            },
          ],
        },
      },
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'rule.r_screen',
        expr: 'f_score > 0',
        referWhen: 'f_score < 5',
        reasons: [
          {
            code: 'SCORE_LOW',
            messageKey: 'screen.r_screen.low',
            when: 'f_score < 2',
            params: { limit: 'f_score' },
          },
        ],
      },
      {
        ruleId: 'r_threshold',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_score',
        evaluateOn: 'client',
        severity: 'warn',
        messageKey: 'rule.r_threshold',
        expr: 'f_score >= 1',
        params: { bound: 'f_score' },
      },
    ],
    [],
    GATE_MESSAGES,
  ),
  primaryGateId: 'r_gate',
  primaryScreenId: 'r_screen',
};

/** The five corpus documents, in the order the coverage measure counts them. */
export const CAPABILITY_CORPUS: readonly CorpusEntry[] = [
  { name: 'schedule_form', document: document('schedule_form', SCHEDULE_FIELDS, SCHEDULE_RULES) },
  {
    name: 'checklist_form',
    document: document('checklist_form', CHECKLIST_FIELDS, CHECKLIST_RULES),
  },
  {
    name: 'catalogue_form',
    document: document('catalogue_form', CATALOGUE_FIELDS, CATALOGUE_RULES),
  },
  {
    name: 'survey_form',
    document: document('survey_form', SURVEY_FIELDS, SURVEY_RULES, SURVEY_LAYOUT, {
      'layout.summary.title': { en: 'Summary: {score}.' },
      'layout.summary.readout': { en: 'Doubled' },
    }),
  },
  { name: 'gate_form', document: GATE_DOCUMENT },
];

/** Every rule of the corpus, with the document it belongs to. */
export function corpusRules(): readonly {
  readonly name: string;
  readonly document: AuthoringDocument;
  readonly rule: AuthoringRule;
}[] {
  return CAPABILITY_CORPUS.flatMap(({ name, document: entry }) =>
    (entry.rules ?? []).map((rule) => ({ name, document: entry, rule })),
  );
}

const ADVANCED_FIELDS: readonly AuthoringField[] = [
  field('f_count', 'integer', 'integer'),
  field('f_rating', 'integer', 'integer'),
  field('f_qty', 'integer', 'integer'),
  field('f_cap', 'integer', 'integer'),
  field('f_comment', 'string', 'textarea'),
  field('f_notes', 'string', 'text'),
  field('f_title', 'string', 'text'),
  field('f_date', 'date', 'date'),
  scalarArray('f_tags', 'tags'),
  rows('f_seats', 'f_person', [field('f_person', 'string', 'text')]),
  rows('f_rows', 'f_row', [
    field('f_row', 'string', 'text'),
    field('f_value', 'integer', 'integer'),
  ]),
];

/**
 * A document wide enough to hold every cookbook expression the byte-preservation case pins.
 *
 * It is a fixture rather than a corpus entry: its rules are the advanced list below, and the case
 * adds them through `addRule` so each one is born outside the vocabulary by the store's own door.
 */
export const ADVANCED_DOCUMENT: AuthoringDocument = {
  ...document('advanced_form', ADVANCED_FIELDS, [on('f_count', 'r_seed', 'f_count > 0')]),
  datasets: [{ tableId: 't_rates', tableVersion: 1 }],
};

/**
 * Expressions outside the visual vocabulary that must survive untouched.
 *
 * Each is a whole rule body: arithmetic, string builtins, casts, aggregates, comprehensions, a
 * coalesce, a conditional, a money literal, a dated window with no whole-number bound, and nested
 * connectives of their own. Every one reads a declaration `ADVANCED_DOCUMENT` states. A count is
 * a visual form (`len(path) <op> whole` projects to `kind: "count"`), so no count body belongs in
 * this list even when it is written with `len`.
 */
export const ADVANCED_EXPRESSIONS: readonly string[] = [
  'f_count + 1 > 1',
  'f_count * 2 == 4',
  'f_count - 1 < 0',
  'f_count + f_count > 2',
  'f_count * f_count >= 0',
  'f_rating + 1 <= 6',
  'f_rating * 2 != 3',
  'f_qty + f_cap > 0',
  'f_qty * 2 > f_cap',
  'f_cap - f_qty >= 0',
  'sum([f_qty, f_cap]) > 5',
  'lookup(t_rates, [f_count]) != null',
  'decide_keys(t_rates, [f_count], context.record_date) != null',
  'money_minor(sum([money { "minor": "100", "currency": "AUD", "scale": 2 }])) > 0',
  'sum([f_rating]) > 0',
  'sum([f_count, f_rating]) >= 2',
  'lower(f_comment) == "ok"',
  'upper(f_comment) == "OK"',
  'trim(f_comment) == "ok"',
  'lower(f_notes) != ""',
  'upper(f_title) != ""',
  'trim(f_title) == f_title',
  'to_string(f_count) != ""',
  'to_decimal(f_count) > 0',
  'parse_integer("1") > 0',
  'min([f_qty, f_cap]) > 0',
  'max([f_qty, f_cap]) > 0',
  'all(x in f_tags: x != "")',
  'any(x in f_tags: x == "x")',
  'all(r in f_rows: r.f_value > 0)',
  '(f_notes ?? "none") == "none"',
  '(f_comment ?? "") == ""',
  '(f_title ?? "untitled") != ""',
  'if (f_count > 0, true, false)',
  'if (f_rating >= 3, f_count > 0, true)',
  'not (lower(f_comment) == "ok")',
  'not (f_count + 1 > 5)',
  'days_between(f_date, context.record_date) > len(f_tags)',
  'f_count == len(f_tags)',
  'f_qty > len(f_rows)',
  'is_relevant(f_rows)',
  'digest(f_title) != ""',
  'f_tags != []',
  'money_minor(money_from_minor(f_qty)) > 0',
  'round(to_decimal(f_qty)) > 0',
  'f_count + f_rating > 0',
  'f_qty + f_qty + f_cap > 0',
  'f_cap * 3 >= 1',
  'f_qty - f_cap < 0',
  'f_count + 0 == f_count',
  'sum([f_count]) >= 0',
  'min(f_count, f_rating) < 5',
  'max(f_count, f_rating) < 5',
  'to_decimal(f_qty) + to_decimal(f_cap) > 0',
  'len(f_tags) > len(f_rows)',
  'if (f_qty > 0, f_count > 0, f_rating > 0)',
  'lower(f_title) != lower(f_notes)',
  'trim(f_notes) != "x"',
  'upper(f_title) != upper(f_notes)',
  'len(lower(f_comment)) > 1',
  'months_between(f_count, f_rating) > 1',
  'has_cap(f_title)',
];
