/**
 * One table-driven proof over the wire primitives and the controls the compiler admits for each.
 *
 * The matrix is derived from the registries, never restated:
 *
 * - the primitive vocabulary is the key set of `CONTROLS_BY_PRIMITIVE`, which is typed
 *   `Record<Primitive, …>` so a primitive added to the runtime union cannot be missing from the
 *   matrix without failing typecheck, and a control added to a primitive's row adds cases here;
 * - each case's declaration extras (money currency and scale, quantity units, duration unit,
 *   array items and row key, record members, signature coverage) are stated in the document
 *   rather than guessed;
 * - a primitive that admits no control (`record`) is exercised through a case derived from the
 *   registry's empty row, so it is not silently dropped.
 *
 * The first case asserts the generated primitive set and pair set equal the registry's own, so a
 * narrowing of this file fails before any behaviour is asserted. Every value goes through the
 * public doors: `compile` reads the document, `evaluateSubmission` admits the record and
 * `exportSubmission` projects it. The suite is in memory only: no files, no network, no clock.
 */
import { describe, expect, it } from 'vitest';
import {
  CHOOSER_CONTROLS,
  CONTROLS_BY_PRIMITIVE,
  OPTION_BOUND_CONTROLS,
  compile,
} from '@azx-pbc/axiom-compiler';
import { evaluateSubmission, exportSubmission } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  Control,
  Primitive,
  SubmissionEvaluation,
  SubmissionTrust,
  WireValue,
} from '@azx-pbc/axiom-runtime';

const VALUE_FIELD = 'f_value';
const TARGET_FIELD = 'f_target';
const PRESENCE_CHECK_RULE_ID = 'r_presence_check';
const MESSAGE_KEY = 'msg.one';
const VALUE_PATH = `$.values.${VALUE_FIELD}`;

/**
 * The one bounded hint `MODEL-3.1.4` declares. The compiler's `BOUNDED_CONTROLS` set is not on
 * its public door, so the declaration states the bounds this hint requires; a control added to
 * that set would fail its valid-value case here until its declaration extras are stated.
 */
const BOUNDED_CONTROL: Control = 'slider';

/** The one locale and one message every fixture document declares. */
const MESSAGES = { [MESSAGE_KEY]: { en: 'One.' } } as const;

/** The stance the matrix cases state when a body value is not a client claim. */
const TRUSTED_HOST: SubmissionTrust = {
  kind: 'trusted-host',
  reason: 'the fixture body was authorised before this call',
};

/** Whether a runtime primitive name is a key of the compiler's control matrix. */
function isPrimitiveName(value: string): value is Primitive {
  return Object.hasOwn(CONTROLS_BY_PRIMITIVE, value);
}

/** One edge value and the refusal the wire boundary states for it. */
interface EdgeCase {
  readonly label: string;
  readonly value: unknown;
  readonly code: string;
  readonly path: string;
  readonly detail: string;
}

/** The facts this file states per primitive: one honest valid value and its edge values. */
interface PrimitiveCase {
  readonly valid: WireValue;
  readonly edges: readonly EdgeCase[];
}

const at = (member: string): string => `${VALUE_PATH}.${member}`;

/**
 * The edge values every primitive has, with the refusal each earns.
 *
 * A refusal here is the wire boundary's own answer: `ENGINE_ERROR` at the concrete value path.
 * The detail is asserted too, so a case cannot pass because a different refusal happened to sit
 * at the same path.
 */
