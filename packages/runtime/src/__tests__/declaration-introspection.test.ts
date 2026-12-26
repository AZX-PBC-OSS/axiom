import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AxiomError,
  admitContextRoots,
  declaredContextKeys,
  declaredContextRoots,
  declaredFieldIds,
  toContextRoots,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  ContextRoot,
  ContextRootsAdmission,
  ContextRootsRefusal,
  DeclaredContextRoot,
} from '@azx-pbc/axiom-runtime';
import { describeArtifact } from '@azx-pbc/axiom-runtime/describe';

type ContextOwner = Pick<CompiledSchema, 'context'>;

function contextOwner(context: unknown): ContextOwner {
  return { context } as ContextOwner;
}

const ROOTS: readonly ContextRoot[] = [
  { path: 'zeta', primitive: 'string', nullability: 'required' },
  { path: 'context.alpha', primitive: 'integer' },
  { path: 'Beta', primitive: 'boolean', nullability: 'optional' },
  { path: 'record_date', primitive: 'date' },
  { path: 'context.schema_version', primitive: 'integer' },
  { path: 'context.alpha', primitive: 'string', nullability: 'optional' },
];

describe('declared context roots', () => {
  it('excludes reserved roots, normalizes one context. prefix, resolves requiredness, keeps first duplicates and sorts by code point', () => {
    const firstAlpha = ROOTS[1];
    if (firstAlpha === undefined) throw new Error('the alpha fixture must exist');

    const roots = declaredContextRoots({ context: { roots: ROOTS } });

    expect(roots.map((entry) => entry.key)).toEqual(['Beta', 'alpha', 'zeta']);
    expect(roots).toEqual([
      { key: 'Beta', required: false, declaration: ROOTS[2] },
      { key: 'alpha', required: true, declaration: firstAlpha },
      { key: 'zeta', required: true, declaration: ROOTS[0] },
    ]);
    expect(roots[1]?.declaration).toBe(firstAlpha);
  });

  it('strips only one leading context. prefix', () => {
    const roots = declaredContextRoots({
      context: { roots: [{ path: 'context.context.nested', primitive: 'string' }] },
    });
    expect(roots.map((entry) => entry.key)).toEqual(['context.nested']);
  });

  it('delegates declaredContextKeys to the resolved root keys', () => {
    const owner: ContextOwner = { context: { roots: ROOTS } };
    expect(declaredContextKeys(owner)).toEqual(['Beta', 'alpha', 'zeta']);
    expect(declaredContextKeys(owner)).toEqual(
      declaredContextRoots(owner).map((entry) => entry.key),
    );
  });

  it('declares the public result shape on the root door', () => {
    expectTypeOf(declaredContextRoots).returns.toEqualTypeOf<readonly DeclaredContextRoot[]>();
    expectTypeOf(declaredContextKeys).returns.toEqualTypeOf<readonly string[]>();
  });
});

