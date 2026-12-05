import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compile, parseExpr } from '@azx-pbc/axiom-compiler';
import { BUILTIN_OPERATORS, COMPARISON_OPERATORS, artifactBehaviour } from '@azx-pbc/axiom-runtime';
import type { PathNode } from '@azx-pbc/axiom-runtime';
import {
  DATE_SPANS,
  FORMAT_CHECKS,
  MAX_VISUAL_NESTING,
  ORDERED_COMPARISONS,
  PRESENCE_CHECKS,
  TEXT_MATCH_OPERATORS,
  createAuthoringStore,
  documentIndex,
  emitVisual,
  parseVisual,
  projectRule,
  representVisual,
  serializeDocument,
  toVisual,
  visualSource,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  AuthoringField,
  AuthoringRule,
  ScalarVisualValue,
  VisualExpr,
} from '@azx-pbc/axiom-builder';
import { ADVANCED_DOCUMENT, ADVANCED_EXPRESSIONS, corpusRules } from './corpus.js';
import { cleanMeasureStore, commitTranslations, emptyFourLocale } from './fixtures.js';

/**
 * The visual projection's contract: the five leaf families and the three connectives are read
 * back exactly, nothing is normalised, a rule outside the vocabulary opens as the source it was
 * written as, and the store's visual door stores the printer's bytes and nothing else.
 *
 * Two properties carry the law: one generates visual expressions and proves
 * `project(emit(visual)) === visual` and `parse(print(emit(visual))) === emit(visual)`, the other
 * runs the same law from the AST side over the corpus's real rules. Neither assertion compares
 * text where it can compare a tree.
 */

/** The declarations every generated visual names, so a projection always resolves its paths. */
const FIXTURE_FIELDS: readonly AuthoringField[] = [
  { fieldId: 'f_int', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_other_int', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_str', primitive: 'string', control: 'text' },
  { fieldId: 'f_date', primitive: 'date', control: 'date' },
  {
    fieldId: 'f_arr',
    primitive: 'array',
    items: { primitive: 'string' },
    rowKey: { mode: 'assigned' },
  },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_code' },
    fields: [
      { fieldId: 'f_code', primitive: 'string', control: 'text' },
      { fieldId: 'f_value', primitive: 'integer', control: 'integer' },
    ],
  },
  {
    fieldId: 'f_panel',
    primitive: 'record',
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  },
];

const FIXTURE_DOCUMENT: AuthoringDocument = {
  schemaId: 'visual_fixture_form',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: FIXTURE_FIELDS,
  layout: [],
  messages: {},
};

const INDEX = documentIndex(FIXTURE_DOCUMENT);

/** The declared paths one generated form may name, split by what the form's own check accepts. */
const ANY_PATHS = [
  'f_int',
  'f_other_int',
  'f_str',
  'f_date',
  'f_arr',
  'f_rows',
  'f_panel.f_note',
  'context.record_date',
];
const ITEM_PATHS = [
  'f_int',
  'f_str',
  'f_panel.f_note',
  'context.record_date',
  '$it.f_code',
  '$it.f_value',
];
const STRING_PATHS = ['f_str', 'f_panel.f_note'];
const DATE_PATHS = ['f_date', 'context.record_date'];
const INTEGER_PATHS = ['f_int', 'f_other_int', 'context.schema_version'];
const ARRAY_PATHS = ['f_arr', 'f_rows'];

/** The canonical literals a generated form may compare against, by the domain it states. */
const LITERALS: readonly ScalarVisualValue[] = [
  { kind: 'literal', domain: 'integer', value: 3 },
  { kind: 'literal', domain: 'integer', value: 0 },
  { kind: 'literal', domain: 'decimal', value: '1.5' },
  { kind: 'literal', domain: 'string', value: 'abc' },
  { kind: 'literal', domain: 'string', value: '' },
  { kind: 'literal', domain: 'boolean', value: true },
  { kind: 'literal', domain: 'null', value: null },
  { kind: 'literal', domain: 'date', value: '2026-11-21' },
  { kind: 'literal', domain: 'money', value: { minor: '100', currency: 'AUD', scale: 2 } },
];

const STRING_LITERALS = LITERALS.filter(
  (literal) => literal.kind === 'literal' && literal.domain === 'string',
);
const DATE_LITERALS = LITERALS.filter(
  (literal) => literal.kind === 'literal' && literal.domain === 'date',
);
const INTEGER_LITERALS = LITERALS.filter(
  (literal) => literal.kind === 'literal' && literal.domain === 'integer',
);

/**
 * A generator for visual expressions of one scope.
 *
 * Each form is generated from the operands its own projection check accepts — an integer for a
 * count's bound, dates for a window, a string for a format check — so a failure is the projection's
 * and not the generator's. The recursion is depth-bounded, which is what keeps a generated tree
 * inside the expression budget the printer enforces.
 */
