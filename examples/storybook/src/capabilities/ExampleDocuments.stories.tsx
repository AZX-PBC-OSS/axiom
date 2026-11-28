import type { Meta, StoryObj } from '@storybook/react-vite';
import { toEvaluationRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { FormStory } from '../fixtures/FormStory.js';
import { exampleDocument } from '../fixtures/example-documents.js';
import type { ExampleDocument } from '../fixtures/example-documents.js';
import { editableAccess, maskedDisplayOf } from '../fixtures/artifacts.js';

/**
 * One story per capability document under `spec/corpus/example`.
 *
 * Each story reads the authored `schema.json` and the vector that `test/examples` evaluates.
 * The document is compiled by the storybook's copy of the published compiler, so a reviewer is
 * looking at the same form the suite proves rather than a reconstruction. The record in the
 * story is the vector's record; the controls on a field therefore start from the case the
 * expected report describes.
 */

function StoryFor(args: { readonly name: string; readonly locale?: string }): ReactElement {
  const document: ExampleDocument = exampleDocument(args.name);
  const initialValues = toEvaluationRecord(document.schema, document.input.values);
  const store = document.store;
  const env = store === undefined ? document.env : { ...document.env, lookup: store };
  return (
    <FormStory
      schema={document.schema}
      initialValues={initialValues}
      access={document.input.access ?? editableAccess(document.schema)}
      maskedDisplay={maskedDisplayOf(document.schema)}
      {...(document.input.context === undefined ? {} : { context: document.input.context })}
      {...(args.locale === undefined ? {} : { locale: args.locale })}
      env={env}
      showErrors="always"
    />
  );
}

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
  title: 'Capability documents',
  component: CapabilityStory,
  parameters: {
    docs: {
      description: {
        component:
          'The corpus index: one story per document under spec/corpus/example, compiled from its authored schema.json and seeded with the vector each end-to-end test evaluates. The tour is the Capabilities group, which walks the behaviours over the business-process artifacts the product ships; this group is the index of small documents that pin one capability each, so a reviewer can open the case a rule, a table or an access decision is proved by.',
      },
    },
  },
} satisfies Meta<typeof CapabilityStory>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Where to start, and what this group is.
 *
 * Two groups used to teach branching, conditional requirements, rows and totals, access, a
 * deferred check and the locale switch twice. The Capabilities group is the tour; this one is the
 * index of the corpus documents behind it, and the first story says so rather than leaving a
 * reviewer to work out which of the two they are looking at.
 */
export const WhereToStart: Story = {
  args: {
    title: 'This group indexes the corpus; the tour is under Capabilities',
    note: 'Each story below opens one committed document from spec/corpus/example with the record its own vector starts from. Open Capabilities for the same behaviours walked through the business-process artifacts the Web example serves and the suite proves, and come back here to see the small document a single capability is pinned by.',
    children: (
      <p className="sb-picked">
        The tour: Storybook sidebar → Capabilities. The index: the stories below.
      </p>
    ),
  },
};

export const Branching: Story = {
  args: {
    title: 'A follow-up page that exists only inside the branch',
    note: 'The follow-up fields live in a section whose visibleWhen is the switch. Switch it off and both fields leave the screen; the vector starts with the branch on.',
    children: <StoryFor name="branching" />,
  },
};

export const ConditionalField: Story = {
  args: {
    title: 'A field shown only while its condition holds',
    note: 'The notes field is declared visibleWhen the switch is on. The vector carries a note the rule refuses; turn the switch off and the same value stops blocking because the control is not painted.',
    children: <StoryFor name="conditional-field" />,
  },
};

export const ConditionalRequired: Story = {
  args: {
    title: 'A requirement that is conditional on another answer',
    note: 'The badge identifier is requiredWhen the switch asks for a badge. The vector leaves it empty with the switch on, so the requirement fires and the gate names the missing answer.',
    children: <StoryFor name="conditional-required" />,
  },
};

export const ArrayOfRecords: Story = {
  args: {
    title: 'Two rows, one row-scoped rule, and the row it names',
    note: 'The quantity minimum fails on L2 only. The row identity is the natural f_line_code key, so the report names the row rather than the position.',
    children: <StoryFor name="array-records" />,
  },
};

export const ComputedField: Story = {
  args: {
    title: 'A row total and the grand total derived from it',
    note: 'The row totals and the grand total are the engine’s values. Clear a unit price and the affected total becomes UNKNOWN with no substituted zero.',
    children: <StoryFor name="computed-field" />,
  },
};

export const AccessReadWrite: Story = {
  args: {
    title: 'A read-only reference and a masked secret',
    note: 'The reference is read_only and paints its value; the secret is masked, so the echo the record computes for it is UNKNOWN and the value never reaches the report. The answer field is read_write.',
    children: <StoryFor name="access" />,
  },
};

export const DeferredCheck: Story = {
  args: {
    title: 'A server check the device defers',
    note: 'The amount is over the server limit. At the client tier the rule is DEFERRED, readiness is a handoff, and the server decides; the same document at the server tier names the failing rule.',
    children: <StoryFor name="deferred-check" />,
  },
};

export const HostContext: Story = {
  args: {
    title: 'A condition whose value comes from the host',
    note: 'The region root is declared context, supplied by the host and used by the rule. Without it the rule is UNKNOWN and readiness is UNDETERMINED — the form is undecided, not wrong.',
    children: <StoryFor name="context" />,
  },
};

export const Localisation: Story = {
  args: {
    title: 'The same message in English and Spanish',
    note: 'The rule names a plural message. The story renders the Spanish catalogue; the report states the same key and count in both locales.',
    children: <StoryFor name="localisation" locale="es" />,
  },
};

export const TaxAndTotals: Story = {
  args: {
    title: 'A record with an effective-dated tax lookup',
    note: 'The postal code resolves a rate from the pinned tax table as of the record date, and the lines compute the subtotal, tax and total the vector’s report states. Change the ZIP to one the table does not hold and the rate, tax and total become UNKNOWN rather than a zero.',
    children: <StoryFor name="tax-and-totals" />,
  },
};
