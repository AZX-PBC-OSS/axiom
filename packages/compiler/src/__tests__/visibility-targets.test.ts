import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { artifactBehaviour } from '@azx-pbc/axiom-runtime';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * What the compiler makes of a rule naming several fields, and of the hiding policy,
 * `spec/semantics/rules-v1.md`.
 *
 * A multi-target rule is emitted as one ordered, duplicate-free `fieldIds` list and no
 * `fieldId`; a target the document does not declare is refused with the same named
 * diagnostic a rule's own `fieldId` receives; and the hiding policy survives into the
 * artifact and into `behaviorHash`.
 */

const FIELDS: readonly Record<string, unknown>[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_a', primitive: 'string', control: 'text' },
  { fieldId: 'f_b', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_lines',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row' },
    fields: [
      { fieldId: 'f_row', primitive: 'string', control: 'text' },
      { fieldId: 'f_points', primitive: 'integer', control: 'integer' },
    ],
  },
];

function visible(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ruleId: 'r_visible',
    kind: 'visible',
    scope: 'record',
    evaluateOn: 'client',
    fieldIds: ['f_a', 'f_b'],
    expr: 'f_flag',
    ...extra,
  };
}

function documentOf(
  rules: readonly unknown[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schemaId: 'visibility_targets',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules,
    ...extra,
  };
}

function compileDocument(
  rules: readonly unknown[],
  extra: Record<string, unknown> = {},
): CompileResult {
  return compile(JSON.stringify(documentOf(rules, extra)));
}

function schemaOf(result: CompileResult): CompiledSchema {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function failures(
  result: CompileResult,
): readonly { code: string; path: string; keyword?: string }[] {
  if (result.ok) throw new Error('the document compiled when it should not have');
  return result.diagnostics;
}

describe('a rule naming several fields', () => {
  it('is emitted as one ordered target list', () => {
    const compiled = compileDocument([visible({ fieldIds: ['f_b', 'f_a'] })]);
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics, null, 2));
    const rule = compiled.schema.rules?.[0];
    expect(rule?.fieldIds).toEqual(['f_a', 'f_b']);
    expect(rule?.fieldId).toBeUndefined();
    expect(rule?.scope).toBe('record');
    expect(compiled.deps.rules[0]?.fieldIds).toEqual(['f_a', 'f_b']);
  });

  it('shares one behaviorHash with the same targets in another order', () => {
    // the target list is part of the rule hash, so an author listing the
    // same targets in another order must not describe a different behaviour.
    const forward = schemaOf(compileDocument([visible({ fieldIds: ['f_a', 'f_b'] })]));
    const backward = schemaOf(compileDocument([visible({ fieldIds: ['f_b', 'f_a'] })]));
    expect(artifactBehaviour(backward).behaviorHash).toBe(artifactBehaviour(forward).behaviorHash);
  });

  it('decides behaviorHash when the target list names another field', () => {
    // the targets are part of the rule's meaning, so retargeting a rule must
    // change the behaviour identity a recorded override or report was bound to.
    const left = schemaOf(compileDocument([visible({ fieldIds: ['f_a'] })]));
    const right = schemaOf(compileDocument([visible({ fieldIds: ['f_b'] })]));
    expect(artifactBehaviour(right).behaviorHash).not.toBe(artifactBehaviour(left).behaviorHash);
  });

  it('admits the list on an enabled rule', () => {
    const rules = [{ ...visible(), ruleId: 'r_enabled', kind: 'enabled' }];
    expect(schemaOf(compileDocument(rules)).rules?.[0]?.fieldIds).toEqual(['f_a', 'f_b']);
  });
});

