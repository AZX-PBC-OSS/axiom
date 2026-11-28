import { compile, compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import { checkWrite, evaluate, sealReport, signatureBinding } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  LookupTableDocument,
  MoneyValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A program-intake capability proof.
 *
 * A public programme's intake requirements constrain a form engine in six places: intake and
 * scheduling, the assessment and its evidence, configuration and validation, safety and
 * barriers, scored inspection, and offline/concurrency/validation. This file builds one
 * representative intake document from those constraints and evaluates a passing and a failing
 * record through the same public entries a host uses: `compile()` and `evaluate()`.
 *
 * The document is deliberately not a policy model. It is the *form* the assessment captures,
 * with the programme policy (photo counts, barrier effects) in decision tables, because that
 * is the seam Axiom owns: configuration as data, evaluated identically on a device and a
 * server. The workflow, the scheduling calendar, the case store and the offline client are
 * the adopting product's, and the last describe states where this file stops.
 *
 * Numbers in the comments are the facts the assertions read, so a change to the document
 * that changes a total or a blocker fails here instead of drifting.
 */

/**
 * A hang guard, never a latency budget. Every assertion reads an in-memory report; the value
 * is far above any observed compile-and-evaluate run, so a loaded machine fails on a real
 * hang rather than on build load. The compile happens once in `beforeAll`.
 */
vi.setConfig({ testTimeout: 60_000 });

const PHOTO_POLICY = JSON.stringify({
  tableId: 't_photo_policy',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'decision_table',
  hitPolicy: 'FIRST',
  columns: [
    { columnId: 'measure_kind', primitive: 'string', role: 'key' },
    { columnId: 'required_count', primitive: 'integer', role: 'output' },
  ],
  rows: [
    { rowId: 'r_ins', key: ['insulation'], outcome: 'PASS', output: { required_count: 2 } },
    { rowId: 'r_air', key: ['air_sealing'], outcome: 'PASS', output: { required_count: 1 } },
    { rowId: 'r_hp', key: ['heat_pump'], outcome: 'PASS', output: { required_count: 3 } },
  ],
});

const BARRIER_POLICY = JSON.stringify({
  tableId: 't_barrier_policy',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'decision_table',
  hitPolicy: 'FIRST',
  columns: [
    { columnId: 'barrier_type', primitive: 'string', role: 'key' },
    { columnId: 'disables_blower_door', primitive: 'boolean', role: 'output' },
  ],
  rows: [
    {
      rowId: 'r_verm',
      key: ['vermiculite'],
      outcome: 'PASS',
      output: { disables_blower_door: true },
    },
    { rowId: 'r_mold', key: ['mold'], outcome: 'PASS', output: { disables_blower_door: false } },
    { rowId: 'r_lel', key: ['lel'], outcome: 'PASS', output: { disables_blower_door: true } },
  ],
});

/**
 * The programme intake form. A field states its primitive and control
 * (MODEL-2.1.1–2.1.14, MODEL-3.1.3–3.1.5); a declaration states its bound (`minimum`,
 * `minItems`, `visibleWhen`, `requiredWhen`, `covers`), which compiles to a rule with a
 * deterministic id (MODEL-2.1.16–2.1.19).
 *
 * The fuel/measure/combustion/blower-door sections are one document rather than several
 * because a stage gate reads all of them: the close-out checklist is a fold over the parts,
 * and a form that split them could not state that fold.
 */
function programIntakeDocument(): Record<string, unknown> {
  return {
    schemaId: 's_program_intake',
    schemaVersion: 1,
    exprVersion: 1,
    titleKey: 'form.title',
    primaryGateId: 'r_gate_intake',
    locales: ['en'],
    defaultLocale: 'en',
    datasets: [
      { tableId: 't_photo_policy', tableVersion: 1 },
      { tableId: 't_barrier_policy', tableVersion: 1 },
    ],
    fields: [
      // Intake: identity is verified by account or name+address. The form captures both;
      // matching against the host's preloaded data is a host lookup, not a document rule.
      {
        fieldId: 'f_account_number',
        primitive: 'string',
        control: 'text',
        labelKey: 'f.account',
        required: true,
        requiredMessageKey: 'v.account',
      },
      { fieldId: 'f_premise_id', primitive: 'string', control: 'text', labelKey: 'f.premise' },
      {
        fieldId: 'f_customer_name',
        primitive: 'string',
        control: 'text',
        labelKey: 'f.name',
        required: true,
        requiredMessageKey: 'v.name',
      },
      // A postal address is a record of strings (there is no address primitive).
      {
        fieldId: 'f_premise_address',
        primitive: 'record',
        labelKey: 'f.address',
        fields: [
          {
            fieldId: 'f_address_line1',
            primitive: 'string',
            control: 'text',
            labelKey: 'f.addr1',
            required: true,
            requiredMessageKey: 'v.addr',
          },
          { fieldId: 'f_address_city', primitive: 'string', control: 'text', labelKey: 'f.city' },
          {
            fieldId: 'f_address_postcode',
            primitive: 'string',
            control: 'text',
            labelKey: 'f.post',
          },
        ],
      },
      // Gas and electric are two lists; a scalar array of option codes is a
      // multiselect, and the `f_other_supplier_electric` branch captures the electric account.
      {
        fieldId: 'f_fuel_types',
        primitive: 'array',
        control: 'multiselect',
        minItems: 1,
        items: { primitive: 'string' },
        options: [
          { code: 'gas', labelKey: 'o.gas' },
          { code: 'electric', labelKey: 'o.electric' },
          { code: 'oil', labelKey: 'o.oil' },
          { code: 'propane', labelKey: 'o.propane' },
        ],
        labelKey: 'f.fuels',
      },
      {
        fieldId: 'f_rate_code',
        primitive: 'string',
        control: 'select',
        labelKey: 'f.rate',
        options: [
          { code: 'r1', labelKey: 'o.r1' },
          { code: 'r2', labelKey: 'o.r2' },
          { code: 'r3', labelKey: 'o.r3' },
          { code: 'ie', labelKey: 'o.ie' },
        ],
        required: true,
        requiredMessageKey: 'v.rate',
      },
      {
        fieldId: 'f_other_supplier_electric',
        primitive: 'boolean',
        control: 'switch',
        labelKey: 'f.otherpa',
      },
      {
        fieldId: 'f_electric_account',
        primitive: 'string',
        control: 'text',
        labelKey: 'f.elec',
        requiredWhen: 'f_other_supplier_electric == true',
        requiredMessageKey: 'v.elec',
      },
      {
        fieldId: 'f_visit_type',
        primitive: 'string',
        control: 'select',
        labelKey: 'f.visit',
        options: [
          { code: 'site_visit', labelKey: 'o.site_visit' },
          { code: 'quality_check', labelKey: 'o.quality_check' },
          { code: 'follow_up', labelKey: 'o.follow_up' },
        ],
        required: true,
        requiredMessageKey: 'v.visit',
      },
      // The appointment window, a bookable slot and the actual start/end instants.
      // `timeslot` carries `localDate` as a host commitment; Axiom has no timezone database.
      {
        fieldId: 'f_window_start',
        primitive: 'date',
        control: 'date',
        labelKey: 'f.wstart',
        required: true,
        requiredMessageKey: 'v.window',
      },
      {
        fieldId: 'f_window_end',
        primitive: 'date',
        control: 'date',
        labelKey: 'f.wend',
        required: true,
        requiredMessageKey: 'v.window',
      },
      {
        fieldId: 'f_slot',
        primitive: 'timeslot',
        control: 'timeslot',
        labelKey: 'f.slot',
        optionSource: {
          kind: 'host',
          sourceId: 's_availability',
          dependsOn: ['f_window_start', 'f_window_end'],
        },
      },
      {
        fieldId: 'f_visit_date',
        primitive: 'date',
        control: 'date',
        labelKey: 'f.visitdate',
        required: true,
        requiredMessageKey: 'v.visitdate',
      },
      { fieldId: 'f_started_at', primitive: 'instant', control: 'datetime', labelKey: 'f.started' },
      { fieldId: 'f_ended_at', primitive: 'instant', control: 'datetime', labelKey: 'f.ended' },
      // One row per measure. There is no quantity-with-unit primitive, so
      // quantity and unit are two members and every total filters by unit.
      {
        fieldId: 'f_measures',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_measure_code' },
        minItems: 1,
        labelKey: 'f.measures',
        fields: [
          { fieldId: 'f_measure_code', primitive: 'string', control: 'text', labelKey: 'f.mcode' },
          {
            fieldId: 'f_measure_description',
            primitive: 'string',
            control: 'text',
            labelKey: 'f.mdesc',
          },
          {
            fieldId: 'f_measure_kind',
            primitive: 'string',
            control: 'select',
            labelKey: 'f.mkind',
            options: [
              { code: 'insulation', labelKey: 'o.ins' },
              { code: 'air_sealing', labelKey: 'o.air' },
              { code: 'heat_pump', labelKey: 'o.hp' },
            ],
          },
          {
            fieldId: 'f_quantity',
            primitive: 'integer',
            control: 'integer',
            labelKey: 'f.qty',
            minimum: 1,
            minimumMessageKey: 'v.qty',
          },
          {
            fieldId: 'f_unit',
            primitive: 'string',
            control: 'select',
            labelKey: 'f.unit',
            options: [
              { code: 'sqm', labelKey: 'o.sqm' },
              { code: 'lm', labelKey: 'o.lm' },
              { code: 'each', labelKey: 'o.each' },
            ],
          },
          {
            fieldId: 'f_installed',
            primitive: 'boolean',
            control: 'switch',
            labelKey: 'f.installed',
          },
          {
            fieldId: 'f_cost',
            primitive: 'money',
            control: 'money',
            currency: 'USD',
            scale: 2,
            labelKey: 'f.cost',
            minimum: 0,
            minimumMessageKey: 'v.cost',
          },
        ],
      },
      {
        fieldId: 'f_total_area_sqm',
        primitive: 'decimal',
        control: 'decimal',
        labelKey: 'f.totalarea',
      },
      {
        fieldId: 'f_total_installed_cost',
        primitive: 'money',
        control: 'money',
        currency: 'USD',
        scale: 2,
        labelKey: 'f.totalcost',
      },
      // Safety: combustion safety exists only where a combustion appliance is present.
      // A record container carries `visibleWhen`; its members are placed individually.
      {
        fieldId: 'f_has_combustion_appliance',
        primitive: 'boolean',
        control: 'switch',
        labelKey: 'f.hascomb',
      },
      {
        fieldId: 'f_combustion',
        primitive: 'record',
        labelKey: 'f.comb',
        visibleWhen: 'f_has_combustion_appliance == true',
        fields: [
          {
            fieldId: 'f_co_ppm',
            primitive: 'integer',
            control: 'integer',
            labelKey: 'f.co',
          },
          {
            fieldId: 'f_draft_pa',
            primitive: 'decimal',
            control: 'decimal',
            labelKey: 'f.draft',
          },
          {
            fieldId: 'f_spillage',
            primitive: 'string',
            control: 'select',
            labelKey: 'f.spill',
            options: [
              { code: 'none', labelKey: 'o.none' },
              { code: 'spillage', labelKey: 'o.spill' },
            ],
          },
          {
            fieldId: 'f_combustion_action',
            primitive: 'string',
            control: 'select',
            labelKey: 'f.action',
            options: [
              { code: 'pass', labelKey: 'o.pass' },
              { code: 'caution', labelKey: 'o.caution' },
              { code: 'fail', labelKey: 'o.fail' },
              { code: 'na', labelKey: 'o.na' },
            ],
          },
        ],
      },
      // Barriers: barrier recording with location, a configurable type, and a policy table that
      // decides whether the type disables the blower-door test.
      {
        fieldId: 'f_barrier_present',
        primitive: 'boolean',
        control: 'switch',
        labelKey: 'f.barrier',
      },
      {
        fieldId: 'f_barrier_type',
        primitive: 'string',
        control: 'select',
        labelKey: 'f.btype',
        requiredWhen: 'f_barrier_present == true',
        requiredMessageKey: 'v.btype',
        options: [
          { code: 'mold', labelKey: 'o.mold' },
          { code: 'vermiculite', labelKey: 'o.verm' },
          { code: 'lel', labelKey: 'o.lel' },
        ],
      },
      {
        fieldId: 'f_barrier_location',
        primitive: 'string',
        control: 'text',
        labelKey: 'f.bloc',
        requiredWhen: 'f_barrier_present == true',
        requiredMessageKey: 'v.bloc',
      },
      {
        fieldId: 'f_lel_pct',
        primitive: 'decimal',
        control: 'decimal',
        labelKey: 'f.lel',
        requiredWhen: 'f_barrier_present == true and f_barrier_type == "lel"',
        requiredMessageKey: 'v.lel',
      },
      {
        fieldId: 'f_barrier_cleared',
        primitive: 'boolean',
        control: 'switch',
        labelKey: 'f.bcleared',
      },
      // Blower-door pre/post CFM50 and the programme threshold.
      {
        fieldId: 'f_blower_door',
        primitive: 'record',
        labelKey: 'f.bd',
        fields: [
          {
            fieldId: 'f_bd_performed',
            primitive: 'boolean',
            control: 'switch',
            labelKey: 'f.bdperf',
          },
          {
            fieldId: 'f_cfm50_pre',
            primitive: 'integer',
            control: 'integer',
            labelKey: 'f.pre',
            minimum: 0,
            maximum: 20000,
            minimumMessageKey: 'v.cfm',
            maximumMessageKey: 'v.cfm',
          },
          {
            fieldId: 'f_cfm50_post',
            primitive: 'integer',
            control: 'integer',
            labelKey: 'f.cfmpost',
            minimum: 0,
            maximum: 20000,
            minimumMessageKey: 'v.cfm',
            maximumMessageKey: 'v.cfm',
          },
          {
            fieldId: 'f_cfm50_target',
            primitive: 'integer',
            control: 'integer',
            labelKey: 'f.target',
            minimum: 0,
            maximum: 20000,
            minimumMessageKey: 'v.cfm',
            maximumMessageKey: 'v.cfm',
          },
        ],
      },
      // The photo table is flat because v1 refuses an array inside an array.
      // The measure is named by code, and the count rule below joins on it.
      {
        fieldId: 'f_photos',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        minItems: 1,
        maxItems: 100,
        labelKey: 'f.photos',
        fields: [
          {
            fieldId: 'f_photo',
            primitive: 'media_ref',
            control: 'media_capture',
            labelKey: 'f.photo',
          },
          {
            fieldId: 'f_photo_measure_code',
            primitive: 'string',
            control: 'text',
            labelKey: 'f.pmcode',
          },
          {
            fieldId: 'f_photo_kind',
            primitive: 'string',
            control: 'select',
            labelKey: 'f.pkind',
            options: [
              { code: 'before', labelKey: 'o.before' },
              { code: 'after', labelKey: 'o.after' },
              { code: 'nameplate', labelKey: 'o.nameplate' },
            ],
          },
        ],
      },
      // Rule-bounded incentive and designation flags.
      {
        fieldId: 'f_incentive_level',
        primitive: 'string',
        control: 'select',
        labelKey: 'f.incentive',
        options: [
          { code: 'standard', labelKey: 'o.std' },
          { code: 'enhanced', labelKey: 'o.enh' },
        ],
      },
      {
        fieldId: 'f_designation',
        primitive: 'string',
        control: 'select',
        labelKey: 'f.designation',
        options: [
          { code: 'none', labelKey: 'o.none2' },
          { code: 'income_eligible', labelKey: 'o.ie' },
          { code: 'qualified', labelKey: 'o.qual' },
        ],
      },
      { fieldId: 'f_eligible', primitive: 'boolean', control: 'switch', labelKey: 'f.eligible' },
      // A signature binds immutable field ids and the schema version. The array
      // container is the target, never a row member.
      {
        fieldId: 'f_signature',
        primitive: 'signature_ref',
        control: 'signature_capture',
        labelKey: 'f.sig',
        covers: ['f_customer_name', 'f_measures', 'f_total_installed_cost'],
      },
    ],
    rules: [
      // A business key must be unique even though the row identity is natural.
      {
        ruleId: 'r_measure_codes_unique',
        kind: 'validate',
        scope: 'array',
        fieldId: 'f_measures',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.codes',
        expr: 'is_unique(f_measures, f_measure_code)',
      },
      // Each measure has the programme's required photos. The count is a table output,
      // so the programme changes it without a release.
      {
        ruleId: 'r_photos_per_measure',
        kind: 'validate',
        scope: 'array',
        fieldId: 'f_measures',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.photos',
        expr: 'all(m in f_measures: count_where(p in f_photos: p.f_photo_measure_code == m.f_measure_code) >= decide_keys(t_photo_policy, [m.f_measure_kind]).required_count)',
      },
      // A same-unit total: the row is only counted when its unit is square metres. There is
      // no quantity-with-unit primitive, so a cross-unit total would be meaningless.
      {
        ruleId: 'r_total_area_matches',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_total_area_sqm',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.area',
        params: {
          total: 'f_total_area_sqm',
          sum: 'sum(m in f_measures: to_decimal(m.f_quantity) if m.f_unit == "sqm")',
        },
        expr: 'f_total_area_sqm == sum(m in f_measures: to_decimal(m.f_quantity) if m.f_unit == "sqm")',
      },
      // The cost total is money, so it sums minor units and converts once.
      {
        ruleId: 'r_total_installed_cost',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total_installed_cost',
        evaluateOn: 'client',
        expr: 'money_from_minor(sum(m in f_measures: money_minor(m.f_cost) if m.f_installed == true), "USD", 2, "half_up")',
      },
      // Safety: Pass/Caution/Fail/NA is a closed string domain, never a nullable boolean. An
      // all-electric home has no combustion test, so the guard decides rather than the field.
      {
        ruleId: 'r_combustion_pass',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_combustion_action',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.comb',
        expr: 'f_has_combustion_appliance == false or f_combustion.f_combustion_action != "fail"',
      },
      {
        ruleId: 'r_spillage_none',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_spillage',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.spill',
        expr: 'f_has_combustion_appliance == false or f_combustion.f_spillage != "spillage"',
      },
      // A `minimum`/`maximum` declaration compiles to an unguarded rule, so on a field inside
      // a conditionally hidden record it reports UNKNOWN for an absent value and blocks the
      // all-electric branch. The bounds are therefore hand-written with the visibility guard;
      // this is the cost of a conditional section, named in the report.
      {
        ruleId: 'r_co_range',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_co_ppm',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.co',
        expr: 'f_has_combustion_appliance == false or (0 <= f_combustion.f_co_ppm and f_combustion.f_co_ppm <= 1000)',
      },
      {
        ruleId: 'r_draft_range',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_draft_pa',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.draft',
        expr: 'f_has_combustion_appliance == false or (decimal "-10" <= f_combustion.f_draft_pa and f_combustion.f_draft_pa <= decimal "0")',
      },
      // An open barrier blocks close-out until it is cleared.
      {
        ruleId: 'r_barrier_cleared',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.barrier',
        expr: 'f_barrier_present == false or f_barrier_cleared == true',
      },
      // A threshold in the document, and the barrier policy decides whether the test is
      // disabled. `enabled` is a rule kind, not a field member.
      {
        ruleId: 'r_lel_threshold',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_lel_pct',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.lel',
        expr: 'f_barrier_present == false or f_barrier_type != "lel" or f_lel_pct <= decimal "10"',
      },
      {
        ruleId: 'r_cfm50_pre_enabled',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_cfm50_pre',
        evaluateOn: 'client',
        expr: 'f_barrier_present == false or f_barrier_cleared == true or decide_keys(t_barrier_policy, [f_barrier_type]).disables_blower_door == false',
      },
      {
        ruleId: 'r_cfm50_post_enabled',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_cfm50_post',
        evaluateOn: 'client',
        expr: 'f_barrier_present == false or f_barrier_cleared == true or decide_keys(t_barrier_policy, [f_barrier_type]).disables_blower_door == false',
      },
      // A test not performed cannot carry readings. `empty()` answers presence; a
      // `null` comparison would answer UNKNOWN for an absent member and block.
      {
        ruleId: 'r_bd_consistency',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.bd',
        expr: 'f_blower_door.f_bd_performed == true or (empty(f_blower_door.f_cfm50_pre) and empty(f_blower_door.f_cfm50_post))',
      },
      {
        ruleId: 'r_cfm50_post_le_pre',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_cfm50_post',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.prepost',
        expr: 'f_blower_door.f_bd_performed == false or f_blower_door.f_cfm50_post <= f_blower_door.f_cfm50_pre',
      },
      {
        ruleId: 'r_cfm50_threshold',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_cfm50_post',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.threshold',
        expr: 'f_blower_door.f_bd_performed == false or f_blower_door.f_cfm50_post <= f_blower_door.f_cfm50_target',
      },
      // The appointment and the actual visit are date/instant facts.
      {
        ruleId: 'r_window_ordered',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_window_end',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.window',
        expr: 'f_window_start <= f_window_end',
      },
      {
        ruleId: 'r_slot_in_window',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_slot',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.slot',
        expr: 'f_window_start <= f_slot.localDate and f_slot.localDate <= f_window_end',
      },
      {
        ruleId: 'r_visit_in_window',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_visit_date',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.visitwindow',
        expr: 'f_window_start <= f_visit_date and f_visit_date <= f_window_end',
      },
      {
        ruleId: 'r_times_ordered',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_ended_at',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.times',
        expr: 'f_started_at == null or f_ended_at == null or f_started_at < f_ended_at',
      },
      // The verifier recomputes the binding over the declared coverage, in order.
      {
        ruleId: 'r_signature_binds',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_signature',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.sig',
        expr: 'digest([f_customer_name, f_measures, f_total_installed_cost], context.schema_version) == f_signature.dataHash',
      },
      // Income-eligible work carries a designation.
      {
        ruleId: 'r_eligible_ie_designation',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'v.eligible',
        expr: 'f_rate_code != "ie" or f_designation != "none"',
      },
      // One hard close-out gate, each item naming the fact it folds. The gate
      // is the same artifact on the device and the server, so the checklist cannot differ.
      {
        ruleId: 'r_gate_intake',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'g.closeout',
        expr: 'true',
        gate: {
          hard: true,
          items: [
            { itemId: 'g_intake', messageKey: 'g.intake', expr: 'required_in("step_intake")' },
            {
              itemId: 'g_measures',
              messageKey: 'g.measures',
              expr: 'required_in("step_measures")',
            },
            { itemId: 'g_codes', messageKey: 'g.codes', expr: 'rule_ok("r_measure_codes_unique")' },
            { itemId: 'g_photos', messageKey: 'g.photos', expr: 'rule_ok("r_photos_per_measure")' },
            { itemId: 'g_area', messageKey: 'g.area', expr: 'rule_ok("r_total_area_matches")' },
            {
              itemId: 'g_combustion',
              messageKey: 'g.combustion',
              expr: 'rule_ok("r_combustion_pass")',
            },
            { itemId: 'g_spillage', messageKey: 'g.spillage', expr: 'rule_ok("r_spillage_none")' },
            { itemId: 'g_barrier', messageKey: 'g.barrier', expr: 'rule_ok("r_barrier_cleared")' },
            { itemId: 'g_lel', messageKey: 'g.lel', expr: 'rule_ok("r_lel_threshold")' },
            { itemId: 'g_bd', messageKey: 'g.bd', expr: 'rule_ok("r_bd_consistency")' },
            {
              itemId: 'g_prepost',
              messageKey: 'g.prepost',
              expr: 'rule_ok("r_cfm50_post_le_pre")',
            },
            {
              itemId: 'g_threshold',
              messageKey: 'g.threshold',
              expr: 'rule_ok("r_cfm50_threshold")',
            },
            {
              itemId: 'g_window',
              messageKey: 'g.window',
              expr: 'rule_ok("r_window_ordered") and rule_ok("r_slot_in_window") and rule_ok("r_visit_in_window") and rule_ok("r_times_ordered")',
            },
            {
              itemId: 'g_signature',
              messageKey: 'g.signature',
              expr: 'rule_ok("r_signature_binds")',
            },
            {
              itemId: 'g_eligible',
              messageKey: 'g.eligible',
              expr: 'rule_ok("r_eligible_ie_designation")',
            },
          ],
        },
      },
    ],
    layout: [
      { kind: 'heading', titleKey: 'l.heading', textKey: 'l.heading.text' },
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 'step_intake',
            titleKey: 'l.intake',
            children: [
              { kind: 'field', fieldId: 'f_account_number' },
              { kind: 'field', fieldId: 'f_premise_id' },
              { kind: 'field', fieldId: 'f_customer_name' },
              { kind: 'field', fieldId: 'f_address_line1' },
              { kind: 'field', fieldId: 'f_address_city' },
              { kind: 'field', fieldId: 'f_address_postcode' },
              { kind: 'field', fieldId: 'f_fuel_types' },
              { kind: 'field', fieldId: 'f_rate_code' },
              { kind: 'field', fieldId: 'f_other_supplier_electric' },
              { kind: 'field', fieldId: 'f_electric_account' },
              { kind: 'field', fieldId: 'f_visit_type' },
              { kind: 'field', fieldId: 'f_window_start' },
              { kind: 'field', fieldId: 'f_window_end' },
              { kind: 'field', fieldId: 'f_slot' },
              { kind: 'field', fieldId: 'f_visit_date' },
              { kind: 'field', fieldId: 'f_started_at' },
              { kind: 'field', fieldId: 'f_ended_at' },
            ],
          },
          {
            kind: 'step',
            stepId: 'step_measures',
            titleKey: 'l.measures',
            children: [
              { kind: 'field', fieldId: 'f_measures' },
              { kind: 'field', fieldId: 'f_total_area_sqm' },
              { kind: 'field', fieldId: 'f_total_installed_cost' },
              { kind: 'field', fieldId: 'f_incentive_level' },
              { kind: 'field', fieldId: 'f_designation' },
              { kind: 'field', fieldId: 'f_eligible' },
            ],
          },
          {
            kind: 'step',
            stepId: 'step_safety',
            titleKey: 'l.safety',
            children: [
              { kind: 'field', fieldId: 'f_has_combustion_appliance' },
              { kind: 'field', fieldId: 'f_co_ppm' },
              { kind: 'field', fieldId: 'f_draft_pa' },
              { kind: 'field', fieldId: 'f_spillage' },
              { kind: 'field', fieldId: 'f_combustion_action' },
              { kind: 'field', fieldId: 'f_barrier_present' },
              { kind: 'field', fieldId: 'f_barrier_type' },
              { kind: 'field', fieldId: 'f_barrier_location' },
              { kind: 'field', fieldId: 'f_lel_pct' },
              { kind: 'field', fieldId: 'f_barrier_cleared' },
              { kind: 'field', fieldId: 'f_bd_performed' },
              { kind: 'field', fieldId: 'f_cfm50_pre' },
              { kind: 'field', fieldId: 'f_cfm50_post' },
              { kind: 'field', fieldId: 'f_cfm50_target' },
            ],
          },
          {
            kind: 'step',
            stepId: 'step_evidence',
            titleKey: 'l.evidence',
            children: [{ kind: 'field', fieldId: 'f_photos' }],
          },
          {
            kind: 'step',
            stepId: 'step_signoff',
            titleKey: 'l.signoff',
            children: [{ kind: 'field', fieldId: 'f_signature' }],
          },
        ],
      },
      {
        kind: 'summary_card',
        titleKey: 'l.summary',
        readouts: [
          { labelKey: 'l.sum.area', value: 'f_total_area_sqm' },
          { labelKey: 'l.sum.cost', value: 'f_total_installed_cost' },
          { labelKey: 'l.sum.eligible', value: 'f_eligible' },
        ],
      },
    ],
    messages: {
      'form.title': { en: 'Program intake' },
      'f.account': { en: 'Account number' },
      'f.premise': { en: 'Premise ID' },
      'f.name': { en: 'Customer name' },
      'f.address': { en: 'Premise address' },
      'f.addr1': { en: 'Line 1' },
      'f.city': { en: 'City' },
      'f.post': { en: 'Postcode' },
      'f.fuels': { en: 'Fuel types' },
      'f.rate': { en: 'Rate code' },
      'f.otherpa': { en: 'Another supplier provides electricity' },
      'f.elec': { en: 'Electric account' },
      'f.visit': { en: 'Visit type' },
      'f.wstart': { en: 'Window start' },
      'f.wend': { en: 'Window end' },
      'f.slot': { en: 'Appointment slot' },
      'f.visitdate': { en: 'Visit date' },
      'f.started': { en: 'Started at' },
      'f.ended': { en: 'Ended at' },
      'f.measures': { en: 'Measures' },
      'f.mcode': { en: 'Code' },
      'f.mdesc': { en: 'Description' },
      'f.mkind': { en: 'Measure kind' },
      'f.qty': { en: 'Quantity' },
      'f.unit': { en: 'Unit' },
      'f.installed': { en: 'Installed' },
      'f.cost': { en: 'Cost' },
      'f.totalarea': { en: 'Total area (sqm)' },
      'f.totalcost': { en: 'Total installed cost' },
      'f.hascomb': { en: 'Combustion appliance present' },
      'f.comb': { en: 'Combustion safety' },
      'f.co': { en: 'CO ppm' },
      'f.draft': { en: 'Draft pressure (Pa)' },
      'f.spill': { en: 'Spillage' },
      'f.action': { en: 'Action level' },
      'f.barrier': { en: 'Barrier present' },
      'f.btype': { en: 'Barrier type' },
      'f.bloc': { en: 'Barrier location' },
      'f.lel': { en: 'LEL %' },
      'f.bcleared': { en: 'Barrier cleared' },
      'f.bd': { en: 'Blower door' },
      'f.bdperf': { en: 'Test performed' },
      'f.pre': { en: 'CFM50 pre' },
      'f.cfmpost': { en: 'CFM50 post' },
      'f.target': { en: 'CFM50 target' },
      'f.photos': { en: 'Photos' },
      'f.photo': { en: 'Photo' },
      'f.pmcode': { en: 'Photo measure code' },
      'f.pkind': { en: 'Photo kind' },
      'f.incentive': { en: 'Incentive level' },
      'f.designation': { en: 'Designation' },
      'f.eligible': { en: 'Eligible' },
      'f.sig': { en: 'Customer signature' },
      'o.gas': { en: 'Gas' },
      'o.electric': { en: 'Electric' },
      'o.oil': { en: 'Oil' },
      'o.propane': { en: 'Propane' },
      'o.r1': { en: 'R-1' },
      'o.r2': { en: 'R-2' },
      'o.r3': { en: 'R-3' },
      'o.ie': { en: 'IE' },
      'o.site_visit': { en: 'Site visit' },
      'o.quality_check': { en: 'Quality check' },
      'o.follow_up': { en: 'Follow-up' },
      'o.ins': { en: 'Insulation' },
      'o.air': { en: 'Air sealing' },
      'o.hp': { en: 'Heat pump' },
      'o.sqm': { en: 'sqm' },
      'o.lm': { en: 'lm' },
      'o.each': { en: 'each' },
      'o.none': { en: 'None' },
      'o.spill': { en: 'Spillage' },
      'o.pass': { en: 'Pass' },
      'o.caution': { en: 'Caution' },
      'o.fail': { en: 'Fail' },
      'o.na': { en: 'N/A' },
      'o.mold': { en: 'Mold' },
      'o.verm': { en: 'Vermiculite' },
      'o.lel': { en: 'LEL' },
      'o.before': { en: 'Before' },
      'o.after': { en: 'After' },
      'o.nameplate': { en: 'Nameplate' },
      'o.std': { en: 'Standard' },
      'o.enh': { en: 'Enhanced' },
      'o.none2': { en: 'None' },
      'o.qual': { en: 'Qualified' },
      'v.account': { en: 'Account number is required' },
      'v.name': { en: 'Name is required' },
      'v.addr': { en: 'Address is required' },
      'v.rate': { en: 'Rate code is required' },
      'v.elec': { en: 'Electric account is required when another supplier provides power' },
      'v.visit': { en: 'Visit type is required' },
      'v.window': { en: 'Enter an ordered window' },
      'v.visitdate': { en: 'Visit date is required' },
      'v.qty': { en: 'Quantity must be at least 1' },
      'v.cost': { en: 'Cost cannot be negative' },
      'v.co': { en: 'CO reading is outside 0..1000 ppm' },
      'v.draft': { en: 'Draft pressure is outside -10..0 Pa' },
      'v.cfm': { en: 'CFM50 is outside 0..20000' },
      'v.codes': { en: 'Each measure code appears once' },
      'v.photos': { en: 'Each measure has fewer photos than the programme requires' },
      'v.area': { en: 'The recorded area does not equal the square-metre rows' },
      'v.comb': { en: 'Combustion action level is FAIL' },
      'v.spill': { en: 'Spillage recorded' },
      'v.barrier': { en: 'An open barrier blocks close-out' },
      'v.btype': { en: 'Barrier type is required' },
      'v.bloc': { en: 'Barrier location is required' },
      'v.lel': { en: 'LEL is above the 10% threshold' },
      'v.bd': { en: 'Blower door is not performed but CFM50 readings are entered' },
      'v.prepost': { en: 'Post CFM50 is above pre CFM50' },
      'v.threshold': { en: 'Post CFM50 is above the programme target' },
      'v.slot': { en: 'The slot is outside the appointment window' },
      'v.visitwindow': { en: 'The visit date is outside the appointment window' },
      'v.times': { en: 'End time is before start time' },
      'v.sig': { en: 'The signature does not bind the record' },
      'v.eligible': { en: 'An IE project needs a designation' },
      'g.closeout': { en: 'The assessment is not ready to close' },
      'g.intake': { en: 'Intake is incomplete' },
      'g.measures': { en: 'Measures are incomplete' },
      'g.codes': { en: 'Measure codes are not unique' },
      'g.photos': { en: 'Required photos are missing' },
      'g.area': { en: 'Area total does not reconcile' },
      'g.combustion': { en: 'Combustion action level failed' },
      'g.spillage': { en: 'Spillage is recorded' },
      'g.barrier': { en: 'A barrier is not cleared' },
      'g.lel': { en: 'LEL is above threshold' },
      'g.bd': { en: 'Blower-door consistency check failed' },
      'g.prepost': { en: 'Post CFM50 is above pre CFM50' },
      'g.threshold': { en: 'CFM50 is above target' },
      'g.window': { en: 'Appointment window is invalid' },
      'g.signature': { en: 'Customer signature is missing or does not bind' },
      'g.eligible': { en: 'Eligibility/designation check failed' },
      'l.heading': { en: 'Program intake' },
      'l.heading.text': { en: 'Capture intake, measures, safety and evidence.' },
      'l.intake': { en: 'Intake and scheduling' },
      'l.measures': { en: 'Measures and costs' },
      'l.safety': { en: 'Combustion safety and blower door' },
      'l.evidence': { en: 'Photo evidence' },
      'l.signoff': { en: 'Sign-off' },
      'l.summary': { en: 'Totals' },
      'l.sum.area': { en: 'Area (sqm)' },
      'l.sum.cost': { en: 'Installed cost' },
      'l.sum.eligible': { en: 'Eligible' },
    },
  };
}

