import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { FormStory, SessionInspector } from '../fixtures/FormStory.js';
import {
  artifactNamed,
  editableAccess,
  maskedDisplayOf,
  startingValues,
} from '../fixtures/artifacts.js';
import type { WireRecord } from '@azx-pbc/axiom-runtime';

/**
 * The capability forms: the documents that prove the engine's claims, mounted as live sessions.
 *
 * Each story reads a committed artifact from the repository's corpus through the example
 * package's fixture door. Nothing here authors a second form: the record, the rules and the
 * messages are the bytes the compiler emitted and the Node harness proves.
 */

const BRANCHING = artifactNamed('branching-form');
const ROW_TOTALS = artifactNamed('row-totals');
const HOME_INSPECTION = artifactNamed('home-inspection');
const REQUEST_INFO = artifactNamed('request-info');
const SIGNUP = artifactNamed('signup');

const BRANCHING_START = startingValues('branching-form', BRANCHING);
const ROW_TOTALS_START = startingValues('row-totals', ROW_TOTALS);
const HOME_INSPECTION_START = startingValues('home-inspection', HOME_INSPECTION);
const REQUEST_INFO_START = startingValues('request-info', REQUEST_INFO);
const SIGNUP_START = startingValues('signup', SIGNUP);

/** The branch switched on, with the follow-up answers still empty. */
const BRANCH_SHOWN: WireRecord = { ...BRANCHING_START, f_follow_up_requested: true };

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

/** A host's own access answer: one value only the server may write, one the reader may. */
const ACCESS_SCHEMA: CompiledSchema = {
  schemaId: 'story_access',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_server',
      primitive: 'string',
      control: 'text',
      labelKey: 'access.server',
    },
    {
      fieldId: 'f_answer',
      primitive: 'string',
      control: 'text',
      labelKey: 'access.answer',
      descriptionKey: 'access.answer.help',
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'access.title',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_server', colSpan: 1 },
        { kind: 'field', fieldId: 'f_answer', colSpan: 1 },
      ],
    },
  ],
  messages: {
    'access.title': { en: message('Access read / write') },
    'access.server': { en: message('Reference (read-only)') },
    'access.answer': { en: message('Your answer (read/write)') },
    'access.answer.help': {
      en: message('The server already holds the reference; this session may write the answer.'),
    },
  },
  locales: ['en'],
  defaultLocale: 'en',
};

interface CapabilityStoryArgs {
  readonly title: string;
  readonly note: string;
  readonly children: ReactElement;
}

function CapabilityStory(args: CapabilityStoryArgs): ReactElement {
  return (
    <div>
      <div className="sb-note">
        <h2>{args.title}</h2>
        <p>{args.note}</p>
      </div>
      <div className="sb-surface">{args.children}</div>
    </div>
  );
}

const meta = {
  title: 'Capabilities',
  component: CapabilityStory,
  parameters: {
    docs: {
      description: {
        component:
          'The tour: branching, conditional field and conditional required, an array of records with a computed total, the access read/write split, a deferred server check, options driven by another field and an RTL locale, over the committed business-process artifacts rather than reconstructions. The Capability documents group indexes the small corpus document each of these behaviours is pinned by.',
      },
    },
  },
} satisfies Meta<typeof CapabilityStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Branching: Story = {
  args: {
    title: 'A page that exists only inside the branch',
    note: 'Switch "Follow-up requested" on: the follow-up page appears in the checkpoint bar and the section inside the first page appears with it. The switch is the only input the branch reads.',
    children: (
      <FormStory
        schema={BRANCHING}
        initialValues={BRANCHING_START}
        access={editableAccess(BRANCHING)}
        maskedDisplay={maskedDisplayOf(BRANCHING)}
      />
    ),
  },
};

