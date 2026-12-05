import type { AuthoringDocument, LayoutPath } from '@azx-pbc/axiom-builder';
import { layoutIndex } from '@azx-pbc/axiom-builder';
import { documentNames, useStudioCopy } from '../copy.js';
import { documentLocales } from '../studio/translations.js';
import { sectionAnchorId } from '../studio/navigation.js';
import { useCompactShell } from '../studio/viewport.js';
import type { CommandHandler } from '../studio/authoring.js';
import { Button } from '../ui/Button.js';
import type { InspectorChange } from '@azx-pbc/axiom-form-builder';
import type { ReactElement, ReactNode } from 'react';
import { useState } from 'react';
import { Canvas } from './Canvas.js';
import { Rail } from './Rail.js';
import { addContainer, addFieldFor, addTableFor, collapseKey, insertionPoint } from './commands.js';
import { TableTile } from './TableSheet.js';
import { Tray } from './Tray.js';
import type { TrayAddItem } from './Tray.js';
import type { EditorSelection } from './selection.js';
import type { TableColumnDraft } from './table-columns.js';
import { TRAY_ITEMS } from './tray-items.js';
import type { TrayContainerItem, TrayFieldItem, TrayTableItem } from './tray-items.js';

/** Structural tiles surfaced in the compact bar when the desktop tray column is unmounted. */
const STRUCTURE_ITEMS: readonly (TrayContainerItem | TrayTableItem)[] = TRAY_ITEMS.filter(
  (item): item is TrayContainerItem | TrayTableItem =>
    item.kind === 'container' || item.kind === 'table',
);

/**
 * The Questions page: a 200px tray, the canvas, and a 340px rail that is mounted only when a row
 * is selected.
 *
 * The three columns are one grid with no gap. That is the whole width contract: the canvas is the
 * free track, so its width is the container minus the tray and minus the rail exactly when the
 * rail is open, and nothing is positioned over it.
 */

export interface QuestionsPageProps {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly selection: EditorSelection | undefined;
  readonly note: string | undefined;
  /** The draft refusal, shown above the canvas rows while the Questions tab is active. */
  readonly notice?: ReactNode;
  readonly onSelect: (selection: EditorSelection | undefined) => void;
  readonly onCommand: CommandHandler;
  readonly onInspectorChange: (change: InspectorChange) => void;
  readonly onOpenChecks: () => void;
  /** A note the page states instead of dispatching, or `undefined` to clear it. */
  readonly onNote: (note: string | undefined) => void;
}

