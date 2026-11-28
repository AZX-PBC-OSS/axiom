import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { FormStory } from '../fixtures/FormStory.js';
import { admitStoryArtifact } from '../fixtures/artifacts.js';

import largeOptionsArtifact from '../fixtures/scale/large-options.artifact.json';
import rowsArtifact from '../fixtures/scale/rows.artifact.json';

/**
 * The reference renderer at sizes a committed corpus document never reaches.
 *
 * Both scale fixtures are committed artifacts compiled from the matching `.schema.json` files and
 * admitted through `@azx-pbc/axiom-runtime`'s `readArtifact`: a 120-option domain, a hundred-row
 * repeating record and the same record with no rows at all. Keeping them precompiled avoids
 * bundling the schema compiler into the Storybook browser bundle, while
 * `story-artifacts-freshness.test.ts` holds every artifact to the current CLI.
 */

/** How long the generated repeating record is. */
const ROW_COUNT = 100;

const LARGE_DOMAIN = admitStoryArtifact(largeOptionsArtifact, 'scale/large-options');
const LINES = admitStoryArtifact(rowsArtifact, 'scale/rows');

/** The generated hundred-row record, built in code so the count is the constant above. */
const HUNDRED_ROWS: WireRecord = {
  f_lines: Array.from({ length: ROW_COUNT }, (_, index) => {
    const ordinal = String(index + 1).padStart(3, '0');
    return {
      f_line_code: `L${ordinal}`,
      f_description: `Generated line ${ordinal}`,
      f_quantity: 1,
      f_unit_price: { minor: '1250', currency: 'AUD', scale: 2 },
    };
  }),
};

interface ScaleStoryArgs {
  readonly schema: CompiledSchema;
  readonly initialValues?: WireRecord;
}

function ScaleStory(args: ScaleStoryArgs): ReactElement {
  return (
    <div className="sb-surface">
      <FormStory
        schema={args.schema}
        {...(args.initialValues === undefined ? {} : { initialValues: args.initialValues })}
      />
    </div>
  );
}

const meta = {
  title: 'Scale',
  component: ScaleStory,
  parameters: {
    docs: {
      description: {
        component:
          'Three scale fixtures, not committed business-process corpus artifacts: a 120-option domain, a hundred-row repeating record and the same record with zero rows. Their schemas are precompiled and held to the current CLI by a freshness gate so the review bundle never ships the compiler.',
      },
    },
    // The compiled document and its generated record are what a story *is* here, not a knob: the
    // three stories differ, and no editor over a `CompiledSchema` would author one. They stay args
    // so each story names its own fixture, and out of the controls panel entirely.
    controls: { exclude: ['schema', 'initialValues'] },
  },
} satisfies Meta<typeof ScaleStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const LargeOptionDomain: Story = {
  name: 'Generated 120-option domain',
  args: { schema: LARGE_DOMAIN },
  parameters: {
    docs: {
      description: {
        story:
          'One select whose declared domain holds 120 options, so a reader can see how a wide declared domain paints and scrolls.',
      },
    },
  },
};

export const HundredRowRecord: Story = {
  name: 'Generated hundred-row record',
  args: { schema: LINES, initialValues: HUNDRED_ROWS },
  parameters: {
    docs: {
      description: {
        story:
          'The repeating record starts with 100 generated rows, each carrying a computed line total.',
      },
    },
  },
};

export const ZeroRowTable: Story = {
  name: 'Generated zero-row table',
  args: { schema: LINES, initialValues: { f_lines: [] } },
  parameters: {
    docs: {
      description: {
        story:
          'The same repeating record committed with no rows, so the empty table is the state painted rather than assumed.',
      },
    },
  },
};
