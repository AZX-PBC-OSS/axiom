import { CURRENCY_CODE_PATTERN, CONTROLS } from '@azx-pbc/axiom-runtime';
import type { OptionSource } from '@azx-pbc/axiom-runtime';
import { fieldRequiresControl, fieldsControls } from '../../schema/palette.js';
import type {
  AddFieldSpec,
  AddOptionSpec,
  AddRecordArraySpec,
  EditFieldSpec,
  FieldDeclarationSpec,
  FieldPrimitiveSpec,
  MemberFieldSpec,
  MemberSpec,
} from './shapes.js';
import type { ParseDraft } from './readers.js';
import { readTestCaseList } from './rule.js';
import {
  MAX_MEMBER_NESTING,
  admitsOptions,
  describe,
  fail,
  hasDefinedOwn,
  onlyMembers,
  readAnnotations,
  readBoolean,
  readBound,
  readChoice,
  readControl,
  readEditable,
  readIdentifier,
  readIdentifierList,
  readInteger,
  readLiteral,
  readMessageKey,
  readOptionalChoice,
  readOptionalDurationUnit,
  readOptionalInteger,
  readOptionalLiteral,
  readOptionalText,
  readPath,
  readPositiveInteger,
  readRecord,
  readRowKey,
  readText,
  readTextList,
  readUnitList,
  isCanonicalInteger,
  ITEM_PRIMITIVES,
  ON_HIDE_POLICIES,
} from './readers.js';
import type { ScalarPrimitive } from '../../schema/document.js';
import { boundedRefusalLabel } from '../refusals.js';

/** The field primitives a declaration states, in the metaschema's own vocabulary. */
export const FIELD_PRIMITIVES: readonly (ScalarPrimitive | 'array' | 'record')[] = [
  'string',
  'boolean',
  'integer',
  'decimal',
  'money',
  'quantity',
  'duration',
  'date',
  'instant',
  'time',
  'media_ref',
  'signature_ref',
  'timeslot',
  'address',
  'coordinate',
  'array',
  'record',
];

/** One option source, `schema.v1.json` `optionSource`. */
function readOptionSource(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  path: string,
): OptionSource | undefined {
  if (!hasDefinedOwn(record, 'optionSource')) return undefined;
  const source = readRecord(
    draftIn,
    record['optionSource'],
    `${path}.optionSource`,
    '`optionSource`',
  );
  if (source === undefined) return undefined;
  const kind = readText(draftIn, source, 'kind', `${path}.optionSource`);
  if (kind === 'host') {
    onlyMembers(draftIn, source, ['kind', 'sourceId', 'dependsOn'], `${path}.optionSource`);
    const sourceId = readIdentifier(draftIn, source, 'sourceId', `${path}.optionSource`);
    const dependsOn = hasDefinedOwn(source, 'dependsOn')
      ? readIdentifierList(
          draftIn,
          source['dependsOn'],
          `${path}.optionSource.dependsOn`,
          '`dependsOn`',
        )
      : undefined;
    if (sourceId === undefined || draftIn.refusal !== undefined) return undefined;
    return { kind, sourceId, ...(dependsOn === undefined ? {} : { dependsOn }) };
  }
  if (kind === 'field') {
    onlyMembers(draftIn, source, ['kind', 'fieldId'], `${path}.optionSource`);
    const fieldId = readIdentifier(draftIn, source, 'fieldId', `${path}.optionSource`);
    if (fieldId === undefined) return undefined;
    return { kind, fieldId };
  }
  return fail(
    draftIn,
    `${path}.optionSource.kind`,
    `\`kind\` is \`host\` or \`field\`; received ${describe(kind)}`,
  );
}

