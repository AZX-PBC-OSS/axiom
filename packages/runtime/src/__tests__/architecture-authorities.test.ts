import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { MESSAGE_SLOTS } from '@azx-pbc/axiom-compiler/testing';
import { evaluate, isRecord } from '@azx-pbc/axiom-runtime';

/**
 * The architecture page's claims, held to the code they describe.
 *
 * `docs/architecture/boundaries.md` is the one page a new engineer reads before integrating, so a
 * sentence that drifts from the shipped code is an integration defect: the page names the one I/O
 * entry, the shape of a compile refusal, the authoring boundary and what a client artifact does
 * with a server-tier rule. Each claim below is asserted against the page and, where the page names
 * a file or a gate, against the repository.
 *
 * The message-slot gate is the one the compiler's `testing` door exists for: the table of members
 * a document names a message through and the metaschema's own message-key members are two
 * representations of one fact, and a member added to only one of them fails here instead of
 * letting a slot escape the compiler's binding check.
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

function readRepoFile(relative: string): string {
  return readFileSync(path.join(repoRoot, relative), 'utf8');
}

/** The page with every run of whitespace collapsed, so a wrapped sentence still matches whole. */
const BOUNDARIES = readRepoFile('docs/architecture/boundaries.md').replace(/\s+/gu, ' ');

/** Every path the page writes in backticks, from the roots the repository actually uses. */
function referencedPaths(text: string): readonly string[] {
  const paths: string[] = [];
  for (const match of text.matchAll(/`((?:packages|spec|docs|tools|test)\/[^`\s]+)`/gu)) {
    const found = match[1];
    if (found !== undefined) paths.push(found);
  }
  return paths;
}

describe('the architecture page states what the code does', () => {
  it('names the library as I/O-free and the CLI as the one build-time I/O entry', () => {
    expect(BOUNDARIES).toContain('The library performs no I/O');
    // The page names the command the package actually ships, so a binary rename fails here
    // rather than leaving the architecture page naming a command a host cannot run.
    const manifest: unknown = JSON.parse(readRepoFile('packages/compiler/package.json'));
    const bin =
      typeof manifest === 'object' && manifest !== null && 'bin' in manifest
        ? (manifest as { readonly bin?: Readonly<Record<string, string>> }).bin
        : undefined;
    const binary = Object.keys(bin ?? {})[0];
    if (binary === undefined) throw new Error('the compiler package ships no binary');
    expect(BOUNDARIES).toContain(`The one I/O path is the \`${binary}\` command`);
    expect(BOUNDARIES).toContain('packages/compiler/src/cli.ts');
    expect(BOUNDARIES).toContain('no device path imports the CLI');
  });

  it('states a compile refusal as a code, a path and a detail, not a repair', () => {
    expect(BOUNDARIES).not.toContain('naming a path and a repair');
    expect(BOUNDARIES).toContain('naming a `code`, a `path` and a `detail`');
    expect(BOUNDARIES).toContain("belongs to the authoring store's `AuthoringRefusal`");
  });

  it('places authoring on the host side and names the builder as the Axiom-owned surface', () => {
    expect(BOUNDARIES).toContain("`@azx-pbc/axiom-builder`, Axiom's host-side authoring store");
    expect(BOUNDARIES).toContain('Authoring is a host-side capability, not a device one.');
    expect(BOUNDARIES).toContain('No authoring surface on a device');
  });

  it('states that a client artifact keeps a server rule as a DEFERRED stub', () => {
    expect(BOUNDARIES).not.toContain('stripped from the device');
    expect(BOUNDARIES).toContain('does not strip a server-tier rule');
    expect(BOUNDARIES).toContain('replaces its expression with the boolean literal `true`');
    expect(BOUNDARIES).toContain('reports the rule `DEFERRED`');
  });

  it('names an existing owner and gate for every row of the authority table', () => {
    expect(BOUNDARIES).toContain('## One owner per fact');
    expect(BOUNDARIES).toContain('`pnpm metaschema:check`');
    expect(BOUNDARIES).toContain('`pnpm docs:check`');

    const missing = referencedPaths(BOUNDARIES).filter(
      (relative) => !existsSync(path.join(repoRoot, relative)),
    );
    expect(missing).toEqual([]);

    const manifest: unknown = JSON.parse(readRepoFile('package.json'));
    if (!isRecord(manifest) || !isRecord(manifest['scripts'])) {
      throw new Error('package.json states no scripts object');
    }
    const scripts = manifest['scripts'];
    expect(typeof scripts['metaschema:check']).toBe('string');
    expect(typeof scripts['docs:check']).toBe('string');
  });

  it('records the deferred structural splits with their owning modules', () => {
    expect(BOUNDARIES).toContain('## Deferred structural splits');
    for (const module of [
      'packages/react/src/form-store.ts',
      'packages/runtime/src/eval/engine/ops.ts',
      'packages/builder/src/store/apply.ts',
    ]) {
      expect(BOUNDARIES).toContain(module);
    }
  });
});

