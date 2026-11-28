// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { DiagnosticList } from '../refusal-view.js';

/**
 * The build and publish diagnostics take focus when they arrive.
 *
 * A per-control refusal steals focus to the panel that caused it, and the source problem list
 * does the same keyed on code, path and detail. The compiler diagnostics a build or a publish
 * attempt reports are the same kind of arrival for a keyboard or screen-reader author, so the
 * region focuses on a new diagnostic set and stays silent when the draft builds.
 */

afterEach(cleanup);

const FIRST: SchemaDiagnostic = {
  code: 'EXPR_PARSE_ERROR',
  path: '$.rules[0].expr',
  detail: 'the expression stops mid-comparison',
};

const SECOND: SchemaDiagnostic = {
  code: 'EXPR_PARSE_ERROR',
  path: '$.rules[0].expr',
  detail: 'the expression names a field the draft does not declare',
};

describe('the diagnostic list', () => {
  it('renders nothing when the draft builds', () => {
    const { container } = render(<DiagnosticList diagnostics={[]} label="Build" />);
    expect(container.querySelector('[data-diagnostics-list]')).toBeNull();
  });

  it('takes focus when build diagnostics arrive', () => {
    const { container } = render(<DiagnosticList diagnostics={[FIRST]} label="Build" />);
    const region = container.querySelector('[data-diagnostics-list]');
    expect(region).not.toBeNull();
    expect(document.activeElement).toBe(region);
  });

  it('takes focus again when a new diagnostic set arrives', () => {
    const rendered = render(<DiagnosticList diagnostics={[FIRST]} label="Build" />);
    const region = rendered.container.querySelector('[data-diagnostics-list]');
    expect(document.activeElement).toBe(region);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    expect(document.activeElement).not.toBe(region);
    rendered.rerender(<DiagnosticList diagnostics={[SECOND]} label="Build" />);
    expect(document.activeElement).toBe(
      rendered.container.querySelector('[data-diagnostics-list]'),
    );
  });
});
