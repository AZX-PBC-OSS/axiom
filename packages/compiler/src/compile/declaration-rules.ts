import { asDecimalString, assertNever, isRecord } from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  ExprNode,
  LiteralNode,
  Primitive,
  RuleScope,
} from '@azx-pbc/axiom-runtime';
import type { DeclarationEvidenceMember, DeclaredRuleOrigin } from '../publish/readiness.js';
import type { SchemaDiagnostic } from '../schema/diagnostic.js';
import type { FieldDeclaration } from '../schema/document.js';
import { fieldDeclarations } from '../schema/document.js';
import type { Compilation } from './compilation.js';
import { refuse } from './compilation.js';
import { warnConditionNeverFires } from './condition-warnings.js';
import { listAt, textAt } from '../document-read.js';
import { compileExpressionSlot } from './expression.js';
import { requireBooleanCondition } from './conditions.js';
import { crossCheckExpression } from './cross-checks.js';
import { crossCheckOptionCodes } from './option-codes.js';

/**
 * The declaration members that compile down to the rule an author writes by hand.
 *
 * `required: true`, `requiredWhen`, `visibleWhen`, `minimum`, `maximum`, `minLength` and
 * `maxLength` are declarations of policy, and the rule form stays for a conditional
 * requirement. Compiling both through one emitter is what makes a declared requirement and a
 * hand-written rule one behaviour rather than two: the artifact carries the same rule, the
 * report hashes it the same way, and the runtime has no second path to read.
 *
 * The synthesized ids are deterministic — `r_<fieldId>_required`, `r_<fieldId>_visible`,
 * `r_<fieldId>_minimum`, `r_<fieldId>_maximum`, `r_<fieldId>_min_length`,
 * `r_<fieldId>_max_length` — so an author can name a required rule in `rule_ok(...)` and a test
 * can compare a declared document with the hand-written one. Each declaration may carry its
 * evidence in the sibling `<member>TestCases`, and the emitter copies that list onto the rule
 * verbatim: the artifact keeps one evidence place, and a declaration's evidence hashes and reads
 * exactly as the same cases on a hand-written rule (`RULES-3.1.1`).
 */
export interface DeclarationRuleResult {
  readonly rules: readonly CompiledRule[];
  readonly diagnostics: readonly SchemaDiagnostic[];
  /** Where each synthesized rule came from, so a publish gap can name the declaration. */
  readonly origins: readonly DeclaredRuleOrigin[];
}

function requiredRuleId(fieldId: string): string {
  return `r_${fieldId}_required`;
}

function visibleRuleId(fieldId: string): string {
  return `r_${fieldId}_visible`;
}

function minimumRuleId(fieldId: string): string {
  return `r_${fieldId}_minimum`;
}

function maximumRuleId(fieldId: string): string {
  return `r_${fieldId}_maximum`;
}

function minLengthRuleId(fieldId: string): string {
  return `r_${fieldId}_min_length`;
}

function maxLengthRuleId(fieldId: string): string {
  return `r_${fieldId}_max_length`;
}

/** The members every binding shares, whatever kind of rule it compiles to. */
interface DeclarationBindingBase {
  /** The sibling member that carries this rule's evidence on the field declaration. */
  readonly evidenceMember: DeclarationEvidenceMember;
  readonly ruleId: (fieldId: string) => string;
  /** Whether the field states this declaration, so the member compiles to a rule at all. */
  readonly states: (field: Record<string, unknown>) => boolean;
}

/** A declaration member that compiles to a rule, tagged by the kind of rule it states. */
type DeclarationBinding =
  | (DeclarationBindingBase & {
      readonly kind: 'required';
      readonly member: 'required' | 'requiredWhen';
    })
  | (DeclarationBindingBase & {
      readonly kind: 'visible';
      readonly member: 'visibleWhen';
    })
  | (DeclarationBindingBase & {
      readonly kind: 'validate';
      readonly member: 'minimum' | 'maximum' | 'minLength' | 'maxLength';
    });

/**
 * The one table of declaration members that compile to a rule.
 *
 * Emission, the origin walk a builder command uses, and the evidence member each rule carries all
 * read this list: a member added to one copy and not another is how a generated rule becomes
 * unaddressable, and one table cannot disagree with itself. `required` and `requiredWhen` share
 * one id, so exactly one of them states it — the metaschema refuses a field that states both.
 */