const INSULATION_MEASURE = {
  f_measure_code: 'attic-insulation',
  f_measure_description: 'Blow attic to R-49',
  f_measure_kind: 'insulation',
  f_quantity: 24,
  f_unit: 'sqm',
  f_installed: true,
  f_cost: { minor: '120000', currency: 'USD', scale: 2 },
} satisfies WireValue;

const AIR_SEALING_MEASURE = {
  f_measure_code: 'attic-air-sealing',
  f_measure_description: 'Seal attic bypasses',
  f_measure_kind: 'air_sealing',
  f_quantity: 4,
  f_unit: 'lm',
  f_installed: true,
  f_cost: { minor: '30000', currency: 'USD', scale: 2 },
} satisfies WireValue;

const MEASURES: readonly WireValue[] = [INSULATION_MEASURE, AIR_SEALING_MEASURE];

const TOTAL_INSTALLED_COST: MoneyValue = { minor: '150000', currency: 'USD', scale: 2 };

/**
 * The signature the host writes. The binding is over the same three targets the field's
 * `covers` states, in the same order, at the artifact's schema version.
 */
const SIGNATURE_DATA_HASH = signatureBinding(
  [
    { target: { fieldId: 'f_customer_name' }, value: 'Ada Lovelace' },
    { target: { fieldId: 'f_measures' }, value: MEASURES },
    { target: { fieldId: 'f_total_installed_cost' }, value: TOTAL_INSTALLED_COST },
  ],
  1,
);

