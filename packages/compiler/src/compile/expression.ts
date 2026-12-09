import { diagnosticDoc, isRecord } from '@azx-pbc/axiom-runtime';
import type { ExprNode } from '@azx-pbc/axiom-runtime';
import { exprNodeOf, MalformedCompiledNode } from '../expr/boundary.js';
import { deprecationWarnings } from '../expr/deprecation.js';
import { ExpressionCompileError } from '../expr/diagnostics.js';
import type { ExprDiagnostic } from '../expr/diagnostics.js';
import { checkExpressionBudget, parseExpression } from '../expr/parser.js';
import { checkExpression, lintExpression, undecidedFolds } from '../expr/typecheck.js';
import type { StaticType, UndecidedFold } from '../expr/typecheck.js';
import { lintWarnings } from '../expr/lint-warnings.js';
import type { LintFinding } from '../expr/lint.js';
import { undecidedWarnings } from '../expr/undecided.js';
import { boundedDiagnosticLabel, printableSuggestions } from '../expr/values/code-points.js';
import { analyzeExpression } from '../expr/values/interval.js';
import { inlineExpression } from '../expr/values/inline.js';
import type { InlineResult } from '../expr/values/inline.js';
import { DATASET_DECLARATION_CHANNELS } from '../schema/dataset-declaration.js';
import { schemaDiagnosticRepair } from '../schema/repair.js';
import type { SchemaDiagnostic } from '../schema/validate.js';
import type { Compilation } from './compilation.js';
import { refuse } from './compilation.js';
import { datasetTableNames } from './datasets.js';
import type { CompileWarning } from './warning.js';

/** One expression refusal's structured metadata, for the caller that repairs it. */
function refusalExtra(
  diagnostic: ExprDiagnostic,
): Omit<SchemaDiagnostic, 'code' | 'path' | 'detail'> {
  return {
    offset: diagnostic.offset,
    // An expression offset indexes the expression source in this slot, not the document the
    // command read, so a reporter must not turn it into a document line and column.
    offsetSource: 'expression',
    ...(diagnostic.suggestions.length === 0 ? {} : { suggestions: diagnostic.suggestions }),
    ...(diagnostic.expected === undefined ? {} : { expected: diagnostic.expected }),
  };
}

/** One expression refusal as the compiler reports it, with its bounded suggestions. */
function refusalDetail(diagnostic: ExprDiagnostic): string {
  const printable = printableSuggestions(diagnostic.suggestions);
  if (printable.length > 0) {
    return `${diagnostic.detail}; did you mean ${printable.join(' or ')}?`;
  }
  if (diagnostic.suggestions.length === 0) return diagnostic.detail;
  const { anchor, repair } = schemaDiagnosticRepair(diagnostic.code);
  if (diagnostic.detail.toLowerCase().includes(anchor.toLowerCase())) {
    return diagnostic.detail;
  }
  return diagnostic.detail.endsWith('.')
    ? `${diagnostic.detail} ${repair.charAt(0).toUpperCase()}${repair.slice(1)}`
    : `${diagnostic.detail}; ${repair}`;
}

/** One expression slot: the compiled node and the static type it was given. */
interface CompiledSlot {
  readonly node: ExprNode;
  readonly type: StaticType;
  /** The same slot with pure computed definitions inlined, for analysis only. */
  readonly analysisNode: ExprNode;
}

/** Where a definition was inlined, and why one was not, for a diagnostic's detail. */
function inlineDetail(inline: InlineResult): string {
  const parts: string[] = [];
  if (inline.uses.length > 0) {
    const uses = inline.uses.map(
      (use) => `\`${use.fieldId}\` (defined at ${use.path}, rule \`${use.ruleId}\`)`,
    );
    parts.push(`this expression reads ${uses.join(' and ')}`);
  }
  parts.push(...inline.notes);
  return parts.join('; ');
}

function withInlineDetail(detail: string, inline: InlineResult): string {
  const suffix = inlineDetail(inline);
  return suffix === '' ? detail : `${detail}; ${suffix}`;
}

function sourceOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** The declaration condition warning the slot's own role earns, if any. */
function declarationConditionWarning(
  compilation: Compilation,
  path: string,
  node: ExprNode,
  value: unknown,
  scope: string | undefined,
): CompileWarning | undefined {
  const role = path.endsWith('.visibleWhen')
    ? 'visibleWhen'
    : path.endsWith('.requiredWhen')
      ? 'requiredWhen'
      : undefined;
  if (role === undefined) return undefined;
  const analysis = analyzeExpression(compilation.declarations, node, scope);
  if (!analysis.derived || analysis.truth === 'unknown') return undefined;
  const source = sourceOf(value);
  const subject =
    source === undefined ? `this \`${role}\` condition` : `\`${boundedDiagnosticLabel(source)}\``;
  if (role === 'visibleWhen') {
    if (analysis.truth === 'true') {
      return {
        code: 'CONSTANT_COMPARISON',
        path,
        detail: `${subject} is always true, so this field is visible on every record; remove \`visibleWhen\`, or state the branch that should hide it`,
        messageKey: diagnosticDoc('CONSTANT_COMPARISON').messageKey,
        suggestions: [],
      };
    }
    return {
      code: analysis.shape === 'connector' ? 'UNSATISFIABLE_CONDITION' : 'CONSTANT_COMPARISON',
      path,
      detail: `${subject} can never be true, so this field is never visible; correct the bounds, or remove \`visibleWhen\``,
      messageKey: diagnosticDoc(
        analysis.shape === 'connector' ? 'UNSATISFIABLE_CONDITION' : 'CONSTANT_COMPARISON',
      ).messageKey,
      suggestions: [],
    };
  }
  if (analysis.truth === 'true') {
    return {
      code: 'CONSTANT_COMPARISON',
      path,
      detail: `${subject} is always true, so this field is required on every record; replace \`requiredWhen\` with \`required: true\`, or state the branch that should require it`,
      messageKey: diagnosticDoc('CONSTANT_COMPARISON').messageKey,
      suggestions: [],
    };
  }
  return {
    code: analysis.shape === 'connector' ? 'UNSATISFIABLE_CONDITION' : 'CONSTANT_COMPARISON',
    path,
    detail: `${subject} can never be true, so this field is never required; correct the bounds, or remove \`requiredWhen\``,
    messageKey: diagnosticDoc(
      analysis.shape === 'connector' ? 'UNSATISFIABLE_CONDITION' : 'CONSTANT_COMPARISON',
    ).messageKey,
    suggestions: [],
  };
}