const DECLARATION_BINDINGS: readonly DeclarationBinding[] = [
  {
    kind: 'required',
    member: 'required',
    evidenceMember: 'requiredTestCases',
    ruleId: requiredRuleId,
    states: (field) => field['required'] === true && field['requiredWhen'] === undefined,
  },
  {
    kind: 'required',
    member: 'requiredWhen',
    evidenceMember: 'requiredTestCases',
    ruleId: requiredRuleId,
    states: (field) => field['requiredWhen'] !== undefined,
  },
  {
    kind: 'visible',
    member: 'visibleWhen',
    evidenceMember: 'visibleWhenTestCases',
    ruleId: visibleRuleId,
    states: (field) => field['visibleWhen'] !== undefined,
  },
  {
    kind: 'validate',
    member: 'minimum',
    evidenceMember: 'minimumTestCases',
    ruleId: minimumRuleId,
    states: (field) => field['minimum'] !== undefined,
  },
  {
    kind: 'validate',
    member: 'maximum',
    evidenceMember: 'maximumTestCases',
    ruleId: maximumRuleId,
    states: (field) => field['maximum'] !== undefined,
  },
  {
    kind: 'validate',
    member: 'minLength',
    evidenceMember: 'minLengthTestCases',
    ruleId: minLengthRuleId,
    states: (field) => field['minLength'] !== undefined,
  },
  {
    kind: 'validate',
    member: 'maxLength',
    evidenceMember: 'maxLengthTestCases',
    ruleId: maxLengthRuleId,
    states: (field) => field['maxLength'] !== undefined,
  },
];

/** The evidence a declaration carries for one of its rules, as the artifact spells it. */
function declaredEvidence(
  field: Record<string, unknown>,
  evidenceMember: DeclarationEvidenceMember,
): readonly unknown[] | undefined {
  const value = field[evidenceMember];
  return Array.isArray(value) ? value : undefined;
}

/**
 * Every rule a document's field declarations compile to, with the declaration each came from.
 *
 * This is the same walk the compile performs, without the compile: a builder command that must
 * address a generated rule — `addRuleTestCase` — asks this rather than re-deriving the id scheme,
 * so the store cannot invent a rule the compiler does not emit.
 */
export function declaredRuleOrigins(
  document: Record<string, unknown>,
): readonly DeclaredRuleOrigin[] {
  const origins: DeclaredRuleOrigin[] = [];
  for (const declaration of fieldDeclarations(document).values()) {
    const fieldId = textAt(declaration.field, 'fieldId');
    if (fieldId === undefined) continue;
    for (const binding of DECLARATION_BINDINGS) {
      if (!binding.states(declaration.field)) continue;
      origins.push({
        ruleId: binding.ruleId(fieldId),
        path: declaration.path,
        fieldId,
        member: binding.member,
        evidenceMember: binding.evidenceMember,
      });
    }
  }
  return origins;
}

/** Whether a declaration is a direct member of the row of its enclosing array. */
function itemScopeOf(declaration: FieldDeclaration): boolean {
  return (
    declaration.rowArray !== undefined &&
    declaration.ancestors[declaration.ancestors.length - 1] === declaration.rowArray
  );
}

/** The dotted value path of a field that is not inside an array. */
function fieldPath(declaration: FieldDeclaration): string {
  return [...declaration.ancestors, textAt(declaration.field, 'fieldId') ?? ''].join('.');
}

/** The path node a declaration reads: the field itself, or one row's member under `$it`. */
function pathNode(declaration: FieldDeclaration, itemScope: boolean): ExprNode {
  const fieldId = textAt(declaration.field, 'fieldId') ?? '';
  return { kind: 'path', path: itemScope ? `$it.${fieldId}` : fieldPath(declaration) };
}

/** The empty string a length check reads in place of an absent value. */
const EMPTY_STRING: LiteralNode = { kind: 'literal', domain: 'string', value: '' };

/** The explicit `null` an absence guard excuses beside a genuinely missing member. */
const NULL_VALUE: LiteralNode = { kind: 'literal', domain: 'null', value: null };

