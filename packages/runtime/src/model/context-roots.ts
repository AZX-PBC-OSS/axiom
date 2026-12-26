/**
 * The declaration-guided conversion from a host's context object to the flat record an
 * evaluation reads, `toContextRoots()`.
 *
 * A context record is a flat map from a declared root's whole path, without the `context.`
 * prefix, to its value (`toEvaluationContext`, `[CTX-2.1.1]`). Hosts hydrate context from
 * nested domain objects (`{ subject: { region: 'US' } }`), so a host either flattens by hand or
 * supplies nothing the reader looks up. Hand flattening is where it goes wrong: descending into
 * a `money`, `quantity`, `address` or open `record` value turns one leaf into several keys,
 * assigning an untrusted key straight onto an ordinary object can reach `Object.prototype`, and
 * the record the engine later reads can still be the caller's live object.
 *
 * This module is the one converter, so those decisions are made once. It validates and copies
 * the input through the restricted profile (`copyRestricted`), which refuses a class instance,
 * an accessor, a symbol key, a non-enumerable member, a cycle, or a container nested deeper than
 * the profile's bound, and hands back a tree no caller mutation can reach. It then walks that
 * copy against the roots the artifact declares:
 *
 * - A declared root is written whole and never descended into, so every structured leaf
 *   primitive and every array survives as the value its declaration describes. That is also why
 *   overlapping declarations stay independent: with both `customer` (a `record`) and
 *   `customer.name` (a `string`) declared, `{ customer: { name } }` supplies the record and a
 *   flat `'customer.name'` supplies the member, and neither is read out of the other.
 * - A path that is only a *prefix* of declared roots is navigation, not a value, so it must be
 *   an object and the walk descends through it. An empty object supplies no descendants.
 * - Anything else is refused by name. A silently dropped key is the failure this helper exists
 *   to remove: the rule that read it folds `UNKNOWN` with no cause, which is indistinguishable
 *   from a connector that has not answered yet.
 * - The same declared root supplied twice, flat and nested in either order, is refused rather
 *   than silently resolved to one of the two values.
 *
 * The conversion does not validate leaf domains. A context value is read through
 * `toHostWireValue` when a rule reads it (`[CTX-3.1.6]`), which is where a `LATE_BOUND_TYPE_MISMATCH`
 * belongs; a second reader here could only disagree with it.
 */
import { copyRestricted } from '../canonical/jcs.js';
import { setOwn } from '../canonical/restricted.js';
import { compareCodePoints } from '../expr/strings.js';
import {
  formatContextDeclarationProblem,
  inspectContextDeclaration,
  ownContextDeclarationValue,
  spellDeclarationValue,
} from './context-declaration.js';
import { AxiomError } from './errors.js';
import type { BoundaryRefusal } from './errors.js';
import { isRecord } from './guards.js';
import type { CompiledSchema } from './schema.js';
import { isReservedContextRoot, toContextRootKey } from './types.js';
import type { ContextRoot } from './types.js';

/** One declared context root with its input key and resolved requiredness. */
export interface DeclaredContextRoot {
  /** The declared root's whole path without one leading `context.` prefix. */
  readonly key: string;
  /** Whether the artifact requires the root; only an explicit `optional` makes it optional. */
  readonly required: boolean;
  /** The root declaration as the artifact authors it. */
  readonly declaration: ContextRoot;
}

/** Why a strict context-root admission refused a host context record. */
export type ContextRootsRefusal =
  | { readonly kind: 'required_roots_missing'; readonly roots: readonly string[] }
  | { readonly kind: 'context_refused'; readonly refusal: BoundaryRefusal };

/** The result of admitting a host context record against an artifact's declared roots. */
export type ContextRootsAdmission =
  | { readonly ok: true; readonly context: Readonly<Record<string, unknown>> | undefined }
  | { readonly ok: false; readonly refusal: ContextRootsRefusal };

/** The declared roots a context record is read against, indexed for one conversion. */
interface ContextRootIndex {
  /** The declared non-reserved root keys, in code-point order, for a refusal's detail. */
  readonly declared: readonly string[];
  /** The same keys as a set: whether one path is a root the record may supply. */
  readonly known: ReadonlySet<string>;
  /** Every proper dot-prefix of a declared root: whether one path is navigation. */
  readonly prefixes: ReadonlySet<string>;
}