/** Every member the metaschema states as a message key, by the schema that declares it. */
function metaschemaMessageKeyMembers(value: unknown): readonly string[] {
  const members: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const element of node) visit(element);
      return;
    }
    if (!isRecord(node)) return;
    const properties = node['properties'];
    if (isRecord(properties)) {
      for (const [member, schema] of Object.entries(properties)) {
        if (isRecord(schema) && schema['$ref'] === '#/$defs/messageKey') members.push(member);
      }
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(value);
  return members;
}

/** The member a slot row reads its key from: the last segment of its path pattern. */
function slotMember(slotPath: string): string {
  const segments = slotPath.split('.');
  const member = segments[segments.length - 1];
  if (member === undefined) throw new Error(`message slot \`${slotPath}\` names no member`);
  return member;
}

describe('the message-slot table and the metaschema state one fact', () => {
  const metaschema: unknown = JSON.parse(readRepoFile('spec/metaschema/schema.v1.json'));

  it('names every member the metaschema names a message through, and only those', () => {
    const declared = metaschemaMessageKeyMembers(metaschema);
    const fromTable = MESSAGE_SLOTS.map((slot) => slotMember(slot.path));

    // Both directions, so a metaschema member with no slot and a slot naming no member each fail.
    // Membership is compared as sets rather than as totals because one `$defs` entry may be
    // reachable from more than one document site: an alternative's `labelKey` is declared once
    // and reached through a rule's list and an option's, which is two slots for one declaration.
    // A repeated slot path would report one use twice, so the table itself stays duplicate-free.
    const slotPaths = MESSAGE_SLOTS.map((slot) => slot.path);
    expect(new Set(slotPaths).size).toBe(slotPaths.length);
    expect([...new Set(fromTable)].sort()).toEqual([...new Set(declared)].sort());
    for (const member of fromTable) expect(declared).toContain(member);
    for (const member of new Set(declared)) expect(fromTable).toContain(member);
  });
});

/** One document a client target must carry: a decimal field and a server-tier validate rule. */
const SERVER_RULE_DOCUMENT: Readonly<Record<string, unknown>> = {
  schemaId: 'client_rule_probe',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  messages: { 'rule.server': { en: 'Must be positive' } },
  fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
  rules: [
    {
      ruleId: 'r_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'rule.server',
      expr: 'f_amount > 0',
    },
  ],
};

describe('a client target keeps a server-tier rule as a stub', () => {
  it('declares the same rule id with a boolean-literal expression', () => {
    const compiled = compile(JSON.stringify(SERVER_RULE_DOCUMENT), { target: 'client' });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));

    const serverRule = (compiled.schema.rules ?? []).find((rule) => rule.ruleId === 'r_server');
    expect(serverRule).toMatchObject({
      ruleId: 'r_server',
      kind: 'validate',
      scope: 'field',
      evaluateOn: 'server',
      fieldId: 'f_amount',
      messageKey: 'rule.server',
      severity: 'block',
    });
    expect(serverRule?.expr).toEqual({ kind: 'literal', domain: 'boolean', value: true });
  });

  it('reports the rule DEFERRED on a device and evaluates it on a server', () => {
    const compiled = compile(JSON.stringify(SERVER_RULE_DOCUMENT), { target: 'client' });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    const report = evaluate(compiled.schema, { values: { f_amount: '-1' } }, { tier: 'client' });
    const result = report.rules.find((rule) => rule.ruleId === 'r_server');
    expect(result?.status).toBe('DEFERRED');

    const served = compile(JSON.stringify(SERVER_RULE_DOCUMENT), { target: 'server' });
    if (!served.ok) throw new Error(JSON.stringify(served.diagnostics));
    const servedRule = (served.schema.rules ?? []).find((rule) => rule.ruleId === 'r_server');
    expect(servedRule?.expr?.kind).toBe('compare');
  });
});
