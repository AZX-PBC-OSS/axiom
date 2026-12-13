import {
  CODE_PATTERN,
  COUNTRY_CODE_PATTERN,
  CURRENCY_CODE_PATTERN,
  DECIMAL_TEXT_PATTERN,
  IDENTIFIER_PATTERN,
  INSTANT_PATTERN,
  INTEGER_TEXT_PATTERN,
  MIME_TYPE_PATTERN,
  SHA256_HEX_PATTERN,
  TIME_PATTERN,
  UNIT_CODE_PATTERN,
  assertNever,
  optionCodeValue,
  ruleTargets,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  DurationUnit,
  ExprNode,
  FieldItem,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/** JSON Schema Draft 2020-12 metaschema URI. */
const JSON_SCHEMA_DRAFT_2020_12 = 'https://json-schema.org/draft/2020-12/schema';

/** Civil date pattern matching `spec/metaschema/schema.v1.json` `$defs/plainDate`. */
const PLAIN_DATE_SCHEMA_PATTERN = '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';

interface StringLengthBounds {
  readonly minLength?: number;
  readonly maxLength?: number;
}

interface RuleConstraints {
  readonly staticRequiredFields: ReadonlySet<string>;
  readonly staticRequiredItemFields: ReadonlyMap<string, ReadonlySet<string>>;
  readonly conditionallyVisibleFields: ReadonlySet<string>;
  readonly stringLengthBounds: ReadonlyMap<string, StringLengthBounds>;
}

function isLiteralTrue(expr: ExprNode): boolean {
  return expr.kind === 'literal' && expr.domain === 'boolean' && expr.value === true;
}

function isLiteralNull(expr: ExprNode): boolean {
  return expr.kind === 'literal' && expr.domain === 'null' && expr.value === null;
}

function isEmptyStringLiteral(expr: ExprNode): boolean {
  return expr.kind === 'literal' && expr.domain === 'string' && expr.value === '';
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * If `node` is an absence or null guard over a single path (`absent(p)`, `p == null`, or
 * `null == p`), returns that path; otherwise returns `undefined`. `empty(p)` is excluded
 * because it also holds for `""`, which a projected `minLength` bound would reject.
 */
function guardPathOf(node: ExprNode): string | undefined {
  if (node.kind === 'call' && node.op === 'absent') {
    const arg = node.args[0];
    return node.args.length === 1 && arg !== undefined && arg.kind === 'path'
      ? arg.path
      : undefined;
  }
  if (node.kind === 'compare' && node.op === '==') {
    const [left, right] = node.args;
    if (left.kind === 'path' && isLiteralNull(right)) return left.path;
    if (right.kind === 'path' && isLiteralNull(left)) return right.path;
  }
  return undefined;
}

/**
 * Extracts the guarded path from `len(p)` or `len(p ?? "")`.
 */
function lenCallPathOf(node: ExprNode): string | undefined {
  if (node.kind !== 'call' || node.op !== 'len' || node.args.length !== 1) return undefined;
  const arg = node.args[0];
  if (arg === undefined) return undefined;
  if (arg.kind === 'path') return arg.path;
  if (arg.kind === 'coalesce' && arg.args.length === 2) {
    const first = arg.args[0];
    const second = arg.args[1];
    if (
      first !== undefined &&
      second !== undefined &&
      first.kind === 'path' &&
      isEmptyStringLiteral(second)
    ) {
      return first.path;
    }
  }
  return undefined;
}

function pathMatchesField(path: string, fieldId: string): boolean {
  return path === fieldId || path.endsWith(`.${fieldId}`);
}

interface ExtractedLengthBound {
  readonly kind: 'minLength' | 'maxLength';
  readonly value: number;
}

/**
 * Extracts a static `minLength` or `maxLength` bound from a compiled string length validate
 * expression, including the guarded form emitted by `declaration-rules.ts`:
 * `absent(p) or p == null or len(p ?? "") >= n`.
 */
function extractLengthBound(
  expr: ExprNode,
  targetFieldId: string,
): ExtractedLengthBound | undefined {
  let candidate: ExprNode = expr;
  const guardPaths: string[] = [];

  if (expr.kind === 'or') {
    let found: ExprNode | undefined;
    for (const disjunct of expr.args) {
      const guardPath = guardPathOf(disjunct);
      if (guardPath !== undefined) {
        guardPaths.push(guardPath);
        continue;
      }
      if (found !== undefined) return undefined;
      found = disjunct;
    }
    if (found === undefined) return undefined;
    candidate = found;
  }

  if (candidate.kind !== 'compare') return undefined;
  const [left, right] = candidate.args;

  let lenPath: string | undefined;
  let boundValue: number | undefined;
  let lenOnLeft = true;

  const leftLenPath = lenCallPathOf(left);
  if (leftLenPath !== undefined && right.kind === 'literal' && right.domain === 'integer') {
    if (!isSafeInteger(right.value)) return undefined;
    lenPath = leftLenPath;
    boundValue = right.value;
    lenOnLeft = true;
  } else {
    const rightLenPath = lenCallPathOf(right);
    if (rightLenPath !== undefined && left.kind === 'literal' && left.domain === 'integer') {
      if (!isSafeInteger(left.value)) return undefined;
      lenPath = rightLenPath;
      boundValue = left.value;
      lenOnLeft = false;
    }
  }

  if (lenPath === undefined || boundValue === undefined) return undefined;
  if (!pathMatchesField(lenPath, targetFieldId)) return undefined;
  if (guardPaths.some((guardPath) => guardPath !== lenPath)) return undefined;

  const { op } = candidate;
  switch (op) {
    case '>=':
      return lenOnLeft
        ? isSafeNonNegativeInteger(boundValue)
          ? { kind: 'minLength', value: boundValue }
          : undefined
        : isSafeNonNegativeInteger(boundValue)
          ? { kind: 'maxLength', value: boundValue }
          : undefined;
    case '<=':
      return lenOnLeft
        ? isSafeNonNegativeInteger(boundValue)
          ? { kind: 'maxLength', value: boundValue }
          : undefined
        : isSafeNonNegativeInteger(boundValue)
          ? { kind: 'minLength', value: boundValue }
          : undefined;
    case '>':
      if (lenOnLeft) {
        const min = boundValue + 1;
        return isSafeNonNegativeInteger(min) ? { kind: 'minLength', value: min } : undefined;
      }
      {
        const max = boundValue - 1;
        return isSafeNonNegativeInteger(max) ? { kind: 'maxLength', value: max } : undefined;
      }
    case '<':
      if (lenOnLeft) {
        const max = boundValue - 1;
        return isSafeNonNegativeInteger(max) ? { kind: 'maxLength', value: max } : undefined;
      }
      {
        const min = boundValue + 1;
        return isSafeNonNegativeInteger(min) ? { kind: 'minLength', value: min } : undefined;
      }
    case '==':
    case '!=':
    case 'in':
      return undefined;
    default:
      return assertNever(op);
  }
}

function indexRuleConstraints(compiled: CompiledSchema): RuleConstraints {
  const staticRequiredFields = new Set<string>();
  const staticRequiredItemFields = new Map<string, Set<string>>();
  const conditionallyVisibleFields = new Set<string>();
  const stringLengthBounds = new Map<string, StringLengthBounds>();

  for (const rule of compiled.rules ?? []) {
    // In a client-targeted artifact, server-tier rules are replaced with a literal-true
    // `DEFERRED_STUB` placeholder whose real condition lives on the server.
    const isStubbed = compiled.target === 'client' && rule.evaluateOn === 'server';

    switch (rule.kind) {
      case 'required': {
        if (isStubbed || !isLiteralTrue(rule.expr)) break;
        if (rule.scope === 'item') {
          if (rule.fieldId !== undefined && rule.targetFieldId !== undefined) {
            let targets = staticRequiredItemFields.get(rule.fieldId);
            if (targets === undefined) {
              targets = new Set<string>();
              staticRequiredItemFields.set(rule.fieldId, targets);
            }
            targets.add(rule.targetFieldId);
          }
        } else if (rule.scope === 'field' && rule.fieldId !== undefined) {
          staticRequiredFields.add(rule.fieldId);
        }
        break;
      }
      case 'visible': {
        if (isStubbed || !isLiteralTrue(rule.expr)) {
          for (const target of ruleTargets(rule)) {
            conditionallyVisibleFields.add(target);
          }
        }
        break;
      }
      case 'validate': {
        if (isStubbed) break;
        if (rule.severity === 'warn' || rule.severity === 'info') break;
        const targetId =
          rule.scope === 'item'
            ? rule.targetFieldId
            : rule.scope === 'field'
              ? rule.fieldId
              : undefined;
        if (targetId === undefined) break;
        const bound = extractLengthBound(rule.expr, targetId);
        if (bound === undefined) break;
        const existing = stringLengthBounds.get(targetId);
        if (bound.kind === 'minLength') {
          const minLength =
            existing?.minLength === undefined
              ? bound.value
              : Math.max(existing.minLength, bound.value);
          stringLengthBounds.set(targetId, {
            ...(existing?.maxLength === undefined ? {} : { maxLength: existing.maxLength }),
            minLength,
          });
        } else {
          const maxLength =
            existing?.maxLength === undefined
              ? bound.value
              : Math.min(existing.maxLength, bound.value);
          stringLengthBounds.set(targetId, {
            ...(existing?.minLength === undefined ? {} : { minLength: existing.minLength }),
            maxLength,
          });
        }
        break;
      }
      case 'enabled':
      case 'compute':
      case 'defaultCompute':
      case 'gate':
      case 'screen':
        break;
      default:
        assertNever(rule);
    }
  }

  return {
    staticRequiredFields,
    staticRequiredItemFields,
    conditionallyVisibleFields,
    stringLengthBounds,
  };
}

function closedOptionCodes(field: CompiledField): readonly (string | number)[] | undefined {
  if (field.optionSource !== undefined) return undefined;
  if (field.options === undefined || field.options.length === 0) return undefined;
  return field.options.map((option) => option.code);
}

function stringEnumOf(
  codes: readonly (string | number)[] | undefined,
): readonly string[] | undefined {
  if (codes === undefined || codes.length === 0) return undefined;
  const strings: string[] = [];
  for (const code of codes) {
    if (typeof code !== 'string') return undefined;
    strings.push(code);
  }
  return strings;
}

function integerEnumOf(
  codes: readonly (string | number)[] | undefined,
): readonly number[] | undefined {
  if (codes === undefined || codes.length === 0) return undefined;
  const integers: number[] = [];
  for (const code of codes) {
    if (!isSafeInteger(code)) return undefined;
    integers.push(code);
  }
  return integers;
}

function booleanEnumOf(field: CompiledField): readonly boolean[] | undefined {
  const codes = closedOptionCodes(field);
  if (codes === undefined) return undefined;
  const booleans: boolean[] = [];
  for (const code of codes) {
    const mapped = optionCodeValue(field, code);
    if (typeof mapped !== 'boolean') return undefined;
    booleans.push(mapped);
  }
  return booleans;
}

function decimalSchema(maxScale?: number): WireRecord {
  if (isSafeNonNegativeInteger(maxScale)) {
    if (maxScale === 0) {
      return {
        type: 'string',
        pattern: INTEGER_TEXT_PATTERN.source,
      };
    }
    const fraction = maxScale === 1 ? '\\.[1-9]' : `\\.[0-9]{0,${String(maxScale - 1)}}[1-9]`;
    return {
      type: 'string',
      pattern: `^-?(?:0|[1-9][0-9]*)(?:${fraction})?$`,
      not: { const: '-0' },
    };
  }
  return {
    type: 'string',
    pattern: DECIMAL_TEXT_PATTERN.source,
    not: { const: '-0' },
  };
}

function dateSchema(): WireRecord {
  return {
    type: 'string',
    format: 'date',
    pattern: PLAIN_DATE_SCHEMA_PATTERN,
  };
}

function timeSchema(): WireRecord {
  return {
    type: 'string',
    pattern: TIME_PATTERN.source,
  };
}

function instantSchema(): WireRecord {
  return {
    type: 'string',
    format: 'date-time',
    pattern: INSTANT_PATTERN.source,
  };
}

function moneySchema(currency: string | undefined, scale: number | undefined): WireRecord {
  return {
    type: 'object',
    properties: {
      minor: {
        type: 'string',
        pattern: INTEGER_TEXT_PATTERN.source,
      },
      currency:
        currency !== undefined
          ? { type: 'string', const: currency }
          : { type: 'string', pattern: CURRENCY_CODE_PATTERN.source },
      scale: isSafeNonNegativeInteger(scale)
        ? { type: 'integer', const: scale }
        : { type: 'integer', minimum: 0, maximum: 6 },
    },
    required: ['minor', 'currency', 'scale'],
    additionalProperties: false,
  };
}

function quantitySchema(
  units: readonly string[] | undefined,
  scale: number | undefined,
): WireRecord {
  return {
    type: 'object',
    properties: {
      value: decimalSchema(isSafeNonNegativeInteger(scale) ? scale : 0),
      unit:
        units !== undefined && units.length > 0
          ? { type: 'string', enum: [...units] }
          : { type: 'string', pattern: UNIT_CODE_PATTERN.source },
    },
    required: ['value', 'unit'],
    additionalProperties: false,
  };
}

function timeslotSchema(): WireRecord {
  return {
    type: 'object',
    properties: {
      slotId: { type: 'string', minLength: 1 },
      localDate: dateSchema(),
      start: instantSchema(),
      end: instantSchema(),
    },
    required: ['slotId', 'localDate', 'start', 'end'],
    additionalProperties: false,
  };
}

function durationSchema(
  unit: DurationUnit | undefined,
  optionCodes: readonly (string | number)[] | undefined,
): WireRecord {
  const amounts = integerEnumOf(optionCodes);
  return {
    type: 'object',
    properties: {
      amount: {
        type: 'integer',
        minimum: 0,
        maximum: Number.MAX_SAFE_INTEGER,
        ...(amounts === undefined ? {} : { enum: amounts }),
      },
      unit: {
        type: 'string',
        const: unit ?? 'minutes',
      },
    },
    required: ['amount', 'unit'],
    additionalProperties: false,
  };
}

function addressSchema(): WireRecord {
  return {
    type: 'object',
    properties: {
      line1: { type: 'string', minLength: 1 },
      line2: { type: 'string', minLength: 1 },
      city: { type: 'string', minLength: 1 },
      region: { type: 'string', minLength: 1 },
      postalCode: { type: 'string', minLength: 1 },
      country: { type: 'string', pattern: COUNTRY_CODE_PATTERN.source },
    },
    required: ['line1', 'city', 'country'],
    additionalProperties: false,
  };
}

function coordinateSchema(): WireRecord {
  return {
    type: 'object',
    properties: {
      latitude: decimalSchema(),
      longitude: decimalSchema(),
      accuracy: decimalSchema(),
    },
    required: ['latitude', 'longitude'],
    additionalProperties: false,
  };
}

function mediaRefSchema(minBytes: number | undefined, maxBytes: number | undefined): WireRecord {
  const minimumBytes = isSafeNonNegativeInteger(minBytes) ? minBytes : 0;
  return {
    type: 'object',
    properties: {
      id: { type: 'string', pattern: IDENTIFIER_PATTERN.source },
      sha256: { type: 'string', pattern: SHA256_HEX_PATTERN.source },
      mime: { type: 'string', pattern: MIME_TYPE_PATTERN.source },
      byteSize: {
        type: 'integer',
        minimum: minimumBytes,
        maximum: isSafeNonNegativeInteger(maxBytes) ? maxBytes : Number.MAX_SAFE_INTEGER,
      },
      capturedAt: instantSchema(),
      geo: {
        type: 'object',
        properties: {
          lat: decimalSchema(),
          lon: decimalSchema(),
          accuracyM: decimalSchema(),
        },
        required: ['lat', 'lon', 'accuracyM'],
        additionalProperties: false,
      },
      source: { type: 'string', pattern: CODE_PATTERN.source },
      tags: {
        type: 'array',
        items: { type: 'string', minLength: 1 },
        uniqueItems: true,
      },
      status: { type: 'string', pattern: CODE_PATTERN.source },
    },
    required: ['id', 'sha256', 'mime', 'byteSize', 'tags', 'status'],
    additionalProperties: false,
  };
}

function signatureRefSchema(): WireRecord {
  return {
    type: 'object',
    properties: {
      id: { type: 'string', pattern: IDENTIFIER_PATTERN.source },
      mediaRefId: { type: 'string', pattern: IDENTIFIER_PATTERN.source },
      signerRole: { type: 'string', pattern: CODE_PATTERN.source },
      signedAt: instantSchema(),
      schemaVersion: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      coveredTargets: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            fieldId: { type: 'string', pattern: IDENTIFIER_PATTERN.source },
            rowKey: {
              oneOf: [
                { type: 'string', minLength: 1, not: { const: 'current' } },
                {
                  type: 'integer',
                  minimum: Number.MIN_SAFE_INTEGER,
                  maximum: Number.MAX_SAFE_INTEGER,
                },
              ],
            },
          },
          required: ['fieldId'],
          additionalProperties: false,
        },
      },
      dataHash: { type: 'string', pattern: SHA256_HEX_PATTERN.source },
      status: { type: 'string', pattern: CODE_PATTERN.source },
    },
    required: [
      'id',
      'mediaRefId',
      'signerRole',
      'signedAt',
      'schemaVersion',
      'coveredTargets',
      'dataHash',
      'status',
    ],
    additionalProperties: false,
  };
}