function visualArbitrary(itemScoped: boolean): fc.Arbitrary<VisualExpr> {
  const anyPath = itemScoped ? ITEM_PATHS : ANY_PATHS;
  const scalar = fc.oneof(fc.constantFrom(...LITERALS), pathArbitrary(anyPath));
  const integerOperand = fc.oneof(
    fc.constantFrom(...INTEGER_LITERALS),
    pathArbitrary(INTEGER_PATHS),
  );
  const dateOperand = fc.oneof(fc.constantFrom(...DATE_LITERALS), pathArbitrary(DATE_PATHS));
  const stringOperand = fc.oneof(fc.constantFrom(...STRING_LITERALS), pathArbitrary(STRING_PATHS));
  const leaf = fc.oneof(
    fc.record({
      kind: fc.constant('comparison' as const),
      op: fc.constantFrom('==', '!=', '<', '<=', '>', '>=' as const),
      left: scalar,
      right: scalar,
    }),
    fc.record({
      kind: fc.constant('membership' as const),
      left: scalar,
      candidates: fc.record({
        kind: fc.constant('list' as const),
        items: fc.array(scalar, { maxLength: 3 }),
      }),
    }),
    fc.record({
      kind: fc.constant('text_match' as const),
      op: fc.constantFrom('contains', 'starts_with', 'ends_with', 'ascii_match' as const),
      subject: scalar,
      text: scalar,
    }),
    fc.record({
      kind: fc.constant('check' as const),
      check: fc.constantFrom('empty', 'present', 'absent' as const),
      path: pathArbitrary(anyPath),
    }),
    fc.record({
      kind: fc.constant('format_check' as const),
      check: fc.constantFrom('is_email', 'is_phone', 'is_url' as const),
      value: stringOperand,
    }),
    fc.record({
      kind: fc.constant('unique_value' as const),
      array: pathArbitrary(ARRAY_PATHS),
    }),
    fc.record({
      kind: fc.constant('unique_member' as const),
      array: fc.constant({ kind: 'path' as const, path: 'f_rows' }),
      member: fc.constantFrom(
        { kind: 'path' as const, path: 'f_code' },
        { kind: 'path' as const, path: 'f_value' },
      ),
    }),
    fc.record({
      kind: fc.constant('count' as const),
      path: pathArbitrary(anyPath),
      op: fc.constantFrom('==', '!=', '<', '<=', '>', '>=' as const),
      count: integerOperand,
    }),
    fc.record({
      kind: fc.constant('date_window' as const),
      span: fc.constantFrom('days_between', 'months_between' as const),
      op: fc.constantFrom('==', '!=', '<', '<=', '>', '>=' as const),
      from: dateOperand,
      to: dateOperand,
      amount: integerOperand,
    }),
    fc.record({
      kind: fc.constant('capability' as const),
      cap: fc.constantFrom('reviewer', 'approver', 'seed'),
    }),
  );
  return fc.letrec<{ expression: VisualExpr }>((tie) => ({
    expression: fc.oneof(
      { depthSize: 'small' },
      leaf,
      fc.record({
        kind: fc.constant('not' as const),
        operand: tie('expression'),
      }),
      fc.record({
        kind: fc.constantFrom('and' as const, 'or' as const),
        args: fc
          .tuple(tie('expression'), tie('expression'), tie('expression'))
          .map(([first, second, third]) => [first, second, third] as const),
      }),
    ),
  })).expression;
}

function pathArbitrary(paths: readonly string[]): fc.Arbitrary<PathNode> {
  return fc.constantFrom(...paths).map((path) => ({ kind: 'path' as const, path }));
}

/** The printer's source for a visual, or a thrown failure naming the tree it refused. */
function sourceOf(visual: VisualExpr): string {
  const printed = visualSource(visual);
  if (!printed.ok) {
    throw new Error(`the printer refused a generated tree: ${printed.reason}: ${printed.detail}`);
  }
  return printed.source;
}

describe('visual projection properties', () => {
  it.each([
    ['a document-scoped rule', undefined],
    ['an item-scoped rule', 'f_rows'],
  ])('round-trips every generated form of %s', (_label, itemFieldId) => {
    fc.assert(
      fc.property(visualArbitrary(itemFieldId !== undefined), (visual) => {
        const emitted = emitVisual(visual);

        const projected = toVisual(emitted, INDEX, itemFieldId);
        expect(projected).toEqual(visual);
        if (projected !== undefined) expect(emitVisual(projected)).toEqual(emitted);
        const reparsed = parseExpr(sourceOf(visual));
        expect(reparsed.ok ? reparsed.node : undefined).toEqual(emitted);
        expect(representVisual(visual, INDEX, itemFieldId).ok).toBe(true);
        // The boundary reader narrows the same shape a host's form state hands the store.
        const transferred: unknown = JSON.parse(JSON.stringify(visual));
        expect(parseVisual(transferred)).toEqual({ ok: true, visual });
      }),
      { numRuns: 200 },
    );
  });

  it('projects every rule of the capability corpus back to its own tree', () => {
    const failures: string[] = [];
    for (const { name, document, rule } of corpusRules()) {
      const projected = projectRule(rule, documentIndex(document));
      if (projected.mode !== 'visual') continue;
      const parsed = parseExpr(rule.expr);
      if (!parsed.ok) {
        failures.push(`${name}/${rule.ruleId}: the corpus rule does not parse`);
        continue;
      }
      expect(emitVisual(projected.visual)).toEqual(parsed.node);
      if (!visualSource(projected.visual).ok) {
        failures.push(`${name}/${rule.ruleId}: the printer refused the emitted tree`);
      }
    }
    expect(failures).toEqual([]);
  });
});