/** The page. */
export function QuestionsPage(props: QuestionsPageProps): ReactElement {
  const copy = useStudioCopy();
  // One catalogue read for every name this page mints into the document: the shapes it adds and
  // the tables, pages and sections it names are written in the document's own language.
  const generated = documentNames(props.document);
  // A table sheet holds its initial draft in this language. Re-key its desktop and compact mounts
  // when source changes the language so a closed sheet cannot keep the previous defaults.
  const documentLocale = props.document.defaultLocale ?? documentLocales(props.document)[0] ?? 'en';
  const compact = useCompactShell();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string): void => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const openPath = (path: LayoutPath): void => {
    const node = layoutIndex(props.document).nodeAt(path);
    const key = node === undefined ? path.join('.') : collapseKey(node);
    setCollapsed((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  };
  /** The reason a wizard cannot take a question yet, stated where the author asked for one. */
  const noteStepNeeded = (): void => {
    props.onNote(copy.editor.addPageBeforeQuestion);
  };
  const add = (item: TrayAddItem): void => {
    props.onNote(undefined);
    if (item.kind === 'container' && props.document.fields.length === 0) {
      props.onNote(copy.editor.addQuestionBeforeContainer);
      return;
    }
    // A page is the wizard's own child, so the tile states where it goes: it joins the wizard the
    // document already has, or opens one. Every other block lands relative to the selection.
    if (item.kind === 'container' && item.container === 'page') {
      const added = addContainer(props.document, item, undefined);
      for (const command of added.commands) props.onCommand(command);
      props.onSelect({ kind: 'container', path: added.path });
      return;
    }
    // The tray places relative to the selection: after a selected question, inside a selected
    // container, and at the top level only when nothing is selected. A wizard form refuses the
    // top level, so the old "always append at the root" made a selected question a trap.
    const target = insertionPoint(
      props.document,
      props.selection,
      props.locale,
      copy.editor.canvas,
    );
    if (target.kind === 'stepNeeded') {
      noteStepNeeded();
      return;
    }
    if (item.kind === 'field') {
      const added = addFieldFor(item, props.document, target.parent, target.index);
      for (const command of added.commands) props.onCommand(command);
      props.onSelect({ kind: 'field', fieldId: added.fieldId });
      if (target.parent !== undefined) openPath(target.parent);
      return;
    }
    const added = addContainer(props.document, item, target.parent);
    for (const command of added.commands) props.onCommand(command);
    props.onSelect({ kind: 'container', path: added.path });
    if (target.parent !== undefined) openPath(target.parent);
  };
  /**
   * The table sheet's commit: the declaration, its columns, and the row the canvas selects.
   *
   * The sheet has already asked for the columns, so this is the same one-click placement every
   * other tile gets. A table appended inside a section keeps the section open, which is why the
   * target path is opened after the store has accepted the command.
   */
  const addTable = (name: string, columns: readonly TableColumnDraft[]): void => {
    props.onNote(undefined);
    const target = insertionPoint(
      props.document,
      props.selection,
      props.locale,
      copy.editor.canvas,
    );
    if (target.kind === 'stepNeeded') {
      noteStepNeeded();
      return;
    }
    const added = addTableFor(props.document, name, columns, target.parent);
    for (const command of added.commands) props.onCommand(command);
    props.onSelect({ kind: 'field', fieldId: added.fieldId });
    if (target.parent !== undefined) openPath(target.parent);
  };
  const addTo = (item: TrayFieldItem, parent: LayoutPath | undefined): void => {
    // The root add row is the compact shell's stand-in for the tray, so it places where the tray
    // would; a container's own add row states a more specific parent and keeps it.
    if (parent === undefined) {
      add(item);
      return;
    }
    props.onNote(undefined);
    const added = addFieldFor(item, props.document, parent);
    for (const command of added.commands) props.onCommand(command);
    props.onSelect({ kind: 'field', fieldId: added.fieldId });
    openPath(parent);
  };
  const target = insertionPoint(props.document, props.selection, props.locale, copy.editor.canvas);
  const inside = target.kind === 'row' ? target.label : undefined;
  const compactToolbar = compact ? (
    <div
      className="studio-compact-bar"
      role="toolbar"
      aria-label={copy.editor.addStructure}
      data-compact-structure=""
    >
      {STRUCTURE_ITEMS.map((item) =>
        item.kind === 'table' ? (
          <TableTile
            key={documentLocale}
            item={item}
            generated={generated}
            className="studio-compact-bar__action"
            onAdd={addTable}
          />
        ) : (
          <Button
            key={item.id}
            variant="ghost"
            className="studio-compact-bar__action"
            leadingIcon={item.icon}
            data-compact-add={item.id}
            onClick={() => add(item)}
          >
            {copy.tray.items[item.id].label}
          </Button>
        ),
      )}
    </div>
  ) : undefined;
  return (
    <div
      id={sectionAnchorId('fields')}
      className="studio-questions"
      data-region="questions"
      data-rail={props.selection === undefined ? 'closed' : 'open'}
      tabIndex={-1}
    >
      {compact ? null : (
        <Tray
          key={documentLocale}
          onAddField={add}
          onAddTable={addTable}
          inside={inside}
          generated={generated}
        />
      )}
      <Canvas
        notice={props.notice}
        toolbar={compactToolbar}
        document={props.document}
        locale={props.locale}
        selection={props.selection}
        collapsed={collapsed}
        note={props.note}
        onToggleCollapse={toggle}
        onSelect={props.onSelect}
        onCommand={props.onCommand}
        onAddField={addTo}
      />
      {props.selection === undefined ? null : (
        <Rail
          document={props.document}
          locale={props.locale}
          selection={props.selection}
          onSelect={props.onSelect}
          onChange={props.onInspectorChange}
          onCommand={props.onCommand}
          onOpenChecks={props.onOpenChecks}
        />
      )}
    </div>
  );
}