function projectItem(item: FieldItem, parent: CompiledField): WireRecord {
  const codes = closedOptionCodes(parent);
  switch (item.primitive) {
    case 'string': {
      const values = stringEnumOf(codes);
      return {
        type: 'string',
        ...(values === undefined ? {} : { enum: values }),
      };
    }
    case 'integer': {
      const values = integerEnumOf(codes);
      return {
        type: 'integer',
        minimum: Number.MIN_SAFE_INTEGER,
        maximum: Number.MAX_SAFE_INTEGER,
        ...(values === undefined ? {} : { enum: values }),
      };
    }
    case 'boolean':
      return { type: 'boolean' };
    case 'decimal':
      return decimalSchema();
    case 'money':
      return moneySchema(item.currency, item.scale);
    case 'date':
      return dateSchema();
    case 'time':
      return timeSchema();
    case 'instant':
      return instantSchema();
    case 'media_ref':
      return mediaRefSchema(parent.minBytes, parent.maxBytes);
    case 'quantity':
      return quantitySchema(item.units, item.scale);
    case 'duration':
      return durationSchema(item.unit, codes);
    default:
      return assertNever(item.primitive);
  }
}

function isStaticallyRequired(
  field: CompiledField,
  rules: RuleConstraints,
  enclosingArrayId: string | undefined,
): boolean {
  if (rules.conditionallyVisibleFields.has(field.fieldId)) return false;
  if (enclosingArrayId !== undefined) {
    const itemRequired = rules.staticRequiredItemFields.get(enclosingArrayId);
    if (itemRequired !== undefined && itemRequired.has(field.fieldId)) return true;
  }
  return rules.staticRequiredFields.has(field.fieldId);
}