export function readFieldSpec(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
  depth: number,
): AddFieldSpec | undefined {
  const spec = readRecord(draftIn, value, path, 'a field');
  if (spec === undefined) return undefined;
  onlyMembers(
    draftIn,
    spec,
    [
      'fieldId',
      'label',
      'primitive',
      'control',
      'items',
      'currency',
      'scale',
      'units',
      'unit',
      'step',
      'minimum',
      'maximum',
      'minimumMessage',
      'maximumMessage',
      'placement',
      'colSpan',
      'parent',
      'index',
      'annotations',
      'options',
      'optionSource',
      'rowKey',
      'members',
      'covers',
    ],
    path,
  );
  const fieldId = readIdentifier(draftIn, spec, 'fieldId', path);
  const label = readLiteral(draftIn, spec, 'label', path);
  const primitive = readChoice(draftIn, spec, 'primitive', path, FIELD_PRIMITIVES);
  const itemPrimitive = readOptionalChoice(draftIn, spec, 'items', path, ITEM_PRIMITIVES);
  const currency = readOptionalText(draftIn, spec, 'currency', path);
  const scale = readOptionalInteger(draftIn, spec, 'scale', path);
  const units = hasDefinedOwn(spec, 'units')
    ? readUnitList(draftIn, spec['units'], `${path}.units`, '`units`')
    : undefined;
  const unit = readOptionalDurationUnit(draftIn, spec, 'unit', path);
  const step = hasDefinedOwn(spec, 'step') ? readBound(draftIn, spec, 'step', path) : undefined;
  const minimum = hasDefinedOwn(spec, 'minimum')
    ? readBound(draftIn, spec, 'minimum', path)
    : undefined;
  const maximum = hasDefinedOwn(spec, 'maximum')
    ? readBound(draftIn, spec, 'maximum', path)
    : undefined;
  const minimumMessage = readOptionalLiteral(draftIn, spec, 'minimumMessage', path);
  const maximumMessage = readOptionalLiteral(draftIn, spec, 'maximumMessage', path);
  const placement = readOptionalChoice(draftIn, spec, 'placement', path, [
    'append',
    'none',
  ] as const);
  const colSpan = readOptionalInteger(draftIn, spec, 'colSpan', path);
  const parent = readPath(draftIn, spec, 'parent', path);
  const index = readOptionalInteger(draftIn, spec, 'index', path);
  if (index !== undefined && index < 0) {
    fail(draftIn, `${path}.index`, '`index` is a position from zero; it cannot be negative');
  }
  const annotations = readAnnotations(draftIn, spec, path);
  const rowKey = readRowKey(draftIn, spec, path);
  const options = readOptionSpecs(draftIn, spec, path);
  const optionSource = readOptionSource(draftIn, spec, path);
  // A coverage list is read as the metaschema states it — identifiers, no duplicates, never
  // empty — and passed through whatever the primitive: the compiler refuses it on a field that
  // is not a `signature_capture`, at the document path, rather than the store dropping it.
  const covers = hasDefinedOwn(spec, 'covers')
    ? readIdentifierList(draftIn, spec['covers'], `${path}.covers`, '`covers`')
    : undefined;
  // A member tree is read only where the primitive admits one, so a scalar that states extra
  // members is refused for that rather than for something inside a tree it cannot hold.
  const members =
    primitive === 'record' ? readMembers(draftIn, spec, path, 'a record', depth + 1) : undefined;

  if (colSpan !== undefined && (colSpan < 1 || colSpan > 4)) {
    fail(draftIn, `${path}.colSpan`, `\`colSpan\` is 1 to 4 columns; received ${String(colSpan)}`);
  }
  if (placement === 'none' && (parent !== undefined || colSpan !== undefined)) {
    fail(
      draftIn,
      `${path}.placement`,
      'a field declared without a placement states no `parent` and no `colSpan`; `placeField` supplies both when the field is placed',
    );
  }
  if (primitive === 'record') {
    if (members === undefined && draftIn.refusal === undefined) {
      fail(
        draftIn,
        `${path}.members`,
        'a record declares at least one member in `members`; the metaschema states `minItems: 1`',
      );
    }
  } else if (hasDefinedOwn(spec, 'members')) {
    fail(
      draftIn,
      `${path}.members`,
      'only a `record` declares `members`; a repeating record is `addRecordArray`, and a member tree belongs to a record',
    );
  }
  if (primitive === 'array' && itemPrimitive === undefined) {
    fail(
      draftIn,
      `${path}.items`,
      'a scalar or attachment array declares its elements in `items`; a repeating record uses `addRecordArray`',
    );
  }
  if (primitive !== 'array' && itemPrimitive !== undefined) {
    fail(draftIn, `${path}.items`, 'only an array declares `items`');
  }
  if (options !== undefined && optionSource !== undefined) {
    fail(
      draftIn,
      `${path}.optionSource`,
      'a field states its option domain one way: `options` or `optionSource`, never both',
    );
  }
  const optionsAdmitted = admitsOptions(primitive, itemPrimitive);
  if (primitive === 'array') {
    if (!optionsAdmitted && rowKey === undefined && optionSource === undefined) {
      fail(
        draftIn,
        `${path}.rowKey`,
        'a freeform array states how its rows are identified in a `rowKey`; only an array of strings, integers or durations has an option domain instead',
      );
    }
    if (rowKey !== undefined && (options !== undefined || optionSource !== undefined)) {
      fail(
        draftIn,
        `${path}.rowKey`,
        'an array identified by a `rowKey` declares no option domain: a domain identifies its rows by their values',
      );
    }
    if (rowKey === undefined && options === undefined && optionSource === undefined) {
      fail(
        draftIn,
        `${path}.rowKey`,
        'an array states how its rows are identified: a `rowKey` for a freeform array, or an `options` domain',
      );
    }
  } else {
    if (rowKey !== undefined) {
      fail(draftIn, `${path}.rowKey`, 'only an array declares a `rowKey`');
    }
    if ((options !== undefined || optionSource !== undefined) && !optionsAdmitted) {
      fail(
        draftIn,
        `${path}.options`,
        `a \`${String(primitive)}\` field holds values an option domain cannot name; options are stated on a string, integer, boolean or duration field`,
      );
    }
  }
  // A duration's option codes are the positive amounts it offers: the unit belongs to the
  // declaration and only the amount varies, so a code outside that domain is a value the control
  // could never write. The compiler states the same rule (`INVALID_CONTROL`); refusing here names
  // the entry before the candidate gate reports the whole field.
  const optionHolder = primitive === 'array' ? itemPrimitive : primitive;
  if (options !== undefined && optionHolder === 'duration') {
    const index = options.findIndex(
      (option) =>
        typeof option.code !== 'number' || !Number.isSafeInteger(option.code) || option.code <= 0,
    );
    const option = options[index];
    if (option !== undefined) {
      fail(
        draftIn,
        `${path}.options[${String(index)}].code`,
        `a \`duration\` option code is a positive whole amount; received \`${boundedRefusalLabel(String(option.code))}\`, and the declaration states the unit, so the code states only the amount`,
      );
    }
  }
  // A money domain belongs to the declaration that holds the amounts. The store refuses a
  // declaration that *omits* it, because that is a command-shape question an author can answer
  // from the refusal, and it names the spelling a currency has to be; whether the domain is legal
  // on a shape at all — its presence, its scale range, its refusal elsewhere — is the closed
  // metaschema's, which refuses `currency`/`scale` on every non-`money` field and item
  // (`MODEL-2.1.15`). Restating that here would be a second authority for one fact.
  const holdsMoney = primitive === 'money' || itemPrimitive === 'money';
  if (holdsMoney) {
    if (currency === undefined) {
      fail(draftIn, `${path}.currency`, 'a `money` declaration states its ISO 4217 currency');
    } else if (!CURRENCY_CODE_PATTERN.test(currency)) {
      fail(
        draftIn,
        `${path}.currency`,
        `\`currency\` is \`${currency}\`; write three upper-case letters, as \`USD\``,
      );
    }
    if (scale === undefined) {
      fail(
        draftIn,
        `${path}.scale`,
        'a `money` declaration states its `scale`, the minor-unit digits',
      );
    }
  }
  // A quantity's unit domain is what makes its values measurable, so a declaration that omits it
  // is half a shape. The list's spelling and uniqueness are `readUnitList`'s; what belongs to the
  // declaration is that it states one at all.
  const holdsQuantity = primitive === 'quantity' || itemPrimitive === 'quantity';
  if (holdsQuantity && units === undefined && draftIn.refusal === undefined) {
    fail(
      draftIn,
      `${path}.units`,
      'a `quantity` declaration states its unit domain in `units`; write the non-empty list of unit codes the value may name, such as `["sqm", "each"]`',
    );
  }
  // A bound is presentation copy plus the rule it compiles to, and the metaschema requires the
  // sentence wherever the bound is stated. Pairing them here keeps a caller from writing half a
  // declaration the candidate gate would then refuse at the document path.
  if (minimum !== undefined && minimumMessage === undefined) {
    fail(
      draftIn,
      `${path}.minimumMessage`,
      'a `minimum` states the sentence a value below it raises in `minimumMessage`',
    );
  }
  if (minimumMessage !== undefined && minimum === undefined) {
    fail(
      draftIn,
      `${path}.minimum`,
      '`minimumMessage` is the sentence `minimum` raises, so it states no value on its own; add `minimum` or remove the sentence',
    );
  }
  if (maximum !== undefined && maximumMessage === undefined) {
    fail(
      draftIn,
      `${path}.maximumMessage`,
      'a `maximum` states the sentence a value above it raises in `maximumMessage`',
    );
  }
  if (maximumMessage !== undefined && maximum === undefined) {
    fail(
      draftIn,
      `${path}.maximum`,
      '`maximumMessage` is the sentence `maximum` raises, so it states no value on its own; add `maximum` or remove the sentence',
    );
  }

  const control =
    primitive === undefined
      ? undefined
      : readControl(draftIn, spec, primitive, itemPrimitive, path);
  if (
    primitive !== undefined &&
    control === undefined &&
    fieldRequiresControl(primitive, itemPrimitive)
  ) {
    fail(
      draftIn,
      `${path}.control`,
      `a \`${primitive}\` field states a control; the matrix pairs ${fieldsControls(primitive, itemPrimitive).join(', ')}`,
    );
  }

  if (
    fieldId === undefined ||
    label === undefined ||
    primitive === undefined ||
    draftIn.refusal !== undefined
  ) {
    return undefined;
  }
  return {
    fieldId,
    label,
    primitive,
    ...(control === undefined ? {} : { control }),
    ...(itemPrimitive === undefined ? {} : { items: itemPrimitive }),
    ...(currency === undefined ? {} : { currency }),
    ...(scale === undefined ? {} : { scale }),
    ...(units === undefined ? {} : { units }),
    ...(unit === undefined ? {} : { unit }),
    ...(step === undefined ? {} : { step }),
    ...(minimum === undefined ? {} : { minimum }),
    ...(maximum === undefined ? {} : { maximum }),
    ...(minimumMessage === undefined ? {} : { minimumMessage }),
    ...(maximumMessage === undefined ? {} : { maximumMessage }),
    ...(rowKey === undefined ? {} : { rowKey }),
    ...(options === undefined ? {} : { options }),
    ...(optionSource === undefined ? {} : { optionSource }),
    ...(covers === undefined ? {} : { covers }),
    ...(members === undefined ? {} : { members }),
    ...(placement === undefined ? {} : { placement }),
    ...(colSpan === undefined ? {} : { colSpan }),
    ...(parent === undefined ? {} : { parent }),
    ...(index === undefined ? {} : { index }),
    ...(annotations === undefined ? {} : { annotations }),
  };
}

