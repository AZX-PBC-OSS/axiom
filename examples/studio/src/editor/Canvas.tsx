import type { AuthoringDocument, LayoutPath } from '@azx-pbc/axiom-builder';
import { layoutIndex } from '@azx-pbc/axiom-builder';
import type { IndexedLayoutNode } from '@azx-pbc/axiom-builder';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownRight,
  GripVertical,
  MoreHorizontal,
  Plus,
  Trash2,
} from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { useState } from 'react';
import type { CommandHandler } from '../studio/authoring.js';
import { useStudioCopy } from '../copy.js';
import type { StudioCopy } from '../copy.js';
import type { CanvasWords } from './editor-copy.js';
import type { TrayWords } from './tray-copy.js';
import { Chip } from '../ui/Chip.js';
import { EmptyState } from '../ui/EmptyState.js';
import { Icon } from '../ui/Icon.js';
import { Menu } from '../ui/Menu.js';
import type { MenuEntry } from '../ui/Menu.js';
import {
  admitsQuestion,
  collapseKey,
  containerLabel,
  containerMoveDestinations,
  containerTypeLabel,
  fieldById,
  fieldLabel,
  fieldTypeLabel,
  isContainerKind,
  moveContainer,
  moveContainerTo,
  moveDestinations,
  moveField,
  moveFieldTo,
  pathKey,
  removeContainer,
  removeField,
  resolveCanvasDrop,
} from './commands.js';
import type { CanvasDropPlan } from './commands.js';
import { canDuplicate, duplicateField } from './duplicate.js';
import type { EditorSelection } from './selection.js';
import { TRAY_GROUPS, itemsOf } from './tray-items.js';
import type { TrayFieldItem, TrayGroup } from './tray-items.js';

/**
 * The canvas: the document's structure as one 40px row per thing.
 *
 * A question row carries a drag handle, its single-line label, a `Required` tag, its type and an
 * overflow menu; a container row carries a caret, its name, its child count and its own menu. The
 * rows are nested lists rather than an ARIA tree, because every action a tree keyboard pattern
 * would own is already a button or a menu item here — the caret toggles, the label selects, the
 * menu moves — and a hand-rolled tree role would take those keys away from the controls.
 *
 * Drag-and-drop is an accelerator over the same `moveLayoutNode` command the menu dispatches; the
 * insertion rule is the hover state the previous canvas kept.
 */

/**
 * The end-of-list "Add question" menu's entries: the tray's own field tiles, grouped as the tray
 * groups them.
 *
 * Below the compact breakpoint this menu is the only surface that adds a question, because the
 * tray column is not mounted. A hand-kept list of seven shapes here once made eleven of the
 * eighteen unreachable on a narrow viewport; reading the tray's vocabulary means a tile added
 * there is offered here, and neither surface can drift from the other.
 */
const FIELD_TILE_GROUPS: readonly {
  readonly group: TrayGroup;
  readonly items: readonly TrayFieldItem[];
}[] = TRAY_GROUPS.flatMap((group) => {
  const items = itemsOf(group).filter((entry): entry is TrayFieldItem => entry.kind === 'field');
  return items.length === 0 ? [] : [{ group, items }];
});

export interface CanvasProps {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly selection: EditorSelection | undefined;
  readonly collapsed: ReadonlySet<string>;
  readonly note: string | undefined;
  readonly notice?: ReactNode;
  /** Compact-width structural actions rendered above the scrolling row list when the tray is absent. */
  readonly toolbar?: ReactNode;
  readonly onToggleCollapse: (key: string) => void;
  readonly onSelect: (selection: EditorSelection | undefined) => void;
  readonly onCommand: CommandHandler;
  readonly onAddField: (item: TrayFieldItem, parent: LayoutPath | undefined) => void;
}