/**
 * The five leaf families and the connectives, written as source.
 *
 * The expectation is the parsed tree itself, so a projection that flattened, reordered or rewrote
 * anything fails on structure rather than on spelling.
 */
describe('visual forms, one case per family', () => {
  const PROJECTED = documentIndex({
    ...FIXTURE_DOCUMENT,
    context: { roots: [{ path: 'account_tier', primitive: 'string' }] },
  });

  it.each([
    ['a comparison over a declared field', 'f_int > 3'],
    ['a comparison over a record member', 'f_panel.f_note == "x"'],
    ['a comparison over a context root', 'context.account_tier == "gold"'],
    ['a list membership', 'f_str in ["a", "b"]'],
    ['a text match', 'starts_with(f_str, "a")'],
    ['a presence check', 'absent(f_str)'],
    ['a format check', 'is_phone(f_str)'],
    ['the one-argument uniqueness test', 'is_unique(f_arr)'],
    ['the two-argument uniqueness test', 'is_unique(f_rows, f_code)'],
    ['a count against a whole number', 'len(f_arr) >= 2'],
    ['a signed date window', 'days_between(f_date, context.record_date) <= 3'],
    ['a capability flag', 'has_cap("reviewer")'],
    ['nested negations, kept nested', 'not (not (f_int == 1))'],
    [
      'mixed connectives, kept in their own nesting',
      '(f_int == 1 or f_str == "a") and f_str != "b"',
    ],
  ])('projects %s exactly', (_label, source) => {
    const parsed = parseExpr(source);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const rule: AuthoringRule = {
      ruleId: 'r_case',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_int',
      evaluateOn: 'client',
      expr: source,
    };

    const projected = projectRule(rule, PROJECTED);

    expect(projected.mode).toBe('visual');
    if (projected.mode !== 'visual') return;
    expect(emitVisual(projected.visual)).toEqual(parsed.node);
    const reprinted = parseExpr(sourceOf(projected.visual));
    expect(reprinted.ok ? reprinted.node : undefined).toEqual(parsed.node);
  });

  it('reads a member of a declared record field named `context` as a field path', () => {
    // `context` is a legal field id, not an Expr v1 reserved word. The runtime resolves a
    // declared root first and this record field otherwise; projection and storage must not
    // send the field's own member to the advanced fallback.
    const withContextRecord = documentIndex({
      ...FIXTURE_DOCUMENT,
      fields: [
        ...FIXTURE_FIELDS,
        {
          fieldId: 'context',
          primitive: 'record',
          fields: [{ fieldId: 'f_region', primitive: 'string', control: 'text' }],
        },
      ],
    });
    const visual: VisualExpr = {
      kind: 'comparison',
      op: '==',
      left: { kind: 'path', path: 'context.f_region' },
      right: { kind: 'literal', domain: 'string', value: 'METRO' },
    };
    const rule: AuthoringRule = {
      ruleId: 'r_region',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      expr: 'context.f_region == "METRO"',
    };

    expect(projectRule(rule, withContextRecord)).toEqual({ mode: 'visual', visual });
    expect(representVisual(visual, withContextRecord, undefined)).toEqual({
      ok: true,
      source: rule.expr,
    });
  });

  it('keeps a shared `fieldIds` rule as one rule with one rule id', () => {
    const rule: AuthoringRule = {
      ruleId: 'r_shared',
      kind: 'visible',
      scope: 'record',
      fieldIds: ['f_int', 'f_str'],
      evaluateOn: 'client',
      expr: 'f_int > 1',
    };

    const projected = projectRule(rule, PROJECTED);

    expect(projected).toEqual({
      mode: 'visual',
      visual: {
        kind: 'comparison',
        op: '>',
        left: { kind: 'path', path: 'f_int' },
        right: { kind: 'literal', domain: 'integer', value: 1 },
      },
    });
  });
});