/** The literal one bound spells in the field's own domain. */
function boundLiteral(field: Record<string, unknown>, value: unknown): LiteralNode {
  const primitive = textAt(field, 'primitive') as Primitive | undefined;
  switch (primitive) {
    case 'integer':
      return { kind: 'literal', domain: 'integer', value: value as number };
    case 'decimal':
      return { kind: 'literal', domain: 'decimal', value: asDecimalString(String(value)) };
    case 'quantity':
      return { kind: 'literal', domain: 'decimal', value: asDecimalString(String(value)) };
    case 'money': {
      const currency = textAt(field, 'currency') ?? '';
      const scale = field['scale'];
      if (typeof scale !== 'number') {
        throw new Error('a money field lost the scale its bound needs');
      }
      return { kind: 'literal', domain: 'money', value: { minor: String(value), currency, scale } };
    }
    case 'date':
      return { kind: 'literal', domain: 'date', value: String(value) };
    case 'instant':
      return { kind: 'literal', domain: 'instant', value: String(value) };
    case 'time':
      return { kind: 'literal', domain: 'time', value: String(value) };
    default:
      throw new Error(`a ${String(primitive)} field declares a bound it cannot spell`);
  }
}

/** The value a bound reads: the field, or a quantity's `value` member. */
function boundSubject(declaration: FieldDeclaration, itemScope: boolean): ExprNode {
  const node = pathNode(declaration, itemScope);
  if (textAt(declaration.field, 'primitive') !== 'quantity') return node;
  if (node.kind !== 'path') throw new Error('a quantity field path is not a path node');
  return { kind: 'path', path: `${node.path}.value` };
}

/**
 * The presence question that lets an absent or cleared value pass a comparison bound,
 * `RULES-2.1.5`.
 *
 * A numeric, money, date or instant value has content whenever it exists, so `empty(p)` is true
 * exactly for absence and `null` there; `0` is not empty (`EXPR-7.2.3`). The length guard cannot
 * use it, because `empty("")` is true and would let blank text pass.
 */
function emptyGuard(declaration: FieldDeclaration, itemScope: boolean): ExprNode {
  return { kind: 'call', op: 'empty', args: [pathNode(declaration, itemScope)] };
}

/**
 * The absence question that lets a missing or cleared value pass a length bound.
 *
 * The guard is `absent(p) or p == null`, never `empty(p)`: `empty("")` is true (`EXPR-7.2.3`), so
 * an emptiness guard would let the blank text `minLength: 1` exists to refuse pass the bound.
 */
function absenceGuard(
  declaration: FieldDeclaration,
  itemScope: boolean,
): readonly [ExprNode, ExprNode] {
  const path = pathNode(declaration, itemScope);
  return [
    { kind: 'call', op: 'absent', args: [path] },
    { kind: 'compare', op: '==', args: [path, NULL_VALUE] },
  ];
}

/**
 * The guarded compare node one inclusive bound states.
 *
 * `empty(f) or f >= bound` is the rule an author means by "if given, at least …". An absent or
 * explicitly cleared value passes the bound so presence stays `required`'s question alone
 * (`RULES-2.1.5`); an unguarded compare answered `UNKNOWN` on absence, which made an optional
 * validated field unsubmittable and raised a message asserting a violation nothing had checked.
 *
 * A quantity bound guards the field itself and bounds the amount, `q.value`: the unit is the
 * field's own and the bound states one decimal for every unit the field admits.
 */
function boundComparison(
  declaration: FieldDeclaration,
  op: '>=' | '<=',
  value: unknown,
  itemScope: boolean,
): ExprNode {
  return {
    kind: 'or',
    args: [
      emptyGuard(declaration, itemScope),
      {
        kind: 'compare',
        op,
        args: [boundSubject(declaration, itemScope), boundLiteral(declaration.field, value)],
      },
    ],
  };
}

/**
 * The guarded length comparison, `MODEL-2.1.19`.
 *
 * `absent(f) or f == null or len(f ?? "") >= n` is the rule a business author means by "if given,
 * at least n characters": an absent or explicitly cleared value passes the bound, and `required`
 * is the one declaration that makes a value mandatory. The coalesce keeps a present-but-null
 * reading the empty string, so the length arm never goes undecided on a value the bound already
 * admitted.
 */
function lengthComparison(
  declaration: FieldDeclaration,
  op: '>=' | '<=',
  length: number,
  itemScope: boolean,
): ExprNode {
  return {
    kind: 'or',
    args: [
      ...absenceGuard(declaration, itemScope),
      {
        kind: 'compare',
        op,
        args: [
          {
            kind: 'call',
            op: 'len',
            args: [
              {
                kind: 'coalesce',
                args: [pathNode(declaration, itemScope), EMPTY_STRING],
              },
            ],
          },
          { kind: 'literal', domain: 'integer', value: length },
        ],
      },
    ],
  };
}