const PHOTO = (id: string): WireValue => ({
  id,
  sha256: id.repeat(64).slice(0, 64),
  mime: 'image/jpeg',
  byteSize: 1000,
  tags: [],
  status: 'CAPTURED',
});

const GOOD_SIGNATURE = {
  id: 'sig_1',
  mediaRefId: 'media_1',
  signerRole: 'CUSTOMER',
  signedAt: '2026-11-20T11:35:00.000Z',
  schemaVersion: 1,
  coveredTargets: [
    { fieldId: 'f_customer_name' },
    { fieldId: 'f_measures' },
    { fieldId: 'f_total_installed_cost' },
  ],
  dataHash: SIGNATURE_DATA_HASH,
  status: 'SIGNED',
} satisfies WireValue;

const GOOD_VALUES: Readonly<Record<string, unknown>> = {
  f_account_number: 'ACCT-0001',
  f_premise_id: 'PRM-77',
  f_customer_name: 'Ada Lovelace',
  f_premise_address: {
    f_address_line1: '1 Main St',
    f_address_city: 'Springfield',
    f_address_postcode: '01101',
  },
  f_fuel_types: ['gas', 'electric'],
  f_rate_code: 'r2',
  f_other_supplier_electric: false,
  f_visit_type: 'site_visit',
  f_window_start: '2026-11-18',
  f_window_end: '2026-11-22',
  f_visit_date: '2026-11-20',
  f_slot: {
    slotId: 'slot_1',
    localDate: '2026-11-20',
    start: '2026-11-20T09:00:00.000Z',
    end: '2026-11-20T11:00:00.000Z',
  },
  f_started_at: '2026-11-20T09:05:00.000Z',
  f_ended_at: '2026-11-20T11:30:00.000Z',
  f_measures: MEASURES,
  // The recorded total is entered and reconciled, not computed: a compute is the sole
  // authority for its target, so a computed total could not disagree with its rows.
  f_total_area_sqm: '24',
  f_total_installed_cost: TOTAL_INSTALLED_COST,
  f_has_combustion_appliance: true,
  f_combustion: {
    f_co_ppm: 8,
    f_draft_pa: '-2.5',
    f_spillage: 'none',
    f_combustion_action: 'pass',
  },
  f_barrier_present: false,
  f_barrier_cleared: true,
  f_blower_door: {
    f_bd_performed: true,
    f_cfm50_pre: 3200,
    f_cfm50_post: 2800,
    f_cfm50_target: 3000,
  },
  f_photos: [
    { f_photo: PHOTO('a'), f_photo_measure_code: 'attic-insulation', f_photo_kind: 'before' },
    { f_photo: PHOTO('b'), f_photo_measure_code: 'attic-insulation', f_photo_kind: 'after' },
    { f_photo: PHOTO('c'), f_photo_measure_code: 'attic-air-sealing', f_photo_kind: 'after' },
  ],
  f_incentive_level: 'enhanced',
  f_designation: 'income_eligible',
  f_eligible: true,
  f_signature: GOOD_SIGNATURE,
};

