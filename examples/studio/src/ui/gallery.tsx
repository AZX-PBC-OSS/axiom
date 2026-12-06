import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  FileText,
  Inbox,
  Layers,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { ReactElement } from 'react';
import {
  Button,
  Chip,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  InlineNote,
  Input,
  Menu,
  Popover,
  SectionHeader,
  Spinner,
  Tabs,
  Textarea,
  Tooltip,
} from './index.js';
import type { MenuEntry, TabItem } from './index.js';
import './gallery.css';

/**
 * The design-review artefact: every component in every state its API can express, beside the type
 * ramp, the spacing scale and the colour roles. It is also the proof of the non-negotiables — a
 * token-driven corner, no shadow, an accessible name on every icon-only control, a tab strip that keeps
 * focus, a menu that Enter opens and Escape closes, and labels that never wrap inside a control.
 *
 * "Hover" and "focus" are described rather than frozen into a fake class: a forced hover in a
 * static page is a second implementation of the state, and the real one is what should be
 * reviewed. The live controls in this page are the review.
 */

const TYPE_RAMP = [
  { token: '--ui-text-2xl', leading: '--ui-leading-2xl', size: '32', sample: 'Publish gate' },
  { token: '--ui-text-xl', leading: '--ui-leading-xl', size: '24', sample: 'Revision history' },
  { token: '--ui-text-lg', leading: '--ui-leading-lg', size: '18', sample: 'Fields and rules' },
  { token: '--ui-text-md', leading: '--ui-leading-md', size: '15', sample: 'Section heading' },
  {
    token: '--ui-text-base',
    leading: '--ui-leading-base',
    size: '13',
    sample: 'Body copy and controls',
  },
  { token: '--ui-text-sm', leading: '--ui-leading-sm', size: '12', sample: 'Help and error text' },
  { token: '--ui-text-xs', leading: '--ui-leading-xs', size: '11', sample: 'UPPERCASE LABEL' },
] as const;

const SPACING_SCALE = [
  { step: 1, px: '4' },
  { step: 2, px: '8' },
  { step: 3, px: '12' },
  { step: 4, px: '16' },
  { step: 5, px: '24' },
  { step: 6, px: '32' },
  { step: 7, px: '48' },
  { step: 8, px: '64' },
] as const;

const COLOR_ROLES = [
  { token: '--ui-bg', name: 'Page background' },
  { token: '--ui-surface', name: 'Surface' },
  { token: '--ui-sunken', name: 'Sunken' },
  { token: '--ui-line', name: 'Hairline' },
  { token: '--ui-control-line', name: 'Control boundary' },
  { token: '--ui-text', name: 'Text' },
  { token: '--ui-text-muted', name: 'Muted text' },
  { token: '--ui-accent', name: 'Accent' },
  { token: '--ui-accent-hover', name: 'Accent hover' },
  { token: '--ui-accent-soft', name: 'Accent soft' },
  { token: '--ui-on-accent', name: 'On accent' },
  { token: '--ui-danger', name: 'Danger' },
  { token: '--ui-danger-soft', name: 'Danger soft' },
  { token: '--ui-warn', name: 'Warning' },
  { token: '--ui-warn-soft', name: 'Warning soft' },
  { token: '--ui-scrim', name: 'Overlay scrim' },
] as const;

function Swatches(): ReactElement {
  return (
    <ul className="ui-gallery__swatches">
      {COLOR_ROLES.map((role) => (
        <li className="ui-gallery__swatch" key={role.token}>
          <span className="ui-gallery__swatch-chip" style={{ background: `var(${role.token})` }} />
          <span className="ui-gallery__swatch-token ui-num">{role.token}</span>
          <span className="ui-gallery__swatch-name">{role.name}</span>
        </li>
      ))}
    </ul>
  );
}

