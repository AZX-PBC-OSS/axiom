// @vitest-environment jsdom
import { useState } from 'react';
import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RuleBuilder, defaultRuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import type {
  EmittedRule,
  RuleBuilderLabels,
  RuleBuilderProps,
  RuleTemplateDraft,
  RuleTemplateId,
} from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

/**
 * The host's message is what makes a template that raises a sentence ready.
 *
 * A host with its own message control (the Studio's "Message" row) supplies the text and the
 * setter together. The builder then renders that one control, treats trimmed text as the
 * message, and never writes the human sentence into `draft.messageKey`. A template whose empty
 * message is optional still commits, with no message key at all.
 */

afterEach(cleanup);

function draftOf(template: RuleTemplateId): RuleTemplateDraft {
  const draft = defaultRuleTemplateDraft(template, CONTEXT);
  const { messageKey: _message, ruleId: _ruleId, ...rest } = draft;
  return rest;
}

/** A host-shaped harness: one draft, one message, one committed rule. */
function HostMessageHarness(props: {
  readonly template: RuleTemplateId;
  readonly initialMessage: string;
  readonly initialRuleId?: string;
  readonly initialMessageKey?: string;
  readonly onDraft?: (draft: RuleTemplateDraft) => void;
  readonly onCommit?: (rule: EmittedRule) => void;
  readonly labels?: Partial<RuleBuilderLabels> | undefined;
  readonly resetMessageOnCommit?: boolean;
}): ReactElement {
  const [draft, setDraft] = useState<RuleTemplateDraft>(() => ({
    ...draftOf(props.template),
    ...(props.initialRuleId === undefined ? {} : { ruleId: props.initialRuleId }),
    ...(props.initialMessageKey === undefined ? {} : { messageKey: props.initialMessageKey }),
  }));
  const [message, setMessage] = useState(props.initialMessage);
  return (
    <RuleBuilder
      id="new-rule"
      value={draft}
      context={CONTEXT}
      messageValue={message}
      onMessageChange={setMessage}
      labels={props.labels}
      onChange={(next) => {
        props.onDraft?.(next);
        setDraft(next);
      }}
      onCommit={(rule) => {
        props.onCommit?.(rule);
        if (props.resetMessageOnCommit !== false) setMessage('');
      }}
    />
  );
}

describe('a host-supplied message key', () => {
  it('does not reapply a legacy fixed key after switching to an optional message', () => {
    const emitted: EmittedRule[] = [];
    function LegacyKeyHarness(): ReactElement {
      const [draft, setDraft] = useState<RuleTemplateDraft>(() => ({
        ...defaultRuleTemplateDraft('check', CONTEXT),
        messageKey: 'rule.custom',
      }));
      return (
        <RuleBuilder
          value={draft}
          context={CONTEXT}
          messageKey="rule.custom"
          onChange={setDraft}
          onCommit={(rule) => emitted.push(rule)}
        />
      );
    }
    render(<LegacyKeyHarness />);

    fireEvent.change(screen.getByLabelText('What it does'), { target: { value: 'require' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).not.toHaveProperty('messageKey');
  });

  it('hides the builder key field and gates the commit on the host message', () => {
    const emitted: EmittedRule[] = [];
    // A duplicate check needs a table with columns; the fixture's first array is a tag list.
    const draft = {
      ...defaultRuleTemplateDraft('no-duplicate', CONTEXT),
      tableFieldId: 'f_items',
      columnFieldId: 'f_code',
    };

    const view = render(
      <RuleBuilder
        value={draft}
        context={CONTEXT}
        messageKey=""
        onChange={() => {}}
        onCommit={(rule) => emitted.push(rule)}
      />,
    );

    // No message in the host yet: no second key control, and Add check is not available.
    expect(screen.queryByLabelText('Message name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add check' })).toHaveProperty('disabled', true);

    view.rerender(
      <RuleBuilder
        value={draft}
        context={CONTEXT}
        messageKey="host.message"
        onChange={() => {}}
        onCommit={(rule) => emitted.push(rule)}
      />,
    );

    const add = screen.getByRole('button', { name: 'Add check' });
    expect(add).toHaveProperty('disabled', false);
    fireEvent.click(add);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.expr).toBe('is_unique(f_items, f_code)');
  });
});

