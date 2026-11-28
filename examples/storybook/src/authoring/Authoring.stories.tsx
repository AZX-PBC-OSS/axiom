import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  ConditionEditor,
  RULE_TEMPLATES,
  ReferencePicker,
  RuleBuilder,
  RuleList,
  RuleMessageEditor,
  ValidationEditor,
  renameMessageKey,
} from '@azx-pbc/axiom-form-builder';
import type { ComponentProps, ReactElement } from 'react';
import { useState } from 'react';
import {
  AUTHORING_CATALOGUE,
  AUTHORING_CONTEXT,
  AUTHORING_MESSAGES,
} from '../fixtures/authoring.js';

/**
 * The authoring surfaces the builder and form-builder packages ship, controlled exactly as a
 * host mounts them: the story owns the state and the package reports the next value.
 *
 * The same components are mounted by `examples/studio`, which is the reference host. The Studio
 * story links at the served application so a reviewer can see them inside a real tray/canvas/
 * inspector rather than in isolation.
 */

type RuleDraft = ComponentProps<typeof RuleBuilder>['value'];
type ValidationDraft = ComponentProps<typeof ValidationEditor>['value'];
type ConditionDraft = ComponentProps<typeof ConditionEditor>['value'];
type Referable = ComponentProps<typeof ReferencePicker>['fields'];
type MessageCatalogue = ComponentProps<typeof RuleMessageEditor>['catalogue'];
type ReadableRules = ComponentProps<typeof RuleList>['rules'];

const INITIAL_RULE: RuleDraft = {
  template: 'require',
  fieldId: 'f_full_name',
  ruleId: 'r_required_name',
};

const INITIAL_VALIDATION: ValidationDraft = {
  fieldId: 'f_total_area',
  operator: 'greater_than',
  operand: { kind: 'value', text: '0' },
};

const INITIAL_CONDITION: ConditionDraft = {
  kind: 'and',
  operands: [
    { kind: 'predicate', predicate: INITIAL_VALIDATION },
    {
      kind: 'predicate',
      predicate: {
        fieldId: 'f_notes',
        operator: 'is_not_empty',
      },
    },
  ],
};

const RULES: ReadableRules = [
  {
    ruleId: 'r_required_name',
    kind: 'required',
    scope: 'field',
    expr: 'true',
    fieldId: 'f_full_name',
    severity: 'block',
    messageKey: 'msg.required_name',
  },
  {
    ruleId: 'r_total_area_positive',
    kind: 'validate',
    scope: 'field',
    expr: 'f_total_area > 0',
    fieldId: 'f_total_area',
    severity: 'block',
    messageKey: 'msg.total_area_positive',
  },
  {
    ruleId: 'r_email_shape',
    kind: 'validate',
    scope: 'field',
    expr: 'is_email(f_email)',
    fieldId: 'f_email',
    severity: 'warn',
    messageKey: 'msg.email_shape',
  },
];

const REFERABLE: Referable = [
  {
    fieldId: 'f_full_name',
    label: 'Full name',
    pageLabel: 'Survey details',
  },
  {
    fieldId: 'f_email',
    label: 'Email address',
    pageLabel: 'Survey details',
  },
  {
    fieldId: 'f_total_area',
    label: 'Total area (m²)',
    pageLabel: 'Survey details',
    sectionLabel: 'Measurements',
  },
  {
    fieldId: 'f_notes',
    label: 'Notes',
    pageLabel: 'Survey details',
  },
];