const PRIMITIVE_CASES = {
  string: {
    valid: 'a',
    edges: [
      {
        label: 'a wrong wire shape',
        value: 42,
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'string value must be text',
      },
    ],
  },
  boolean: {
    valid: true,
    edges: [
      {
        label: 'a wrong wire shape',
        value: 'true',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'boolean value must be true or false',
      },
    ],
  },
  integer: {
    valid: 42,
    edges: [
      {
        label: 'a wrong wire shape',
        value: '42',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'integer value must be a safe integer',
      },
      {
        label: 'an out-of-range integer',
        value: 2 ** 53,
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'restricted JSON refuses an unsafe integer',
      },
      {
        label: 'a fractional number',
        value: 1.5,
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail:
          'restricted JSON refuses a non-integer number — carry a decimal as a string, such as "1.5"',
      },
    ],
  },
  decimal: {
    valid: '1.5',
    edges: [
      {
        label: 'a non-canonical trailing zero',
        value: '1.50',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'not canonical decimal text',
      },
      {
        label: 'a non-canonical leading zero',
        value: '01.5',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'not canonical decimal text',
      },
      {
        label: 'a negative zero',
        value: '-0',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'not canonical decimal text',
      },
      {
        label: 'a float wire shape',
        value: 1.5,
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail:
          'restricted JSON refuses a non-integer number — carry a decimal as a string, such as "1.5"',
      },
    ],
  },
  money: {
    valid: { minor: '1050', currency: 'AUD', scale: 2 },
    edges: [
      {
        label: 'a wrong currency',
        value: { minor: '1050', currency: 'USD', scale: 2 },
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'money currency USD disagrees with the declared AUD',
      },
      {
        label: 'a wrong scale',
        value: { minor: '1050', currency: 'AUD', scale: 3 },
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'money scale 3 disagrees with the declared 2',
      },
      {
        label: 'a wrong wire shape',
        value: '10.50',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'money must be an object',
      },
      {
        label: 'a non-canonical minor',
        value: { minor: '01050', currency: 'AUD', scale: 2 },
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'money minor must be a canonical integer string',
      },
    ],
  },
  quantity: {
    valid: { value: '5', unit: 'kg' },
    edges: [
      {
        label: 'a wrong unit',
        value: { value: '5', unit: 'lb' },
        code: 'ENGINE_ERROR',
        path: at('unit'),
        detail: 'quantity unit lb is not one of the declared units kg',
      },
      {
        label: 'a scale above the declaration',
        value: { value: '5.5', unit: 'kg' },
        code: 'ENGINE_ERROR',
        path: at('value'),
        detail: 'quantity value has 1 fractional digits; the declaration admits at most 0',
      },
      {
        label: 'a non-canonical value',
        value: { value: '05', unit: 'kg' },
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'not canonical decimal text',
      },
      {
        label: 'a wrong wire shape',
        value: '5 kg',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'quantity must be an object',
      },
    ],
  },
  duration: {
    valid: { amount: 30, unit: 'minutes' },
    edges: [
      {
        label: 'a wrong unit',
        value: { amount: 30, unit: 'hours' },
        code: 'ENGINE_ERROR',
        path: at('unit'),
        detail:
          'duration unit hours disagrees with the declared minutes; v1 defines no unit conversion',
      },
      {
        label: 'a fractional amount',
        value: { amount: 1.5, unit: 'minutes' },
        code: 'ENGINE_ERROR',
        path: at('amount'),
        detail:
          'restricted JSON refuses a non-integer number — carry a decimal as a string, such as "1.5"',
      },
      {
        label: 'an unknown unit',
        value: { amount: 30, unit: 'days' },
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'duration unit must be minutes, hours or seconds',
      },
    ],
  },
  address: {
    // A partial geocoder reply may omit the optional postal code, `MODEL-2.1.25`.
    valid: { line1: '1 Main St', city: 'Springfield', country: 'AU' },
    edges: [
      {
        label: 'an unclosed member',
        value: {
          line1: '1 Main St',
          city: 'Springfield',
          postalCode: '12345',
          country: 'AU',
          extra: 'x',
        },
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'undeclared member "extra"',
      },
      {
        label: 'a lower-case country',
        value: { line1: '1 Main St', city: 'Springfield', postalCode: '12345', country: 'au' },
        code: 'ENGINE_ERROR',
        path: at('country'),
        detail: 'address.country must be an upper-case ISO alpha-2 code',
      },
      {
        label: 'an empty line',
        value: { line1: '', city: 'Springfield', postalCode: '12345', country: 'AU' },
        code: 'ENGINE_ERROR',
        path: at('line1'),
        detail: 'address.line1 must not be empty',
      },
    ],
  },
  coordinate: {
    valid: { latitude: '-33.86', longitude: '151.21' },
    edges: [
      {
        label: 'a latitude above the range',
        value: { latitude: '91', longitude: '151.21' },
        code: 'ENGINE_ERROR',
        path: at('latitude'),
        detail: 'coordinate.latitude must be at most 90',
      },
      {
        label: 'a longitude above the range',
        value: { latitude: '-33.86', longitude: '181' },
        code: 'ENGINE_ERROR',
        path: at('longitude'),
        detail: 'coordinate.longitude must be at most 180',
      },
      {
        label: 'a non-canonical latitude',
        value: { latitude: '-33.860', longitude: '151.21' },
        code: 'ENGINE_ERROR',
        path: at('latitude'),
        detail: 'not canonical decimal text',
      },
      {
        label: 'a negative accuracy',
        value: { latitude: '-33.86', longitude: '151.21', accuracy: '-1' },
        code: 'ENGINE_ERROR',
        path: at('accuracy'),
        detail: 'coordinate.accuracy must be at least 0',
      },
    ],
  },
  date: {
    valid: '2026-02-28',
    edges: [
      {
        label: 'a non-canonical date',
        value: '2026-2-28',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'not a plain date',
      },
      {
        label: 'an impossible civil date',
        value: '2026-02-30',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'not a civil date: the day is outside the calendar',
      },
      {
        label: 'a wrong wire shape',
        value: 20260228,
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'date value must be text',
      },
    ],
  },
  instant: {
    valid: '2026-02-28T12:34:56.000Z',
    edges: [
      {
        label: 'an instant without milliseconds',
        value: '2026-02-28T12:34:56Z',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'instant must be YYYY-MM-DDTHH:mm:ss.sssZ',
      },
      {
        label: 'an instant with a zone offset',
        value: '2026-02-28T12:34:56.000+10:00',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'instant must be YYYY-MM-DDTHH:mm:ss.sssZ',
      },
    ],
  },
  time: {
    valid: '09:30',
    edges: [
      {
        label: 'a non-canonical time with seconds',
        value: '09:30:00',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'time "09:30:00" is not canonical; write "09:30"',
      },
      {
        label: 'a non-canonical hour',
        value: '9:30',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'time must be a 24-hour local time of day spelled HH:MM or HH:MM:SS; "9:30" is not',
      },
    ],
  },
  media_ref: {
    valid: {
      id: 'm_1',
      sha256: 'a'.repeat(64),
      mime: 'image/png',
      byteSize: 1024,
      tags: [],
      status: 'READY',
    },
    edges: [
      {
        label: 'a malformed sha256',
        value: {
          id: 'm_1',
          sha256: 'zz',
          mime: 'image/png',
          byteSize: 1024,
          tags: [],
          status: 'READY',
        },
        code: 'ENGINE_ERROR',
        path: at('sha256'),
        detail: 'sha256 must be lower-case hex',
      },
      {
        label: 'a malformed mime',
        value: {
          id: 'm_1',
          sha256: 'a'.repeat(64),
          mime: 'PNG',
          byteSize: 1024,
          tags: [],
          status: 'READY',
        },
        code: 'ENGINE_ERROR',
        path: at('mime'),
        detail: 'mime must be a media type',
      },
      {
        label: 'a negative byteSize',
        value: {
          id: 'm_1',
          sha256: 'a'.repeat(64),
          mime: 'image/png',
          byteSize: -1,
          tags: [],
          status: 'READY',
        },
        code: 'ENGINE_ERROR',
        path: at('byteSize'),
        detail: 'byteSize must be a non-negative integer',
      },
      {
        label: 'an unclosed media member',
        value: {
          id: 'm_1',
          sha256: 'a'.repeat(64),
          mime: 'image/png',
          byteSize: 1024,
          tags: [],
          status: 'READY',
          extra: 'x',
        },
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'undeclared member "extra"',
      },
    ],
  },
  signature_ref: {
    valid: {
      id: 's_1',
      mediaRefId: 'm_1',
      signerRole: 'APPLICANT',
      signedAt: '2026-02-28T12:34:56.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: TARGET_FIELD }],
      dataHash: 'a'.repeat(64),
      status: 'SIGNED',
    },
    edges: [
      {
        label: 'a malformed dataHash',
        value: {
          id: 's_1',
          mediaRefId: 'm_1',
          signerRole: 'APPLICANT',
          signedAt: '2026-02-28T12:34:56.000Z',
          schemaVersion: 1,
          coveredTargets: [{ fieldId: TARGET_FIELD }],
          dataHash: 'zz',
          status: 'SIGNED',
        },
        code: 'ENGINE_ERROR',
        path: at('dataHash'),
        detail: 'dataHash must be lower-case hex',
      },
      {
        label: 'empty coverage',
        value: {
          id: 's_1',
          mediaRefId: 'm_1',
          signerRole: 'APPLICANT',
          signedAt: '2026-02-28T12:34:56.000Z',
          schemaVersion: 1,
          coveredTargets: [],
          dataHash: 'a'.repeat(64),
          status: 'SIGNED',
        },
        code: 'ENGINE_ERROR',
        path: at('coveredTargets'),
        detail: 'a signature must cover at least one target',
      },
      {
        label: 'an unclosed signature member',
        value: {
          id: 's_1',
          mediaRefId: 'm_1',
          signerRole: 'APPLICANT',
          signedAt: '2026-02-28T12:34:56.000Z',
          schemaVersion: 1,
          coveredTargets: [{ fieldId: TARGET_FIELD }],
          dataHash: 'a'.repeat(64),
          status: 'SIGNED',
          extra: 'x',
        },
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'undeclared member "extra"',
      },
    ],
  },
  timeslot: {
    valid: {
      slotId: 'slot_1',
      localDate: '2026-02-28',
      start: '2026-02-28T09:00:00.000Z',
      end: '2026-02-28T10:00:00.000Z',
    },
    edges: [
      {
        label: 'a start that is not before the end',
        value: {
          slotId: 'slot_1',
          localDate: '2026-02-28',
          start: '2026-02-28T10:00:00.000Z',
          end: '2026-02-28T09:00:00.000Z',
        },
        code: 'ENGINE_ERROR',
        path: at('start'),
        detail: 'timeslot.start must be before timeslot.end',
      },
      {
        label: 'a non-canonical instant member',
        value: {
          slotId: 'slot_1',
          localDate: '2026-02-28',
          start: '2026-02-28T09:00:00Z',
          end: '2026-02-28T10:00:00.000Z',
        },
        code: 'ENGINE_ERROR',
        path: at('start'),
        detail: 'instant must be YYYY-MM-DDTHH:mm:ss.sssZ',
      },
      {
        label: 'an empty slotId',
        value: {
          slotId: '',
          localDate: '2026-02-28',
          start: '2026-02-28T09:00:00.000Z',
          end: '2026-02-28T10:00:00.000Z',
        },
        code: 'ENGINE_ERROR',
        path: at('slotId'),
        detail: 'timeslot.slotId must not be empty',
      },
    ],
  },
  record: {
    valid: { f_member: 'x' },
    edges: [
      {
        label: 'an unclosed record member',
        value: { f_member: 'x', f_extra: 'y' },
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'undeclared member "f_extra"',
      },
      {
        label: 'a member of the wrong domain',
        value: { f_member: 42 },
        code: 'ENGINE_ERROR',
        path: at('f_member'),
        detail: 'string value must be text',
      },
      {
        label: 'a wrong wire shape',
        value: 'x',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'record must be an object',
      },
    ],
  },
  array: {
    valid: [1, 2],
    edges: [
      {
        label: 'an array of the wrong item',
        value: ['a'],
        code: 'ENGINE_ERROR',
        path: `${VALUE_PATH}[0]`,
        detail: 'integer value must be a safe integer',
      },
      {
        label: 'a wrong wire shape',
        value: 'a',
        code: 'ENGINE_ERROR',
        path: VALUE_PATH,
        detail: 'array value must be a list',
      },
    ],
  },
} satisfies Record<Primitive, PrimitiveCase>;

