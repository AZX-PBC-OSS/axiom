// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle, FormSummary, Proposal } from '@azx-pbc/axiom-react';
import { toEngineOperations } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  EngineFieldState,
  EngineOperation,
  EvaluatedSuggestion,
  FormBlocker,
  MoneyValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { FIXTURES, admitFixture } from '@azx-pbc/example-shared/fixtures';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';
import { usStatesLoader } from '../host-options';

/**
 * The three canonical configurators, over the committed corpus artifacts.
 *
 * The corpus seals the evaluation report, so the facts these tests pin are the ones the report
 * cannot state: the availability answer for every offered code, the readiness verdict, and what
 * a host's proposal actually commits. Every record here is the fixture's own vector, and every
 * write is the one the document offers, so the assertions describe the artifact rather than a
 * hand-built approximation of it.
 */

afterEach(cleanup);

/** One mounted fixture, driven through the form handle a host holds. */
interface Mounted {
  readonly form: () => FormHandle;
  readonly summary: () => FormSummary;
  readonly field: (fieldId: string, rowKey?: string | number) => EngineFieldState;
}

function admitted(name: string): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`no ${name} fixture`);
  const admission = admitFixture(source);
  if (admission.kind !== 'ready') throw new Error(`${name} was refused`);
  return admission;
}

/** Every field the artifact declares, a repeating record's members included. */
function editableAccess(field: readonly CompiledField[]): readonly {
  readonly fieldId: string;
  readonly access: 'read_write';
}[] {
  const entries: { fieldId: string; access: 'read_write' }[] = [];
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      entries.push({ fieldId: field.fieldId, access: 'read_write' });
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(field);
  return entries;
}

/**
 * Mounts one committed fixture.
 *
 * The access answer is the example host's own (every declared binding is writable), the lookup
 * store is the one the fixture's dataset was admitted into, and the host option source is the
 * delivery list the Web example serves.
 */
function mount(name: string, values?: Readonly<Record<string, WireValue>>): Mounted {
  const fixture = admitted(name);
  let handle: FormHandle | undefined;
  function Capture(): null {
    handle = useForm();
    return null;
  }
  render(
    <FormProvider
      compiled={fixture.artifact}
      initialValues={values ?? wireValuesOf(fixture)}
      idPrefix="configurator"
      access={editableAccess(fixture.artifact.fields)}
      env={{ ...fixture.vector.env, lookup: fixture.store }}
      {...(fixture.vector.input.context === undefined
        ? {}
        : { context: fixture.vector.input.context })}
      optionSources={{ us_states: usStatesLoader }}
    >
      <Capture />
    </FormProvider>,
  );
  const form = (): FormHandle => {
    if (handle === undefined) throw new Error('the session did not mount');
    return handle;
  };
  return {
    form,
    summary: () => form().getState(),
    field: (fieldId, rowKey) => form().getField(fieldId, rowKey),
  };
}

/** The vector's record, as the wires the session opens with. */
function wireValuesOf(fixture: AdmittedFixture): Readonly<Record<string, WireValue>> {
  return fixture.artifact.fields.reduce<Record<string, WireValue>>((wire, field) => {
    const raw = fixture.vector.input.values[field.fieldId];
    if (raw === undefined) return wire;
    switch (field.primitive) {
      case 'money': {
        const money = raw as { readonly minor: string; readonly currency: string };
        wire[field.fieldId] = {
          minor: money.minor,
          currency: money.currency,
          scale: field.scale ?? 2,
        };
        return wire;
      }
      default:
        wire[field.fieldId] = raw as WireValue;
        return wire;
    }
  }, {});
}

/** The value a binding holds, computed or committed. */
function valueOf(field: EngineFieldState): WireValue | undefined {
  if (field.computation.kind === 'value') return field.computation.value;
  return field.value.kind === 'value' ? field.value.value : undefined;
}

/** The minor units of a money value the record computed. */
function minorOf(field: EngineFieldState): string | undefined {
  const value = valueOf(field);
  if (!isMoney(value)) return undefined;
  return value.minor;
}

/** Whether a wire value is a money amount. */
function isMoney(value: WireValue | undefined): value is MoneyValue {
  return isRecord(value) && typeof value['minor'] === 'string';
}

