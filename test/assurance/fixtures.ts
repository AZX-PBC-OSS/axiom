/**
 * The one document every assurance test compiles.
 *
 * It is the smallest artifact that exercises each guarantee at once: a computed value, a
 * validation that decides the report, a server-tier rule that a device must defer, and a
 * record-level rule that reads every withheld state. The vocabulary is deliberately generic,
 * because the guarantees are the engine's, not a customer's.
 */

/** A value per withheld state, so a surface that spells one fails by name. */
export const SENTINELS = {
  hidden: 'ASSURANCE-hidden-1a2b',
  masked: 'ASSURANCE-masked-3c4d',
  writeOnly: 'ASSURANCE-write-only-5e6f',
  redacted: 'ASSURANCE-redacted-7a8b',
  visible: 'on-screen',
} as const;

/** The document an author (or an agent) writes, as text, because that is what `compile()` takes. */
export const DOCUMENT = {
  schemaId: 's_assurance',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    { fieldId: 'f_masked', primitive: 'string', control: 'text' },
    { fieldId: 'f_write_only', primitive: 'string', control: 'text' },
    { fieldId: 'f_redacted', primitive: 'string', control: 'text' },
    { fieldId: 'f_visible', primitive: 'string', control: 'text' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_rate', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
  ],
  rules: [
    {
      ruleId: 'r_total',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      evaluateOn: 'client',
      expr: 'to_decimal(f_qty) * f_rate',
    },
    {
      ruleId: 'r_qty_positive',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.qty_positive',
      expr: 'f_qty > 0',
      params: { qty: 'f_qty' },
    },
    {
      // `f_hidden` is required, so the record can be asked whether a value it sent is *present*
      // even though this principal may not read it. The authoritative present-versus-absent
      // pair is `test/security/withheld-data.test.ts`; this document proves the same arm through
      // the public `compile()` path.
      ruleId: 'r_hidden_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_hidden',
      evaluateOn: 'client',
      expr: 'true',
    },
    {
      ruleId: 'r_withheld_read',
      kind: 'validate',
      scope: 'record',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.withheld_read',
      expr: 'f_hidden == f_masked and f_write_only != "blocked"',
      params: { hidden: 'f_hidden', masked: 'f_masked', writeOnly: 'f_write_only' },
    },
    {
      ruleId: 'r_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_visible',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.server',
      expr: 'f_visible != ""',
    },
  ],
  messages: {
    'validate.qty_positive': { en: 'The quantity {qty} is not positive.' },
    'validate.withheld_read': { en: 'The rule read {hidden}, {masked} and {writeOnly}.' },
    'validate.server': { en: 'The server refused this record.' },
  },
} as const;

/** The document as restricted JSON text, which is the input `compile()` is contracted to take. */
export const DOCUMENT_TEXT = JSON.stringify(DOCUMENT);

/**
 * The overlay a host resolves for a principal that may not read the first three fields. It is
 * presentation and consistency, never authorisation: the test proves the engine does not
 * amplify a value it was given, not that it could have stopped the host sending it.
 */
const OVERLAY = {
  accessVersion: 7,
  defaultAccess: 'read_only',
  rules: [
    { kind: 'exact', match: 'f_hidden', access: 'hidden' },
    { kind: 'exact', match: 'f_masked', access: 'masked' },
    { kind: 'exact', match: 'f_write_only', access: 'write_only' },
    { kind: 'exact', match: 'f_visible', access: 'read_write' },
  ],
} as const;

/** The record a host should never have sent, with one sentinel per withheld state. */
export const INPUT = {
  values: {
    f_hidden: SENTINELS.hidden,
    f_masked: SENTINELS.masked,
    f_write_only: SENTINELS.writeOnly,
    f_redacted: SENTINELS.redacted,
    f_visible: SENTINELS.visible,
    f_qty: 2,
    f_rate: '10.5',
    f_total: '999',
  },
  overlay: OVERLAY,
  redacted: [{ fieldId: 'f_redacted' }],
} as const;
