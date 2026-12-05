// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { FormProvider } from '@azx-pbc/axiom-react';
import { ACCESS, SCHEMA, VALUES, cleanup, e, fireEvent, render, screen } from './support.js';
import { AnnouncedSummary, TextField } from './host.js';

afterEach(cleanup);

/**
 * Inline field failures announce politely while the submission summary owns `role="alert"`.
 *
 * Inline field errors are already associated with their input through `aria-describedby`, so
 * assertive announcements interrupt the reader on every edit and duplicate the submission summary's
 * own alert on a refused submit.
 */

describe('an inline field failure', () => {
  it('is not an assertive announcement', () => {
    render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          showErrors: 'touched',
          idPrefix: 'politeness',
        },
        e('div', null, e(TextField, { fieldId: 'f_note' })),
      ),
    );
    const input = screen.getByLabelText('Note');
    fireEvent.blur(input);
    const errorId = input.getAttribute('aria-describedby');
    expect(errorId).not.toBeNull();
    const failure = document.getElementById(String(errorId));
    expect(failure).not.toBeNull();
    expect(failure?.textContent).toContain('required');
    const assertive =
      failure?.getAttribute('role') === 'alert' ||
      failure?.getAttribute('aria-live') === 'assertive';
    expect(assertive, 'the inline failure is an assertive announcement').toBe(false);
    expect(failure?.getAttribute('aria-live')).toBe('polite');
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('reserves role="alert" for the submission-time error summary', () => {
    render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          showErrors: 'touched',
          idPrefix: 'summary-check',
        },
        e('div', null, e(TextField, { fieldId: 'f_note' }), e(AnnouncedSummary, null)),
      ),
    );
    const input = screen.getByLabelText('Note');
    fireEvent.blur(input);
    const alerts = [...document.querySelectorAll('[role="alert"]')];
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.hasAttribute('data-summary')).toBe(true);
    const errorId = input.getAttribute('aria-describedby');
    expect(errorId).not.toBeNull();
    expect(document.getElementById(String(errorId))?.getAttribute('aria-live')).toBe('polite');
  });
});