/** The runtime primitive names the compiler's matrix states. */
const REGISTRY_PRIMITIVES: readonly Primitive[] =
  Object.keys(CONTROLS_BY_PRIMITIVE).filter(isPrimitiveName);

/** Every control pair the registry states, in registry order. */
interface PairCase {
  readonly primitive: Primitive;
  readonly control: Control;
}

const PAIR_CASES: readonly PairCase[] = REGISTRY_PRIMITIVES.flatMap((primitive) =>
  CONTROLS_BY_PRIMITIVE[primitive].map((control) => ({ primitive, control })),
);

/** A pair, or a primitive whose registry row is empty, with a name for the case title. */
interface ExerciseCase {
  readonly primitive: Primitive;
  readonly control: Control | undefined;
  readonly label: string;
}

const EXERCISE_CASES: readonly ExerciseCase[] = [
  ...PAIR_CASES.map(({ primitive, control }) => ({
    primitive,
    control,
    label: `${primitive}/${control}`,
  })),
  ...REGISTRY_PRIMITIVES.filter((primitive) => CONTROLS_BY_PRIMITIVE[primitive].length === 0).map(
    (primitive) => ({ primitive, control: undefined, label: `${primitive} (no control)` }),
  ),
];

/** The option codes a chooser offers for one primitive; each is a valid value of the domain. */
function optionCodes(primitive: Primitive): readonly (string | number)[] {
  switch (primitive) {
    case 'string':
      return ['a', 'b'];
    case 'boolean':
      return ['true', 'false'];
    case 'integer':
      return [1, 2];
    case 'duration':
      return [15, 30];
    default:
      return [];
  }
}