/** Whether a wire value is a record rather than a list or a scalar. */
function isRecord(value: WireValue | undefined): value is Readonly<Record<string, WireValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every blocker of one arm. */
function blockersOf(summary: FormSummary, kind: FormBlocker['kind']): readonly FormBlocker[] {
  return summary.blockers.filter((blocker) => blocker.kind === kind);
}

/** The alternatives one blocker offers, which only the two authoring arms can. */
function suggestionsOf(blocker: FormBlocker): readonly EvaluatedSuggestion[] {
  switch (blocker.kind) {
    case 'rule':
    case 'unavailableOption':
      return blocker.suggestions ?? [];
    default:
      return [];
  }
}

/** The single alternative one blocker offers, as the operations a host applies. */
function alternative(
  blocker: FormBlocker,
  labelKey: string,
): readonly ReturnType<typeof toEngineOperations>[number][] {
  const suggested = suggestionsOf(blocker).find((entry) => entry.labelKey === labelKey);
  if (suggested === undefined) {
    throw new Error(`the blocker offers no ${labelKey} alternative`);
  }
  return toEngineOperations(suggested.operations, 'user');
}

/** Derives one change set the way the confirmation dialog does, committing nothing. */
function propose(target: Mounted, operations: readonly EngineOperation[]): Proposal {
  let derived: Proposal | undefined;
  act(() => {
    const proposed = target.form().propose(operations);
    if (proposed.outcome === 'refused') {
      throw new Error(`the change set was refused: ${proposed.code}`);
    }
    derived = proposed;
  });
  if (derived === undefined) throw new Error('the change set was not derived');
  return derived;
}

/** Commits one change set through the handle's apply door. */
function commit(target: Mounted, proposal: Proposal): void {
  act(() => {
    const outcome = target.form().applyProposal(proposal);
    if (outcome.outcome !== 'committed') throw new Error('the commit was refused');
  });
}

/** Applies one alternative the way the confirmation dialog does, and returns its change set. */
function applyAlternative(target: Mounted, blocker: FormBlocker, labelKey: string): Proposal {
  const proposal = propose(target, alternative(blocker, labelKey));
  commit(target, proposal);
  return proposal;
}