/** The rows Actions menu for one question. */
function fieldMenu(
  document: AuthoringDocument,
  fieldId: string,
  locale: string,
  canvas: CanvasWords,
  moves: StudioCopy['fields'],
  onCommand: CommandHandler,
  onSelect: (selection: EditorSelection | undefined) => void,
): readonly MenuEntry[] {
  const placement = layoutIndex(document).placementOf(fieldId);
  const siblings =
    placement?.node.parent === undefined
      ? document.layout.length
      : (layoutIndex(document).nodeAt(placement.node.parent)?.children.length ?? 0);
  const index = placement?.node.index ?? 0;
  const destinations = moveDestinations(document, locale, canvas).filter(
    (destination) =>
      pathKey(destination.path) !==
      (placement?.node.parent === undefined ? '' : pathKey(placement.node.parent)),
  );
  const entries: MenuEntry[] = [
    { kind: 'label', label: canvas.blocks.field },
    {
      kind: 'item',
      label: moves.moveUp,
      icon: ArrowUp,
      disabled: index <= 0,
      onSelect: () => {
        const command = moveField(document, fieldId, 'up');
        if (command !== undefined) onCommand(command);
      },
    },
    {
      kind: 'item',
      label: moves.moveDown,
      icon: ArrowDown,
      disabled: index >= siblings - 1,
      onSelect: () => {
        const command = moveField(document, fieldId, 'down');
        if (command !== undefined) onCommand(command);
      },
    },
  ];
  if (destinations.length > 0) {
    entries.push({ kind: 'separator' }, { kind: 'label', label: canvas.moveTo });
    for (const destination of destinations) {
      entries.push({
        kind: 'item',
        label: destination.label,
        icon: CornerDownRight,
        onSelect: () => {
          const command = moveFieldTo(document, fieldId, destination.path);
          if (command !== undefined) onCommand(command);
        },
      });
    }
  }
  if (placement?.node.parent !== undefined) {
    entries.push({
      kind: 'item',
      label: canvas.topLevel,
      icon: CornerDownRight,
      onSelect: () => {
        const command = moveFieldTo(document, fieldId, undefined);
        if (command !== undefined) onCommand(command);
      },
    });
  }
  entries.push(
    { kind: 'separator' },
    {
      kind: 'item',
      label: canvas.duplicate,
      icon: Copy,
      disabled: !canDuplicate(document, fieldId),
      onSelect: () => {
        // The plan is a whole document read, so it is built when the author asks for it rather
        // than on every render of every row.
        const duplicate = duplicateField(document, fieldId);
        if (duplicate === undefined) return;
        for (const command of duplicate.commands) onCommand(command);
        // The copy is what the author asked for; leaving the selection on the source makes the
        // next action hunt for the row that was just added beside it.
        onSelect({ kind: 'field', fieldId: duplicate.fieldId });
      },
    },
    {
      kind: 'item',
      label: canvas.remove,
      icon: Trash2,
      tone: 'danger',
      onSelect: () => onCommand(removeField(fieldId)),
    },
  );
  return entries;
}

/** The rows Actions menu for one container. */
function containerMenu(
  document: AuthoringDocument,
  node: IndexedLayoutNode,
  locale: string,
  words: CanvasWords,
  moves: StudioCopy['fields'],
  onCommand: CommandHandler,
): readonly MenuEntry[] {
  const siblings =
    node.parent === undefined
      ? document.layout.length
      : (layoutIndex(document).nodeAt(node.parent)?.children.length ?? 0);
  const destinations = containerMoveDestinations(document, node, locale, words);
  const entries: MenuEntry[] = [
    { kind: 'label', label: containerTypeLabel(node, words) },
    {
      kind: 'item',
      label: moves.moveUp,
      icon: ArrowUp,
      disabled: node.index <= 0,
      onSelect: () => {
        const command = moveContainer(node, 'up');
        if (command !== undefined) onCommand(command);
      },
    },
    {
      kind: 'item',
      label: moves.moveDown,
      icon: ArrowDown,
      disabled: node.index >= siblings - 1,
      onSelect: () => {
        const command = moveContainer(node, 'down');
        if (command !== undefined) onCommand(command);
      },
    },
  ];
  if (
    destinations.length > 0 ||
    (node.parent !== undefined && (node.kind === 'section' || node.kind === 'group'))
  ) {
    entries.push({ kind: 'separator' }, { kind: 'label', label: words.moveTo });
    for (const destination of destinations) {
      entries.push({
        kind: 'item',
        label: destination.label,
        icon: CornerDownRight,
        onSelect: () => onCommand(moveContainerTo(node, destination.path)),
      });
    }
    if (node.parent !== undefined && (node.kind === 'section' || node.kind === 'group')) {
      entries.push({
        kind: 'item',
        label: words.topLevel,
        icon: CornerDownRight,
        onSelect: () => onCommand(moveContainerTo(node, undefined)),
      });
    }
  }
  entries.push(
    { kind: 'separator' },
    {
      kind: 'item',
      label: words.remove,
      icon: Trash2,
      tone: 'danger',
      onSelect: () => onCommand(removeContainer(node)),
    },
  );
  return entries;
}

