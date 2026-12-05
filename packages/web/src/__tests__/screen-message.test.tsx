// @vitest-environment jsdom
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type {
  CompiledMessage,
  CompiledSchema,
  ScreenReasonDeclaration,
} from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { ErrorSummary, RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A failed screen states the artifact's own sentence and reasons, not its rule id.
 *
 * `ScreenFieldError` carries the authored `messageKey` and every reason the screen declared. A
 * host that printed the id — as the reference host used to — put `r_screen` in front of a user.
 * The projection falls back to the id only when the artifact declared no message, which is the
 * one case where the id is the best available text.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const TEXTS: Readonly<Record<string, string>> = {
  'l.note': 'Note',
  'l.section': 'Record',
  'm.screen': 'This record is on hold',
  'm.reason_one': 'Proof of address is missing',
  'm.reason_two': 'The supporting document is stale',
  r_screen_fallback: 'A review is required',
};
const translate = (key: string): string => TEXTS[key] ?? key;

const REASONS: readonly ScreenReasonDeclaration[] = [
  {
    code: 'PROOF_MISSING',
    messageKey: 'm.reason_one',
    when: { kind: 'literal', domain: 'boolean', value: true },
  },
  {
    code: 'DOCUMENT_STALE',
    messageKey: 'm.reason_two',
    when: { kind: 'literal', domain: 'boolean', value: true },
  },
];

function documentWith(messageKey: string | undefined): CompiledSchema {
  return {
    schemaId: 'theme_screen_message',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
    rules: [
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        ...(messageKey === undefined ? {} : { messageKey }),
        expr: { kind: 'literal', domain: 'boolean', value: false },
        reasons: REASONS,
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
      },
    ],
    messages: {
      'l.note': { en: message('Note') },
      'l.section': { en: message('Record') },
      'm.screen': { en: message('This record is on hold') },
      'm.reason_one': { en: message('Proof of address is missing') },
      'm.reason_two': { en: message('The supporting document is stale') },
      r_screen_fallback: { en: message('A review is required') },
    },
  };
}

function Submit(): ReactElement {
  const form = useForm();
  return (
    <button
      type="button"
      onClick={() => {
        void form.handleSubmit(() => undefined);
      }}
    >
      Submit
    </button>
  );
}

async function failedSummary(compiled: CompiledSchema): Promise<string> {
  render(
    <FormProvider
      compiled={compiled}
      initialValues={{ f_note: '' }}
      access={[{ fieldId: 'f_note', access: 'read_write' }]}
      idPrefix="screen"
    >
      <ErrorSummary fields={compiled.fields} translate={translate} />
      <RenderedForm fields={compiled.fields} translate={translate} />
      <Submit />
    </FormProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
  const summary = await screen.findByRole('alert');
  return summary.textContent ?? '';
}

describe('a screen’s authored message', () => {
  it('shows the sentence and both reasons, and never the rule id as text', async () => {
    const text = await failedSummary(documentWith('m.screen'));
    expect(text).toContain('This record is on hold');
    expect(text).toContain('Proof of address is missing');
    expect(text).toContain('The supporting document is stale');
    expect(text).not.toContain('r_screen');
    // One screen and its two declared reasons are three lines, not a second copy from the
    // binding-error projection of the same screen.
    expect(screen.getByRole('alert').querySelectorAll('li')).toHaveLength(3);
  });

  it('announces the failed screen before submit reveal', async () => {
    const compiled = documentWith('m.screen');
    render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_note: '' }}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        idPrefix="screen-waiting"
        showErrors="submit"
      >
        <ErrorSummary fields={compiled.fields} translate={translate} />
        <RenderedForm fields={compiled.fields} translate={translate} />
      </FormProvider>,
    );

    const summary = await screen.findByRole('alert');
    expect(summary.querySelectorAll('li')).toHaveLength(3);
    expect(summary.textContent).toContain('This record is on hold');
  });

  it('falls back to the screen id when the artifact declares no message', async () => {
    const text = await failedSummary(documentWith(undefined));
    expect(text).not.toBe('');
    expect(text).toContain('r_screen');
    expect(text).toContain('Proof of address is missing');
  });
});
