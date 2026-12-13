import { describe, expect, it } from 'vitest';
import { artifactBehaviour } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  CompiledSuggestion,
  ContextRoot,
  FieldItem,
  FieldOption,
  GateItemDeclaration,
  OptionSource,
  RuleGate,
  ScreenReasonDeclaration,
} from '@azx-pbc/axiom-runtime';

/**
 * The behavior hash is a revision pin: a decision taken last year has to be reproducible next
 * year, which needs one digest over everything the decision depends on. The rule is *include by
 * default, exclude explicitly* — forgetting to exclude is visible and caught here, while
 * forgetting to include would be an invisible weakening of the pin.
 *
 * Two kinds of evidence, because either alone leaves a hole:
 *
 * 1. a total `Record<keyof T, Decision>` literal over every compiled contract, so a member
 *    added to a type without deciding whether it is behaviour is a type error rather than an
 *    unclassified member the walk below never visits; and
 * 2. a behavioural walk of a fully populated artifact: every leaf is changed in turn and the
 *    hash must move exactly when no member on its path is classified presentation, and every
 *    member the records name must be stated somewhere by that artifact.
 */

/** Whether a member is part of what the artifact decides, or only how it presents itself. */
type Decision = 'include' | 'exclude';

/** Every key of every arm: `keyof` a union alone is only its common members. */
type AllKeys<T> = T extends unknown ? keyof T : never;

/** Every member `CompiledSchema` states. A member added to the type must be decided here. */
const SCHEMA_MEMBERS: Record<keyof CompiledSchema, Decision> = {
  schemaId: 'include',
  schemaVersion: 'include',
  exprVersion: 'include',
  // The release that wrote the bytes is an identity, not a decision they make; a patch release
  // that changed no rule must not move a report's behaviour pin.
  producerVersion: 'exclude',
  // The tier an artifact was packaged for is not a decision it makes; the rules a target
  // stubs or keeps already decide what it evaluates.
  target: 'exclude',
  fields: 'include',
  locales: 'exclude',
  defaultLocale: 'exclude',
  titleKey: 'exclude',
  layout: 'exclude',
  context: 'include',
  rules: 'include',
  messages: 'exclude',
  datasets: 'include',
  primaryGateId: 'exclude',
  primaryScreenId: 'exclude',
  onHide: 'include',
  // The base and overlay editions name the configuration that produced the answers. Two
  // artifacts that decide a record identically but were composed from different editions are
  // different configurations, and the report must distinguish them.
  composition: 'include',
};

/** Every member `CompiledField` states. */
const FIELD_MEMBERS: Record<keyof CompiledField, Decision> = {
  fieldId: 'include',
  primitive: 'include',
  control: 'include',
  currency: 'include',
  scale: 'include',
  units: 'include',
  // A declared duration unit is part of what the field asks for, like `units`.
  unit: 'include',
  labelKey: 'exclude',
  descriptionKey: 'exclude',
  placeholderKey: 'exclude',
  options: 'include',
  optionSource: 'include',
  items: 'include',
  fields: 'include',
  rowKey: 'include',
  minItems: 'include',
  maxItems: 'include',
  maxScale: 'include',
  maxScaleMessageKey: 'include',
  rowsFrom: 'include',
  rowsFromSource: 'exclude',
  accept: 'include',
  minBytes: 'include',
  maxBytes: 'include',
  annotations: 'include',
  onHide: 'include',
  covers: 'include',
  // The bound is already a compiled rule, so the presentation hint an input renders must not
  // move `behaviorHash` a second time.
  minimum: 'exclude',
  maximum: 'exclude',
  step: 'exclude',
};

/** Every member `FieldItem` states. */
const ITEM_MEMBERS: Record<keyof FieldItem, Decision> = {
  primitive: 'include',
  currency: 'include',
  scale: 'include',
  units: 'include',
  unit: 'include',
};

/** Every member a declared option states. */
const OPTION_MEMBERS: Record<keyof FieldOption, Decision> = {
  code: 'include',
  labelKey: 'exclude',
  deprecated: 'include',
  // Availability decides which codes a record may hold, so it is behaviour; the sentence an
  // unavailable code states is a message key, and a rule's own message key is behaviour too.
  availableWhen: 'include',
  unavailableMessageKey: 'include',
  unavailableParams: 'include',
  unavailableWithheldMessageKey: 'include',
  suggests: 'include',
};

