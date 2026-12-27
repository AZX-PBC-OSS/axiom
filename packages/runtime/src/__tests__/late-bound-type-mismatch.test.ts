import { describe, expect, it } from 'vitest';
import {
  LateBoundTypeMismatch,
  RUNTIME_DIAGNOSTIC_CODES,
  createEngine,
  diagnosticDoc,
  evaluate,
  fieldKey,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  CompiledRule,
  CompiledSchema,
  ExprNode,
  OptionDomainEntry,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * A host can hand the runtime a value that contradicts the declaration it is read into. The
 * value is not a form error: it never became a value of the declared domain, so the rule that
 * read it stays `UNKNOWN` and the report names the host bug under its own code.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const literal = (domain: 'string' | 'integer', value: WireValue): ExprNode => ({
  kind: 'literal',
  domain,
  value,
});

function contextRule(): CompiledRule {
  return {
    ruleId: 'r_tenant',
    kind: 'validate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm',
    expr: { kind: 'compare', op: '==', args: [path('context.tenant'), literal('string', 'acme')] },
  };
}

function contextSchema(): CompiledSchema {
  return {
    schemaId: 'late_bound_context',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [],
    context: { roots: [{ path: 'tenant', primitive: 'string', nullability: 'required' }] },
    messages: { m: { en: 'A tenant is required.' } },
    rules: [contextRule()],
  };
}

describe('the late-bound host code', () => {
  it('is part of the runtime vocabulary a host branches on', () => {
    expect(RUNTIME_DIAGNOSTIC_CODES).toContain('LATE_BOUND_TYPE_MISMATCH');
    const doc = diagnosticDoc('LATE_BOUND_TYPE_MISMATCH');
    expect(doc.severity).toBe('block');
    expect(doc.messageKey).toBe('runtime.late_bound_type_mismatch');
    expect(doc.fix).toContain('host bug');
    expect(doc.fix).toContain('host should log it');
  });

  it('names the operand path, both domains and the host origin when a context root disagrees', () => {
    const report = evaluate(contextSchema(), { values: {}, context: { tenant: 42 } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.status).toBe('UNKNOWN');
    const diagnostic = report.diagnostics.find(
      (entry) => entry.code === 'LATE_BOUND_TYPE_MISMATCH',
    );
    expect(diagnostic?.ruleId).toBe('r_tenant');
    expect(diagnostic?.params?.['path']).toContain('context.tenant');
    expect(diagnostic?.params?.['declaredDomain']).toBe('string');
    expect(diagnostic?.params?.['receivedDomain']).toBe('integer');
    expect(diagnostic?.params?.['origin']).toBe('host');
  });

  it('is catchable when a dataset column holds a value of another domain', () => {
    let caught: unknown;
    try {
      new MemoryLookupStore([
        {
          tableId: 't_codes',
          tableVersion: 1,
          binding: 'behavior',
          kind: 'lookup',
          hitPolicy: 'UNIQUE',
          columns: [
            { columnId: 'c_code', primitive: 'decimal', role: 'key' },
            { columnId: 'c_label', primitive: 'string', role: 'output' },
          ],
          rows: [{ rowId: 'r1', key: ['hello'], output: { c_label: 'x' } }],
        },
      ]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(LateBoundTypeMismatch);
    if (!(caught instanceof LateBoundTypeMismatch)) return;
    expect(caught.code).toBe('LATE_BOUND_TYPE_MISMATCH');
    expect(caught.declaredDomain).toBe('decimal');
    expect(caught.receivedDomain).toBe('string');
    expect(caught.origin).toBe('host');
    expect(caught.path.endsWith('key[0]')).toBe(true);
    expect(caught.detail).toContain('table t_codes column c_code');
  });

  const DOMAIN_ENTRIES: readonly (readonly [string, OptionDomainEntry])[] = [
    ['bare OptionItem array', [{ value: 42, labelKey: 'm.option' }]],
    ['incomplete OptionDomain', { items: [{ value: 42, labelKey: 'm.option' }], complete: false }],
  ];

  it.each(DOMAIN_ENTRIES)(
    'is reported when a host-loaded %s offers another domain',
    (_label, entry) => {
      const compiled: CompiledSchema = {
        schemaId: 'late_bound_options',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_pick',
            primitive: 'string',
            control: 'select',
            optionSource: { kind: 'host', sourceId: 's_pick' },
          },
        ],
      };
      const engine = createEngine(compiled, {
        input: { values: {} },
        ports: {
          optionDomains: new Map([[fieldKey({ fieldId: 'f_pick' }), entry]]),
        },
      });
      const report = engine.report();
      expect(report.status).toBe('UNKNOWN');
      const diagnostic = report.diagnostics.find(
        (entry) => entry.code === 'LATE_BOUND_TYPE_MISMATCH',
      );
      expect(diagnostic?.params?.['path']).toBe('$.options.f_pick[0]');
      expect(diagnostic?.params?.['declaredDomain']).toBe('string');
      expect(diagnostic?.params?.['receivedDomain']).toBe('integer');
      expect(diagnostic?.params?.['origin']).toBe('host');
    },
  );
});