function readOptionSpecs(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  path: string,
): readonly AddOptionSpec[] | undefined {
  if (!hasDefinedOwn(record, 'options')) return undefined;
  const value = record['options'];
  if (!Array.isArray(value) || value.length === 0) {
    return fail(draftIn, `${path}.options`, 'an option domain states at least one option');
  }
  const options: AddOptionSpec[] = [];
  value.forEach((entry, index) => {
    const at = `${path}.options[${String(index)}]`;
    const option = readRecord(draftIn, entry, at, 'an option');
    if (option === undefined) return;
    onlyMembers(draftIn, option, ['code', 'label'], at);
    const code = option['code'];
    const label = readLiteral(draftIn, option, 'label', at);
    let narrowed: string | number | undefined;
    if (typeof code === 'string' && code !== '') narrowed = code;
    else if (isCanonicalInteger(code)) narrowed = code;
    else fail(draftIn, `${at}.code`, '`code` is a non-empty text or a whole number');
    if (narrowed === undefined || label === undefined) return;
    options.push({ code: narrowed, label });
  });
  return options.length === value.length ? options : undefined;
}

function readMembers(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  path: string,
  what: string,
  depth: number,
): readonly [MemberSpec, ...MemberSpec[]] | undefined {
  if (!hasDefinedOwn(record, 'members')) return undefined;
  const value = record['members'];
  if (!Array.isArray(value) || value.length === 0) {
    return fail(
      draftIn,
      `${path}.members`,
      `${what} declares at least one member in \`members\`; the metaschema states \`minItems: 1\``,
    );
  }
  const parsed: MemberSpec[] = [];
  value.forEach((member, index) => {
    const one = readMemberSpec(draftIn, member, `${path}.members[${String(index)}]`, depth);
    if (one !== undefined) parsed.push(one);
  });
  const [first, ...rest] = parsed;
  if (first === undefined || draftIn.refusal !== undefined) return undefined;
  return [first, ...rest];
}