/** The identity every generated rule shares with the hand-written rule of the same id. */
interface EmissionShape {
  readonly ruleId: string;
  readonly scope: RuleScope;
  readonly ownerId: string | undefined;
  readonly target: string | undefined;
  readonly itemScope: boolean;
  readonly itemFieldId: string | undefined;
}

/** Every path one expression reads, at any depth, with comprehension binders included. */
function expressionReads(node: ExprNode, into: Set<string>): void {
  switch (node.kind) {
    case 'path':
      into.add(node.path);
      return;
    case 'literal':
      return;
    case 'list':
      for (const item of node.items) expressionReads(item, into);
      return;
    case 'comprehension':
      expressionReads(node.source, into);
      if (node.valueExpr !== undefined) expressionReads(node.valueExpr, into);
      if (node.predicate !== undefined) expressionReads(node.predicate, into);
      return;
    default:
      for (const arg of node.args) expressionReads(arg, into);
  }
}

/**
 * Refuse a `requiredWhen` whose condition reads the field it makes required, at the
 * declaration the author wrote.
 *
 * The written form is refused by `crossCheckItemTargets` (`RULES-5.1.3`); the declared form
 * compiles to the same `required` rule, so it must meet the same refusal. A condition that
 * reads its target only ever holds once the value already exists, which is not a requirement at
 * all. An item member reads its own row through `$it`, and a bare `$it` names the whole row.
 */
function refuseRequiredWhenSelfRead(
  compilation: Compilation,
  declaration: FieldDeclaration,
  expr: ExprNode,
  itemScope: boolean,
): boolean {
  const fieldId = textAt(declaration.field, 'fieldId') ?? '';
  const target = itemScope ? `$it.${fieldId}` : fieldPath(declaration);
  const reads = new Set<string>();
  expressionReads(expr, reads);
  const selfRead = itemScope ? reads.has(target) || reads.has('$it') : reads.has(target);
  if (!selfRead) return false;
  refuse(
    compilation,
    'CYCLE_DETECTED',
    `${declaration.path}.requiredWhen`,
    `field \`${fieldId}\` declares \`requiredWhen\` under a condition that reads \`${target}\`; a \`required\` rule's condition decides whether the field is required, and the engine decides presence itself, so a condition reading the field can never make it required; state the condition on sibling fields, or use \`required: true\``,
  );
  return true;
}

/**
 * The rule one declaration compiles to, or `undefined` when its expression was refused.
 *
 * A refusal is already reported at the declaration; the caller emits nothing, exactly as the
 * hand-written rule path does. The members are built in the order `compileRule` builds them, so a
 * declaration with evidence and the hand-written rule with the same cases are one artifact byte for
 * byte; the artifact writer preserves member order, and a canonical hash would hide the drift a
 * reader diffing two `.artifact.json` files sees.
 */