/** The same record with a duplicate measure code, a missing photo, an open barrier, and more. */
const BAD_VALUES: Readonly<Record<string, unknown>> = {
  ...GOOD_VALUES,
  f_measures: [INSULATION_MEASURE, { ...AIR_SEALING_MEASURE, f_measure_code: 'attic-insulation' }],
  f_total_area_sqm: '20',
  f_combustion: {
    f_co_ppm: 8,
    f_draft_pa: '-2.5',
    f_spillage: 'none',
    f_combustion_action: 'fail',
  },
  f_barrier_present: true,
  f_barrier_type: 'vermiculite',
  f_barrier_location: 'Attic',
  f_barrier_cleared: false,
  f_blower_door: {
    f_bd_performed: false,
    f_cfm50_pre: 3200,
    f_cfm50_post: 2800,
    f_cfm50_target: 3000,
  },
  f_photos: [
    { f_photo: PHOTO('a'), f_photo_measure_code: 'attic-insulation', f_photo_kind: 'before' },
    { f_photo: PHOTO('c'), f_photo_measure_code: 'attic-air-sealing', f_photo_kind: 'after' },
  ],
  f_signature: { ...GOOD_SIGNATURE, dataHash: '0'.repeat(64) },
};

/**
 * One declared field, at any depth. A declaration's members live under their container, so a
 * top-level map would miss `f_quantity` inside `f_measures`.
 */