interface EnclosingArray {
  readonly fieldId: string;
  readonly naturalKeyFieldId?: string;
}

/**
 * Wraps a field or scalar-item schema to admit `null`, which the runtime wire contract accepts
 * as the empty/cleared value for every Axiom primitive.
 */
function nullable(schema: WireRecord): WireRecord {
  return {
    anyOf: [schema, { type: 'null' }],
  };
}

function projectObjectFields(
  fields: readonly CompiledField[],
  rules: RuleConstraints,
  enclosingArray: EnclosingArray | undefined,
): WireRecord {
  const propertyEntries: [string, WireValue][] = [];
  const required: string[] = [];

  for (const field of fields) {
    propertyEntries.push([field.fieldId, nullable(projectField(field, rules))]);
    if (
      enclosingArray?.naturalKeyFieldId === field.fieldId ||
      isStaticallyRequired(field, rules, enclosingArray?.fieldId)
    ) {
      required.push(field.fieldId);
    }
  }

  return {
    type: 'object',
    properties: Object.fromEntries(propertyEntries),
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

function projectField(field: CompiledField, rules: RuleConstraints): WireRecord {
  switch (field.primitive) {
    case 'string': {
      const bounds = rules.stringLengthBounds.get(field.fieldId);
      const values = stringEnumOf(closedOptionCodes(field));
      return {
        type: 'string',
        ...(bounds?.minLength === undefined ? {} : { minLength: bounds.minLength }),
        ...(bounds?.maxLength === undefined ? {} : { maxLength: bounds.maxLength }),
        ...(values === undefined ? {} : { enum: values }),
      };
    }
    case 'boolean': {
      const values = booleanEnumOf(field);
      return {
        type: 'boolean',
        ...(values === undefined ? {} : { enum: values }),
      };
    }
    case 'integer': {
      const values = integerEnumOf(closedOptionCodes(field));
      return {
        type: 'integer',
        minimum: isSafeInteger(field.minimum) ? field.minimum : Number.MIN_SAFE_INTEGER,
        maximum: isSafeInteger(field.maximum) ? field.maximum : Number.MAX_SAFE_INTEGER,
        ...(values === undefined ? {} : { enum: values }),
      };
    }
    case 'decimal':
      return decimalSchema(field.maxScale);
    case 'money':
      return moneySchema(field.currency, field.scale);
    case 'date':
      return dateSchema();
    case 'time':
      return timeSchema();
    case 'instant':
      return instantSchema();
    case 'quantity':
      return quantitySchema(field.units, field.scale);
    case 'timeslot':
      return timeslotSchema();
    case 'duration':
      return durationSchema(field.unit, closedOptionCodes(field));
    case 'address':
      return addressSchema();
    case 'coordinate':
      return coordinateSchema();
    case 'media_ref':
      return mediaRefSchema(field.minBytes, field.maxBytes);
    case 'signature_ref':
      return signatureRefSchema();
    case 'record':
      return projectObjectFields(field.fields ?? [], rules, undefined);
    case 'array': {
      const enclosingArray: EnclosingArray = {
        fieldId: field.fieldId,
        ...(field.rowKey?.mode === 'natural' && field.rowKey.fieldId !== undefined
          ? { naturalKeyFieldId: field.rowKey.fieldId }
          : {}),
      };
      // Scalar and attachment array items admit `null` through `checkDeclaration`, whereas
      // record-array rows are always objects (whose individual member properties admit `null`).
      // Value-identity scalar/attachment arrays deliberately omit `uniqueItems` because the
      // runtime wire reader (`refuseDuplicateItems`) admits repeated `null` cleared entries while
      // JSON Schema `uniqueItems` would reject `[null, null]`.
      const itemsSchema: WireRecord =
        field.items !== undefined
          ? nullable(projectItem(field.items, field))
          : projectObjectFields(field.fields ?? [], rules, enclosingArray);
      return {
        type: 'array',
        items: itemsSchema,
        ...(isSafeNonNegativeInteger(field.minItems) ? { minItems: field.minItems } : {}),
        ...(isSafeNonNegativeInteger(field.maxItems) ? { maxItems: field.maxItems } : {}),
      };
    }
    default:
      return assertNever(field.primitive);
  }
}

/**
 * Projects a compiled Axiom schema into a deterministic JSON Schema Draft 2020-12 document
 * describing the structural wire shape plus static authoring constraints for a complete,
 * non-withheld submission.
 *
 * Every field property and scalar/attachment array item admits `null` as its cleared wire value
 * via `anyOf: [schema, { type: 'null' }]`, matching the runtime wire contract (`toWireValue` and
 * submission export); record-array rows remain non-null objects whose member properties each admit
 * `null`. Integer wire sites default `minimum`/`maximum` to `Number.MIN_SAFE_INTEGER` and
 * `Number.MAX_SAFE_INTEGER` unless a tighter bound is declared. Value-identity scalar/attachment
 * arrays omit `uniqueItems` because Axiom's wire reader permits repeated `null` cleared entries
 * while JSON Schema `uniqueItems` rejects them (`media_ref.tags` keeps `uniqueItems: true` because
 * its elements are non-null strings).
 *
 * In addition to structural wire types, the projection includes static authoring constraints:
 * statically required fields (unconditional `required` without conditional visibility, plus
 * natural row keys), closed option domains (`enum`), decimal `maxScale` patterns, and static
 * bounds (`minLength`/`maxLength`, integer-only `minimum`/`maximum`, `minItems`/`maxItems`,
 * `minBytes`/`maxBytes`). Because the runtime wire reader and `tryExportSubmission` admit drafts
 * and rule-violating values, this projected document is not a permissive export validator:
 * partial/draft exports, unanswered fields, fields withheld or omitted by access controls,
 * redaction, `writableOnly`, an undetermined sole `compute`, or visibility rules, and
 * rule-violating drafts remain valid runtime exports that can fail these static constraints.
 *
 * The following checks remain runtime evaluator concerns and are not enforced by this projection:
 * dynamic rules (`requiredWhen`, `visibleWhen`, cross-field validations, and host/field option
 * sources), non-integer value bounds (`minimum`/`maximum` on `decimal`, `money`, `quantity`,
 * `date`, `time`, and `instant` fields), `media_ref.accept` filters, `signature_ref.covers`
 * target checks, calendar date validity when Draft 2020-12 `format` assertion is disabled (the
 * projected `date` pattern checks `YYYY-MM-DD` syntax only), non-null duplicate detection on
 * value-identity arrays, and intra-value invariants Draft 2020-12 does not express (timeslot
 * endpoint ordering and coordinate range bounds).
 */
export function projectJsonSchema(compiled: CompiledSchema): WireRecord {
  const rules = indexRuleConstraints(compiled);
  const body = projectObjectFields(compiled.fields, rules, undefined);
  return {
    $schema: JSON_SCHEMA_DRAFT_2020_12,
    ...body,
  };
}