/** A rule outside the vocabulary keeps the source the author stored, unchanged. */
describe('the advanced fallback', () => {
  const INDEX_OF_ADVANCED = documentIndex(ADVANCED_DOCUMENT);

  it.each(ADVANCED_EXPRESSIONS)('opens %s as its own stored source', (source) => {
    const rule: AuthoringRule = {
      ruleId: 'r_advanced',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      expr: source,
    };

    // These are parsed expressions outside the vocabulary, not merely unfinished source; the
    // separate unfinished case below owns the parser-refusal fallback.
    expect(parseExpr(source).ok).toBe(true);
    expect(projectRule(rule, INDEX_OF_ADVANCED)).toEqual({ mode: 'advanced', source });
  });

  it('opens a `defaultCompute` writer as source even when its body is in the vocabulary', () => {
    const rule: AuthoringRule = {
      ruleId: 'r_default',
      kind: 'defaultCompute',
      scope: 'field',
      fieldId: 'f_count',
      overrideFieldId: 'f_count',
      evaluateOn: 'client',
      expr: 'present(f_count)',
    };

    expect(projectRule(rule, INDEX_OF_ADVANCED)).toEqual({
      mode: 'advanced',
      source: 'present(f_count)',
    });
  });

  it('opens a rule whose source does not parse as that source rather than refusing it', () => {
    const rule: AuthoringRule = {
      ruleId: 'r_unfinished',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_count',
      evaluateOn: 'client',
      expr: 'f_count >',
    };

    expect(projectRule(rule, INDEX_OF_ADVANCED)).toEqual({ mode: 'advanced', source: 'f_count >' });
  });
});

/** A visual expression is only storable where the projection reads it back. */
describe('representability', () => {
  const comparison: VisualExpr = {
    kind: 'comparison',
    op: '>',
    left: { kind: 'path', path: 'f_int' },
    right: { kind: 'literal', domain: 'integer', value: 1 },
  };

  it('stores the printer bytes for a form the draft declares', () => {
    expect(representVisual(comparison, INDEX, undefined)).toEqual({
      ok: true,
      source: 'f_int > 1',
    });
  });

  it('refuses a path the draft does not declare', () => {
    const visual: VisualExpr = {
      kind: 'comparison',
      op: '>',
      left: { kind: 'path', path: 'f_absent' },
      right: { kind: 'literal', domain: 'integer', value: 1 },
    };

    expect(representVisual(visual, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'out_of_scope' },
    });
  });

  it('refuses a row member outside an item-scoped rule', () => {
    const visual: VisualExpr = {
      kind: 'comparison',
      op: '>',
      left: { kind: 'path', path: '$it.f_value' },
      right: { kind: 'literal', domain: 'integer', value: 1 },
    };

    expect(representVisual(visual, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'out_of_scope' },
    });
    expect(representVisual(visual, INDEX, 'f_rows')).toMatchObject({
      ok: true,
      source: '$it.f_value > 1',
    });
  });

  it('refuses a form whose operand type the vocabulary does not accept', () => {
    const visual: VisualExpr = {
      kind: 'format_check',
      check: 'is_email',
      value: { kind: 'path', path: 'f_int' },
    };

    expect(representVisual(visual, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'out_of_scope' },
    });
  });

  it('refuses a literal whose value is not of the domain it states', () => {
    // The boundary read checks that the value is canonical JSON, not that it belongs to the
    // literal's declared domain; the printer's self-check is where that is decided, so a form the
    // type states and the source grammar refuses is refused rather than written.
    const visual: VisualExpr = {
      kind: 'comparison',
      op: '==',
      left: { kind: 'literal', domain: 'integer', value: 'x' },
      right: { kind: 'literal', domain: 'integer', value: 1 },
    };

    expect(representVisual(visual, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'unspellable' },
    });
  });

  it('refuses a capability flag outside canonical JSON rather than throwing', () => {
    // A JavaScript form can hold a lone surrogate even though JSON text cannot round-trip it.
    // Representability is a tagged outcome at this public boundary, just as the printer's is.
    const visual: VisualExpr = { kind: 'capability', cap: '\uD800' };

    expect(representVisual(visual, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'unspellable' },
    });
  });

  it('refuses a hand-built tree past the expression budget without overflowing emission', () => {
    // `visualSource` explicitly promises the printer's refusal for this shape. Emission and the
    // representability round trip must preserve that refusal rather than overflowing first.
    let visual: VisualExpr = { kind: 'capability', cap: 'reviewer' };
    for (let depth = 0; depth < 10_000; depth += 1) visual = { kind: 'not', operand: visual };

    expect(visualSource(visual)).toMatchObject({ ok: false, reason: 'self_check_failed' });
    expect(representVisual(visual, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'unspellable' },
    });
  });

  it('refuses a form the printer has no source for, and says which', () => {
    // A document may declare `and` as a field id — the metaschema admits it — while Expr v1
    // spells `and` as a keyword, so the projection reads the field and the printer cannot spell
    // the path. That is the safe refusal the Expr v1 printer is the boundary for.
    const reserved = documentIndex({
      ...FIXTURE_DOCUMENT,
      fields: [...FIXTURE_FIELDS, { fieldId: 'and', primitive: 'boolean', control: 'switch' }],
    });
    const visual: VisualExpr = {
      kind: 'comparison',
      op: '==',
      left: { kind: 'path', path: 'and' },
      right: { kind: 'literal', domain: 'boolean', value: true },
    };

    expect(representVisual(visual, reserved, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'unspellable' },
    });
  });
});

