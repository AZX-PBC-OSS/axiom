import { compile } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  createEngine,
  describeFormState,
  evaluateForm,
  projectSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledSchema,
  EvaluationInput,
  SubmissionTrust,
} from '@azx-pbc/axiom-runtime';

/**
 * The fixed access fixture the systematic property and its generated regressions share.
 *
 * It lives outside the test file so a regression case can import the same schema and helpers
 * without re-registering the suite's `describe` block.
 */

const DOCUMENT = {
  schemaId: 'systematic_access',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_public', primitive: 'string', control: 'text' },
    { fieldId: 'f_masked', primitive: 'string', control: 'text' },
    { fieldId: 'f_writeonly', primitive: 'string', control: 'text' },
    { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rec',
      primitive: 'record',
      fields: [{ fieldId: 'f_inner', primitive: 'string', control: 'text' }],
    },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_cell', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_public',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_public',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.public',
      expr: "f_public != 'bad'",
    },
  ],
  messages: { 'm.public': { en: 'the public value is bad' } },
} as const;

function compileFixture(): CompiledSchema {
  const result = compile(JSON.stringify(DOCUMENT));
  if (!result.ok) {
    throw new Error(
      `the access fixture did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

export const SCHEMA = compileFixture();

export const FULL_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

export const TRUST: SubmissionTrust = {
  kind: 'trusted-host',
  reason: 'systematic access regression replay',
};

/** Every leaf the canaries occupy; the token makes one run's values unique. */
export function valuesOf(token: string): Readonly<Record<string, unknown>> {
  return {
    f_public: `${token}-public`,
    f_masked: `${token}-masked`,
    f_writeonly: `${token}-writeonly`,
    f_hidden: `${token}-hidden`,
    f_rec: { f_inner: `${token}-inner` },
    f_rows: [{ f_key: `${token}-key0`, f_cell: `${token}-cell0` }],
  };
}

/** The canaries as text, in the order the fixture declares them. */
export function allCanaries(token: string): readonly string[] {
  return [
    `${token}-public`,
    `${token}-masked`,
    `${token}-writeonly`,
    `${token}-hidden`,
    `${token}-inner`,
    `${token}-key0`,
    `${token}-cell0`,
  ];
}

/** The canaries that are not the one field the fixture's rule reads. */
export function withheldCandidates(token: string): readonly string[] {
  return allCanaries(token).filter((canary) => !canary.endsWith('-public'));
}

function projectionOf(input: EvaluationInput): Readonly<Record<string, unknown>> {
  const snapshot = evaluateForm(SCHEMA, input, {});
  return projectSubmission(SCHEMA, input, {
    report: snapshot.report,
    access: snapshot.access.snapshotAccess(),
  });
}

/** Every surface a renderer or a log could read, including `CandidateDelta`, spelled canonically. */
export function surfacesOf(input: EvaluationInput): readonly string[] {
  const snapshot = evaluateForm(SCHEMA, input, {});
  const session = createEngine(SCHEMA, { input, ports: {} });
  const proposed = session.propose([
    { kind: 'value', ref: { fieldId: 'f_public' }, value: 'bad', origin: 'system' },
  ]);
  const candidateSurface =
    proposed.outcome === 'proposed'
      ? canonicalizeRestricted(proposed.delta)
      : canonicalizeRestricted(proposed);
  return [
    canonicalizeRestricted(projectionOf(input)),
    canonicalizeRestricted(snapshot.report),
    canonicalizeRestricted(snapshot.report.diagnostics),
    canonicalizeRestricted(snapshot.report.rules),
    canonicalizeRestricted(snapshot.report.lookups),
    canonicalizeRestricted(describeFormState(SCHEMA, input, {})),
    candidateSurface,
  ];
}
