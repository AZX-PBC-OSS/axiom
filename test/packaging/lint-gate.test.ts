import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The lint gate's own configuration, asserted rather than assumed.
 *
 * `pnpm lint` is `oxlint --deny-warnings`. Oxlint evaluates a plugin's rules only when the
 * plugin is named, and naming `plugins` replaces its default set — of which `typescript` is a
 * member. A configuration without it therefore runs no `typescript/*` rule at all, which is the
 * state this gate was in: the rules were written, the plugin was not loaded, and nothing failed.
 *
 * These cases read `.oxlintrc.json` and fail if that returns: the plugin must be named, the eleven
 * gate rules must be at `error`, the type awareness eight of them need must be on, and every
 * type-aware family must be named `off` under a stated reason. Each assertion is proven below by
 * a planted configuration that it refuses.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');

/**
 * The eleven rules the gate runs, with type awareness for the eight marked `+`.
 *
 * The `+` rules inspect syntax and resolve types in oxlint's implementation, so they are silent
 * when `options.typeAware` is absent. That is why the option is part of the gate rather than an
 * optimisation.
 */
const GATE_RULES = [
  'typescript/ban-ts-comment',
  'typescript/no-explicit-any',
  'typescript/no-this-alias',
  'typescript/no-duplicate-type-constituents', // +
  'typescript/no-redundant-type-constituents', // +
  'typescript/no-useless-default-assignment', // +
  'typescript/await-thenable', // +
  'typescript/no-floating-promises', // +
  'typescript/no-misused-promises', // +
  'typescript/only-throw-error', // +
  'typescript/restrict-plus-operands', // +
] as const;

/** The first family in the `off` block, whose comment carries the reason for all of them. */
const FIRST_TYPE_AWARE_FAMILY = 'typescript/no-base-to-string';

/**
 * The remaining families that draw conclusions from type information.
 *
 * `pnpm lint` loads a program, so they would evaluate; they are off because their findings are a
 * separate body of work, not because they would be false positives. Each is named at the root so
 * the decision is visible, and no override may switch one back on.
 */
const TYPE_AWARE_FAMILIES = [
  'typescript/no-base-to-string',
  'typescript/no-deprecated',
  'typescript/no-unsafe-argument',
  'typescript/no-unsafe-assignment',
  'typescript/no-unsafe-call',
  'typescript/no-unsafe-member-access',
  'typescript/no-unsafe-return',
  'typescript/require-array-sort-compare',
  'typescript/unbound-method',
] as const;

/** A rule's severity: a name, or a name followed by the rule's own options. */
type RuleSetting = string | readonly unknown[];
type RuleTable = Readonly<Record<string, RuleSetting>>;

interface LintOverride {
  readonly rules?: RuleTable;
}

interface LintConfig {
  readonly plugins: readonly string[];
  readonly options: Readonly<Record<string, unknown>>;
  readonly rules: RuleTable;
  readonly overrides: readonly LintOverride[];
}

interface ConfigComment {
  readonly line: number;
  readonly text: string;
}

