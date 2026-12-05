import { ChevronDown } from 'lucide-react';
import type { ReactElement } from 'react';
import { useStudioCopy } from '../copy.js';
import type { GeneratedNames } from '../copy.js';
import { Icon } from '../ui/Icon.js';
import { Tooltip } from '../ui/Tooltip.js';
import { Button } from '../ui/Button.js';
import { TableTile } from './TableSheet.js';
import { TRAY_GROUPS, itemsOf } from './tray-items.js';
import type { TrayGroup, TrayItem, TrayTableItem } from './tray-items.js';
import type { TableColumnDraft } from './table-columns.js';

/** The tiles that add on the first click; a table tile asks for its columns first. */
export type TrayAddItem = Exclude<TrayItem, TrayTableItem>;

/**
 * The 200px tray: one 32px tile per question shape, grouped and collapsible, scrolling on its own.
 *
 * A tile is a button whose name is its label; the description is a tooltip, so the column stays
 * one line tall and an author who needs the sentence gets it on hover or focus. The groups are
 * native `<details>` disclosures: the browser owns their open state, a keyboard reaches the
 * summary for free, and the tray has no second state machine to keep in step.
 *
 * The tile's words come from the page's copy; the question it adds is named from `generated`,
 * which is the document's own language.
 */

export interface TrayProps {
  /** Adds one field tile at the selected container, or at the root when none is selected. */
  readonly onAddField: (item: TrayAddItem) => void;
  /** Adds one table, with the columns its sheet collected. */
  readonly onAddTable: (name: string, columns: readonly TableColumnDraft[]) => void;
  /** Whether the tray is adding inside a container, so its heading can say where. */
  readonly inside: string | undefined;
  /** The names the questions and tables this tray adds are written with. */
  readonly generated: GeneratedNames;
}

/** One group of tiles. */
function TrayGroupSection(props: {
  readonly group: TrayGroup;
  readonly generated: GeneratedNames;
  readonly onAddField: (item: TrayAddItem) => void;
  readonly onAddTable: (name: string, columns: readonly TableColumnDraft[]) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const items = itemsOf(props.group);
  if (items.length === 0) return <></>;
  return (
    <details className="studio-tray__group" open>
      <summary className="studio-tray__summary">
        <Icon icon={ChevronDown} className="studio-tray__chevron" />
        {copy.tray.groups[props.group]}
      </summary>
      <ul className="studio-tray__list">
        {items.map((item) => {
          const words = copy.tray.items[item.id];
          return (
            <li key={item.id}>
              {item.kind === 'table' ? (
                <TableTile item={item} generated={props.generated} onAdd={props.onAddTable} />
              ) : (
                <Tooltip label={words.description}>
                  <Button
                    variant="ghost"
                    className="studio-tray__tile"
                    leadingIcon={item.icon}
                    data-tray-item={item.id}
                    onClick={() => props.onAddField(item)}
                  >
                    {words.label}
                  </Button>
                </Tooltip>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** The tray column. */
export function Tray({ onAddField, onAddTable, inside, generated }: TrayProps): ReactElement {
  const copy = useStudioCopy();
  return (
    <aside className="studio-tray" data-region="tray">
      <div className="studio-tray__head">
        <p className="studio-tray__title">{copy.editor.trayTitle}</p>
        {inside === undefined ? null : (
          <p className="studio-tray__context" title={inside}>
            {inside}
          </p>
        )}
      </div>
      <div className="studio-tray__scroll" data-scroll-container>
        {TRAY_GROUPS.map((group) => (
          <TrayGroupSection
            key={group}
            group={group}
            generated={generated}
            onAddField={onAddField}
            onAddTable={onAddTable}
          />
        ))}
      </div>
    </aside>
  );
}
