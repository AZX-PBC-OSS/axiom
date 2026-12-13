import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompileOptions } from '@azx-pbc/axiom-compiler';
import {
  artifactBehaviour,
  canonicalHash,
  createEngine,
  evaluateSubmission,
  sealReport,
  submissionVerdict,
  toEngineOperations,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledSchema,
  LookupTableDocument,
  SubmissionAuthority,
  SubmissionTrust,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';

/**
 * The workflow patterns a host composes into a multi-stage journey, executed through the public
 * doors.
 *
 * A workflow is many artifacts and one application; Axiom owns one artifact at a time. These
 * cases are the patterns a host writes around that seam, each proved against the compiler and the
 * engine rather than described: a multi-file row, a warn-and-acknowledge pair with a sealed server
 * evidence package, blocking gate composition via `rule_ok` across `warn` `validate`, `screen`,
 * and `gate` rules (including hidden warning targets), a checklist derived from a decision table,
 * and a suggested row the array keys from its own data.
 *
 * Every document is built in memory and every assertion is an observable outcome: a compiled
 * declaration, a report entry, a patch list, a row manifest. Nothing here reads a guide or a
 * fixture, so a page may be rewritten without moving these cases. The auditable override and the
 * seeded `assigned` row are proved beside the mechanisms they belong to
 * (`test/model/computed-and-rule-matrix.test.ts` and
 * `packages/runtime/src/__tests__/engine-identity.test.ts`) and are not repeated here.
 */

const READ_WRITE: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

/** The compiled artifact, or the diagnostics that refused the document, with any dataset pins. */
function compileOrThrow(document: unknown, options: CompileOptions = {}): CompiledSchema {
  const result = compile(JSON.stringify(document), options);
  if (!result.ok) {
    throw new Error(
      result.diagnostics
        .map((entry) => `${entry.code} at ${entry.path}: ${entry.detail}`)
        .join('; '),
    );
  }
  return result.schema;
}

describe('a multi-file upload row', () => {
  it('compiles a record row carrying the file, its document type and a per-file note', () => {
    const schema = compileOrThrow({
      schemaId: 's_workflow_documents',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_documents',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_file', primitive: 'media_ref', control: 'media_capture' },
            {
              fieldId: 'f_document_type',
              primitive: 'string',
              control: 'select',
              options: [{ code: 'invoice', labelKey: 'document.invoice' }],
            },
            { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
          ],
        },
      ],
      rules: [],
      messages: { 'document.invoice': { en: 'Invoice' } },
    });

    // The three members keep the primitive and control the author declared, so a renderer paints
    // a capture control, a typed select and a free-text note inside one repeating row.
    expect(schema.fields[0]).toMatchObject({
      fieldId: 'f_documents',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_file', primitive: 'media_ref', control: 'media_capture' },
        { fieldId: 'f_document_type', primitive: 'string', control: 'select' },
        { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
      ],
    });
  });
});

