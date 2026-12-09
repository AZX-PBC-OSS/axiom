import { parse } from '@messageformat/parser';
import type { PluralCategory as ParserPluralCategory, Select, Token } from '@messageformat/parser';
import { AxiomError } from '@azx-pbc/axiom-runtime';
import type { CompiledMessage, MessageNode } from '@azx-pbc/axiom-runtime';
import { cardinalCategories } from '@azx-pbc/axiom-runtime/messages/categories';
import type { PluralCategory } from '@azx-pbc/axiom-runtime/messages';
import {
  boundedDiagnosticLabel,
  MAX_DIAGNOSTIC_PATH_CODE_POINTS,
  truncateCodePoints,
} from '../expr/values/code-points.js';

/**
 * ICU MessageFormat 1 compilation, `spec/semantics/model-v1.md` section 6.
 *
 * The compiler is the only producer of a message AST, so every authored
 * locale is parsed and checked here — the `number`/`date`/`time`/currency formatters are
 * refused, each `plural` branch must be a CLDR category one of the
 * declared locales can select, and every `select`/`plural` must carry an `other` branch so
 * a locale can never fall through to nothing.
 *
 * A catalogue may name any locale the metaschema admits, and its text renders as authored;
 * only a `plural` needs the runtime's CLDR rules to select a branch, so a `plural` in a
 * locale the runtime carries no rules for is refused at its own node rather than aborting
 * the compile.
 *
 * The data-only AST keeps the source text beside it: a host may show the source, and a
 * runtime never parses either.
 */

/** Why one authored message did not compile. */
interface MessageDiagnostic {
  /** Where inside the message, as `nodes[1].cases[0]`, or empty for the whole message. */
  readonly path: string;
  readonly detail: string;
}

/** The names a message references, in first-appearance order. */
export type MessageArguments = readonly string[];

/** One authored message compiled, or every reason it was not. */
export type MessageCompileResult =
  | { readonly ok: true; readonly message: CompiledMessage; readonly arguments: MessageArguments }
  | { readonly ok: false; readonly diagnostics: readonly MessageDiagnostic[] };

/** The only CLDR category set a `=n`-free branch may name. */
const CARDINAL_KEYS: ReadonlySet<string> = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);

/** Maximum Unicode code points retained from a malformed ICU parser error message. */
const MAX_DIAGNOSTIC_PARSER_ERROR_CODE_POINTS = MAX_DIAGNOSTIC_PATH_CODE_POINTS;

/** A refusal inside one message, carrying where in the node tree it happened. */
class MessageFailure extends Error {
  readonly path: string;

  constructor(path: string, detail: string) {
    super(detail);
    this.name = 'MessageFailure';
    this.path = path;
  }
}

function isParserPluralCategory(value: string): value is ParserPluralCategory {
  return CARDINAL_KEYS.has(value);
}

/** The runtime's plural rules for a locale, or the refusal that names why it has none. */
type LocalePluralRules =
  | { readonly known: true; readonly categories: readonly PluralCategory[] }
  | { readonly known: false; readonly refusal: string };

/**
 * The CLDR cardinal categories one locale selects. A catalogue may name a locale the
 * runtime carries no rules for; only a `plural` needs them, so the refusal is reported for
 * the node that needs it rather than thrown for the whole catalogue.
 */
function pluralRulesOf(locale: string): LocalePluralRules {
  try {
    return { known: true, categories: cardinalCategories(locale) };
  } catch (error) {
    // The runtime's refusal already names the supported set, so a diagnostic reuses it
    // instead of restating a registry the compiler does not own.
    if (error instanceof AxiomError) return { known: false, refusal: error.message };
    throw error;
  }
}

/** The CLDR cardinal categories the declared locales select, plus the always-valid `other`. */
function selectablePluralKeys(locales: readonly string[]): ReadonlySet<string> {
  const keys = new Set<string>(['other']);
  for (const locale of locales) {
    const rules = pluralRulesOf(locale);
    if (!rules.known) continue;
    for (const category of rules.categories) keys.add(category);
  }
  return keys;
}

/** Whether a plural branch key is an `=n` exact match or a category a locale selects. */
function isPluralKey(key: string, pluralKeys: ReadonlySet<string>): boolean {
  if (/^=-?(?:0|[1-9][0-9]*)$/.test(key)) return true;
  return CARDINAL_KEYS.has(key) && pluralKeys.has(key);
}

interface CompiledNodes {
  readonly nodes: readonly MessageNode[];
  readonly arguments: MessageArguments;
}

function casesOf(
  select: Select,
  path: string,
  pluralKeys: ReadonlySet<string>,
  pluralRefusal: string | undefined,
): {
  readonly cases: Readonly<Record<string, readonly MessageNode[]>>;
  readonly arguments: MessageArguments;
} {
  const cases = new Map<string, readonly MessageNode[]>();
  const args = new Set<string>();
  for (const [index, selectCase] of select.cases.entries()) {
    const at = `${path}.cases[${String(index)}]`;
    if (cases.has(selectCase.key)) {
      throw new MessageFailure(
        at,
        `branch \`${boundedDiagnosticLabel(selectCase.key)}\` is declared twice`,
      );
    }
    if (select.type === 'plural' && !isPluralKey(selectCase.key, pluralKeys)) {
      throw new MessageFailure(
        at,
        `plural branch \`${boundedDiagnosticLabel(selectCase.key)}\` is neither an \`=n\` match nor a CLDR category a declared locale selects (${[...pluralKeys].join(', ')})`,
      );
    }
    const branch = nodesOf(selectCase.tokens, at, pluralKeys, pluralRefusal);
    cases.set(selectCase.key, branch.nodes);
    for (const name of branch.arguments) args.add(name);
  }
  if (!cases.has('other')) {
    throw new MessageFailure(path, `\`${select.type}\` has no \`other\` branch`);
  }
  // `fromEntries` writes data properties, so an option code of `__proto__` cannot invoke the
  // legacy prototype setter and turn the branch list into the case object's prototype.
  return { cases: Object.fromEntries(cases), arguments: [...args] };
}

