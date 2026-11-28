import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { FormStory } from '../fixtures/FormStory.js';
import { admitStoryArtifact } from '../fixtures/artifacts.js';

import calloutsArtifact from '../fixtures/layouts/callouts.artifact.json';
import collapsibleClosedArtifact from '../fixtures/layouts/collapsible-closed.artifact.json';
import collapsibleArtifact from '../fixtures/layouts/collapsible.artifact.json';
import columnsArtifact from '../fixtures/layouts/columns.artifact.json';
import errorSummaryArtifact from '../fixtures/layouts/error-summary.artifact.json';
import groupArtifact from '../fixtures/layouts/group.artifact.json';
import headingAndDividerArtifact from '../fixtures/layouts/heading-and-divider.artifact.json';
import sectionArtifact from '../fixtures/layouts/section.artifact.json';
import sopBlockArtifact from '../fixtures/layouts/sop-block.artifact.json';
import summaryCardArtifact from '../fixtures/layouts/summary-card.artifact.json';
import wizardArtifact from '../fixtures/layouts/wizard.artifact.json';

/**
 * The layout grammar's containers, painted by the reference adapter.
 *
 * The grammar is closed and has ten kinds (`section`, `group`, `wizard`, `step`, `field`,
 * `heading`, `callout`, `divider`, `sop_block`, `summary_card`); `tabs` is not one of them
 * (`spec/semantics/model-v1.md`, section 3: "There is no `tabs` kind"). The Tabs story below
 * states that absence rather than inventing a container the packages do not ship.
 *
 * Every fixture here is a committed artifact compiled from the matching `.schema.json` beside it
 * and admitted through `@azx-pbc/axiom-runtime`'s `readArtifact`. The browser review bundle
 * therefore never imports the compiler, while `story-artifacts-freshness.test.ts` holds every
 * committed artifact to the current CLI.
 */

const SECTION = admitStoryArtifact(sectionArtifact, 'layouts/section');
const COLUMNS = admitStoryArtifact(columnsArtifact, 'layouts/columns');
const COLLAPSIBLE = admitStoryArtifact(collapsibleArtifact, 'layouts/collapsible');
const COLLAPSIBLE_CLOSED = admitStoryArtifact(
  collapsibleClosedArtifact,
  'layouts/collapsible-closed',
);
const GROUP = admitStoryArtifact(groupArtifact, 'layouts/group');
const HEADING_AND_DIVIDER = admitStoryArtifact(
  headingAndDividerArtifact,
  'layouts/heading-and-divider',
);
const CALLOUTS = admitStoryArtifact(calloutsArtifact, 'layouts/callouts');
const SOP_BLOCK = admitStoryArtifact(sopBlockArtifact, 'layouts/sop-block');
const SUMMARY_CARD = admitStoryArtifact(summaryCardArtifact, 'layouts/summary-card');
const WIZARD = admitStoryArtifact(wizardArtifact, 'layouts/wizard');
const ERROR_SUMMARY = admitStoryArtifact(errorSummaryArtifact, 'layouts/error-summary');

const SUMMARY_INITIAL_VALUES: WireRecord = {
  f_name: 'Ada Lovelace',
};

interface LayoutStoryArgs {
  readonly schema: CompiledSchema;
  readonly initialValues?: WireRecord;
}

function LayoutStory(args: LayoutStoryArgs): ReactElement {
  return (
    <div className="sb-surface">
      <FormStory
        schema={args.schema}
        showErrors="always"
        {...(args.initialValues === undefined ? {} : { initialValues: args.initialValues })}
      />
    </div>
  );
}

const meta = {
  title: 'Layouts',
  component: LayoutStory,
  parameters: {
    docs: {
      description: {
        component:
          "All ten kinds of the closed layout grammar (`section`, `group`, `wizard`, `step`, `field`, `heading`, `callout`, `divider`, `sop_block`, `summary_card`), painted by `RenderedForm`, plus the adapter's `ErrorSummary` component. The grammar has no `tabs` kind, and the Tabs story records that rather than manufacturing one.",
      },
    },
    controls: { exclude: ['schema', 'initialValues'] },
  },
} satisfies Meta<typeof LayoutStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Section: Story = {
  args: { schema: SECTION },
  parameters: {
    docs: {
      description: {
        story:
          'One `section` at one column, holding two fields stacked in the order the layout places them.',
      },
    },
  },
};