interface ConfigDocument {
  readonly config: LintConfig;
  /** The configuration with line comments removed, split into 1-based lines. */
  readonly lines: readonly string[];
  readonly comments: readonly ConfigComment[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Removes `//` comments without disturbing strings, so the result parses as JSON and every line
 * keeps its number — the reason below is found by position.
 */
function stripLineComments(text: string): {
  readonly json: string;
  readonly comments: readonly ConfigComment[];
} {
  const comments: ConfigComment[] = [];
  let json = '';
  let line = 1;
  let index = 0;
  let inString = false;
  let escaped = false;
  while (index < text.length) {
    const character = text.charAt(index);
    if (inString) {
      json += character;
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      if (character === '\n') line += 1;
      index += 1;
      continue;
    }
    if (character === '"') {
      inString = true;
      json += character;
      index += 1;
      continue;
    }
    if (character === '/' && text.charAt(index + 1) === '/') {
      const newline = text.indexOf('\n', index);
      const end = newline === -1 ? text.length : newline;
      comments.push({ line, text: text.slice(index + 2, end).trim() });
      index = end;
      continue;
    }
    if (character === '\n') line += 1;
    json += character;
    index += 1;
  }
  return { json, comments };
}

function ruleTable(value: unknown, what: string): RuleTable {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  const table: Record<string, RuleSetting> = {};
  for (const [name, setting] of Object.entries(value)) {
    if (typeof setting !== 'string' && !Array.isArray(setting)) {
      throw new Error(`${what}.${name} is not a severity`);
    }
    table[name] = setting;
  }
  return table;
}

function stringList(value: unknown, what: string): readonly string[] {
  if (!Array.isArray(value)) throw new Error(`${what} is not a list`);
  const list: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') throw new Error(`${what} names a non-string`);
    list.push(entry);
  }
  return list;
}

function parseConfig(text: string): ConfigDocument {
  const { json, comments } = stripLineComments(text);
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed)) throw new Error('.oxlintrc.json is not an object');
  const options = parsed['options'] ?? {};
  if (!isRecord(options)) throw new Error('.oxlintrc.json options is not an object');
  const rawOverrides = parsed['overrides'] ?? [];
  if (!Array.isArray(rawOverrides)) throw new Error('.oxlintrc.json overrides is not a list');
  const overrides: LintOverride[] = [];
  for (const entry of rawOverrides) {
    if (!isRecord(entry)) throw new Error('.oxlintrc.json names an override that is not an object');
    const entryRules = entry['rules'];
    overrides.push(
      entryRules === undefined ? {} : { rules: ruleTable(entryRules, 'override rules') },
    );
  }
  return {
    config: {
      plugins: stringList(parsed['plugins'], '.oxlintrc.json plugins'),
      options,
      rules: ruleTable(parsed['rules'] ?? {}, '.oxlintrc.json rules'),
      overrides,
    },
    lines: json.split('\n'),
    comments,
  };
}

/** The configuration as JSON, which is how a planted case drops every comment at once. */
function configText(config: LintConfig): string {
  return JSON.stringify({
    plugins: config.plugins,
    options: config.options,
    rules: config.rules,
    overrides: config.overrides,
  });
}

function lineOf(document: ConfigDocument, needle: string): number {
  const index = document.lines.findIndex((line) => line.includes(needle));
  if (index === -1) throw new Error(`the configuration never states ${needle}`);
  return index + 1;
}

/** The comments immediately above a line, with no blank line between them and it. */
function commentBlockAbove(document: ConfigDocument, line: number): readonly ConfigComment[] {
  const block: ConfigComment[] = [];
  for (let cursor = line - 1; cursor >= 1; cursor -= 1) {
    const comment = document.comments.find((candidate) => candidate.line === cursor);
    if (comment === undefined) break;
    block.unshift(comment);
  }
  return block;
}

function severityOf(setting: RuleSetting): unknown {
  return Array.isArray(setting) ? setting[0] : setting;
}

function readLintScript(text: string): string {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) throw new Error('package.json is not an object');
  const scripts = parsed['scripts'];
  if (!isRecord(scripts)) throw new Error('package.json scripts is not an object');
  const lint = scripts['lint'];
  if (typeof lint !== 'string') throw new Error('package.json scripts.lint is not a string');
  return lint;
}

/**
 * Everything the gate needs from its configuration and root lint script, as problem statements.
 *
 * Empty means the gate is the one this file describes. A planted case below supplies exactly one
 * missing fact and expects the matching statement, so no assertion here is prose.
 */
function gateProblems(document: ConfigDocument, lintScript: string): readonly string[] {
  const problems: string[] = [];
  const { config } = document;

  if (!config.plugins.includes('typescript')) {
    problems.push('the `typescript` plugin is missing, so no typescript/* rule runs');
  }
  if (config.options['typeAware'] !== true) {
    problems.push('options.typeAware is not true, so the type-resolved rules are silent');
  }
  if (config.options['denyWarnings'] !== true) {
    problems.push('options.denyWarnings is not true, so lint warnings would pass the gate');
  }
  if (config.options['reportUnusedDisableDirectives'] !== 'error') {
    problems.push(
      'options.reportUnusedDisableDirectives is not "error", so stale disable directives stay silent',
    );
  }
  if (!/(?:^|\s)--deny-warnings(?:\s|$)/u.test(lintScript)) {
    problems.push('package.json scripts.lint does not pass --deny-warnings');
  }
  for (const rule of GATE_RULES) {
    if (config.rules[rule] !== 'error') problems.push(`${rule} is not "error"`);
    for (const override of config.overrides) {
      const setting = override.rules?.[rule];
      if (setting !== undefined && severityOf(setting) !== 'error') {
        problems.push(`an override weakens ${rule} below "error"`);
      }
    }
  }
  for (const rule of TYPE_AWARE_FAMILIES) {
    if (config.rules[rule] !== 'off') problems.push(`${rule} is not named "off"`);
    for (const override of config.overrides) {
      const setting = override.rules?.[rule];
      if (setting !== undefined && setting !== 'off') {
        problems.push(`an override does not state ${rule} as "off"`);
      }
    }
  }

  const reason = commentBlockAbove(document, lineOf(document, FIRST_TYPE_AWARE_FAMILY));
  const explanation = reason.map((comment) => comment.text).join(' ');
  if (reason.length < 2 || !/type-aware/i.test(explanation) || !/--type-aware/.test(explanation)) {
    problems.push('the type-aware families are off without a stated reason above them');
  }
  return problems;
}