/** The menu items the add row offers, bound to one target container. */
function quickAddItems(
  onAddField: (item: TrayFieldItem, parent: LayoutPath | undefined) => void,
  parent: LayoutPath | undefined,
  tray: TrayWords,
): readonly MenuEntry[] {
  return FIELD_TILE_GROUPS.flatMap(({ group, items }, index) => [
    ...(index === 0 ? [] : [{ kind: 'separator' as const }]),
    { kind: 'label' as const, label: tray.groups[group] },
    ...items.map(
      (item): MenuEntry => ({
        kind: 'item',
        label: tray.items[item.id].label,
        icon: item.icon,
        onSelect: () => onAddField(item, parent),
      }),
    ),
  ]);
}

/** The end-of-list add control. */
function AddRow(props: {
  readonly parent: LayoutPath | undefined;
  readonly parentLabel?: string | undefined;
  readonly onAddField: (item: TrayFieldItem, parent: LayoutPath | undefined) => void;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <li className="studio-add-row">
      <Menu
        label={copy.fields.addField}
        accessibleLabel={
          props.parentLabel === undefined
            ? copy.fields.addField
            : copy.editor.addQuestionTo(props.parentLabel)
        }
        icon={Plus}
        variant="ghost"
        align="start"
        items={quickAddItems(props.onAddField, props.parent, copy.tray)}
        className="studio-add-row__trigger"
      />
    </li>
  );
}