/** One expression slot, parsed when it is authored and typed either way. */
export function compileExpressionSlot(
  compilation: Compilation,
  value: unknown,
  path: string,
  scope?: string,
): CompiledSlot | undefined {
  let node: ExprNode;
  let offsets: WeakMap<ExprNode, number> | undefined;
  let powerOperators: WeakSet<ExprNode> | undefined;
  let lengthProperties: WeakSet<ExprNode> | undefined;
  if (typeof value === 'string') {
    try {
      const parsed = parseExpression(value);
      node = parsed.node;
      // The authored offsets are the checker's too, so a warning names the operand's place in
      // the source rather than the start of the expression.
      offsets = parsed.offsets;
      powerOperators = parsed.powerOperators;
      lengthProperties = parsed.lengthProperties;
      compilation.warnings.push(...deprecationWarnings(parsed.deprecations, path));
    } catch (error) {
      if (!(error instanceof ExpressionCompileError)) throw error;
      refuse(
        compilation,
        error.diagnostic.code,
        path,
        refusalDetail(error.diagnostic),
        refusalExtra(error.diagnostic),
      );
      return undefined;
    }
  } else if (isRecord(value)) {
    // The metaschema admits a node whose `kind` names one variant and whose members belong to
    // another, so the document is narrowed here rather than asserted; the checker then proves
    // the language. A node outside the union is an authoring defect, so it is a diagnostic
    // rather than a stack trace.
    try {
      node = exprNodeOf(value, path);
    } catch (error) {
      // Only the boundary's own refusal is a document defect; anything else is a bug in this
      // compiler and must not be reported as an author's mistake.
      if (!(error instanceof MalformedCompiledNode)) throw error;
      refuse(compilation, 'EXPR_PARSE_ERROR', path, error.message);
      return undefined;
    }
  } else {
    return undefined;
  }
  // A `datasetRef` names the table and the version it pins, but not its kind, columns or clock
  // binding, so an expression that reads one is only checkable with the compiled declaration in
  // hand. The declaration has to be the pinned version: the artifact carries the pin, and typing a
  // rule against another version compiles an artifact its own runtime refuses as `STALE_DATA`.
  for (const tableId of datasetTableNames(node)) {
    if (!compilation.declaredTables.has(tableId)) continue;
    if (!compilation.suppliedTables.has(tableId)) {
      refuse(
        compilation,
        'DATASET_DECLARATION_MISSING',
        path,
        `this expression reads table \`${tableId}\`, which the document's \`datasets\` member pins but no compiled declaration describes; pass that declaration with ${DATASET_DECLARATION_CHANNELS}`,
      );
      return undefined;
    }
    const pin = compilation.pinnedVersions.get(tableId);
    const supplied = compilation.suppliedVersions.get(tableId) ?? new Set<number>();
    if (pin === undefined || supplied.has(pin)) continue;
    const versions = [...supplied].sort((left, right) => left - right);
    const stated =
      versions.length === 0
        ? 'no version'
        : `version${versions.length === 1 ? '' : 's'} ${versions.join(', ')}`;
    refuse(
      compilation,
      'DATASET_DECLARATION_MISSING',
      path,
      `this expression reads table \`${tableId}\`, which the document's \`datasets\` member pins to version ${String(pin)}, but the supplied declaration states ${stated}; pass the declaration compiled for that version with ${DATASET_DECLARATION_CHANNELS}`,
    );
    return undefined;
  }
  // A pure computed field is a definition, so the value pass reads what the author wrote there
  // rather than only the field's declared type. Substitution is for analysis: the emitted slot
  // keeps the path the runtime evaluates, and the checker types that emitted tree first so
  // check-time lowerings (`in`-to-`contains`, `.length`-to-`len`) land on the emitted node before
  // the substituted analysis copy is built for the value and lint passes.
  let inlined: InlineResult | undefined;
  try {
    // The budget bounds a compiled expression too: a document arrives in the compiled
    // form as well as the authored one, and the metaschema cannot count nodes or depth.
    checkExpressionBudget(node);
    const emittedFindings: UndecidedFold[] = [];
    const lint: LintFinding[] = [];
    const type = checkExpression(
      compilation.declarations,
      node,
      offsets ?? new WeakMap(),
      {
        // An item-scoped expression may read its row through `$it`, so the binder is decided
        // from the declaration that owns the slot.
        ...(scope === undefined ? {} : { itemFieldId: scope }),
        // A finding is advice about authored source. The compiled form is machine-made, so it
        // is not reported back to the author as something to rewrite.
        ...(offsets === undefined
          ? {}
          : { onUndecidedFold: (finding) => emittedFindings.push(finding) }),
        // The build's own switch reaches every expression slot, authored or compiled, so a
        // pattern cannot enter an artifact through a form that skipped the option.
        allowRegex: compilation.allowRegex,
      },
      powerOperators,
      lengthProperties,
    );
    const resolvedInline = inlineExpression(node, compilation.computed, offsets);
    inlined = resolvedInline;
    const analysisNode = resolvedInline.node;
    checkExpressionBudget(analysisNode);
    let findings: readonly UndecidedFold[] = emittedFindings;
    // Lint and undecided-fold analysis read the substituted tree, where pure computed definitions
    // (such as a non-empty list literal or constant bounds) are visible, while keeping the read
    // site offsets recorded by `inlineExpression`.
    if (offsets !== undefined) {
      const analysisScope = {
        ...(scope === undefined ? {} : { itemFieldId: scope }),
        allowRegex: compilation.allowRegex,
        ...(resolvedInline.inlinedNodes === undefined
          ? {}
          : { inlinedNodes: resolvedInline.inlinedNodes }),
      };
      const analysisOffsets = resolvedInline.offsets ?? offsets;
      if (resolvedInline.uses.length > 0) {
        findings =
          undecidedFolds(compilation.declarations, analysisNode, analysisOffsets, analysisScope) ??
          emittedFindings;
      }
      lintExpression(
        compilation.declarations,
        analysisNode,
        analysisOffsets,
        (finding) => lint.push(finding),
        analysisScope,
      );
    }
    compilation.warnings.push(
      ...undecidedWarnings(findings, path).map((warning) => ({
        ...warning,
        detail: withInlineDetail(warning.detail, resolvedInline),
      })),
    );
    const declaration = declarationConditionWarning(compilation, path, analysisNode, value, scope);
    const slotWarnings = lintWarnings(lint, path).map((warning) => ({
      ...warning,
      detail: withInlineDetail(warning.detail, resolvedInline),
    }));
    compilation.warnings.push(
      ...slotWarnings.filter(
        (warning) => declaration === undefined || warning.path !== declaration.path,
      ),
    );
    if (declaration !== undefined) {
      compilation.warnings.push({
        ...declaration,
        detail: withInlineDetail(declaration.detail, resolvedInline),
      });
    }
    return { node, type, analysisNode };
  } catch (error) {
    if (!(error instanceof ExpressionCompileError)) throw error;
    const provenance = inlined ?? inlineExpression(node, compilation.computed, offsets);
    refuse(
      compilation,
      error.diagnostic.code,
      path,
      withInlineDetail(refusalDetail(error.diagnostic), provenance),
      refusalExtra(error.diagnostic),
    );
    return undefined;
  }
}

