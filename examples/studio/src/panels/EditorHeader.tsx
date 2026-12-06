import type { ThemeDensity, ThemeScheme } from '@azx-pbc/axiom-web';
import { ClipboardCheck, Redo2, Settings, Undo2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { useStudioCopy } from '../copy.js';
import { Button } from '../ui/Button.js';
import { Chip } from '../ui/Chip.js';
import { IconButton } from '../ui/IconButton.js';
import { Menu } from '../ui/Menu.js';
import type { MenuEntry } from '../ui/Menu.js';

export interface PublishedEditionBadge {
  readonly edition: number;
  readonly behaviorHash: string;
}

export type HeaderGateState = 'ready' | 'blocked' | 'refused' | 'not_ready';

export interface EditorHeaderProps {
  readonly title: string;
  readonly schemaVersion: number;
  readonly dirty: boolean;
  readonly publishedMode: boolean;
  readonly onPublishedModeChange: (next: boolean) => void;
  readonly scheme: ThemeScheme;
  readonly onScheme: (next: ThemeScheme) => void;
  readonly density: ThemeDensity;
  readonly onDensity: (next: ThemeDensity) => void;
  readonly onRequestTemplates: () => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly publishedEdition: PublishedEditionBadge | undefined;
  readonly nextEditionVersion: number | undefined;
  readonly onBumpAndPublish: (version: number) => void;
  readonly gateState: HeaderGateState;
  readonly canPublish: boolean;
  readonly onReviewReadiness: () => void;
  readonly onPublish: () => void;
}

/**
 * The document editor header: document identity, workspace settings menu, history controls,
 * readiness jump, and the primary publish action.
 */
export function EditorHeader(props: EditorHeaderProps): ReactElement {
  const copy = useStudioCopy();
  const settingsItems: readonly MenuEntry[] = [
    {
      kind: 'checkbox',
      id: 'published-mode',
      label: copy.publishedMode.toggle,
      defaultChecked: props.publishedMode,
      onCheckedChange: (checked) => props.onPublishedModeChange(checked === true),
    },
    {
      kind: 'checkbox',
      id: 'dark-theme',
      label: copy.workspace.darkThemeSwitch,
      defaultChecked: props.scheme === 'dark',
      // The menu toggles the one binary choice it can state; following the system is the settings
      // panel's three-way choice, not something an unchecked box can mean.
      onCheckedChange: (checked) => props.onScheme(checked === true ? 'dark' : 'light'),
    },
    {
      kind: 'checkbox',
      id: 'compact-density',
      label: copy.workspace.compactDensitySwitch,
      defaultChecked: props.density === 'compact',
      onCheckedChange: (checked) => props.onDensity(checked === true ? 'compact' : 'comfortable'),
    },
    { kind: 'separator' },
    { kind: 'item', label: copy.templates.back, onSelect: props.onRequestTemplates },
  ];

  const { publishedEdition, nextEditionVersion } = props;

  return (
    <header className="studio-header" data-studio-header>
      <div className="studio-header__identity">
        <span className="studio-product" aria-hidden="true">
          Axiom
        </span>
        <h1 className="studio-header__name" title={props.title}>
          {props.title}
        </h1>
        <Chip>{copy.workspace.schemaVersion(props.schemaVersion)}</Chip>
        <Chip tone={props.dirty ? 'accent' : 'neutral'}>
          {props.dirty ? copy.workspace.dirty : copy.workspace.clean}
        </Chip>
      </div>
      <div className="studio-header__actions">
        <Menu
          iconOnly
          label={copy.workspace.settings}
          icon={Settings}
          variant="ghost"
          align="end"
          items={settingsItems}
        />
        <IconButton
          label={copy.history.undo}
          icon={Undo2}
          variant="ghost"
          disabled={!props.canUndo}
          onClick={props.onUndo}
        />
        <IconButton
          label={copy.history.redo}
          icon={Redo2}
          variant="ghost"
          disabled={!props.canRedo}
          onClick={props.onRedo}
        />
        {publishedEdition === undefined ? null : (
          <span
            className="studio-published"
            data-published-edition={publishedEdition.edition}
            data-published-hash={publishedEdition.behaviorHash}
          >
            <Chip tone="accent">{copy.publish.publishedEdition(publishedEdition.edition)}</Chip>
          </span>
        )}
        {nextEditionVersion === undefined ? null : (
          <Button
            variant="ghost"
            data-bump-publish={nextEditionVersion}
            onClick={() => props.onBumpAndPublish(nextEditionVersion)}
          >
            {copy.publish.bumpAndPublish(nextEditionVersion)}
          </Button>
        )}
        <Button
          variant="ghost"
          data-readiness={props.gateState}
          aria-describedby="studio-readiness-status"
          // A checklist, not a warning: this control opens the check; the sentence and the
          // status region carry whether it passed.
          leadingIcon={ClipboardCheck}
          onClick={props.onReviewReadiness}
        >
          {copy.workspace.reviewReadiness}
        </Button>
        {/* The one publish action. It lives in the header rather than inside the Publish
            page because publishing is a document action, not a page an author has to find:
            the Tests page is where the evidence is captured and the action is still one
            click away when the gate turns green. */}
        <Button
          variant="primary"
          data-publish-action=""
          disabled={!props.canPublish}
          title={props.canPublish ? undefined : copy.publish.unavailableReason}
          aria-describedby={props.canPublish ? undefined : 'studio-publish-reason'}
          onClick={props.onPublish}
        >
          {copy.publish.action}
        </Button>
        <span className="ax-sr-only" id="studio-readiness-status">
          {props.gateState === 'ready' ? copy.readiness.pass : copy.readiness.fail}
        </span>
        {props.canPublish ? null : (
          <span className="ax-sr-only" id="studio-publish-reason">
            {copy.publish.unavailableReason}
          </span>
        )}
      </div>
    </header>
  );
}
