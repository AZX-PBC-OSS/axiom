import type { RenderHeadingLevel, RenderNode } from '@azx-pbc/axiom-react';

/**
 * The React Native projector: one render node, the accessibility props it exposes, and the
 * width-band math that decides how many columns a container paints.
 *
 * It is pure and platform-free so the device's accessibility contract can be executed on this
 * host: a section is a header, a control states its name and whether it is invalid, a wizard's
 * checkpoints form a named group, and the announced error summary is an alert
 * that Android interrupts for. React Native 0.88 has no `aria-invalid`, so the invalid
 * fact rides `invalid` for the component to render as text and to place in the hint; the
 * `accessibilityState` the platform does read carries `disabled`.
 *
 * Heading rank limitation: `toNativeProps` forwards `RenderNode.level` through
 * `accessibilityLevel` on every `'header'` node. `react-native-web` maps `accessibilityLevel`
 * (and `aria-level`) on `accessibilityRole="header"` to HTML `<h2>`..`<h6>` elements, preserving
 * the document heading outline on web targets and in the mounted device lane. Real React Native
 * on iOS and Android exposes no numeric heading rank in `ViewAccessibility` (platform header
 * traits are rank-free), so native mobile screen readers announce the `'header'` role without a
 * numeric level.
 */
export type NativeRole = 'header' | 'text' | 'alert' | 'summary' | 'group' | 'none';

/** How an element's own change is announced, where the platform has a live region. */
export type NativeLiveRegion = 'polite' | 'assertive';

/** The accessibility props one node exposes on a native element. */
export interface NativeNodeProps {
  readonly accessibilityRole: NativeRole;
  readonly accessibilityLabel: string;
  /**
   * Heading rank from `RenderNode.level` when `accessibilityRole` is `'header'`.
   *
   * `react-native-web` projects this to `<h2>`..`<h6>` and `aria-level`; real iOS and Android
   * React Native have no numeric heading-rank accessibility prop and announce `'header'` without
   * rank.
   */
  readonly accessibilityLevel?: RenderHeadingLevel;
  readonly accessibilityHint?: string;
  readonly accessibilityState?: { readonly disabled: boolean };
  /**
   * How a change to this element is announced, where the platform has a live region.
   *
   * Android and `react-native-web` announce the region themselves; iOS has no equivalent, so a
   * host announces explicitly there. The announced error summary states one, which is what makes
   * a refused submit audible without the reader finding the summary first.
   */
  readonly accessibilityLiveRegion?: NativeLiveRegion;
  readonly invalid: boolean;
}

/** The field facts the projector reads; a real `FieldProps` satisfies it whole. */
export interface NativeFieldState {
  readonly showError: boolean;
  readonly disabled: boolean;
  /** The announced requirement, already narrowed for a value the record withholds. */
  readonly a11y: { readonly required: boolean };
}

const NO_LABEL = '';

/**
 * A heading's props, or none when the node has no name to announce.
 *
 * A group may state no title at all, and a translated title may be empty. A header role with an
 * empty label announces a heading that says nothing, so such a node is plain text instead.
 */
function headingProps(label: string | undefined, level: RenderHeadingLevel): NativeNodeProps {
  if (label === undefined || label.trim() === '') {
    return { accessibilityRole: 'none', accessibilityLabel: NO_LABEL, invalid: false };
  }
  return {
    accessibilityRole: 'header',
    accessibilityLabel: label,
    accessibilityLevel: level,
    invalid: false,
  };
}

function textProps(label: string): NativeNodeProps {
  return { accessibilityRole: 'text', accessibilityLabel: label, invalid: false };
}

/** The label a control announces: its own name, and that it must be answered. */
function fieldLabel(
  node: RenderNode,
  field: NativeFieldState | undefined,
  requiredMarker: string,
): string {
  const label =
    node.kind === 'field' || node.kind === 'records' || node.kind === 'record'
      ? node.label
      : NO_LABEL;
  return field?.a11y.required === true ? `${label} (${requiredMarker})` : label;
}

/**
 * The container widths at which a native layout changes shape, in points.
 *
 * A phone held upright is narrower than the first breakpoint, a small tablet or a phone in
 * landscape sits between them, and a full tablet pane is wider than the second. The numbers use
 * Material's window size class boundaries as one shared vocabulary on Android and iOS, so a
 * crowded two- or three-column section collapses instead of cramping into the available width.
 */
export const NATIVE_BREAKPOINTS = { medium: 600, expanded: 840 } as const;

/** The width band a rendered form is laid out in. */
export type NativeSizeClass = 'compact' | 'medium' | 'expanded';

/**
 * The size class a container of `width` points occupies.
 *
 * A width the platform cannot measure is treated as compact: a layout that has lost its
 * dimensions should stack rather than claim room it may not have.
 */
export function sizeClassForWidth(width: number): NativeSizeClass {
  if (!Number.isFinite(width) || width < NATIVE_BREAKPOINTS.medium) return 'compact';
  if (width < NATIVE_BREAKPOINTS.expanded) return 'medium';
  return 'expanded';
}

/**
 * The column count a container actually paints, given what its author stated.
 *
 * A compact container stacks, a medium one keeps at most two columns, and an expanded one paints
 * the authored count. Truncating first means a fractional author value cannot produce a
 * fractional share of the row, and the floor keeps an empty or invalid count paintable.
 */
