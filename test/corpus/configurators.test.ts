import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  createEngine,
  describeFormState,
  evaluate,
  parseRestrictedJson,
  toEngineOperations,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  LookupTableDocument,
  RuleResult,
  SuggestedOperation,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { describe, expect, it } from 'vitest';

/**
 * The three configurator documents, evaluated as the corpus commits them.
 *
 * The vectors pin the reports; this suite pins what the reports mean, so a document that still
 * compiled to the same bytes while a reader would draw a different conclusion fails here. The
 * tax is checked against the rate the table resolved rather than against the number the vector
 * states, the zero-rate and missing-row vectors are compared on the facts that separate them,
 * and the alternatives are read beside the artifact so an access omission shows up as the
 * difference between what the document declares and what the report states.
 *
 * Availability is not a report fact (`RULES-7.1.2`), so the vectors cannot state it. Where an
 * alternative's own contract is to clear an unavailable-option blocker, this suite drives the
 * derived state and the engine apply path directly.
 */

const corpusDirectory = path.resolve(import.meta.dirname, '../../spec/corpus/business-process');

type FixtureName = 'laptop' | 'car' | 'home-upgrade';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be a JSON object`);
  return value;
}

function list(value: unknown, at: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
  return value;
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

function readJson(file: string): unknown {
  return parseRestrictedJson(readFileSync(file, 'utf8'));
}

function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields'])
  );
}

function artifactOf(name: FixtureName): CompiledSchema {
  const parsed = readJson(path.join(corpusDirectory, name, 'artifact.json'));
  if (!isCompiledSchema(parsed)) throw new Error(`${name}/artifact.json is not a compiled schema`);
  return parsed;
}

/** The table documents the fixture's declared sources compile to. */
function tablesOf(name: FixtureName): readonly LookupTableDocument[] {
  const pin = record(readJson(path.join(corpusDirectory, name, 'fixture.json')), `${name}/pin`);
  const declared = list(pin['datasets'], `${name}/pin $.datasets`);
  if (declared.length === 0) return [];
  const installation = compileDatasetInstallation(
    declared.map((entry, index) => {
      const at = `${name}/pin $.datasets[${String(index)}]`;
      const file = text(record(entry, at)['file'], `${at}.file`);
      return {
        format: 'json' as const,
        text: readFileSync(path.join(corpusDirectory, name, file), 'utf8'),
      };
    }),
  );
  if (!installation.ok) throw new Error(`${name}: its dataset sources do not compile`);
  // The catalog the corpus tool installs is the one the sources compile to, so a fixture cannot
  // compile its artifact against one table and answer its vectors from another.
  const committed = record(
    readJson(path.join(corpusDirectory, name, 'dataset.json')),
    `${name}/dataset.json`,
  );
  expect(list(committed['tables'], `${name}/dataset.json $.tables`).map(canonicalHash)).toEqual(
    installation.datasets.map((dataset) => canonicalHash(dataset.document)),
  );
  return installation.datasets.map((dataset) => dataset.document);
}

interface AnsweredVector {
  readonly report: EvaluationReport;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
}

/** One committed vector, answered by the committed artifact and the fixture's own tables. */
function answer(name: FixtureName, file = 'vector.json'): AnsweredVector {
  const vector = record(readJson(path.join(corpusDirectory, name, file)), `${name}/${file}`);
  const input = toEvaluationInput(vector['input']);
  const env = toEvaluationEnv(vector['env']);
  const tables = tablesOf(name);
  const report = evaluate(
    artifactOf(name),
    input,
    tables.length === 0 ? env : { ...env, lookup: new MemoryLookupStore(tables) },
  );
  return { report, input, env };
}

function ruleOf(report: EvaluationReport, ruleId: string): RuleResult {
  const found = report.rules.find((rule) => rule.ruleId === ruleId);
  if (found === undefined) throw new Error(`the report states no result for ${ruleId}`);
  return found;
}

/** The same record with one answer masked, so an empty-value guard must not decide it. */
function withMasked(answered: AnsweredVector, fieldId: string): EvaluationInput {
  const { input } = answered;
  const overlay = input.overlay;
  if (overlay === undefined) throw new Error(`${fieldId}: the vector states no access overlay`);
  return toEvaluationInput({
    ...input,
    overlay: {
      ...overlay,
      accessVersion: overlay.accessVersion + 1,
      rules: [{ kind: 'exact', match: fieldId, access: 'masked' }],
    },
  });
}

/** The same record with one answer redacted, whose presence is deliberately not confirmed. */
function withRedacted(answered: AnsweredVector, fieldId: string): EvaluationInput {
  return toEvaluationInput({
    ...answered.input,
    redacted: [{ fieldId }],
  });
}

/** The money value one result carries, as its minor units. */
function minorOf(value: WireValue | null | undefined, at: string): string {
  return text(record(value, at)['minor'], `${at}.minor`);
}

/** An exact decimal as a fraction, so a tax is compared as arithmetic rather than as a constant. */
function ratioOf(decimal: string): { readonly numerator: bigint; readonly denominator: bigint } {
  const [whole = '0', fraction = ''] = decimal.split('.');
  return {
    numerator: BigInt(`${whole}${fraction}`),
    denominator: 10n ** BigInt(fraction.length),
  };
}

/** Every operation every stated alternative carries, in report order. */
function operationsOf(report: EvaluationReport, ruleId: string): readonly SuggestedOperation[] {
  const suggestions = ruleOf(report, ruleId).suggestions ?? [];
  return suggestions.flatMap((suggestion) => suggestion.operations);
}

describe('the laptop tax is the subtotal times the rate the ZIP prefix resolved', () => {
  it.each([
    ['vector.json', '0.0725'],
    ['texas.vector.json', '0.0825'],
    ['oregon.vector.json', '0'],
  ] as const)(
    '%s charges that rate on the subtotal and adds every part to the total',
    (file, rate) => {
      const { report } = answer('laptop', file);
      const subtotal = minorOf(ruleOf(report, 'r_subtotal').value, 'r_subtotal');
      const shipping = minorOf(ruleOf(report, 'r_shipping_cost').value, 'r_shipping_cost');
      const tax = minorOf(ruleOf(report, 'r_tax').value, 'r_tax');
      const total = minorOf(ruleOf(report, 'r_total').value, 'r_total');
      expect(ruleOf(report, 'r_tax_rate').value).toBe(rate);

      // The rate is applied to the subtotal alone. The Texas vector carries a shipping cost, so
      // the same equation holding there is what rules out a tax on the shipping too.
      const { numerator, denominator } = ratioOf(rate);
      expect(BigInt(tax) * denominator, 'tax is the subtotal times the rate').toBe(
        BigInt(subtotal) * numerator,
      );
      expect(BigInt(total), 'the total is the subtotal, the shipping and the tax').toBe(
        BigInt(subtotal) + BigInt(shipping) + BigInt(tax),
      );
    },
  );

  it('adds the shipping cost Texas alone carries, untaxed', () => {
    const { report } = answer('laptop', 'texas.vector.json');
    expect(minorOf(ruleOf(report, 'r_subtotal').value, 'r_subtotal')).toBe('144800');
    expect(minorOf(ruleOf(report, 'r_shipping_cost').value, 'r_shipping_cost')).toBe('2500');
    expect(minorOf(ruleOf(report, 'r_tax').value, 'r_tax')).toBe('11946');
    expect(minorOf(ruleOf(report, 'r_total').value, 'r_total')).toBe('159246');
  });

  it('resolves the Texas ZIP the downstream scenario matrix pins', () => {
    const { input, env } = answer('laptop', 'texas.vector.json');
    const report = evaluate(
      artifactOf('laptop'),
      { ...input, values: { ...input.values, f_zip: '78701' } },
      { ...env, lookup: new MemoryLookupStore(tablesOf('laptop')) },
    );
    expect(ruleOf(report, 'r_tax_rate').value).toBe('0.0825');
    expect(ruleOf(report, 'r_zip_in_table').status).toBe('PASS');
  });

  it('resolves the rate from the ZIP prefix and records the row it matched', () => {
    const { report } = answer('laptop', 'vector.json');
    expect(report.lookups).toHaveLength(1);
    expect(report.lookups[0]).toMatchObject({
      tableId: 't_zip_tax_rates',
      tableVersion: 1,
      key: ['902'],
      hit: true,
      matchedRowId: 'row_902',
    });
  });
});

describe('a zero rate and a missing row are different answers', () => {
  it('charges nothing where a row resolved a zero rate, and blocks nothing', () => {
    const { report } = answer('laptop', 'oregon.vector.json');
    expect(ruleOf(report, 'r_tax_rate').value).toBe('0');
    expect(minorOf(ruleOf(report, 'r_tax').value, 'r_tax')).toBe('0');
    expect(minorOf(ruleOf(report, 'r_total').value, 'r_total')).toBe('144800');
    expect(ruleOf(report, 'r_zip_in_table').status).toBe('PASS');
    expect(report.lookups[0]).toMatchObject({ hit: true, matchedRowId: 'row_972' });
    expect(report.status).toBe('PASS');
  });

  it('states no rate, no tax and no total where no row matched, and names the code', () => {
    const { report } = answer('laptop', 'unknown-zip.vector.json');
    expect(ruleOf(report, 'r_tax_rate').value).toBeNull();
    expect(ruleOf(report, 'r_tax').value).toBeNull();
    // A missing row is never a zero-tax total: the total is absent, not zero.
    expect(ruleOf(report, 'r_total').value).toBeNull();
    expect(report.lookups[0]).toMatchObject({ key: ['100'], hit: false, matchedRowId: null });
    const rule = ruleOf(report, 'r_zip_in_table');
    expect(rule.status).toBe('FAIL');
    expect(rule.params).toEqual({ zip: '10001' });
    expect(report.status).toBe('FAIL');
  });

  it.each([
    ['absent', {}],
    ['null', { f_zip: null }],
    // A cleared text control usually writes `""` rather than null: the code is there and empty, so
    // the length rule answers it and the table miss stays quiet.
    ['empty', { f_zip: '' }],
  ] as const)(
    'leaves a %s ZIP to the required rule instead of inventing a table miss',
    (_label, zip) => {
      const { input, env } = answer('laptop', 'vector.json');
      const partial = { ...input, values: { f_state: 'CA', ...zip } };
      const state = describeFormState(artifactOf('laptop'), partial, {
        ...env,
        lookup: new MemoryLookupStore(tablesOf('laptop')),
      });
      // An empty code is present, so the length rule is the one that answers it.
      expect(
        state.blockers.filter(
          (blocker) => blocker.kind === 'required' && blocker.fieldId === 'f_zip',
        ),
      ).toHaveLength(_label === 'empty' ? 0 : 1);
      expect(
        state.blockers.filter(
          (blocker) => blocker.kind === 'rule' && blocker.ruleId === 'r_zip_five_digits',
        ),
      ).toEqual([]);
      expect(
        state.blockers.filter(
          (blocker) =>
            blocker.kind === 'rule' &&
            blocker.fieldId === 'f_zip' &&
            blocker.messageKey === 'validate.zip_length',
        ),
      ).toHaveLength(_label === 'empty' ? 1 : 0);
      expect(
        state.blockers.filter(
          (blocker) => blocker.kind === 'rule' && blocker.ruleId === 'r_zip_in_table',
        ),
      ).toEqual([]);
    },
  );

  it('refuses a non-numeric ZIP even when its prefix has a tax row', () => {
    const { input, env } = answer('laptop', 'vector.json');
    const state = describeFormState(
      artifactOf('laptop'),
      { ...input, values: { ...input.values, f_zip: '902ab' } },
      { ...env, lookup: new MemoryLookupStore(tablesOf('laptop')) },
    );
    expect(state.blockers).toContainEqual(
      expect.objectContaining({
        kind: 'rule',
        fieldId: 'f_zip',
        messageKey: 'validate.zip_length',
      }),
    );
    expect(state.verdict).toBe('BLOCKED');
  });

  it('does not pass either ZIP rule when the code is withheld', () => {
    const answered = answer('laptop', 'vector.json');
    const report = evaluate(artifactOf('laptop'), withMasked(answered, 'f_zip'), {
      ...answered.env,
      lookup: new MemoryLookupStore(tablesOf('laptop')),
    });
    expect(ruleOf(report, 'r_zip_five_digits').status).toBe('UNKNOWN');
    expect(ruleOf(report, 'r_zip_in_table').status).toBe('UNKNOWN');
  });

  it('does not pass either ZIP rule when the code is redacted', () => {
    const answered = answer('laptop', 'vector.json');
    const report = evaluate(artifactOf('laptop'), withRedacted(answered, 'f_zip'), {
      ...answered.env,
      lookup: new MemoryLookupStore(tablesOf('laptop')),
    });
    expect([
      ruleOf(report, 'r_zip_five_digits').status,
      ruleOf(report, 'r_zip_in_table').status,
    ]).toEqual(['DEFERRED', 'DEFERRED']);
  });

  it('answers the ZIP question from the ZIP alone, not from what the record has computed', () => {
    // A half-completed record has no subtotal, so it has no tax. The rule asks whether a rate
    // resolved, which depends only on the ZIP: asking it through the tax would fail here and
    // blame the ZIP code for a price the applicant has not built yet.
    const { input, env } = answer('laptop', 'vector.json');
    const partial = evaluate(
      artifactOf('laptop'),
      { ...input, values: { f_state: 'CA', f_zip: '90210' } },
      { ...env, lookup: new MemoryLookupStore(tablesOf('laptop')) },
    );
    expect(ruleOf(partial, 'r_tax_rate').value).toBe('0.0725');
    expect(ruleOf(partial, 'r_subtotal').value).toBeNull();
    expect(ruleOf(partial, 'r_tax').value).toBeNull();
    expect(ruleOf(partial, 'r_zip_in_table').status).toBe('PASS');
    // The rule reads the rate and the code, and nothing the price computation produces.
    expect(ruleOf(partial, 'r_zip_in_table').fields?.map((field) => field.fieldId)).toEqual([
      'f_tax_rate',
      'f_zip',
    ]);
  });
});

describe('a carrier method held for Hawaii', () => {
  it.each([
    ['absent', {}],
    ['null', { f_state: null }],
  ] as const)('keeps carrier availability undetermined when the state is %s', (label, state) => {
    const { input, env } = answer('laptop', 'hawaii.vector.json');
    const values: Record<string, unknown> = { ...input.values, ...state };
    if (label === 'absent') delete values['f_state'];
    const form = describeFormState(artifactOf('laptop'), toEvaluationInput({ ...input, values }), {
      ...env,
      lookup: new MemoryLookupStore(tablesOf('laptop')),
    });
    const shipping = form.fields.find((field) => field.fieldId === 'f_shipping');
    expect(shipping?.unavailableOptions).toEqual([
      { code: 'standard', state: 'undetermined', cause: 'unknown' },
      { code: 'expedited', state: 'undetermined', cause: 'unknown' },
    ]);
    expect(form.undeterminedChecks).toContainEqual(
      expect.objectContaining({
        kind: 'unavailableOption',
        fieldId: 'f_shipping',
        code: 'standard',
        cause: 'unknown',
      }),
    );
  });

  it.each([
    ['absent', {}],
    ['null', { f_shipping: null }],
  ] as const)('does not invent a held carrier when shipping is %s', (label, shipping) => {
    const { input, env } = answer('laptop', 'hawaii.vector.json');
    const values: Record<string, unknown> = { ...input.values, ...shipping };
    if (label === 'absent') delete values['f_shipping'];
    const state = describeFormState(artifactOf('laptop'), toEvaluationInput({ ...input, values }), {
      ...env,
      lookup: new MemoryLookupStore(tablesOf('laptop')),
    });
    expect(state.blockers).toContainEqual(
      expect.objectContaining({ kind: 'required', fieldId: 'f_shipping' }),
    );
    expect(
      state.blockers.filter(
        (blocker) => blocker.kind === 'rule' && blocker.ruleId === 'r_shipping_serves_state',
      ),
    ).toEqual([]);
  });

  it('does not pass the shipping rule when the held method is withheld', () => {
    const answered = answer('laptop', 'hawaii.vector.json');
    const report = evaluate(artifactOf('laptop'), withMasked(answered, 'f_shipping'), {
      ...answered.env,
      lookup: new MemoryLookupStore(tablesOf('laptop')),
    });
    expect(ruleOf(report, 'r_shipping_serves_state').status).toBe('UNKNOWN');
  });

  it('does not pass the shipping rule when the held method is redacted', () => {
    const answered = answer('laptop', 'hawaii.vector.json');
    const report = evaluate(artifactOf('laptop'), withRedacted(answered, 'f_shipping'), {
      ...answered.env,
      lookup: new MemoryLookupStore(tablesOf('laptop')),
    });
    expect(ruleOf(report, 'r_shipping_serves_state').status).toBe('DEFERRED');
  });

  it('fails the shipping rule and offers the pickup alternative the document declares', () => {
    const { report } = answer('laptop', 'hawaii.vector.json');
    const rule = ruleOf(report, 'r_shipping_serves_state');
    expect(rule.status).toBe('FAIL');
    expect(rule.suggestions).toHaveLength(1);
    expect(rule.suggestions?.[0]?.labelKey).toBe('suggest.pickup');
    // The alternative is applicable: the report states no reason a host may not write it.
    expect(rule.suggestions?.[0]?.disabledReason).toBeUndefined();
    expect(rule.suggestions?.[0]?.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_shipping' }, value: 'pickup' },
    ]);
    // Hawaii still has its own illustrative rate, so the tax and the total stand beside the blocker.
    expect(ruleOf(report, 'r_tax_rate').value).toBe('0.045');
    expect(minorOf(ruleOf(report, 'r_total').value, 'r_total')).toBe('151316');
  });

  it('clears the rule when the alternative is applied, and states no alternative then', () => {
    const { input, env } = answer('laptop', 'hawaii.vector.json');
    const cleared = evaluate(
      artifactOf('laptop'),
      { ...input, values: { ...input.values, f_shipping: 'pickup' } },
      { ...env, lookup: new MemoryLookupStore(tablesOf('laptop')) },
    );
    expect(ruleOf(cleared, 'r_shipping_serves_state').status).toBe('PASS');
    expect(ruleOf(cleared, 'r_shipping_serves_state').suggestions).toBeUndefined();
    expect(cleared.status).toBe('PASS');
  });
});

describe('the car states the alternatives its document declares, less the ones access forbids', () => {
  it.each([
    ['absent', {}],
    ['null', { f_trim: null }],
  ] as const)('does not invent an incompatible trim when it is %s', (label, trim) => {
    const { input, env } = answer('car', 'vector.json');
    const values: Record<string, unknown> = { ...input.values, ...trim };
    if (label === 'absent') delete values['f_trim'];
    const state = describeFormState(
      artifactOf('car'),
      toEvaluationInput({ ...input, values }),
      env,
    );
    expect(state.blockers).toContainEqual(
      expect.objectContaining({ kind: 'required', fieldId: 'f_trim' }),
    );
    expect(
      state.blockers.filter(
        (blocker) => blocker.kind === 'rule' && blocker.ruleId === 'r_wheels_need_sport',
      ),
    ).toEqual([]);
  });

  it('does not pass the wheels rule when the trim is withheld', () => {
    const answered = answer('car', 'vector.json');
    const report = evaluate(artifactOf('car'), withMasked(answered, 'f_trim'), answered.env);
    expect(ruleOf(report, 'r_wheels_need_sport').status).toBe('UNKNOWN');
  });

  it('does not pass the wheels rule when the trim is redacted', () => {
    const answered = answer('car', 'vector.json');
    const report = evaluate(artifactOf('car'), withRedacted(answered, 'f_trim'), answered.env);
    expect(ruleOf(report, 'r_wheels_need_sport').status).toBe('DEFERRED');
  });

  it('evaluates all three alternatives to concrete values', () => {
    const { report } = answer('car', 'vector.json');
    const rule = ruleOf(report, 'r_wheels_need_sport');
    expect(rule.status).toBe('FAIL');
    expect(rule.suggestions?.map((suggestion) => suggestion.labelKey)).toEqual([
      'suggest.trim_sport',
      'suggest.wheels_19',
      'suggest.dealer_fits_wheels',
    ]);
    expect(rule.suggestions?.[2]?.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_wheels' }, value: 'w19' },
      {
        kind: 'value',
        ref: { fieldId: 'f_delivery_note' },
        value: 'Please fit 19 inch wheels before delivery.',
      },
    ]);
    expect(minorOf(ruleOf(report, 'r_price').value, 'r_price')).toBe('3850000');
  });

  it.each(['suggest.trim_sport', 'suggest.wheels_19', 'suggest.dealer_fits_wheels'])(
    'applies %s and clears the wheels failure it was offered for',
    (labelKey) => {
      const { input, env, report } = answer('car', 'vector.json');
      const suggestion = ruleOf(report, 'r_wheels_need_sport').suggestions?.find(
        (candidate) => candidate.labelKey === labelKey,
      );
      if (suggestion === undefined) throw new Error(`${labelKey} is not offered`);
      const session = createEngine(artifactOf('car'), { input, env });
      expect(session.batch(toEngineOperations(suggestion.operations, 'user')).outcome).toBe(
        'committed',
      );
      expect(ruleOf(session.report(), 'r_wheels_need_sport').status).toBe('PASS');
    },
  );

  it('omits the whole alternative when the overlay masks one of its targets', () => {
    const stated = ruleOf(answer('car', 'vector.json').report, 'r_wheels_need_sport').suggestions;
    const masked = answer('car', 'masked.vector.json').report;
    const surviving = ruleOf(masked, 'r_wheels_need_sport').suggestions;
    expect(stated).toHaveLength(3);
    expect(surviving?.map((suggestion) => suggestion.labelKey)).toEqual([
      'suggest.trim_sport',
      'suggest.wheels_19',
    ]);
    // The omitted alternative leaves nothing behind: no operation names the masked binding, and
    // the value it would have written is nowhere in the failure it answered.
    for (const operation of operationsOf(masked, 'r_wheels_need_sport')) {
      expect(operation).not.toMatchObject({ ref: { fieldId: 'f_delivery_note' } });
    }
    expect(JSON.stringify(ruleOf(masked, 'r_wheels_need_sport'))).not.toContain(
      'Please fit 19 inch wheels',
    );
  });
});

describe('a row-scoped alternative names the row that failed', () => {
  it('removes the second quoted work, not the first', () => {
    const { report } = answer('home-upgrade');
    const results = report.rules.filter((rule) => rule.ruleId === 'r_work_cap');
    // The first row is under the cap, so the rule passes there and the second row is the failure.
    expect(results.map((rule) => [rule.rowKey, rule.status])).toEqual([
      ['loft_insulation', 'PASS'],
      ['solar_thermal', 'FAIL'],
    ]);
    const failing = results.find((rule) => rule.status === 'FAIL');
    expect(failing?.suggestions?.[0]?.operations).toEqual([
      { kind: 'removeRow', fieldId: 'f_works', rowKey: 'solar_thermal' },
    ]);
  });

  it('appends the missing work as a row of concrete values', () => {
    const { report } = answer('home-upgrade');
    expect(operationsOf(report, 'r_heat_pump_quoted')).toEqual([
      {
        kind: 'append',
        fieldId: 'f_works',
        row: {
          f_work_code: 'heat_pump_install',
          f_work_cost: { minor: '600000', currency: 'GBP', scale: 2 },
        },
      },
    ]);
  });
});

describe('the grant is available only where the document says it is', () => {
  it('offers only the alternative that clears the grant blocker', () => {
    const { input, env } = answer('home-upgrade');
    // A record that claimed the grant in the high band holds a code the document does not offer.
    // Nothing the applicant wrote can make that household eligible, so the blocker offers the one
    // write that clears it — dropping the claim — and no alternative that would leave it standing.
    const highIncome = {
      ...input,
      values: {
        ...input.values,
        f_heating: 'gas_boiler',
        f_income_band: 'high',
        f_subsidy: true,
      },
    };
    const state = describeFormState(artifactOf('home-upgrade'), highIncome, env);
    const blocker = state.blockers.find(
      (candidate) => candidate.kind === 'unavailableOption' && candidate.fieldId === 'f_subsidy',
    );
    if (blocker?.kind !== 'unavailableOption') throw new Error('the grant is not blocked');
    const suggestions = blocker.suggestions ?? [];
    expect(suggestions.map((candidate) => candidate.labelKey)).toEqual(['suggest.drop_grant']);
    const suggestion = suggestions[0];
    if (suggestion === undefined) throw new Error('the drop alternative is not offered');
    expect(suggestion.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_subsidy' }, value: false },
    ]);

    const session = createEngine(artifactOf('home-upgrade'), { input: highIncome, env });
    expect(session.batch(toEngineOperations(suggestion.operations, 'user')).outcome).toBe(
      'committed',
    );
    expect(
      session
        .getFormState()
        .blockers.filter(
          (candidate) =>
            candidate.kind === 'unavailableOption' && candidate.fieldId === 'f_subsidy',
        ),
    ).toEqual([]);
    expect(session.getFormState().verdict).toBe('SUBMIT');
  });

  it('offers the heating switch on the rule that it clears', () => {
    const { input, env } = answer('home-upgrade');
    // The heating half of the availability condition is the applicant's to change, and the income
    // band is not, so the heating switch travels on a client rule rather than on the blocker: a
    // suggestion belongs on the failure it clears. The rule stays quiet in the high band, where
    // switching heating would not make the grant available.
    const gasBoiler = {
      ...input,
      values: { ...input.values, f_heating: 'gas_boiler', f_income_band: 'middle' },
    };
    const state = describeFormState(artifactOf('home-upgrade'), gasBoiler, env);
    expect(
      state.blockers
        .filter((candidate) => candidate.kind === 'unavailableOption')
        .flatMap((candidate) => (candidate.suggestions ?? []).map((it) => it.labelKey)),
    ).toEqual(['suggest.drop_grant']);

    const report = evaluate(artifactOf('home-upgrade'), gasBoiler, env);
    const failing = ruleOf(report, 'r_grant_needs_heat_pump');
    expect(failing.status).toBe('FAIL');
    expect(failing.messageKey).toBe('validate.grant_needs_heat_pump');
    const suggestion = failing.suggestions?.[0];
    if (suggestion === undefined) throw new Error('the heating alternative is not offered');
    expect(suggestion.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_heating' }, value: 'heat_pump' },
    ]);

    // Applying it clears the rule and the blocker it makes unreachable.
    const session = createEngine(artifactOf('home-upgrade'), { input: gasBoiler, env });
    expect(session.batch(toEngineOperations(suggestion.operations, 'user')).outcome).toBe(
      'committed',
    );
    expect(ruleOf(session.report(), 'r_grant_needs_heat_pump').status).toBe('PASS');
    const after = session.getFormState();
    expect(after.blockers.filter((candidate) => candidate.kind === 'unavailableOption')).toEqual(
      [],
    );
    // The record is still blocked, by the quoted work over the cap this fixture exists to
    // demonstrate: the switch clears the failure it was offered for and nothing else.
    expect(after.verdict).toBe('BLOCKED');
    expect(
      session
        .report()
        .rules.filter((rule) => rule.ruleId === 'r_work_cap')
        .map((rule) => [rule.rowKey, rule.status]),
    ).toEqual([
      ['loft_insulation', 'PASS'],
      ['solar_thermal', 'FAIL'],
    ]);
  });

  it('leaves the heat pump question to the band', () => {
    const { input, env } = answer('home-upgrade', 'high-band.vector.json');
    // A high band cannot get the grant whatever it burns, so the switch is not offered there.
    const gasBoiler = {
      ...input,
      values: { ...input.values, f_heating: 'gas_boiler', f_income_band: 'high' },
    };
    expect(
      ruleOf(evaluate(artifactOf('home-upgrade'), gasBoiler, env), 'r_grant_needs_heat_pump')
        .status,
    ).toBe('PASS');
    // An unchosen band decides nothing, so the rule says so rather than nagging a household whose
    // band may already rule the grant out.
    const values: Record<string, unknown> = { ...input.values, f_heating: 'gas_boiler' };
    delete values['f_income_band'];
    const withoutBand = toEvaluationInput({ ...input, values });
    expect(
      ruleOf(evaluate(artifactOf('home-upgrade'), withoutBand, env), 'r_grant_needs_heat_pump')
        .status,
    ).toBe('UNKNOWN');
    const nullBand = evaluate(
      artifactOf('home-upgrade'),
      { ...input, values: { ...input.values, f_heating: 'gas_boiler', f_income_band: null } },
      env,
    );
    expect([
      ruleOf(nullBand, 'r_grant_needs_heat_pump').status,
      ruleOf(nullBand, 'r_grant_eligibility').status,
    ]).toEqual(['UNKNOWN', 'UNKNOWN']);
  });

  it('keeps the high-income grant unavailable on the client', () => {
    const { input } = answer('home-upgrade', 'high-band.vector.json');
    const state = describeFormState(artifactOf('home-upgrade'), input, { tier: 'client' });
    // The document's availability contract refuses the high band locally as well as on the server.
    // A server-only refusal would let the client offer and submit a code the contract makes unavailable.
    expect(state.blockers).toContainEqual(
      expect.objectContaining({
        kind: 'unavailableOption',
        fieldId: 'f_subsidy',
        code: 'true',
        messageKey: 'option.subsidy.reason',
      }),
    );
    expect(state.verdict).toBe('BLOCKED');
  });

  it('refuses the grant for a high band on the server, where the band is decided', () => {
    const { report, input } = answer('home-upgrade', 'high-band.vector.json');
    // The device holds the code and computes the grant; the server refuses the band.
    expect(ruleOf(report, 'r_grant_eligibility').status).toBe('FAIL');
    expect(ruleOf(report, 'r_grant_eligibility').evaluateOn).toBe('server');
    expect(ruleOf(report, 'r_grant_eligibility').messageKey).toBe('validate.grant_eligibility');
    expect(minorOf(ruleOf(report, 'r_grant').value, 'r_grant')).toBe('600000');
    expect(report.status).toBe('FAIL');

    // The same record on the device defers the check rather than deciding it.
    const local = evaluate(artifactOf('home-upgrade'), input, { tier: 'client' });
    expect(ruleOf(local, 'r_grant_eligibility').status).toBe('DEFERRED');
    expect(minorOf(ruleOf(local, 'r_grant').value, 'r_grant')).toBe('600000');
  });

  it('does not refuse a grant nobody claimed', () => {
    // All four grant rules are about the grant the record claims. High band and gas heating make
    // both eligibility guards observable: without their claim arm, those two rules would fail too.
    const { input } = answer('home-upgrade');
    const declined = evaluate(
      artifactOf('home-upgrade'),
      {
        ...input,
        values: {
          ...input.values,
          f_heating: 'gas_boiler',
          f_income_band: 'high',
          f_subsidy: false,
        },
      },
      { tier: 'server' },
    );
    expect(ruleOf(declined, 'r_grant_eligibility').status).toBe('PASS');
    expect(ruleOf(declined, 'r_grant_needs_heat_pump').status).toBe('PASS');
    expect(ruleOf(declined, 'r_grant_needs_heat_pump').suggestions).toBeUndefined();
    expect(ruleOf(declined, 'r_heat_pump_quoted').status).toBe('PASS');
    expect(ruleOf(declined, 'r_heat_pump_quoted').suggestions).toBeUndefined();
    // The work that is over the cap for a claimant is an ordinary quote for everyone else.
    expect(
      declined.rules
        .filter((rule) => rule.ruleId === 'r_work_cap')
        .map((rule) => [rule.rowKey, rule.status]),
    ).toEqual([
      ['loft_insulation', 'PASS'],
      ['solar_thermal', 'PASS'],
    ]);
    expect(ruleOf(declined, 'r_grant').value).toMatchObject({ minor: '0' });
  });

  it('defers the server eligibility check and says why the verdict is undecided', () => {
    const { report } = answer('home-upgrade');
    expect(ruleOf(report, 'r_grant_eligibility').status).toBe('DEFERRED');
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'DEFERRED_SERVER_CHECK', ruleId: 'r_grant_eligibility' }),
    );
  });
});