function RuleBuilderSurface(): ReactElement {
  const [draft, setDraft] = useState<RuleDraft>(INITIAL_RULE);
  // Committing appends the rule the builder describes, so a reviewer sees what the press did
  // rather than a button that reports nothing.
  const [committed, setCommitted] = useState<readonly RuleDraft[]>([]);
  return (
    <div className="sb-surface">
      <RuleBuilder
        value={draft}
        context={AUTHORING_CONTEXT}
        onChange={setDraft}
        onCommit={() => {
          setCommitted((previous) => [...previous, draft]);
        }}
      />
      <p className="sb-picked">
        Template: {RULE_TEMPLATES.find((entry) => entry.id === draft.template)?.label}
      </p>
      <ul className="sb-picked" data-committed-rules="">
        {committed.map((rule, index) => (
          <li key={`${rule.template}:${String(index)}`}>
            {`Committed ${String(index + 1)}: ${
              RULE_TEMPLATES.find((entry) => entry.id === rule.template)?.label ?? rule.template
            }`}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RuleListSurface(): ReactElement {
  // Editing picks the rule and removing deletes it, so the list a reviewer sees is the list the
  // actions produced: a no-op here would teach an authoring seam that does nothing.
  const [rules, setRules] = useState(RULES);
  const [editing, setEditing] = useState<string | undefined>(undefined);
  return (
    <div className="sb-surface">
      <RuleList
        rules={rules}
        context={AUTHORING_CONTEXT}
        messages={AUTHORING_MESSAGES}
        statuses={{
          r_required_name: 'pass',
          r_total_area_positive: 'fail',
          r_email_shape: 'not-answered',
        }}
        onEdit={(ruleId) => {
          setEditing(ruleId);
        }}
        onRemove={(ruleId) => {
          setRules((previous) => previous.filter((rule) => rule.ruleId !== ruleId));
          setEditing((previous) => (previous === ruleId ? undefined : previous));
        }}
      />
      <p className="sb-picked" data-editing-rule="">
        {editing === undefined ? 'No rule is open for editing.' : `Editing ${editing}`}
      </p>
      <p className="sb-picked" data-rule-count="">
        {`${String(rules.length)} rules remain.`}
      </p>
    </div>
  );
}

function ValidationSurface(): ReactElement {
  const [draft, setDraft] = useState<ValidationDraft>(INITIAL_VALIDATION);
  return (
    <div className="sb-surface">
      <ValidationEditor value={draft} context={AUTHORING_CONTEXT} onChange={setDraft} />
    </div>
  );
}

function ConditionSurface(): ReactElement {
  const [draft, setDraft] = useState<ConditionDraft>(INITIAL_CONDITION);
  return (
    <div className="sb-surface">
      <ConditionEditor value={draft} context={AUTHORING_CONTEXT} onChange={setDraft} />
    </div>
  );
}

function ReferenceSurface(): ReactElement {
  const [picked, setPicked] = useState('No field picked yet.');
  return (
    <div className="sb-surface">
      <ReferencePicker
        fields={REFERABLE}
        onPick={(reference) => {
          setPicked(`${reference.token} → ${reference.label} (${reference.fieldId})`);
        }}
      />
      <p className="sb-picked" data-picked="">
        {picked}
      </p>
    </div>
  );
}

function MessageSurface(): ReactElement {
  const [catalogue, setCatalogue] = useState<MessageCatalogue>(AUTHORING_CATALOGUE);
  const [messageKey, setMessageKey] = useState('msg.required_name');
  const [renameRefusal, setRenameRefusal] = useState<string | undefined>(undefined);

  const handleMessageKeyChange = (nextKey: string): void => {
    const trimmed = nextKey.trim();
    const outcome = renameMessageKey(catalogue, messageKey, nextKey);
    if (!outcome.ok) {
      setRenameRefusal(
        outcome.reason === 'collision'
          ? `Cannot rename to "${trimmed}": that message key already exists.`
          : 'Message name cannot be empty.',
      );
      return;
    }
    setCatalogue(outcome.catalogue);
    setMessageKey(trimmed);
    setRenameRefusal(undefined);
  };

  return (
    <div className="sb-surface">
      <RuleMessageEditor
        messageKey={messageKey}
        catalogue={catalogue}
        onChange={setCatalogue}
        onMessageKeyChange={handleMessageKeyChange}
      />
      {renameRefusal === undefined ? null : (
        <p className="sb-picked" role="alert" data-message-key-refusal="">
          {renameRefusal}
        </p>
      )}
    </div>
  );
}

interface AuthoringStoryArgs {
  readonly title: string;
  readonly note: string;
  readonly children: ReactElement;
}

function AuthoringStory(args: AuthoringStoryArgs): ReactElement {
  return (
    <div>
      <div className="sb-note">
        <h2>{args.title}</h2>
        <p>{args.note}</p>
      </div>
      {args.children}
    </div>
  );
}

const meta = {
  title: 'Authoring',
  component: AuthoringStory,
  parameters: {
    docs: {
      description: {
        component:
          'The controlled authoring surfaces from `@azx-pbc/axiom-form-builder`: the rule builder, the rule list, the condition and validation editors, the reference picker and the rule message editor. Each story owns its draft/state and passes the next value back, exactly as the Studio does.',
      },
    },
  },
} satisfies Meta<typeof AuthoringStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const RuleBuilderStory: Story = {
  name: 'Rule builder',
  args: {
    title: 'Rule builder',
    note: 'Choose a template, a question and (where the sentence needs it) a message name. The sentence and the expression under it are built by the compiler’s printer as the draft changes.',
    children: <RuleBuilderSurface />,
  },
};

export const RuleListStory: Story = {
  name: 'Rule list',
  args: {
    title: 'Rule list',
    note: 'Every rule as one English sentence, its status, and the canonical expression behind it. The three statuses are the kinds a host supplies after evaluating a record.',
    children: <RuleListSurface />,
  },
};

export const ValidationEditorStory: Story = {
  name: 'Validation editor',
  args: {
    title: 'Validation editor',
    note: 'One field’s check: operator, operand and the compiler’s verdict on the expression the draft builds. The expression preview is the same source the rule list prints.',
    children: <ValidationSurface />,
  },
};

export const ConditionEditorStory: Story = {
  name: 'Condition editor',
  args: {
    title: 'Condition editor',
    note: 'A condition tree: two predicates joined by `and`, editable down to each predicate’s operator and operand. The builder reuses this editor wherever a template asks a condition.',
    children: <ConditionSurface />,
  },
};

export const ReferencePickerStory: Story = {
  name: 'Reference picker',
  args: {
    title: 'Reference picker',
    note: 'The field reference search an author uses instead of typing an id. Pick a result and the token, label and id it returns are stated below; the page and section are the document’s own order.',
    children: <ReferenceSurface />,
  },
};

export const RuleMessageEditorStory: Story = {
  name: 'Rule message editor',
  args: {
    title: 'Rule message editor',
    note: 'A rule’s message key and its text in every declared locale. Renaming onto an existing catalogue key (such as msg.total_area_positive) is refused by renameMessageKey rather than merging translations; “Copy from the main language” writes only the rows that are empty.',
    children: <MessageSurface />,
  },
};