const live = parseConfig(readFileSync(path.join(ROOT, '.oxlintrc.json'), 'utf8'));
const liveLintScript = readLintScript(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

describe('the lint gate loads the TypeScript plugin', () => {
  it('names the plugin, defensive options, eleven gate rules, type awareness and off families with a reason', () => {
    expect(gateProblems(live, liveLintScript)).toEqual([]);
  });

  it('planted: dropping `typescript` from plugins is refused', () => {
    const planted = parseConfig(
      configText({ ...live.config, plugins: ['import', 'vitest', 'react'] }),
    );

    expect(gateProblems(planted, liveLintScript)).toContain(
      'the `typescript` plugin is missing, so no typescript/* rule runs',
    );
  });

  it('planted: turning type awareness off is refused, because eight rules would go silent', () => {
    const planted = parseConfig(
      configText({ ...live.config, options: { ...live.config.options, typeAware: false } }),
    );

    expect(gateProblems(planted, liveLintScript)).toContain(
      'options.typeAware is not true, so the type-resolved rules are silent',
    );
  });

  it('planted: turning denyWarnings off is refused', () => {
    const planted = parseConfig(
      configText({ ...live.config, options: { ...live.config.options, denyWarnings: false } }),
    );

    expect(gateProblems(planted, liveLintScript)).toContain(
      'options.denyWarnings is not true, so lint warnings would pass the gate',
    );
  });

  it('planted: lowering reportUnusedDisableDirectives below error is refused', () => {
    const planted = parseConfig(
      configText({
        ...live.config,
        options: { ...live.config.options, reportUnusedDisableDirectives: 'warn' },
      }),
    );

    expect(gateProblems(planted, liveLintScript)).toContain(
      'options.reportUnusedDisableDirectives is not "error", so stale disable directives stay silent',
    );
  });

  it('planted: dropping --deny-warnings from package.json scripts.lint is refused', () => {
    expect(gateProblems(live, 'oxlint')).toContain(
      'package.json scripts.lint does not pass --deny-warnings',
    );
  });

  it('planted: setting a gate rule below `error` is refused', () => {
    const planted = parseConfig(
      configText({
        ...live.config,
        rules: { ...live.config.rules, 'typescript/no-this-alias': 'warn' },
      }),
    );

    expect(gateProblems(planted, liveLintScript)).toContain(
      'typescript/no-this-alias is not "error"',
    );
  });

  it('planted: switching a type-aware family back on is refused', () => {
    const planted = parseConfig(
      configText({
        ...live.config,
        rules: { ...live.config.rules, [FIRST_TYPE_AWARE_FAMILY]: 'error' },
      }),
    );

    expect(gateProblems(planted, liveLintScript)).toContain(
      `${FIRST_TYPE_AWARE_FAMILY} is not named "off"`,
    );
  });

  it('planted: an override that weakens a gate rule is refused', () => {
    const planted = parseConfig(
      configText({
        ...live.config,
        overrides: [{ rules: { 'typescript/no-explicit-any': 'off' } }],
      }),
    );

    expect(gateProblems(planted, liveLintScript)).toContain(
      'an override weakens typescript/no-explicit-any below "error"',
    );
  });

  it('planted: removing the reason above the off families is refused', () => {
    const planted = parseConfig(configText(live.config));

    expect(gateProblems(planted, liveLintScript)).toContain(
      'the type-aware families are off without a stated reason above them',
    );
  });
});