describe('a warning with an acknowledgment as data', () => {
  const document = {
    schemaId: 's_continue_with_acknowledgment',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_area_sqm', primitive: 'decimal', control: 'decimal' },
      {
        fieldId: 'f_acknowledgement',
        primitive: 'string',
        control: 'textarea',
        requiredWhen: 'not(f_area_sqm > 0)',
        requiredMessageKey: 'msg.acknowledge',
      },
    ],
    rules: [
      {
        ruleId: 'r_area_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_area_sqm',
        evaluateOn: 'client',
        severity: 'warn',
        messageKey: 'msg.area',
        expr: 'f_area_sqm > 0',
      },
      {
        ruleId: 'r_acknowledgement_content',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_acknowledgement',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'msg.acknowledge',
        expr: 'f_area_sqm > 0 or len(trim(f_acknowledgement ?? "")) > 0',
      },
    ],
    messages: {
      'msg.area': { en: 'A zero area is unusual.' },
      'msg.acknowledge': { en: 'Acknowledge the zero area to continue.' },
    },
  } as const;

  const schema = compileOrThrow(document);

  it.each([
    {
      record: 'a zero area with no acknowledgment',
      values: { f_area_sqm: '0' },
      outcome: 'BLOCKED',
    },
    {
      record: 'a zero area acknowledged in words',
      values: { f_area_sqm: '0', f_acknowledgement: 'Measured twice, zero.' },
      outcome: 'SUBMIT',
    },
    {
      record: 'a zero area acknowledged with a blank string',
      values: { f_area_sqm: '0', f_acknowledgement: '' },
      outcome: 'BLOCKED',
    },
    {
      record: 'a zero area acknowledged with whitespace',
      values: { f_area_sqm: '0', f_acknowledgement: '   ' },
      outcome: 'BLOCKED',
    },
    { record: 'a positive area', values: { f_area_sqm: '4' }, outcome: 'SUBMIT' },
    {
      record: 'a positive area beside an empty acknowledgment',
      values: { f_area_sqm: '4', f_acknowledgement: '' },
      outcome: 'SUBMIT',
    },
  ])('$record settles as $outcome', ({ values, outcome }) => {
    // The warning never blocks (`RULES-1.1.5`); the acknowledgment is a field whose requirement
    // is the negation of the warning's own condition, and `""` counts as present, so the blocking
    // rule is what refuses a blank one.
    const verdict = submissionVerdict(schema, { values }, { tier: 'client' });
    expect(verdict.outcome).toBe(outcome);
    if (verdict.outcome === 'REFUSED') throw new Error(JSON.stringify(verdict.refusal));
    expect(verdict.report.rules.find((rule) => rule.ruleId === 'r_area_positive')).toMatchObject({
      status: values.f_area_sqm === '0' ? 'FAIL' : 'PASS',
      severity: 'warn',
    });
  });

  it('produces a sealed server evidence package retaining the acknowledgment and warning ruleHash', () => {
    const authority: SubmissionAuthority = {};
    const trust: SubmissionTrust = {
      kind: 'access',
      entries: [
        { fieldId: 'f_area_sqm', access: 'read_write' },
        { fieldId: 'f_acknowledgement', access: 'read_write' },
      ],
    };

    const evaluated = evaluateSubmission(
      schema,
      { values: { f_area_sqm: '0', f_acknowledgement: 'Measured twice, zero.' } },
      { tier: 'server' },
      authority,
      trust,
    );

    expect(evaluated.outcome).toBe('evaluated');
    if (evaluated.outcome !== 'evaluated') return;

    expect(evaluated.readiness.verdict).toBe('SUBMIT');
    expect(evaluated.input.values).toEqual({
      f_area_sqm: '0',
      f_acknowledgement: 'Measured twice, zero.',
    });

    const expectedWarningRuleHash = artifactBehaviour(schema).rules.find(
      (entry) => entry.ruleId === 'r_area_positive',
    )?.ruleHash;
    const reportedWarning = evaluated.report.rules.find(
      (rule) => rule.ruleId === 'r_area_positive',
    );
    expect(reportedWarning).toMatchObject({
      ruleId: 'r_area_positive',
      status: 'FAIL',
      severity: 'warn',
    });
    expect(reportedWarning?.ruleHash).toMatch(/^[0-9a-f]{64}$/);
    expect(reportedWarning?.ruleHash).toBe(expectedWarningRuleHash);

    const { reportHash, ...reportBody } = evaluated.report;
    expect(reportHash).toMatch(/^[0-9a-f]{64}$/);
    expect(canonicalHash(reportBody)).toBe(reportHash);
    expect(sealReport(reportBody).reportHash).toBe(reportHash);

    // The sealed report covers rule outcomes rather than literal field text: a second submission
    // with a different non-empty note seals to the same reportHash, which is why the host retains
    // the submitted record alongside the sealed report.
    const alternate = evaluateSubmission(
      schema,
      { values: { f_area_sqm: '0', f_acknowledgement: 'Confirmed zero on site.' } },
      { tier: 'server' },
      authority,
      trust,
    );
    expect(alternate.outcome).toBe('evaluated');
    if (alternate.outcome !== 'evaluated') return;
    expect(alternate.readiness.verdict).toBe('SUBMIT');
    expect(alternate.input.values['f_acknowledgement']).toBe('Confirmed zero on site.');
    expect(alternate.report.reportHash).toBe(reportHash);

    // Replay also depends on the effective evaluation environment (such as `env.capabilities`):
    // changing capabilities for a capability-sensitive rule changes the sealed `reportHash`.
    const capabilitySchema = compileOrThrow({
      schemaId: 's_capability_evidence',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_area_sqm', primitive: 'decimal', control: 'decimal' }],
      rules: [
        {
          ruleId: 'r_area_strict',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_area_sqm',
          evaluateOn: 'client',
          severity: 'warn',
          messageKey: 'msg.area',
          expr: 'not(has_cap("strict_area")) or f_area_sqm > 0',
        },
      ],
      messages: { 'msg.area': { en: 'A zero area is unusual.' } },
    });
    const areaTrust: SubmissionTrust = {
      kind: 'access',
      entries: [{ fieldId: 'f_area_sqm', access: 'read_write' }],
    };
    const withoutCap = evaluateSubmission(
      capabilitySchema,
      { values: { f_area_sqm: '0' } },
      { tier: 'server' },
      authority,
      areaTrust,
    );
    const withCap = evaluateSubmission(
      capabilitySchema,
      { values: { f_area_sqm: '0' } },
      { tier: 'server', capabilities: ['strict_area'] },
      authority,
      areaTrust,
    );
    const replayedWithCap = evaluateSubmission(
      capabilitySchema,
      { values: { f_area_sqm: '0' } },
      { tier: 'server', capabilities: ['strict_area'] },
      authority,
      areaTrust,
    );
    expect(withoutCap.outcome).toBe('evaluated');
    expect(withCap.outcome).toBe('evaluated');
    expect(replayedWithCap.outcome).toBe('evaluated');
    if (
      withoutCap.outcome !== 'evaluated' ||
      withCap.outcome !== 'evaluated' ||
      replayedWithCap.outcome !== 'evaluated'
    ) {
      return;
    }
    expect(withCap.report.reportHash).toBe(replayedWithCap.report.reportHash);
    expect(withCap.report.reportHash).not.toBe(withoutCap.report.reportHash);
  });
});