/**
 * The declaration extras one field needs to be a valid document.
 *
 * Money states its currency and scale, quantity its unit domain, duration its unit, array its
 * item declaration and identity, record its members, and a signature the coverage it binds. A
 * chooser states the domain its control exists to collect, a slider the bounds and message keys
 * its two generated rules require. Nothing here guesses: each member is one the metaschema
 * requires for that shape.
 */
function declarationFor(
  primitive: Primitive,
  control: Control | undefined,
): Record<string, unknown> {
  const declaration: Record<string, unknown> = {
    fieldId: VALUE_FIELD,
    primitive,
    ...(control === undefined ? {} : { control }),
  };
  if (
    control !== undefined &&
    (CHOOSER_CONTROLS.has(control) || OPTION_BOUND_CONTROLS.has(control))
  ) {
    declaration['options'] = optionCodes(primitive).map((code) => ({
      code,
      labelKey: MESSAGE_KEY,
    }));
  }
  if (control === BOUNDED_CONTROL) {
    declaration['minimum'] = primitive === 'integer' ? 0 : '0';
    declaration['maximum'] = primitive === 'integer' ? 100 : '100';
    declaration['minimumMessageKey'] = MESSAGE_KEY;
    declaration['maximumMessageKey'] = MESSAGE_KEY;
  }
  switch (primitive) {
    case 'money':
      declaration['currency'] = 'AUD';
      declaration['scale'] = 2;
      break;
    case 'quantity':
      declaration['units'] = ['kg'];
      declaration['scale'] = 0;
      break;
    case 'duration':
      declaration['unit'] = 'minutes';
      break;
    case 'record':
      declaration['fields'] = [{ fieldId: 'f_member', primitive: 'string', control: 'text' }];
      break;
    case 'array':
      declaration['items'] = { primitive: 'integer' };
      declaration['rowKey'] = { mode: 'assigned' };
      break;
    case 'signature_ref':
      declaration['covers'] = [TARGET_FIELD];
      break;
    default:
      break;
  }
  return declaration;
}

