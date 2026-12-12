import {
  assertNever,
  restrictedNumberTextRefusal,
  restrictedValueRefusal,
} from '@azx-pbc/axiom-runtime';
import { isAlias, isMap, isNode, isPair, isScalar, isSeq, parseAllDocuments } from 'yaml';
import type { Node, Scalar, YAMLMap } from 'yaml';
import { documentMemberPath } from '../document-path.js';
import { boundedDiagnosticLabel } from '../expr/values/code-points.js';

/**
 * The YAML authoring front door.
 *
 * YAML is a way to write the document, never the document's form: this module turns one YAML
 * stream into the plain JavaScript value the restricted profile admits, and nothing downstream
 * can tell which spelling the author used. It parses with the JSON-safe core schema and the
 * options below, so no feature is enabled that would then have to be undone:
 *
 * - `schema: 'core'` resolves only null, booleans, integers, floats and strings. A timestamp is
 *   not a core type, so a plain date stays the text it was written as; an explicit
 *   `!!timestamp` tag is refused by name rather than silently becoming a `Date`.
 * - `merge: true` makes the parser mark a `<<` key as the merge key, so the walk can refuse it
 *   by name. Merge keys are two spellings of "this member came from there", which is the drift
 *   the document contract refuses.
 * - `uniqueKeys: true` makes the parser report a duplicate mapping key; the walk adds the path
 *   and reuses the restricted reader's `duplicate_member` message.
 * - `maxAliasCount` bounds alias expansion, so a "billion laughs" document is a refusal rather
 *   than a process that runs out of memory.
 *
 * Anchors and aliases are syntax sugar: they are resolved into the plain value before the
 * restriction walk, and an alias that constructs a cycle is refused with the path where the
 * cycle closes rather than followed forever.
 */

/** The construct a YAML refusal names. The diagnostic code stays `YAML_INGEST_ERROR`. */
export type YamlRefusalReason =
  | 'empty'
  | 'multiple_documents'
  | 'syntax'
  | 'custom_tag'
  | 'merge_key'
  | 'duplicate_member'
  | 'non_string_key'
  | 'yaml_version'
  | 'alias_limit'
  | 'negative_zero'
  | 'integer'
  | 'unsafe_integer'
  | 'unpaired_surrogate'
  | 'nesting'
  | 'cycle'
  | 'non_json_value';

/** One reason a YAML stream cannot become a document, with the construct and where it is. */
export interface YamlRefusal {
  /** The document path in the compiler's `$.a.b[0]` notation. */
  readonly path: string;
  readonly reason: YamlRefusalReason;
  readonly detail: string;
  /** The code-unit offset in the YAML source, when the AST named one. */
  readonly offset?: number;
}

/** What one YAML stream produced: the plain value, or why it is not one. */
export type YamlIngest =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly refusal: YamlRefusal };

/** One anchor may be expanded this many times before the document is refused as hostile. */
const MAX_ALIAS_COUNT = 100;

/**
 * The parser options. Each one is a decision to keep the value JSON-safe, not a convenience:
 * a document that depends on a YAML feature JSON cannot express would make the artifact depend
 * on the authoring format.
 */
const PARSE_OPTIONS = {
  schema: 'core',
  merge: true,
  uniqueKeys: true,
  version: '1.2',
  maxAliasCount: MAX_ALIAS_COUNT,
  logLevel: 'silent',
  prettyErrors: false,
} as const;

const DUPLICATE_KEY_CODE = 'DUPLICATE_KEY';
const TAG_PROBLEM_CODE = 'TAG_RESOLVE_FAILED';
/**
 * The parser's own code for a stack it could not complete.
 *
 * The `yaml` parser recurses while it builds its syntax tree, so a document deeper than the call
 * stack is reported as `RESOURCE_EXHAUSTION` before this module sees a node. That failure is the
 * profile's `nesting` refusal in everything but name; mapping it here is what stops a hostile
 * document surfacing as a generic syntax error whose detail is a host stack message.
 */
const RESOURCE_EXHAUSTION_CODE = 'RESOURCE_EXHAUSTION';