/**
 * Converts a host's flat, nested or mixed context object into the flat dotted-key record
 * `evaluate`, `evaluateSubmission` and `evaluateExpr` read.
 *
 * `value === undefined` answers `undefined`, because an omitted context is the state
 * `[CTX-2.1.4]` gives a definite answer to: a required root reads `UNKNOWN`, an optional one
 * reads absent, and a connector may still answer later. Anything else is copied and validated
 * once through the restricted profile, so the returned record cannot be changed by a caller that
 * keeps writing to the object it passed, and then converted.
 *
 * A refusal names the path the offending key arrived at, and never repeats the value: a host
 * logs the refusal, and a context value may be personal data.
 */
export function toContextRoots(
  compiled: Pick<CompiledSchema, 'context'>,
  value: unknown,
  path = '$.context',
): Readonly<Record<string, unknown>> | undefined {
  if (value === undefined) return undefined;
  // Refuse a non-object before the copy walks it: an array or a primitive is the wrong shape
  // whatever it contains, so copying a large one only to refuse it is work an input can choose.
  requireContextRecord(value, path);
  const copied = copyRestricted(value, path);
  // The copier returns a record for a record, so this second check narrows the copy's type
  // rather than deciding the answer again.
  requireContextRecord(copied, path);
  const roots: Record<string, unknown> = {};
  flattenInto(roots, copied, '', path, contextRootIndex(compiled));
  return roots;
}

/**
 * The declared roots a context record may carry, in code-point order.
 *
 * A reserved root is supplied by the environment, and the reader's index lets the reserved
 * entry win over a declaration the compiler would never have emitted. A record carrying one is
 * refused by name rather than silently ignored. Duplicate declarations after prefix normalization
 * keep the first authored declaration, and a malformed declaration fails closed with the receipt's
 * `TypeError` family rather than a raw property error.
 */
export function declaredContextRoots(
  compiled: Pick<CompiledSchema, 'context'>,
): readonly DeclaredContextRoot[] {
  const inspection = inspectContextDeclaration(compiled, 'context');
  if (!inspection.ok) {
    throw new TypeError(
      `Axiom: the artifact ${formatContextDeclarationProblem(inspection.problem, spellDeclarationValue)}`,
    );
  }
  const byKey = new Map<string, DeclaredContextRoot>();
  for (const declaration of inspection.roots) {
    // The inspection returns the authored declarations, so the second pass must keep reading
    // their members as data rather than invoking a proxy's `get` trap after the receipt.
    const path = ownContextDeclarationValue(declaration, 'path');
    if (typeof path !== 'string') {
      throw new TypeError('Axiom: the artifact context root path is not readable as own data');
    }
    const key = toContextRootKey(path);
    if (isReservedContextRoot(key) || byKey.has(key)) continue;
    byKey.set(key, {
      key,
      required: ownContextDeclarationValue(declaration, 'nullability') !== 'optional',
      declaration,
    });
  }
  return [...byKey.values()].sort((left, right) => compareCodePoints(left.key, right.key));
}

/**
 * The declared root keys a context record may carry, in code-point order.
 */
export function declaredContextKeys(compiled: Pick<CompiledSchema, 'context'>): readonly string[] {
  return declaredContextRoots(compiled).map((entry) => entry.key);
}

/**
 * Strictly admits a host context record against the artifact's declared roots.
 *
 * `toContextRoots` answers absent declared roots with `UNKNOWN`, which suits incremental
 * hydration. A host that must not proceed until every required root is hydrated asks this door
 * instead: a refused record maps the `AxiomError` to a `BoundaryRefusal`, and a converted record
 * is refused by name when any declared required root is absent. A declared root supplied with
 * value `null` counts as present; a `null` context envelope remains a refusal. Leaf-domain
 * validation stays at the wire reader that owns it. Malformed declarations remain programmer
 * defects and throw the receipt's `TypeError` family.
 */
export function admitContextRoots(
  compiled: Pick<CompiledSchema, 'context'>,
  value: unknown,
  path = '$.context',
): ContextRootsAdmission {
  const declared = declaredContextRoots(compiled);
  let context: Readonly<Record<string, unknown>> | undefined;
  try {
    context = toContextRoots(compiled, value, path);
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return {
      ok: false,
      refusal: {
        kind: 'context_refused',
        refusal: { code: error.code, path: error.path, detail: error.detail },
      },
    };
  }
  const missing = declared
    .filter(
      (entry) => entry.required && !(context !== undefined && Object.hasOwn(context, entry.key)),
    )
    .map((entry) => entry.key);
  if (missing.length > 0) {
    return { ok: false, refusal: { kind: 'required_roots_missing', roots: missing } };
  }
  return { ok: true, context };
}

