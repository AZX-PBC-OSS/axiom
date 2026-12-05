/**
 * Shared fixtures for the adversarial suite in `test/security`.
 *
 * These are attack documents, not happy-path samples: every marker is a canary that must not
 * appear on a surface an access answer withholds, and every artifact is small enough that a
 * failure names one fact rather than a corpus diff.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileOptions } from '@azx-pbc/axiom-compiler';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  FieldAccess,
} from '@azx-pbc/axiom-runtime';

/** The canaries one attack plants in the record. */
export const MARKERS = {
  hidden: 'MARKER-hidden-2b8c',
  masked: 'MARKER-masked-6f41',
  writeOnly: 'MARKER-write-only-9d7e',
  redacted: 'MARKER-redacted-4a35',
  rowKey: 'MARKER-row-key-1c9d',
  rowCell: 'MARKER-row-cell-8e2f',
  recordMember: 'MARKER-record-member-5b7a',
  visible: 'MARKER-visible-3d6c',
} as const;

/**
 * The executable every CLI security test spawns: the built workspace CLI entry
 * (`packages/compiler/dist/cli.js`), not the TypeScript source. Packed-tarball CLI verification
 * lives in `test/packed-e2e/`.
 */
const CLI_PATH = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  'packages',
  'compiler',
  'dist',
  'cli.js',
);

export interface CliRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs the built CLI and captures both streams. */
export function runCli(args: readonly string[], cwd?: string): CliRun {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
    ...(cwd === undefined ? {} : { cwd }),
  });
  if (result.error !== undefined) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Creates a scratch directory and returns it with the cleanup that removes it. */
export async function scratchDir(): Promise<{
  readonly directory: string;
  readonly cleanup: () => Promise<void>;
}> {
  const directory = await mkdtemp(path.join(tmpdir(), 'axiom-security-'));
  return {
    directory,
    cleanup: async () => {
      await rm(directory, { recursive: true, force: true });
    },
  };
}

/** A minimal schema every CLI security test compiles; no rules, so the artifact is small. */
export const MINIMAL_SCHEMA = Object.freeze({
  schemaId: 'security_baseline',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
  messages: {},
});

/** Compiles a document or fails the test with every diagnostic the compiler reported. */
export function compiled(document: unknown, options: CompileOptions = {}): CompiledSchema {
  const result = compile(JSON.stringify(document), options);
  if (!result.ok) {
    throw new Error(
      `the attack fixture did not compile: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

/** A path expression node. */
export function at(fieldPath: string): ExprNode {
  return { kind: 'path', path: fieldPath };
}

/** A comparison node. */
export function compare(
  op: '==' | '!=' | '>' | '>=' | '<' | '<=',
  left: ExprNode,
  right: ExprNode,
): ExprNode {
  return { kind: 'compare', op, args: [left, right] };
}

/** An overlay that grants `read_write` everywhere and then applies the stated rules. */
export function overlay(
  rules: AccessOverlay['rules'],
  extra: { readonly accessVersion?: number; readonly allowMaskedRead?: readonly string[] } = {},
): AccessOverlay {
  return {
    accessVersion: extra.accessVersion ?? 1,
    defaultAccess: 'read_write',
    ...(extra.allowMaskedRead === undefined ? {} : { allowMaskedRead: extra.allowMaskedRead }),
    rules,
  };
}

/** One exact rule, the shortest way to name a state for one field. */
export function exact(match: string, access: FieldAccess): AccessOverlay['rules'][number] {
  return { kind: 'exact', match, access };
}

/**
 * A record that plants one canary in every withheld state.
 *
 * The shape is deliberately plural: a record container, a natural-key array, a value array and
 * scalar fields, so one attack covers the member, row and container spellings of a value.
 */
function withheldFields(): readonly CompiledField[] {
  return [
    {
      fieldId: 'f_record',
      primitive: 'record',
      fields: [
        { fieldId: 'f_member', primitive: 'string', control: 'text' },
        { fieldId: 'f_hidden_member', primitive: 'string', control: 'text' },
      ],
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
    { fieldId: 'f_tags', primitive: 'array', items: { primitive: 'string' }, control: 'text' },
    { fieldId: 'f_masked', primitive: 'string', control: 'text' },
    { fieldId: 'f_write_only', primitive: 'string', control: 'text' },
    { fieldId: 'f_redacted', primitive: 'string', control: 'text' },
    { fieldId: 'f_visible', primitive: 'string', control: 'text' },
  ];
}

/** The record the host should never have sent, with one canary per withheld state. */
export function withheldValues(): Record<string, unknown> {
  return {
    f_record: {
      f_member: MARKERS.recordMember,
      f_hidden_member: MARKERS.hidden,
    },
    f_rows: [
      { f_key: MARKERS.rowKey, f_cell: MARKERS.rowCell },
      { f_key: 'row-two', f_cell: 'row-two-cell' },
    ],
    f_tags: [MARKERS.masked, 'tag-two'],
    f_masked: MARKERS.masked,
    f_write_only: MARKERS.writeOnly,
    f_redacted: MARKERS.redacted,
    f_visible: MARKERS.visible,
  };
}

/** The overlay that withholds each canary by a different rule spelling. */
export function withholdingOverlay(): AccessOverlay {
  return overlay(
    [
      { kind: 'container', match: 'f_record', access: 'hidden' },
      exact('f_masked', 'masked'),
      exact('f_write_only', 'write_only'),
      exact('f_tags', 'masked'),
    ],
    { accessVersion: 3 },
  );
}

/**
 * The input one withheld-surface attack evaluates.
 *
 * The return type is the overlay arm, not the whole union, so a test that spreads it and restates
 * `overlay` (or `values`) still builds one arm the compiler can prove. `EvaluationInput`'s arms
 * state the other access source as `?: never`, so a spread of the union would leave a possible
 * pair every such helper had to assert away.
 */
export function withheldInput(): Extract<EvaluationInput, { overlay: AccessOverlay }> {
  return {
    values: withheldValues(),
    overlay: withholdingOverlay(),
    redacted: [{ fieldId: 'f_redacted' }],
  };
}

/**
 * A compiled artifact over the withheld fixture.
 *
 * `r_hidden_required` makes `f_hidden_member` a required field so the present-versus-absent
 * question can be asked of it: a stored value this principal may not read satisfies the
 * requirement, and a member that was never sent does not. Without the rule the field is optional
 * and every presence answer is `satisfied`, which would make the claim untestable.
 */
export function withheldSchema(): CompiledSchema {
  const rules: readonly CompiledRule[] = [
    {
      ruleId: 'r_hidden_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_hidden_member',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      ruleId: 'r_contract',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'contract.message',
      expr: compare('==', at('f_masked'), at('f_visible')),
      params: {
        masked: at('f_masked'),
        writeOnly: at('f_write_only'),
        hidden: at('f_hidden_member'),
      },
    },
  ];
  return {
    schemaId: 'security_withheld',
    schemaVersion: 1,
    exprVersion: 1,
    fields: withheldFields(),
    rules,
    messages: { 'contract.message': { en: 'contract check' } },
  };
}