function ruleOfDeclaration(
  compilation: Compilation,
  declaration: FieldDeclaration,
  raw: Record<string, unknown>,
  binding: DeclarationBinding,
  shape: EmissionShape,
): CompiledRule | undefined {
  const evidence = declaredEvidence(declaration.field, binding.evidenceMember);
  const withEvidence = evidence === undefined ? {} : { testCases: evidence };
  const addressed = {
    ...(shape.ownerId === undefined ? {} : { fieldId: shape.ownerId }),
    ...(shape.target === undefined ? {} : { targetFieldId: shape.target }),
  };
  switch (binding.kind) {
    case 'required': {
      if (binding.member === 'requiredWhen') {
        const condition = compileExpressionSlot(
          compilation,
          raw['requiredWhen'],
          `${declaration.path}.requiredWhen`,
          shape.itemFieldId,
        );
        if (condition === undefined) return undefined;
        crossCheckOptionCodes(
          compilation,
          `${declaration.path}.requiredWhen`,
          condition.node,
          shape.itemFieldId,
        );
        crossCheckExpression(
          compilation,
          `${declaration.path}.requiredWhen`,
          condition.node,
          undefined,
          compilation.layoutTargets,
        );
        requireBooleanCondition(
          compilation,
          condition,
          `${declaration.path}.requiredWhen`,
          'a requiredWhen declaration',
        );
        warnConditionNeverFires(
          compilation,
          `${declaration.path}.requiredWhen`,
          condition.node,
          'this `requiredWhen` declaration',
        );
        if (refuseRequiredWhenSelfRead(compilation, declaration, condition.node, shape.itemScope)) {
          return undefined;
        }
        const messageKey = textAt(raw, 'requiredMessageKey');
        return {
          ruleId: shape.ruleId,
          kind: 'required',
          scope: shape.scope,
          evaluateOn: 'client',
          expr: condition.node,
          ...addressed,
          ...(messageKey === undefined ? {} : { messageKey }),
          ...withEvidence,
        };
      }
      const messageKey = textAt(raw, 'requiredMessageKey');
      return {
        ruleId: shape.ruleId,
        kind: 'required',
        scope: shape.scope,
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        ...addressed,
        ...(messageKey === undefined ? {} : { messageKey }),
        ...withEvidence,
      };
    }
    case 'visible': {
      const condition = compileExpressionSlot(
        compilation,
        raw['visibleWhen'],
        `${declaration.path}.visibleWhen`,
        shape.itemFieldId,
      );
      if (condition === undefined) return undefined;
      crossCheckOptionCodes(
        compilation,
        `${declaration.path}.visibleWhen`,
        condition.node,
        shape.itemFieldId,
      );
      crossCheckExpression(
        compilation,
        `${declaration.path}.visibleWhen`,
        condition.node,
        undefined,
        compilation.layoutTargets,
      );
      requireBooleanCondition(
        compilation,
        condition,
        `${declaration.path}.visibleWhen`,
        'a visibleWhen declaration',
      );
      warnConditionNeverFires(
        compilation,
        `${declaration.path}.visibleWhen`,
        condition.analysisNode,
        'this `visibleWhen` declaration',
      );
      return {
        ruleId: shape.ruleId,
        kind: 'visible',
        scope: shape.scope,
        evaluateOn: 'client',
        expr: condition.node,
        ...addressed,
        ...withEvidence,
      };
    }
    case 'validate': {
      const bound = (messageKey: string, expr: ExprNode): CompiledRule => ({
        ruleId: shape.ruleId,
        kind: 'validate',
        scope: shape.scope,
        evaluateOn: 'client',
        expr,
        severity: 'block',
        ...addressed,
        messageKey,
        ...withEvidence,
      });
      switch (binding.member) {
        case 'minimum':
          return bound(
            textAt(raw, 'minimumMessageKey') ?? '',
            boundComparison(declaration, '>=', raw['minimum'], shape.itemScope),
          );
        case 'maximum':
          return bound(
            textAt(raw, 'maximumMessageKey') ?? '',
            boundComparison(declaration, '<=', raw['maximum'], shape.itemScope),
          );
        case 'minLength':
          return bound(
            textAt(raw, 'minLengthMessageKey') ?? '',
            lengthComparison(declaration, '>=', raw['minLength'] as number, shape.itemScope),
          );
        case 'maxLength':
          return bound(
            textAt(raw, 'maxLengthMessageKey') ?? '',
            lengthComparison(declaration, '<=', raw['maxLength'] as number, shape.itemScope),
          );
        default:
          return assertNever(binding);
      }
    }
    default:
      return assertNever(binding);
  }
}

/**
 * Every rule a document's field declarations compile to, in declaration order, plus the
 * refusals that compiling them adds.
 *
 * The metaschema has already refused the shapes that cannot arrive here, so a throw would be
 * a compiler defect; the diagnostics here cover the relations it cannot state — two
 * declarations generating one rule id as a rule the author wrote, or as each other, which would
 * make one of them invisible to `rule_ok` and one of them ambiguous in the report.
 */
