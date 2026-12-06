// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompiledRule, CompiledSchema, ScreenReason } from '@azx-pbc/axiom-runtime';
import { FormProvider, useFormState, useFormatMessage } from '@azx-pbc/axiom-react';
import type { FieldError, FormSummary, MessageFormatter } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * A screen's authored sentence and reasons survive compilation and reach the text a host paints.
 *
 * The document declares a sentence on the screen and two reasons, one of them interpolating a
 * bound value. A host paints the summary by translating each key through the artifact's own
 * catalogue — the same `useFormatMessage` door a control uses — so the assertion is over the
 * text a reader sees, not over a key a host would have to guess. A screen that declares no
 * message still reaches the summary under its rule id, so a missing translation is visible
 * rather than silently empty.
 */

const FIELDS: CompiledSchema['fields'] = [
  { fieldId: 'f_open', primitive: 'string', control: 'text' },
];

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'screen.region_locked': { en: 'This office is closed for submissions.' },
  'reason.branch_closed': { en: 'The {branch} branch has no capacity.' },
  'reason.review_required': { en: 'A reviewer must open this record.' },
};

const MESSAGE_RULE: Readonly<Record<string, unknown>> = {
  ruleId: 'r_region_locked',
  kind: 'screen',
  scope: 'record',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'screen.region_locked',
  expr: 'false',
  referWhen: 'true',
  reasons: [
    {
      code: 'BRANCH_CLOSED',
      messageKey: 'reason.branch_closed',
      when: 'true',
      params: { branch: '"North"' },
    },
    { code: 'REVIEW_REQUIRED', messageKey: 'reason.review_required', when: 'true' },
  ],
};

/**
 * A screen the compiler cannot emit: it requires a screen's `messageKey`. A hand-held artifact —
 * an older revision, a schema a JavaScript host assembled — may still omit it, and the summary
 * must show the screen's identity rather than an empty sentence then.
 */
const UNMESSAGED_SCHEMA: CompiledSchema = {
  schemaId: 'react_unmessaged_screen_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: [
    {
      ruleId: 'r_no_message',
      kind: 'screen',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    } satisfies CompiledRule,
  ],
};

/** One authored document, compiled by the compiler the host's build runs. */
function compileOrThrow(rule: Readonly<Record<string, unknown>>): CompiledSchema {
  const result = compile(
    JSON.stringify({
      schemaId: 'react_screen_message_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      primaryScreenId: rule['ruleId'],
      fields: FIELDS,
      messages: MESSAGES,
      rules: [rule],
    }),
  );
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

const ACCESS = [{ fieldId: 'f_open', access: 'read_write' }] as const;

/** The text one blocking reason paints, translated through the artifact's catalogue. */
function textOf(error: FieldError, translate: MessageFormatter): string {
  switch (error.kind) {
    case 'screen':
      return [
        translate(error.messageKey),
        ...error.reasons.map((reason) => translate(reason.messageKey, reason.params)),
      ].join(' ');
    default:
      return error.kind;
  }
}

interface Log {
  readonly summaries: FormSummary[];
  readonly lines: string[];
}

function MessageReader({ log }: { readonly log: Log }): ReactElement {
  const summary = useFormState();
  const translate = useFormatMessage();
  log.summaries.push(summary);
  const lines = summary.errors.map((error) => textOf(error, translate));
  for (const line of lines) log.lines.push(line);
  return (
    <section role="alert" data-summary="">
      {lines.map((line, index) => (
        <p key={`${String(index)}-${line}`} data-error="">
          {line}
        </p>
      ))}
    </section>
  );
}

function mount(compiled: CompiledSchema): {
  readonly log: Log;
  readonly container: HTMLElement;
} {
  const log: Log = { summaries: [], lines: [] };
  const { container } = render(
    <FormProvider compiled={compiled} initialValues={{ f_open: 'open' }} access={ACCESS}>
      <MessageReader log={log} />
    </FormProvider>,
  );
  return { log, container };
}

function summaryOf(log: Log): FormSummary {
  const summary = log.summaries.at(-1);
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

function screenErrors(summary: FormSummary): readonly FieldError[] {
  return summary.errors.filter((error) => error.kind === 'screen');
}

describe('a screen that declares a message and reasons', () => {
  it('carries the authored sentence and every reason to the summary a host renders', () => {
    const { log, container } = mount(compileOrThrow(MESSAGE_RULE));
    const errors = screenErrors(summaryOf(log));
    expect(errors).toHaveLength(1);
    const error = errors[0];
    if (error?.kind !== 'screen') throw new Error('the summary carried no screen error');

    expect(error.messageKey).toBe('screen.region_locked');
    const reasons: readonly ScreenReason[] = [
      {
        code: 'BRANCH_CLOSED',
        messageKey: 'reason.branch_closed',
        params: { branch: 'North' },
      },
      { code: 'REVIEW_REQUIRED', messageKey: 'reason.review_required' },
    ];
    expect(error.reasons).toEqual(reasons);

    // The rendered text, not just the keys: the authored sentence and both reasons, with the
    // reason's own bound value interpolated.
    expect(container.textContent).toContain('This office is closed for submissions.');
    expect(container.textContent).toContain('The North branch has no capacity.');
    expect(container.textContent).toContain('A reviewer must open this record.');
  });
});

describe('a screen that declares no message', () => {
  it('falls back to the rule id so a missing translation is visible', () => {
    const { log, container } = mount(UNMESSAGED_SCHEMA);
    const errors = screenErrors(summaryOf(log));
    expect(errors).toHaveLength(1);
    const error = errors[0];
    if (error?.kind !== 'screen') throw new Error('the summary carried no screen error');

    expect(error.messageKey).toBe('r_no_message');
    expect(error.reasons).toEqual([]);
    expect(container.textContent).toContain('r_no_message');
  });
});