describe('malformed context declarations fail closed', () => {
  it.each([
    {
      label: 'a non-object context',
      make: () => contextOwner('nope'),
      pattern: /Axiom: the artifact states context as "nope"; this runtime reads an object/,
    },
    {
      label: 'a non-array roots list',
      make: () => contextOwner({ roots: 'nope' }),
      pattern:
        /Axiom: the artifact states context\.roots as "nope"; this runtime reads a list of objects/,
    },
    {
      label: 'a context accessor',
      make: () => {
        const owner: Record<string, unknown> = {};
        Object.defineProperty(owner, 'context', {
          enumerable: true,
          get: () => ({ roots: [] }),
        });
        return owner as unknown as ContextOwner;
      },
      pattern: /Axiom: the artifact states context through an accessor or inherited member/,
    },
    {
      label: 'an inherited context member',
      make: () => {
        const owner: object = Object.create({ context: { roots: [] } });
        return owner as unknown as ContextOwner;
      },
      pattern: /Axiom: the artifact states context through an accessor or inherited member/,
    },
    {
      label: 'a roots accessor',
      make: () => {
        const context: Record<string, unknown> = {};
        Object.defineProperty(context, 'roots', {
          enumerable: true,
          get: () => [],
        });
        return contextOwner(context);
      },
      pattern:
        /Axiom: the artifact states context\.roots as nothing; this runtime reads a list of objects/,
    },
    {
      label: 'a non-object root entry',
      make: () => contextOwner({ roots: [null] }),
      pattern:
        /Axiom: the artifact states context\.roots\[0\] as null; this runtime reads an object/,
    },
    {
      label: 'a non-string root path',
      make: () => contextOwner({ roots: [{ path: 7 }] }),
      pattern:
        /Axiom: the artifact states context\.roots\[0\]\.path as 7; this runtime reads a string/,
    },
  ])('throws the receipt TypeError family for $label', ({ make, pattern }) => {
    const owner = make();
    for (const read of [
      () => declaredContextRoots(owner),
      () => declaredContextKeys(owner),
      () => admitContextRoots(owner, {}),
      () => admitContextRoots(owner, null),
      () => admitContextRoots(owner, []),
      () => admitContextRoots(owner, 'context'),
    ]) {
      let caught: unknown;
      try {
        read();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(TypeError);
      expect(caught).not.toBeInstanceOf(AxiomError);
      expect(caught instanceof Error ? caught.message : '').toMatch(pattern);
    }
  });

  it('never invokes a context or path accessor while refusing it', () => {
    let invoked = false;
    const throwing = (): never => {
      invoked = true;
      throw new Error('the declaration reader invoked an accessor');
    };
    const owner: Record<string, unknown> = {};
    Object.defineProperty(owner, 'context', { enumerable: true, get: throwing });
    expect(() => declaredContextRoots(owner as unknown as ContextOwner)).toThrow(TypeError);

    const entry: Record<string, unknown> = {};
    Object.defineProperty(entry, 'path', { enumerable: true, get: throwing });
    const withEntryAccessor = contextOwner({ roots: [entry] });
    expect(() => declaredContextKeys(withEntryAccessor)).toThrow(TypeError);
    expect(() => admitContextRoots(withEntryAccessor, {})).toThrow(TypeError);
    expect(invoked).toBe(false);
  });

  it('reads a proxied root list and entries through own data without invoking get traps', () => {
    const defect = new Error('the declaration reader invoked a get trap');
    const declaration = new Proxy(
      { path: 'region', primitive: 'string' },
      {
        get: () => {
          throw defect;
        },
      },
    );
    const roots = new Proxy([declaration], {
      get: () => {
        throw defect;
      },
    });
    const owner = contextOwner({ roots });

    expect(declaredContextRoots(owner).map((entry) => entry.key)).toEqual(['region']);
    expect(declaredContextKeys(owner)).toEqual(['region']);
    expect(admitContextRoots(owner, {})).toEqual({
      ok: false,
      refusal: { kind: 'required_roots_missing', roots: ['region'] },
    });
  });

  it.each([
    {
      label: 'context',
      pattern: /states context through an accessor or inherited member/,
      make: (defect: Error): ContextOwner =>
        new Proxy(
          { context: { roots: [] } },
          {
            getOwnPropertyDescriptor: () => {
              throw defect;
            },
          },
        ),
    },
    {
      label: 'roots',
      pattern: /context\.roots/,
      make: (defect: Error): ContextOwner => {
        const roots = new Proxy([], {
          getOwnPropertyDescriptor: () => {
            throw defect;
          },
        });
        return contextOwner({ roots });
      },
    },
    {
      label: 'nullability',
      pattern: /context\.roots\[0\]\.nullability/,
      make: (defect: Error): ContextOwner => {
        const entry = new Proxy(
          { path: 'region', primitive: 'string', nullability: 'optional' },
          {
            getOwnPropertyDescriptor: (target, property) => {
              if (property === 'nullability') throw defect;
              return Reflect.getOwnPropertyDescriptor(target, property);
            },
          },
        );
        return contextOwner({ roots: [entry] });
      },
    },
  ])('fails closed when a declaration proxy cannot describe $label', ({ make, pattern }) => {
    const defect = new Error('the declaration descriptor trap failed');
    const owner = make(defect);

    for (const read of [
      () => declaredContextRoots(owner),
      () => declaredContextKeys(owner),
      () => admitContextRoots(owner, {}),
    ]) {
      let caught: unknown;
      try {
        read();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(TypeError);
      expect(caught).not.toBe(defect);
      expect(caught instanceof Error ? caught.message : '').toMatch(pattern);
    }
  });

  it.each([
    {
      label: 'an accessor',
      make: (throwing: () => never): Record<string, unknown> => {
        const entry: Record<string, unknown> = { path: 'region', primitive: 'string' };
        Object.defineProperty(entry, 'nullability', { enumerable: true, get: throwing });
        return entry;
      },
    },
    {
      label: 'an inherited member',
      make: (): Record<string, unknown> => {
        const entry: Record<string, unknown> = Object.create({ nullability: 'optional' });
        entry['path'] = 'region';
        entry['primitive'] = 'string';
        return entry;
      },
    },
  ])('refuses nullability read through $label', ({ make }) => {
    let invoked = false;
    const throwing = (): never => {
      invoked = true;
      throw new Error('the declaration reader invoked a nullability accessor');
    };
    const owner = contextOwner({ roots: [make(throwing)] });

    for (const read of [
      () => declaredContextRoots(owner),
      () => declaredContextKeys(owner),
      () => admitContextRoots(owner, {}),
    ]) {
      expect(read).toThrow(TypeError);
      expect(read).toThrow(/context\.roots\[0\]\.nullability/);
    }
    expect(invoked).toBe(false);
  });

  it('refuses a cyclic declaration prototype chain instead of walking it forever', () => {
    const defect = new Error('the declaration prototype walk was not bounded');
    let prototypeReads = 0;
    const owner: ContextOwner = new Proxy(
      {},
      {
        getPrototypeOf: () => {
          prototypeReads += 1;
          if (prototypeReads > 1_000) throw defect;
          return owner;
        },
      },
    );

    let caught: unknown;
    try {
      declaredContextRoots(owner);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TypeError);
    expect(caught).not.toBe(defect);
    expect(prototypeReads).toBeLessThanOrEqual(130);
  });

  it.each(['context', 'nullability'] as const)(
    'refuses an inherited %s member without invoking a proxy has trap',
    (member) => {
      const defect = new Error(`the declaration reader invoked the ${member} has trap`);
      let invoked = false;
      const inherited: Record<string, unknown> =
        member === 'context'
          ? Object.create({ context: { roots: [] } })
          : Object.create({ nullability: 'optional' });
      if (member === 'nullability') {
        inherited['path'] = 'region';
        inherited['primitive'] = 'string';
      }
      const proxied = new Proxy(inherited, {
        has: () => {
          invoked = true;
          throw defect;
        },
      });
      const owner = member === 'context' ? proxied : contextOwner({ roots: [proxied] });

      for (const read of [
        () => declaredContextRoots(owner),
        () => declaredContextKeys(owner),
        () => admitContextRoots(owner, {}),
      ]) {
        expect(read).toThrow(TypeError);
        expect(read).toThrow(member === 'context' ? /states context through/ : /nullability/);
      }
      expect(invoked).toBe(false);
    },
  );
});

const NESTED_FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_title', primitive: 'string' },
  {
    fieldId: 'r_addr',
    primitive: 'record',
    fields: [
      { fieldId: 'f_city', primitive: 'string' },
      { fieldId: 'a_lines', primitive: 'array', items: { primitive: 'string' } },
      {
        fieldId: 'a_items',
        primitive: 'array',
        fields: [
          { fieldId: 'f_qty', primitive: 'integer' },
          {
            fieldId: 'r_nested',
            primitive: 'record',
            fields: [{ fieldId: 'f_deep', primitive: 'boolean' }],
          },
        ],
      },
    ],
  },
  { fieldId: 'a_tags', primitive: 'array', items: { primitive: 'string' } },
];

describe('declared field ids', () => {
  it('collects top-level, nested record and nested array members in depth-first pre-order', () => {
    expect(declaredFieldIds({ fields: NESTED_FIELDS })).toEqual([
      'f_title',
      'r_addr',
      'f_city',
      'a_lines',
      'a_items',
      'f_qty',
      'r_nested',
      'f_deep',
      'a_tags',
    ]);
  });

  it('deduplicates a repeated field id at its first position', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_dup', primitive: 'string' },
      {
        fieldId: 'r_box',
        primitive: 'record',
        fields: [
          { fieldId: 'f_dup', primitive: 'string' },
          { fieldId: 'f_other', primitive: 'string' },
        ],
      },
    ];
    expect(declaredFieldIds({ fields })).toEqual(['f_dup', 'r_box', 'f_other']);
    expect(declaredFieldIds({ fields: [] })).toEqual([]);
  });

  it('agrees with the declared field ids describeArtifact lists', () => {
    const schema: CompiledSchema = {
      schemaId: 'declared_fields_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: NESTED_FIELDS,
    };
    expect(declaredFieldIds(schema)).toEqual(
      describeArtifact(schema).fields.map((entry) => entry.field.fieldId),
    );
  });
});