/**
 * The deepest container nesting the restricted profile admits, mirrored from
 * `MAX_NESTING_DEPTH` in the runtime's canonical profile.
 *
 * The front door cannot import the runtime's internal constant, so the number is stated here and
 * `test/robustness/depth.test.ts` pins the two together: 128 levels accept, 129 refuse, on both
 * authoring spellings. Both recursive walks in this module enforce it themselves (the syntax tree
 * walk and the duplicate-key lookup) rather than leaving the verdict to the profile's value walk,
 * because the parser reports a duplicate key before that walk runs and a document nested past the
 * bound would otherwise be answered by whatever call stack this host had left.
 */
const NESTING_LIMIT = 128;

/** Whether a thrown value is the host running out of stack rather than a document defect. */
function isStackExhaustion(cause: unknown): boolean {
  if (cause instanceof RangeError) return true;
  return (
    cause instanceof Error &&
    (/Maximum call stack size exceeded/iu.test(cause.message) ||
      /Stack overflow/iu.test(cause.message))
  );
}

/** The refusal a recursion cutoff earns, stated in the profile's own vocabulary. */
function nestingRefusal(offset?: number): YamlRefusal {
  return refusal(
    '$',
    'nesting',
    `nesting deeper than ${String(NESTING_LIMIT)} levels; flatten the document so it nests less deeply`,
    offset,
  );
}

function refusal(
  path: string,
  reason: YamlRefusalReason,
  detail: string,
  offset?: number,
): YamlRefusal {
  return {
    path,
    reason,
    detail,
    ...(offset === undefined ? {} : { offset }),
  };
}

/** How a node's source spells its tag, in the `!!name` form an author reads. */
function tagSpelling(tag: string): string {
  const prefix = 'tag:yaml.org,2002:';
  return tag.startsWith(prefix) ? `!!${tag.slice(prefix.length)}` : tag;
}

/** The child path of one mapping member, in the injective notation every diagnostic uses. */
function memberPath(path: string, key: string): string {
  return documentMemberPath(path, key);
}

/** The name a mapping key contributes to a path, for a key that is a plain scalar. */
function scalarKeyText(node: Scalar<unknown>): string {
  return String(node.value);
}

/**
 * The refusal an explicit tag earns, with the timestamp named as the case that would otherwise
 * become a non-JSON value. A tag is a format-specific feature; the profile admits plain scalars,
 * so even a tag naming a JSON type is refused rather than trusted to stay harmless.
 *
 * Every node kind is checked, not just a scalar: the parser resolves `!!map` and `!!seq` on a
 * collection without reporting an unresolved tag, so relying on that warning would admit a
 * `!!seq` list as if it were spelling rather than a construct JSON cannot express.
 */
function tagRefusal(node: Node, path: string): YamlRefusal | undefined {
  if (node.tag === undefined) return undefined;
  const spelling = tagSpelling(node.tag);
  const offset = node.range?.[0];
  if (isScalar(node) && node.tag === 'tag:yaml.org,2002:timestamp') {
    return refusal(
      path,
      'custom_tag',
      `\`${spelling}\` would read this scalar as a Date, which JSON cannot state; write the date as a quoted string such as "2026-03-01"`,
      offset,
    );
  }
  return refusal(
    path,
    'custom_tag',
    `a document is plain scalars, and JSON cannot express the explicit tag \`${spelling}\`; remove it`,
    offset,
  );
}

/**
 * The refusal a plain numeric scalar earns when its spelling is not a canonical JSON integer.
 * The text reader's rule is called here, so `0x10`, `1e3` and `1.0` are refused exactly as the
 * same spellings are in JSON.
 */
function numberRefusal(node: Scalar<unknown>, path: string): YamlRefusal | undefined {
  if (node.type !== 'PLAIN' || typeof node.value !== 'number') return undefined;
  const source = node.source;
  if (source === undefined) return undefined;
  const refusalOfText = restrictedNumberTextRefusal(source);
  if (refusalOfText === undefined) return undefined;
  return refusal(path, refusalOfText.reason, refusalOfText.detail, node.range?.[0]);
}

function scalarRefusal(node: Scalar<unknown>, path: string): YamlRefusal | undefined {
  return tagRefusal(node, path) ?? numberRefusal(node, path);
}