/** The declared field one message parameter's direct path names, when it names one. */
function paramFieldOf(
  compilation: Compilation,
  itemFieldId: string | undefined,
  path: string,
): string | undefined {
  if (!path.startsWith('$')) return compilation.declaredFieldPaths.get(path)?.fieldId;
  const [head, ...rest] = path.split('.');
  if (head === undefined || rest.length === 0 || itemFieldId === undefined) return undefined;
  // `$i` is the row's position, not a member: a row key is never an option field.
  if (head !== '$it' && head !== '$prev' && head !== '$next' && head !== '$row') {
    return undefined;
  }
  const itemPath = compilation.declaredPathsById.get(itemFieldId);
  if (itemPath === undefined) return undefined;
  return compilation.declaredFieldPaths.get(`${itemPath}.${rest.join('.')}`)?.fieldId;
}

/** The expression slots one message's arguments bind, and the field each names. */
export interface CompiledMessageBinding {
  readonly nodes: Readonly<Record<string, ExprNode>>;
  readonly paramFields: ReadonlyMap<string, string>;
  /**
   * The names whose expression was refused on its own.
   *
   * The parse is the diagnostic an author must fix; the message check must not then report
   * the same parameter again as "not bound", which would send them looking for a binding
   * defect that does not exist. Absent when every parameter parsed.
   */
  readonly unparsedParams?: ReadonlySet<string>;
}

/**
 * The message arguments one authored parameter block binds, compiled behind the owner's row scope
 * and appended to the owner's expression slots.
 *
 * `member` names the block the author wrote, so a refusal points at the member that holds it: a
 * rule's `params`, or an option's `unavailableParams` (`RULES-7.1.1`).
 */
export function compileParams(
  compilation: Compilation,
  authored: unknown,
  at: string,
  itemScope: string | undefined,
  slots: { path: string; node: ExprNode }[],
  member = 'params',
): CompiledMessageBinding {
  const nodes: Record<string, ExprNode> = {};
  const paramFields = new Map<string, string>();
  const unparsedParams = new Set<string>();
  if (!isRecord(authored)) return { nodes, paramFields };
  for (const [name, node] of Object.entries(authored)) {
    const path = `${at}.${member}.${name}`;
    const compiled = compileExpressionSlot(compilation, node, path, itemScope);
    if (compiled === undefined) {
      unparsedParams.add(name);
      continue;
    }
    nodes[name] = compiled.node;
    if (compiled.node.kind === 'path') {
      const boundField = paramFieldOf(compilation, itemScope, compiled.node.path);
      if (boundField !== undefined) paramFields.set(name, boundField);
    }
    slots.push({ path, node: compiled.node });
  }
  return {
    nodes,
    paramFields,
    ...(unparsedParams.size === 0 ? {} : { unparsedParams }),
  };
}
