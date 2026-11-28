/**
 * Turning a command's argv into values, or into a refusal an operator can act on.
 *
 * `node:util` `parseArgs` owns the grammar, but two of its defaults are not this program's
 * contract. A repeated scalar option is last-wins there, which turns `--out a --out b` into a
 * silent choice of `b`; here it is a usage error that names the option. And its refusal text
 * names the offending flag without naming the set this command accepts, so the refusal is
 * completed with that set.
 */
import { DEFAULT_EVIDENCE_TIER, isTier, TIERS } from '@azx-pbc/axiom-runtime';
import type { Tier } from '@azx-pbc/axiom-runtime';
import { causeText, printErrorLine, printStaticError } from './terminal.js';
import { EXIT_USAGE, showHelp } from './usage.js';

/** The declaration shape every option in this program shares. */
export type OptionDescriptors = {
  readonly [option: string]: {
    readonly type: 'string' | 'boolean';
    readonly multiple?: boolean | undefined;
    readonly short?: string | undefined;
  };
};

/**
 * The parse knobs every command shares. `tokens` is literal `true` so `parseArgs` types the
 * result with its token list, which is what refuses a repeated scalar.
 */
export const COMMAND_PARSE = {
  allowPositionals: true,
  strict: true,
  tokens: true,
} as const;

/** Declared by every command, so `--help` and `-h` never reach a document read. */
export const HELP_OPTION = {
  help: { type: 'boolean', short: 'h' },
} as const;

/**
 * The dataset options every schema command accepts, since `compile()` checks their tables.
 * Both accumulate: a schema may name several tables, and each CSV source carries its own
 * declaration.
 */
export const DATASET_OPTIONS = {
  dataset: { type: 'string', multiple: true },
  declaration: { type: 'string', multiple: true },
} as const;

/**
 * How a command bounds the diagnostics it prints: a count, or every one of them.
 * The cap is a display bound only — the compile it reports stays exhaustive.
 */
export type DiagnosticCap = number | 'all';

const DEFAULT_DIAGNOSTIC_CAP: DiagnosticCap = 200;

/**
 * The `--max-diagnostics` option, on every command that reports schema diagnostics.
 */
export const MAX_DIAGNOSTICS_OPTION = {
  'max-diagnostics': { type: 'string' },
} as const;

/** The part of one parsed token this program reads: an option's canonical name. */
interface OptionTokenView {
  readonly kind: string;
  readonly name?: string | undefined;
}

/** The part of a parse result the help and duplicate checks read. */
export interface ParsedPrelude {
  // `parseArgs` omits an option the caller did not pass, and this program must read "absent"
  // and "present and false" as different states, so the member is optional rather than
  // defaulted here.
  readonly values: { readonly help?: boolean | undefined };
  readonly tokens: readonly OptionTokenView[];
}

/** Names the options a command accepts, in declaration order, for a completed refusal. */
function describeAcceptedOptions(options: OptionDescriptors): string {
  return Object.keys(options)
    .map((option) => `--${option}`)
    .join(', ');
}

/**
 * Runs `parse`, writing the usage line and the parser's reason instead of throwing.
 *
 * The accepted-option list is appended to `parseArgs`'s unknown-option refusal, because the
 * usage line above it is the only other place the set appears and an operator who mistyped a
 * flag is reading the error line.
 */
export function parsedOrUsage<T>(
  parse: () => T,
  usage: string,
  options: OptionDescriptors,
): T | undefined {
  try {
    return parse();
  } catch (cause) {
    printStaticError(`${usage}\n`);
    const message = causeText(cause);
    const detail = message.startsWith('Unknown option')
      ? `${message}; accepted options are ${describeAcceptedOptions(options)}`
      : message;
    printErrorLine(`axiom-cli: ${detail}`);
    return undefined;
  }
}

/** Writes one usage refusal and returns the code every usage refusal shares. */
export function refuseUsage(usage: string, detail?: string): number {
  printStaticError(`${usage}\n`);
  if (detail !== undefined) printErrorLine(`axiom-cli: ${detail}`);
  return EXIT_USAGE;
}

/**
 * The first scalar option that appeared more than once, or `undefined`.
 *
 * A `multiple` option is a list by declaration, so repetition is how it accumulates; every
 * other option has one value and a second occurrence would silently discard the first.
 */
function repeatedScalarOption(
  tokens: readonly OptionTokenView[],
  options: OptionDescriptors,
): string | undefined {
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option' || token.name === undefined) continue;
    const name = token.name;
    if (options[name]?.multiple === true) continue;
    if (seen.has(name)) return name;
    seen.add(name);
  }
  return undefined;
}

/**
 * The two checks every command runs before it reads anything: whether the invocation asked
 * for help, and whether a scalar option was repeated. Returns the exit code to stop with, or
 * `undefined` to continue.
 */
export function handleUniversalOptions(
  parsed: ParsedPrelude,
  options: OptionDescriptors,
  usage: string,
): number | undefined {
  if (parsed.values.help === true) return showHelp();
  const repeated = repeatedScalarOption(parsed.tokens, options);
  if (repeated !== undefined) {
    return refuseUsage(usage, `--${repeated} takes one value, but was given more than once`);
  }
  return undefined;
}

/**
 * Reads the diagnostic cap the operator named, or refuses the invocation.
 *
 * A cap that is not a positive integer or `all` is a usage error, because silently
 * falling back to the default would print a different report than the one asked for.
 */
export function readDiagnosticCap(
  value: string | undefined,
  usage: string,
): DiagnosticCap | undefined {
  if (value === undefined) return DEFAULT_DIAGNOSTIC_CAP;
  if (value === 'all') return 'all';
  if (!/^[1-9][0-9]*$/.test(value)) {
    refuseUsage(usage, `--max-diagnostics is a positive integer or \`all\`, not \`${value}\``);
    return undefined;
  }
  return Number(value);
}

/** The tier an authored schema is compiled for. */
export function readTarget(value: string | undefined, usage: string): Tier | undefined {
  if (value === undefined) return DEFAULT_EVIDENCE_TIER;
  if (isTier(value)) return value;
  refuseUsage(
    usage,
    `--target is ${TIERS.map((tier) => `\`${tier}\``).join(' or ')}, not \`${value}\``,
  );
  return undefined;
}

/**
 * How `test` treats a publish gap: refuse the run, or report the gap and refuse only the claims
 * the run executed and that did not hold.
 */
export type CoverageMode = 'require' | 'report';

/** Reads the coverage mode the operator named, or refuses the invocation by name and value set. */
export function readCoverage(value: string | undefined, usage: string): CoverageMode | undefined {
  if (value === undefined) return 'require';
  if (value === 'require' || value === 'report') return value;
  refuseUsage(usage, `--coverage is \`require\` or \`report\`, not \`${value}\``);
  return undefined;
}

/** The one document a single-document command reads, or a refusal naming what it accepts. */
export function singlePositional(
  positionals: readonly string[],
  usage: string,
): string | undefined {
  const [target, ...rest] = positionals;
  if (target === undefined) {
    refuseUsage(usage, 'one document argument is accepted, but none was given');
    return undefined;
  }
  if (rest.length > 0) {
    refuseUsage(
      usage,
      `one document argument is accepted, but ${String(positionals.length)} were given`,
    );
    return undefined;
  }
  return target;
}