export function readMemberSpec(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
  depth: number,
): MemberSpec | undefined {
  if (depth > MAX_MEMBER_NESTING) {
    return fail(
      draftIn,
      path,
      `container members nest at most ${String(MAX_MEMBER_NESTING)} records deep; this one is deeper`,
    );
  }
  const spec = readRecord(draftIn, value, path, 'a container member');
  if (spec === undefined) return undefined;
  const kind = readText(draftIn, spec, 'kind', path);
  if (kind === 'field') {
    onlyMembers(draftIn, spec, ['kind', 'field'], path);
    const field = readFieldSpec(draftIn, spec['field'], `${path}.field`, depth);
    if (field === undefined) return undefined;
    if (field.parent !== undefined) {
      return fail(
        draftIn,
        `${path}.field.parent`,
        'a container member has no placement of its own; place the container instead',
      );
    }
    if (field.colSpan !== undefined) {
      return fail(
        draftIn,
        `${path}.field.colSpan`,
        'a container member has no column span of its own; set the container’s layout leaf instead',
      );
    }
    if (field.placement !== undefined) {
      return fail(
        draftIn,
        `${path}.field.placement`,
        'a container member has no placement of its own; the container owns the layout leaf',
      );
    }
    const member: MemberFieldSpec = field;
    return { kind: 'field', field: member };
  }
  if (kind === 'record') {
    onlyMembers(draftIn, spec, ['kind', 'recordId', 'members'], path);
    const recordId = readIdentifier(draftIn, spec, 'recordId', path);
    const members = readMembers(draftIn, spec, path, 'a record member', depth + 1);
    if (recordId === undefined || members === undefined || draftIn.refusal !== undefined) {
      return undefined;
    }
    return { kind: 'record', recordId, members };
  }
  return fail(
    draftIn,
    `${path}.kind`,
    `\`kind\` is \`field\` or \`record\`; received ${describe(kind)}`,
  );
}