export function Gallery(): ReactElement {
  const tabs: readonly TabItem[] = [
    {
      value: 'fields',
      label: 'Fields',
      icon: Layers,
      content: (
        <p className="ui-gallery__text">
          Four fields carry the revision. The panel is the selected tab; the underline is the only
          accent in the strip.
        </p>
      ),
    },
    {
      value: 'rules',
      label: 'Rules',
      content: (
        <p className="ui-gallery__text">
          Rules are evaluated on the client. ArrowLeft and ArrowRight move selection, Home and End
          jump to either edge, and focus stays in the strip.
        </p>
      ),
    },
    {
      value: 'preview',
      label: 'Preview',
      content: (
        <p className="ui-gallery__text">
          The preview renders the compiled artifact. Switching tabs does not remount a panel that is
          already visible.
        </p>
      ),
    },
    {
      value: 'publish',
      label: 'Publish',
      disabled: true,
      content: <p className="ui-gallery__text">Publishing is unavailable until the gate passes.</p>,
    },
  ];

  const menuEntries: readonly MenuEntry[] = [
    { kind: 'label', label: 'Revision' },
    { kind: 'item', label: 'Open in editor', icon: FileText, shortcut: '↵' },
    { kind: 'item', label: 'Duplicate', icon: Copy, shortcut: '⌘D' },
    { kind: 'separator' },
    { kind: 'checkbox', id: 'show-archived', label: 'Show archived', defaultChecked: true },
    { kind: 'separator' },
    { kind: 'item', label: 'Restore revision', disabled: true },
    { kind: 'item', label: 'Delete revision', icon: Trash2, tone: 'danger' },
  ];

  return (
    <>
      <title>Axiom UI kit</title>
      <main className="ui-gallery" data-gallery>
        <div className="ui-gallery__inner">
          <header className="ui-gallery__masthead">
            <p className="ui-gallery__eyebrow">Studio foundations</p>
            <h1 className="ui-gallery__title">Axiom UI kit</h1>
            <p className="ui-gallery__lede">
              One token sheet, one set of controls, and a gallery that renders every state. The
              visual language uses the shared radius scale, a 1px hairline and a background step,
              with a single accent for the primary action, the active tab and the focus ring.
            </p>
            <div className="ui-gallery__meta">
              <Chip tone="accent">Token radii</Chip>
              <Chip>120ms</Chip>
              <Chip>WCAG AA</Chip>
              <Chip>16px icons</Chip>
            </div>
          </header>

          <section className="ui-gallery__section" aria-labelledby="foundations-heading">
            <div id="foundations-heading">
              <SectionHeader
                eyebrow="01 · Foundations"
                title="Type, spacing, colour"
                description="The type ramp pairs every size with a line-height. Spacing is the eight-step scale. Colour is named by role so a component never reaches for a shade."
              />
            </div>

            <div className="ui-gallery__grid">
              <div className="ui-gallery__panel ui-gallery__panel--wide">
                <h3 className="ui-gallery__panel-title">Type scale</h3>
                <ul className="ui-gallery__type-list">
                  {TYPE_RAMP.map((row) => (
                    <li className="ui-gallery__type-row" key={row.token}>
                      <code className="ui-gallery__type-token">{row.token}</code>
                      <span className="ui-gallery__type-size">{row.size}px</span>
                      <span
                        className="ui-gallery__type-sample"
                        style={{
                          fontSize: `var(${row.token})`,
                          lineHeight: `var(${row.leading})`,
                        }}
                      >
                        {row.sample}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Spacing scale</h3>
                <ul className="ui-gallery__spacing-list">
                  {SPACING_SCALE.map((row) => (
                    <li className="ui-gallery__spacing-row" key={row.step}>
                      <code className="ui-gallery__spacing-token">--ui-space-{row.step}</code>
                      <span className="ui-gallery__spacing-value">{row.px}px</span>
                      <span
                        className="ui-gallery__spacing-bar"
                        style={{ width: `var(--ui-space-${row.step})` }}
                      />
                    </li>
                  ))}
                </ul>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Colour roles · light</h3>
                <Swatches />
              </div>

              <div className="ui-gallery__panel ui-gallery__panel--wide">
                <h3 className="ui-gallery__panel-title">Colour roles · dark</h3>
                <p className="ui-gallery__text">
                  The same names, a different scheme. The wrapper below carries{' '}
                  <code>data-ax-scheme="dark"</code>, so a forced dark region works even when the
                  host prefers light.
                </p>
                <div className="ui-gallery__theme" data-ax-scheme="dark">
                  <div className="ui-gallery__row">
                    <Button variant="primary">Primary</Button>
                    <Button variant="secondary">Secondary</Button>
                    <Button variant="ghost">Ghost</Button>
                    <Chip tone="accent">Live</Chip>
                    <Chip>Draft</Chip>
                  </div>
                  <Swatches />
                </div>
              </div>
            </div>
          </section>

          <section className="ui-gallery__section" aria-label="Actions">
            <SectionHeader
              eyebrow="02 · Actions"
              title="Buttons and icon buttons"
              description="Buttons are 32px tall, 12px padded and never wrap. Icon buttons are 32×32 and cannot be constructed without a name."
              actions={
                <Button variant="secondary" leadingIcon={Plus}>
                  New revision
                </Button>
              }
            />

            <div className="ui-gallery__grid">
              <div className="ui-gallery__panel ui-gallery__panel--wide">
                <h3 className="ui-gallery__panel-title">Button variants</h3>
                <div className="ui-gallery__row">
                  <Button variant="primary" leadingIcon={Check}>
                    Publish revision
                  </Button>
                  <Button variant="secondary">Save draft</Button>
                  <Button variant="ghost">Cancel</Button>
                  <Button variant="danger" leadingIcon={Trash2}>
                    Discard
                  </Button>
                  <Button disabled>Disabled</Button>
                  <Button loading>Saving</Button>
                </div>
                <dl className="ui-gallery__states">
                  <div>
                    <dt>Default</dt>
                    <dd>Surface fill, hairline border, 13px medium label.</dd>
                  </div>
                  <div>
                    <dt>Hover</dt>
                    <dd>Background steps to sunken and the border to muted text.</dd>
                  </div>
                  <div>
                    <dt>Active</dt>
                    <dd>Sunken fill with the border at full text contrast.</dd>
                  </div>
                  <div>
                    <dt>Focus</dt>
                    <dd>Token-driven accent outline and offset; visible on every variant.</dd>
                  </div>
                  <div>
                    <dt>Disabled</dt>
                    <dd>Sunken fill and muted text; no opacity fade.</dd>
                  </div>
                  <div>
                    <dt>Loading</dt>
                    <dd>Spinner, aria-busy, disabled until the work settles.</dd>
                  </div>
                </dl>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Icon buttons</h3>
                <div className="ui-gallery__row">
                  <IconButton label="Search revisions" icon={Search} />
                  <IconButton label="Add revision" icon={Plus} variant="primary" />
                  <IconButton label="Revision settings" icon={Settings} variant="ghost" />
                  <IconButton label="Delete revision" icon={Trash2} variant="danger" />
                  <IconButton label="Locked action" icon={Layers} disabled />
                </div>
                <p className="ui-gallery__text">
                  Each control's only visual content is a 16px icon. Its <code>label</code> prop is
                  required by the type and becomes <code>aria-label</code>.
                </p>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Spinner</h3>
                <div className="ui-gallery__row">
                  <Spinner label="Loading revisions" />
                  <span className="ui-gallery__text">Loading revisions…</span>
                </div>
                <p className="ui-gallery__text">
                  A rotating square with token-driven corners. Reduced motion stops the rotation and
                  leaves the accent edge.
                </p>
              </div>
            </div>
          </section>

          <section className="ui-gallery__section" aria-label="Fields">
            <SectionHeader
              eyebrow="03 · Fields"
              title="Inputs, textareas and fields"
              description="Field owns the label, the help text, the error and both ARIA relationships. The control receives them through one render prop, so an id cannot drift from its label."
            />

            <div className="ui-gallery__grid">
              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Default, help and required</h3>
                <div className="ui-gallery__stack">
                  <Field
                    label="Revision label"
                    help="Shown on the publish checklist and in the change history."
                    required
                  >
                    {(control) => (
                      <Input
                        {...control}
                        placeholder="e.g. Autumn campaign"
                        leadingIcon={FileText}
                      />
                    )}
                  </Field>
                  <Field label="Record id" help="Lowercase letters, numbers and underscores.">
                    {(control) => <Input {...control} defaultValue="customer_profile" />}
                  </Field>
                </div>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Invalid</h3>
                <div className="ui-gallery__stack">
                  <Field
                    label="Revision slug"
                    error="Slugs are lowercase and cannot contain spaces."
                  >
                    {(control) => <Input {...control} defaultValue="Autumn Campaign" />}
                  </Field>
                  <Field label="Release notes" error="A note is required before publishing.">
                    {(control) => (
                      <Textarea {...control} defaultValue="Adds the vehicle section." />
                    )}
                  </Field>
                </div>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Disabled</h3>
                <div className="ui-gallery__stack">
                  <Field label="Published revision" help="Immutable once the gate passes.">
                    {(control) => <Input {...control} defaultValue="Revision 12" disabled />}
                  </Field>
                  <Field label="Locked notes">
                    {(control) => <Textarea {...control} defaultValue="Locked" disabled />}
                  </Field>
                </div>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Notes</h3>
                <div className="ui-gallery__inline-stack">
                  <InlineNote tone="info" title="Info">
                    The accent is reserved for action and selection; info stays neutral.
                  </InlineNote>
                  <InlineNote tone="warn" title="Warning">
                    Two scenarios still fail. Publish will stay blocked until they pass.
                  </InlineNote>
                  <InlineNote tone="error" title="Error">
                    The revision name is already in use by a published revision.
                  </InlineNote>
                </div>
              </div>
            </div>
          </section>

          <section className="ui-gallery__section" aria-label="Navigation and disclosure">
            <SectionHeader
              eyebrow="04 · Navigation"
              title="Tabs, menus and overlays"
              description="Radix owns focus, keyboard and ARIA for every disclosure. The kit supplies the token-rounded surface, the hairline and the type."
            />

            <div className="ui-gallery__grid">
              <div className="ui-gallery__panel ui-gallery__panel--wide">
                <h3 className="ui-gallery__panel-title">Tabs</h3>
                <Tabs label="Revision sections" defaultValue="fields" items={tabs} />
                <p className="ui-gallery__text">
                  A 2px underline marks the active tab. There is no pill, no fill and no wrap; the
                  strip scrolls horizontally before a label is allowed to break.
                </p>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Menu</h3>
                <div className="ui-gallery__menu-note">
                  <Menu label="Row actions" icon={MoreHorizontal} items={menuEntries} />
                  <span className="ui-gallery__text">Enter opens · Escape closes</span>
                </div>
                <p className="ui-gallery__text">
                  Items, a separator, a disabled item, a danger item and a checkbox item. Every
                  corner, including the checkbox tick, reads the shared radius scale.
                </p>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Dialog</h3>
                <div className="ui-gallery__row">
                  <Dialog
                    trigger={
                      <Button variant="primary" leadingIcon={Check}>
                        Publish revision
                      </Button>
                    }
                    title="Publish revision 13?"
                    description="Publishing replaces the live schema for every client that reads this schema id."
                    confirmLabel="Publish"
                    onConfirm={() => undefined}
                  >
                    <p className="ui-gallery__text ui-gallery__text--strong">
                      Three checks passed and one warning is acknowledged.
                    </p>
                    <InlineNote tone="warn" title="Live impact">
                      The mobile client will receive the new artifact on its next fetch.
                    </InlineNote>
                  </Dialog>
                  <Dialog
                    trigger={<Button variant="danger">Delete draft</Button>}
                    title="Delete this draft?"
                    description="The draft and its unpublished changes are removed. Published revisions are untouched."
                    confirmLabel="Delete draft"
                    tone="danger"
                  >
                    <p className="ui-gallery__text">
                      This cannot be undone. The revision history keeps the previous publication.
                    </p>
                  </Dialog>
                </div>
                <p className="ui-gallery__text">
                  Escape closes, focus is trapped inside and returns to the trigger, and the page
                  behind is inert.
                </p>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Popover and tooltip</h3>
                <div className="ui-gallery__row">
                  <Popover
                    title="Visible columns"
                    trigger={<Button leadingIcon={SlidersHorizontal}>Columns</Button>}
                  >
                    <p className="ui-gallery__text">
                      Choose which columns the revision table shows. Preferences are per browser.
                    </p>
                    <div className="ui-gallery__row">
                      <Chip tone="accent" icon={Check}>
                        Label
                      </Chip>
                      <Chip>Status</Chip>
                      <Chip>Updated</Chip>
                    </div>
                  </Popover>
                  <Tooltip label="Copy a canonical link to this revision">
                    <Button leadingIcon={Copy}>Copy link</Button>
                  </Tooltip>
                  <Tooltip label="Delete this revision" side="bottom">
                    <IconButton label="Delete revision" icon={Trash2} variant="ghost" />
                  </Tooltip>
                </div>
                <p className="ui-gallery__text">
                  Popover is non-modal and closes on Escape or an outside press. Tooltip describes a
                  control that already has its own name.
                </p>
              </div>
            </div>
          </section>

          <section className="ui-gallery__section" aria-label="Status and structure">
            <SectionHeader
              eyebrow="05 · Structure"
              title="Chips, headers, empty states"
              description="Small status tokens, a section header and the empty state. Each is a surface with a hairline; none is a bubble."
            />

            <div className="ui-gallery__grid">
              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Chips</h3>
                <div className="ui-gallery__row">
                  <Chip>Draft</Chip>
                  <Chip tone="accent" icon={Check}>
                    Ready
                  </Chip>
                  <Chip tone="danger" icon={AlertCircle}>
                    Blocked
                  </Chip>
                  <Chip icon={AlertTriangle}>Warning</Chip>
                </div>
                <p className="ui-gallery__text">
                  Uppercase 11px at 0.06em tracking. The word and the icon repeat the tone, so
                  colour is never the only signal.
                </p>
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Inline note tones</h3>
                <div className="ui-gallery__inline-stack">
                  <InlineNote tone="info" title="Info">
                    Import a JSON suite to replay the published baseline.
                  </InlineNote>
                  <InlineNote tone="warn" title="Warning">
                    One scenario has not been captured since the last rule change.
                  </InlineNote>
                  <InlineNote tone="error" title="Error">
                    The compiler refused the artifact: rule r_total names a missing field.
                  </InlineNote>
                </div>
              </div>

              <div className="ui-gallery__panel ui-gallery__panel--wide">
                <h3 className="ui-gallery__panel-title">Section header</h3>
                <SectionHeader
                  level={3}
                  eyebrow="Component · level 3"
                  title="A section header is the page's own hierarchy"
                  description="Eyebrow, title, description and trailing actions, separated from the content by one hairline. The gallery you are reading uses the same component."
                  actions={
                    <>
                      <Button variant="ghost">Dismiss</Button>
                      <Button variant="secondary">Edit</Button>
                    </>
                  }
                />
              </div>

              <div className="ui-gallery__panel">
                <h3 className="ui-gallery__panel-title">Empty state</h3>
                <EmptyState
                  icon={Inbox}
                  title="No revisions yet"
                  description="Create a revision from the current schema, or import a document to start the history."
                  action={
                    <Button variant="primary" leadingIcon={Plus}>
                      Create revision
                    </Button>
                  }
                />
              </div>
            </div>
          </section>

          <section className="ui-gallery__section" aria-label="Narrow column proof">
            <SectionHeader
              eyebrow="06 · Narrow"
              title="Nothing clips or wraps inside a control"
              description="At 320px the column is the page, not a fixed slab. Every button, tab and chip keeps one line; the tab strip scrolls rather than breaking a label."
            />
            <div className="ui-gallery__narrow" data-gallery-narrow>
              <h3 className="ui-gallery__narrow-title">Revision 13</h3>
              <div className="ui-gallery__row">
                <Button variant="primary">Publish</Button>
                <Button variant="secondary">Discard</Button>
              </div>
              <div className="ui-gallery__row">
                <Chip tone="accent" icon={Check}>
                  Ready
                </Chip>
                <Chip>Draft</Chip>
                <Chip tone="danger">Blocked</Chip>
              </div>
              <Tabs
                label="Narrow revision sections"
                defaultValue="fields"
                items={[
                  {
                    value: 'fields',
                    label: 'Fields',
                    content: <p className="ui-gallery__text">Four fields, one required.</p>,
                  },
                  {
                    value: 'rules',
                    label: 'Rules',
                    content: <p className="ui-gallery__text">Three rules, all passing.</p>,
                  },
                  {
                    value: 'preview',
                    label: 'Preview',
                    content: <p className="ui-gallery__text">The artifact is ready.</p>,
                  },
                ]}
              />
              <Field label="Label" help="A short field fits the column.">
                {(control) => <Input {...control} defaultValue="Autumn" />}
              </Field>
            </div>
          </section>

          <footer className="ui-gallery__footer">
            <span>Every corner reads the shared radius scale; no surface has a shadow.</span>
            <code>?ui</code>
            <span>· 1440×900 and 390×844 are the review sizes.</span>
          </footer>
        </div>
      </main>
    </>
  );
}