/** The fields one fixture declares: the value field, plus a signature's covered target. */
function fieldsFor(
  primitive: Primitive,
  control: Control | undefined,
  fieldExtra: Readonly<Record<string, unknown>> = {},
): readonly Record<string, unknown>[] {
  const fields = [{ ...declarationFor(primitive, control), ...fieldExtra }];
  if (primitive === 'signature_ref') {
    fields.push({ fieldId: TARGET_FIELD, primitive: 'string', control: 'text' });
  }
  return fields;
}

/** The validation rule that reads an absent value, so its undetermined result is observable. */
function presenceCheckRule(): Record<string, unknown> {
  return {
    ruleId: PRESENCE_CHECK_RULE_ID,
    kind: 'validate',
    scope: 'field',
    fieldId: VALUE_FIELD,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: MESSAGE_KEY,
    expr: `${VALUE_FIELD} == ${VALUE_FIELD}`,
  };
}

type FixtureMode = 'valid' | 'required' | 'optional';

/**
 * One minimal document: one field, one locale, one message, and only the rule a mode needs.
 *
 * `required` states the unconditional requirement and one validation rule that reads the value, so
 * an absent value is both a decided `required` blocker and an `UNKNOWN` rule result. `optional`
 * states no requirement and no rule, which is what makes absence admissible.
 */