export function readRecordArray(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): AddRecordArraySpec | undefined {
  const spec = readRecord(draftIn, value, path, 'a record array');
  if (spec === undefined) return undefined;
  onlyMembers(
    draftIn,
    spec,
    ['fieldId', 'label', 'rowKey', 'members', 'placement', 'colSpan', 'parent', 'annotations'],
    path,
  );
  const fieldId = readIdentifier(draftIn, spec, 'fieldId', path);
  const label = readOptionalLiteral(draftIn, spec, 'label', path);
  const rowKey = readRowKey(draftIn, spec, path);
  if (rowKey === undefined) {
    fail(draftIn, `${path}.rowKey`, 'a record array states how its rows are identified');
  }
  const placement = readOptionalChoice(draftIn, spec, 'placement', path, [
    'append',
    'none',
  ] as const);
  const colSpan = readOptionalInteger(draftIn, spec, 'colSpan', path);
  const parent = readPath(draftIn, spec, 'parent', path);
  const annotations = readAnnotations(draftIn, spec, path);
  if (colSpan !== undefined && (colSpan < 1 || colSpan > 4)) {
    fail(draftIn, `${path}.colSpan`, `\`colSpan\` is 1 to 4 columns; received ${String(colSpan)}`);
  }
  if (placement === 'none' && (parent !== undefined || colSpan !== undefined)) {
    fail(
      draftIn,
      `${path}.placement`,
      'a record array declared without a placement states no `parent` and no `colSpan`; `placeField` supplies both when it is placed',
    );
  }
  const members = readMembers(draftIn, spec, path, 'a record array', 1);
  if (
    fieldId === undefined ||
    rowKey === undefined ||
    members === undefined ||
    draftIn.refusal !== undefined
  ) {
    return undefined;
  }
  return {
    fieldId,
    ...(label === undefined ? {} : { label }),
    rowKey,
    members,
    ...(placement === undefined ? {} : { placement }),
    ...(colSpan === undefined ? {} : { colSpan }),
    ...(parent === undefined ? {} : { parent }),
    ...(annotations === undefined ? {} : { annotations }),
  };
}

