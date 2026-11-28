import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAuthoringStore, createEmptySchema, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringDocument, AuthoringStore } from '@azx-pbc/axiom-builder';
import { compile, compileDataset, parseScenarioSuite } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration, ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema, LookupTableDocument, Tier } from '@azx-pbc/axiom-runtime';
import { BAND_TABLE_TEXT, money, SCHEMA_ID, TABLE_ID, TABLE_VERSION } from './runtime-fixture.js';

/**
 * The adopter's authoring flow, built through the builder's command union.
 *
 * The document carries the six things the journey needs: a record array with a per-row required
 * member, a conditional sub-record (the conditional section), a required declaration, a compute,
 * a decision-table lookup and a server-tier gate. Every authored rule states both branches of its
 * firing table as embedded vectors; the declaration-generated rules are covered by `evidenceSuite`
 * because the command union writes vectors on rules, not on the declarations that compile to one.
 */

export interface AuthorFlowOptions {
  /** Author `r_amount_limit` without its failing branch, so publishing has a cause to name. */
  readonly omitFiringCase?: boolean;
}

export interface AuthoredFlow {
  readonly document: AuthoringDocument;
  /** The serialised document a build compiles; the store's own bytes, not a second shape. */
  readonly source: string;
  readonly table: LookupTableDocument;
  readonly tableDeclaration: CompiledDatasetDeclaration;
}

/** One command committed, or the refusal the store stated. */
function commit(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `${command.kind} was refused at ${outcome.refusal.path}: ${outcome.refusal.detail}`,
    );
  }
}

/** The two vectors a `validate` rule states, or only its passing branch when one is withheld. */
function addAmountCases(store: AuthoringStore, omitFiringCase: boolean): void {
  commit(store, {
    kind: 'addRuleTestCase',
    ruleId: 'r_amount_limit',
    testCase: { caseId: 'c_within', values: { f_amount: money('100') }, expected: 'PASS' },
  });
  if (omitFiringCase) return;
  commit(store, {
    kind: 'addRuleTestCase',
    ruleId: 'r_amount_limit',
    testCase: { caseId: 'c_over', values: { f_amount: money('600000') }, expected: 'FAIL' },
  });
}

/** The document, authored one command at a time. */
function authorStore(options: AuthorFlowOptions): AuthoringStore {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: SCHEMA_ID, defaultLocale: 'en', locales: ['en'] }),
  );

  // Scalar declarations. Every literal label is minted under a message key by the store.
  commit(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_case_ref',
      label: 'Case reference',
      primitive: 'string',
      control: 'text',
    },
  });
  commit(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_kind',
      label: 'Kind',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'STANDARD', label: 'Standard' },
        { code: 'EXCEPTION', label: 'Exception' },
      ],
    },
  });
  commit(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_amount',
      label: 'Amount',
      primitive: 'money',
      currency: 'USD',
      scale: 2,
      control: 'money',
    },
  });
  commit(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_legacy_note',
      label: 'Legacy note',
      primitive: 'string',
      control: 'text',
    },
  });
  commit(store, {
    kind: 'addField',
    field: { fieldId: 'f_secret', label: 'Secret', primitive: 'string', control: 'text' },
  });
  commit(store, {
    kind: 'addField',
    field: { fieldId: 'f_total', label: 'Total', primitive: 'decimal', control: 'decimal' },
  });
  commit(store, {
    kind: 'addField',
    field: { fieldId: 'f_band', label: 'Band', primitive: 'string', control: 'text' },
  });

  // The conditional section: a sub-record the author reveals only for an exception. A layout
  // `section` now admits `visibleWhen` too, but this fixture uses a record because its `onHide`
  // also decides what a hidden block contributes to the submission.
  commit(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_exception',
      label: 'Exception detail',
      primitive: 'record',
      members: [
        {
          kind: 'field',
          field: {
            fieldId: 'f_exception_note',
            label: 'Exception note',
            primitive: 'string',
            control: 'text',
          },
        },
      ],
    },
  });

  // The record array: a natural row key and a required per-row member.
  commit(store, {
    kind: 'addRecordArray',
    array: {
      fieldId: 'f_items',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      members: [
        {
          kind: 'field',
          field: {
            fieldId: 'f_code',
            label: 'Code',
            primitive: 'string',
            control: 'select',
            options: [
              { code: 'A', label: 'A' },
              { code: 'B', label: 'B' },
            ],
          },
        },
        {
          kind: 'field',
          field: {
            fieldId: 'f_qty',
            label: 'Quantity',
            primitive: 'integer',
            control: 'integer',
          },
        },
      ],
    },
  });

  // The required declaration and the two conditional visibilities.
  commit(store, {
    kind: 'setFieldDeclaration',
    fieldId: 'f_case_ref',
    declaration: { required: true },
  });
  commit(store, {
    kind: 'setFieldDeclaration',
    fieldId: 'f_qty',
    declaration: { required: true },
  });
  commit(store, {
    kind: 'setFieldDeclaration',
    fieldId: 'f_exception',
    declaration: { visibleWhen: 'f_kind == "EXCEPTION"' },
  });
  commit(store, {
    kind: 'setFieldDeclaration',
    fieldId: 'f_legacy_note',
    declaration: { visibleWhen: 'f_kind == "EXCEPTION"' },
  });
  commit(store, {
    kind: 'editField',
    fieldId: 'f_legacy_note',
    field: { onHide: 'exclude' },
  });

  // The table the decision-table compute resolves.
  commit(store, { kind: 'pinDataset', tableId: TABLE_ID, tableVersion: TABLE_VERSION });

  commit(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_amount_limit',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      message: 'The amount must not exceed 5000.00',
      expression: { mode: 'advanced', source: 'money_minor(f_amount) <= 500000' },
    },
  });
  addAmountCases(store, options.omitFiringCase === true);
  commit(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_amount_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      evaluateOn: 'server',
      message: 'The amount must not be negative',
      expression: { mode: 'advanced', source: 'money_minor(f_amount) >= 0' },
      testCases: [
        { caseId: 'c_positive', values: { f_amount: money('100') }, expected: 'PASS' },
        { caseId: 'c_negative', values: { f_amount: money('-100') }, expected: 'FAIL' },
      ],
    },
  });
  commit(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_total',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      expression: { mode: 'advanced', source: 'sum(i in f_items: i.f_qty)' },
      testCases: [
        {
          caseId: 'c_items',
          values: { f_items: [{ f_code: 'A', f_qty: 30 }] },
          expected: '30',
        },
        { caseId: 'c_no_items', values: {}, expected: 'UNKNOWN' },
      ],
    },
  });
  commit(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_band',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_band',
      expression: { mode: 'advanced', source: 'decide_keys(t_band, [f_total]).band' },
      testCases: [
        {
          caseId: 'c_high',
          values: { f_items: [{ f_code: 'A', f_qty: 30 }] },
          expected: 'HIGH',
        },
        { caseId: 'c_unknown', values: {}, expected: 'UNKNOWN' },
      ],
    },
  });
  commit(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'server',
      message: 'Close-out',
      expression: {
        mode: 'advanced',
        source: 'no_blocking("validate") and rule_ok("r_amount_server")',
      },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'g_amount',
            expression: { mode: 'advanced', source: 'rule_ok("r_amount_limit")' },
            message: 'The amount limit must pass',
          },
          {
            itemId: 'g_items',
            expression: {
              mode: 'advanced',
              source: 'count_where(i in f_items: present(i.f_code)) > 0',
            },
            message: 'At least one item is required',
          },
        ],
      },
      testCases: [
        {
          caseId: 'c_open',
          values: { f_amount: money('100'), f_items: [{ f_code: 'A', f_qty: 1 }] },
          expected: 'PASS',
        },
        {
          caseId: 'c_blocked',
          values: { f_amount: money('-100'), f_items: [{ f_code: 'A', f_qty: 1 }] },
          expected: 'FAIL',
        },
      ],
    },
  });

  return store;
}