describe('blocking gate composition across warn validate, screen, and gate rules', () => {
  const gatedSchema = compileOrThrow({
    schemaId: 's_warn_gate_composition',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'g_ack_gate',
    primaryScreenId: 'r_warn_screen',
    fields: [
      { fieldId: 'f_area_sqm', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_risk_score', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_ack_area', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_ack_screen', primitive: 'boolean', control: 'checkbox' },
    ],
    rules: [
      {
        ruleId: 'r_warn_area',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_area_sqm',
        evaluateOn: 'client',
        severity: 'warn',
        messageKey: 'msg.warn_area',
        expr: 'f_area_sqm > 0',
      },
      {
        ruleId: 'r_warn_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'warn',
        messageKey: 'msg.warn_screen',
        expr: 'f_risk_score < 100',
        referWhen: 'f_risk_score >= 50',
      },
      {
        ruleId: 'g_ack_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'msg.ack_gate',
        expr: 'true',
        gate: {
          hard: true,
          items: [
            {
              itemId: 'ack_area',
              messageKey: 'msg.ack_area',
              expr: 'rule_ok("r_warn_area") or (present(f_ack_area) and f_ack_area == true)',
            },
            {
              itemId: 'ack_screen',
              messageKey: 'msg.ack_screen',
              expr: 'rule_ok("r_warn_screen") or (present(f_ack_screen) and f_ack_screen == true)',
            },
          ],
        },
      },
    ],
    messages: {
      'msg.warn_area': { en: 'A zero area is unusual.' },
      'msg.warn_screen': { en: 'Score requires manual review.' },
      'msg.ack_gate': { en: 'Acknowledge active warnings to submit.' },
      'msg.ack_area': { en: 'Acknowledge the zero area warning.' },
      'msg.ack_screen': { en: 'Acknowledge the referral warning.' },
    },
  });

  const authority: SubmissionAuthority = {};
  const trust: SubmissionTrust = {
    kind: 'access',
    entries: [
      { fieldId: 'f_area_sqm', access: 'read_write' },
      { fieldId: 'f_risk_score', access: 'read_write' },
      { fieldId: 'f_ack_area', access: 'read_write' },
      { fieldId: 'f_ack_screen', access: 'read_write' },
    ],
  };

  interface GateCompositionCase {
    readonly label: string;
    readonly values: Readonly<Record<string, string | number | boolean>>;
    readonly expectedVerdict: 'SUBMIT' | 'BLOCKED';
    readonly expectedBlockedItems: readonly string[];
    readonly expectedScreenOutcome: 'SCREEN_PASS' | 'SCREEN_REFER' | 'SCREEN_FAIL';
    readonly expectedWarnStatuses: {
      readonly r_warn_area: 'PASS' | 'FAIL';
      readonly r_warn_screen: 'PASS' | 'FAIL';
    };
  }

  const gateCases: readonly GateCompositionCase[] = [
    {
      label: 'neither warning triggers',
      values: { f_area_sqm: '12', f_risk_score: 20 },
      expectedVerdict: 'SUBMIT',
      expectedBlockedItems: [],
      expectedScreenOutcome: 'SCREEN_PASS',
      expectedWarnStatuses: { r_warn_area: 'PASS', r_warn_screen: 'PASS' },
    },
    {
      label: 'both warnings trigger with no acknowledgments',
      values: { f_area_sqm: '0', f_risk_score: 75 },
      expectedVerdict: 'BLOCKED',
      expectedBlockedItems: ['ack_area', 'ack_screen'],
      expectedScreenOutcome: 'SCREEN_REFER',
      expectedWarnStatuses: { r_warn_area: 'FAIL', r_warn_screen: 'FAIL' },
    },
    {
      label: 'only Warning A is acknowledged while Warning B (SCREEN_REFER) remains active',
      values: { f_area_sqm: '0', f_risk_score: 75, f_ack_area: true },
      expectedVerdict: 'BLOCKED',
      expectedBlockedItems: ['ack_screen'],
      expectedScreenOutcome: 'SCREEN_REFER',
      expectedWarnStatuses: { r_warn_area: 'FAIL', r_warn_screen: 'FAIL' },
    },
    {
      label: 'only Warning B (SCREEN_REFER) is acknowledged while Warning A remains active',
      values: { f_area_sqm: '0', f_risk_score: 75, f_ack_screen: true },
      expectedVerdict: 'BLOCKED',
      expectedBlockedItems: ['ack_area'],
      expectedScreenOutcome: 'SCREEN_REFER',
      expectedWarnStatuses: { r_warn_area: 'FAIL', r_warn_screen: 'FAIL' },
    },
    {
      label: 'both Warning A and Warning B are independently acknowledged',
      values: { f_area_sqm: '0', f_risk_score: 75, f_ack_area: true, f_ack_screen: true },
      expectedVerdict: 'SUBMIT',
      expectedBlockedItems: [],
      expectedScreenOutcome: 'SCREEN_REFER',
      expectedWarnStatuses: { r_warn_area: 'FAIL', r_warn_screen: 'FAIL' },
    },
    {
      label: 'Warning B triggers SCREEN_FAIL without acknowledgment',
      values: { f_area_sqm: '12', f_risk_score: 100 },
      expectedVerdict: 'BLOCKED',
      expectedBlockedItems: ['ack_screen'],
      expectedScreenOutcome: 'SCREEN_FAIL',
      expectedWarnStatuses: { r_warn_area: 'PASS', r_warn_screen: 'FAIL' },
    },
    {
      label: 'Warning B triggers SCREEN_FAIL and is acknowledged',
      values: { f_area_sqm: '12', f_risk_score: 100, f_ack_screen: true },
      expectedVerdict: 'SUBMIT',
      expectedBlockedItems: [],
      expectedScreenOutcome: 'SCREEN_FAIL',
      expectedWarnStatuses: { r_warn_area: 'PASS', r_warn_screen: 'FAIL' },
    },
  ];

  it.each(gateCases)(
    'enforces independent acknowledgments on server and client when $label',
    ({
      values,
      expectedVerdict,
      expectedBlockedItems,
      expectedScreenOutcome,
      expectedWarnStatuses,
    }) => {
      const evaluated = evaluateSubmission(
        gatedSchema,
        { values },
        { tier: 'server' },
        authority,
        trust,
      );

      expect(evaluated.outcome).toBe('evaluated');
      if (evaluated.outcome !== 'evaluated') return;

      expect(evaluated.readiness.verdict).toBe(expectedVerdict);
      const blockedGateItems = evaluated.readiness.blockers
        .filter((blocker) => blocker.kind === 'gate')
        .map((blocker) => blocker.itemId);
      expect(blockedGateItems).toEqual(expectedBlockedItems);

      expect(evaluated.report.screens?.['r_warn_screen']?.outcome).toBe(expectedScreenOutcome);
      expect(evaluated.report.rules.find((rule) => rule.ruleId === 'r_warn_area')).toMatchObject({
        status: expectedWarnStatuses.r_warn_area,
        severity: 'warn',
      });
      expect(evaluated.report.rules.find((rule) => rule.ruleId === 'r_warn_screen')).toMatchObject({
        status: expectedWarnStatuses.r_warn_screen,
        severity: 'warn',
      });

      // Client-tier `submissionVerdict` enforces the exact same gate blockers and screen folding.
      const clientVerdict = submissionVerdict(gatedSchema, { values }, { tier: 'client' });
      expect(clientVerdict.outcome).toBe(expectedVerdict);
      if (clientVerdict.outcome === 'REFUSED') {
        throw new Error(JSON.stringify(clientVerdict.refusal));
      }
      const clientBlockedGateItems = clientVerdict.form.blockers
        .filter((blocker) => blocker.kind === 'gate')
        .map((blocker) => blocker.itemId);
      expect(clientBlockedGateItems).toEqual(expectedBlockedItems);
      expect(clientVerdict.report.screens?.['r_warn_screen']?.outcome).toBe(expectedScreenOutcome);
      expect(
        clientVerdict.report.rules.find((rule) => rule.ruleId === 'r_warn_area'),
      ).toMatchObject({
        status: expectedWarnStatuses.r_warn_area,
        severity: 'warn',
      });
      expect(
        clientVerdict.report.rules.find((rule) => rule.ruleId === 'r_warn_screen'),
      ).toMatchObject({
        status: expectedWarnStatuses.r_warn_screen,
        severity: 'warn',
      });
    },
  );

  it('composes a warn gate into a blocking acknowledgment gate via rule_ok', () => {
    const warnGateSchema = compileOrThrow({
      schemaId: 's_warn_gate_to_block_gate',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'g_ack_gate',
      fields: [
        { fieldId: 'f_temperature', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_ack_temp', primitive: 'boolean', control: 'checkbox' },
      ],
      rules: [
        {
          ruleId: 'g_warn_checks',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'warn',
          messageKey: 'msg.warn_checks',
          expr: 'true',
          gate: {
            hard: false,
            items: [
              {
                itemId: 'temp_band',
                messageKey: 'msg.temp_band',
                expr: 'f_temperature <= 40',
              },
            ],
          },
        },
        {
          ruleId: 'g_ack_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'msg.ack_gate',
          expr: 'true',
          gate: {
            hard: true,
            items: [
              {
                itemId: 'ack_warn_gate',
                messageKey: 'msg.ack_warn_gate',
                expr: 'rule_ok("g_warn_checks") or (present(f_ack_temp) and f_ack_temp == true)',
              },
            ],
          },
        },
      ],
      messages: {
        'msg.warn_checks': { en: 'Temperature is outside the nominal band.' },
        'msg.temp_band': { en: 'Temperature exceeds 40.' },
        'msg.ack_gate': { en: 'Acknowledge active gate warnings to submit.' },
        'msg.ack_warn_gate': { en: 'Acknowledge the temperature warning.' },
      },
    });
    const warnGateTrust: SubmissionTrust = {
      kind: 'access',
      entries: [
        { fieldId: 'f_temperature', access: 'read_write' },
        { fieldId: 'f_ack_temp', access: 'read_write' },
      ],
    };

    const cases: readonly {
      readonly values: Readonly<Record<string, number | boolean>>;
      readonly expectedVerdict: 'SUBMIT' | 'BLOCKED';
      readonly expectedBlockedItems: readonly string[];
      readonly expectedWarnGateStatus: 'PASS' | 'FAIL';
    }[] = [
      {
        values: { f_temperature: 25 },
        expectedVerdict: 'SUBMIT',
        expectedBlockedItems: [],
        expectedWarnGateStatus: 'PASS',
      },
      {
        values: { f_temperature: 50 },
        expectedVerdict: 'BLOCKED',
        expectedBlockedItems: ['ack_warn_gate'],
        expectedWarnGateStatus: 'FAIL',
      },
      {
        values: { f_temperature: 50, f_ack_temp: true },
        expectedVerdict: 'SUBMIT',
        expectedBlockedItems: [],
        expectedWarnGateStatus: 'FAIL',
      },
    ];

    for (const entry of cases) {
      const server = evaluateSubmission(
        warnGateSchema,
        { values: entry.values },
        { tier: 'server' },
        authority,
        warnGateTrust,
      );
      expect(server.outcome).toBe('evaluated');
      if (server.outcome !== 'evaluated') return;
      expect(server.readiness.verdict).toBe(entry.expectedVerdict);
      expect(
        server.readiness.blockers
          .filter((blocker) => blocker.kind === 'gate')
          .map((blocker) => blocker.itemId),
      ).toEqual(entry.expectedBlockedItems);
      expect(server.report.rules.find((rule) => rule.ruleId === 'g_warn_checks')).toMatchObject({
        status: entry.expectedWarnGateStatus,
        severity: 'warn',
      });

      const client = submissionVerdict(
        warnGateSchema,
        { values: entry.values },
        { tier: 'client' },
      );
      expect(client.outcome).toBe(entry.expectedVerdict);
      if (client.outcome === 'REFUSED') throw new Error(JSON.stringify(client.refusal));
      expect(
        client.form.blockers
          .filter((blocker) => blocker.kind === 'gate')
          .map((blocker) => blocker.itemId),
      ).toEqual(entry.expectedBlockedItems);
    }
  });

  it('treats a warning whose target field is hidden by a visible rule as PASS so rule_ok cannot deadlock', () => {
    const hiddenTargetSchema = compileOrThrow({
      schemaId: 's_hidden_warn_target_gate',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'g_ack_gate',
      fields: [
        { fieldId: 'f_has_area', primitive: 'boolean', control: 'switch' },
        { fieldId: 'f_area_sqm', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_ack_area', primitive: 'boolean', control: 'checkbox' },
      ],
      rules: [
        {
          ruleId: 'r_area_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_area_sqm',
          evaluateOn: 'client',
          expr: 'f_has_area == true',
        },
        {
          ruleId: 'r_warn_area',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_area_sqm',
          evaluateOn: 'client',
          severity: 'warn',
          messageKey: 'msg.warn_area',
          expr: 'f_area_sqm > 0',
        },
        {
          ruleId: 'g_ack_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'msg.ack_gate',
          expr: 'true',
          gate: {
            hard: true,
            items: [
              {
                itemId: 'ack_area',
                messageKey: 'msg.ack_area',
                expr: 'rule_ok("r_warn_area") or (present(f_ack_area) and f_ack_area == true)',
              },
            ],
          },
        },
      ],
      messages: {
        'msg.warn_area': { en: 'A zero area is unusual.' },
        'msg.ack_gate': { en: 'Acknowledge active warnings to submit.' },
        'msg.ack_area': { en: 'Acknowledge the zero area warning.' },
      },
    });
    const hiddenTrust: SubmissionTrust = {
      kind: 'access',
      entries: [
        { fieldId: 'f_has_area', access: 'read_write' },
        { fieldId: 'f_area_sqm', access: 'read_write' },
        { fieldId: 'f_ack_area', access: 'read_write' },
      ],
    };

    // Hidden target: `r_area_visible` hides `f_area_sqm`, so `rule_ok("r_warn_area")` answers PASS
    // and submission succeeds without requiring `f_ack_area`.
    const hiddenServer = evaluateSubmission(
      hiddenTargetSchema,
      { values: { f_has_area: false, f_area_sqm: '0' } },
      { tier: 'server' },
      authority,
      hiddenTrust,
    );
    expect(hiddenServer.outcome).toBe('evaluated');
    if (hiddenServer.outcome !== 'evaluated') return;
    expect(hiddenServer.readiness.verdict).toBe('SUBMIT');
    expect(hiddenServer.readiness.blockers).toEqual([]);

    const hiddenClient = submissionVerdict(
      hiddenTargetSchema,
      { values: { f_has_area: false, f_area_sqm: '0' } },
      { tier: 'client' },
    );
    expect(hiddenClient.outcome).toBe('SUBMIT');

    // Visible target: the exact same zero area triggers `r_warn_area` and blocks until acknowledged.
    const visibleServer = evaluateSubmission(
      hiddenTargetSchema,
      { values: { f_has_area: true, f_area_sqm: '0' } },
      { tier: 'server' },
      authority,
      hiddenTrust,
    );
    expect(visibleServer.outcome).toBe('evaluated');
    if (visibleServer.outcome !== 'evaluated') return;
    expect(visibleServer.readiness.verdict).toBe('BLOCKED');
    expect(
      visibleServer.readiness.blockers
        .filter((blocker) => blocker.kind === 'gate')
        .map((blocker) => blocker.itemId),
    ).toEqual(['ack_area']);

    const visibleClient = submissionVerdict(
      hiddenTargetSchema,
      { values: { f_has_area: true, f_area_sqm: '0' } },
      { tier: 'client' },
    );
    expect(visibleClient.outcome).toBe('BLOCKED');
  });
});

describe('a checklist whose rows come from earlier answers', () => {
  it('computes the complete record array and leaves each natural row key addressable', () => {
    const table = {
      tableId: 't_checklist',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'decision_table',
      hitPolicy: 'COLLECT',
      collectLimit: 10,
      columns: [
        { columnId: 'f_kind', primitive: 'string', role: 'key' },
        { columnId: 'f_item', primitive: 'string', role: 'output' },
        { columnId: 'f_note', primitive: 'string', role: 'output' },
      ],
      rows: [
        {
          rowId: 'row_a',
          key: ['a'],
          outcome: 'PASS',
          output: { f_item: 'row-a', f_note: 'Check the earlier answer.' },
        },
      ],
    } satisfies LookupTableDocument;
    const dataset = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!dataset.ok) throw new Error('the checklist table did not compile');

    const schema = compileOrThrow(
      {
        schemaId: 's_workflow_computed_checklist',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_kind', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_checklist',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_item' },
            fields: [
              { fieldId: 'f_item', primitive: 'string', control: 'text' },
              { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_checklist',
            kind: 'compute',
            scope: 'array',
            fieldId: 'f_checklist',
            evaluateOn: 'client',
            expr: 'decide_keys(t_checklist, [f_kind])',
          },
        ],
        datasets: [{ tableId: 't_checklist', tableVersion: 1 }],
        messages: {},
      },
      { datasets: [dataset.dataset.declaration] },
    );

    const engine = createEngine(schema, {
      input: { values: { f_kind: 'a' }, overlay: READ_WRITE },
      env: { lookup: new MemoryLookupStore([table]) },
    });

    // The computed array is the whole derived row list, and the natural key each row carries is
    // the handle a host uses to address it.
    expect(engine.report().rules[0]).toMatchObject({
      status: 'PASS',
      value: [{ f_item: 'row-a', f_note: 'Check the earlier answer.' }],
    });
    expect(engine.getField('f_checklist').addressableRows).toEqual(['row-a']);
  });
});

describe('a suggested row on a natural-keyed array', () => {
  it('commits through propose and commit without spending a host id', () => {
    const schema = compileOrThrow({
      schemaId: 's_workflow_checklist',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_checklist',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item' },
          fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
        },
      ],
      rules: [],
    });
    let minted = 0;
    const engine = createEngine(schema, {
      input: { values: { f_checklist: [{ f_item: 'row-a' }] }, overlay: READ_WRITE },
      ports: {
        idFactory: () => {
          minted += 1;
          return `minted-${String(minted)}`;
        },
      },
    });

    // The alternative a report offered, applied the way a host applies one: projected onto engine
    // operations, staged, then committed.
    const proposed = engine.propose(
      toEngineOperations(
        [{ kind: 'append', fieldId: 'f_checklist', row: { f_item: 'row-b' } }],
        'user',
      ),
    );
    if (proposed.outcome === 'refused') throw new Error(JSON.stringify(proposed));
    const outcome = engine.commit(proposed.candidate);

    expect(outcome).toMatchObject({ outcome: 'committed' });
    if (outcome.outcome !== 'committed') return;
    expect(outcome.patches).toContainEqual(
      expect.objectContaining({ kind: 'structure', fieldId: 'f_checklist' }),
    );
    // The row's own data is its identity, so the host factory is never the identity.
    expect(minted).toBe(0);
  });
});
