import { describe, expect, it } from 'vitest';
import { checkSchema, compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { artifactBehaviour, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * Several named gates and screens in one document: the record each section reports, the root
 * member that designates the one a caller acts on when it names none, and the refusals when a
 * document states no designation or one that names nothing.
 *
 * A gate's and a screen's identity is its rule's `ruleId`, so the section's keys are the
 * declared ids and the designation is a root scalar that names one of them — never a second
 * copy of a rule member, and never a choice made by declaration order.
 */

const FIELDS: readonly Record<string, unknown>[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
];

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'gate.blocked': { en: 'The gate is not satisfied.' },
  'gate.item': { en: 'The check did not pass.' },
  'screen.refer': { en: 'The record needs review.' },
};

/** One gate rule whose verdict is `f_flag`, whatever its id. */
function gateRule(ruleId: string): Record<string, unknown> {
  return {
    ruleId,
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'gate.blocked',
    expr: 'f_flag',
    gate: {
      hard: false,
      items: [{ itemId: `i_${ruleId}`, expr: 'f_flag', messageKey: 'gate.item' }],
    },
  };
}

/** One screen rule whose base condition is `f_flag`, whatever its id. */
function screenRule(ruleId: string): Record<string, unknown> {
  return {
    ruleId,
    kind: 'screen',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'screen.refer',
    expr: 'f_flag',
    referWhen: 'f_flag',
  };
}

function document(
  rules: readonly Record<string, unknown>[],
  extra: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify({
    schemaId: 'demo_multi_section',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: MESSAGES,
    rules,
    ...extra,
  });
}

function compiledOrThrow(source: string): CompiledSchema {
  const result = compile(source);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function diagnosticsOf(source: string): readonly { code: string; path: string; detail: string }[] {
  const result: CompileResult = compile(source);
  if (result.ok) throw new Error('the document compiled when it should have been refused');
  return result.diagnostics;
}

describe('several named gates and screens', () => {
  const RULES: readonly Record<string, unknown>[] = [
    gateRule('r_gate_third'),
    screenRule('r_screen_second'),
    gateRule('r_gate_first'),
    screenRule('r_screen_first'),
    gateRule('r_gate_second'),
  ];
  const source = document(RULES, {
    primaryGateId: 'r_gate_second',
    primaryScreenId: 'r_screen_second',
  });

  it('keys each section by the declared ids in code-point order', () => {
    const report = evaluate(compiledOrThrow(source), { values: { f_flag: true } }, {});
    // Asserted directly rather than through a hash: JCS sorts member names, so a report hash
    // cannot tell an insertion-ordered record from a sorted one.
    expect(Object.keys(report.gates ?? {})).toEqual([
      'r_gate_first',
      'r_gate_second',
      'r_gate_third',
    ]);
    expect(Object.keys(report.screens ?? {})).toEqual(['r_screen_first', 'r_screen_second']);
    // Every declared rule reported its own section, so no second declaration was refused for
    // lack of somewhere to state it.
    expect(report.rules.filter((result) => result.kind === 'gate')).toHaveLength(3);
    expect(report.rules.filter((result) => result.kind === 'screen')).toHaveLength(2);
  });

  it('reports the designated primary rather than inferring one from the record size', () => {
    const compiled = compiledOrThrow(source);
    expect(compiled.primaryGateId).toBe('r_gate_second');
    expect(compiled.primaryScreenId).toBe('r_screen_second');
    const report = evaluate(compiled, { values: { f_flag: true } }, {});
    expect(report.primaryGateId).toBe('r_gate_second');
    expect(report.primaryScreenId).toBe('r_screen_second');
    // A host derives the primary from the record and the scalar, and gets the designated entry.
    expect(report.gates?.[report.primaryGateId ?? '']).toBeDefined();
    expect(report.screens?.[report.primaryScreenId ?? '']).toBeDefined();
  });

  it('moves no behaviour hash when only the designation changes', () => {
    // Re-designating the primary is a presentation choice: the root scalar is not a rule member,
    // so the behaviour the artifact defines is the same whichever gate a caller acts on.
    const reDesignated = document(RULES, {
      primaryGateId: 'r_gate_first',
      primaryScreenId: 'r_screen_first',
    });
    expect(artifactBehaviour(compiledOrThrow(reDesignated)).behaviorHash).toBe(
      artifactBehaviour(compiledOrThrow(source)).behaviorHash,
    );
    // `RULES-2.1.13`: the designation changes `primaryGateId` and `reportHash` and nothing
    // else. A report hash that ignored either scalar would let two reports that name different
    // primaries share one seal, and a section that moved with it would make a presentation
    // choice into a decision about the gates themselves.
    const values = { values: { f_flag: true } };
    const designatedSecond = evaluate(compiledOrThrow(source), values, {});
    const reDesignations: readonly {
      readonly extra: Readonly<Record<string, string>>;
      readonly gate: string;
      readonly screen: string;
    }[] = [
      {
        extra: { primaryGateId: 'r_gate_first' },
        gate: 'r_gate_first',
        screen: 'r_screen_second',
      },
      {
        extra: { primaryScreenId: 'r_screen_first' },
        gate: 'r_gate_second',
        screen: 'r_screen_first',
      },
    ];
    for (const { extra, gate, screen } of reDesignations) {
      const reDesignatedReport = evaluate(
        compiledOrThrow(
          document(RULES, {
            primaryGateId: 'r_gate_second',
            primaryScreenId: 'r_screen_second',
            ...extra,
          }),
        ),
        values,
        {},
      );
      expect(reDesignatedReport.primaryGateId).toBe(gate);
      expect(reDesignatedReport.primaryScreenId).toBe(screen);
      expect(reDesignatedReport.gates).toEqual(designatedSecond.gates);
      expect(reDesignatedReport.screens).toEqual(designatedSecond.screens);
      expect(reDesignatedReport.reportHash).not.toBe(designatedSecond.reportHash);
    }
  });

  it('hashes the gate condition as behaviour', () => {
    const unconditional = compiledOrThrow(source);
    const conditional = compiledOrThrow(
      document(
        RULES.map((rule) =>
          rule['ruleId'] === 'r_gate_second'
            ? {
                ...rule,
                gate: {
                  hard: false,
                  activeWhen: 'f_flag',
                  items: [{ itemId: 'i_r_gate_second', expr: 'f_flag', messageKey: 'gate.item' }],
                },
              }
            : rule,
        ),
        { primaryGateId: 'r_gate_second', primaryScreenId: 'r_screen_second' },
      ),
    );
    const before = artifactBehaviour(unconditional);
    const after = artifactBehaviour(conditional);
    expect(after.behaviorHash).not.toBe(before.behaviorHash);
    expect(after.rules.find((rule) => rule.ruleId === 'r_gate_second')?.ruleHash).not.toBe(
      before.rules.find((rule) => rule.ruleId === 'r_gate_second')?.ruleHash,
    );
  });

  it('emits no section and no designation for a kind the document does not declare', () => {
    const gatesOnly = compiledOrThrow(document([gateRule('r_gate')], { primaryGateId: 'r_gate' }));
    const report = evaluate(gatesOnly, { values: { f_flag: true } }, {});
    expect(Object.hasOwn(report, 'screens')).toBe(false);
    expect(Object.hasOwn(report, 'primaryScreenId')).toBe(false);
    expect(report.primaryGateId).toBe('r_gate');
  });

  it('strips a server gate’s condition from a client artifact', () => {
    const serverGate = {
      ...gateRule('r_gate'),
      evaluateOn: 'server',
      gate: {
        hard: false,
        activeWhen: 'f_flag',
        items: [{ itemId: 'i_flag', expr: 'f_flag', messageKey: 'gate.item' }],
      },
    };
    const result = compile(document([serverGate], { primaryGateId: 'r_gate' }), {
      target: 'client',
    });
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    const rule = result.schema.rules?.[0];
    if (rule?.kind !== 'gate') throw new Error('the artifact lost its gate rule');
    // The report defers before reading the condition; the artifact itself must not carry the
    // server-only condition beyond that boundary either.
    expect(rule.gate).not.toHaveProperty('activeWhen');
    // The artifact states the tier it was built for; a device evaluates it at that tier, where
    // the stub defers rather than answering the literal it carries.
    const report = evaluate(result.schema, { values: { f_flag: false } }, { tier: 'client' });
    expect(report.gates?.['r_gate']).not.toHaveProperty('active');
    expect(report.rules[0]?.status).toBe('DEFERRED');
  });

  it('refuses two items of one gate sharing an id', () => {
    const shared = gateRule('r_gate');
    const rule = {
      ...shared,
      gate: {
        hard: false,
        items: [
          { itemId: 'i_same', expr: 'f_flag', messageKey: 'gate.item' },
          { itemId: 'i_same', expr: 'present(f_note)', messageKey: 'gate.item' },
        ],
      },
    };
    expect(diagnosticsOf(document([rule], { primaryGateId: 'r_gate' }))).toEqual([
      {
        code: 'DUPLICATE_IDENTIFIER',
        path: '$.rules[0].gate.items[1].itemId',
        detail:
          "gate item id `i_same` is declared more than once in gate `r_gate`; an item's id is its identity in the report and in a gate override, so it is unique within its gate",
      },
    ]);
  });
});

describe('the primary designation', () => {
  const cases: readonly {
    readonly name: string;
    readonly rules: readonly Record<string, unknown>[];
    readonly extra: Readonly<Record<string, unknown>>;
    readonly path: string;
    readonly detail: RegExp;
  }[] = [
    {
      name: 'a gate section with no designation',
      rules: [gateRule('r_gate_first'), gateRule('r_gate_second')],
      extra: {},
      path: '$.primaryGateId',
      detail: /declares 2 gates \(`r_gate_first`, `r_gate_second`\) and designates no primary/,
    },
    {
      name: 'a gate designation naming no declared gate',
      rules: [gateRule('r_gate_first'), gateRule('r_gate_second')],
      extra: { primaryGateId: 'r_gate_missing' },
      path: '$.primaryGateId',
      detail:
        /designates `r_gate_missing`, which is not a declared gate; this document declares `r_gate_first`, `r_gate_second`/,
    },
    {
      name: 'a screen section with no designation',
      rules: [screenRule('r_screen_first'), screenRule('r_screen_second')],
      extra: {},
      path: '$.primaryScreenId',
      detail:
        /declares 2 screens \(`r_screen_first`, `r_screen_second`\) and designates no primary/,
    },
    {
      name: 'a screen designation naming no declared screen',
      rules: [screenRule('r_screen_first'), screenRule('r_screen_second')],
      extra: { primaryScreenId: 'r_screen_missing' },
      path: '$.primaryScreenId',
      detail:
        /designates `r_screen_missing`, which is not a declared screen; this document declares `r_screen_first`, `r_screen_second`/,
    },
  ];

  it.each(cases)('refuses $name at $path', ({ rules, extra, path, detail }) => {
    // One code and one authority for both kinds: the path names the root member and the detail
    // names the declared ids, so a reader learns which ids were available.
    const diagnostics = diagnosticsOf(document(rules, extra));
    expect(diagnostics).toEqual([
      { code: 'PRIMARY_SELECTION', path, detail: expect.stringMatching(detail) },
    ]);
  });

  it('refuses a designation the document declares nothing to name', () => {
    // The designation is the author's, so a document that states one and declares no gate asked
    // for something it cannot honour: dropping the member silently would hide a typo.
    expect(diagnosticsOf(document([], { primaryGateId: 'r_gate' }))).toEqual([
      {
        code: 'PRIMARY_SELECTION',
        path: '$.primaryGateId',
        detail:
          '`primaryGateId` designates `r_gate`, which is not a declared gate; this document declares no gate, so remove the designation',
      },
    ]);
  });

  it('refuses it at the document verdict, before any artifact is built', () => {
    // `checkSchema` is the cheap verdict a browser preview and `axiom-cli check` run, and it builds
    // no artifact: a designation check wired only into the emission would let those accept a
    // document no caller could act on.
    const checked = checkSchema(document([gateRule('r_gate_first'), gateRule('r_gate_second')]));
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'PRIMARY_SELECTION $.primaryGateId',
    ]);
  });

  it('refuses only the section that states no designation', () => {
    // The two walks are independent: a designated gate does not silence the screen that has no
    // designation, and the screen's refusal does not stand in for the gate's.
    const diagnostics = diagnosticsOf(
      document([gateRule('r_gate'), screenRule('r_screen')], { primaryGateId: 'r_gate' }),
    );
    expect(diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toEqual([
      'PRIMARY_SELECTION $.primaryScreenId',
    ]);
  });
});