/** Every member an alternative states: its label names it, its operations decide. */
const SUGGESTION_MEMBERS: Record<keyof CompiledSuggestion, Decision> = {
  labelKey: 'exclude',
  operations: 'include',
};

/** Every member `ContextRoot` states. */
const CONTEXT_ROOT_MEMBERS: Record<keyof ContextRoot, Decision> = {
  path: 'include',
  primitive: 'include',
  nullability: 'include',
  currency: 'include',
  scale: 'include',
  units: 'include',
  unit: 'include',
  items: 'include',
};

/** Every member an array field's row key states. */
const ROW_KEY_MEMBERS: Record<keyof NonNullable<CompiledField['rowKey']>, Decision> = {
  mode: 'include',
  fieldId: 'include',
};

/** Every member either option-source arm states. */
const OPTION_SOURCE_MEMBERS: Record<AllKeys<OptionSource>, Decision> = {
  kind: 'include',
  sourceId: 'include',
  dependsOn: 'include',
  fieldId: 'include',
};

/** Every member any rule arm states. */
const RULE_MEMBERS: Record<AllKeys<CompiledRule>, Decision> = {
  ruleId: 'include',
  kind: 'include',
  scope: 'include',
  evaluateOn: 'include',
  expr: 'include',
  severity: 'include',
  fieldId: 'include',
  messageKey: 'include',
  params: 'include',
  withheldMessageKey: 'include',
  referWhen: 'include',
  overrideFieldId: 'include',
  gate: 'include',
  reasons: 'include',
  testCases: 'exclude',
  // A rule's note is author-facing documentation, not a decision the artifact makes.
  note: 'exclude',
  fieldIds: 'include',
  targetFieldId: 'include',
  // The alternatives a failing rule offers change what a host can do with the verdict, so they
  // are a decision the artifact makes.
  suggests: 'include',
};

/** Every member a gate declaration states. */
const GATE_MEMBERS: Record<keyof RuleGate, Decision> = {
  items: 'include',
  hard: 'include',
  activeWhen: 'include',
  onReadOnlyError: 'include',
};

/** Every member a gate item states. */
const GATE_ITEM_MEMBERS: Record<keyof GateItemDeclaration, Decision> = {
  itemId: 'include',
  expr: 'include',
  messageKey: 'include',
  params: 'include',
  withheldMessageKey: 'include',
};

/** Every member a screen's declared reason states. */
const SCREEN_REASON_MEMBERS: Record<keyof ScreenReasonDeclaration, Decision> = {
  code: 'include',
  messageKey: 'include',
  when: 'include',
  params: 'include',
  withheldMessageKey: 'include',
};

/** One contract's classification, named beside the record so a failure says which contract. */
interface Classification {
  readonly contract: string;
  readonly members: Readonly<Record<string, Decision>>;
}

/**
 * Every classified contract. `Record<keyof T, Decision>` above makes each record total over its
 * type; this list makes the union of them the authority the behavioural walk is checked against.
 *
 * The projection the runtime applies matches presentation by *name* at every depth, so a name
 * two contracts classify differently would be a contradiction the walk cannot satisfy.
 */
const CLASSIFICATIONS: readonly Classification[] = [
  { contract: 'CompiledSchema', members: SCHEMA_MEMBERS },
  { contract: 'CompiledField', members: FIELD_MEMBERS },
  { contract: 'FieldItem', members: ITEM_MEMBERS },
  { contract: 'FieldOption', members: OPTION_MEMBERS },
  { contract: 'CompiledSuggestion', members: SUGGESTION_MEMBERS },
  { contract: 'ContextRoot', members: CONTEXT_ROOT_MEMBERS },
  { contract: 'rowKey', members: ROW_KEY_MEMBERS },
  { contract: 'OptionSource', members: OPTION_SOURCE_MEMBERS },
  { contract: 'CompiledRule', members: RULE_MEMBERS },
  { contract: 'RuleGate', members: GATE_MEMBERS },
  { contract: 'GateItemDeclaration', members: GATE_ITEM_MEMBERS },
  { contract: 'ScreenReasonDeclaration', members: SCREEN_REASON_MEMBERS },
];