/**
 * A JavaScript caller can hold a value the type admits but the authored wire cannot: a member
 * whose value JSON cannot carry, a class instance's prototype, or a negative zero. None of those
 * may leave `representVisual` as an exception — the public door promises a tagged refusal.
 */
/** The reader's own nesting bound, stated at both sides of it. */
describe('the visual nesting bound', () => {
  /** `depth` forms, each a `not` wrapping the next, with a presence check at the bottom. */
  function nested(depth: number): unknown {
    let value: unknown = {
      kind: 'check',
      check: 'present',
      path: { kind: 'path', path: 'f_measure' },
    };
    for (let index = 1; index < depth; index += 1) value = { kind: 'not', operand: value };
    return value;
  }

  it('admits the depth its message names, and refuses the next one', () => {
    expect(MAX_VISUAL_NESTING).toBe(64);

    expect(parseVisual(nested(MAX_VISUAL_NESTING)).ok).toBe(true);
    const refused = parseVisual(nested(MAX_VISUAL_NESTING + 1));
    expect(refused.ok ? undefined : refused.detail).toBe(
      `a visual expression nests at most ${String(MAX_VISUAL_NESTING)} forms deep`,
    );
  });
});

describe('a caller value outside canonical JSON', () => {
  it('refuses a form carrying a member the profile cannot canonicalise, instead of throwing', () => {
    // `extra: undefined` is the shape a spread or a compiled form can leave behind. The type
    // admits it; the restricted profile refuses it where the forms are compared.
    const hostile: VisualExpr = Object.assign({ kind: 'capability', cap: 'reviewer' } as const, {
      extra: undefined,
    });

    expect(() => representVisual(hostile, INDEX, undefined)).not.toThrow();
    expect(representVisual(hostile, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'non_canonical' },
    });
  });

  it('refuses a class instance the type admits by structure, instead of throwing', () => {
    class HostileForm {
      readonly kind = 'capability' as const;
      readonly cap = 'reviewer';
    }

    const instance = new HostileForm();

    expect(() => representVisual(instance, INDEX, undefined)).not.toThrow();
    expect(representVisual(instance, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'non_canonical' },
    });
  });

  it('refuses a negative-zero literal before the comparison is reached', () => {
    // The printer's self-check already refuses the tree (its canonical profile has no negative
    // zero), so the guard must not turn that refusal into an exception either.
    const visual: VisualExpr = {
      kind: 'comparison',
      op: '==',
      left: { kind: 'literal', domain: 'integer', value: -0 },
      right: { kind: 'literal', domain: 'integer', value: 0 },
    };

    expect(() => representVisual(visual, INDEX, undefined)).not.toThrow();
    expect(representVisual(visual, INDEX, undefined)).toMatchObject({
      ok: false,
      refusal: { reason: 'unspellable' },
    });
  });
});