describe('a target list the contract does not admit', () => {
  it.each([
    ['an empty list', visible({ fieldIds: [] }), '$.rules[0].fieldIds', 'minItems'],
    [
      'a duplicate target',
      visible({ fieldIds: ['f_a', 'f_a'] }),
      '$.rules[0].fieldIds',
      'uniqueItems',
    ],
    [
      // A rule may carry one target as `fieldId` or several as `fieldIds`, so neither branch
      // is more plausible than the other when both are absent: the union's own refusal is the
      // actionable fact, and naming one branch's `required` would imply the other spelling is
      // not a fix. The diagnostic is the wrapper at the rule, not a member either branch names.
      'no target at all',
      { ...visible(), fieldIds: undefined },
      '$.rules[0]',
      'anyOf',
    ],
  ])('refuses %s', (_name, rule, path, keyword) => {
    const diagnostics = failures(compileDocument([rule]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.path).toBe(path);
    expect(diagnostics[0]?.keyword).toBe(keyword);
  });

  const validate = {
    ruleId: 'r_validate',
    kind: 'validate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.any',
    fieldIds: ['f_a'],
    expr: 'true',
  };

  it('refuses the list on another rule kind', () => {
    const diagnostics = failures(
      compileDocument([validate], { messages: { 'validate.any': { en: 'any' } } }),
    );
    expect(diagnostics.some((entry) => entry.path === '$.rules[0].fieldIds')).toBe(true);
  });

  it('refuses a rule declaring both a field and a target list', () => {
    // Keep `scope: "record"` so this pins the mutual-exclusion rule rather than failing on scope.
    const both = visible({ fieldId: 'f_a' });
    const diagnostics = failures(compileDocument([both]));
    expect(diagnostics.some((entry) => entry.path === '$.rules[0]')).toBe(true);
  });

  it('refuses a target list on a non-record scope', () => {
    const fieldScoped = visible({ scope: 'field' });
    const diagnostics = failures(compileDocument([fieldScoped]));
    expect(diagnostics.some((entry) => entry.path.startsWith('$.rules[0]'))).toBe(true);
  });

  it('refuses a target the document does not declare, and offers the closest name', () => {
    const misspelled = visible({ fieldIds: ['f_a', 'f_c'] });
    const diagnostics = failures(compileDocument([misspelled]));
    expect(diagnostics).toMatchObject([
      {
        code: 'UNKNOWN_IDENTIFIER',
        path: '$.rules[0].fieldIds[1]',
        suggestions: ['f_a', 'f_b'],
      },
    ]);
  });
});

describe('the hiding policy', () => {
  const compiled = (extra: Record<string, unknown>): CompiledSchema =>
    schemaOf(compileDocument([], extra));

  it('defaults to absent, so the artifact states no policy it does not decide', () => {
    const schema = compiled({});
    expect(schema.onHide).toBeUndefined();
    expect(schema.fields.every((field) => field.onHide === undefined)).toBe(true);
  });

  it('travels with the artifact when the document states a policy that differs', () => {
    // `preserve` is the default the runtime applies to an absent member, so writing it is not a
    // second decision: one policy has one spelling in the artifact, and one `behaviorHash`.
    expect(compiled({ onHide: 'preserve' }).onHide).toBeUndefined();
    expect(compiled({ onHide: 'exclude' }).onHide).toBe('exclude');
    expect(artifactBehaviour(compiled({ onHide: 'preserve' })).behaviorHash).toBe(
      artifactBehaviour(compiled({})).behaviorHash,
    );
  });

  it('travels with the artifact when a field states it', () => {
    const fields = FIELDS.map((field) =>
      field['fieldId'] === 'f_b' ? { ...field, onHide: 'exclude' } : field,
    );
    const schema = compiled({ fields });
    expect(schema.fields.find((field) => field.fieldId === 'f_b')?.onHide).toBe('exclude');
    expect(schema.fields.find((field) => field.fieldId === 'f_a')?.onHide).toBeUndefined();
  });

  it('omits a field policy that only repeats the document default', () => {
    const fields = FIELDS.map((field) =>
      field['fieldId'] === 'f_b' ? { ...field, onHide: 'preserve' } : field,
    );
    expect(
      compiled({ fields }).fields.find((field) => field.fieldId === 'f_b')?.onHide,
    ).toBeUndefined();
    expect(artifactBehaviour(compiled({ fields })).behaviorHash).toBe(
      artifactBehaviour(compiled({})).behaviorHash,
    );
  });

  it('travels with a device artifact, where the projection is taken', () => {
    // builds a device its own artifact; a policy that did not reach it would
    // let a device project a submission the server would have excluded.
    const fields = FIELDS.map((field) =>
      field['fieldId'] === 'f_b' ? { ...field, onHide: 'preserve' } : field,
    );
    const result = compile(JSON.stringify(documentOf([], { fields, onHide: 'exclude' })), {
      target: 'client',
    });
    const schema = schemaOf(result);
    expect(schema.onHide).toBe('exclude');
    expect(schema.fields.find((field) => field.fieldId === 'f_b')?.onHide).toBe('preserve');
  });

  it('keeps a field override under a document exclude, because the projection changes', () => {
    // An absent field member inherits the document's `exclude`; an authored `preserve` keeps the
    // hidden value instead, so the two are distinct behaviour and must not be canonicalised into
    // one spelling.
    const excluding = compiled({ onHide: 'exclude' });
    const overriding = compiled({
      onHide: 'exclude',
      fields: FIELDS.map((field) =>
        field['fieldId'] === 'f_b' ? { ...field, onHide: 'preserve' } : field,
      ),
    });
    expect(overriding.fields.find((field) => field.fieldId === 'f_b')?.onHide).toBe('preserve');
    expect(artifactBehaviour(overriding).behaviorHash).not.toBe(
      artifactBehaviour(excluding).behaviorHash,
    );
  });

  it('decides behaviorHash, because it decides what a submission carries', () => {
    const preserving = compiled({ onHide: 'preserve' });
    const excluding = compiled({ onHide: 'exclude' });
    expect(artifactBehaviour(excluding).behaviorHash).not.toBe(
      artifactBehaviour(preserving).behaviorHash,
    );
  });

  it('decides behaviorHash when a field states it', () => {
    const plain = compiled({});
    const fields = FIELDS.map((field) =>
      field['fieldId'] === 'f_a' ? { ...field, onHide: 'exclude' } : field,
    );
    expect(artifactBehaviour(compiled({ fields })).behaviorHash).not.toBe(
      artifactBehaviour(plain).behaviorHash,
    );
  });

  const withNested = (onHide: string, reversed = false): readonly Record<string, unknown>[] => {
    const record = {
      fieldId: 'f_record',
      primitive: 'record',
      fields: [{ fieldId: 'f_street', primitive: 'string', control: 'text', onHide }],
    };
    const fields = [...FIELDS, record];
    return reversed ? [...fields].reverse() : fields;
  };

  it('omits a nested member policy that only repeats the document default', () => {
    // The inherited policy reaches every depth, because the runtime resolves each declaration
    // through `member.onHide ?? document`; a member is canonicalised where it is parsed.
    const nested = (onHide?: string): readonly Record<string, unknown>[] => [
      ...FIELDS,
      {
        fieldId: 'f_record',
        primitive: 'record',
        fields: [
          {
            fieldId: 'f_street',
            primitive: 'string',
            control: 'text',
            ...(onHide === undefined ? {} : { onHide }),
          },
        ],
      },
    ];
    const plain = compiled({ fields: nested() });
    const preserving = compiled({ fields: nested('preserve') });
    expect(
      preserving.fields.find((field) => field.fieldId === 'f_record')?.fields?.[0]?.onHide,
    ).toBeUndefined();
    expect(artifactBehaviour(preserving).behaviorHash).toBe(artifactBehaviour(plain).behaviorHash);
  });

  it('decides behaviorHash when a nested member states it', () => {
    // A member's own policy decides its own value whatever depth it sits at, so the document's
    // behaviour differs whether the override is at the root or inside a record.
    const preserving = compiled({ fields: withNested('preserve') });
    const excluding = compiled({ fields: withNested('exclude') });
    expect(artifactBehaviour(excluding).behaviorHash).not.toBe(
      artifactBehaviour(preserving).behaviorHash,
    );
  });

  it('hashes the overrides in one order whatever order the fields are declared in', () => {
    // folds the sorted `(fieldId, onHide)` list, so two documents that differ
    // only in declaration order are one behaviour.
    const forward = FIELDS.map((field) => ({
      ...field,
      ...(field['fieldId'] === 'f_a' ? { onHide: 'exclude' } : {}),
      ...(field['fieldId'] === 'f_b' ? { onHide: 'preserve' } : {}),
    }));
    const reversed = [...forward].reverse();
    expect(artifactBehaviour(compiled({ fields: reversed })).behaviorHash).toBe(
      artifactBehaviour(compiled({ fields: forward })).behaviorHash,
    );
  });

  it('leaves behaviorHash alone when the policy does not change', () => {
    const first = compiled({ onHide: 'exclude' });
    const second = compiled({ onHide: 'exclude' });
    expect(artifactBehaviour(second).behaviorHash).toBe(artifactBehaviour(first).behaviorHash);
  });
});

describe('a rule at a scope this version cannot act on', () => {
  it('refuses an item-scoped visible rule with a named code', () => {
    // visibility decides what a host renders and what a submission carries,
    // and this version answers both per declaration. A per-row hiding verdict has no consumer,
    // and under `onHide: "exclude"` it is a value the author withheld that would still travel.
    const item = { ...visible(), scope: 'item', fieldIds: undefined, fieldId: 'f_lines' };
    const diagnostics = failures(compileDocument([item]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'INVALID_RULE_SCOPE',
      path: '$.rules[0].scope',
    });
  });

  it('still admits item-scoped enablement', () => {
    // An `enabled` verdict is per control and carries no value out of the record, so a scope the
    // row binding will read row by row is admitted and the report states it per row (,
    // `spec/semantics/access-v1.md`). The rule names the row member it disables, because a
    // per-row verdict has to address `(targetFieldId, rowKey)`.
    const item = {
      ...visible(),
      ruleId: 'r_enabled',
      kind: 'enabled',
      scope: 'item',
      fieldIds: undefined,
      fieldId: 'f_lines',
      targetFieldId: 'f_points',
      expr: 'true',
    };
    const [rule] = schemaOf(compileDocument([item])).rules ?? [];
    expect(rule?.kind).toBe('enabled');
    expect(rule?.scope).toBe('item');
    expect(rule?.fieldId).toBe('f_lines');
    expect(rule?.targetFieldId).toBe('f_points');
  });

  it.each(['gate', 'screen'] as const)('refuses an item-scoped %s rule the same way', (kind) => {
    // already said these two report through one section and so MUST NOT be
    // item-scoped; the compiler refused neither, so an author learned at evaluation time from a
    // generic `ENGINE_ERROR` instead of at publish time from a named diagnostic.
    const item = {
      ...visible(),
      ruleId: `r_${kind}`,
      kind,
      scope: 'item',
      fieldIds: undefined,
      fieldId: 'f_lines',
      messageKey: 'rule.any',
      ...(kind === 'gate'
        ? {
            gate: {
              hard: true,
              items: [{ itemId: 'i_any', messageKey: 'rule.any', expr: 'true' }],
            },
          }
        : {}),
    };
    const diagnostics = failures(
      compileDocument([item], {
        messages: { 'rule.any': { en: 'any' } },
        // The scope refusal is the one this case is about, so the document designates its own
        // gate or screen rather than leaving a second, unrelated refusal beside it.
        ...(kind === 'gate' ? { primaryGateId: 'r_gate' } : { primaryScreenId: 'r_screen' }),
      }),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ code: 'INVALID_RULE_SCOPE', path: '$.rules[0].scope' });
  });
});

describe('the emitted rule keeps every member the runtime reads', () => {
  it('carries the target list into a device artifact stub', () => {
    // a server-tier rule reaches a device as a stub that keeps its identity,
    // so the fields it decides are still named where a host reads the artifact.
    const server = visible({ evaluateOn: 'server' });
    const result = compile(JSON.stringify(documentOf([server])), { target: 'client' });
    const rule: CompiledRule | undefined = schemaOf(result).rules?.[0];
    expect(rule?.fieldIds).toEqual(['f_a', 'f_b']);
    expect(rule?.evaluateOn).toBe('server');
  });
});
