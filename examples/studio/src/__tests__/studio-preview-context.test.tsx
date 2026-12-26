// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { compilePreview } from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  PreviewCompileResult,
  PreviewSuccess,
} from '@azx-pbc/axiom-builder';
import type { ContextRoot, WireValue } from '@azx-pbc/axiom-runtime';
import { StudioPreview } from '../preview-pane.js';
import { previewContextOf } from '../preview/context.js';

/**
 * The preview's hydrated host context.
 *
 * A draft preview runs the same rules as the published form, so a rule that reads a declared
 * context root must see the host's hydrated fact instead of folding to `UNKNOWN`. The pane
 * projects that context onto the previewed artifact's own declared roots, so a host holding
 * facts for several artifacts and the environment's reserved roots never breaks the preview.
 */

afterEach(cleanup);

const CAP_EXPRESSION = 'f_quantity <= context.policy.exposure_cap';

/** One draft whose check depends on a declared context root. */
function contextCapDocument(rootPath: string, expression: string): AuthoringDocument {
  return {
    schemaId: 'preview_context_cap',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    context: {
      roots: [{ path: rootPath, primitive: 'integer', nullability: 'required' }],
    },
    fields: [
      {
        fieldId: 'f_quantity',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'field.f_quantity',
      },
    ],
    layout: [{ kind: 'field', fieldId: 'f_quantity' }],
    rules: [
      {
        ruleId: 'r_within_cap',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_quantity',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'rule.r_within_cap',
        expr: expression,
      },
    ],
    messages: {
      'field.f_quantity': { en: 'Quantity' },
      'rule.r_within_cap': { en: 'The quantity exceeds the approved cap.' },
    },
  };
}

function previewOf(document: AuthoringDocument): PreviewSuccess {
  const preview = compilePreview(document);
  if (!preview.ok) {
    throw new Error(`the fixture produced no preview: ${JSON.stringify(preview.diagnostics)}`);
  }
  return preview;
}

function mountLive(
  document: AuthoringDocument,
  options: {
    readonly initialValues?: Readonly<Record<string, WireValue>>;
    readonly context?: Readonly<Record<string, unknown>>;
  } = {},
): HTMLElement {
  const { container } = render(
    <StudioPreview
      document={document}
      initialValues={options.initialValues ?? {}}
      locale="en"
      onValueChange={() => undefined}
      preview={previewOf(document)}
      {...(options.context === undefined ? {} : { context: options.context })}
    />,
  );
  return container;
}

describe('the preview’s hydrated host context', () => {
  it.each(['policy.exposure_cap', 'context.policy.exposure_cap'])(
    'evaluates the rule with context supplied for declared root %s',
    (rootPath) => {
      const container = mountLive(contextCapDocument(rootPath, CAP_EXPRESSION), {
        initialValues: { f_quantity: 8 },
        context: { policy: { exposure_cap: 5 } },
      });

      expect(
        within(screen.getByRole('alert')).getByText('The quantity exceeds the approved cap.'),
      ).toBeDefined();
      expect(container.querySelector('[data-preview-ready="true"]')).toBeNull();

      fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '3' } });
      expect(screen.queryByRole('alert')).toBeNull();
      expect(container.querySelector('[data-preview-ready="true"]')).not.toBeNull();
    },
  );

  it('drops undeclared and reserved host context keys before mounting the preview', () => {
    const container = mountLive(contextCapDocument('context.policy.exposure_cap', CAP_EXPRESSION), {
      initialValues: { f_quantity: 3 },
      context: {
        policy: { exposure_cap: 5, undeclared_member: 'ignored' },
        undeclared_root: 'ignored',
        record_date: '2026-06-01',
        schema_version: 1,
      },
    });

    expect(container.querySelector('[data-studio-preview="live"]')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.querySelector('[data-preview-ready="true"]')).not.toBeNull();
  });

  it('rejects a non-object where a declared root needs navigation', () => {
    const preview = previewOf(contextCapDocument('policy.exposure_cap', CAP_EXPRESSION));

    expect(() => previewContextOf(preview.contextRoots, { policy: null })).toThrow(
      '`policy` must be an object',
    );
  });

  it('keeps an object-valued declared root whole, including an undeclared member', () => {
    const roots: readonly ContextRoot[] = [{ path: 'context.customer', primitive: 'record' }];

    expect(previewContextOf(roots, { customer: { name: 'Aroha', tier: 'gold' } })).toEqual({
      customer: { name: 'Aroha', tier: 'gold' },
    });
  });

  it('orders overlapping declarations declared-before-prefix', () => {
    const roots: readonly ContextRoot[] = [
      { path: 'customer', primitive: 'record' },
      { path: 'customer.name', primitive: 'string' },
    ];

    expect(previewContextOf(roots, { customer: { name: 'Aroha', tier: 'gold' } })).toEqual({
      customer: { name: 'Aroha', tier: 'gold' },
    });
    expect(previewContextOf(roots, { 'customer.name': 'Tane' })).toEqual({
      'customer.name': 'Tane',
    });
    expect(
      previewContextOf(roots, {
        customer: { name: 'Aroha' },
        'customer.name': 'Tane',
      }),
    ).toEqual({
      customer: { name: 'Aroha' },
      'customer.name': 'Tane',
    });
  });

  it('folds the rule to UNKNOWN when hydrated context is omitted', () => {
    const container = mountLive(contextCapDocument('policy.exposure_cap', CAP_EXPRESSION), {
      initialValues: { f_quantity: 3 },
    });

    expect(container.querySelector('[data-studio-preview="live"]')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.querySelector('[data-preview-ready="true"]')).toBeNull();
  });

  it('mounts a draft with no context roots when the host supplies context', () => {
    const document = {
      schemaId: 'preview_no_context_roots',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
      ],
      layout: [{ kind: 'field', fieldId: 'f_note' }],
      messages: { 'field.f_note': { en: 'Note' } },
    } satisfies AuthoringDocument;

    const container = mountLive(document, {
      initialValues: { f_note: 'hello' },
      context: {
        policy: { exposure_cap: 5 },
        record_date: '2026-06-01',
      },
    });

    expect(container.querySelector('[data-studio-preview="live"]')).not.toBeNull();
    expect(within(container).getByLabelText('Note')).toHaveProperty('value', 'hello');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('evaluates the kept fallback preview with context scoped to its declared roots', () => {
    const kept = previewOf(contextCapDocument('policy.exposure_cap', CAP_EXPRESSION));
    const brokenDocument = contextCapDocument('policy.current_cap', 'f_quantity <=');
    const broken: PreviewCompileResult = compilePreview(brokenDocument);
    if (broken.ok) throw new Error('the broken fixture unexpectedly compiled');

    const { container } = render(
      <StudioPreview
        document={brokenDocument}
        fallback={kept}
        initialValues={{ f_quantity: 8 }}
        locale="en"
        onValueChange={() => undefined}
        preview={broken}
        context={{
          policy: { exposure_cap: 5, undeclared_member: 'ignored' },
          undeclared_root: 'ignored',
        }}
      />,
    );

    const stale = container.querySelector<HTMLElement>('[data-studio-preview="stale"]');
    expect(stale).not.toBeNull();
    if (stale === null) throw new Error('the kept preview painted no stale form');
    expect(
      within(within(stale).getByRole('alert')).getByText('The quantity exceeds the approved cap.'),
    ).toBeDefined();
  });
});
