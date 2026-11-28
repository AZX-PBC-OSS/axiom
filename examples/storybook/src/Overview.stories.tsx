import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactElement } from 'react';

/**
 * The map of the review surface.
 *
 * A reviewer who opens Storybook should know which package each group belongs to and what the
 * stories are allowed to assume. The surface is deliberately narrow: every story imports the
 * packages' public doors, and no story reaches into `src` or a test helper.
 */
function Overview(): ReactElement {
  return (
    <div className="sb-note">
      <h2>Axiom review surface</h2>
      <p>
        Controls stories mount every member of the runtime&rsquo;s closed <code>CONTROLS</code>{' '}
        tuple through <code>@azx-pbc/axiom-web</code>&rsquo;s <code>RenderedForm</code>, and Layouts
        add the authored section, wizard and error-summary grammar, which has no <code>tabs</code>{' '}
        kind; the Tabs story records that public-surface fact. Capabilities replay the committed
        business-process artifacts, and Authoring mounts <code>@azx-pbc/axiom-form-builder</code>.
        The Studio at <code>examples/studio</code> is the reference host that puts those surfaces in
        a shell.
      </p>
      <p>
        Every story imports a package&rsquo;s public <code>exports</code> door, and no story reaches
        into <code>src</code> or a test helper. Storybook is a private workspace application: it is
        not in a tarball, and no package manifest depends on it. The accessibility addon runs axe in
        the panel; <code>pnpm storybook:a11y</code> sweeps every built story iframe and fails on any
        violation, and <code>pnpm storybook:build</code> makes a story that stops compiling a
        failing gate.
      </p>
    </div>
  );
}

const meta = {
  title: 'Overview',
  component: Overview,
  parameters: {
    docs: {
      description: {
        component:
          'The map of the Storybook review surface: which package each group exercises and the public-surface limits the stories state rather than fake.',
      },
    },
  },
} satisfies Meta<typeof Overview>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Introduction: Story = {};