/** The store's visual and source doors are one door: both store the printer's bytes. */
describe('the store expression door', () => {
  function countingStore() {
    const store = cleanMeasureStore();
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_count', label: 'Count', primitive: 'integer', control: 'integer' },
    });
    commitTranslations(store);
    return store;
  }

  it('stores the same bytes and the same rule hash for a visual and its source', () => {
    const visual: VisualExpr = {
      kind: 'comparison',
      op: '>',
      left: { kind: 'path', path: 'f_count' },
      right: { kind: 'literal', domain: 'integer', value: 0 },
    };
    const viaVisual = countingStore();
    const viaSource = countingStore();
    const rule = {
      ruleId: 'r_positive',
      kind: 'validate' as const,
      scope: 'field' as const,
      fieldId: 'f_count',
      message: 'Count must be positive',
    };

    expect(
      viaVisual.dispatch({
        kind: 'addRule',
        rule: { ...rule, expression: { mode: 'visual', visual } },
      }),
    ).toMatchObject({ ok: true });
    expect(
      viaSource.dispatch({
        kind: 'addRule',
        rule: { ...rule, expression: { mode: 'advanced', source: sourceOf(visual) } },
      }),
    ).toMatchObject({ ok: true });
    // The rule's message is minted in the default locale only, so both drafts need the
    // translations committed before either one compiles.
    commitTranslations(viaVisual);
    commitTranslations(viaSource);

    const visualDoc = serializeDocument(viaVisual.getState().document);
    expect(visualDoc).toBe(serializeDocument(viaSource.getState().document));

    const visualArtifact = compile(visualDoc);
    const sourceArtifact = compile(serializeDocument(viaSource.getState().document));
    expect(visualArtifact.ok).toBe(true);
    if (!visualArtifact.ok || !sourceArtifact.ok) return;
    expect(artifactBehaviour(visualArtifact.schema)).toEqual(
      artifactBehaviour(sourceArtifact.schema),
    );
    expect(artifactBehaviour(visualArtifact.schema).rules.map((entry) => entry.ruleId)).toEqual([
      'r_positive',
    ]);
  });

  it('replaces one rule expression and undoes to the previous bytes', () => {
    const store = countingStore();
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_count',
        message: 'Count must be positive',
        expression: { mode: 'advanced', source: 'f_count > 5' },
      },
    });
    commitTranslations(store);
    const before = store.getState().document;

    const outcome = store.dispatch({
      kind: 'setRuleExpr',
      ruleId: 'r_positive',
      expression: {
        mode: 'visual',
        visual: {
          kind: 'comparison',
          op: '>=',
          left: { kind: 'path', path: 'f_count' },
          right: { kind: 'literal', domain: 'integer', value: 1 },
        },
      },
    });

    expect(outcome).toMatchObject({ ok: true });
    expect(store.getState().document.rules?.[0]?.expr).toBe('f_count >= 1');
    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getState().document).toBe(before);
  });

  it('stores a row member on an item-scoped rule and refuses it on a field-scoped one', () => {
    const store = createAuthoringStore(emptyFourLocale());
    store.dispatch({
      kind: 'addRecordArray',
      array: {
        fieldId: 'f_rows',
        rowKey: { mode: 'natural', fieldId: 'f_row' },
        members: [
          {
            kind: 'field',
            field: { fieldId: 'f_row', label: 'Row', primitive: 'string', control: 'text' },
          },
          {
            kind: 'field',
            field: { fieldId: 'f_value', label: 'Value', primitive: 'integer', control: 'integer' },
          },
        ],
      },
    });
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_item',
        kind: 'required',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_value',
        expression: { mode: 'advanced', source: '$it.f_value >= 0' },
      },
    });
    const rowMember: VisualExpr = {
      kind: 'comparison',
      op: '>=',
      left: { kind: 'path', path: '$it.f_value' },
      right: { kind: 'literal', domain: 'integer', value: 0 },
    };

    expect(
      store.dispatch({
        kind: 'setRuleExpr',
        ruleId: 'r_item',
        expression: { mode: 'visual', visual: rowMember },
      }),
    ).toMatchObject({ ok: true });
    expect(store.getState().document.rules?.[0]?.expr).toBe('$it.f_value >= 0');

    // The same form on a field-scoped rule addresses no row, so it is refused rather than stored
    // as source a reader would resolve against nothing.
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_field',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_rows',
        expression: { mode: 'advanced', source: 'present(f_rows)' },
      },
    });
    expect(
      store.dispatch({
        kind: 'setRuleExpr',
        ruleId: 'r_field',
        expression: { mode: 'visual', visual: rowMember },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'UNREPRESENTABLE_EXPRESSION' } });
  });

  it('merges consecutive source edits of one rule into one undo step, and keeps a visual edit apart', () => {
    const store = countingStore();
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_count',
        message: 'Count must be positive',
        expression: { mode: 'advanced', source: 'f_count > 5' },
      },
    });
    const written = store.getState().document;

    // Two keystrokes of one edit: the undos the author expects is one.
    expect(
      store.dispatch({
        kind: 'setRuleExpr',
        ruleId: 'r_positive',
        expression: { mode: 'advanced', source: 'f_count > 1' },
      }),
    ).toMatchObject({ ok: true, effects: { coalesced: false } });
    expect(
      store.dispatch({
        kind: 'setRuleExpr',
        ruleId: 'r_positive',
        expression: { mode: 'advanced', source: 'f_count > 10' },
      }),
    ).toMatchObject({ ok: true, effects: { coalesced: true } });
    expect(store.getState().document.rules?.[0]?.expr).toBe('f_count > 10');
    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getState().document).toBe(written);

    // A visual form is a discrete change of shape, so it opens its own step.
    expect(
      store.dispatch({
        kind: 'setRuleExpr',
        ruleId: 'r_positive',
        expression: {
          mode: 'visual',
          visual: {
            kind: 'comparison',
            op: '>',
            left: { kind: 'path', path: 'f_count' },
            right: { kind: 'literal', domain: 'integer', value: 2 },
          },
        },
      }),
    ).toMatchObject({ ok: true, effects: { coalesced: false } });
    expect(store.getState().document.rules?.[0]?.expr).toBe('f_count > 2');
  });

  it('stores an unfinished source expression unchanged, so typing is still a draft', () => {
    const store = countingStore();
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_count',
        message: 'Count must be positive',
        expression: { mode: 'advanced', source: 'f_count > 5' },
      },
    });

    expect(
      store.dispatch({
        kind: 'setRuleExpr',
        ruleId: 'r_positive',
        expression: { mode: 'advanced', source: '  f_count  >  ' },
      }),
    ).toMatchObject({ ok: true });
    expect(store.getState().document.rules?.[0]?.expr).toBe('  f_count  >  ');
  });

  it('refuses a visual form for a `defaultCompute` writer a loaded draft carries', () => {
    // The command union does not author a `defaultCompute` rule — a host loads one — so the rule
    // reaches the store in its starting document, which is the shape this refusal guards.
    const loaded: AuthoringDocument = {
      ...ADVANCED_DOCUMENT,
      rules: [
        ...(ADVANCED_DOCUMENT.rules ?? []),
        {
          ruleId: 'r_default',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_count',
          overrideFieldId: 'f_count',
          evaluateOn: 'client',
          expr: 'f_count',
        },
      ],
    };
    const store = createAuthoringStore(loaded);
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'setRuleExpr',
      ruleId: 'r_default',
      expression: {
        mode: 'visual',
        visual: { kind: 'check', check: 'present', path: { kind: 'path', path: 'f_count' } },
      },
    });

    expect(outcome.ok ? undefined : outcome.refusal.code).toBe('UNREPRESENTABLE_EXPRESSION');
    expect(store.getState()).toBe(before);
  });
});