/**
 * What locating one parser-reported offset in the syntax tree found: the duplicate site with the
 * path the walk reached it by, a container nested deeper than the profile admits, or no node the
 * walk descends. A depth refusal is its own arm because the document is then not admissible at
 * all, so the duplicate path the parser pointed at would be a fact about an unreadable tree.
 */
type PairLocation =
  | { readonly kind: 'found'; readonly path: string; readonly key: string; readonly offset: number }
  | { readonly kind: 'nesting'; readonly offset: number | undefined }
  | { readonly kind: 'not_found' };

/** Whether `pos` falls inside a node's source range. */
function rangeContains(range: Node['range'], pos: number): boolean {
  return range !== undefined && range !== null && range[0] <= pos && pos < range[1];
}

/**
 * The mapping or list that holds the node at `pos`, with the path the walk reached it by.
 *
 * `depth` is the container nesting this node occupies when it is one, counted exactly as the
 * profile's value walk counts it: the document's root container is one, only `YAMLMap` and
 * `YAMLSeq` nodes count, and a scalar adds nothing. A container past the bound is answered as
 * `nesting` before its members are inspected, so a duplicate key planted beyond it is never
 * reported as a duplicate of a document the profile would not admit.
 */
function locatePair(node: unknown, pos: number, path: string, depth: number): PairLocation {
  if (!isMap(node) && !isSeq(node)) return { kind: 'not_found' };
  if (depth > NESTING_LIMIT) return { kind: 'nesting', offset: node.range?.[0] };
  // A duplicate does not make an over-deep sibling admissible. Keep walking after locating the
  // key so the verdict cannot depend on whether the duplicate or the deep branch comes first.
  let found: PairLocation = { kind: 'not_found' };
  if (isMap(node)) {
    for (const pair of node.items) {
      if (!isPair(pair)) continue;
      const key = pair.key;
      if (isScalar(key) && rangeContains(key.range, pos)) {
        found = { kind: 'found', path, key: scalarKeyText(key), offset: key.range?.[0] ?? pos };
      }
      const childPath = isScalar(key) ? memberPath(path, scalarKeyText(key)) : path;
      const location = locatePair(pair.value, pos, childPath, depth + 1);
      if (location.kind === 'nesting') return location;
      if (location.kind === 'found') found = location;
    }
    return found;
  }
  for (const [index, item] of node.items.entries()) {
    const location = locatePair(item, pos, `${path}[${String(index)}]`, depth + 1);
    if (location.kind === 'nesting') return location;
    if (location.kind === 'found') found = location;
  }
  return found;
}

/** The first reason the parser itself reported, with a duplicate key located by path. */
function parserRefusal(document: {
  readonly errors: readonly {
    readonly code: string;
    readonly message: string;
    readonly pos: readonly [number, number];
  }[];
  readonly contents: unknown;
}): YamlRefusal | undefined {
  // A stack the parser could not complete is the profile's nesting refusal: the document is
  // deeper than any bound the profile could check after the parse, and the host message is a
  // fact about this engine rather than a diagnosis an author can act on.
  const exhausted = document.errors.find((error) => error.code === RESOURCE_EXHAUSTION_CODE);
  if (exhausted !== undefined) return nestingRefusal(exhausted.pos[0]);
  const duplicate = document.errors.find((error) => error.code === DUPLICATE_KEY_CODE);
  if (duplicate !== undefined) {
    const site = locatePair(document.contents, duplicate.pos[0], '$', 1);
    switch (site.kind) {
      case 'found':
        return refusal(
          site.path,
          'duplicate_member',
          `duplicate object member ${JSON.stringify(boundedDiagnosticLabel(site.key))}`,
          site.offset,
        );
      case 'nesting':
        return nestingRefusal(site.offset);
      case 'not_found':
        // The parser reported a duplicate at an offset this walk cannot place in the tree, so no
        // member name or path is known; the refusal keeps the parser's own offset.
        return refusal(
          '$',
          'duplicate_member',
          `duplicate object member ${JSON.stringify(boundedDiagnosticLabel(''))}`,
          duplicate.pos[0],
        );
      default:
        return assertNever(site);
    }
  }
  const first = document.errors[0];
  if (first === undefined) return undefined;
  const detail = first.message.split('\n')[0] ?? first.message;
  return refusal('$', 'syntax', detail.replace(/ at line \d+, column \d+:$/u, ''), first.pos[0]);
}