export const Columns: Story = {
  args: { schema: COLUMNS },
  parameters: {
    docs: {
      description: {
        story:
          'One `section` authored at three columns, with a field spanning two so the spans wrap the way the layout declares rather than one per row.',
      },
    },
  },
};

export const Collapsible: Story = {
  args: { schema: COLLAPSIBLE },
  parameters: {
    docs: {
      description: {
        story:
          'A `collapsible` section with its description as the toggle summary, open on first paint and closable by the reader.',
      },
    },
  },
};

export const CollapsibleClosed: Story = {
  name: 'Collapsible (closed)',
  args: { schema: COLLAPSIBLE_CLOSED },
  parameters: {
    docs: {
      description: {
        story:
          'A `collapsible` section authored with `defaultExpanded: false`, so its disclosure control is reviewed in the collapsed state on first paint.',
      },
    },
  },
};

export const Group: Story = {
  args: { schema: GROUP },
  parameters: {
    docs: {
      description: {
        story:
          'Two `group` containers inside a section: a titled two-column date window and a collapsible access-notes group.',
      },
    },
  },
};

export const HeadingAndDivider: Story = {
  name: 'Heading and divider',
  args: { schema: HEADING_AND_DIVIDER },
  parameters: {
    docs: {
      description: {
        story:
          'A `heading` node with title and lead text above two sections separated by a `divider`.',
      },
    },
  },
};

export const Callouts: Story = {
  args: { schema: CALLOUTS },
  parameters: {
    docs: {
      description: {
        story:
          'Every declared `callout` tone (`info`, `warning`, `danger`, `success`) rendered side by side in one section.',
      },
    },
  },
};

export const SopBlock: Story = {
  name: 'SOP block',
  args: { schema: SOP_BLOCK },
  parameters: {
    docs: {
      description: {
        story:
          'A `sop_block` rendering procedural guidance chrome ahead of the section that collects the assessor name.',
      },
    },
  },
};

export const SummaryCard: Story = {
  name: 'Summary card',
  args: { schema: SUMMARY_CARD, initialValues: SUMMARY_INITIAL_VALUES },
  parameters: {
    docs: {
      description: {
        story:
          'A `summary_card` showing both a populated readout (`Customer`) and an undecided readout (`Units`) alongside its listed read-only field.',
      },
    },
  },
};

export const Wizard: Story = {
  args: { schema: WIZARD },
  parameters: {
    docs: {
      description: {
        story:
          'The checkpoint bar is `WizardCheckpoints`, mounted by the wizard container. Both steps are visible; the first two required answers are empty, so the bar states the page that still needs work.',
      },
    },
  },
};

export const ErrorSummary: Story = {
  args: { schema: ERROR_SUMMARY },
  parameters: {
    docs: {
      description: {
        story:
          'Both required rules are decided and painted immediately. The alert above the form is `ErrorSummary`, with each message linking at the control it names.',
      },
    },
  },
};

function TabsNote(): ReactElement {
  return (
    <div className="sb-note">
      <h2>Tabs is not a layout kind</h2>
      <p>
        The layout grammar is closed at ten kinds: <code>section</code>, <code>group</code>,{' '}
        <code>wizard</code>, <code>step</code>, <code>field</code>, <code>heading</code>,{' '}
        <code>callout</code>, <code>divider</code>, <code>sop_block</code> and{' '}
        <code>summary_card</code>. <code>spec/semantics/model-v1.md</code> states that there is no{' '}
        <code>tabs</code> kind, and no package exports a tab container. A host that wants tabs
        supplies a <code>LayoutComponents</code> slot for a kind it already has (two sections plus
        its own chrome), or renders its own tab strip around two <code>LayoutTree</code> trees.
      </p>
      <p>
        This story is the public-surface finding, not a missing screenshot: manufacturing a tab
        container here would demonstrate a component the tarball does not ship.
      </p>
    </div>
  );
}

export const Tabs: Story = {
  render: () => <TabsNote />,
  args: { schema: SECTION },
};