function documentFor(
  primitive: Primitive,
  control: Control | undefined,
  mode: FixtureMode,
): Record<string, unknown> {
  return {
    schemaId: 's_primitive_matrix',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: fieldsFor(primitive, control, mode === 'required' ? { required: true } : {}),
    messages: MESSAGES,
    rules: mode === 'required' ? [presenceCheckRule()] : [],
  };
}

const SCHEMA_CACHE = new Map<string, CompiledSchema>();

/** The compiled fixture for one primitive, control and mode, compiled once in memory. */
function schemaFor(
  primitive: Primitive,
  control: Control | undefined,
  mode: FixtureMode,
): CompiledSchema {
  const key = `${primitive}|${control ?? ''}|${mode}`;
  const cached = SCHEMA_CACHE.get(key);
  if (cached !== undefined) return cached;
  const result = compile(JSON.stringify(documentFor(primitive, control, mode)));
  if (!result.ok) {
    throw new Error(
      `${key} did not compile: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
        .join('; ')}`,
    );
  }
  SCHEMA_CACHE.set(key, result.schema);
  return result.schema;
}

/** The body one value is submitted in; a signature carries the target it binds. */
function valuesFor(primitive: Primitive, value: unknown): Record<string, unknown> {
  return primitive === 'signature_ref'
    ? { [VALUE_FIELD]: value, [TARGET_FIELD]: 'signed text' }
    : { [VALUE_FIELD]: value };
}

/** One valid value for a pair: an integer chooser states a code its option domain offers. */
function validValueFor(primitive: Primitive, control: Control | undefined): WireValue {
  if (
    primitive === 'integer' &&
    control !== undefined &&
    (CHOOSER_CONTROLS.has(control) || OPTION_BOUND_CONTROLS.has(control))
  ) {
    return 2;
  }
  return PRIMITIVE_CASES[primitive].valid;
}

/** The admission answer for one body under one stance. */
function submit(
  schema: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  trust: SubmissionTrust = TRUSTED_HOST,
): SubmissionEvaluation {
  return evaluateSubmission(schema, { values }, {}, {}, trust);
}

/** The exact refusal facts one case observed, failing when the door accepted the body. */
function refusalOf(outcome: SubmissionEvaluation): {
  readonly code: string;
  readonly path: string;
  readonly detail: string;
} {
  if (outcome.outcome === 'evaluated')
    throw new Error('expected the submission door to refuse the body');
  return { code: outcome.refusal.code, path: outcome.refusal.path, detail: outcome.refusal.detail };
}