/** Every classified name, and the decision its contracts agree on. */
function decisionsByName(): ReadonlyMap<string, Decision> {
  const decisions = new Map<string, Decision>();
  for (const { contract, members } of CLASSIFICATIONS) {
    for (const [member, decision] of Object.entries(members)) {
      const existing = decisions.get(member);
      if (existing !== undefined && existing !== decision) {
        throw new Error(
          `${member} is ${existing} in one contract and ${decision} in ${contract}; the projection matches names at every depth`,
        );
      }
      decisions.set(member, decision);
    }
  }
  return decisions;
}

const DECISIONS = decisionsByName();
const PRESENTATION_MEMBERS: readonly string[] = [...DECISIONS]
  .filter(([, decision]) => decision === 'exclude')
  .map(([member]) => member)
  .sort();
const PRESENTATION: ReadonlySet<string> = new Set(PRESENTATION_MEMBERS);

const accept: CompiledRule = {
  ruleId: 'r_validate',
  kind: 'validate',
  scope: 'record',
  severity: 'block',
  evaluateOn: 'client',
  fieldId: 'f_record',
  messageKey: 'm.validate',
  withheldMessageKey: 'm.validate.withheld',
  expr: { kind: 'literal', domain: 'boolean', value: true },
  testCases: [{ caseId: 'c_one', values: {}, expected: 'PASS' }],
  // A failing validation offers an alternative: a value write and a current-row removal, so the
  // totality check proves the rule's suggestion list and both operation arms are classified.
  suggests: [
    {
      labelKey: 'suggestion.validate.repair',
      operations: [
        {
          kind: 'value',
          ref: { fieldId: 'f_record' },
          value: { kind: 'literal', domain: 'integer', value: 1 },
        },
        { kind: 'removeRow', fieldId: 'f_amounts', rowKey: 'current' },
      ],
    },
  ],
};

/**
 * One artifact that states every member the compiled contracts carry, so a member that no
 * document declares cannot hide: an artifact missing a member would leave that member's leaf
 * unreached and the classification unproven.
 */