/** One container's caret, name, count and menu, with its children when open. */
function ContainerRow(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly node: IndexedLayoutNode;
  readonly selection: EditorSelection | undefined;
  readonly collapsed: ReadonlySet<string>;
  readonly onToggleCollapse: (key: string) => void;
  readonly onSelect: (selection: EditorSelection | undefined) => void;
  readonly onCommand: CommandHandler;
  readonly onAddField: (item: TrayFieldItem, parent: LayoutPath | undefined) => void;
  readonly onDragStart: (path: LayoutPath) => void;
  readonly onDragEnd: () => void;
  readonly onDrop: (path: LayoutPath, onto: IndexedLayoutNode) => void;
  readonly movingNode: IndexedLayoutNode | undefined;
  readonly dropPlan: CanvasDropPlan | undefined;
  readonly over: string | undefined;
  readonly setOver: (key: string | undefined) => void;
}): ReactElement {
  const { document, locale, node } = props;
  const copy = useStudioCopy();
  const words = copy.editor.canvas;
  const path = pathKey(node.path);
  const key = collapseKey(node);
  const open = !props.collapsed.has(key);
  const label = containerLabel(document, node, locale, words);
  const selected = props.selection?.kind === 'container' && pathKey(props.selection.path) === path;
  const depth = node.depth;
  const insertBefore = props.dropPlan?.kind === 'sibling' && props.dropPlan.placement === 'before';
  const insertAfter = props.dropPlan?.kind === 'sibling' && props.dropPlan.placement === 'after';
  const insertInto = props.dropPlan?.kind === 'into';
  return (
    <li className="studio-node">
      {insertBefore ? (
        <div className="studio-insertion" data-insertion="before" aria-hidden="true" />
      ) : null}
      <div
        className="studio-row studio-row--container"
        data-canvas-row=""
        data-row-height="40"
        data-container-row={node.kind}
        data-path={path}
        data-selected={selected ? 'true' : undefined}
        data-drop-into={insertInto ? 'true' : undefined}
        style={{ paddingLeft: `${String(6 + depth * 20)}px` }}
        draggable
        onDragStart={() => props.onDragStart(node.path)}
        onDragEnd={props.onDragEnd}
        onDragOver={(event) => {
          event.preventDefault();
          props.setOver(path);
        }}
        onDragLeave={() => props.setOver(undefined)}
        onDrop={(event) => {
          event.preventDefault();
          props.onDrop(node.path, node);
        }}
      >
        {node.children.length === 0 ? (
          <span className="studio-row__caret-gap" aria-hidden="true" />
        ) : (
          <button
            type="button"
            className="studio-row__caret"
            aria-label={open ? words.collapse(label) : words.expand(label)}
            aria-expanded={open}
            onClick={() => props.onToggleCollapse(key)}
          >
            <Icon icon={open ? ChevronDown : ChevronRight} />
          </button>
        )}
        <span className="studio-row__grip" aria-hidden="true">
          <Icon icon={GripVertical} className="studio-row__grip-icon" />
        </span>
        <button
          type="button"
          className="studio-row__label"
          title={label}
          aria-current={selected ? 'true' : undefined}
          onClick={() => props.onSelect({ kind: 'container', path: node.path })}
        >
          {label}
        </button>
        {/* The count is decoration; its sentence is the row's, so it is read from a visually
            hidden span rather than an `aria-label` a generic element cannot carry. */}
        <span className="studio-row__count">
          <span className="ax-sr-only">{words.childCount(node.children.length)}</span>
          <span aria-hidden="true">{node.children.length}</span>
        </span>
        <Chip>{containerTypeLabel(node, words)}</Chip>
        <Menu
          iconOnly
          label={words.actionsFor(label)}
          icon={MoreHorizontal}
          variant="ghost"
          items={containerMenu(document, node, locale, words, copy.fields, props.onCommand)}
          align="end"
        />
      </div>
      {insertAfter ? (
        <div className="studio-insertion" data-insertion="after" aria-hidden="true" />
      ) : insertInto ? (
        <div className="studio-insertion" data-insertion="into" aria-hidden="true" />
      ) : null}
      {open ? (
        <ul className="studio-nodes">
          {node.children.map((child) => (
            <Row
              key={pathKey(child.path)}
              document={document}
              locale={locale}
              node={child}
              selection={props.selection}
              collapsed={props.collapsed}
              onToggleCollapse={props.onToggleCollapse}
              onSelect={props.onSelect}
              onCommand={props.onCommand}
              onAddField={props.onAddField}
              onDragStart={props.onDragStart}
              onDragEnd={props.onDragEnd}
              onDrop={props.onDrop}
              movingNode={props.movingNode}
              over={props.over}
              setOver={props.setOver}
            />
          ))}
          {/* A wizard holds only steps, so it offers no place for a question of its own. */}
          {admitsQuestion(node.kind) ? (
            <AddRow parent={node.path} parentLabel={label} onAddField={props.onAddField} />
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

/** One question row, or one layout leaf that is not a container. */
function FieldRow(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly node: IndexedLayoutNode;
  readonly selection: EditorSelection | undefined;
  readonly onSelect: (selection: EditorSelection | undefined) => void;
  readonly onCommand: CommandHandler;
  readonly onDragStart: (path: LayoutPath) => void;
  readonly onDragEnd: () => void;
  readonly onDrop: (path: LayoutPath, onto: IndexedLayoutNode) => void;
  readonly dropPlan: CanvasDropPlan | undefined;
  readonly setOver: (key: string | undefined) => void;
}): ReactElement {
  const { document, locale, node } = props;
  const copy = useStudioCopy();
  const words = copy.editor.canvas;
  const field = node.fieldId === undefined ? undefined : fieldById(document, node.fieldId);
  const label =
    field === undefined
      ? (node.fieldId ?? words.blocks.field)
      : fieldLabel(document, field, locale);
  const selected = props.selection?.kind === 'field' && props.selection.fieldId === node.fieldId;
  const insertBefore = props.dropPlan?.kind === 'sibling' && props.dropPlan.placement === 'before';
  const insertAfter = props.dropPlan?.kind === 'sibling' && props.dropPlan.placement === 'after';
  return (
    <li className="studio-node">
      {insertBefore ? (
        <div className="studio-insertion" data-insertion="before" aria-hidden="true" />
      ) : null}
      <div
        className="studio-row"
        data-canvas-row=""
        data-row-height="40"
        data-question-row={node.fieldId}
        data-path={pathKey(node.path)}
        data-selected={selected ? 'true' : undefined}
        style={{ paddingLeft: `${String(6 + node.depth * 20)}px` }}
        draggable
        onDragStart={() => props.onDragStart(node.path)}
        onDragEnd={props.onDragEnd}
        onDragOver={(event) => {
          event.preventDefault();
          props.setOver(pathKey(node.path));
        }}
        onDragLeave={() => props.setOver(undefined)}
        onDrop={(event) => {
          event.preventDefault();
          props.onDrop(node.path, node);
        }}
      >
        <span className="studio-row__caret-gap" aria-hidden="true" />
        <span className="studio-row__grip" aria-hidden="true" title={words.dragToMove}>
          <Icon icon={GripVertical} className="studio-row__grip-icon" />
        </span>
        <button
          type="button"
          className="studio-row__label"
          title={label}
          aria-current={selected ? 'true' : undefined}
          onClick={() =>
            props.onSelect(
              node.fieldId === undefined ? undefined : { kind: 'field', fieldId: node.fieldId },
            )
          }
        >
          {label}
        </button>
        {field?.required === true ? (
          <Chip className="studio-row__required">{copy.rail.required}</Chip>
        ) : null}
        <Chip>
          {field === undefined ? words.blocks.field : fieldTypeLabel(field, words.fieldTypes)}
        </Chip>
        {node.fieldId === undefined ? null : (
          <Menu
            iconOnly
            label={words.actionsFor(label)}
            icon={MoreHorizontal}
            variant="ghost"
            items={fieldMenu(
              document,
              node.fieldId,
              locale,
              words,
              copy.fields,
              props.onCommand,
              props.onSelect,
            )}
            align="end"
          />
        )}
      </div>
      {insertAfter ? (
        <div className="studio-insertion" data-insertion="after" aria-hidden="true" />
      ) : null}
    </li>
  );
}

/** A layout leaf that is neither a question nor a container: heading, callout, divider, summary. */
function LeafRow(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly node: IndexedLayoutNode;
  readonly selection: EditorSelection | undefined;
  readonly onSelect: (selection: EditorSelection | undefined) => void;
  readonly onCommand: CommandHandler;
  readonly onDragStart: (path: LayoutPath) => void;
  readonly onDragEnd: () => void;
  readonly onDrop: (path: LayoutPath, onto: IndexedLayoutNode) => void;
  readonly dropPlan: CanvasDropPlan | undefined;
  readonly setOver: (key: string | undefined) => void;
}): ReactElement {
  const { document, locale, node } = props;
  const copy = useStudioCopy();
  const words = copy.editor.canvas;
  const label = containerLabel(document, node, locale, words);
  const selected =
    props.selection?.kind === 'container' && pathKey(props.selection.path) === pathKey(node.path);
  const insertBefore = props.dropPlan?.kind === 'sibling' && props.dropPlan.placement === 'before';
  const insertAfter = props.dropPlan?.kind === 'sibling' && props.dropPlan.placement === 'after';
  return (
    <li className="studio-node">
      {insertBefore ? (
        <div className="studio-insertion" data-insertion="before" aria-hidden="true" />
      ) : null}
      <div
        className="studio-row"
        data-canvas-row=""
        data-row-height="40"
        data-path={pathKey(node.path)}
        data-selected={selected ? 'true' : undefined}
        style={{ paddingLeft: `${String(6 + node.depth * 20)}px` }}
        draggable
        onDragStart={() => props.onDragStart(node.path)}
        onDragEnd={props.onDragEnd}
        onDragOver={(event) => {
          event.preventDefault();
          props.setOver(pathKey(node.path));
        }}
        onDragLeave={() => props.setOver(undefined)}
        onDrop={(event) => {
          event.preventDefault();
          props.onDrop(node.path, node);
        }}
      >
        <span className="studio-row__caret-gap" aria-hidden="true" />
        <span className="studio-row__grip" aria-hidden="true">
          <Icon icon={GripVertical} className="studio-row__grip-icon" />
        </span>
        <button
          type="button"
          className="studio-row__label"
          title={label}
          aria-current={selected ? 'true' : undefined}
          onClick={() => props.onSelect({ kind: 'container', path: node.path })}
        >
          {label}
        </button>
        <Chip>{containerTypeLabel(node, words)}</Chip>
        <Menu
          iconOnly
          label={words.actionsFor(label)}
          icon={MoreHorizontal}
          variant="ghost"
          items={containerMenu(document, node, locale, words, copy.fields, props.onCommand)}
          align="end"
        />
      </div>
      {insertAfter ? (
        <div className="studio-insertion" data-insertion="after" aria-hidden="true" />
      ) : null}
    </li>
  );
}

/** One row, by what the layout node is. */
function Row(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly node: IndexedLayoutNode;
  readonly selection: EditorSelection | undefined;
  readonly collapsed: ReadonlySet<string>;
  readonly onToggleCollapse: (key: string) => void;
  readonly onSelect: (selection: EditorSelection | undefined) => void;
  readonly onCommand: CommandHandler;
  readonly onAddField: (item: TrayFieldItem, parent: LayoutPath | undefined) => void;
  readonly onDragStart: (path: LayoutPath) => void;
  readonly onDragEnd: () => void;
  readonly onDrop: (path: LayoutPath, onto: IndexedLayoutNode) => void;
  readonly movingNode: IndexedLayoutNode | undefined;
  readonly over: string | undefined;
  readonly setOver: (key: string | undefined) => void;
}): ReactElement {
  const dropPlan =
    props.over === pathKey(props.node.path) && props.movingNode !== undefined
      ? resolveCanvasDrop(props.movingNode, props.node)
      : undefined;
  if (props.node.kind === 'field') {
    return (
      <FieldRow
        document={props.document}
        locale={props.locale}
        node={props.node}
        selection={props.selection}
        onSelect={props.onSelect}
        onCommand={props.onCommand}
        onDragStart={props.onDragStart}
        onDragEnd={props.onDragEnd}
        onDrop={props.onDrop}
        dropPlan={dropPlan}
        setOver={props.setOver}
      />
    );
  }
  if (isContainerKind(props.node.kind)) {
    return (
      <ContainerRow
        document={props.document}
        locale={props.locale}
        node={props.node}
        selection={props.selection}
        collapsed={props.collapsed}
        onToggleCollapse={props.onToggleCollapse}
        onSelect={props.onSelect}
        onCommand={props.onCommand}
        onAddField={props.onAddField}
        onDragStart={props.onDragStart}
        onDragEnd={props.onDragEnd}
        onDrop={props.onDrop}
        movingNode={props.movingNode}
        dropPlan={dropPlan}
        over={props.over}
        setOver={props.setOver}
      />
    );
  }
  return (
    <LeafRow
      document={props.document}
      locale={props.locale}
      node={props.node}
      selection={props.selection}
      onSelect={props.onSelect}
      onCommand={props.onCommand}
      onDragStart={props.onDragStart}
      onDragEnd={props.onDragEnd}
      onDrop={props.onDrop}
      dropPlan={dropPlan}
      setOver={props.setOver}
    />
  );
}

/** The canvas column. */
export function Canvas(props: CanvasProps): ReactElement {
  const copy = useStudioCopy();
  const [dragged, setDragged] = useState<LayoutPath | undefined>(undefined);
  const [over, setOver] = useState<string | undefined>(undefined);
  const index = layoutIndex(props.document);
  const roots = index.root;
  const movingNode = dragged === undefined ? undefined : index.nodeAt(dragged);

  const drop = (_path: LayoutPath, onto: IndexedLayoutNode): void => {
    setOver(undefined);
    if (dragged === undefined) return;
    const moving = index.nodeAt(dragged);
    if (moving === undefined) {
      setDragged(undefined);
      return;
    }
    const plan = resolveCanvasDrop(moving, onto);
    setDragged(undefined);
    if (plan.kind === 'none') return;
    if (plan.kind === 'into') {
      props.onCommand({
        kind: 'moveLayoutNode',
        target: dragged,
        parent: plan.parent,
      });
      return;
    }
    props.onCommand({
      kind: 'moveLayoutNode',
      target: dragged,
      ...(plan.parent === undefined ? {} : { parent: plan.parent }),
      index: plan.index,
    });
  };

  return (
    <div className="studio-canvas" data-region="canvas">
      {props.toolbar}
      <div className="studio-canvas__scroll" data-scroll-container>
        {props.notice === undefined ? null : (
          <div className="studio-canvas__note">{props.notice}</div>
        )}
        {props.note === undefined ? null : (
          <div className="studio-canvas__note">
            <p className="studio-note" role="status" data-inspector-note="">
              {props.note}
            </p>
          </div>
        )}
        {roots.length === 0 ? (
          <div className="studio-canvas__empty">
            <EmptyState
              title={copy.editor.emptyCanvasTitle}
              description={copy.editor.emptyCanvasDescription}
            />
            <ul className="studio-nodes">
              <AddRow parent={undefined} onAddField={props.onAddField} />
            </ul>
          </div>
        ) : (
          <ul className="studio-nodes" aria-label={copy.editor.canvas.structure}>
            {roots.map((node) => (
              <Row
                key={pathKey(node.path)}
                document={props.document}
                locale={props.locale}
                node={node}
                selection={props.selection}
                collapsed={props.collapsed}
                onToggleCollapse={props.onToggleCollapse}
                onSelect={props.onSelect}
                onCommand={props.onCommand}
                onAddField={props.onAddField}
                onDragStart={setDragged}
                onDragEnd={() => {
                  setDragged(undefined);
                  setOver(undefined);
                }}
                onDrop={drop}
                movingNode={movingNode}
                over={over}
                setOver={setOver}
              />
            ))}
            <AddRow parent={undefined} onAddField={props.onAddField} />
          </ul>
        )}
      </div>
    </div>
  );
}