/** The warning an unresolved tag produced, if the parser reported one before the walk did. */
function warningRefusal(document: {
  readonly warnings: readonly {
    readonly code: string;
    readonly message: string;
    readonly pos: readonly [number, number];
  }[];
}): YamlRefusal | undefined {
  const warning = document.warnings.find((entry) => entry.code === TAG_PROBLEM_CODE);
  if (warning === undefined) return undefined;
  const detail = warning.message.split('\n')[0] ?? warning.message;
  return refusal(
    '$',
    'custom_tag',
    detail.replace(/ at line \d+, column \d+:$/u, ''),
    warning.pos[0],
  );
}

/**
 * The first strict-profile refusal in one node, with the path the walk reached it by.
 *
 * `depth` is the container nesting this node occupies when it is one, counted as the profile's
 * value walk counts it. The walk reads the syntax tree rather than the resolved value so it can
 * name what the value can no longer say: a tag, a merge key, a non-string key, or the source
 * spelling of a number.
 */
function walkNode(node: unknown, path: string, depth: number): YamlRefusal | undefined {
  if (isAlias(node)) return undefined;
  if (!isNode(node)) return undefined;
  // The bound is checked before anything is read from a container, so a document nested past it
  // is refused at the container that crosses the bound instead of at the host's stack limit.
  if ((isMap(node) || isSeq(node)) && depth > NESTING_LIMIT) {
    return nestingRefusal(node.range?.[0]);
  }
  // A tag is refused at the node the author tagged, before any member is read: a mapping or a
  // sequence tagged `!!map`/`!!seq` would otherwise reach the value walk indistinguishable from
  // an untagged one.
  const tagged = tagRefusal(node, path);
  if (tagged !== undefined) return tagged;
  if (isScalar(node)) return numberRefusal(node, path);
  if (isSeq(node)) {
    for (const [index, item] of node.items.entries()) {
      const found = walkNode(item, `${path}[${String(index)}]`, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (isMap(node)) return walkMap(node, path, depth);
  return undefined;
}

function walkMap(
  node: YAMLMap<unknown, unknown>,
  path: string,
  depth: number,
): YamlRefusal | undefined {
  for (const pair of node.items) {
    if (!isPair(pair)) continue;
    const key = pair.key;
    if (!isScalar(key)) {
      return refusal(
        path,
        'non_string_key',
        'a mapping key must be a string; JSON object keys are strings, so a collection or alias key is refused',
      );
    }
    if (key.type === 'PLAIN' && key.source === '<<') {
      return refusal(
        path,
        'merge_key',
        'a merge key (`<<`) is refused; write the merged members explicitly in this mapping',
        key.range?.[0],
      );
    }
    if (typeof key.value !== 'string') {
      return refusal(
        path,
        'non_string_key',
        `a mapping key must be a string, not ${typeof key.value}; JSON object keys are strings`,
        key.range?.[0],
      );
    }
    const keyRefusal = scalarRefusal(key, memberPath(path, key.value));
    if (keyRefusal !== undefined) return keyRefusal;
    const found = walkNode(pair.value, memberPath(path, key.value), depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Resolves the document into a plain value, refusing an alias expansion the parser considers
 * hostile. A cyclic alias resolves successfully here and is refused by the value walk, which
 * can name the path at which the value contains itself.
 */
function resolveValue(document: {
  toJS(options: { maxAliasCount: number }): unknown;
}):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly refusal: YamlRefusal } {
  try {
    return { ok: true, value: document.toJS({ maxAliasCount: MAX_ALIAS_COUNT }) };
  } catch (cause) {
    // A recursion cutoff here is the same profile nesting refusal as one the parser reported:
    // the value tree is too deep for this engine to resolve, not a document the profile could
    // describe. Checking it before the alias rule keeps a stack message out of the diagnosis.
    if (isStackExhaustion(cause)) return { ok: false, refusal: nestingRefusal() };
    const detail = cause instanceof Error ? cause.message : 'the document could not be resolved';
    // The parser refuses an expansion bomb and an alias that names no anchor with the same
    // error class; the message is the only thing that tells them apart, and the repair differs.
    if (/alias count/iu.test(detail)) {
      return {
        ok: false,
        refusal: refusal(
          '$',
          'alias_limit',
          `the document expands an alias more than ${String(MAX_ALIAS_COUNT)} times: ${detail}`,
        ),
      };
    }
    return {
      ok: false,
      refusal: refusal('$', 'syntax', `the document could not be resolved: ${detail}`),
    };
  }
}

/**
 * Ingests one YAML stream as the plain value the restricted profile admits.
 *
 * A YAML refusal is the ingestion boundary's own answer: it names the construct, the path and —
 * where the syntax tree carries one — the source offset, so the command line can print the
 * line, the column and the line itself.
 */
export function parseRestrictedYaml(source: string): YamlIngest {
  let documents: ReturnType<typeof parseAllDocuments>;
  try {
    documents = parseAllDocuments(source, PARSE_OPTIONS);
  } catch (cause) {
    // A parser that throws its own stack exhaustion has not produced a document to diagnose.
    // The depth is the profile's refusal, so it is answered as one rather than escaping as a
    // host `RangeError`.
    if (isStackExhaustion(cause)) return { ok: false, refusal: nestingRefusal() };
    throw cause;
  }
  if (documents.length === 0) {
    return { ok: false, refusal: refusal('$', 'empty', 'the document is empty') };
  }
  if (documents.length > 1) {
    const second = documents[1];
    return {
      ok: false,
      refusal: refusal(
        '$',
        'multiple_documents',
        `multiple YAML documents in one stream (${String(documents.length)}); a schema document is one document`,
        second?.range?.[0],
      ),
    };
  }
  const document = documents[0];
  if (document === undefined) {
    return { ok: false, refusal: refusal('$', 'empty', 'the document is empty') };
  }
  // `---` on its own is an empty document, not a null value: the author wrote no content, and
  // saying so is more useful than a metaschema refusal that says the document is not an object.
  if (
    isScalar(document.contents) &&
    document.contents.value === null &&
    document.contents.source === ''
  ) {
    return { ok: false, refusal: refusal('$', 'empty', 'the document is empty') };
  }
  // The duplicate-key lookup and the tag walk recurse over the parser's tree, so a stack this
  // host cannot finish is the profile's nesting refusal rather than a document defect reported as
  // a host stack message. Only an exhaustion is mapped; every other cause stays the parser's own.
  let parser: YamlRefusal | undefined;
  try {
    parser = parserRefusal(document);
  } catch (cause) {
    if (isStackExhaustion(cause)) return { ok: false, refusal: nestingRefusal() };
    throw cause;
  }
  if (parser !== undefined) return { ok: false, refusal: parser };
  const version = document.directives?.yaml;
  if (version?.explicit === true && version.version !== '1.2') {
    return {
      ok: false,
      refusal: refusal(
        '$',
        'yaml_version',
        `a \`%YAML ${version.version}\` directive is refused; the profile is YAML 1.2 and a document may not declare another version`,
        document.range?.[0],
      ),
    };
  }
  // The syntax tree names a tag where the value can no longer say it, so it is walked before the
  // parser's unresolved-tag warning, which states the same fact with less information. The walk
  // bounds its own depth, so this catch is only the backstop for a tree the bound admits and this
  // host still cannot descend: that is the profile's nesting refusal, not a host stack error.
  let syntax: YamlRefusal | undefined;
  try {
    syntax = walkNode(document.contents, '$', 1);
  } catch (cause) {
    if (isStackExhaustion(cause)) return { ok: false, refusal: nestingRefusal() };
    throw cause;
  }
  if (syntax !== undefined) return { ok: false, refusal: syntax };
  const warning = warningRefusal(document);
  if (warning !== undefined) return { ok: false, refusal: warning };
  const resolved = resolveValue(document);
  if (!resolved.ok) return resolved;
  const value = resolved.value;
  const profile = restrictedValueRefusal(value);
  if (profile !== undefined) {
    return {
      ok: false,
      refusal: refusal(profile.path, profile.reason, profile.detail),
    };
  }
  return { ok: true, value };
}