export const ConditionalField: Story = {
  args: {
    title: 'A field that is present only when its condition holds',
    note: 'The record `f_follow_up` is declared with `visibleWhen: f_follow_up_requested == true`. The story starts with the switch on, so the two members exist; switch it off and they leave the page and the submission.',
    children: (
      <FormStory
        schema={BRANCHING}
        initialValues={BRANCH_SHOWN}
        access={editableAccess(BRANCHING)}
        maskedDisplay={maskedDisplayOf(BRANCHING)}
      />
    ),
  },
};

export const ConditionalRequired: Story = {
  args: {
    title: 'A requirement that is conditional on the same predicate',
    note: 'The follow-up members are empty and `requiredWhen` is true, so both announce their catalogue messages. Switch the branch off and the requirements are no longer decided.',
    children: (
      <FormStory
        schema={BRANCHING}
        initialValues={BRANCH_SHOWN}
        access={editableAccess(BRANCHING)}
        maskedDisplay={maskedDisplayOf(BRANCHING)}
        showErrors="always"
      />
    ),
  },
};

export const ArrayOfRecordsWithTotal: Story = {
  args: {
    title: 'A table of rows and the total computed from it',
    note: '`r_amount_total` is `sum(r in f_rows: r.f_amount)` and `r_approved_rows` counts the approved rows. Add, remove or edit a row and the computed values follow; the total is a value the engine derives, not host arithmetic.',
    children: (
      <FormStory
        schema={ROW_TOTALS}
        initialValues={ROW_TOTALS_START}
        access={editableAccess(ROW_TOTALS)}
        maskedDisplay={maskedDisplayOf(ROW_TOTALS)}
      />
    ),
  },
};

export const AccessReadWrite: Story = {
  args: {
    title: 'One reference the server owns, one answer this session owns',
    note: "The first binding is `read_only`: it paints a static reading and cannot be written. The second is `read_write`: the input accepts a value. The access answer is the provider's, exactly as a host receives it from its own authorisation decision.",
    children: (
      <FormStory
        schema={ACCESS_SCHEMA}
        initialValues={{ f_server: 'INSP-2026-0042', f_answer: null }}
        access={[
          { fieldId: 'f_server', access: 'read_only' },
          { fieldId: 'f_answer', access: 'read_write' },
        ]}
      />
    ),
  },
};

export const DeferredCheck: Story = {
  args: {
    title: 'A server check the device defers instead of guessing',
    note: 'The home-inspection artifact carries `evaluateOn: "server"` rules. This session runs at the client tier, so `hasDeferredChecks` is true and the verdict is not claimed as final. The inspector below the form reads the session\'s own answer.',
    children: (
      <FormStory
        schema={HOME_INSPECTION}
        initialValues={HOME_INSPECTION_START}
        access={editableAccess(HOME_INSPECTION)}
        maskedDisplay={maskedDisplayOf(HOME_INSPECTION)}
        env={{ tier: 'client' }}
      >
        <SessionInspector />
      </FormStory>
    ),
  },
};

export const ContextDrivenOptions: Story = {
  args: {
    title: 'Options that come from another answer',
    note: 'In request-info, `f_ranking` declares `optionSource: { kind: "field", fieldId: "f_favourites" }`. Add a favourite in the tags field and the ranking field\'s domain becomes that list: the options are the record, not a second catalogue.',
    children: (
      <FormStory
        schema={REQUEST_INFO}
        initialValues={REQUEST_INFO_START}
        access={editableAccess(REQUEST_INFO)}
        maskedDisplay={maskedDisplayOf(REQUEST_INFO)}
      />
    ),
  },
};

export const RtlLocale: Story = {
  args: {
    title: 'The same document in an RTL locale',
    note: 'The signup artifact declares `ar` in its catalogue. Passing `locale="ar"` gives the form `lang="ar"` and `dir="rtl"` from the runtime\'s vendored direction map; the words, the labels and the layout all run right to left.',
    children: (
      <FormStory
        schema={SIGNUP}
        initialValues={SIGNUP_START}
        access={editableAccess(SIGNUP)}
        maskedDisplay={maskedDisplayOf(SIGNUP)}
        locale="ar"
      />
    ),
  },
};
