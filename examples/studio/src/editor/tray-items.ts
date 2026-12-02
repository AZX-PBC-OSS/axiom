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
 * The labels and descriptions are the editor's own words, kept English like the package palette
 * they replace. The studio's copy catalogue follows the preview locale; a builder's block names
 * are product vocabulary, not form content, and translating them would put two names on one
 * control.
 */

/** One group of tiles, in reading order. */
export type TrayGroup = 'Text and numbers' | 'Choices' | 'Media' | 'Lists' | 'Layout';

/** The order the tray lists its groups. */
export const TRAY_GROUPS: readonly TrayGroup[] = [
  'Text and numbers',
  'Choices',
  'Media',
  'Lists',
  'Layout',
];

interface TrayItemBase {
  /** Stable identity, used as the test hook and the React key. */
  readonly id: string;
  readonly group: TrayGroup;
  readonly label: string;
  /** Read on hover and on keyboard focus only, never printed in the 200px column. */
  readonly description: string;
  /** Decorative: the label is the control's name. */
  readonly icon: LucideIcon;
}

/** A tile that declares one question. `spec` states everything except its id and placement. */
export interface TrayFieldItem extends TrayItemBase {
  readonly kind: 'field';
  readonly spec: (label: string) => Omit<AddFieldSpec, 'fieldId' | 'placement' | 'parent'>;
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

/** The two choices a chooser starts with; the rail adds or retires them. */
const DEFAULT_OPTIONS = [
  { code: 'option_1', label: 'Option 1' },
  { code: 'option_2', label: 'Option 2' },
];

/**
 * The five points a rating starts with, stated as an option domain the renderer counts.
 *
 * The codes are integers because the field is an `integer`: the compiler refuses an integer
 * field whose option codes are not safe integers, and a rating is the one control that reads its
 * point count from that domain.
 */
const RATING_OPTIONS = [1, 2, 3, 4, 5].map((code) => ({ code, label: String(code) }));

/** One question tile. */
function field(
  id: string,
  group: TrayGroup,
  label: string,
  description: string,
  icon: LucideIcon,
  spec: (label: string) => Omit<AddFieldSpec, 'fieldId' | 'placement' | 'parent'>,
  declare?: (fieldId: string) => readonly AuthoringCommand[],
): TrayFieldItem {
  return {
    kind: 'field',
    id,
    group,
    label,
    description,
    icon,
    spec,
    ...(declare === undefined ? {} : { declare }),
  };
}

/** One layout tile. */
function container(
  id: string,
  label: string,
  description: string,
  icon: LucideIcon,
  kind: 'section' | 'group' | 'page',
): TrayContainerItem {
  return { kind: 'container', id, group: 'Layout', label, description, icon, container: kind };
}

/** Every tile, in the order the tray draws them. */
export const TRAY_ITEMS: readonly TrayItem[] = [
  field(
    'short_text',
    'Text and numbers',
    'Short text',
    'One line — a name, a reference, a postcode.',
    Type,
    (label) => ({ label, primitive: 'string', control: 'text' }),
  ),
  field(
    'long_text',
    'Text and numbers',
    'Long text',
    'Several lines of writing, for notes or a description.',
    AlignLeft,
    (label) => ({ label, primitive: 'string', control: 'textarea' }),
  ),
  field(
    'number',
    'Text and numbers',
    'Number',
    'Can carry decimals, like 12.5.',
    Hash,
    (label) => ({
      label,
      primitive: 'decimal',
      control: 'decimal',
    }),
  ),
  field(
    'whole_number',
    'Text and numbers',
    'Whole number',
    'Whole things only — 3, never 3.5.',
    Binary,
    (label) => ({ label, primitive: 'integer', control: 'integer' }),
  ),
  field(
    'percentage',
    'Text and numbers',
    'Percentage',
    'Shown with a % sign; 12.5 means 12.5 per cent.',
    Percent,
    (label) => ({ label, primitive: 'decimal', control: 'percentage' }),
  ),
  field(
    'money',
    'Text and numbers',
    'Money',
    'An amount and the currency it is in.',
    CircleDollarSign,
    (label) => ({
      label,
      primitive: 'money',
      control: 'money',
      currency: DEFAULT_CURRENCY,
      scale: DEFAULT_SCALE,
    }),
  ),
  field(
    'yes_no',
    'Text and numbers',
    'Yes / No',
    'One tick box, or a switch.',
    ToggleLeft,
    (label) => ({
      label,
      primitive: 'boolean',
      control: 'switch',
    }),
  ),
  field('date', 'Text and numbers', 'Date', 'A day with no time of day.', Calendar, (label) => ({
    label,
    primitive: 'date',
    control: 'date',
  })),
  field(
    'date_time',
    'Text and numbers',
    'Date and time',
    'A day and the moment on it.',
    CalendarClock,
    (label) => ({ label, primitive: 'instant', control: 'datetime' }),
  ),
  field(
    'time_window',
    'Text and numbers',
    'Time window',
    'A day, a start time and an end time.',
    Clock,
    (label) => ({ label, primitive: 'timeslot', control: 'timeslot' }),
  ),
  field(
    'rating',
    'Text and numbers',
    'Rating',
    'A scale you set, such as one to five.',
    Star,
    (label) => ({
      label,
      primitive: 'integer',
      control: 'rating',
      options: RATING_OPTIONS,
    }),
  ),
  field(
    'single_choice',
    'Choices',
    'Single choice',
    'You write the options; the answer is one of them.',
    CircleDot,
    (label) => ({
      label,
      primitive: 'string',
      control: 'select',
      options: DEFAULT_OPTIONS,
    }),
  ),
  field(
    'multiple_choice',
    'Choices',
    'Multiple choice',
    'You write the options; the answer can be several.',
    ListChecks,
    (label) => ({
      label,
      primitive: 'array',
      items: 'string',
      control: 'multiselect',
      options: DEFAULT_OPTIONS,
    }),
  ),
  field('photo', 'Media', 'Photo', 'One image, from the camera or a file.', ImageIcon, (label) => ({
    label,
    primitive: 'media_ref',
    control: 'media_capture',
  })),
  field('photos', 'Media', 'Photos', 'Several images, with limits you set.', Images, (label) => ({
    label,
    primitive: 'array',
    items: 'media_ref',
    control: 'tags',
    rowKey: { mode: 'assigned' },
  })),
  field(
    'barcode',
    'Media',
    'Barcode',
    'A code from a label, scanned or typed by hand.',
    ScanBarcode,
    (label) => ({ label, primitive: 'string', control: 'barcode' }),
  ),
  field(
    'audio_recording',
    'Media',
    'Audio recording',
    'A recording, from the microphone or a file.',
    Mic,
    (label) => ({ label, primitive: 'media_ref', control: 'media_capture' }),
    // `addField` states a shape, and the media types a capture admits are a declaration edit, so
    // the tile narrows the new field to audio in the same click rather than leaving a capture
    // that would accept any file.
    (fieldId) => [{ kind: 'setFieldDeclaration', fieldId, declaration: { accept: ['audio/*'] } }],
  ),
  field(
    'list_text',
    'Lists',
    'List of text',
    'A free list of short answers, one per row.',
    List,
    (label) => ({
      label,
      primitive: 'array',
      items: 'string',
      control: 'tags',
      rowKey: { mode: 'assigned' },
    }),
  ),
  {
    kind: 'table',
    id: 'table',
    group: 'Lists',
    label: 'Table of rows',
    description: 'A grid with columns you name, one row per record.',
    icon: Table2,
  },
  container(
    'section',
    'Section',
    'A titled band that groups the questions beneath it.',
    Columns3,
    'section',
  ),
  container(
    'group',
    'Group',
    'A band of columns beside each other, with no title of its own.',
    PanelTop,
    'group',
  ),
  container('page', 'Page', 'A step in a wizard, shown one page at a time.', FileText, 'page'),
];

/** The tiles of one group, in order. */
export function itemsOf(group: TrayGroup): readonly TrayItem[] {
  return TRAY_ITEMS.filter((item) => item.group === group);
}