const ADMIT_OWNER: ContextOwner = {
  context: {
    roots: [
      { path: 'subject.region', primitive: 'string' },
      { path: 'context.policy.exposure_cap', primitive: 'integer' },
      { path: 'applicant', primitive: 'record', nullability: 'optional' },
    ],
  },
};

const OPTIONAL_ONLY_OWNER: ContextOwner = {
  context: {
    roots: [{ path: 'applicant', primitive: 'record', nullability: 'optional' }],
  },
};

const RESERVED_PREFIX_OWNER: ContextOwner = {
  context: {
    roots: [
      { path: 'record_date.foo', primitive: 'string' },
      { path: 'record_date.bar', primitive: 'string' },
      { path: 'context.schema_version.foo', primitive: 'string' },
      { path: 'context.schema_version.bar', primitive: 'string' },
    ],
  },
};

function contextError(owner: ContextOwner, value: unknown, path?: string): AxiomError {
  try {
    toContextRoots(owner, value, path);
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the fixture input must be refused by toContextRoots');
}

describe('strict context root admission', () => {
  it.each([
    {
      label: 'flat',
      value: { 'policy.exposure_cap': 5, 'subject.region': 'US' },
      expected: { 'policy.exposure_cap': 5, 'subject.region': 'US' },
    },
    {
      label: 'nested',
      value: { policy: { exposure_cap: 5 }, subject: { region: 'US' } },
      expected: { 'policy.exposure_cap': 5, 'subject.region': 'US' },
    },
    {
      label: 'mixed with an optional root',
      value: {
        'policy.exposure_cap': 5,
        subject: { region: 'US' },
        applicant: { name: 'Aroha' },
      },
      expected: {
        'policy.exposure_cap': 5,
        'subject.region': 'US',
        applicant: { name: 'Aroha' },
      },
    },
  ])('admits valid $label context', ({ value, expected }) => {
    const admission: ContextRootsAdmission = admitContextRoots(ADMIT_OWNER, value);
    expect(admission).toEqual({ ok: true, context: expected });
  });

  it('admits flat and nested dotted roots beneath each reserved name identically', () => {
    const expected = {
      'record_date.foo': 'alpha',
      'record_date.bar': 'beta',
      'schema_version.foo': 'gamma',
      'schema_version.bar': 'delta',
    };
    const nested = {
      record_date: { foo: 'alpha', bar: 'beta' },
      schema_version: { foo: 'gamma', bar: 'delta' },
    };
    expect(toContextRoots(RESERVED_PREFIX_OWNER, expected)).toEqual(expected);
    expect(toContextRoots(RESERVED_PREFIX_OWNER, nested)).toEqual(expected);
    expect(admitContextRoots(RESERVED_PREFIX_OWNER, expected)).toEqual({
      ok: true,
      context: expected,
    });
    expect(admitContextRoots(RESERVED_PREFIX_OWNER, nested)).toEqual({
      ok: true,
      context: expected,
    });
  });

  it.each(['record_date', 'schema_version'] as const)(
    'still refuses the exact reserved root %s above dotted declarations',
    (root) => {
      const value = root === 'record_date' ? '2026-06-01' : 1;
      for (const owner of [RESERVED_PREFIX_OWNER, ADMIT_OWNER]) {
        const error = contextError(owner, { [root]: value });
        expect(error.path).toBe(`$.context.${root}`);
        expect(error.detail).toContain('supplied by the environment');
        expect(admitContextRoots(owner, { [root]: value })).toEqual({
          ok: false,
          refusal: {
            kind: 'context_refused',
            refusal: { code: error.code, path: error.path, detail: error.detail },
          },
        });
      }
    },
  );

  it('excludes exact reserved root declarations in either spelling', () => {
    const roots = declaredContextRoots({
      context: {
        roots: [
          { path: 'record_date', primitive: 'date' },
          { path: 'context.record_date', primitive: 'date' },
          { path: 'schema_version', primitive: 'integer' },
          { path: 'context.schema_version', primitive: 'integer' },
          { path: 'record_date.foo', primitive: 'string' },
          { path: 'context.schema_version.bar', primitive: 'string' },
        ],
      },
    });
    expect(roots.map((entry) => entry.key)).toEqual(['record_date.foo', 'schema_version.bar']);
  });

  it('admits an optional-only artifact given undefined', () => {
    expect(admitContextRoots(OPTIONAL_ONLY_OWNER, undefined)).toEqual({
      ok: true,
      context: undefined,
    });
    expect(admitContextRoots({}, undefined)).toEqual({ ok: true, context: undefined });
  });

  it('treats a supplied null root as present', () => {
    expect(
      admitContextRoots(ADMIT_OWNER, {
        policy: { exposure_cap: null },
        'subject.region': 'US',
      }),
    ).toEqual({
      ok: true,
      context: { 'policy.exposure_cap': null, 'subject.region': 'US' },
    });
  });

  it('refuses missing required roots in code-point order and ignores missing optional roots', () => {
    expect(admitContextRoots(ADMIT_OWNER, { 'policy.exposure_cap': 5 })).toEqual({
      ok: false,
      refusal: { kind: 'required_roots_missing', roots: ['subject.region'] },
    });
    expect(admitContextRoots(ADMIT_OWNER, {})).toEqual({
      ok: false,
      refusal: {
        kind: 'required_roots_missing',
        roots: ['policy.exposure_cap', 'subject.region'],
      },
    });
  });

  it('refuses undefined when required roots exist', () => {
    expect(admitContextRoots(ADMIT_OWNER, undefined)).toEqual({
      ok: false,
      refusal: {
        kind: 'required_roots_missing',
        roots: ['policy.exposure_cap', 'subject.region'],
      },
    });
  });

  it.each([
    {
      label: 'an undeclared key',
      value: { 'policy.exposure_cap': 5, 'subject.region': 'US', vetting: 'approved' },
      path: undefined,
      expectedPath: '$.context.vetting',
      detail: 'declares no context root `vetting`',
    },
    {
      label: 'a reserved root',
      value: { 'policy.exposure_cap': 5, 'subject.region': 'US', record_date: '2026-06-01' },
      path: undefined,
      expectedPath: '$.context.record_date',
      detail: 'supplied by the environment',
    },
    {
      label: 'a duplicate root',
      value: { 'policy.exposure_cap': 5, policy: { exposure_cap: 6 }, 'subject.region': 'US' },
      path: undefined,
      expectedPath: '$.context.policy.exposure_cap',
      detail: 'is supplied twice',
    },
    {
      label: 'a hostile accessor value',
      value: (() => {
        const source: Record<string, unknown> = {
          'policy.exposure_cap': 5,
          'subject.region': 'US',
        };
        Object.defineProperty(source, 'applicant', {
          enumerable: true,
          get: () => ({ name: 'Aroha' }),
        });
        return source;
      })(),
      path: undefined,
      expectedPath: '$.context',
      detail: 'an accessor property (applicant)',
    },
    {
      label: 'a wrong container shape',
      value: { policy: 'nope', 'subject.region': 'US' },
      path: undefined,
      expectedPath: '$.context.policy',
      detail: '`policy` must be an object',
    },
    {
      label: 'a non-object context envelope',
      value: null,
      path: undefined,
      expectedPath: '$.context',
      detail: 'context must be an object',
    },
    {
      label: 'a custom path',
      value: { 'policy.exposure_cap': 5, 'subject.region': 'US', vetting: 'approved' },
      path: 'authority.context',
      expectedPath: 'authority.context.vetting',
      detail: 'declares no context root `vetting`',
    },
  ])('maps $label refusal to a BoundaryRefusal', ({ value, path, expectedPath, detail }) => {
    const error = contextError(ADMIT_OWNER, value, path);
    expect(error.path).toBe(expectedPath);
    expect(error.detail).toContain(detail);

    const admission: ContextRootsAdmission =
      path === undefined
        ? admitContextRoots(ADMIT_OWNER, value)
        : admitContextRoots(ADMIT_OWNER, value, path);
    expect(admission).toEqual({
      ok: false,
      refusal: {
        kind: 'context_refused',
        refusal: { code: error.code, path: error.path, detail: error.detail },
      },
    });
    if (!admission.ok) {
      const refusal: ContextRootsRefusal = admission.refusal;
      expect(refusal.kind).toBe('context_refused');
    }
  });

  it('rethrows a non-AxiomError defect from the conversion', () => {
    const defect = new Error('proxy trap defect');
    const hostile = new Proxy(
      {},
      {
        ownKeys: () => {
          throw defect;
        },
      },
    );
    let caught: unknown;
    try {
      admitContextRoots(ADMIT_OWNER, hostile);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(defect);
  });
});
