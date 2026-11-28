// @vitest-environment jsdom
import { FormProvider } from '@azx-pbc/axiom-react';
import type {
  AccessEntry,
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import { FIXTURES, admitFixture } from '@azx-pbc/example-shared/fixtures';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';
import { FormCopyContext, formCopy } from '@azx-pbc/axiom-web';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ValidationPanel } from '../panels';
import type { SessionFacts } from '../view-types';

/** The result list paints the readiness disposition, never a second access decision. */
afterEach(cleanup);

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const path = (name: string): ExprNode => ({ kind: 'path', path: name });
const SECRET_IS_OPEN: ExprNode = {
  kind: 'compare',
  op: '==',
  args: [path('f_secret'), { kind: 'literal', domain: 'string', value: 'open' }],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_text', access: 'read_write' },
  { fieldId: 'f_flag', access: 'masked' },
  { fieldId: 'f_secret', access: 'masked' },
];

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

function schema(rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 's_validation_skipped',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_text', primitive: 'string', control: 'text', labelKey: 'l.text' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox', labelKey: 'l.flag' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'l.secret' },
    ],
    rules,
    messages: {
      'l.text': { en: message('Text') },
      'l.flag': { en: message('Flag') },
      'l.secret': { en: message('Secret') },
      'm.required': { en: message('Text is required') },
      'm.gate': { en: message('Gate') },
      'm.item': { en: message('Secret item') },
      'm.screen': { en: message('Screen') },
    },
  };
}

const REQUIRED: CompiledRule = {
  ruleId: 'r_required',
  kind: 'required',
  scope: 'field',
  fieldId: 'f_text',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm.required',
  expr: path('f_flag'),
};

const GATE: CompiledRule = {
  ruleId: 'r_gate',
  kind: 'gate',
  scope: 'record',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm.gate',
  expr: TRUE,
  gate: {
    hard: false,
    onReadOnlyError: 'warn',
    items: [{ itemId: 'i_secret', messageKey: 'm.item', expr: SECRET_IS_OPEN }],
  },
};

const SCREEN: CompiledRule = {
  ruleId: 'r_screen',
  kind: 'screen',
  scope: 'record',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'm.screen',
  expr: SECRET_IS_OPEN,
};

function admitted(): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === 'access-handover');
  if (source === undefined) throw new Error('no access-handover fixture');
  const admission = admitFixture(source);
  if (admission.kind !== 'ready') throw new Error('the access-handover fixture was refused');
  return admission;
}

function mount(rules: readonly CompiledRule[]): HTMLElement {
  const artifact = schema(rules);
  const fixture = { ...admitted(), artifact };
  const facts: SessionFacts = {
    artifact,
    env: { tier: 'client' },
    context: {},
    access: { access: ACCESS },
    fixture,
    locale: 'en',
    principal: 'referrer',
    online: false,
  };
  const { container } = render(
    <FormCopyContext.Provider value={formCopy('en')}>
      <FormProvider
        compiled={artifact}
        initialValues={{ f_flag: true, f_secret: 'open' }}
        access={ACCESS}
        showErrors="always"
      >
        <ValidationPanel facts={facts} />
      </FormProvider>
    </FormCopyContext.Provider>,
  );
  const panel = container.querySelector<HTMLElement>('[data-validation-view]');
  if (panel === null) throw new Error('no validation panel painted');
  return panel;
}

describe('the Validation panel and access-skipped checks', () => {
  it('does not call an all-skipped rule list a list where every rule passed', () => {
    const panel = mount([REQUIRED]);
    expect(panel.querySelector('[data-check-summary]')?.textContent).toBe(
      '0 checks pass, 0 fail, 0 not answered.',
    );
    expect(panel.textContent).not.toContain('r_required');
    expect(panel.textContent).not.toContain('Every reported rule passed.');
  });

  it('omits skipped gate items and screens but keeps the gate policy’s own pass', () => {
    const panel = mount([GATE, SCREEN]);
    expect(panel.querySelector('[data-check-summary]')?.textContent).toBe(
      '1 check passes, 0 fail, 0 not answered.',
    );
    const gate = panel.querySelector('[data-gate="r_gate"]');
    // `onReadOnlyError: warn` is the gate's own decided answer. Its unreadable item is not a
    // second pass or an open question, and the access-skipped screen is absent as well.
    expect(gate?.textContent).toContain('OPEN');
    expect(gate?.textContent).not.toContain('i_secret');
    expect(gate?.textContent).not.toContain('UNKNOWN');
    expect(panel.querySelector('[data-screen="r_screen"]')).toBeNull();
    expect(panel.textContent).not.toContain('r_screen');
  });
});