/**
 * Why one undeclared context key is not a declared root, naming the root it probably meant.
 *
 * The reported defect is a record keyed `policy` for a declared root `policy.exposure_cap`: the
 * reader looks up the whole path, so the nested value supplied nothing and every rule that read
 * the root reported `UNKNOWN` with no cause. The nested case therefore names the declared path
 * and says how a record supplies it, so the fix is in the message rather than in a re-read.
 */
export function undeclaredContextDetail(key: string, declared: readonly string[]): string {
  const nested = declared.filter((root) => root.startsWith(`${key}.`));
  const only = nested[0];
  if (only !== undefined) {
    const names = nested.map((root) => `\`${root}\``).join(', ');
    return `the artifact declares ${names}; a context record keys a root by its whole path, so supply ${JSON.stringify(only)} as a key rather than nesting \`${key}\``;
  }
  if (declared.length === 0) {
    return `the artifact declares no context root, so a context record cannot supply \`${key}\``;
  }
  return `the artifact declares no context root \`${key}\`; a context record carries only the roots this artifact declares`;
}

/** Why a context record may not supply one root: the environment is its only channel. */
export function reservedContextDetail(key: string): string {
  return `\`${key}\` is supplied by the environment, never by a context record`;
}

/**
 * Why one path may not supply a value twice: a flat key and a nested object reached the same
 * declared root, so the record states two values for one fact.
 */
function duplicateContextDetail(key: string): string {
  return `the context root \`${key}\` is supplied twice; a context record states each declared root once`;
}

/**
 * Why one navigation path must be an object: the roots declared beneath it are what the record
 * supplies through it, and a scalar or list holds none of them.
 */
function nestedObjectDetail(key: string, declared: readonly string[]): string {
  const nested = declared.filter((root) => root.startsWith(`${key}.`));
  const names = nested.map((root) => `\`${root}\``).join(', ');
  return `\`${key}\` must be an object: the artifact declares ${names} beneath it`;
}

function refuse(path: string, detail: string): never {
  throw new AxiomError('ENGINE_ERROR', detail, path);
}

function requireContextRecord(
  value: unknown,
  path: string,
): asserts value is Record<string, unknown> {
  if (!isRecord(value)) refuse(path, 'context must be an object');
}

/** The declared roots and navigation prefixes one conversion reads a record against. */
function contextRootIndex(compiled: Pick<CompiledSchema, 'context'>): ContextRootIndex {
  const declared = declaredContextKeys(compiled);
  const prefixes = new Set<string>();
  for (const key of declared) {
    for (const prefix of properPrefixes(key)) prefixes.add(prefix);
  }
  return { declared, known: new Set(declared), prefixes };
}

/** Every proper dot-prefix of one declared path, so `a.b.c` indexes `a` and `a.b`. */
function properPrefixes(key: string): readonly string[] {
  const prefixes: string[] = [];
  let end = key.indexOf('.');
  while (end !== -1) {
    prefixes.push(key.slice(0, end));
    end = key.indexOf('.', end + 1);
  }
  return prefixes;
}

/**
 * Writes every declared root a copied context object supplies into `roots`, descending only
 * through navigation paths.
 *
 * `prefix` is the navigation path already descended, so an entry's whole path is the prefix and
 * its own key joined by a dot, and `path` is the door the whole record arrived on.
 */
function flattenInto(
  roots: Record<string, unknown>,
  source: Readonly<Record<string, unknown>>,
  prefix: string,
  path: string,
  index: ContextRootIndex,
): void {
  for (const [key, entry] of Object.entries(source)) {
    const fullPath = prefix === '' ? key : `${prefix}.${key}`;
    const at = `${path}.${fullPath}`;
    if (index.known.has(fullPath)) {
      if (Object.hasOwn(roots, fullPath)) refuse(at, duplicateContextDetail(fullPath));
      setOwn(roots, fullPath, entry);
      continue;
    }
    // A reserved path may be navigation for a declared dotted root beneath it, so it is refused
    // as reserved only when it supplies no prefix or the prefix value is not a record.
    if (isReservedContextRoot(fullPath) && (!index.prefixes.has(fullPath) || !isRecord(entry))) {
      refuse(at, reservedContextDetail(fullPath));
    }
    if (!index.prefixes.has(fullPath)) {
      refuse(at, undeclaredContextDetail(fullPath, index.declared));
    }
    if (!isRecord(entry)) refuse(at, nestedObjectDetail(fullPath, index.declared));
    flattenInto(roots, entry, fullPath, path, index);
  }
}