describe('the laptop configurator', () => {
  it('charges the California rate on the subtotal and adds shipping to the total', () => {
    const laptop = mount('laptop');
    expect(valueOf(laptop.field('f_tax_rate'))).toBe('0.0725');
    expect(minorOf(laptop.field('f_subtotal'))).toBe('144800');
    expect(minorOf(laptop.field('f_shipping_cost'))).toBe('0');
    expect(minorOf(laptop.field('f_tax'))).toBe('10498');
    expect(minorOf(laptop.field('f_total'))).toBe('155298');
    expect(laptop.summary().verdict).toBe('SUBMIT');
  });

  it('charges the Texas rate, with the expedited shipping cost in the total', () => {
    const laptop = mount('laptop', {
      ...wireValuesOf(admitted('laptop')),
      f_state: 'TX',
      f_zip: '78701',
      f_shipping: 'expedited',
    });
    expect(valueOf(laptop.field('f_tax_rate'))).toBe('0.0825');
    expect(minorOf(laptop.field('f_shipping_cost'))).toBe('2500');
    // Tax is charged on the subtotal only: the expedited fee is not in the taxable base.
    expect(minorOf(laptop.field('f_tax'))).toBe('11946');
    expect(minorOf(laptop.field('f_total'))).toBe('159246');
  });

  it('reads a zero rate as a rate, not as a missing table row', () => {
    const laptop = mount('laptop', {
      ...wireValuesOf(admitted('laptop')),
      f_state: 'OR',
      f_zip: '97201',
    });
    expect(valueOf(laptop.field('f_tax_rate'))).toBe('0');
    expect(minorOf(laptop.field('f_tax'))).toBe('0');
    expect(minorOf(laptop.field('f_total'))).toBe('144800');
    expect(blockersOf(laptop.summary(), 'rule')).toEqual([]);
    expect(laptop.summary().verdict).toBe('SUBMIT');
  });

  it('names the unknown ZIP and never reads the total as a zero-tax total', () => {
    const laptop = mount('laptop', {
      ...wireValuesOf(admitted('laptop')),
      f_state: 'CA',
      f_zip: '00000',
    });
    const blocker = blockersOf(laptop.summary(), 'rule').find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_zip_in_table',
    );
    expect(blocker).toMatchObject({
      kind: 'rule',
      ruleId: 'r_zip_in_table',
      messageKey: 'validate.zip_not_in_table',
      params: { zip: '00000' },
    });
    // The rate is undecided, so neither the tax nor the total is a value: a total of zero would
    // read as a jurisdiction that charges nothing.
    expect(laptop.field('f_tax_rate').computation).toMatchObject({ kind: 'undetermined' });
    expect(laptop.field('f_total').computation).toMatchObject({ kind: 'undetermined' });
    expect(laptop.summary().verdict).toBe('BLOCKED');
  });

  it('leaves both carrier methods undetermined while the unanswered required state blocks the record', () => {
    const values = wireValuesOf(admitted('laptop'));
    const laptop = mount('laptop', { ...values, f_state: null, f_shipping: 'standard' });

    const shipping = laptop.field('f_shipping');
    expect(shipping.unavailableOptions).toEqual([
      { code: 'standard', state: 'undetermined', cause: 'unknown' },
      { code: 'expedited', state: 'undetermined', cause: 'unknown' },
    ]);
    // The held code is undecided, not refused: it is not an `invalidOption`, and it is not an
    // `unavailableOption` blocker either. It is stated as an open question naming the field, the
    // code and the cause, which is the availability verdict a reader can act on.
    expect(blockersOf(laptop.summary(), 'invalidOption')).toEqual([]);
    expect(blockersOf(laptop.summary(), 'unavailableOption')).toEqual([]);
    expect(laptop.summary().undeterminedChecks).toContainEqual({
      kind: 'unavailableOption',
      fieldId: 'f_shipping',
      code: 'standard',
      labelKey: 'option.shipping.standard',
      cause: 'unknown',
    });
    expect(laptop.summary().undeterminedChecks).toContainEqual(
      expect.objectContaining({ kind: 'rule', ruleId: 'r_shipping_serves_state' }),
    );
    // The verdict is decided by the unanswered state, which is a required answer: an undecided
    // check refuses the submission too, and a decided failure is the stronger statement.
    expect(laptop.summary().verdict).toBe('BLOCKED');
    expect(laptop.summary().blockers).toEqual([
      { kind: 'required', fieldId: 'f_state', messageKey: 'validate.state_required' },
    ]);
  });

  it('refuses both carrier methods in Hawaii, and pickup clears the rule and the refusal', () => {
    const hawaii = mount('laptop', {
      ...wireValuesOf(admitted('laptop')),
      f_state: 'HI',
      f_zip: '96813',
      f_shipping: 'standard',
    });
    const rule = blockersOf(hawaii.summary(), 'rule').find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_shipping_serves_state',
    );
    expect(rule).toMatchObject({
      kind: 'rule',
      ruleId: 'r_shipping_serves_state',
      fieldId: 'f_shipping',
      messageKey: 'validate.shipping_unavailable',
      suggestions: [{ labelKey: 'suggest.pickup' }],
    });
    // The value is retained and refused: readiness names the code the record holds.
    expect(hawaii.field('f_shipping').unavailableOptions).toEqual([
      {
        code: 'standard',
        state: 'unavailable',
        messageKey: 'option.shipping.standard.reason',
      },
      {
        code: 'expedited',
        state: 'unavailable',
        messageKey: 'option.shipping.expedited.reason',
      },
    ]);
    expect(blockersOf(hawaii.summary(), 'unavailableOption')).toMatchObject([
      {
        kind: 'unavailableOption',
        fieldId: 'f_shipping',
        code: 'standard',
        messageKey: 'option.shipping.standard.reason',
        suggestions: [
          {
            labelKey: 'suggest.pickup',
            operations: [{ kind: 'value', ref: { fieldId: 'f_shipping' }, value: 'pickup' }],
          },
        ],
      },
    ]);
    expect(hawaii.summary().verdict).toBe('BLOCKED');
    if (rule === undefined) throw new Error('the shipping rule did not fail');

    const proposal = applyAlternative(hawaii, rule, 'suggest.pickup');
    // One committed change set clears the rule and the availability refusal together.
    expect(proposal.delta.clearedBlockers.map((entry) => entry.kind).sort()).toEqual([
      'rule',
      'unavailableOption',
    ]);
    expect(hawaii.summary().blockers).toEqual([]);
    expect(hawaii.summary().verdict).toBe('SUBMIT');
    expect(valueOf(hawaii.field('f_shipping'))).toBe('pickup');
    expect(minorOf(hawaii.field('f_shipping_cost'))).toBe('0');
  });

  it('refuses an expedited method held for Alaska the same way', () => {
    const alaska = mount('laptop', {
      ...wireValuesOf(admitted('laptop')),
      f_state: 'AK',
      f_zip: '99501',
      f_shipping: 'expedited',
    });
    expect(alaska.field('f_shipping').unavailableOptions).toContainEqual({
      code: 'expedited',
      state: 'unavailable',
      messageKey: 'option.shipping.expedited.reason',
    });
    expect(blockersOf(alaska.summary(), 'unavailableOption')).toMatchObject([
      { code: 'expedited', messageKey: 'option.shipping.expedited.reason' },
    ]);
    expect(
      blockersOf(alaska.summary(), 'rule').map((entry) =>
        entry.kind === 'rule' ? entry.ruleId : entry.kind,
      ),
    ).toContain('r_shipping_serves_state');
  });

  it('reports the mid-checkout state change as both a new refusal and a shipping rule failure', () => {
    const laptop = mount('laptop', {
      ...wireValuesOf(admitted('laptop')),
      f_state: 'CA',
      f_zip: '90210',
      f_shipping: 'expedited',
    });
    expect(laptop.summary().verdict).toBe('SUBMIT');
    // Subtotal 1448.00, expedited 25.00, tax 104.98 on the subtotal alone.
    expect(minorOf(laptop.field('f_total'))).toBe('157798');

    // The order was mainland when the expedited method was chosen; the state then moves.
    act(() => {
      laptop.form().setValue('f_state', 'HI');
    });

    // The chosen value is retained, and both the rule and the availability answer state it.
    expect(valueOf(laptop.field('f_shipping'))).toBe('expedited');
    expect(laptop.field('f_shipping').unavailableOptions).toContainEqual({
      code: 'expedited',
      state: 'unavailable',
      messageKey: 'option.shipping.expedited.reason',
    });
    const rule = blockersOf(laptop.summary(), 'rule').find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_shipping_serves_state',
    );
    expect(rule).toBeDefined();
    expect(laptop.summary().verdict).toBe('BLOCKED');

    const refusal = blockersOf(laptop.summary(), 'unavailableOption')[0];
    if (refusal === undefined) throw new Error('no availability refusal to clear');

    // Declining the proposal writes nothing: the same blockers stand on the same values.
    const pending = propose(laptop, alternative(refusal, 'suggest.pickup'));
    expect(pending.delta.clearedBlockers.map((entry) => entry.kind).sort()).toEqual([
      'rule',
      'unavailableOption',
    ]);
    expect(pending.delta.changedComputations.map((change) => change.fieldId).sort()).toEqual([
      'f_shipping_cost',
      'f_total',
    ]);
    act(() => {
      laptop.form().discardProposal(pending);
    });
    expect(laptop.summary().blockers).toHaveLength(2);
    expect(valueOf(laptop.field('f_shipping'))).toBe('expedited');

    // Accepting it clears both and recomputes the shipping cost and the total.
    applyAlternative(laptop, refusal, 'suggest.pickup');
    expect(laptop.summary().blockers).toEqual([]);
    expect(laptop.summary().verdict).toBe('SUBMIT');
    expect(valueOf(laptop.field('f_shipping'))).toBe('pickup');
    expect(minorOf(laptop.field('f_shipping_cost'))).toBe('0');
    expect(minorOf(laptop.field('f_total'))).toBe('155298');
  });
});