export function declarationRules(
  compilation: Compilation,
  document: Record<string, unknown>,
): DeclarationRuleResult {
  const diagnostics: SchemaDiagnostic[] = [];
  const rules: CompiledRule[] = [];
  const origins: DeclaredRuleOrigin[] = [];
  const declared = fieldDeclarations(document);
  const generated = new Set<string>();

  const emit = (
    declaration: FieldDeclaration,
    binding: DeclarationBinding,
    rule: CompiledRule,
  ): void => {
    if (compilation.ruleIds.has(rule.ruleId) || generated.has(rule.ruleId)) {
      diagnostics.push({
        code: 'SCHEMA_INVALID',
        path: `${declaration.path}.${binding.member}`,
        detail: `field \`${textAt(declaration.field, 'fieldId') ?? '$'}\` declares \`${binding.member}\`, which compiles to rule \`${rule.ruleId}\`, and this schema already declares that rule id; rename the written rule, because one id must name one rule`,
      });
      return;
    }
    generated.add(rule.ruleId);
    rules.push(rule);
    origins.push({
      ruleId: rule.ruleId,
      path: declaration.path,
      fieldId: textAt(declaration.field, 'fieldId') ?? '',
      member: binding.member,
      evidenceMember: binding.evidenceMember,
    });
  };

  const visit = (fields: readonly unknown[], arrayId?: string): void => {
    for (const raw of fields) {
      if (!isRecord(raw)) continue;
      const fieldId = textAt(raw, 'fieldId');
      if (fieldId === undefined) continue;
      const declaration = declared.get(fieldId);
      if (declaration === undefined) continue;
      // A member of a record inside a row is not a direct member, so an item rule cannot name
      // it; the declaration check refused it already and this walk leaves it out.
      const itemScope = itemScopeOf(declaration);
      const scope = itemScope ? ('item' as const) : ('field' as const);
      const ownerId = itemScope ? (arrayId ?? declaration.rowArray) : fieldId;
      const target = itemScope ? fieldId : undefined;
      const itemFieldId = itemScope ? ownerId : undefined;

      for (const binding of DECLARATION_BINDINGS) {
        if (!binding.states(raw)) continue;
        // A row member's `visibleWhen` would compile to an item-scoped `visible` rule, which
        // `RULES-1.1.10` forbids: visibility is decided for a declaration, never one row, and
        // the runtime indexes it by field. Under `onHide: "exclude"` the value the author
        // withheld from a row would still travel, so the declaration is refused where the
        // author wrote it rather than shipped as an inert rule.
        if (binding.kind === 'visible' && itemScope) {
          diagnostics.push({
            code: 'INVALID_RULE_SCOPE',
            path: `${declaration.path}.visibleWhen`,
            detail: `field \`${fieldId}\` is a direct member of array \`${String(ownerId)}\`, so \`visibleWhen\` would compile to an item-scoped \`visible\` rule the runtime cannot apply per row; state the condition on the array's own declaration, or express the per-row hide as an item-scoped \`validate\``,
          });
          continue;
        }
        const rule = ruleOfDeclaration(compilation, declaration, raw, binding, {
          ruleId: binding.ruleId(fieldId),
          scope,
          ownerId,
          target,
          itemScope,
          itemFieldId,
        });
        if (rule === undefined) continue;
        emit(declaration, binding, rule);
      }

      visit(listAt(raw, 'fields'), textAt(raw, 'primitive') === 'array' ? fieldId : arrayId);
    }
  };
  visit(listAt(document, 'fields'));

  return { rules, diagnostics, origins };
}

/**
 * Refuse a declaration that has no message key where the compiled rule requires one.
 *
 * The metaschema states the message keys as dependent-required, so this cannot arrive from a
 * validated document; the check exists because the emitter must not mint a `validate` rule
 * whose `messageKey` is the empty string, which the runtime would refuse at evaluation time.
 */
export function checkDeclaredMessages(
  compilation: Compilation,
  document: Record<string, unknown>,
): void {
  for (const declaration of fieldDeclarations(document).values()) {
    const field = declaration.field;
    const fieldId = textAt(field, 'fieldId') ?? '';
    for (const [member, keyMember, ruleId] of [
      ['minimum', 'minimumMessageKey', minimumRuleId(fieldId)],
      ['maximum', 'maximumMessageKey', maximumRuleId(fieldId)],
      ['minLength', 'minLengthMessageKey', minLengthRuleId(fieldId)],
      ['maxLength', 'maxLengthMessageKey', maxLengthRuleId(fieldId)],
    ] as const) {
      if (field[member] === undefined) continue;
      if (typeof field[keyMember] === 'string') continue;
      refuse(
        compilation,
        'SCHEMA_INVALID',
        `${declaration.path}.${keyMember}`,
        `\`${member}\` compiles to validate rule \`${ruleId}\`, which must name the sentence it raises; declare \`${keyMember}\` with a key in \`messages\``,
      );
    }
  }
}