/** One declared field's editable metadata, as an edit states it. */
export function readEditFieldSpec(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): EditFieldSpec | undefined {
  const spec = readRecord(draftIn, value, path, 'a field edit');
  if (spec === undefined) return undefined;
  onlyMembers(
    draftIn,
    spec,
    ['control', 'descriptionKey', 'placeholderKey', 'onHide', 'annotations', 'optionSource'],
    path,
  );
  const control = readEditable(spec, 'control', () =>
    readChoice(draftIn, spec, 'control', path, CONTROLS),
  );
  const descriptionKey = readEditable(spec, 'descriptionKey', () =>
    readText(draftIn, spec, 'descriptionKey', path),
  );
  const placeholderKey = readEditable(spec, 'placeholderKey', () =>
    readText(draftIn, spec, 'placeholderKey', path),
  );
  const onHide = readEditable(spec, 'onHide', () =>
    readChoice(draftIn, spec, 'onHide', path, ON_HIDE_POLICIES),
  );
  const annotations = readEditable(spec, 'annotations', () => readAnnotations(draftIn, spec, path));
  const optionSource = readEditable(spec, 'optionSource', () =>
    readOptionSource(draftIn, spec, path),
  );
  if (draftIn.refusal !== undefined) return undefined;
  if (
    control === undefined &&
    descriptionKey === undefined &&
    placeholderKey === undefined &&
    onHide === undefined &&
    annotations === undefined &&
    optionSource === undefined
  ) {
    return fail(
      draftIn,
      path,
      'a field edit states at least one member to change: `control`, `descriptionKey`, `placeholderKey`, `onHide`, `annotations` or `optionSource`',
    );
  }
  return {
    ...(control === undefined ? {} : { control }),
    ...(descriptionKey === undefined ? {} : { descriptionKey }),
    ...(placeholderKey === undefined ? {} : { placeholderKey }),
    ...(onHide === undefined ? {} : { onHide }),
    ...(annotations === undefined ? {} : { annotations }),
    ...(optionSource === undefined ? {} : { optionSource }),
  };
}

/** The members one declaration edit may state; a member outside this list is refused. */
const FIELD_DECLARATION_MEMBERS = [
  'required',
  'requiredMessageKey',
  'requiredWhen',
  'visibleWhen',
  'minLength',
  'maxLength',
  'minLengthMessageKey',
  'maxLengthMessageKey',
  'minItems',
  'maxItems',
  'maxScale',
  'maxScaleMessageKey',
  'minimum',
  'maximum',
  'minimumMessageKey',
  'maximumMessageKey',
  'step',
  'accept',
  'minBytes',
  'maxBytes',
  'rowsFrom',
  'requiredTestCases',
  'visibleWhenTestCases',
  'minimumTestCases',
  'maximumTestCases',
  'minLengthTestCases',
  'maxLengthTestCases',
] as const;

/** A declared count, refused below zero where the metaschema's `minimum` states the floor. */
function readCount(
  draftIn: ParseDraft,
  spec: Readonly<Record<string, unknown>>,
  key: 'minLength' | 'maxLength' | 'minItems' | 'maxItems' | 'maxScale',
  path: string,
): number | null | undefined {
  return readEditable(spec, key, () => {
    const value = readInteger(draftIn, spec, key, path);
    if (value === undefined) return undefined;
    if (value < 0) {
      fail(draftIn, `${path}.${key}`, `\`${key}\` counts at least zero; received ${String(value)}`);
      return undefined;
    }
    return value;
  });
}

/**
 * One declaration edit: the members that compile into a rule, each left alone, cleared or set.
 *
 * An empty edit is refused for the same reason an empty `editField` is: a command that changes
 * nothing is an undo step an author cannot see and cannot explain. The relations between the
 * members — a bound needs its message key, `required` excludes `requiredWhen`, a count belongs
 * to an array — are the closed metaschema's and the compiler's declaration walk's, not a third
 * copy here; the store reports their refusals at the member the author wrote.
 */