function declaredField(
  fields: readonly CompiledField[],
  fieldId: string,
): CompiledField | undefined {
  for (const field of fields) {
    if (field.fieldId === fieldId) return field;
    const nested = field.fields === undefined ? undefined : declaredField(field.fields, fieldId);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

interface ProgramIntakeFixture {
  readonly schema: CompiledSchema;
  readonly tables: readonly LookupTableDocument[];
  readonly env: EvaluationEnv;
}

let fixture: ProgramIntakeFixture;

beforeAll(() => {
  const installation = compileDatasetInstallation([
    { format: 'json', text: PHOTO_POLICY },
    { format: 'json', text: BARRIER_POLICY },
  ]);
  if (!installation.ok) {
    throw new Error(
      `the programme policy tables do not compile:\n${installation.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  const datasets: readonly CompiledDatasetDeclaration[] = installation.datasets.map(
    (dataset) => dataset.declaration,
  );
  const tables = installation.datasets.map((dataset) => dataset.document);
  const result = compile(JSON.stringify(programIntakeDocument()), {
    producerVersion: null,
    datasets,
  });
  if (!result.ok) {
    throw new Error(
      `the programme intake document does not compile:\n${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  fixture = {
    schema: result.schema,
    tables,
    env: { tier: 'client', recordDate: '2026-11-20', lookup: new MemoryLookupStore(tables) },
  };
});

function evaluateValues(values: Readonly<Record<string, unknown>>): EvaluationReport {
  const input: EvaluationInput = { values };
  return evaluate(fixture.schema, input, fixture.env);
}

/** The gate items whose status is not PASS, in declaration order. */
function failingGateItems(report: EvaluationReport): readonly string[] {
  const gate = report.gates?.['r_gate_intake'];
  if (gate === undefined || !('items' in gate)) return [];
  return gate.items.filter((item) => item.status !== 'PASS').map((item) => item.itemId);
}

/** One rule's result, refusing the case where the document does not declare it. */
function rule(report: EvaluationReport, ruleId: string) {
  const found = report.rules.find((entry) => entry.ruleId === ruleId);
  if (found === undefined) throw new Error(`the report does not carry rule ${ruleId}`);
  return found;
}

describe('a representative programme intake document', () => {
  it('compiles with the policy tables pinned, and states the form’s primitives', () => {
    expect(fixture.schema.schemaId).toBe('s_program_intake');
    expect(fixture.schema.datasets?.map((ref) => ref.tableId)).toEqual([
      't_photo_policy',
      't_barrier_policy',
    ]);
    // The metaschema has no quantity-with-unit primitive: the number and the unit are two
    // declarations, and the total filters by unit. This is the workaround, not a model type.
    expect(declaredField(fixture.schema.fields, 'f_quantity')?.primitive).toBe('integer');
    expect(declaredField(fixture.schema.fields, 'f_unit')?.primitive).toBe('string');
    expect(declaredField(fixture.schema.fields, 'f_cost')?.primitive).toBe('money');
    expect(declaredField(fixture.schema.fields, 'f_slot')?.primitive).toBe('timeslot');
    expect(declaredField(fixture.schema.fields, 'f_signature')?.primitive).toBe('signature_ref');
    expect(declaredField(fixture.schema.fields, 'f_signature')?.covers).toEqual([
      'f_customer_name',
      'f_measures',
      'f_total_installed_cost',
    ]);
  });

  it('passes a complete record, computes the cost total, and seals the report', () => {
    const report = evaluateValues(GOOD_VALUES);
    expect(report.status).toBe('PASS');
    expect(failingGateItems(report)).toEqual([]);
    const gate = report.gates?.['r_gate_intake'];
    expect(gate !== undefined && 'items' in gate ? gate.items : []).toHaveLength(15);

    // 24 sqm of insulation + 4 lm of air sealing: the area total counts only square metres.
    expect(rule(report, 'r_total_area_matches').status).toBe('PASS');
    expect(rule(report, 'r_total_installed_cost').value).toEqual({
      minor: '150000',
      currency: 'USD',
      scale: 2,
    });

    // The photo count is the table's output, not a hard-coded three: two insulation photos and
    // one air-sealing photo clear the policy.
    expect(rule(report, 'r_photos_per_measure').status).toBe('PASS');
    expect(
      report.lookups.some(
        (lookup) =>
          lookup.tableId === 't_photo_policy' &&
          'hit' in lookup &&
          lookup.hit &&
          lookup.matchedRowId === 'r_ins',
      ),
    ).toBe(true);

    // The report is sealed: its hash is the restricted-JCS hash of its body, and the body is
    // frozen so a later edit cannot invalidate the evidence.
    const { reportHash, ...body } = report;
    expect(reportHash).toMatch(/^[0-9a-f]{64}$/);
    expect(sealReport(body).reportHash).toBe(reportHash);
    expect(Object.isFrozen(report)).toBe(true);
  });

  it('fails an incomplete record and names each blocker on the gate', () => {
    const report = evaluateValues(BAD_VALUES);
    expect(report.status).toBe('FAIL');

    // Every item names the fact it folds, so a technician can read the reason rather than
    // "the form is invalid". The duplicate code makes the natural-key rows unaddressable, so
    // the item-scoped declaration minima also report FAIL; the gate items below are the
    // business blockers the close-out is required to name.
    expect(failingGateItems(report)).toEqual([
      'g_codes',
      'g_photos',
      'g_area',
      'g_combustion',
      'g_barrier',
      'g_bd',
      'g_signature',
    ]);

    expect(rule(report, 'r_measure_codes_unique').status).toBe('FAIL');
    expect(rule(report, 'r_photos_per_measure').status).toBe('FAIL');
    expect(rule(report, 'r_total_area_matches').status).toBe('FAIL');
    // The arithmetic still holds under the duplicate code: the failure is policy, not a
    // collapse of the money total.
    expect(rule(report, 'r_total_installed_cost').value).toEqual({
      minor: '150000',
      currency: 'USD',
      scale: 2,
    });
    expect(rule(report, 'r_combustion_pass').status).toBe('FAIL');
    expect(rule(report, 'r_barrier_cleared').status).toBe('FAIL');
    expect(rule(report, 'r_bd_consistency').status).toBe('FAIL');
    expect(rule(report, 'r_signature_binds').status).toBe('FAIL');
    // The blower-door test is disabled by the uncleared vermiculite barrier, which is the
    // `enabled` branch rather than a blocking failure by itself.
    expect(rule(report, 'r_cfm50_pre_enabled').status).toBe('FAIL');
    expect(rule(report, 'r_cfm50_post_enabled').status).toBe('FAIL');
  });

  it('blocks the intake step when a required field is absent', () => {
    const withoutAccount = Object.fromEntries(
      Object.entries(GOOD_VALUES).filter(([key]) => key !== 'f_account_number'),
    );
    const report = evaluateValues(withoutAccount);
    // A `required` rule's status is its condition, not presence; the gate's `required_in`
    // fold is what reads presence and blocks. This is the difference between a declaration
    // and a submission refusal.
    expect(rule(report, 'r_f_account_number_required').status).toBe('PASS');
    expect(failingGateItems(report)).toEqual(['g_intake']);
    expect(report.status).toBe('FAIL');
  });

  it('prices the quantity-with-unit workaround: 24 sqm, never 28 units', () => {
    const report = evaluateValues(GOOD_VALUES);
    const rawSum = 24 + 4;
    expect(rawSum).toBe(28);
    // The model cannot add square metres to linear metres, so the total is the filtered
    // square-metre total. The four linear metres are excluded by declaration, not by
    // convention, and a cross-unit total would be arithmetically meaningless.
    expect(rule(report, 'r_total_area_matches').status).toBe('PASS');
    expect(declaredField(fixture.schema.fields, 'f_quantity')?.primitive).toBe('integer');
    expect(declaredField(fixture.schema.fields, 'f_unit')?.primitive).toBe('string');
  });

  it('passes an all-electric record with no combustion test', () => {
    const withoutCombustion = Object.fromEntries(
      Object.entries(GOOD_VALUES).filter(([key]) => key !== 'f_combustion'),
    );
    const allElectric: Readonly<Record<string, unknown>> = {
      ...withoutCombustion,
      f_fuel_types: ['electric'],
      f_has_combustion_appliance: false,
    };
    const report = evaluateValues(allElectric);
    expect(report.status).toBe('PASS');
    expect(rule(report, 'r_combustion_pass').status).toBe('PASS');
    expect(rule(report, 'r_spillage_none').status).toBe('PASS');
  });
});

describe('where this form stops', () => {
  it('refuses a photo array declared inside a measure row', () => {
    const nested = {
      schemaId: 's_program_intake_nested_photo',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_measures',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_measure_code' },
          fields: [
            { fieldId: 'f_measure_code', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_measure_photos',
              primitive: 'array',
              control: 'tags',
              rowKey: { mode: 'assigned' },
              items: { primitive: 'media_ref' },
              minItems: 1,
            },
          ],
        },
      ],
    };
    const result = compile(JSON.stringify(nested), { producerVersion: null });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // `MODEL-2.1.17`: a nested array is refused because v1 addresses no row for it. The flat
    // photo table above is the workaround; it duplicates the measure code into every photo.
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'INVALID_RULE_SCOPE',
        path: '$.fields[0].fields[1].minItems',
        detail:
          '`minItems` on field `f_measure_photos` counts the entries of an array declared inside array `f_measures`; v1 addresses no row for a nested array, so move this array to the top level or drop `minItems`',
      }),
    );
  });

  it('refuses a write to a control an enabled rule disables', () => {
    const refusal = checkWrite({
      ref: { fieldId: 'f_cfm50_pre' },
      origin: 'user',
      access: 'read_write',
      enabled: false,
      primitive: 'integer',
      item: false,
      changed: true,
    });
    expect(refusal).toEqual({
      outcome: 'refused',
      code: 'DISABLED',
      origin: 'user',
      fieldId: 'f_cfm50_pre',
    });
  });

  it('accepts a business-invalid value at the write predicate and blocks only the submission', () => {
    // `checkWrite` refuses access, a disabled control, an unaddressable row and an ingestion that
    // would change a held value. It does not run `validate` rules, so the field-level "prevented
    // from being saved" arm is the host's; the submission arm is the gate below.
    const refusal = checkWrite({
      ref: { fieldId: 'f_combustion_action' },
      origin: 'user',
      access: 'read_write',
      enabled: true,
      primitive: 'string',
      item: false,
      changed: true,
    });
    expect(refusal).toBeUndefined();

    const report = evaluateValues(BAD_VALUES);
    expect(rule(report, 'r_combustion_pass').status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
  });
});