function richArtifact(): CompiledSchema {
  const record: CompiledField = {
    fieldId: 'f_record',
    primitive: 'record',
    control: 'text',
    labelKey: 'label.record',
    descriptionKey: 'description.record',
    placeholderKey: 'placeholder.record',
    annotations: { sectionId: 'sec_one' },
    onHide: 'preserve',
    optionSource: { kind: 'host', sourceId: 'src_one', dependsOn: ['f_other'] },
    options: [
      {
        code: 'one',
        labelKey: 'label.one',
        deprecated: true,
        // An option's availability, its reason and its own alternatives are decisions like
        // deprecation, so the totality check proves every one of them reaches the hash.
        availableWhen: { kind: 'literal', domain: 'boolean', value: true },
        unavailableMessageKey: 'm.option_unavailable',
        unavailableParams: { labelKey: { kind: 'path', path: 'f_other' } },
        unavailableWithheldMessageKey: 'm.option_unavailable.withheld',
        suggests: [
          {
            labelKey: 'suggestion.option.repair',
            operations: [
              { kind: 'null', ref: { fieldId: 'f_other' } },
              { kind: 'remove', ref: { fieldId: 'f_money', rowKey: 1 } },
              {
                kind: 'append',
                fieldId: 'f_amounts',
                row: { note: { kind: 'path', path: 'f_other' } },
              },
            ],
          },
        ],
      },
    ],
    fields: [
      { fieldId: 'f_other', primitive: 'string', control: 'text' },
      { fieldId: 'f_money', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
    ],
    covers: ['f_other'],
  };
  const amounts: CompiledField = {
    fieldId: 'f_amounts',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'money', currency: 'AUD', scale: 2 },
    rowKey: { mode: 'assigned', fieldId: 'f_other' },
    // The cardinality bounds are a declared fact readiness folds, so the fixture states them
    // and the totality check proves both reach the behaviour hash.
    minItems: 1,
    maxItems: 4,
  };
  // The second arm of `OptionSource`: a domain derived from another field's scalar array.
  const derived: CompiledField = {
    fieldId: 'f_derived',
    primitive: 'string',
    control: 'select',
    optionSource: { kind: 'field', fieldId: 'f_amounts' },
  };
  // A capture field states the media constraints, so the totality check proves they reach the
  // behaviour hash like the count bounds above.
  const media: CompiledField = {
    fieldId: 'f_media',
    primitive: 'media_ref',
    control: 'media_capture',
    accept: ['image/*'],
    minBytes: 1,
    maxBytes: 10,
  };
  // A quantity field and a quantity item state the unit domain and scale, so the totality check
  // proves both reach the behaviour hash.
  const measured: CompiledField = {
    fieldId: 'f_measured',
    primitive: 'quantity',
    control: 'quantity',
    units: ['sqm', 'lm'],
    scale: 2,
  };
  const quantities: CompiledField = {
    fieldId: 'f_quantities',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'quantity', units: ['sqm'], scale: 0 },
    rowKey: { mode: 'assigned' },
    rowsFrom: { kind: 'literal', domain: 'integer', value: 1 },
    rowsFromSource: '1',
  };
  // A bounded number field states the presentation hints a renderer paints, and a duration
  // item states its unit, so the totality check proves every one of them is classified.
  const bounded: CompiledField = {
    fieldId: 'f_bounded',
    primitive: 'integer',
    control: 'slider',
    minimum: 0,
    maximum: 10,
    step: 1,
  };
  // A decimal's fractional-digit bound is a decision, not a presentation hint, so both it and
  // the sentence it carries must reach the behaviour hash.
  const scaled: CompiledField = {
    fieldId: 'f_scaled',
    primitive: 'decimal',
    control: 'decimal',
    maxScale: 2,
    maxScaleMessageKey: 'label.scaled',
  };
  const timed: CompiledField = {
    fieldId: 'f_timed',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'duration', unit: 'minutes' },
    rowKey: { mode: 'assigned' },
  };
  const waited: CompiledField = {
    fieldId: 'f_waited',
    primitive: 'duration',
    control: 'duration',
    unit: 'minutes',
  };
  const gate: CompiledRule = {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'm.gate',
    withheldMessageKey: 'm.gate.withheld',
    note: 'why this gate exists',
    expr: { kind: 'literal', domain: 'boolean', value: true },
    gate: {
      hard: true,
      onReadOnlyError: 'defer',
      activeWhen: { kind: 'literal', domain: 'boolean', value: false },
      items: [
        {
          itemId: 'i_one',
          messageKey: 'm.item',
          withheldMessageKey: 'm.item.withheld',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          // One argument is spelled like a presentation member: a `params` key is a message
          // argument name, so the projection must read it as data rather than as the field
          // `titleKey` it happens to share a spelling with.
          params: {
            amount: { kind: 'literal', domain: 'integer', value: 1 },
            titleKey: { kind: 'path', path: 'f_record' },
          },
        },
      ],
    },
  };
  const screen: CompiledRule = {
    ruleId: 'r_screen',
    kind: 'screen',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.screen',
    withheldMessageKey: 'm.screen.withheld',
    expr: { kind: 'literal', domain: 'boolean', value: true },
    referWhen: { kind: 'literal', domain: 'boolean', value: false },
    reasons: [
      {
        code: 'ONE',
        messageKey: 'm.reason',
        withheldMessageKey: 'm.reason.withheld',
        when: { kind: 'literal', domain: 'boolean', value: true },
        params: { amount: { kind: 'literal', domain: 'integer', value: 1 } },
      },
    ],
    params: { amount: { kind: 'literal', domain: 'integer', value: 1 } },
    fieldIds: ['f_record'],
    targetFieldId: 'f_record',
    overrideFieldId: 'f_other',
  };
  return {
    schemaId: 'test_behaviour_totality',
    schemaVersion: 1,
    exprVersion: 1,
    // The totality check proves every classified member on an instance; a member the type
    // gained and the fixture did not is an unproved classification, not a passing case.
    producerVersion: '1.0.0',
    target: 'client',
    locales: ['en', 'fr'],
    defaultLocale: 'en',
    titleKey: 'title.form',
    fields: [record, amounts, derived, media, measured, quantities, bounded, scaled, timed, waited],
    context: {
      roots: [
        { path: 'visit_sequence', primitive: 'integer', nullability: 'optional' },
        { path: 'budget_cap', primitive: 'money', currency: 'AUD', scale: 2 },
        { path: 'weight', primitive: 'quantity', units: ['kg'], scale: 2 },
        { path: 'sla', primitive: 'duration', unit: 'hours' },
        {
          path: 'visit_tags',
          primitive: 'array',
          nullability: 'optional',
          items: { primitive: 'string' },
        },
      ],
    },
    layout: [{ kind: 'divider' }],
    rules: [gate, screen, accept],
    messages: {
      'm.validate': { en: { source: 'Valid.', nodes: [{ kind: 'content', value: 'Valid.' }] } },
    },
    datasets: [{ tableId: 't_rates', tableVersion: 1, sha256: 'a'.repeat(64) }],
    primaryGateId: 'r_gate',
    primaryScreenId: 'r_screen',
    onHide: 'exclude',
    composition: {
      baseVersion: 1,
      overlays: [{ overlayId: 'tenant', schemaVersion: 2 }],
    },
  };
}