export function readFieldDeclarationSpec(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): FieldDeclarationSpec | undefined {
  const spec = readRecord(draftIn, value, path, 'a field declaration');
  if (spec === undefined) return undefined;
  onlyMembers(draftIn, spec, FIELD_DECLARATION_MEMBERS, path);
  const required = readEditable(spec, 'required', () =>
    readBoolean(draftIn, spec, 'required', path),
  );
  const requiredMessageKey = readEditable(spec, 'requiredMessageKey', () =>
    readMessageKey(draftIn, spec, 'requiredMessageKey', path),
  );
  const requiredWhen = readEditable(spec, 'requiredWhen', () =>
    readLiteral(draftIn, spec, 'requiredWhen', path),
  );
  const visibleWhen = readEditable(spec, 'visibleWhen', () =>
    readLiteral(draftIn, spec, 'visibleWhen', path),
  );
  const minLength = readCount(draftIn, spec, 'minLength', path);
  const maxLength = readCount(draftIn, spec, 'maxLength', path);
  const minLengthMessageKey = readEditable(spec, 'minLengthMessageKey', () =>
    readMessageKey(draftIn, spec, 'minLengthMessageKey', path),
  );
  const maxLengthMessageKey = readEditable(spec, 'maxLengthMessageKey', () =>
    readMessageKey(draftIn, spec, 'maxLengthMessageKey', path),
  );
  const minItems = readCount(draftIn, spec, 'minItems', path);
  const maxItems = readCount(draftIn, spec, 'maxItems', path);
  const maxScale = readCount(draftIn, spec, 'maxScale', path);
  const maxScaleMessageKey = readEditable(spec, 'maxScaleMessageKey', () =>
    readMessageKey(draftIn, spec, 'maxScaleMessageKey', path),
  );
  const minimum = readEditable(spec, 'minimum', () => readBound(draftIn, spec, 'minimum', path));
  const maximum = readEditable(spec, 'maximum', () => readBound(draftIn, spec, 'maximum', path));
  const minimumMessageKey = readEditable(spec, 'minimumMessageKey', () =>
    readMessageKey(draftIn, spec, 'minimumMessageKey', path),
  );
  const maximumMessageKey = readEditable(spec, 'maximumMessageKey', () =>
    readMessageKey(draftIn, spec, 'maximumMessageKey', path),
  );
  const step = readEditable(spec, 'step', () => readBound(draftIn, spec, 'step', path));
  const accept = readEditable(spec, 'accept', () =>
    readTextList(draftIn, spec['accept'], `${path}.accept`, '`accept`'),
  );
  const minBytes = readEditable(spec, 'minBytes', () =>
    readPositiveInteger(draftIn, spec, 'minBytes', path),
  );
  const maxBytes = readEditable(spec, 'maxBytes', () =>
    readPositiveInteger(draftIn, spec, 'maxBytes', path),
  );
  const rowsFrom = readEditable(spec, 'rowsFrom', () =>
    readLiteral(draftIn, spec, 'rowsFrom', path),
  );
  const requiredTestCases = readEditable(spec, 'requiredTestCases', () =>
    readTestCaseList(draftIn, spec, path, 'requiredTestCases'),
  );
  const visibleWhenTestCases = readEditable(spec, 'visibleWhenTestCases', () =>
    readTestCaseList(draftIn, spec, path, 'visibleWhenTestCases'),
  );
  const minimumTestCases = readEditable(spec, 'minimumTestCases', () =>
    readTestCaseList(draftIn, spec, path, 'minimumTestCases'),
  );
  const maximumTestCases = readEditable(spec, 'maximumTestCases', () =>
    readTestCaseList(draftIn, spec, path, 'maximumTestCases'),
  );
  const minLengthTestCases = readEditable(spec, 'minLengthTestCases', () =>
    readTestCaseList(draftIn, spec, path, 'minLengthTestCases'),
  );
  const maxLengthTestCases = readEditable(spec, 'maxLengthTestCases', () =>
    readTestCaseList(draftIn, spec, path, 'maxLengthTestCases'),
  );
  if (draftIn.refusal !== undefined) return undefined;
  const declaration: FieldDeclarationSpec = {
    ...(required === undefined ? {} : { required }),
    ...(requiredMessageKey === undefined ? {} : { requiredMessageKey }),
    ...(requiredWhen === undefined ? {} : { requiredWhen }),
    ...(visibleWhen === undefined ? {} : { visibleWhen }),
    ...(minLength === undefined ? {} : { minLength }),
    ...(maxLength === undefined ? {} : { maxLength }),
    ...(minLengthMessageKey === undefined ? {} : { minLengthMessageKey }),
    ...(maxLengthMessageKey === undefined ? {} : { maxLengthMessageKey }),
    ...(minItems === undefined ? {} : { minItems }),
    ...(maxItems === undefined ? {} : { maxItems }),
    ...(maxScale === undefined ? {} : { maxScale }),
    ...(maxScaleMessageKey === undefined ? {} : { maxScaleMessageKey }),
    ...(minimum === undefined ? {} : { minimum }),
    ...(maximum === undefined ? {} : { maximum }),
    ...(minimumMessageKey === undefined ? {} : { minimumMessageKey }),
    ...(maximumMessageKey === undefined ? {} : { maximumMessageKey }),
    ...(step === undefined ? {} : { step }),
    ...(accept === undefined ? {} : { accept }),
    ...(minBytes === undefined ? {} : { minBytes }),
    ...(maxBytes === undefined ? {} : { maxBytes }),
    ...(rowsFrom === undefined ? {} : { rowsFrom }),
    ...(requiredTestCases === undefined ? {} : { requiredTestCases }),
    ...(visibleWhenTestCases === undefined ? {} : { visibleWhenTestCases }),
    ...(minimumTestCases === undefined ? {} : { minimumTestCases }),
    ...(maximumTestCases === undefined ? {} : { maximumTestCases }),
    ...(minLengthTestCases === undefined ? {} : { minLengthTestCases }),
    ...(maxLengthTestCases === undefined ? {} : { maxLengthTestCases }),
  };
  if (Object.keys(declaration).length === 0) {
    return fail(
      draftIn,
      path,
      'a field declaration change states at least one member to change: `required`, `requiredMessageKey`, `requiredWhen`, `visibleWhen`, `minLength`, `maxLength`, `minLengthMessageKey`, `maxLengthMessageKey`, `minItems`, `maxItems`, `maxScale`, `maxScaleMessageKey`, `minimum`, `maximum`, `minimumMessageKey`, `maximumMessageKey`, `step`, `accept`, `minBytes`, `maxBytes`, `rowsFrom`, `requiredTestCases`, `visibleWhenTestCases`, `minimumTestCases`, `maximumTestCases`, `minLengthTestCases` or `maxLengthTestCases`',
    );
  }
  return declaration;
}