export function effectiveColumns(columns: number, sizeClass: NativeSizeClass): number {
  const authored = Number.isFinite(columns) ? Math.max(Math.trunc(columns), 1) : 1;
  switch (sizeClass) {
    case 'compact':
      return 1;
    case 'medium':
      return Math.min(authored, 2);
    case 'expanded':
      return authored;
    default:
      return assertNeverSizeClass(sizeClass);
  }
}

/** A union arm the compiler proves unreachable. */
function assertNeverSizeClass(value: never): never {
  throw new Error(`unreachable size class: ${JSON.stringify(value)}`);
}

/**
 * One cell's width as a share of its parent's columns.
 *
 * React Native has no grid, so a wrapped row of percentage-width cells is the portable
 * equivalent of the Web adapter's CSS grid. It reads the same `columns`/`colSpan` pair, and a
 * chrome node (which states no span) occupies the whole row.
 */
export function columnStyle(columns: number, span: number): { readonly width: `${number}%` } {
  const occupied = Math.min(span, Math.max(columns, 1));
  const percent = (occupied / Math.max(columns, 1)) * 100;
  return { width: `${percent}%` };
}

/**
 * The props one node exposes.
 *
 * `field` is the binding's live state, which the component reads with `useField` and passes in;
 * a schema-level node ignores it. `invalid` is true exactly when the binding reports a failure it
 * shows, which is the same fact the DOM adapter puts on `aria-invalid`.
 */
export function toNativeProps(
  node: RenderNode,
  field?: NativeFieldState,
  requiredMarker = 'required',
): NativeNodeProps {
  switch (node.kind) {
    case 'error_summary':
      return {
        accessibilityRole: 'alert',
        accessibilityLabel: node.items
          .map((item) =>
            item.label === undefined ? item.message : `${item.label}: ${item.message}`,
          )
          .join('. '),
        // Decided failures interrupt assertively when the reader submits or a blocking rule
        // fails; `ErrorSummaryView` downgrades untouched required-only summaries to polite status.
        accessibilityLiveRegion: 'assertive',
        invalid: true,
      };
    case 'section':
    case 'group':
    case 'step':
    case 'heading':
      return headingProps(node.title, node.level);
    case 'wizard':
      // Checkpoints are ordinary buttons rather than a tab widget: the current page is stated by
      // its accessible name and `aria-current`, so keyboard hosts need no custom arrow-key layer.
      return { accessibilityRole: 'group', accessibilityLabel: NO_LABEL, invalid: false };
    case 'sop_block':
      return headingProps(node.title, node.level);
    case 'summary_card':
      return {
        ...textProps(node.title),
        accessibilityRole: 'summary',
        ...(node.readouts.length === 0
          ? {}
          : { accessibilityHint: node.readouts.map((readout) => readout.label).join(', ') }),
      };
    case 'callout':
      return {
        accessibilityRole: node.tone === 'danger' ? 'alert' : 'text',
        accessibilityLabel: node.title ?? node.body,
        invalid: false,
      };
    case 'field': {
      const disabled = field?.disabled === true;
      return {
        accessibilityRole: 'text',
        accessibilityLabel: fieldLabel(node, field, requiredMarker),
        ...(disabled ? { accessibilityState: { disabled } } : {}),
        invalid: field?.showError === true,
      };
    }
    case 'records':
      return {
        accessibilityRole: 'summary',
        accessibilityLabel: node.label,
        invalid: false,
      };
    case 'record':
      return {
        accessibilityRole: 'summary',
        accessibilityLabel: node.label,
        invalid: false,
      };
    case 'divider':
      return { accessibilityRole: 'none', accessibilityLabel: NO_LABEL, invalid: false };
    default:
      return assertNeverNode(node);
  }
}

/**
 * Accessibility props for an interactive native control, linking its visible error sentence.
 *
 * React Native (iOS and Android) reads `accessibilityHint` alongside the label; `react-native-web`
 * projects `aria-describedby` and `aria-invalid` onto the DOM element. `props.invalid` comes from
 * `toNativeProps`, so non-blocking warnings link their sentence via the hint and description
 * relation without marking the control invalid.
 */
export interface ControlA11yProps {
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly 'aria-describedby'?: string;
  readonly 'aria-invalid'?: boolean;
}

/** Composes label, error hint, description relation, and invalid state for an interactive control. */
export function controlA11yProps(
  props: NativeNodeProps,
  options: {
    readonly errorHint?: string | undefined;
    readonly describedBy?: string | undefined;
    readonly invalid?: boolean | undefined;
  } = {},
): ControlA11yProps {
  const invalid = props.invalid || options.invalid === true;
  const hintParts = [props.accessibilityHint, options.errorHint].filter(
    (part): part is string => part !== undefined && part !== '',
  );
  const hint = hintParts.length === 0 ? undefined : hintParts.join(' ');
  return {
    accessibilityLabel: props.accessibilityLabel,
    ...(hint === undefined ? {} : { accessibilityHint: hint }),
    ...(options.describedBy === undefined ? {} : { 'aria-describedby': options.describedBy }),
    ...(invalid ? { 'aria-invalid': true } : {}),
  };
}

/** A union arm the compiler proves unreachable. */
function assertNeverNode(value: never): never {
  throw new Error(`unreachable render node: ${JSON.stringify(value)}`);
}
