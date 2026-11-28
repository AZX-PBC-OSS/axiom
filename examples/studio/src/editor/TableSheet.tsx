import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { Button } from '../ui/Button.js';
import { Dialog } from '../ui/Dialog.js';
import { Field } from '../ui/Field.js';
import type { FieldControl } from '../ui/Field.js';
import { IconButton } from '../ui/IconButton.js';
import { InlineNote } from '../ui/InlineNote.js';
import { Input } from '../ui/Input.js';
import type { TrayTableItem } from './tray-items.js';
import { TABLE_COLUMN_TYPES, newColumn } from './table-columns.js';
import type { TableColumnDraft } from './table-columns.js';

/**
 * The tray's table sheet: the table's name and the columns one row holds.
 *
 * A table is the one tray intent whose declaration the author must complete, so its tile opens
 * this sheet instead of adding on the first click. The sheet states the columns in the order a
 * row shows them, with at least one required — the metaschema's `fields` is `minItems: 1` — and
 * the confirm is the one commit. The rail edits the same columns after the table exists, so the
 * sheet is an authoring front door rather than a second declaration editor.
 */

/** One movement of a draft column by one position, clamped at the ends. */
function moved(
  columns: readonly TableColumnDraft[],
  from: number,
  to: number,
): readonly TableColumnDraft[] {
  if (to < 0 || to >= columns.length) return columns;
  const next = [...columns];
  const [entry] = next.splice(from, 1);
  if (entry !== undefined) next.splice(to, 0, entry);
  return next;
}

/** The editable column list, shared shape for the sheet's own state. */
function ColumnDrafts(props: {
  readonly columns: readonly TableColumnDraft[];
  readonly onChange: (columns: readonly TableColumnDraft[]) => void;
}): ReactElement {
  return (
    <fieldset className="studio-table-sheet__columns" data-table-columns="">
      <legend className="studio-table-sheet__legend">Columns</legend>
      <p className="studio-table-sheet__hint">
        One row of the table holds one value for each column. At least one column is required.
      </p>
      <ol className="studio-table-sheet__list">
        {props.columns.map((column, index) => (
          <li className="studio-table-sheet__row" key={column.id} data-column-row={index}>
            <Field label={`Column ${String(index + 1)} name`}>
              {(control: FieldControl) => (
                <Input
                  {...control}
                  value={column.name}
                  onChange={(event) =>
                    props.onChange(
                      props.columns.map((entry, at) =>
                        at === index ? { ...entry, name: event.currentTarget.value } : entry,
                      ),
                    )
                  }
                />
              )}
            </Field>
            <Field label={`Column ${String(index + 1)} type`}>
              {(control: FieldControl) => (
                <select
                  {...control}
                  className="ui-input"
                  value={column.type}
                  onChange={(event) => {
                    const type = TABLE_COLUMN_TYPES.find(
                      (entry) => entry.id === event.currentTarget.value,
                    );
                    if (type === undefined) return;
                    props.onChange(
                      props.columns.map((entry, at) =>
                        at === index ? { ...entry, type: type.id } : entry,
                      ),
                    );
                  }}
                >
                  {TABLE_COLUMN_TYPES.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <span className="studio-table-sheet__actions">
              <IconButton
                label={`Move column ${String(index + 1)} up`}
                icon={ArrowUp}
                variant="ghost"
                disabled={index === 0}
                onClick={() => props.onChange(moved(props.columns, index, index - 1))}
              />
              <IconButton
                label={`Move column ${String(index + 1)} down`}
                icon={ArrowDown}
                variant="ghost"
                disabled={index === props.columns.length - 1}
                onClick={() => props.onChange(moved(props.columns, index, index + 1))}
              />
              <IconButton
                label={`Remove column ${String(index + 1)}`}
                icon={Trash2}
                variant="ghost"
                disabled={props.columns.length === 1}
                onClick={() => props.onChange(props.columns.filter((_entry, at) => at !== index))}
              />
            </span>
          </li>
        ))}
      </ol>
      <Button
        variant="ghost"
        leadingIcon={Plus}
        onClick={() => props.onChange([...props.columns, newColumn(props.columns.length + 1)])}
      >
        Add column
      </Button>
    </fieldset>
  );
}

/** One table tile: the trigger, the sheet, and the draft the confirm commits. */
export function TableTile(props: {
  readonly item: TrayTableItem;
  readonly className?: string | undefined;
  readonly onAdd: (item: TrayTableItem, name: string, columns: readonly TableColumnDraft[]) => void;
}): ReactElement {
  const [name, setName] = useState(props.item.label);
  const [columns, setColumns] = useState<readonly TableColumnDraft[]>(() => [newColumn(1)]);
  const commit = (): void => {
    props.onAdd(props.item, name.trim() === '' ? props.item.label : name.trim(), columns);
    // The next table starts from the defaults rather than the previous author's columns.
    setName(props.item.label);
    setColumns([newColumn(1)]);
  };
  return (
    <Dialog
      trigger={
        <Button
          variant="ghost"
          className={props.className ?? 'studio-tray__tile'}
          leadingIcon={props.item.icon}
          data-tray-item={props.item.id}
        >
          {props.item.label}
        </Button>
      }
      title="Add a table of rows"
      description="Name the table and the columns one row holds. You can change the columns afterwards."
      confirmLabel="Add table"
      onConfirm={commit}
    >
      <div className="studio-table-sheet" data-table-sheet="">
        <Field label="Table name">
          {(control: FieldControl) => (
            <Input
              {...control}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          )}
        </Field>
        <ColumnDrafts columns={columns} onChange={setColumns} />
        <InlineNote tone="info">
          Every row holds one value per column. A computed column or total is added from the Checks
          page.
        </InlineNote>
      </div>
    </Dialog>
  );
}