describe('the primitive/control matrix', () => {
  it.each(REGISTRY_PRIMITIVES.filter((primitive) => primitive !== 'string'))(
    'refuses the string-only barcode control on %s',
    (primitive) => {
      // Prove the declaration itself is valid with its own first admitted control. Otherwise a
      // malformed fixture could make the barcode refusal pass for an unrelated reason.
      const baseline = compile(
        JSON.stringify(documentFor(primitive, CONTROLS_BY_PRIMITIVE[primitive][0], 'valid')),
      );
      if (!baseline.ok) {
        throw new Error(
          `${primitive} baseline did not compile: ${JSON.stringify(baseline.diagnostics)}`,
        );
      }

      const source = documentFor(primitive, 'barcode', 'valid');
      if (primitive === 'signature_ref') {
        // Coverage is legal only on signature_capture. Remove it so this case reaches the
        // control pairing rather than being refused early for an unrelated `covers` member.
        const fields = fieldsFor(primitive, 'barcode');
        const first = fields[0];
        if (first === undefined) throw new Error('the signature fixture has no field');
        const { covers: _coverage, ...withoutCoverage } = first;
        source['fields'] = [withoutCoverage, ...fields.slice(1)];
      }
      const result = compile(JSON.stringify(source));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          code: primitive === 'record' ? 'SCHEMA_INVALID' : 'INVALID_CONTROL',
        }),
      );
    },
  );

  it('generates exactly the registry’s primitives and control pairs', () => {
    // A primitive added to `Primitive` fails `satisfies Record<Primitive, PrimitiveCase>` at
    // typecheck; a primitive added to the registry without a case fails here at runtime.
    expect([...Object.keys(PRIMITIVE_CASES)].sort()).toEqual([...REGISTRY_PRIMITIVES].sort());

    const registryPairs = REGISTRY_PRIMITIVES.flatMap((primitive) =>
      CONTROLS_BY_PRIMITIVE[primitive].map((control) => `${primitive}/${control}`),
    );
    expect(PAIR_CASES.map(({ primitive, control }) => `${primitive}/${control}`).sort()).toEqual(
      [...registryPairs].sort(),
    );

    // Every primitive, including one whose row is empty, has at least one exercised case.
    expect([...new Set(EXERCISE_CASES.map(({ primitive }) => primitive))].sort()).toEqual(
      [...REGISTRY_PRIMITIVES].sort(),
    );
  });
});

describe('a valid value round-trips through the public doors', () => {
  it.each(
    EXERCISE_CASES.filter(({ primitive }) => primitive !== 'signature_ref').map((exercise) => ({
      ...exercise,
      title: `${exercise.label} accepts a valid value and projects it unchanged`,
    })),
  )('$title', ({ primitive, control }) => {
    const schema = schemaFor(primitive, control, 'valid');
    const values = valuesFor(primitive, validValueFor(primitive, control));

    const outcome = submit(schema, values);

    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.report.status).toBe('PASS');
    expect(outcome.report.diagnostics).toEqual([]);
    expect(outcome.readiness.verdict).toBe('SUBMIT');
    // The value the writer sent is the value the projection would store, byte for byte.
    expect(exportSubmission(schema, { values })).toEqual(values);
  });

  it('signature_ref/signature_capture is system-origin: a client body is refused and a trusted host round-trips it', () => {
    const schema = schemaFor('signature_ref', 'signature_capture', 'valid');
    const values = valuesFor('signature_ref', PRIMITIVE_CASES.signature_ref.valid);

    // A `signature_ref` is never a user write, so the unstated stance refuses the body blob.
    expect(refusalOf(submit(schema, values, { kind: 'unstated' }))).toEqual({
      code: 'ACCESS_DENIED',
      path: VALUE_PATH,
      detail:
        "a user write to f_value was refused with ACCESS_DENIED; only the host's system-origin capture may record a signature",
    });

    // The host that captured the signature states that stance, and the wire value round-trips.
    const accepted = submit(schema, values);
    expect(accepted.outcome).toBe('evaluated');
    if (accepted.outcome === 'refused') return;
    expect(accepted.report.status).toBe('PASS');
    expect(accepted.readiness.verdict).toBe('SUBMIT');
    expect(exportSubmission(schema, { values })).toEqual(values);
  });
});

