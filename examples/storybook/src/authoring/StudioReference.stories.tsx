import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactElement } from 'react';

/**
 * The Studio is the reference host for the authoring surfaces.
 *
 * It is a private example application, not part of this Storybook build: it owns a tray,
 * canvas and inspector that the packages deliberately do not ship. The story links at the
 * served application (the same build the Studio's Playwright lane drives) so a reviewer can
 * open the components inside the host that proves them.
 */

const STUDIO_URL = 'http://localhost:5173/';

function StudioReference(): ReactElement {
  return (
    <div className="sb-note">
      <h2>Axiom Admin Studio</h2>
      <p>
        The Studio mounts the rule builder, rule list, condition and validation editors, the
        reference picker and the message editor inside its own workings — an outline, an editor pane
        and a live preview. It is the host the packages were designed against, and the authoring
        surfaces above are the same components without that shell.
      </p>
      <h3>Open the reference host</h3>
      <p>
        Run <code>pnpm --dir examples/studio dev</code> (or serve its build with{' '}
        <code>pnpm --dir examples/studio build &amp;&amp; pnpm --dir examples/studio serve</code>),
        then open the application:
      </p>
      <p>
        <a className="sb-studio-link" href={STUDIO_URL}>
          Open the Studio at {STUDIO_URL}
        </a>
      </p>
      <p>
        A link rather than an iframe: the Studio is a separate example build with its own Vite dev
        server, and embedding a localhost frame in a static Storybook build would make the review
        surface depend on a process it does not start.
      </p>
    </div>
  );
}

const meta = {
  title: 'Reference host/Studio',
  component: StudioReference,
  parameters: {
    docs: {
      description: {
        component:
          'The reference Admin Studio at `examples/studio`, the host that mounts the authoring surfaces inside a tray, canvas and inspector. Served by its own example build; linked rather than framed so this static storybook has no localhost dependency.',
      },
    },
  },
} satisfies Meta<typeof StudioReference>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Studio: Story = {};
