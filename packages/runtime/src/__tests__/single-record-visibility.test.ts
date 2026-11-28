import { describe, expect, it } from 'vitest';
import { describeFormState, exportSubmission } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * A `visible` rule on a single record is one answer for its members, not a second semantics.
 *
 * The two artifacts below declare the same form: one hides the container (`f_vehicle`) and the
 * other hides each member (`f_vin`, `f_plate`). Their rule bodies and targets differ, so their
 * `RuleResult` entries cannot compare; the derived field state, blockers and submission can, and
 * those are the facts a host and a report read. The pair pins that the container form is the
 * authoring convenience the renderer places, not a different engine rule.
 */

const HAS_VEHICLE: CompiledField = {
  fieldId: 'f_has_vehicle',
  primitive: 'boolean',
  control: 'switch',
  labelKey: 'field.has_vehicle',
};

const VIN: CompiledField = {
  fieldId: 'f_vin',
  primitive: 'string',
  control: 'text',
  labelKey: 'field.vin',
};

const PLATE: CompiledField = {
  fieldId: 'f_plate',
  primitive: 'string',
  control: 'text',
  labelKey: 'field.plate',
};

/** The record form: one `onHide` on the container decides every member. */
const CONTAINER_FIELDS: readonly CompiledField[] = [
  HAS_VEHICLE,
  {
    fieldId: 'f_vehicle',
    primitive: 'record',
    labelKey: 'field.vehicle',
    onHide: 'exclude',
    fields: [VIN, PLATE],
  },
];

/** The per-member form: each member carries the policy the container carried. */
const MEMBER_FIELDS: readonly CompiledField[] = [
  HAS_VEHICLE,
  {
    fieldId: 'f_vehicle',
    primitive: 'record',
    labelKey: 'field.vehicle',
    fields: [
      { ...VIN, onHide: 'exclude' },
      { ...PLATE, onHide: 'exclude' },
    ],
  },
];

const CARRIER: CompiledRule = {
  ruleId: 'r_vin_required',
  kind: 'required',
  scope: 'field',
  fieldId: 'f_vin',
  evaluateOn: 'client',
  expr: { kind: 'literal', domain: 'boolean', value: true },
};

const CONTAINER_VISIBLE: CompiledRule = {
  ruleId: 'r_vehicle_visible',
  kind: 'visible',
  scope: 'field',
  fieldId: 'f_vehicle',
  evaluateOn: 'client',
  expr: { kind: 'path', path: 'f_has_vehicle' },
};

const MEMBER_VISIBLE: readonly CompiledRule[] = ['f_vin', 'f_plate'].map(
  (fieldId): CompiledRule => ({
    ruleId: `r_${fieldId}_visible`,
    kind: 'visible',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    expr: { kind: 'path', path: 'f_has_vehicle' },
  }),
);

function schema(fields: readonly CompiledField[], rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 'single_record_visibility',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules,
    layout: [
      {
        kind: 'section',
        titleKey: 'layout.vehicle',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_vehicle', colSpan: 1 }],
      },
    ],
  };
}

const CONTAINER_FORM = schema(CONTAINER_FIELDS, [CONTAINER_VISIBLE, CARRIER]);
const MEMBER_FORM = schema(MEMBER_FIELDS, [...MEMBER_VISIBLE, CARRIER]);

function record(vin: WireValue): Readonly<Record<string, WireValue>> {
  return {
    f_has_vehicle: true,
    f_vehicle: { f_vin: vin, f_plate: 'PLATE-1' },
  };
}

const REVEALED = record(null);
const HIDDEN = { ...REVEALED, f_has_vehicle: false };

/** Whether a member value travelled, read from the record the submission projection produced. */
function submittedMembers(submission: Readonly<Record<string, unknown>>): {
  readonly vin: boolean;
  readonly plate: boolean;
} {
  const vehicle = submission['f_vehicle'];
  if (typeof vehicle !== 'object' || vehicle === null || Array.isArray(vehicle)) {
    return { vin: false, plate: false };
  }
  return {
    vin: Object.hasOwn(vehicle, 'f_vin'),
    plate: Object.hasOwn(vehicle, 'f_plate'),
  };
}