describe('the car configurator', () => {
  it('refuses the 21 inch wheels on the Base trim and offers both repairs', () => {
    const car = mount('car');
    expect(car.field('f_wheels').unavailableOptions).toEqual([
      {
        code: 'w21',
        state: 'unavailable',
        messageKey: 'option.wheels.w21_reason',
      },
    ]);
    const rule = blockersOf(car.summary(), 'rule')[0];
    expect(rule).toMatchObject({
      kind: 'rule',
      ruleId: 'r_wheels_need_sport',
      fieldId: 'f_wheels',
      messageKey: 'validate.wheels_need_sport',
    });
    expect(rule === undefined ? [] : suggestionsOf(rule).map((entry) => entry.labelKey)).toEqual([
      'suggest.trim_sport',
      'suggest.wheels_19',
      'suggest.dealer_fits_wheels',
    ]);
    expect(minorOf(car.field('f_price'))).toBe('3850000');
  });

  it('recomputes the price when the Sport trim clears the refusal', () => {
    const car = mount('car');
    const rule = blockersOf(car.summary(), 'rule')[0];
    if (rule === undefined) throw new Error('the wheels rule did not fail');
    const proposal = applyAlternative(car, rule, 'suggest.trim_sport');
    expect(proposal.delta.changedComputations).toMatchObject([
      {
        fieldId: 'f_price',
        before: { minor: '3850000', currency: 'USD', scale: 2 },
        after: { minor: '4450000', currency: 'USD', scale: 2 },
      },
    ]);
    expect(car.summary().blockers).toEqual([]);
    // No offered code is refused once the Sport trim holds, so the answer is absent entirely.
    expect(car.field('f_wheels').unavailableOptions).toBeUndefined();
    expect(minorOf(car.field('f_price'))).toBe('4450000');
  });

  it('chooses the 19 inch wheels instead, and the price drops to the Base trim', () => {
    const car = mount('car');
    const refusal = blockersOf(car.summary(), 'unavailableOption')[0];
    if (refusal === undefined) throw new Error('the wheels were not refused');
    applyAlternative(car, refusal, 'suggest.wheels_19');
    expect(valueOf(car.field('f_wheels'))).toBe('w19');
    expect(minorOf(car.field('f_price'))).toBe('3600000');
    expect(car.summary().blockers).toEqual([]);
  });
});

