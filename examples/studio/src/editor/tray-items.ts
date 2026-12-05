import type { AddFieldSpec, AuthoringCommand } from '@azx-pbc/axiom-builder';
import {
  AlignLeft,
  Binary,
  Calendar,
  CalendarClock,
  CircleDollarSign,
  CircleDot,
  Clock,
  Columns3,
  FileText,
  Hash,
  Images,
  Image as ImageIcon,
  List,
  ListChecks,
  Mic,
  PanelTop,
  Percent,
  ScanBarcode,
  Star,
  Table2,
  ToggleLeft,
  Type,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/**
 * The tray's vocabulary: one tile per question shape the studio can add in a click.
 *
 * A tile names an author's intent rather than a primitive — "Short text", "Yes / No", "Photos" —
 * and carries the complete `addField` shape its intent needs, so the page adds a declaration the
 * store accepts without a second answer sheet. A shape whose domain the author must state (a
 * choice list, a signature's coverage) is deliberately absent: the tray adds what it can
 * complete, and the rail edits the declaration afterwards. A table is the one exception: its
 * columns are the author's, so its tile opens the sheet that asks for them and states the whole
 * `addRecordArray` the store accepts.
 *
 * A tile states no words. Its name and description are the catalogue's (`TRAY_COPY`), read in the
 * chrome's language for the tile itself and in the document's own language for the question the
 * tile adds: the store files a minted label under the document's default language, so a Spanish
 * page on an English document offers "Texto corto" and adds a question labelled "Short text".
 */

/** One group of tiles, in reading order. */
export type TrayGroup = 'text' | 'choices' | 'media' | 'lists' | 'layout';

/** The order the tray lists its groups. */
export const TRAY_GROUPS: readonly TrayGroup[] = ['text', 'choices', 'media', 'lists', 'layout'];

/** Every shape the tray offers, by its stable id: the key its catalogue entry and tests use. */
export type TrayItemId =
  | 'short_text'
  | 'long_text'
  | 'number'
  | 'whole_number'
  | 'percentage'
  | 'money'
  | 'yes_no'
  | 'date'
  | 'date_time'
  | 'time_window'
  | 'rating'
  | 'single_choice'
  | 'multiple_choice'
  | 'photo'
  | 'photos'
  | 'barcode'
  | 'audio_recording'
  | 'list_text'
  | 'table'
  | 'section'
  | 'group'
  | 'page';

/**
 * The words a new question states in the document's own language.
 *
 * `option` is the default name of one choice, because a chooser the tray adds starts with two: a
 * declaration whose choices have no label text cannot compile, so the tray states them rather
 * than leaving the author a form that refuses.
 */
export interface QuestionNaming {
  readonly label: string;
  readonly option: (index: number) => string;
}

interface TrayItemBase {
  /** Stable identity, used as the test hook and the React key. */
  readonly id: TrayItemId;
  readonly group: TrayGroup;
  /** Decorative: the catalogue's label is the control's name. */
  readonly icon: LucideIcon;
}

/** A tile that declares one question. `spec` states everything except its id and placement. */
export interface TrayFieldItem extends TrayItemBase {
  readonly kind: 'field';
  readonly spec: (naming: QuestionNaming) => Omit<AddFieldSpec, 'fieldId' | 'placement' | 'parent'>;
  /**
   * Declarations the store states once the field exists, keyed by the id the tile minted.
   *
   * `addField` carries the shape a tile completes in one command. A member the store only
   * accepts as a declaration edit (`accept`, for a capture the tile narrows to one media family)
   * travels here instead, so the tile adds a complete field without widening the command.
   */
  readonly declare?: (fieldId: string) => readonly AuthoringCommand[];
}

/** A tile that places one layout container; the page writes its title and picks its path. */
export interface TrayContainerItem extends TrayItemBase {
  readonly kind: 'container';
  readonly container: 'section' | 'group' | 'page';
}

/**
 * A tile that asks for a table's columns before it adds one.
 *
 * The columns are the author's, so this tile cannot carry a completed declaration the way a
 * field tile does. It opens the sheet in `TableSheet.tsx`, which states the whole
 * `addRecordArray` command; the tile itself only names the intent and the group it belongs to.
 */
export interface TrayTableItem extends TrayItemBase {
  readonly kind: 'table';
}

export type TrayItem = TrayFieldItem | TrayContainerItem | TrayTableItem;

/** The monetary domain a Money tile starts with; the rail narrows it. */
const DEFAULT_CURRENCY = 'AUD';
const DEFAULT_SCALE = 2;

/**
 * The five points a rating starts with, stated as an option domain the renderer counts.
 *
 * The codes are integers because the field is an `integer`: the compiler refuses an integer
 * field whose option codes are not safe integers, and a rating is the one control that reads its
 * point count from that domain. The label of each point is the number itself, so no language
 * translates it.
 */
const RATING_OPTIONS = [1, 2, 3, 4, 5].map((code) => ({ code, label: String(code) }));

/** The two choices a chooser starts with, named in the document's language. */
function startOptions(naming: QuestionNaming): readonly { code: string; label: string }[] {
  return [
    { code: 'option_1', label: naming.option(1) },
    { code: 'option_2', label: naming.option(2) },
  ];
}

/** One question tile. */
function field(
  id: TrayItemId,
  group: TrayGroup,
  icon: LucideIcon,
  spec: (naming: QuestionNaming) => Omit<AddFieldSpec, 'fieldId' | 'placement' | 'parent'>,
  declare?: (fieldId: string) => readonly AuthoringCommand[],
): TrayFieldItem {
  return {
    kind: 'field',
    id,
    group,
    icon,
    spec,
    ...(declare === undefined ? {} : { declare }),
  };
}

/** One layout tile. */
function container(
  id: TrayItemId,
  icon: LucideIcon,
  kind: 'section' | 'group' | 'page',
): TrayContainerItem {
  return { kind: 'container', id, group: 'layout', icon, container: kind };
}

/** Every tile, in the order the tray draws them. */
export const TRAY_ITEMS: readonly TrayItem[] = [
  field('short_text', 'text', Type, ({ label }) => ({
    label,
    primitive: 'string',
    control: 'text',
  })),
  field('long_text', 'text', AlignLeft, ({ label }) => ({
    label,
    primitive: 'string',
    control: 'textarea',
  })),
  field('number', 'text', Hash, ({ label }) => ({
    label,
    primitive: 'decimal',
    control: 'decimal',
  })),
  field('whole_number', 'text', Binary, ({ label }) => ({
    label,
    primitive: 'integer',
    control: 'integer',
  })),
  field('percentage', 'text', Percent, ({ label }) => ({
    label,
    primitive: 'decimal',
    control: 'percentage',
  })),
  field('money', 'text', CircleDollarSign, ({ label }) => ({
    label,
    primitive: 'money',
    control: 'money',
    currency: DEFAULT_CURRENCY,
    scale: DEFAULT_SCALE,
  })),
  field('yes_no', 'text', ToggleLeft, ({ label }) => ({
    label,
    primitive: 'boolean',
    control: 'switch',
  })),
  field('date', 'text', Calendar, ({ label }) => ({
    label,
    primitive: 'date',
    control: 'date',
  })),
  field('date_time', 'text', CalendarClock, ({ label }) => ({
    label,
    primitive: 'instant',
    control: 'datetime',
  })),
  field('time_window', 'text', Clock, ({ label }) => ({
    label,
    primitive: 'timeslot',
    control: 'timeslot',
  })),
  field('rating', 'text', Star, ({ label }) => ({
    label,
    primitive: 'integer',
    control: 'rating',
    options: RATING_OPTIONS,
  })),
  field('single_choice', 'choices', CircleDot, (naming) => ({
    label: naming.label,
    primitive: 'string',
    control: 'select',
    options: startOptions(naming),
  })),
  field('multiple_choice', 'choices', ListChecks, (naming) => ({
    label: naming.label,
    primitive: 'array',
    items: 'string',
    control: 'multiselect',
    options: startOptions(naming),
  })),
  field('photo', 'media', ImageIcon, ({ label }) => ({
    label,
    primitive: 'media_ref',
    control: 'media_capture',
  })),
  field('photos', 'media', Images, ({ label }) => ({
    label,
    primitive: 'array',
    items: 'media_ref',
    control: 'tags',
    rowKey: { mode: 'assigned' },
  })),
  field('barcode', 'media', ScanBarcode, ({ label }) => ({
    label,
    primitive: 'string',
    control: 'barcode',
  })),
  field(
    'audio_recording',
    'media',
    Mic,
    ({ label }) => ({ label, primitive: 'media_ref', control: 'media_capture' }),
    // `addField` states a shape, and the media types a capture admits are a declaration edit, so
    // the tile narrows the new field to audio in the same click rather than leaving a capture
    // that would accept any file.
    (fieldId) => [{ kind: 'setFieldDeclaration', fieldId, declaration: { accept: ['audio/*'] } }],
  ),
  field('list_text', 'lists', List, ({ label }) => ({
    label,
    primitive: 'array',
    items: 'string',
    control: 'tags',
    rowKey: { mode: 'assigned' },
  })),
  {
    kind: 'table',
    id: 'table',
    group: 'lists',
    icon: Table2,
  },
  container('section', Columns3, 'section'),
  container('group', PanelTop, 'group'),
  container('page', FileText, 'page'),
];

/** The tiles of one group, in order. */
export function itemsOf(group: TrayGroup): readonly TrayItem[] {
  return TRAY_ITEMS.filter((item) => item.group === group);
}