/** The facts a host reads, with rule identities removed because the two forms spell them apart. */
function derive(compiled: CompiledSchema, values: Readonly<Record<string, WireValue>>) {
  const state = describeFormState(compiled, { values }, {});
  const fields = state.fields
    .filter((field) => field.fieldId === 'f_vin' || field.fieldId === 'f_plate')
    .map((field) => ({
      fieldId: field.fieldId,
      visible: field.visible,
      required: field.required,
      missingRequired: field.missingRequired,
      access: field.access,
    }));
  const blockers = state.blockers.map((blocker) => ({
    kind: blocker.kind,
    ...(blocker.kind === 'required' ? { fieldId: blocker.fieldId } : {}),
  }));
  return {
    status: state.report.status,
    fields,
    blockers,
    verdict: state.verdict,
    submitted: submittedMembers(exportSubmission(compiled, { values }, {})),
  };
}

describe('a visible rule on a single record', () => {
  it('hides every member and excludes the container from the submission', () => {
    const answer = derive(CONTAINER_FORM, HIDDEN);
    expect(answer.fields.map((field) => field.visible)).toEqual([false, false]);
    expect(answer.blockers).toEqual([]);
    expect(answer.submitted).toEqual({ vin: false, plate: false });
  });

  it('reveals every member and makes a member requirement bind', () => {
    const answer = derive(CONTAINER_FORM, REVEALED);
    expect(answer.fields.map((field) => field.visible)).toEqual([true, true]);
    expect(answer.blockers).toEqual([{ kind: 'required', fieldId: 'f_vin' }]);
    expect(answer.submitted).toEqual({ vin: true, plate: true });
  });

  it.each([
    ['hidden', HIDDEN],
    ['revealed', REVEALED],
  ])('produces the same derived answer as one rule per member when %s', (_label, values) => {
    expect(derive(CONTAINER_FORM, values)).toEqual(derive(MEMBER_FORM, values));
  });
});

/** A scalar form whose document declares the hiding policy, with one member that overrides it. */
const POLICY_FIELDS: readonly CompiledField[] = [
  HAS_VEHICLE,
  { fieldId: 'f_kept', primitive: 'string', control: 'text', onHide: 'preserve' },
  { fieldId: 'f_dropped', primitive: 'string', control: 'text' },
];

function policyForm(onHide: 'preserve' | 'exclude'): CompiledSchema {
  return {
    schemaId: 'single_record_policy',
    schemaVersion: 1,
    exprVersion: 1,
    fields: POLICY_FIELDS,
    rules: ['f_kept', 'f_dropped'].map(
      (fieldId): CompiledRule => ({
        ruleId: `r_${fieldId}_visible`,
        kind: 'visible',
        scope: 'field',
        fieldId,
        evaluateOn: 'client',
        expr: { kind: 'path', path: 'f_has_vehicle' },
      }),
    ),
    onHide,
  };
}

const POLICY_VALUES = { f_has_vehicle: false, f_kept: 'KEEP', f_dropped: 'DROP' } as const;

describe('the document’s onHide policy and the field that overrides it', () => {
  it('drops a hidden field that states no policy of its own under an excluded document', () => {
    // `[CANON-6.1.5]`: an absent member inherits the document's policy, so `exclude` drops
    // every hidden field the artifact did not explicitly preserve.
    expect(exportSubmission(policyForm('exclude'), { values: POLICY_VALUES }, {})).toEqual({
      f_has_vehicle: false,
      f_kept: 'KEEP',
    });
  });

  it('keeps a hidden field under a preserved document whatever its own policy says', () => {
    expect(exportSubmission(policyForm('preserve'), { values: POLICY_VALUES }, {})).toEqual({
      f_has_vehicle: false,
      f_kept: 'KEEP',
      f_dropped: 'DROP',
    });
  });

  it('keeps the captured values in the derived state under either policy', () => {
    // The policy decides only what a submission carries; hiding never destroys the value.
    for (const onHide of ['preserve', 'exclude'] as const) {
      const form = describeFormState(policyForm(onHide), { values: POLICY_VALUES }, {});
      for (const fieldId of ['f_kept', 'f_dropped']) {
        const field = form.fields.find((entry) => entry.fieldId === fieldId);
        expect(field?.visible).toBe(false);
        expect(field?.value).toEqual({
          kind: 'value',
          value: fieldId === 'f_kept' ? 'KEEP' : 'DROP',
        });
      }
      expect(form.blockers).toEqual([]);
    }
  });
});