/** Authors the document and compiles the table it pins, the way a build would. */
export function authorFlow(options: AuthorFlowOptions = {}): AuthoredFlow {
  const store = authorStore(options);
  const dataset = compileDataset({ format: 'json', text: BAND_TABLE_TEXT });
  if (!dataset.ok) {
    throw new Error(
      `the table did not compile:\n${dataset.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  const document = store.getState().document;
  return {
    document,
    source: serializeDocument(document),
    table: dataset.dataset.document,
    tableDeclaration: dataset.dataset.declaration,
  };
}

/** Compiles the authored bytes for one tier, or states every diagnostic the compile found. */
export function compileFor(flow: AuthoredFlow, target: Tier): CompiledSchema {
  const result = compile(flow.source, { target, datasets: [flow.tableDeclaration] });
  if (!result.ok) {
    throw new Error(
      `the document did not compile for ${target}:\n${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  return result.schema;
}

/**
 * The suite that supplies the evidence the command union cannot embed.
 *
 * The required and visible rules are compiled from field declarations, so they have no
 * `testCases` member an author can write. The suite asserts their branches by rule id; the two
 * scenarios give the visible rules one firing and one non-firing observation, and every
 * scenario states the table it reads so the run resolves it.
 */
export function evidenceSuite(): ScenarioSuiteDocument {
  const parsed = parseScenarioSuite(
    JSON.stringify({
      suiteVersion: 1,
      scenarios: [
        {
          scenarioId: 's_exception',
          given: {
            datasets: [TABLE_ID],
            values: {
              f_case_ref: 'CASE-1',
              f_kind: 'EXCEPTION',
              f_amount: money('100'),
              f_items: [{ f_code: 'A', f_qty: 1 }],
            },
          },
          expect: {
            rules: [
              { ruleId: 'r_f_case_ref_required', outcome: 'PASS' },
              { ruleId: 'r_f_qty_required', outcome: 'PASS' },
              { ruleId: 'r_f_exception_visible', outcome: 'PASS' },
              { ruleId: 'r_f_legacy_note_visible', outcome: 'PASS' },
            ],
          },
        },
        {
          scenarioId: 's_standard',
          given: {
            datasets: [TABLE_ID],
            values: {
              f_case_ref: 'CASE-2',
              f_kind: 'STANDARD',
              f_amount: money('100'),
              f_items: [{ f_code: 'A', f_qty: 1 }],
            },
          },
          expect: {
            rules: [
              { ruleId: 'r_f_case_ref_required', outcome: 'PASS' },
              { ruleId: 'r_f_qty_required', outcome: 'PASS' },
              { ruleId: 'r_f_exception_visible', outcome: 'FAIL' },
              { ruleId: 'r_f_legacy_note_visible', outcome: 'FAIL' },
            ],
          },
        },
      ],
    }),
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.suite;
}

/** One scratch directory for one test, under the platform's temporary directory. */
export async function scratchDirectory(prefix: string): Promise<string> {
  return mkdtemp(path.join(tmpdir(), `axiom-adopter-${prefix}-`));
}

/** Removes every directory a file's tests created. */
export async function removeScratch(directories: readonly string[]): Promise<void> {
  await Promise.all(
    directories.map((directory) => rm(directory, { recursive: true, force: true })),
  );
}