interface Leaf {
  /** The path from the artifact to the leaf, one member or index per step. */
  readonly path: readonly string[];
  readonly value: unknown;
}

/** Every leaf of a JSON value, with the path that reaches it. */
function leaves(value: unknown, path: readonly string[] = []): readonly Leaf[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => leaves(item, [...path, String(index)]));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, member]) => leaves(member, [...path, key]));
  }
  return [{ path, value }];
}

/**
 * A copy of `artifact` with one leaf replaced by a different value of the same JSON type, or
 * `undefined` when the leaf holds nothing a distinct value can be derived from.
 */
function withLeafChanged(artifact: CompiledSchema, leaf: Leaf): CompiledSchema | undefined {
  const changed: unknown = structuredClone(artifact);
  let parent: unknown = changed;
  for (const step of leaf.path.slice(0, -1)) {
    if (typeof parent !== 'object' || parent === null) return undefined;
    parent = (parent as Readonly<Record<string, unknown>>)[step];
  }
  if (typeof parent !== 'object' || parent === null) return undefined;
  const key = leaf.path.at(-1);
  if (key === undefined) return undefined;
  const current = (parent as Readonly<Record<string, unknown>>)[key];
  const next =
    typeof current === 'string'
      ? `${current}_changed`
      : typeof current === 'number'
        ? current + 1
        : typeof current === 'boolean'
          ? !current
          : undefined;
  if (next === undefined) return undefined;
  (parent as Record<string, unknown>)[key] = next;
  // The clone is a `CompiledSchema` with one scalar replaced: `structuredClone` preserves the
  // shape, and only this test's own artifact reaches it.
  return changed as CompiledSchema;
}

/** One instance of a compiled contract, and the path the artifact reaches it by. */
interface Placement {
  readonly path: readonly string[];
  readonly value: Readonly<Record<string, unknown>>;
}

/**
 * The instance `steps` reaches, or `undefined` when the fixture states none there. A missing
 * instance is a hole in the fixture, not a broken test, so it is reported with the member it
 * would have proved rather than thrown from here.
 */
function placement(artifact: CompiledSchema, steps: readonly string[]): Placement | undefined {
  let node: unknown = artifact;
  for (const step of steps) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Readonly<Record<string, unknown>>)[step];
  }
  if (typeof node !== 'object' || node === null || Array.isArray(node)) return undefined;
  return { path: steps, value: node as Readonly<Record<string, unknown>> };
}

/** Every placement that exists, so an absent instance does not hide the ones after it. */
function placements(
  artifact: CompiledSchema,
  candidates: readonly (readonly string[])[],
): readonly Placement[] {
  const found: Placement[] = [];
  for (const steps of candidates) {
    const instance = placement(artifact, steps);
    if (instance !== undefined) found.push(instance);
  }
  return found;
}

/**
 * The artifact with one member removed, or its scalar replaced by a different value of the same
 * JSON type. Dropping is the mutation for a member that holds a value of its own (an object or a
 * list): the projection either sees the member or it does not.
 */