describe('a host-owned message slot', () => {
  // The compile is the assertion: a half pair is not a `RuleBuilderProps`.
  const acceptsProps = (_props: RuleBuilderProps): void => undefined;

  it('refuses a message value without its change handler', () => {
    const half = {
      value: draftOf('check'),
      context: CONTEXT,
      onChange: () => undefined,
      messageValue: 'A message',
    };
    // @ts-expect-error the slot is the text and its setter together, or neither
    acceptsProps(half);
    expect(half.messageValue).toBe('A message');
  });

  it('refuses a change handler without its value', () => {
    const half = {
      value: draftOf('check'),
      context: CONTEXT,
      onChange: () => undefined,
      messageValue: undefined,
      onMessageChange: () => undefined,
    };
    // @ts-expect-error the slot is the text and its setter together, or neither
    acceptsProps(half);
    expect(typeof half.onMessageChange).toBe('function');
  });

  it('renders the one message control the host drives, at the builder id', () => {
    render(<HostMessageHarness template="check" initialMessage="" />);
    const field = screen.getByLabelText('Message');
    expect(field.id).toBe('new-rule-message');
    expect(field.getAttribute('aria-required')).toBe('true');
    // The standalone catalogue-key field would be a second question about the same thing.
    expect(screen.queryByLabelText('Message name')).toBeNull();
  });

  it('renders no message control for a template that raises none', () => {
    render(<HostMessageHarness template="calculate-formula" initialMessage="" />);
    expect(screen.queryByLabelText('Message')).toBeNull();
    expect(screen.queryByText('Message people will see')).toBeNull();
  });

  it('reports the host text without writing it into the draft', () => {
    const onDraft = vi.fn();
    render(<HostMessageHarness template="check" initialMessage="" onDraft={onDraft} />);
    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'Enter a reference.' },
    });
    expect(screen.getByLabelText('Message')).toHaveProperty('value', 'Enter a reference.');
    expect(onDraft).not.toHaveBeenCalled();
  });

  it.each(['', '   '])('keeps a required template uncommittable for %j', (message) => {
    render(<HostMessageHarness template="check" initialMessage={message} />);
    expect(screen.getByRole('button', { name: 'Add check' })).toHaveProperty('disabled', true);
    expect(screen.getByText('Give this check a message.')).toBeDefined();
  });

  it('commits a written message with the host sentinel, never the text as a key', () => {
    const emitted: EmittedRule[] = [];
    render(
      <HostMessageHarness
        template="check"
        initialMessage="  Enter a reference.  "
        onCommit={(rule) => emitted.push(rule)}
      />,
    );
    const add = screen.getByRole('button', { name: 'Add check' });
    expect(add).toHaveProperty('disabled', false);
    fireEvent.click(add);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.messageKey).toBe('host.message');
    expect(emitted[0]?.messageKey).not.toContain('Enter a reference');
  });

  it.each(['', '   '])('omits the message key from an optional template for %j', (message) => {
    const emitted: EmittedRule[] = [];
    render(
      <HostMessageHarness
        template="require"
        initialMessage={message}
        onCommit={(rule) => emitted.push(rule)}
      />,
    );
    // The optional message does not block the commit, and nothing is stored for it.
    expect(screen.getByRole('button', { name: 'Add check' })).toHaveProperty('disabled', false);
    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).not.toHaveProperty('messageKey');
  });

  it('carries the sentinel for an optional template the author wrote a message for', () => {
    const emitted: EmittedRule[] = [];
    render(
      <HostMessageHarness
        template="require"
        initialMessage="Tell us why."
        onCommit={(rule) => emitted.push(rule)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
    expect(emitted[0]?.messageKey).toBe('host.message');
  });

  it('omits a stale key for a template with no message without mutating the host draft', () => {
    const emitted: EmittedRule[] = [];
    const formula = defaultRuleTemplateDraft('calculate-formula', CONTEXT);
    if (formula.template !== 'calculate-formula') throw new Error('expected a formula draft');
    const draft = { ...formula, source: 'f_count + 1', messageKey: 'rule.stale' };
    render(
      <RuleBuilder
        value={draft}
        context={CONTEXT}
        messageValue="Stale host text"
        onMessageChange={() => undefined}
        onChange={() => undefined}
        onCommit={(rule) => emitted.push(rule)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).not.toHaveProperty('messageKey');
    expect(draft.messageKey).toBe('rule.stale');
  });

  it('previews the host message and says when there is none', () => {
    const view = render(
      <RuleBuilder
        id="new-rule"
        value={draftOf('check')}
        context={CONTEXT}
        messageValue=""
        onMessageChange={() => undefined}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByText('Message people will see')).toBeDefined();
    expect(screen.getByText('No message yet')).toBeDefined();
    view.rerender(
      <RuleBuilder
        id="new-rule"
        value={draftOf('check')}
        context={CONTEXT}
        messageValue="Enter a reference."
        onMessageChange={() => undefined}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByText('Enter a reference.')).toBeDefined();
    expect(screen.queryByText('No message yet')).toBeNull();
  });

  it('keeps the check name and message key when the template changes', () => {
    let latest: RuleTemplateDraft | undefined;
    function SwitchingHarness(): ReactElement {
      const [draft, setDraft] = useState<RuleTemplateDraft>(() => ({
        ...defaultRuleTemplateDraft('check', CONTEXT),
        ruleId: 'r_custom',
        messageKey: 'rule.custom',
      }));
      return (
        <RuleBuilder
          value={draft}
          context={CONTEXT}
          onChange={(next) => {
            latest = next;
            setDraft(next);
          }}
        />
      );
    }
    render(<SwitchingHarness />);
    fireEvent.change(screen.getByLabelText('What it does'), {
      target: { value: 'no-duplicate' },
    });
    expect(latest?.template).toBe('no-duplicate');
    expect(latest?.ruleId).toBe('r_custom');
    expect(latest?.messageKey).toBe('rule.custom');
  });

  it.each(['require', 'show-hide'] as const)(
    'drops the standalone key when the %s template hides its editor',
    (template) => {
      let latest: RuleTemplateDraft | undefined;
      const emitted: EmittedRule[] = [];
      function SwitchingHarness(): ReactElement {
        const [draft, setDraft] = useState<RuleTemplateDraft>(() => ({
          ...defaultRuleTemplateDraft('check', CONTEXT),
          messageKey: 'rule.custom',
        }));
        return (
          <RuleBuilder
            id="new-rule"
            value={draft}
            context={CONTEXT}
            onChange={(next) => {
              latest = next;
              setDraft(next);
            }}
            onCommit={(rule) => emitted.push(rule)}
          />
        );
      }
      render(<SwitchingHarness />);

      fireEvent.change(screen.getByLabelText('What it does'), { target: { value: template } });

      // The key editor belongs to the template that was left, so the key goes with it rather than
      // riding into an optional-message rule no field could show.
      expect(latest?.template).toBe(template);
      expect(latest).not.toHaveProperty('messageKey');
      expect(screen.queryByLabelText('Message name')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
      expect(emitted).toHaveLength(1);
      expect(emitted[0]).not.toHaveProperty('messageKey');
    },
  );

  it('takes host words for the message field and its preview', () => {
    render(
      <HostMessageHarness
        template="check"
        initialMessage=""
        labels={{
          message: 'Botschaft',
          messagePlaceholder: 'Text eingeben',
          messageHelp: 'Erscheint bei einem Fehler.',
          messageRequiredError: 'Bitte Text eingeben.',
          messagePreview: 'Sichtbare Botschaft',
          noMessageYet: 'Noch keine Botschaft',
        }}
      />,
    );
    expect(screen.getByLabelText('Botschaft').getAttribute('placeholder')).toBe('Text eingeben');
    expect(screen.getByText('Erscheint bei einem Fehler.')).toBeDefined();
    expect(screen.getByText('Sichtbare Botschaft')).toBeDefined();
    expect(screen.getByText('Noch keine Botschaft')).toBeDefined();
    fireEvent.blur(screen.getByLabelText('Botschaft'));
    expect(screen.getByText('Bitte Text eingeben.')).toBeDefined();
    expect(screen.queryByText('Enter the message people will see.')).toBeNull();
  });
});

describe('touched-aware inline errors', () => {
  it('never accuses a freshly mounted draft', () => {
    render(<HostMessageHarness template="check" initialMessage="" />);
    const field = screen.getByLabelText('Message');
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(document.querySelector('.axb-field__error')).toBeNull();
  });

  it('shows the invalid state after the field blur, not before', () => {
    render(<HostMessageHarness template="check" initialMessage="" />);
    const field = screen.getByLabelText('Message');
    fireEvent.click(field);
    expect(field.getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(field);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toContain('new-rule-message-error');
    expect(document.querySelector('.axb-field__error')?.textContent).toBe(
      'Enter the message people will see.',
    );
  });

  it('clears the error when the author writes the message', () => {
    render(<HostMessageHarness template="check" initialMessage="" />);
    const field = screen.getByLabelText('Message');
    fireEvent.blur(field);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(field, { target: { value: 'Enter a reference.' } });
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(document.querySelector('.axb-field__error')).toBeNull();
  });

  it('resets when the template switches to another required template', () => {
    render(<HostMessageHarness template="no-duplicate" initialMessage="" />);
    fireEvent.blur(screen.getByLabelText('Message'));
    expect(screen.getByLabelText('Message').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(screen.getByLabelText('What it does'), {
      target: { value: 'choose-from-table' },
    });
    expect(screen.getByLabelText('Message').getAttribute('aria-invalid')).toBeNull();
    expect(document.querySelector('.axb-field__error')).toBeNull();
  });

  it('stays reset when a host switches away and back to a touched template', () => {
    const view = render(
      <RuleBuilder
        id="new-rule"
        value={draftOf('check')}
        context={CONTEXT}
        messageValue=""
        onMessageChange={() => undefined}
        onChange={() => undefined}
      />,
    );
    fireEvent.blur(screen.getByLabelText('Message'));
    expect(screen.getByLabelText('Message').getAttribute('aria-invalid')).toBe('true');
    view.rerender(
      <RuleBuilder
        id="new-rule"
        value={draftOf('no-duplicate')}
        context={CONTEXT}
        messageValue=""
        onMessageChange={() => undefined}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Message').getAttribute('aria-invalid')).toBeNull();
    view.rerender(
      <RuleBuilder
        id="new-rule"
        value={draftOf('check')}
        context={CONTEXT}
        messageValue=""
        onMessageChange={() => undefined}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Message').getAttribute('aria-invalid')).toBeNull();
    expect(document.querySelector('.axb-field__error')).toBeNull();
  });

  it('resets nested field errors when an aggregate template switches', () => {
    render(<HostMessageHarness template="calculate-count" initialMessage="" />);
    fireEvent.change(
      within(screen.getByRole('group', { name: 'Condition' })).getByLabelText('Question'),
      { target: { value: 'f_qty' } },
    );
    fireEvent.change(screen.getByLabelText('Is'), { target: { value: 'greater_than' } });
    fireEvent.blur(screen.getByLabelText('Value'));
    expect(screen.getByLabelText('Value').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(screen.getByLabelText('What it does'), {
      target: { value: 'calculate-any' },
    });
    fireEvent.change(
      within(screen.getByRole('group', { name: 'Condition' })).getByLabelText('Question'),
      { target: { value: 'f_qty' } },
    );
    fireEvent.change(screen.getByLabelText('Is'), { target: { value: 'greater_than' } });
    expect(screen.getByLabelText('Value').getAttribute('aria-invalid')).toBeNull();
  });

  it('resets nested field errors when a commit starts a fresh draft in the same template', () => {
    const initial: RuleTemplateDraft = {
      template: 'check',
      validation: {
        fieldId: 'f_count',
        operator: 'greater_than',
        operand: { kind: 'value', text: '' },
      },
    };
    function CommitResetHarness(): ReactElement {
      const [draft, setDraft] = useState<RuleTemplateDraft>(initial);
      const [message, setMessage] = useState('Enter a whole number.');
      return (
        <RuleBuilder
          value={draft}
          context={CONTEXT}
          messageValue={message}
          onMessageChange={setMessage}
          onChange={setDraft}
          onCommit={() => {
            setDraft(initial);
            setMessage('');
          }}
        />
      );
    }
    render(<CommitResetHarness />);
    fireEvent.blur(screen.getByLabelText('Value'));
    expect(screen.getByLabelText('Value').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
    expect(screen.getByLabelText('Value')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Value').getAttribute('aria-invalid')).toBeNull();
  });

  it('resets after a successful commit', () => {
    render(<HostMessageHarness template="no-duplicate" initialMessage="Keep it unique." />);
    fireEvent.blur(screen.getByLabelText('Message'));
    fireEvent.click(screen.getByRole('button', { name: 'Add check' }));
    // The harness drops the message on commit, so the same template is required and empty again.
    expect(screen.getByLabelText('Message')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Message').getAttribute('aria-invalid')).toBeNull();
    expect(document.querySelector('.axb-field__error')).toBeNull();
  });
});

describe('the builder problem list and commit button', () => {
  it('describes a disabled commit button by the problem list', () => {
    render(
      <RuleBuilder
        id="new-rule"
        value={draftOf('check')}
        context={CONTEXT}
        onChange={() => undefined}
        onCommit={() => undefined}
      />,
    );
    const button = screen.getByRole('button', { name: 'Add check' });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('aria-describedby')).toBe('new-rule-problems');
    const problems = document.getElementById('new-rule-problems');
    expect(problems?.getAttribute('aria-label')).toBe('Why this check is not ready');
    // Per-keystroke lists are not alerts: they would re-announce themselves on every character.
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('names the diagnostic list distinctly from the readiness list', () => {
    const formula = defaultRuleTemplateDraft('calculate-formula', CONTEXT);
    if (formula.template !== 'calculate-formula') throw new Error('expected a formula draft');
    render(
      <RuleBuilder
        id="new-rule"
        value={{ ...formula, source: 'f_count + "a"' }}
        context={CONTEXT}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByRole('list', { name: 'Problems with this condition' })).toBeDefined();
  });
});