describe('an edge value is refused with its exact code and path', () => {
  it.each(
    EXERCISE_CASES.flatMap((exercise) =>
      PRIMITIVE_CASES[exercise.primitive].edges.map((edge) => ({
        ...exercise,
        edge,
        title: `${exercise.label} refuses ${edge.label} at ${edge.path}`,
      })),
    ),
  )('$title', ({ primitive, control, edge }) => {
    const schema = schemaFor(primitive, control, 'valid');

    const refusal = refusalOf(submit(schema, valuesFor(primitive, edge.value)));

    expect(refusal).toEqual({ code: edge.code, path: edge.path, detail: edge.detail });
  });
});

describe('an absent value', () => {
  it.each(
    EXERCISE_CASES.map((exercise) => ({
      ...exercise,
      title: `${exercise.label} reads an absent required value as UNKNOWN and blocks admission`,
    })),
  )('$title', ({ primitive, control }) => {
    const schema = schemaFor(primitive, control, 'required');

    const outcome = submit(schema, {});

    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    // The validation rule reads the value the record does not carry, so its result is undetermined.
    expect(outcome.report.status).toBe('UNKNOWN');
    const presenceCheck = outcome.report.rules.find(
      (rule) => rule.ruleId === PRESENCE_CHECK_RULE_ID,
    );
    expect(presenceCheck?.status).toBe('UNKNOWN');
    // The requirement is a decided, blocking fact rather than an undetermined rule result.
    expect(outcome.readiness.verdict).toBe('BLOCKED');
    expect(outcome.readiness.blockers).toContainEqual(
      expect.objectContaining({ kind: 'required', fieldId: VALUE_FIELD }),
    );
  });

  it.each(
    EXERCISE_CASES.map((exercise) => ({
      ...exercise,
      title: `${exercise.label} accepts an absent optional value without refusal`,
    })),
  )('$title', ({ primitive, control }) => {
    const schema = schemaFor(primitive, control, 'optional');

    const outcome = submit(schema, {});

    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.report.status).toBe('PASS');
    expect(outcome.report.diagnostics).toEqual([]);
    expect(outcome.readiness.verdict).toBe('SUBMIT');
    // Absence is left absent: the door does not invent the empty value of the domain.
    expect(Object.hasOwn(outcome.input.values, VALUE_FIELD)).toBe(false);
  });
});

describe('the timeslot option domain', () => {
  it('timeslot/timeslot reports a slot the host domain does not offer as an invalidOption blocker', () => {
    // The wire shape carries no option domain, so an unknown slot is a readiness fact the
    // host's loaded domain answers rather than a wire refusal. Both slots are canonical; only
    // the offered one is in the domain.
    const offered = {
      slotId: 'slot_1',
      localDate: '2026-02-28',
      start: '2026-02-28T09:00:00.000Z',
      end: '2026-02-28T10:00:00.000Z',
    };
    const unknown = {
      slotId: 'slot_9',
      localDate: '2026-02-28',
      start: '2026-02-28T11:00:00.000Z',
      end: '2026-02-28T12:00:00.000Z',
    };
    const result = compile(
      JSON.stringify({
        ...documentFor('timeslot', 'timeslot', 'valid'),
        fields: fieldsFor('timeslot', 'timeslot', {
          optionSource: { kind: 'host', sourceId: 's_slots' },
        }),
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const outcome = evaluateSubmission(
      result.schema,
      { values: { [VALUE_FIELD]: unknown } },
      {},
      {},
      TRUSTED_HOST,
      { optionDomains: new Map([[VALUE_FIELD, [{ value: offered, labelKey: MESSAGE_KEY }]]]) },
    );

    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.report.status).toBe('PASS');
    expect(outcome.readiness.verdict).toBe('BLOCKED');
    expect(outcome.readiness.blockers).toContainEqual(
      expect.objectContaining({ kind: 'invalidOption', fieldId: VALUE_FIELD, value: unknown }),
    );
  });
});