function withMemberMutated(
  artifact: CompiledSchema,
  path: readonly string[],
): CompiledSchema | undefined {
  let node: unknown = artifact;
  for (const step of path) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Readonly<Record<string, unknown>>)[step];
  }
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    return withLeafChanged(artifact, { path, value: node });
  }
  const changed: unknown = structuredClone(artifact);
  let parent: unknown = changed;
  for (const step of path.slice(0, -1)) {
    if (typeof parent !== 'object' || parent === null) return undefined;
    parent = (parent as Readonly<Record<string, unknown>>)[step];
  }
  if (typeof parent !== 'object' || parent === null) return undefined;
  const key = path.at(-1);
  if (key === undefined) return undefined;
  delete (parent as Record<string, unknown>)[key];
  return changed as CompiledSchema;
}

/** One contract's instances in the fixture, and the decision each of its members carries. */
interface MemberCheck {
  readonly contract: string;
  readonly instances: readonly Placement[];
  readonly decisions: Readonly<Record<string, Decision>>;
}

/**
 * Every contract, with every instance the fixture states of it. The check below finds each
 * member on one of those instances and mutates it there, so a member no instance states is a
 * member whose classification nothing has proved.
 */
function memberChecks(artifact: CompiledSchema): readonly MemberCheck[] {
  const rules = (artifact.rules ?? []).map((_, index) => ['rules', String(index)]);
  return [
    {
      contract: 'CompiledSchema',
      instances: placements(artifact, [[]]),
      decisions: SCHEMA_MEMBERS,
    },
    {
      contract: 'CompiledField',
      instances: placements(artifact, [
        ['fields', '0'],
        ['fields', '0', 'fields', '0'],
        ['fields', '0', 'fields', '1'],
        ['fields', '1'],
        ['fields', '2'],
        ['fields', '3'],
        ['fields', '4'],
        ['fields', '5'],
        ['fields', '6'],
        ['fields', '7'],
        ['fields', '8'],
        ['fields', '9'],
      ]),
      decisions: FIELD_MEMBERS,
    },
    {
      contract: 'FieldItem',
      instances: placements(artifact, [
        ['fields', '1', 'items'],
        ['fields', '5', 'items'],
        ['fields', '8', 'items'],
        ['context', 'roots', '0', 'items'],
      ]),
      decisions: ITEM_MEMBERS,
    },
    {
      contract: 'FieldOption',
      instances: placements(artifact, [['fields', '0', 'options', '0']]),
      decisions: OPTION_MEMBERS,
    },
    {
      contract: 'CompiledSuggestion',
      instances: placements(artifact, [
        ['rules', '2', 'suggests', '0'],
        ['fields', '0', 'options', '0', 'suggests', '0'],
      ]),
      decisions: SUGGESTION_MEMBERS,
    },
    {
      contract: 'OptionSource',
      instances: placements(artifact, [
        ['fields', '0', 'optionSource'],
        ['fields', '2', 'optionSource'],
      ]),
      decisions: OPTION_SOURCE_MEMBERS,
    },
    {
      contract: 'ContextRoot',
      instances: placements(artifact, [
        ['context', 'roots', '0'],
        ['context', 'roots', '1'],
        ['context', 'roots', '2'],
        ['context', 'roots', '3'],
        ['context', 'roots', '4'],
      ]),
      decisions: CONTEXT_ROOT_MEMBERS,
    },
    {
      contract: 'rowKey',
      instances: placements(artifact, [['fields', '1', 'rowKey']]),
      decisions: ROW_KEY_MEMBERS,
    },
    { contract: 'CompiledRule', instances: placements(artifact, rules), decisions: RULE_MEMBERS },
    {
      contract: 'RuleGate',
      instances: placements(artifact, [['rules', '0', 'gate']]),
      decisions: GATE_MEMBERS,
    },
    {
      contract: 'GateItemDeclaration',
      instances: placements(artifact, [['rules', '0', 'gate', 'items', '0']]),
      decisions: GATE_ITEM_MEMBERS,
    },
    {
      contract: 'ScreenReasonDeclaration',
      instances: placements(artifact, [['rules', '1', 'reasons', '0']]),
      decisions: SCREEN_REASON_MEMBERS,
    },
  ];
}

/**
 * The members on `path` that a declaration site states as presentation.
 *
 * A message-argument block or append row is opaque data: its member names belong to the message
 * or declared row, so a leaf below one is behaviour however it is spelled. Only the segments
 * before it can name a member of a compiled contract.
 */
