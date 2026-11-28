import { readFileSync } from 'node:fs';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import {
  evaluate,
  evaluateSubmission,
  exportSubmission,
  isWireValue,
  signatureBinding,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  CoveredValue,
  EvaluationEnv,
  EvaluationReport,
  MoneyValue,
  QuantityValue,
  RuleResult,
  TimeslotValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { describe, expect, it } from 'vitest';

/**
 * A complete program application, proved through the same public doors a host uses.
 *
 * The document is domain-free on purpose: an applicant, a household, a site, claimed items
 * chosen from a catalogue and a consent signature. The two tables are the catalogue and the
 * income bands. The suite reads no compiler or runtime internal, so every fact it states is a
 * fact a host can state.
 */

const RECORD_DATE = '2026-11-27';
const SCHEMA_ID = 'reference_intake';

const documentText = readFileSync(
  new URL('../../examples/schemas/reference-intake.json', import.meta.url),
  'utf8',
);
const catalogueText = readFileSync(
  new URL('../../examples/schemas/reference-intake.catalogue.json', import.meta.url),
  'utf8',
);
const bandsText = readFileSync(
  new URL('../../examples/schemas/reference-intake.bands.json', import.meta.url),
  'utf8',
);

interface MediaWire {
  readonly id: string;
  readonly sha256: string;
  readonly mime: string;
  readonly byteSize: number;
  readonly tags: readonly string[];
  readonly status: string;
}

interface ClaimItem {
  readonly f_row_key: string;
  readonly f_item_code: string;
  readonly f_item_quantity: QuantityValue;
  readonly f_unit_cost: MoneyValue;
  readonly f_line_total: MoneyValue;
  readonly f_photo?: MediaWire;
  readonly f_assessment: 'ok' | 'not_ok';
  readonly f_reason?: string;
}

interface HouseholdMember {
  readonly f_member_key: string;
  readonly f_relationship: string;
  readonly f_date_of_birth: string;
  readonly f_income: MoneyValue;
}

interface AddressWire {
  readonly f_street: string;
  readonly f_unit?: string;
  readonly f_postal_code: string;
  readonly f_region: string;
}

interface SignatureWire {
  readonly id: string;
  readonly mediaRefId: string;
  readonly signerRole: string;
  readonly signedAt: string;
  readonly schemaVersion: number;
  readonly coveredTargets: readonly { readonly fieldId: string }[];
  readonly dataHash: string;
  readonly status: string;
}

type ApplicationValues = {
  readonly f_applicant_name: string;
  readonly f_applicant_email: string;
  readonly f_applicant_phone: string;
  readonly f_applicant_address: AddressWire;
  readonly f_preferred_language: string;
  readonly f_household_members: readonly HouseholdMember[];
  readonly f_dwelling_type: string;
  readonly f_heating_fuel: string;
  readonly f_year_built: number;
  readonly f_condition_reported: boolean;
  readonly f_condition_urgent: boolean;
  readonly f_claimed_items: readonly ClaimItem[];
  readonly f_visit_slot: TimeslotValue;
  readonly f_consent_signature?: SignatureWire;
};

type UnsignedValues = Omit<ApplicationValues, 'f_consent_signature'>;

interface Fixture {
  readonly compiled: CompiledSchema;
  readonly store: MemoryLookupStore;
}

let catalogueCache: ReturnType<typeof compileDataset> | undefined;
let bandsCache: ReturnType<typeof compileDataset> | undefined;
let fixtureCache: Fixture | undefined;

function catalogueTable(): ReturnType<typeof compileDataset> {
  if (catalogueCache === undefined) {
    catalogueCache = compileDataset({ format: 'json', text: catalogueText });
  }
  return catalogueCache;
}

function bandsTable(): ReturnType<typeof compileDataset> {
  if (bandsCache === undefined) {
    bandsCache = compileDataset({ format: 'json', text: bandsText });
  }
  return bandsCache;
}

function fixture(): Fixture {
  if (fixtureCache !== undefined) return fixtureCache;
  const catalogue = catalogueTable();
  const bands = bandsTable();
  if (!catalogue.ok) throw new Error(`catalogue: ${JSON.stringify(catalogue.diagnostics)}`);
  if (!bands.ok) throw new Error(`bands: ${JSON.stringify(bands.diagnostics)}`);
  const document = compile(documentText, {
    datasets: [catalogue.dataset.declaration, bands.dataset.declaration],
  });
  if (!document.ok) throw new Error(`document: ${JSON.stringify(document.diagnostics)}`);
  fixtureCache = {
    compiled: document.schema,
    store: new MemoryLookupStore([catalogue.dataset.document, bands.dataset.document]),
  };
  return fixtureCache;
}

function envOf(store: MemoryLookupStore): EvaluationEnv {
  return { tier: 'server', recordDate: RECORD_DATE, lookup: store };
}

function money(minor: string): MoneyValue {
  return { minor, currency: 'AUD', scale: 2 };
}

function photo(id: string): MediaWire {
  return {
    id,
    sha256: '0000000000000000000000000000000000000000000000000000000000000000',
    mime: 'image/jpeg',
    byteSize: 1024,
    tags: [],
    status: 'CAPTURED',
  };
}

interface ClaimInput {
  readonly key: string;
  readonly code: string;
  readonly quantity: string;
  readonly unitCost: string;
  readonly lineTotal: string;
}

function claim(input: ClaimInput): ClaimItem {
  return {
    f_row_key: input.key,
    f_item_code: input.code,
    f_item_quantity: { value: input.quantity, unit: 'each' },
    f_unit_cost: money(input.unitCost),
    f_line_total: money(input.lineTotal),
    f_photo: photo(`media_${input.key}`),
    f_assessment: 'ok',
  };
}

function completeValues(): UnsignedValues {
  return {
    f_applicant_name: 'Applicant One',
    f_applicant_email: 'applicant@example.com',
    f_applicant_phone: '+61491570006',
    f_applicant_address: {
      f_street: '1 Sample Street',
      f_unit: 'Unit 4',
      f_postal_code: '2000',
      f_region: 'north',
    },
    f_preferred_language: 'en',
    f_household_members: [
      {
        f_member_key: 'member_1',
        f_relationship: 'self',
        f_date_of_birth: '1990-05-04',
        f_income: money('100000'),
      },
    ],
    f_dwelling_type: 'single',
    f_heating_fuel: 'gas',
    f_year_built: 1990,
    f_condition_reported: false,
    f_condition_urgent: false,
    f_claimed_items: [
      claim({
        key: 'row_claim_1',
        code: 'item_alpha',
        quantity: '2',
        unitCost: '2500',
        lineTotal: '5000',
      }),
      claim({
        key: 'row_claim_2',
        code: 'item_beta',
        quantity: '1',
        unitCost: '4000',
        lineTotal: '4000',
      }),
    ],
    f_visit_slot: {
      slotId: 'slot_1',
      localDate: '2026-12-02',
      start: '2026-12-02T09:00:00.000Z',
      end: '2026-12-02T10:00:00.000Z',
    },
  };
}

function wireOf(values: Readonly<Record<string, unknown>>, fieldId: string): WireValue {
  const value = values[fieldId];
  if (!isWireValue(value)) throw new Error(`${fieldId} is not a wire value`);
  return value;
}

/**
 * Signs the record as the engine projects it, so every variant is signed over the values it
 * actually carries. The signature covers the applicant name, the address and the claimed items.
 */
function sign(values: UnsignedValues): Readonly<Record<string, unknown>> {
  const { compiled, store } = fixture();
  const projected = exportSubmission(compiled, { values: { ...values } }, envOf(store));
  const covered: readonly CoveredValue[] = [
    { target: { fieldId: 'f_applicant_name' }, value: wireOf(projected, 'f_applicant_name') },
    { target: { fieldId: 'f_applicant_address' }, value: wireOf(projected, 'f_applicant_address') },
    { target: { fieldId: 'f_claimed_items' }, value: wireOf(projected, 'f_claimed_items') },
  ];
  const signature: SignatureWire = {
    id: 'sig_reference_intake',
    mediaRefId: 'media_signature_reference_intake',
    signerRole: 'APPLICANT',
    signedAt: '2026-11-27T00:00:00.000Z',
    schemaVersion: compiled.schemaVersion,
    coveredTargets: [
      { fieldId: 'f_applicant_name' },
      { fieldId: 'f_applicant_address' },
      { fieldId: 'f_claimed_items' },
    ],
    dataHash: signatureBinding(covered, compiled.schemaVersion),
    status: 'SIGNED',
  };
  return { ...values, f_consent_signature: signature };
}

function submission(values: Readonly<Record<string, unknown>>) {
  const { compiled, store } = fixture();
  const result = evaluateSubmission(
    compiled,
    { values },
    { tier: 'server', recordDate: RECORD_DATE },
    { lookup: store },
    { kind: 'trusted-host', reason: 'the reference intake test assembled and signed this record' },
  );
  if (result.outcome !== 'evaluated') throw new Error(JSON.stringify(result.refusal));
  return result;
}

function ruleResults(report: EvaluationReport, ruleId: string): readonly RuleResult[] {
  return report.rules.filter((rule) => rule.ruleId === ruleId);
}

function ruleResult(report: EvaluationReport, ruleId: string): RuleResult | undefined {
  return report.rules.find((rule) => rule.ruleId === ruleId);
}

function itemOf(values: UnsignedValues, index: number): ClaimItem {
  const item = values.f_claimed_items[index];
  if (item === undefined) throw new Error(`the fixture has no claimed item at ${String(index)}`);
  return item;
}

function withoutPhoto(item: ClaimItem): ClaimItem {
  return {
    f_row_key: item.f_row_key,
    f_item_code: item.f_item_code,
    f_item_quantity: item.f_item_quantity,
    f_unit_cost: item.f_unit_cost,
    f_line_total: item.f_line_total,
    f_assessment: item.f_assessment,
    ...(item.f_reason === undefined ? {} : { f_reason: item.f_reason }),
  };
}

function withAssessment(item: ClaimItem, assessment: ClaimItem['f_assessment']): ClaimItem {
  return { ...item, f_assessment: assessment };
}

function withFirstIncome(values: UnsignedValues, minor: string): UnsignedValues {
  const member = values.f_household_members[0];
  if (member === undefined) throw new Error('the fixture has no household member');
  return { ...values, f_household_members: [{ ...member, f_income: money(minor) }] };
}

describe('the reference program intake', () => {
  it('compiles both dataset tables and the document with no diagnostics', () => {
    const catalogue = catalogueTable();
    const bands = bandsTable();
    expect(catalogue.ok).toBe(true);
    expect(bands.ok).toBe(true);
    if (!catalogue.ok) throw new Error(JSON.stringify(catalogue.diagnostics));
    if (!bands.ok) throw new Error(JSON.stringify(bands.diagnostics));

    const document = compile(documentText, {
      datasets: [catalogue.dataset.declaration, bands.dataset.declaration],
    });
    // The success arm is the zero-diagnostic answer: a failure carries the diagnostics instead
    // of a schema, so there is no second list a passing compile could contradict.
    expect(document.ok).toBe(true);
    if (!document.ok) throw new Error(JSON.stringify(document.diagnostics));
    expect(document.schema.schemaId).toBe(SCHEMA_ID);
  });

  it('evaluates a complete application to SUBMIT and carries the computed totals', () => {
    const values = sign(completeValues());
    const outcome = submission(values);

    expect(outcome.readiness.verdict).toBe('SUBMIT');
    expect(outcome.report.status).toBe('PASS');

    const householdTotal = ruleResult(outcome.report, 'r_household_total');
    expect(householdTotal?.status).toBe('PASS');
    expect(householdTotal?.value).toEqual(money('100000'));

    const householdSize = ruleResult(outcome.report, 'r_household_size');
    expect(householdSize?.value).toBe(1);

    expect(ruleResult(outcome.report, 'r_household_total_matches')?.status).toBe('PASS');
    expect(ruleResult(outcome.report, 'r_signature')?.status).toBe('PASS');

    const band = ruleResult(outcome.report, 'r_income_band');
    expect(band?.value).toBe('band_a');

    const ceiling = ruleResult(outcome.report, 'r_band_ceiling');
    expect(ceiling?.value).toEqual(money('150000'));

    const lines = ruleResults(outcome.report, 'r_line_total');
    expect(lines).toHaveLength(2);
    const firstLine = lines.find((rule) => rule.rowKey === 'row_claim_1');
    const secondLine = lines.find((rule) => rule.rowKey === 'row_claim_2');
    expect(firstLine?.value).toEqual(money('5000'));
    expect(secondLine?.value).toEqual(money('4000'));

    const { compiled, store } = fixture();
    const projected = exportSubmission(compiled, { values }, envOf(store));
    expect(projected['f_household_total']).toEqual(money('100000'));
    expect(projected['f_claimed_items']).toEqual([
      expect.objectContaining({ f_row_key: 'row_claim_1', f_line_total: money('5000') }),
      expect.objectContaining({ f_row_key: 'row_claim_2', f_line_total: money('4000') }),
    ]);
  });

  it('refuses a duplicate item code with the message the document declares', () => {
    const base = completeValues();
    const first = itemOf(base, 0);
    const second = itemOf(base, 1);
    const values = sign({
      ...base,
      f_claimed_items: [first, { ...second, f_item_code: first.f_item_code }],
    });

    const { compiled, store } = fixture();
    const report = evaluate(compiled, { values }, envOf(store));
    expect(report.status).toBe('FAIL');
    const rule = ruleResult(report, 'r_unique_item_code');
    expect(rule?.status).toBe('FAIL');
    expect(rule?.messageKey).toBe('v.unique_item_code');

    const outcome = submission(values);
    expect(outcome.readiness.verdict).toBe('BLOCKED');
    expect(outcome.readiness.blockers).toContainEqual(
      expect.objectContaining({
        kind: 'rule',
        ruleId: 'r_unique_item_code',
        fieldId: 'f_claimed_items',
        messageKey: 'v.unique_item_code',
      }),
    );
  });

  it('refuses an item code the catalogue does not offer and names the field', () => {
    const base = completeValues();
    const first = itemOf(base, 0);
    const second = itemOf(base, 1);
    const values = sign({
      ...base,
      f_claimed_items: [{ ...first, f_item_code: 'item_absent' }, second],
    });

    const outcome = submission(values);
    expect(outcome.report.status).toBe('FAIL');
    expect(outcome.readiness.verdict).toBe('BLOCKED');

    const rule = ruleResult(outcome.report, 'r_item_code_known');
    expect(rule?.status).toBe('FAIL');
    expect(rule?.messageKey).toBe('v.item_code_known');

    const blocker = outcome.readiness.blockers.find(
      (candidate) => candidate.kind === 'rule' && candidate.ruleId === 'r_item_code_known',
    );
    expect(blocker).toBeDefined();
    if (blocker === undefined) throw new Error('the catalogue refusal names no blocker');
    if (blocker.kind !== 'rule') throw new Error('the catalogue refusal is not a rule blocker');
    expect(blocker.fieldId).toBe('f_item_code');
    expect(blocker.rowKey).toBe('row_claim_1');
    expect(blocker.messageKey).toBe('v.item_code_known');
  });

  it('keeps report PASS while a missing per-row photo blocks admission', () => {
    const base = completeValues();
    const first = itemOf(base, 0);
    const second = itemOf(base, 1);
    const values = sign({
      ...base,
      f_claimed_items: [withoutPhoto(first), second],
    });

    const outcome = submission(values);
    expect(outcome.readiness.verdict).toBe('BLOCKED');
    // A required value is a declaration, not a rule result: the requirement fired, so its rule
    // is PASS, and the missing value is the readiness blocker. This is the admission answer,
    // not the rules fold.
    expect(outcome.report.status).toBe('PASS');

    const blocker = outcome.readiness.blockers.find(
      (candidate) => candidate.kind === 'required' && candidate.fieldId === 'f_photo',
    );
    expect(blocker).toBeDefined();
    if (blocker === undefined) throw new Error('the missing photo names no blocker');
    if (blocker.kind !== 'required') throw new Error('the missing photo is not a required blocker');
    expect(blocker.rowKey).toBe('row_claim_1');
    expect(blocker.messageKey).toBe('v.photo_required');
  });

  it('blocks admission for a not OK row without a reason, and its gate folds a report failure', () => {
    const base = completeValues();
    const first = itemOf(base, 0);
    const second = itemOf(base, 1);
    const values = sign({
      ...base,
      f_claimed_items: [withAssessment(first, 'not_ok'), second],
    });

    const outcome = submission(values);
    expect(outcome.readiness.verdict).toBe('BLOCKED');

    const reasonBlocker = outcome.readiness.blockers.find(
      (candidate) => candidate.kind === 'required' && candidate.fieldId === 'f_reason',
    );
    expect(reasonBlocker).toBeDefined();
    if (reasonBlocker === undefined) throw new Error('the missing reason names no blocker');
    if (reasonBlocker.kind !== 'required') {
      throw new Error('the missing reason is not a required blocker');
    }
    expect(reasonBlocker.rowKey).toBe('row_claim_1');

    // The not OK row is also a gate item, so the rules fold fails even though the missing
    // reason alone is only an admission blocker.
    expect(outcome.report.status).toBe('FAIL');
    expect(ruleResult(outcome.report, 'r_submission')?.status).toBe('FAIL');
    expect(outcome.readiness.blockers).toContainEqual(
      expect.objectContaining({
        kind: 'gate',
        gateId: 'r_submission',
        itemId: 'g_no_failed_assessment',
        messageKey: 'g.no_failed_assessment',
      }),
    );
  });

  it('passes a household total under the band ceiling and blocks one above it', () => {
    const below = submission(sign(completeValues()));
    expect(below.readiness.verdict).toBe('SUBMIT');
    expect(below.report.status).toBe('PASS');
    expect(ruleResult(below.report, 'r_band_ceiling_not_exceeded')?.status).toBe('PASS');

    const above = submission(sign(withFirstIncome(completeValues(), '200000')));
    expect(above.readiness.verdict).toBe('BLOCKED');
    expect(above.report.status).toBe('FAIL');
    expect(above.report.rules.find((rule) => rule.ruleId === 'r_household_total')?.value).toEqual(
      money('200000'),
    );
    expect(ruleResult(above.report, 'r_band_ceiling_not_exceeded')?.status).toBe('FAIL');
    expect(above.readiness.blockers).toContainEqual(
      expect.objectContaining({
        kind: 'rule',
        ruleId: 'r_band_ceiling_not_exceeded',
        messageKey: 'v.band_ceiling',
      }),
    );
  });
});