function nodesOf(
  tokens: readonly Token[],
  path: string,
  pluralKeys: ReadonlySet<string>,
  pluralRefusal: string | undefined,
): CompiledNodes {
  const nodes: MessageNode[] = [];
  const args = new Set<string>();
  for (const [index, token] of tokens.entries()) {
    const at = `${path}[${String(index)}]`;
    switch (token.type) {
      case 'content':
        nodes.push({ kind: 'content', value: token.value });
        break;
      case 'argument':
        nodes.push({ kind: 'argument', name: token.arg });
        args.add(token.arg);
        break;
      case 'octothorpe':
        nodes.push({ kind: 'pound' });
        break;
      case 'select':
      case 'plural': {
        // A `plural` renders through the locale's CLDR rules, so a locale without them
        // cannot state one; `select` needs no rules and is unaffected.
        if (token.type === 'plural' && pluralRefusal !== undefined) {
          throw new MessageFailure(at, `a \`plural\` cannot be selected here: ${pluralRefusal}`);
        }
        args.add(token.arg);
        const { cases, arguments: branchArgs } = casesOf(token, at, pluralKeys, pluralRefusal);
        nodes.push(
          token.type === 'plural'
            ? { kind: 'plural', name: token.arg, offset: token.pluralOffset ?? 0, cases }
            : { kind: 'select', name: token.arg, cases },
        );
        for (const name of branchArgs) args.add(name);
        break;
      }
      case 'selectordinal':
        throw new MessageFailure(at, '`selectordinal` is outside the supported ICU MF1 subset');
      case 'function':
        // a formatter would need a locale database the runtime does not carry.
        throw new MessageFailure(
          at,
          `the \`${boundedDiagnosticLabel(token.key)}\` formatter is outside the supported ICU MF1 subset`,
        );
    }
  }
  return { nodes, arguments: [...args] };
}

/** Compiles one authored message of one locale, against every locale it declares. */
export function compileMessage(
  source: string,
  locale: string,
  locales: readonly string[],
): MessageCompileResult {
  const rules = pluralRulesOf(locale);
  const pluralRefusal = rules.known ? undefined : rules.refusal;
  const pluralKeys = selectablePluralKeys(locales);
  try {
    const tokens = parse(source, {
      // The branch keys are validated by `isPluralKey` below, which names the categories the
      // declared locales select and reports the branch at its own position. The parser is given
      // the whole CLDR category vocabulary so it cannot refuse a key first: for a locale the
      // registry does not carry, `pluralRefusal` must be what the author reads, and the parser
      // only knows which keys the *declared* locales select — a set built from a locale that has
      // no rules can reject `one` before the node's own refusal is reached.
      cardinal: [...CARDINAL_KEYS].filter(isParserPluralCategory),
      ordinal: [],
      strict: true,
    });
    const { nodes, arguments: args } = nodesOf(tokens, 'nodes', pluralKeys, pluralRefusal);
    return { ok: true, message: { source, nodes, locale }, arguments: args };
  } catch (error) {
    if (error instanceof MessageFailure) {
      return { ok: false, diagnostics: [{ path: error.path, detail: error.message }] };
    }
    if (error instanceof Error) {
      return {
        ok: false,
        diagnostics: [
          {
            path: '',
            detail: truncateCodePoints(error.message, MAX_DIAGNOSTIC_PARSER_ERROR_CODE_POINTS),
          },
        ],
      };
    }
    throw error;
  }
}

/** The argument names a compiled message references, in first-appearance order. */
export function argumentsOf(nodes: readonly MessageNode[]): MessageArguments {
  const args: string[] = [];
  const visit = (list: readonly MessageNode[]): void => {
    for (const node of list) {
      switch (node.kind) {
        case 'content':
        case 'pound':
          break;
        case 'argument':
          if (!args.includes(node.name)) args.push(node.name);
          break;
        case 'select':
        case 'plural':
          if (!args.includes(node.name)) args.push(node.name);
          for (const branch of Object.values(node.cases)) visit(branch);
          break;
      }
    }
  };
  visit(nodes);
  return args;
}

/**
 * The `select` branches one compiled message declares, keyed by the argument it selects on.
 * The compiler checks them against the options of the field the using rule binds that
 * argument to.
 */
export function selectBranches(
  nodes: readonly MessageNode[],
): ReadonlyMap<string, readonly string[]> {
  const branches = new Map<string, string[]>();
  const visit = (list: readonly MessageNode[]): void => {
    for (const node of list) {
      if (node.kind === 'plural') {
        for (const branch of Object.values(node.cases)) visit(branch);
        continue;
      }
      if (node.kind !== 'select') continue;
      const declared = Object.keys(node.cases).filter((key) => key !== 'other');
      const keys = branches.get(node.name);
      if (keys === undefined) branches.set(node.name, declared);
      else keys.push(...declared.filter((key) => !keys.includes(key)));
      for (const branch of Object.values(node.cases)) visit(branch);
    }
  };
  visit(nodes);
  return branches;
}