function presentationOn(path: readonly string[]): readonly string[] {
  const presentation: string[] = [];
  for (const step of path) {
    if (step === 'params' || step === 'unavailableParams' || step === 'row') break;
    if (PRESENTATION.has(step)) presentation.push(step);
  }
  return presentation;
}

/** One artifact whose gate item binds the message argument `titleKey` to `fieldId`. */
function gateItemParamArtifact(artifact: CompiledSchema, fieldId: string): CompiledSchema {
  const rules = (artifact.rules ?? []).map((rule): CompiledRule => {
    if (rule.kind !== 'gate') return rule;
    return {
      ...rule,
      gate: {
        ...rule.gate,
        items: rule.gate.items.map((item) => ({
          ...item,
          params: { titleKey: { kind: 'path', path: fieldId } },
        })),
      },
    };
  });
  return { ...artifact, rules };
}

describe('the artifact behaviour hash', () => {
  it('moves for every member that is behaviour, and for none that is presentation', () => {
    const artifact = richArtifact();
    const base = artifactBehaviour(artifact).behaviorHash;
    const reached = new Set<string>();
    let checked = 0;
    for (const leaf of leaves(artifact)) {
      const changed = withLeafChanged(artifact, leaf);
      if (changed === undefined) continue;
      checked += 1;
      const presentation = presentationOn(leaf.path);
      for (const member of presentation) reached.add(member);
      expect(artifactBehaviour(changed).behaviorHash !== base, leaf.path.join('.')).toBe(
        presentation.length === 0,
      );
    }
    // Every scalar leaf is a member a distinct value can be derived from, so the walk reaches
    // all of them: the count is the fixture's own, not a floor that a narrower fixture passes.
    expect(checked).toBe(leaves(artifact).filter((leaf) => leaf.value !== null).length);
    // Every member the exclusion list names is reached by the walk, so the list is a complete
    // statement of what is presentation rather than a subset of it.
    expect([...reached].sort()).toEqual([...PRESENTATION_MEMBERS].sort());
  });

  it('classifies every compiled member, and proves the classification on a stated instance', () => {
    const artifact = richArtifact();
    const base = artifactBehaviour(artifact).behaviorHash;
    const unstated: string[] = [];
    const proved = new Set<string>();
    for (const { contract, instances, decisions } of memberChecks(artifact)) {
      for (const [member, decision] of Object.entries(decisions)) {
        const instance = instances.find((candidate) => member in candidate.value);
        if (instance === undefined) {
          unstated.push(`${contract}.${member}`);
          continue;
        }
        const changed = withMemberMutated(artifact, [...instance.path, member]);
        if (changed === undefined) {
          unstated.push(`${contract}.${member}`);
          continue;
        }
        proved.add(member);
        expect(
          artifactBehaviour(changed).behaviorHash !== base,
          `${contract}.${member} is ${decision}`,
        ).toBe(decision === 'include');
      }
    }
    expect(unstated).toEqual([]);
    expect(proved.size).toBe(DECISIONS.size);
  });

  it("moves a rule's hash when the alternatives it offers change", () => {
    const artifact = richArtifact();
    const ruleHash = (schema: CompiledSchema): string | undefined =>
      artifactBehaviour(schema).rules.find((entry) => entry.ruleId === 'r_validate')?.ruleHash;
    const changed: CompiledSchema = {
      ...artifact,
      rules: (artifact.rules ?? []).map((rule) =>
        rule.ruleId === 'r_validate' && rule.kind === 'validate'
          ? {
              ...rule,
              suggests: [
                {
                  labelKey: 'suggestion.validate.other',
                  operations: [{ kind: 'null', ref: { fieldId: 'f_record' } }],
                },
              ],
            }
          : rule,
      ),
    };
    // What a host may do with a failing verdict is part of that rule's meaning, so the pin over
    // the rule moves and the artifact's identity moves with it.
    expect(ruleHash(changed)).not.toBe(ruleHash(artifact));
    expect(artifactBehaviour(changed).behaviorHash).not.toBe(
      artifactBehaviour(artifact).behaviorHash,
    );
  });

  it('moves the behaviour hash when an option declares when it is available', () => {
    const artifact = richArtifact();
    const record = artifact.fields[0];
    const option = record?.options?.[0];
    if (record === undefined || option === undefined) {
      throw new Error('the fixture states no declared option');
    }
    const unavailable: CompiledField = {
      ...record,
      options: [
        {
          ...option,
          availableWhen: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    };
    const changed: CompiledSchema = {
      ...artifact,
      fields: [unavailable, ...artifact.fields.slice(1)],
    };
    // Which codes a record may hold is a decision the artifact makes, so an availability
    // condition moves the hash even though the domain states the same codes.
    expect(artifactBehaviour(changed).behaviorHash).not.toBe(
      artifactBehaviour(artifact).behaviorHash,
    );
  });

  it('is unchanged by a note annotating a rule', () => {
    const artifact = richArtifact();
    const annotated: CompiledSchema = {
      ...artifact,
      rules: (artifact.rules ?? []).map((rule) =>
        rule.ruleId === 'r_validate'
          ? { ...rule, note: 'Why this validation exists: the cap is contractual.' }
          : rule,
      ),
    };
    expect(artifactBehaviour(annotated).behaviorHash).toBe(
      artifactBehaviour(artifact).behaviorHash,
    );
    expect(
      artifactBehaviour(annotated).rules.find((rule) => rule.ruleId === 'r_validate')?.ruleHash,
    ).toBe(
      artifactBehaviour(artifact).rules.find((rule) => rule.ruleId === 'r_validate')?.ruleHash,
    );
  });

  it('is unchanged by the order a document declares its fields and rules in', () => {
    const artifact = richArtifact();
    const reordered: CompiledSchema = {
      ...artifact,
      fields: [...artifact.fields].reverse(),
      rules: [...(artifact.rules ?? [])].reverse(),
    };
    expect(artifactBehaviour(reordered).behaviorHash).toBe(
      artifactBehaviour(artifact).behaviorHash,
    );
  });

  it('names the rules that moved, in the order the document declares them', () => {
    const artifact = richArtifact();
    // Declared in the reverse of `ruleId` order, so the order the results come back in cannot
    // be the sorted one by accident.
    const changed: CompiledSchema = {
      ...artifact,
      rules: [...(artifact.rules ?? [])]
        .reverse()
        .map((rule) =>
          rule.ruleId === 'r_validate'
            ? { ...rule, expr: { kind: 'literal', domain: 'boolean', value: false } }
            : rule,
        ),
    };
    const before = new Map(
      artifactBehaviour(artifact).rules.map((rule) => [rule.ruleId, rule.ruleHash]),
    );
    const after = artifactBehaviour(changed);
    // The pairs the digest is taken over are sorted, but the list a caller reads back follows
    // the document: a reversed declaration reports the same rules in reverse, so reordering is
    // not mistaken for every rule having moved.
    const declared = (changed.rules ?? []).map((rule) => rule.ruleId);
    expect(declared).toEqual(['r_validate', 'r_screen', 'r_gate']);
    expect(after.rules.map((rule) => rule.ruleId)).toEqual(declared);
    expect(after.rules.find((rule) => rule.ruleId === 'r_validate')?.ruleHash).not.toBe(
      before.get('r_validate'),
    );
    expect(after.rules.find((rule) => rule.ruleId === 'r_gate')?.ruleHash).toBe(
      before.get('r_gate'),
    );
  });

  it('binds a message argument however it is spelled, including like a presentation member', () => {
    const artifact = richArtifact();
    const first = gateItemParamArtifact(artifact, 'f_other');
    const second = gateItemParamArtifact(artifact, 'f_record');
    const before = artifactBehaviour(first);
    const after = artifactBehaviour(second);
    // The two artifacts interpolate a different field's value into the same gate item, so they
    // decide different messages: one behaviour pin cannot stand for both.
    expect(after.behaviorHash).not.toBe(before.behaviorHash);
    const firstGate = before.rules.find((rule) => rule.ruleId === 'r_gate')?.ruleHash;
    const secondGate = after.rules.find((rule) => rule.ruleId === 'r_gate')?.ruleHash;
    expect(firstGate).toBeDefined();
    expect(secondGate).not.toBe(firstGate);
    // The rest of the artifact is untouched, so the difference is the argument binding alone.
    expect(after.rules.find((rule) => rule.ruleId === 'r_validate')?.ruleHash).toBe(
      before.rules.find((rule) => rule.ruleId === 'r_validate')?.ruleHash,
    );
  });
});