describe('the home upgrade configurator', () => {
  it('states the row and array failures with the alternative each one clears', () => {
    const home = mount('home-upgrade');
    const rules = blockersOf(home.summary(), 'rule');
    const rowRule = rules.find((entry) => entry.kind === 'rule' && entry.ruleId === 'r_work_cap');
    const arrayRule = rules.find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_heat_pump_quoted',
    );
    // The row rule names the row that failed, not the first row.
    expect(rowRule).toMatchObject({
      rowKey: 'solar_thermal',
      messageKey: 'validate.work_over_cap',
    });
    expect(
      rowRule === undefined ? [] : suggestionsOf(rowRule).map((entry) => entry.labelKey),
    ).toEqual(['suggest.remove_work']);
    expect(arrayRule).toMatchObject({
      fieldId: 'f_works',
      messageKey: 'validate.heat_pump_quoted',
    });
    expect(
      arrayRule === undefined ? [] : suggestionsOf(arrayRule).map((entry) => entry.labelKey),
    ).toEqual(['suggest.add_heat_pump']);
    // The server-tier eligibility rule is cleared locally and undecided here: the device states
    // the deferral, and the client's own failures are what blocks the record.
    expect(home.summary().hasDeferredChecks).toBe(true);
    expect(rules.map((entry) => (entry.kind === 'rule' ? entry.ruleId : entry.kind))).not.toContain(
      'r_grant_eligibility',
    );
    expect(home.summary().verdict).toBe('BLOCKED');
  });

  it('clears the failed row by removing it, leaving the grant and the other work intact', () => {
    const home = mount('home-upgrade');
    const rowRule = blockersOf(home.summary(), 'rule').find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_work_cap',
    );
    if (rowRule === undefined) throw new Error('the row rule did not fail');
    const proposal = applyAlternative(home, rowRule, 'suggest.remove_work');
    expect(proposal.delta.structuralChanges).toMatchObject([
      { kind: 'removeRow', fieldId: 'f_works', rowKey: 'solar_thermal' },
    ]);
    expect(home.field('f_works').rows?.map((row) => row.rowKey)).toEqual(['loft_insulation']);
    expect(minorOf(home.field('f_grant'))).toBe('600000');
    expect(
      blockersOf(home.summary(), 'rule').map((entry) =>
        entry.kind === 'rule' ? entry.ruleId : entry.kind,
      ),
    ).toEqual(['r_heat_pump_quoted']);
  });

  it('clears the missing quote by appending the row the document offers', () => {
    const home = mount('home-upgrade');
    const arrayRule = blockersOf(home.summary(), 'rule').find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_heat_pump_quoted',
    );
    if (arrayRule === undefined) throw new Error('the array rule did not fail');
    applyAlternative(home, arrayRule, 'suggest.add_heat_pump');
    expect(home.field('f_works').rows?.map((row) => row.rowKey)).toEqual([
      'loft_insulation',
      'solar_thermal',
      'heat_pump_install',
    ]);
    expect(
      blockersOf(home.summary(), 'rule').map((entry) =>
        entry.kind === 'rule' ? entry.ruleId : entry.kind,
      ),
    ).toEqual(['r_work_cap']);
  });

  it('drops the claimed grant and clears its local failures without rewriting heating', () => {
    const home = mount('home-upgrade');
    act(() => {
      home.form().setValue('f_heating', 'gas_boiler');
    });
    const refusal = blockersOf(home.summary(), 'unavailableOption')[0];
    if (refusal === undefined) throw new Error('the grant was not refused');

    const proposal = applyAlternative(home, refusal, 'suggest.drop_grant');

    expect(valueOf(home.field('f_subsidy'))).toBe(false);
    expect(valueOf(home.field('f_heating'))).toBe('gas_boiler');
    expect(proposal.delta.changedComputations).toMatchObject([
      {
        fieldId: 'f_grant',
        before: { minor: '600000', currency: 'GBP', scale: 2 },
        after: { minor: '0', currency: 'GBP', scale: 2 },
      },
    ]);
    expect(home.summary().blockers).toEqual([]);
    expect(home.summary().hasDeferredChecks).toBe(true);
  });

  it('refuses the grant for a gas boiler and offers the heating switch that clears it', () => {
    const home = mount('home-upgrade');
    // A gas boiler with the grant claimed: the option is refused with its reason, and the rule
    // that asks for the heat pump offers the write that changes the answer.
    act(() => {
      home.form().setValue('f_heating', 'gas_boiler');
    });
    expect(home.field('f_subsidy').unavailableOptions).toEqual([
      { code: 'true', state: 'unavailable', messageKey: 'option.subsidy.reason' },
    ]);
    expect(blockersOf(home.summary(), 'unavailableOption')).toMatchObject([
      { fieldId: 'f_subsidy', code: 'true', messageKey: 'option.subsidy.reason' },
    ]);
    const needsPump = blockersOf(home.summary(), 'rule').find(
      (entry) => entry.kind === 'rule' && entry.ruleId === 'r_grant_needs_heat_pump',
    );
    expect(needsPump).toMatchObject({ messageKey: 'validate.grant_needs_heat_pump' });
    if (needsPump === undefined) throw new Error('the heating rule did not fail');

    applyAlternative(home, needsPump, 'suggest.heating_heat_pump');
    expect(valueOf(home.field('f_heating'))).toBe('heat_pump');
    // The grant's own two failures clear; the quoted-work failures this record also carries are
    // untouched, which is why the change set names exactly the blocker it was offered for.
    expect(blockersOf(home.summary(), 'unavailableOption')).toEqual([]);
    expect(
      blockersOf(home.summary(), 'rule').map((entry) =>
        entry.kind === 'rule' ? entry.ruleId : entry.kind,
      ),
    ).toEqual(expect.arrayContaining(['r_work_cap', 'r_heat_pump_quoted']));
    expect(
      blockersOf(home.summary(), 'rule').some(
        (entry) => entry.kind === 'rule' && entry.ruleId === 'r_grant_needs_heat_pump',
      ),
    ).toBe(false);
  });
});