/**
 * Advanced expressions are never reprinted, however much the rest of the draft moves.
 *
 * The document is edited the way an author edits one — an unrelated field, other fields' texts,
 * layout nodes and the edition — and the rules are read after every move. `HISTORY_LIMIT` is 200 undo steps, so 199
 * edits keep every state the corpus was added to inside the retained window.
 */
describe('advanced source preservation', () => {
  const EDITS = 199;

  function corpusStore() {
    const store = createAuthoringStore(ADVANCED_DOCUMENT);
    for (const [index, source] of ADVANCED_EXPRESSIONS.entries()) {
      const outcome = store.dispatch({
        kind: 'addRule',
        rule: {
          ruleId: `r_adv_${String(index)}`,
          kind: 'validate',
          scope: 'record',
          message: `Advanced rule ${String(index)}`,
          expression: { mode: 'advanced', source },
        },
      });
      expect(outcome.ok ? undefined : outcome.refusal.detail).toBeUndefined();
    }
    return store;
  }

  function storedSources(store: ReturnType<typeof corpusStore>): readonly string[] {
    return (store.getState().document.rules ?? []).map((rule) => rule.expr);
  }

  it('keeps every advanced expression byte-identical across 199 edits and the whole undo chain', () => {
    const store = corpusStore();
    const seeded = storedSources(store);
    expect(seeded.slice(1)).toEqual([...ADVANCED_EXPRESSIONS]);

    for (let index = 0; index < EDITS; index += 1) {
      const command =
        index === 1
          ? {
              kind: 'addField' as const,
              field: {
                fieldId: 'f_unrelated',
                label: 'Unrelated',
                primitive: 'string' as const,
                control: 'text' as const,
              },
            }
          : index % 5 === 0
            ? {
                kind: 'addLayoutNode' as const,
                node: { kind: 'heading', titleKey: 'field.f_notes' },
              }
            : index % 7 === 0
              ? { kind: 'setSchemaVersion' as const, schemaVersion: 2 + Math.floor(index / 7) }
              : {
                  kind: 'setMessageText' as const,
                  messageKey: index % 2 === 0 ? 'field.f_count' : 'field.f_rating',
                  locale: 'en',
                  text: `Edited ${String(index)}`,
                };
      expect(store.dispatch(command)).toMatchObject({ ok: true });
      expect(storedSources(store)).toEqual(seeded);
    }
    const edited = serializeDocument(store.getState().document);

    for (let index = 0; index < EDITS; index += 1) {
      expect(store.undo()).toMatchObject({ ok: true });
      expect(storedSources(store)).toEqual(seeded);
    }
    for (let index = 0; index < EDITS; index += 1) {
      expect(store.redo()).toMatchObject({ ok: true });
      expect(storedSources(store)).toEqual(seeded);
    }

    expect(serializeDocument(store.getState().document)).toBe(edited);
  }, 30_000);
});

/**
 * A bound is a validate rule and nothing else.
 *
 * Validation is rules-only: there is no field-level `min`/`max`/`pattern` member and no second
 * validation authority, so a range an editor offers is a `validate` rule an author could have
 * typed. The rule round-trips to the visual form a reader shows, the compiled field carries no
 * constraint member, and a reader that knows only Expr v1 recovers both bounds from the rule.
 */