/**
 * One declaration's new value domain, as `setFieldPrimitive` states it.
 *
 * The domain grammar — which primitives hold which items, where a money currency and scale belong,
 * which controls the matrix pairs, and how a freeform array is identified — is the one
 * `readFieldSpec` already states for `addField`. Restating it here would be a second authority for
 * one fact, so this reader states the edit's record, folds it into an addition under a synthetic
 * identity, and reads it through that door. The synthetic `fieldId` and `label` never reach a
 * document; the caller's declaration identity and copy stay the store's.
 */
export function readFieldPrimitiveSpec(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): FieldPrimitiveSpec | undefined {
  const spec = readRecord(draftIn, value, path, 'a field domain');
  if (spec === undefined) return undefined;
  onlyMembers(
    draftIn,
    spec,
    [
      'primitive',
      'control',
      'items',
      'currency',
      'scale',
      'units',
      'unit',
      'options',
      'rowKey',
      'covers',
    ],
    path,
  );
  const primitive = readChoice(draftIn, spec, 'primitive', path, FIELD_PRIMITIVES);
  if (primitive === 'record') {
    return fail(
      draftIn,
      `${path}.primitive`,
      'a record’s members are its declaration: add a new record rather than retyping one under the members that depend on it',
    );
  }
  const asAddition: Record<string, unknown> = { ...spec, fieldId: 'f_domain', label: 'domain' };
  const added = readFieldSpec(draftIn, asAddition, path, 0);
  if (added === undefined) return undefined;
  const {
    fieldId: _fieldId,
    label: _label,
    placement: _placement,
    parent: _parent,
    colSpan: _colSpan,
    annotations: _annotations,
    optionSource: _optionSource,
    members: _members,
    ...domain
  } = added;
  const resolved = domain.primitive;
  if (resolved === 'record') {
    return fail(
      draftIn,
      `${path}.primitive`,
      'a record’s members are its declaration: add a new record rather than retyping one under the members that depend on it',
    );
  }
  return { ...domain, primitive: resolved };
}