describe('a range is a rule', () => {
  it('round-trips a bounded field as one validate rule over the visual vocabulary', () => {
    const store = cleanMeasureStore();
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_rating', label: 'Rating', primitive: 'integer', control: 'integer' },
    });
    commitTranslations(store);
    const outcome = store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_rating_bounds',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_rating',
        severity: 'block',
        message: 'The rating is outside its range',
        expression: {
          mode: 'visual',
          visual: {
            kind: 'and',
            args: [
              {
                kind: 'comparison',
                op: '>=',
                left: { kind: 'path', path: 'f_rating' },
                right: { kind: 'literal', domain: 'integer', value: 1 },
              },
              {
                kind: 'comparison',
                op: '<=',
                left: { kind: 'path', path: 'f_rating' },
                right: { kind: 'literal', domain: 'integer', value: 5 },
              },
            ],
          },
        },
      },
    });
    commitTranslations(store);
    expect(outcome).toMatchObject({ ok: true });

    const document = store.getState().document;
    expect(document.rules?.map((rule) => rule.ruleId)).toEqual(['r_rating_bounds']);
    const [bounds] = document.rules ?? [];
    if (bounds === undefined) throw new Error('the bounds rule did not commit');
    expect(bounds.expr).toBe('f_rating >= 1 and f_rating <= 5');
    expect(projectRule(bounds, documentIndex(document))).toMatchObject({
      mode: 'visual',
      visual: { kind: 'and' },
    });

    const compiled = compile(serializeDocument(document));
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const rating = compiled.schema.fields.find((entry) => entry.fieldId === 'f_rating');
    expect(Object.keys(rating ?? {}).sort()).toEqual([
      'control',
      'fieldId',
      'labelKey',
      'primitive',
    ]);
    expect(artifactBehaviour(compiled.schema).rules).toEqual([
      { ruleId: 'r_rating_bounds', ruleHash: expect.stringMatching(/^[0-9a-f]{64}$/u) },
    ]);
    expect(compiled.schema.rules?.[0]?.expr).toEqual({
      kind: 'and',
      args: [
        {
          kind: 'compare',
          op: '>=',
          args: [
            { kind: 'path', path: 'f_rating' },
            { kind: 'literal', domain: 'integer', value: 1 },
          ],
        },
        {
          kind: 'compare',
          op: '<=',
          args: [
            { kind: 'path', path: 'f_rating' },
            { kind: 'literal', domain: 'integer', value: 5 },
          ],
        },
      ],
    });
  });
});

/** The operator lists are data, so they are pinned against the runtime's own registries. */
describe('the operator lists', () => {
  it('states exactly the runtime comparisons an ordered comparison may be', () => {
    expect([...ORDERED_COMPARISONS]).toEqual(
      COMPARISON_OPERATORS.filter((operator) => operator !== 'in'),
    );
  });

  it('names only built-ins the runtime defines', () => {
    const vocabulary = [
      ...TEXT_MATCH_OPERATORS,
      ...PRESENCE_CHECKS,
      ...FORMAT_CHECKS,
      ...DATE_SPANS,
    ];

    expect([...new Set(vocabulary)].sort()).toEqual(
      vocabulary.filter((operator) => BUILTIN_OPERATORS.includes(operator)).sort(),
    );
  });
});

/** The measured coverage of the capability corpus, with its numerator and denominator named. */
describe('visual coverage', () => {
  it('projects at least 90% of the capability corpus', () => {
    const rules = corpusRules();
    const visual = rules.filter(
      ({ document, rule }) => projectRule(rule, documentIndex(document)).mode === 'visual',
    );
    const unparseable = rules.filter(({ rule }) => parseExpr(rule.expr).ok === false);
    // The measure is a ratio over `packages/builder/src/__tests__/corpus.ts`: one rule is one
    // slot, and a rule the parser refuses is not visual. The corpus holds none of those, so the
    // ratio cannot be flattered by a rule that failed to be read.
    expect(unparseable.map(({ rule }) => rule.ruleId)).toEqual([]);
    expect({ visual: visual.length, total: rules.length }).toEqual({ visual: 46, total: 50 });
    expect(visual.length / rules.length).toBeGreaterThanOrEqual(0.9);
  });
});

/**
 * The builder ships no second parser and no second printer.
 *
 * The import graph enforces this invariant: `printExpr` is reached from the emitter and
 * nowhere else, and `parseExpr` from the projection and the impact walk only. Behaviour backs it
 * up — the store test above proves a visual rule's bytes come from the printer — but the graph is
 * what a future module cannot quietly widen.
 */
describe('one parser and one printer', () => {
  const SRC = join(import.meta.dirname, '..');

  function sourcesUnder(directory: string): readonly string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        return entry.name === '__tests__' ? [] : sourcesUnder(path);
      }
      return entry.name.endsWith('.ts') ? [path] : [];
    });
  }

  /** Removes comments, so prose that names a symbol is not read as a module that uses it. */
  function stripComments(text: string): string {
    return text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:])\/\/[^\n]*/gu, '$1');
  }

  function importersOf(name: string): readonly string[] {
    return sourcesUnder(SRC)
      .filter((path) =>
        new RegExp(`\\b${name}\\b`, 'u').test(stripComments(readFileSync(path, 'utf8'))),
      )
      .map((path) => path.slice(SRC.length + 1));
  }

  it('imports `printExpr` only in the emitter', () => {
    expect(importersOf('printExpr')).toEqual(['visual/emit.ts']);
  });

  it('imports `parseExpr` only where a draft expression is read', () => {
    expect([...importersOf('parseExpr')].sort()).toEqual([
      'impact/references.ts',
      'visual/project.ts',
    ]);
  });
});
