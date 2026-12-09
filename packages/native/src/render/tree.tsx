import {
  FormErrorBoundary,
  deriveIssueItems,
  fieldDomId,
  freeNaturalKey,
  renderDisplayText,
  renderErrorDetail,
  renderErrorSummary,
  renderFieldText,
  renderLayout,
  renderRowName,
  renderValueText,
  useClaimVerdictAnnouncement,
  useField,
  useFieldArray,
  useFieldStepMap,
  useFieldVisible,
  useFormFields,
  useFormState,
  useHasHostRenderError,
  useIdPrefix,
  useLayout,
  useLayoutNode,
  useLocaleAttributes,
  useRevealCoordinator,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  RenderErrorInput,
  RenderHeadingLevel,
  RenderNode,
  RenderRecordNode,
  RenderRecordsNode,
  RenderTranslate,
  WizardStep,
} from '@azx-pbc/axiom-react';
import { assertNever, directionOf } from '@azx-pbc/axiom-runtime';
import type { CompiledField, Direction, FormBlocker, WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { PressableInstance, ViewInstance, ViewProps } from 'react-native';
import { LocaleContext, useHostCopy, useLocale } from '../copy.js';
import type { HostCopy } from '../copy.js';
import { ControlComponentsContext, useControlComponents } from '../controls.js';
import type { ControlComponents } from '../controls.js';
import { useHostValueDisplay } from '../display.js';
import { Control } from '../fields.js';
import {
  InputChainContext,
  InputOrderContext,
  NO_FOCUSABLE_BINDINGS,
  bindingKeyOf,
  createInputChain,
} from '../input-chain.js';
import { NativeThemeProvider, useNativeTheme } from '../theme.js';
import type { NativeTheme, NativeThemeOverrides } from '../theme.js';
import { translateMessage } from '../translate-message.js';
import { announceUpdate, focusTarget, movesAccessibilityFocus } from './focus.js';
import { LayoutComponentsContext, useLayoutComponents } from './layout.js';
import type { LayoutComponents } from './layout.js';
import { columnStyle, effectiveColumns, toNativeProps } from './native.js';
import type { NativeNodeProps, NativeSizeClass } from './native.js';
import { NativeViewportProvider, useNativeSizeClass } from './viewport.js';

/**
 * Projects heading accessibility props onto a `View`.
 *
 * `react-native-web` reads `accessibilityLevel` when `accessibilityRole` is `'header'` to emit
 * `<h2>`..`<h6>` and `aria-level`. Real React Native on iOS and Android has no numeric heading
 * rank in `ViewProps` (native header traits are rank-free), so native devices ignore the extra
 * prop and announce the `'header'` role without rank.
 */
function headingViewProps(
  props: NativeNodeProps,
  testID?: string,
): ViewProps & { readonly accessibilityLevel?: RenderHeadingLevel } {
  return {
    accessibilityRole: props.accessibilityRole,
    accessibilityLabel: props.accessibilityLabel,
    ...(props.accessibilityLevel === undefined
      ? {}
      : { accessibilityLevel: props.accessibilityLevel }),
    ...(testID === undefined ? {} : { testID }),
  };
}

/** The heading level a container slot receives: the node's own when stated, else the enclosing level. */
function slotLevelOf(
  node: Exclude<RenderNode, { readonly kind: 'field' }>,
  enclosingLevel: RenderHeadingLevel,
): RenderHeadingLevel {
  switch (node.kind) {
    case 'section':
    case 'group':
    case 'step':
    case 'heading':
    case 'sop_block':
    case 'summary_card':
      return node.level;
    case 'wizard':
      return node.children[0]?.level ?? enclosingLevel;
    case 'record':
    case 'records':
    case 'callout':
    case 'divider':
    case 'error_summary':
      return enclosingLevel;
    default:
      return assertNeverNode(node);
  }
}

/**
 * The type size a layout heading paints at, from the depth the tree states.
 *
 * A heading's rank is its depth, so its size follows the same fact: a top-level heading is the
 * page title and each level below is one size down, which keeps a heading inside a section or a
 * group smaller than the container it belongs to. The last two ranks share the smallest voice; a
 * heading five levels deep is supporting text, and a sixth size would only make it unreadable.
 */
function flowHeadingSize(activeTheme: NativeTheme, level: RenderHeadingLevel): number {
  switch (level) {
    case 2:
      return activeTheme.text.title;
    case 3:
      return activeTheme.text.body;
    case 4:
      return activeTheme.text.label;
    case 5:
    case 6:
      return activeTheme.text.caption;
    default:
      return assertNeverLevel(level);
  }
}

/** A union arm the compiler proves unreachable. */
function assertNeverLevel(value: never): never {
  throw new Error(`unreachable heading level: ${JSON.stringify(value)}`);
}

/** A subscription that never fires, for the summary painted outside any form tree. */
function subscribeToNothing(): () => void {
  return () => undefined;
}

/** The bindings a form tree that is not there has registered. */
function emptyFocusableBindings(): ReadonlySet<string> {
  return NO_FOCUSABLE_BINDINGS;
}

/**
 * The registered binding key each summary `targetId` addresses.
 *
 * Most reasons use the control's own `fieldDomId(idPrefix, bindingKey)`. A composite control such
 * as an address registers its member inputs as `<field>:<member>` (with any `@<rowToken>` suffix
 * preserved when bound inside a repeating row), so its parent field-level or row-level reason
 * resolves to the first mounted member of that same field/row.
 */
function summaryTargetsOf(
  focusable: ReadonlySet<string>,
  idPrefix: string,
): ReadonlyMap<string, string> {
  const targets = new Map<string, string>();
  for (const key of focusable) {
    targets.set(fieldDomId(idPrefix, key), key);
    const rowAt = key.indexOf('@');
    const head = rowAt === -1 ? key : key.slice(0, rowAt);
    const rowSuffix = rowAt === -1 ? '' : key.slice(rowAt);
    const memberSeparator = head.indexOf(':');
    if (memberSeparator <= 0) continue;
    const parentTarget = fieldDomId(idPrefix, `${head.slice(0, memberSeparator)}${rowSuffix}`);
    if (!targets.has(parentTarget)) targets.set(parentTarget, key);
  }
  return targets;
}

/**
 * Resolves a registered binding key in `InputChainRegistry` for one summary `targetId` / `fieldId`.
 */
function resolveChainBinding(
  focusable: ReadonlySet<string>,
  idPrefix: string,
  targetId: string | undefined,
  fieldId: string | undefined,
): string | undefined {
  const targets = summaryTargetsOf(focusable, idPrefix);
  const direct = targetId === undefined ? undefined : targets.get(targetId);
  if (direct !== undefined && focusable.has(direct)) return direct;
  if (fieldId !== undefined && (targetId === undefined || targetId === fieldId)) {
    const byField = targets.get(fieldDomId(idPrefix, bindingKeyOf(fieldId)));
    if (byField !== undefined && focusable.has(byField)) return byField;
  }
  return undefined;
}

/** The element target id an issue points at, or `undefined` when it names neither target nor field. */
function issueTargetId(issue: RenderErrorInput, idPrefix: string): string | undefined {
  if (issue.targetId !== undefined) return issue.targetId;
  if (issue.fieldId !== undefined) return fieldDomId(idPrefix, bindingKeyOf(issue.fieldId));
  return undefined;
}

/** Whether a wizard step may be navigated to directly from an error summary or focus helper. */
function isReachableWizardStep(steps: readonly WizardStep[], targetStepId: string): boolean {
  const target = steps.find((step) => step.stepId === targetStepId);
  if (target === undefined) return false;
  if (target.status !== 'unvisited') return true;
  return steps.slice(0, target.index).every((step) => step.problemCount === 0);
}

/**
 * Merges two slot maps while preserving outer entries whenever the inner map states `undefined`.
 *
 * Under `exactOptionalPropertyTypes: true`, callers pass `{ date: undefined }` when forwarding
 * optional props; a raw spread would erase the outer provider's slot.
 */
function mergeDefined<T extends object>(outer: T | undefined, inner: T | undefined): T | undefined {
  if (inner === undefined) return outer;
  if (outer === undefined) return inner;
  const merged = { ...outer };
  for (const key of Object.keys(inner)) {
    if (!Object.hasOwn(inner, key)) continue;
    const value: unknown = Reflect.get(inner, key);
    if (value !== undefined) Reflect.set(merged, key, value);
  }
  return merged;
}

/** Ownership metadata carried from `ErrorSummary` into its painted `ErrorSummaryView`. */
interface ErrorSummaryOwner {
  readonly tone: 'alert' | 'status';
  readonly announceVerdict: boolean;
}

const DEFAULT_ERROR_SUMMARY_OWNER: ErrorSummaryOwner = Object.freeze({
  tone: 'alert',
  announceVerdict: false,
});
const OWNER_ALERT: ErrorSummaryOwner = Object.freeze({ tone: 'alert', announceVerdict: true });
const OWNER_STATUS: ErrorSummaryOwner = Object.freeze({ tone: 'status', announceVerdict: true });

const ErrorSummaryOwnerContext = createContext<ErrorSummaryOwner>(DEFAULT_ERROR_SUMMARY_OWNER);

/**
 * Shares one focus registry between a form and the controls a host paints beside it.
 *
 * A `LayoutTree` opens its own registry when none encloses it, which is enough for the return-key
 * chain inside the form. The announced error summary is usually painted outside that tree (above
 * it on a narrow device, docked beside it on a wide one), and a summary item that moves focus to
 * the field it names needs the same registry. A host that places a summary around its form wraps
 * both in this provider; without one the summary states each mounted-step reason as plain text
 * rather than offering a control that cannot act.
 */
export function FormFocusProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const [chain] = useState(createInputChain);
  return <InputChainContext.Provider value={chain}>{children}</InputChainContext.Provider>;
}

/** Props for `LayoutTree`. */
export interface LayoutTreeProps {
  readonly nodes: readonly RenderNode[];
  readonly translate: RenderTranslate;
  /** Host controls that replace default control entries; composes over outer context when supplied. */
  readonly components?: ControlComponents | undefined;
  /** Host containers that replace rendered containers; composes over outer context when supplied. */
  readonly layout?: LayoutComponents | undefined;
  /** Complete or partial theme overrides; composes over outer `NativeThemeProvider` when supplied. */
  readonly theme?: NativeTheme | NativeThemeOverrides | undefined;
  /**
   * The width of the container this tree is painted in, in points, for a pane narrower than the
   * device window. The tree always paints inside a `NativeViewportProvider`, so an omitted width
   * leaves an enclosing provider's width, or the device window's, in force.
   */
  readonly viewportWidth?: number | undefined;
  /** The width band to paint at, when the host already decided it rather than measured it. */
  readonly sizeClass?: NativeSizeClass | undefined;
  /** Active locale tag for built-in RTL layout direction and accessibility language attribution. */
  readonly locale?: string | undefined;
  /** Explicit text direction override (`'ltr'` or `'rtl'`); derived from `locale` when omitted. */
  readonly direction?: Direction | undefined;
}

function LayoutTreeBody({
  nodes,
  translate,
  locale,
  direction,
}: {
  readonly nodes: readonly RenderNode[];
  readonly translate: RenderTranslate;
  readonly locale?: string | undefined;
  readonly direction?: Direction | undefined;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  const parentChain = useContext(InputChainContext);
  const parentOrder = useContext(InputOrderContext);
  const [localChain] = useState(createInputChain);
  const chain = parentChain ?? localChain;
  const resolvedDirection = direction ?? (locale === undefined ? undefined : directionOf(locale));
  const resolvedLang = locale === undefined ? undefined : locale.replaceAll('_', '-');
  const localeProps = {
    ...(resolvedDirection === undefined ? {} : { dir: resolvedDirection }),
    ...(resolvedLang === undefined
      ? {}
      : { lang: resolvedLang, accessibilityLanguage: resolvedLang }),
  };
  return (
    <InputChainContext.Provider value={chain}>
      <View
        {...localeProps}
        style={[
          styles.root,
          resolvedDirection === undefined ? undefined : { direction: resolvedDirection },
        ]}
      >
        {nodes.map((node, index) => (
          <NodeView
            key={node.nodeId}
            node={node}
            translate={translate}
            enclosingLevel={2}
            orderPath={
              parentOrder === undefined ? String(index) : `${parentOrder}.${String(index)}`
            }
          />
        ))}
      </View>
    </InputChainContext.Provider>
  );
}

/**
 * The React Native adapter: the same render tree, painted with native primitives.
 *
 * Every node takes its accessibility props from `toNativeProps`, so the header, label and invalid
 * facts are the contract the node test asserts rather than a per-screen decision. The tree is the
 * one `renderLayout` produced; nothing here asks which document it is in.
 */
export function LayoutTree({
  nodes,
  translate,
  components,
  layout,
  theme: themeOverride,
  viewportWidth,
  sizeClass,
  locale,
  direction,
}: LayoutTreeProps): ReactElement {
  const outerComponents = useControlComponents();
  const outerLayout = useLayoutComponents();
  const mergedComponents = useMemo(
    () => mergeDefined(outerComponents, components),
    [outerComponents, components],
  );
  const mergedLayout = useMemo(() => mergeDefined(outerLayout, layout), [outerLayout, layout]);
  let tree: ReactElement = (
    <LayoutTreeBody
      nodes={nodes}
      translate={translate}
      {...(locale === undefined ? {} : { locale })}
      {...(direction === undefined ? {} : { direction })}
    />
  );
  if (layout !== undefined && mergedLayout !== undefined) {
    tree = (
      <LayoutComponentsContext.Provider value={mergedLayout}>
        {tree}
      </LayoutComponentsContext.Provider>
    );
  }
  if (components !== undefined && mergedComponents !== undefined) {
    tree = (
      <ControlComponentsContext.Provider value={mergedComponents}>
        {tree}
      </ControlComponentsContext.Provider>
    );
  }
  if (themeOverride !== undefined) {
    tree = <NativeThemeProvider theme={themeOverride}>{tree}</NativeThemeProvider>;
  }
  // A pane's measured width often arrives after the first paint. Keeping this wrapper stable
  // prevents that measurement from remounting the form and discarding component-local UI state.
  return (
    <NativeViewportProvider width={viewportWidth} sizeClass={sizeClass}>
      {tree}
    </NativeViewportProvider>
  );
}

function NodeView({
  node,
  translate,
  enclosingLevel,
  orderPath,
}: {
  readonly node: RenderNode;
  readonly translate: RenderTranslate;
  readonly enclosingLevel: RenderHeadingLevel;
  readonly orderPath: string;
}): ReactElement {
  if (node.kind === 'field') {
    return (
      <InputOrderContext.Provider value={orderPath}>
        <Control node={node} translate={translate} />
      </InputOrderContext.Provider>
    );
  }
  return (
    <ContainerNodeView
      node={node}
      translate={translate}
      enclosingLevel={enclosingLevel}
      orderPath={orderPath}
    />
  );
}

function ContainerNodeView({
  node,
  translate,
  enclosingLevel,
  orderPath,
}: {
  readonly node: Exclude<RenderNode, { readonly kind: 'field' }>;
  readonly translate: RenderTranslate;
  readonly enclosingLevel: RenderHeadingLevel;
  readonly orderPath: string;
}): ReactElement {
  const layoutComponents = useLayoutComponents();
  const activeTheme = useNativeTheme();
  const Custom = layoutComponents?.[node.kind];
  if (Custom !== undefined) {
    return (
      <Custom
        node={node}
        translate={translate}
        level={slotLevelOf(node, enclosingLevel)}
        theme={activeTheme}
      >
        {defaultNodeView(node, translate, enclosingLevel, activeTheme, orderPath)}
      </Custom>
    );
  }
  return defaultNodeView(node, translate, enclosingLevel, activeTheme, orderPath);
}

function defaultNodeView(
  node: Exclude<RenderNode, { readonly kind: 'field' }>,
  translate: RenderTranslate,
  enclosingLevel: RenderHeadingLevel,
  activeTheme: NativeTheme,
  orderPath: string,
): ReactElement {
  switch (node.kind) {
    case 'error_summary':
      return <ErrorSummaryView node={node} />;
    case 'section':
    case 'group':
      return <SectionView node={node} translate={translate} orderPath={orderPath} />;
    case 'wizard':
      return <WizardView node={node} translate={translate} orderPath={orderPath} />;
    case 'step':
      return <StepView node={node} translate={translate} orderPath={orderPath} />;
    case 'record':
      return (
        <RecordView
          node={node}
          translate={translate}
          enclosingLevel={enclosingLevel}
          orderPath={orderPath}
          rowName={undefined}
        />
      );
    case 'records':
      return (
        <RecordsView
          node={node}
          translate={translate}
          enclosingLevel={enclosingLevel}
          orderPath={orderPath}
        />
      );
    case 'heading':
    case 'sop_block': {
      const styles = treeStylesFor(activeTheme);
      const props = toNativeProps(node);
      return (
        <View {...headingViewProps(props)}>
          <Text
            style={[styles.flowHeading, { fontSize: flowHeadingSize(activeTheme, node.level) }]}
          >
            {node.title}
          </Text>
          {node.body === undefined ? null : <Text style={styles.body}>{node.body}</Text>}
        </View>
      );
    }
    case 'callout': {
      const styles = treeStylesFor(activeTheme);
      const props = toNativeProps(node);
      return (
        <View
          accessibilityRole={props.accessibilityRole}
          accessibilityLabel={props.accessibilityLabel}
          style={calloutStyleFor(styles, node.tone)}
        >
          {node.title === undefined ? null : <Text style={styles.subheading}>{node.title}</Text>}
          <Text style={styles.body}>{node.body}</Text>
        </View>
      );
    }
    case 'divider':
      return <View style={treeStylesFor(activeTheme).divider} />;
    case 'summary_card':
      return <SummaryView node={node} />;
    default:
      return assertNeverNode(node);
  }
}

function assertNeverNode(value: never): never {
  throw new Error(`unreachable render node: ${JSON.stringify(value)}`);
}

/** A row-mutation refusal held for display beside a repeating record container. */
interface RowRefusalState {
  readonly sentence: string;
  readonly detail?: string;
}

/**
 * UI state preserved across wizard step switches while only the active step is painted.
 *
 * `WizardView` renders one step at a time so inactive controls do not enter the mounted DOM or
 * the return-key focus chain; lifting section collapse and row refusal state here keeps both
 * intact when a respondent visits another step and returns.
 */
interface WizardUiState {
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly setExpanded: (nodeId: string, next: boolean) => void;
  readonly refusals: Readonly<Record<string, RowRefusalState | undefined>>;
  readonly setRefusal: (nodeId: string, next: RowRefusalState | undefined) => void;
}

const WizardUiContext = createContext<WizardUiState | undefined>(undefined);

function SectionView({
  node,
  translate,
  orderPath,
}: {
  readonly node: Extract<RenderNode, { kind: 'section' | 'group' }>;
  readonly translate: RenderTranslate;
  readonly orderPath: string;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  const sizeClass = useNativeSizeClass();
  const columns = effectiveColumns(node.columns, sizeClass);
  const props = toNativeProps(node);
  const wizardUi = useContext(WizardUiContext);
  const [localExpanded, setLocalExpanded] = useState(node.defaultExpanded ?? true);
  const expanded = wizardUi?.expanded[node.nodeId] ?? localExpanded;
  const shown = node.collapsible ? expanded : true;
  const toggleExpanded = (): void => {
    const next = !expanded;
    if (wizardUi !== undefined) wizardUi.setExpanded(node.nodeId, next);
    else setLocalExpanded(next);
  };
  // A group may state no title and a translated one may be empty: `toNativeProps` then answers
  // no header role, and painting a `Text` heading would show a heading with nothing in it.
  const heading = props.accessibilityRole === 'header' ? props.accessibilityLabel : undefined;
  // The authored role decides the size, not only the depth: a section title is the larger voice
  // and a group's is one step down, so a nested group cannot read as another section.
  const headingStyle = node.kind === 'section' ? styles.sectionHeading : styles.groupHeading;
  return (
    <View {...headingViewProps(props)}>
      {heading === undefined ? null : <Text style={headingStyle}>{heading}</Text>}
      {node.description === undefined ? null : <Text style={styles.muted}>{node.description}</Text>}
      {node.collapsible ? (
        <SectionToggle
          nodeId={node.nodeId}
          heading={heading}
          expanded={expanded}
          onToggle={toggleExpanded}
          styles={styles}
        />
      ) : null}
      {shown ? (
        <View style={styles.grid}>
          {node.children.map((child, index) => (
            <View key={child.nodeId} style={[columnStyle(columns, spanOf(child)), styles.cell]}>
              <NodeView
                node={child}
                translate={translate}
                enclosingLevel={node.level}
                orderPath={`${orderPath}.${String(index)}`}
              />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** The columns one node occupies in its parent's grid. */
function spanOf(node: RenderNode): number {
  switch (node.kind) {
    case 'field':
    case 'record':
    case 'records':
      return node.colSpan;
    default:
      return Number.POSITIVE_INFINITY;
  }
}

/** The collapse toggle and the failure count it hides, subscribing on its own. */
function SectionToggle({
  nodeId,
  heading,
  expanded,
  onToggle,
  styles,
}: {
  readonly nodeId: string;
  readonly heading: string | undefined;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly styles: TreeStyles;
}): ReactElement {
  const slice = useLayoutNode(nodeId);
  const copy = useHostCopy();
  // The count is part of the words the button says, not a decoration beside them: one sentence is
  // painted and announced, so a reader hears which collapsed region holds blockers.
  const name =
    slice.errorCount === 0
      ? copy.sectionToggle(heading, expanded)
      : `${copy.sectionToggle(heading, expanded)} (${String(slice.errorCount)})`;
  return (
    <Pressable
      accessibilityRole="button"
      aria-expanded={expanded}
      onPress={onToggle}
      style={styles.option}
    >
      <Text style={styles.body}>{name}</Text>
    </Pressable>
  );
}

/** Whether jumping forward to `step` is gated by an earlier step that still has blockers or an unsatisfied gate. */
function isStepLocked(
  steps: readonly WizardStep[],
  step: WizardStep,
  currentIndex: number,
): boolean {
  if (step.index <= currentIndex) return false;
  // A step the reader has already visited stays reachable so returning to fix an earlier step
  // never strands them from revisiting progress; only unvisited steps ahead are gated.
  if (step.status !== 'unvisited') return false;
  for (let index = 0; index < step.index; index += 1) {
    if ((steps[index]?.problemCount ?? 0) > 0) return true;
  }
  return false;
}

function WizardView({
  node,
  translate,
  orderPath,
}: {
  readonly node: Extract<RenderNode, { kind: 'wizard' }>;
  readonly translate: RenderTranslate;
  readonly orderPath: string;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  const copy = useHostCopy();
  const wizard = useWizard();
  const props = toNativeProps(node);
  const current = node.children.find((step) => step.stepId === wizard.stepId) ?? node.children[0];
  const currentIndex =
    current === undefined ? -1 : wizard.steps.findIndex((step) => step.stepId === current.stepId);
  const [expanded, setExpandedMap] = useState<Readonly<Record<string, boolean>>>({});
  const [refusals, setRefusalMap] = useState<Readonly<Record<string, RowRefusalState | undefined>>>(
    {},
  );
  const setExpanded = useCallback((nodeId: string, next: boolean): void => {
    setExpandedMap((previous) => ({ ...previous, [nodeId]: next }));
  }, []);
  const setRefusal = useCallback((nodeId: string, next: RowRefusalState | undefined): void => {
    setRefusalMap((previous) => ({ ...previous, [nodeId]: next }));
  }, []);
  const uiState = useMemo<WizardUiState>(
    () => ({ expanded, setExpanded, refusals, setRefusal }),
    [expanded, setExpanded, refusals, setRefusal],
  );
  const total = wizard.steps.length;
  const announcement =
    current === undefined || currentIndex < 0
      ? ''
      : copy.stepAnnouncement(currentIndex + 1, total, current.title);
  const previousStepIdRef = useRef<string | undefined>(current?.stepId);
  useEffect(() => {
    if (current === undefined || previousStepIdRef.current === current.stepId) return;
    previousStepIdRef.current = current.stepId;
    announceUpdate(announcement, Platform.OS, true);
  }, [current, announcement]);
  const hasPrevious = currentIndex > 0;
  const nextStep = currentIndex >= 0 ? wizard.steps[currentIndex + 1] : undefined;
  const canMoveNext =
    nextStep !== undefined &&
    wizard.canAdvance &&
    !isStepLocked(wizard.steps, nextStep, currentIndex);
  return (
    <WizardUiContext.Provider value={uiState}>
      <View>
        <View
          accessibilityRole={props.accessibilityRole}
          accessibilityLabel={copy.stepsLabel()}
          style={styles.row}
        >
          {wizard.steps.map((step) => {
            const locked = isStepLocked(wizard.steps, step, currentIndex);
            return (
              <Checkpoint
                key={step.stepId}
                step={step}
                total={total}
                translate={translate}
                current={step.stepId === wizard.stepId}
                locked={locked}
                onSelect={() => {
                  if (!locked) wizard.setStepId(step.stepId);
                }}
                styles={styles}
              />
            );
          })}
        </View>
        <Text style={styles.muted} accessibilityLiveRegion="polite" testID="wizard-step-status">
          {announcement}
        </Text>
        {current === undefined ? null : (
          <NodeView
            node={current}
            translate={translate}
            enclosingLevel={current.level}
            orderPath={orderPath}
          />
        )}
        {total > 1 ? (
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.stepPrevious()}
              accessibilityState={{ disabled: !hasPrevious }}
              aria-disabled={!hasPrevious}
              disabled={!hasPrevious}
              onPress={() => {
                if (hasPrevious) wizard.previous();
              }}
              style={styles.option}
            >
              <Text style={styles.body}>{copy.stepPrevious()}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.stepNext()}
              accessibilityState={{ disabled: !canMoveNext }}
              aria-disabled={!canMoveNext}
              disabled={!canMoveNext}
              onPress={() => {
                if (canMoveNext) wizard.next();
              }}
              style={styles.option}
            >
              <Text style={styles.body}>{copy.stepNext()}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </WizardUiContext.Provider>
  );
}

/** The state word one checkpoint says after its title; a blocked count is stated separately. */
function checkpointStateText(copy: HostCopy, step: WizardStep): string | undefined {
  switch (step.status) {
    case 'current':
      return copy.stepStateCurrent();
    case 'complete':
      return copy.stepStateComplete();
    case 'blocked':
      return undefined;
    case 'unvisited':
      return copy.stepStateUnvisited();
  }
}

/** The glyph a checkpoint paints: its place, a check when clean, a warning when blocked. */
function checkpointMarker(step: WizardStep): string {
  switch (step.status) {
    case 'complete':
      return '\u2713';
    case 'blocked':
      return '!';
    case 'current':
    case 'unvisited':
      return String(step.index + 1);
  }
}

/**
 * One checkpoint in the wizard's bar.
 *
 * Every page stays reachable through an ordinary button, and each checkpoint says its place, its
 * title and its state in words. The Web target states the current page with `aria-current="step"`;
 * native screen readers receive the same fact in the localized accessible name. Ordinary buttons
 * keep Enter, Space and sequential keyboard navigation without promising a tab widget's custom
 * arrow-key interaction.
 */
function Checkpoint({
  step,
  total,
  translate,
  current,
  locked,
  onSelect,
  styles,
}: {
  readonly step: WizardStep;
  readonly total: number;
  readonly translate: RenderTranslate;
  readonly current: boolean;
  readonly locked: boolean;
  readonly onSelect: () => void;
  readonly styles: TreeStyles;
}): ReactElement {
  const copy = useHostCopy();
  const title = translate(step.titleKey);
  const stateText = checkpointStateText(copy, step);
  // The current page can already have blockers. Like the reference renderer, every reached page
  // states its count; only an unvisited page keeps its reasons unspoken until the reader arrives.
  const problemText =
    step.problemCount > 0 && step.status !== 'unvisited'
      ? copy.stepStateBlocked(step.problemCount)
      : undefined;
  const label = `${copy.stepAnnouncement(step.index + 1, total, title)}${
    stateText === undefined ? '' : `, ${stateText}`
  }${problemText === undefined ? '' : `, ${problemText}`}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: locked }}
      aria-disabled={locked}
      disabled={locked}
      aria-current={current ? 'step' : undefined}
      onPress={() => {
        if (!locked) onSelect();
      }}
      style={current ? styles.selected : styles.option}
    >
      <Text style={current ? styles.checkpointCurrent : styles.body}>
        {`${checkpointMarker(step)} ${title}`}
      </Text>
      {problemText === undefined ? null : <Text style={styles.danger}>{problemText}</Text>}
    </Pressable>
  );
}

function StepView({
  node,
  translate,
  orderPath,
}: {
  readonly node: Extract<RenderNode, { kind: 'step' }>;
  readonly translate: RenderTranslate;
  readonly orderPath: string;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  const sizeClass = useNativeSizeClass();
  const columns = effectiveColumns(node.columns, sizeClass);
  const props = toNativeProps(node);
  const idPrefix = useIdPrefix();
  const chain = useContext(InputChainContext);
  const reveal = useRevealCoordinator();
  const headingRef = useRef<ViewInstance | null>(null);
  // Move focus to the active step heading on step transitions while keeping initial mount polite,
  // unless a cross-step reveal request claimed this step transition to focus its target control.
  const shownStepIdRef = useRef(node.stepId);
  useEffect(() => {
    const pending = reveal.claim(node.stepId);
    if (pending !== undefined) {
      shownStepIdRef.current = node.stepId;
      if (chain !== undefined) {
        const focusable = chain.focusableBindings();
        const binding = resolveChainBinding(focusable, idPrefix, pending.targetId, undefined);
        if (binding !== undefined && chain.focusBinding(binding)) return;
      }
      focusTarget(headingRef.current, Platform.OS);
      return;
    }
    if (shownStepIdRef.current === node.stepId) return;
    shownStepIdRef.current = node.stepId;
    focusTarget(headingRef.current, Platform.OS);
  }, [node.stepId, reveal, chain, idPrefix]);
  return (
    <View ref={headingRef} tabIndex={-1} {...headingViewProps(props, `step:${node.stepId}`)}>
      <Text style={styles.subheading}>{node.title}</Text>
      {node.description === undefined ? null : <Text style={styles.muted}>{node.description}</Text>}
      <View style={styles.grid}>
        {node.children.map((child, index) => (
          <View key={child.nodeId} style={[columnStyle(columns, spanOf(child)), styles.cell]}>
            <NodeView
              node={child}
              translate={translate}
              enclosingLevel={node.level}
              orderPath={`${orderPath}.${String(index)}`}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

function SummaryView({
  node,
}: {
  readonly node: Extract<RenderNode, { kind: 'summary_card' }>;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  const display = useHostValueDisplay();
  const props = toNativeProps(node);
  return (
    <View
      accessibilityRole={props.accessibilityRole}
      accessibilityLabel={props.accessibilityLabel}
      style={styles.summaryCard}
    >
      <Text style={styles.subheading}>{node.title}</Text>
      {node.body === undefined ? null : <Text style={styles.body}>{node.body}</Text>}
      {node.readouts.map((readout, index) => (
        <Text
          key={`${String(index)}:${readout.label}`}
          style={styles.body}
        >{`${readout.label}: ${renderDisplayText(renderValueText(readout.value, display))}`}</Text>
      ))}
      {node.fields.map((field) => (
        <SummaryField
          key={field.fieldId}
          fieldId={field.fieldId}
          label={field.label}
          styles={styles}
        />
      ))}
    </View>
  );
}

function SummaryField({
  fieldId,
  label,
  styles,
}: {
  readonly fieldId: string;
  readonly label: string;
  readonly styles: TreeStyles;
}): ReactElement {
  const field = useField(fieldId);
  const display = useHostValueDisplay();
  // The same provider-then-catalogue port as a literal readout; an undecided value uses the
  // shared dash projection instead of painting blank.
  return (
    <Text
      style={styles.body}
    >{`${label}: ${renderDisplayText(renderFieldText(field, display))}`}</Text>
  );
}

/** Where focus goes once the row list has committed a structural mutation. */
type RowFocusTarget =
  | { readonly kind: 'remove'; readonly rowKey: string | number }
  | { readonly kind: 'add' }
  | { readonly kind: 'appended' }
  | {
      readonly kind: 'move';
      readonly rowKey: string | number;
      readonly direction: 'up' | 'down';
    };

/** A structural refusal's detail: the engine's own message, or the host's fallback sentence. */
function refusalDetail(error: unknown, copy: HostCopy): string {
  return error instanceof Error ? error.message : copy.rowRefused();
}

/** The captured-media constraint this renderer writes a sentence for, `MODEL-2.1.20`. */
type MediaBlocker = Extract<FormBlocker, { kind: 'media' }>;

/** Names the array entry when a media constraint was raised by one, so the sentence is unambiguous. */
function mediaLabel(label: string, blocker: MediaBlocker): string {
  return blocker.index === undefined ? label : `${label} #${String(blocker.index + 1)}`;
}

/**
 * A single record: one named group of its members' controls.
 *
 * A record has exactly one value, so there is no row key and no structural operation: each
 * member binds by its own identifier and reads or writes its cell inside the container.
 */
function RecordView({
  node,
  translate,
  enclosingLevel,
  orderPath,
  rowKey,
  rowName,
}: {
  readonly node: RenderRecordNode;
  readonly translate: RenderTranslate;
  readonly enclosingLevel: RenderHeadingLevel;
  readonly orderPath: string;
  readonly rowKey?: string | number;
  readonly rowName: string | undefined;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  return (
    <View accessibilityRole="summary" accessibilityLabel={node.label}>
      <Text style={styles.subheading}>{node.label}</Text>
      {node.description === undefined ? null : <Text style={styles.muted}>{node.description}</Text>}
      {node.members.map((member, index) => (
        <MemberView
          key={member.nodeId}
          member={member}
          translate={translate}
          enclosingLevel={enclosingLevel}
          orderPath={`${orderPath}.${String(index)}`}
          {...(rowKey === undefined ? {} : { rowKey })}
          rowName={rowName}
        />
      ))}
    </View>
  );
}

/** Localized refusal painted where a repeating row declares a nested repeating array. */
function NestedRecordsRefusal({ fieldId }: { readonly fieldId: string }): ReactElement {
  const copy = useHostCopy();
  const activeTheme = useNativeTheme();
  return (
    <Text style={treeStylesFor(activeTheme).muted} testID={`nested-records:${fieldId}`}>
      {copy.nestedListRefused()}
    </Text>
  );
}

/** One record member: a control, a nested record, or a nested repeating record. */
function MemberView({
  member,
  translate,
  enclosingLevel,
  orderPath,
  rowKey,
  rowName,
}: {
  readonly member: RenderRecordNode['members'][number];
  readonly translate: RenderTranslate;
  readonly enclosingLevel: RenderHeadingLevel;
  readonly orderPath: string;
  readonly rowKey?: string | number;
  readonly rowName: string | undefined;
}): ReactElement | null {
  if (member.kind === 'field') {
    return (
      <InputOrderContext.Provider value={orderPath}>
        <Control
          node={member}
          translate={translate}
          {...(rowKey === undefined ? {} : { rowKey })}
          rowName={rowName}
        />
      </InputOrderContext.Provider>
    );
  }
  return (
    <ContainerMemberView
      member={member}
      translate={translate}
      enclosingLevel={enclosingLevel}
      orderPath={orderPath}
      {...(rowKey === undefined ? {} : { rowKey })}
      rowName={rowName}
    />
  );
}

/** A nested record or repeating-record member, omitted when its binding is not visible. */
function ContainerMemberView({
  member,
  translate,
  enclosingLevel,
  orderPath,
  rowKey,
  rowName,
}: {
  readonly member: Exclude<RenderRecordNode['members'][number], { readonly kind: 'field' }>;
  readonly translate: RenderTranslate;
  readonly enclosingLevel: RenderHeadingLevel;
  readonly orderPath: string;
  readonly rowKey?: string | number;
  readonly rowName: string | undefined;
}): ReactElement | null {
  const visible = useFieldVisible(member.fieldId, rowKey);
  const layoutComponents = useLayoutComponents();
  const activeTheme = useNativeTheme();
  if (!visible) return null;
  switch (member.kind) {
    case 'record': {
      const content = (
        <RecordView
          node={member}
          translate={translate}
          enclosingLevel={enclosingLevel}
          orderPath={orderPath}
          {...(rowKey === undefined ? {} : { rowKey })}
          rowName={rowName}
        />
      );
      const CustomRecord = layoutComponents?.record;
      if (CustomRecord !== undefined) {
        return (
          <CustomRecord
            node={member}
            translate={translate}
            level={enclosingLevel}
            theme={activeTheme}
          >
            {content}
          </CustomRecord>
        );
      }
      return content;
    }
    case 'records':
      if (rowKey !== undefined) {
        // v1 addresses no row for an array nested inside another array's row: the engine refuses
        // the binding (`IDENTITY_UNSUPPORTED`), so there is no list a host could paint here. Say
        // so in a localized sentence instead of throwing out of render.
        return <NestedRecordsRefusal fieldId={member.fieldId} />;
      }
      return (
        <NodeView
          node={member}
          translate={translate}
          enclosingLevel={enclosingLevel}
          orderPath={orderPath}
        />
      );
  }
}

/** Runs `array.remove` outside `RecordsView` so the component compiles with zero compiler bailouts. */
function tryRemoveRow(
  remove: (rowKey: string | number) => void,
  rowKey: string | number,
  copy: HostCopy,
): RowRefusalState | undefined {
  try {
    remove(rowKey);
    return undefined;
  } catch (error) {
    return {
      sentence: copy.rowRemoveFailed(),
      detail: refusalDetail(error, copy),
    };
  }
}

/** Runs `array.append` outside `RecordsView` so the component compiles with zero compiler bailouts. */
function tryAppendRow(
  append: (row: WireRecord) => void,
  row: WireRecord,
  copy: HostCopy,
): RowRefusalState | undefined {
  try {
    append(row);
    return undefined;
  } catch (error) {
    return {
      sentence: copy.rowAddFailed(),
      detail: refusalDetail(error, copy),
    };
  }
}

/** Runs `array.moveRow` outside `RecordsView` so the component compiles with zero compiler bailouts. */
function tryMoveRow(
  moveRow: (rowKey: string | number, toIndex: number) => void,
  rowKey: string | number,
  toIndex: number,
  copy: HostCopy,
): RowRefusalState | undefined {
  try {
    moveRow(rowKey, toIndex);
    return undefined;
  } catch (error) {
    return {
      sentence: copy.rowRefused(),
      detail: refusalDetail(error, copy),
    };
  }
}

/** Finds the first field member id inside a repeating record template, for focus on row append. */
function firstFieldMemberId(members: RenderRecordsNode['members']): string | undefined {
  for (const member of members) {
    if (member.kind === 'field') return member.fieldId;
    if (member.kind === 'record') {
      const nested = firstFieldMemberId(member.members);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

/**
 * A repeating record: one row per committed identity, each member bound by its row key.
 *
 * The rows are the session's own identities, so an edit in one row re-renders that row and the
 * list does not move. A row the container permits removing gets a control that names the row's
 * own key, because a position is not an identity once a row has been removed. A structural
 * refusal is painted rather than thrown out of the handler, and a successful append, move, or
 * removal moves accessibility focus and announces the updated list state.
 */
function RecordsView({
  node,
  translate,
  enclosingLevel,
  orderPath,
}: {
  readonly node: RenderRecordsNode;
  readonly translate: RenderTranslate;
  readonly enclosingLevel: RenderHeadingLevel;
  readonly orderPath: string;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  const array = useFieldArray(node.fieldId);
  const copy = useHostCopy();
  const chain = useContext(InputChainContext);
  const wizardUi = useContext(WizardUiContext);
  const [localRefusal, setLocalRefusal] = useState<RowRefusalState | undefined>(undefined);
  const refusal = wizardUi !== undefined ? wizardUi.refusals[node.nodeId] : localRefusal;
  const setRefusal = (next: RowRefusalState | undefined): void => {
    if (wizardUi !== undefined) wizardUi.setRefusal(node.nodeId, next);
    else setLocalRefusal(next);
  };
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [rowFocus, setRowFocus] = useState<
    { readonly id: number; readonly target: RowFocusTarget } | undefined
  >(undefined);
  const nextRowFocusId = useRef(0);
  const handledRowFocusId = useRef<number | undefined>(undefined);
  const removeButtons = useRef<Map<string, PressableInstance> | null>(null);
  const moveUpButtons = useRef<Map<string, PressableInstance> | null>(null);
  const moveDownButtons = useRef<Map<string, PressableInstance> | null>(null);
  const addButton = useRef<PressableInstance | null>(null);
  const props = toNativeProps(node);
  const firstMemberId = firstFieldMemberId(node.members);
  const requestRowFocus = (target: RowFocusTarget): void => {
    nextRowFocusId.current += 1;
    setRowFocus({ id: nextRowFocusId.current, target });
  };
  useEffect(() => {
    // Consume each row-focus request at most once so subsequent `array.rows` republishes
    // (permission toggles or natural-key edits) never replay stale focus movement.
    if (rowFocus === undefined || handledRowFocusId.current === rowFocus.id) return;
    handledRowFocusId.current = rowFocus.id;
    const { target } = rowFocus;
    if (target.kind === 'appended') {
      const last = array.rows[array.rows.length - 1];
      if (last !== undefined) {
        if (firstMemberId !== undefined && chain !== undefined) {
          const moved = chain.focusBinding(bindingKeyOf(firstMemberId, last.rowKey));
          if (moved) return;
        }
        const fallback = removeButtons.current?.get(String(last.rowKey)) ?? addButton.current;
        focusTarget(fallback, Platform.OS);
      }
      return;
    }
    if (target.kind === 'move') {
      const key = String(target.rowKey);
      const preferred =
        target.direction === 'up'
          ? (moveUpButtons.current?.get(key) ?? moveDownButtons.current?.get(key) ?? null)
          : (moveDownButtons.current?.get(key) ?? moveUpButtons.current?.get(key) ?? null);
      focusTarget(preferred, Platform.OS);
      return;
    }
    // The Web target focuses the host element itself. iOS moves screen reader focus through the
    // native tag; Android's accessibility-focus call is a no-op, so there the polite live region
    // that states how many rows remain is what tells the reader the removal landed.
    focusTarget(
      target.kind === 'add'
        ? addButton.current
        : (removeButtons.current?.get(String(target.rowKey)) ?? null),
      Platform.OS,
    );
  }, [rowFocus, array.rows, firstMemberId, chain]);
  const removeRow = (rowKey: string | number, index: number): void => {
    const next = array.rows[index + 1] ?? array.rows[index - 1];
    setRefusal(undefined);
    const error = tryRemoveRow(array.remove, rowKey, copy);
    if (error !== undefined) {
      setRefusal(error);
      return;
    }
    const announcement = copy.rowRemoved(array.rows.length - 1);
    const liveRegionChanged = status !== announcement;
    setStatus(announcement);
    announceUpdate(announcement, Platform.OS, liveRegionChanged);
    requestRowFocus(next === undefined ? { kind: 'add' } : { kind: 'remove', rowKey: next.rowKey });
  };
  const moveRow = (
    rowKey: string | number,
    rawRowName: string | undefined,
    index: number,
    delta: -1 | 1,
  ): void => {
    const target = index + delta;
    if (target < 0 || target >= array.rows.length) return;
    setRefusal(undefined);
    const error = tryMoveRow(array.moveRow, rowKey, target, copy);
    if (error !== undefined) {
      setRefusal(error);
      return;
    }
    // Compute fallback positional names against the post-move index so assigned rows are announced
    // with their updated position name rather than their pre-move position.
    const movedRowName = renderRowName(node.label, rawRowName, target);
    const announcement = copy.rankMoved(movedRowName, target + 1, array.rows.length);
    const liveRegionChanged = status !== announcement;
    setStatus(announcement);
    announceUpdate(announcement, Platform.OS, liveRegionChanged);
    const focusDirection: 'up' | 'down' =
      target === 0
        ? 'down'
        : target === array.rows.length - 1
          ? 'up'
          : delta === -1
            ? 'up'
            : 'down';
    requestRowFocus({ kind: 'move', rowKey, direction: focusDirection });
  };
  const appendRow = (): void => {
    setRefusal(undefined);
    const row: WireRecord =
      node.naturalKey === undefined ? {} : { [node.naturalKey]: freeNaturalKey(array.rows) };
    const error = tryAppendRow(array.append, row, copy);
    if (error !== undefined) {
      setRefusal(error);
      return;
    }
    const nextTotal = array.rows.length + 1;
    const announcement = copy.rowAdded(nextTotal, nextTotal);
    const liveRegionChanged = status !== announcement;
    setStatus(announcement);
    announceUpdate(announcement, Platform.OS, liveRegionChanged);
    requestRowFocus({ kind: 'appended' });
  };
  const canReorder = array.mutations.move && array.rows.length > 1;
  return (
    <View accessibilityRole={props.accessibilityRole} accessibilityLabel={props.accessibilityLabel}>
      <Text style={styles.subheading}>{node.label}</Text>
      {array.rows.length === 0 ? <Text style={styles.muted}>{copy.rowsEmpty()}</Text> : null}
      {array.rows.map((row, index) => {
        const rowName = renderRowName(node.label, row.rowName, index);
        const canMoveUp = index > 0;
        const canMoveDown = index < array.rows.length - 1;
        return (
          <View
            key={row.bindingKey}
            accessibilityLabel={rowName}
            testID={`row:${node.fieldId}:${String(row.rowKey)}`}
          >
            {node.members.map((member, memberIndex) => (
              <MemberView
                key={member.nodeId}
                member={member}
                rowKey={row.rowKey}
                rowName={row.rowName}
                enclosingLevel={enclosingLevel}
                orderPath={`${orderPath}.${String(index)}.${String(memberIndex)}`}
                translate={translate}
              />
            ))}
            {canReorder || array.mutations.remove ? (
              <View style={styles.row}>
                {canReorder ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={copy.rankMoveUp(rowName)}
                      accessibilityState={{ disabled: !canMoveUp }}
                      aria-disabled={!canMoveUp}
                      disabled={!canMoveUp}
                      style={styles.option}
                      ref={(instance) => {
                        const key = String(row.rowKey);
                        if (instance === null) {
                          moveUpButtons.current?.delete(key);
                          return;
                        }
                        if (moveUpButtons.current === null) {
                          moveUpButtons.current = new Map();
                        }
                        moveUpButtons.current.set(key, instance);
                      }}
                      onPress={() => {
                        if (canMoveUp) moveRow(row.rowKey, row.rowName, index, -1);
                      }}
                    >
                      <Text style={styles.body}>{copy.rankMoveUp(rowName)}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={copy.rankMoveDown(rowName)}
                      accessibilityState={{ disabled: !canMoveDown }}
                      aria-disabled={!canMoveDown}
                      disabled={!canMoveDown}
                      style={styles.option}
                      ref={(instance) => {
                        const key = String(row.rowKey);
                        if (instance === null) {
                          moveDownButtons.current?.delete(key);
                          return;
                        }
                        if (moveDownButtons.current === null) {
                          moveDownButtons.current = new Map();
                        }
                        moveDownButtons.current.set(key, instance);
                      }}
                      onPress={() => {
                        if (canMoveDown) moveRow(row.rowKey, row.rowName, index, 1);
                      }}
                    >
                      <Text style={styles.body}>{copy.rankMoveDown(rowName)}</Text>
                    </Pressable>
                  </>
                ) : null}
                {array.mutations.remove ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={copy.removeRow(rowName)}
                    style={styles.option}
                    ref={(instance) => {
                      const key = String(row.rowKey);
                      if (instance === null) {
                        removeButtons.current?.delete(key);
                        return;
                      }
                      if (removeButtons.current === null) {
                        removeButtons.current = new Map();
                      }
                      removeButtons.current.set(key, instance);
                    }}
                    onPress={() => removeRow(row.rowKey, index)}
                  >
                    <Text style={styles.body}>{copy.removeRow(rowName)}</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
      {array.mutations.append ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.addRow()}
          style={styles.option}
          ref={(instance) => {
            addButton.current = instance;
          }}
          onPress={appendRow}
        >
          <Text style={styles.body}>{copy.addRow()}</Text>
        </Pressable>
      ) : null}
      {refusal === undefined ? null : (
        <View accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.danger}>{refusal.sentence}</Text>
          {refusal.detail === undefined ? null : <Text style={styles.muted}>{refusal.detail}</Text>}
        </View>
      )}
      <Text style={styles.muted} accessibilityLiveRegion="polite">
        {status}
      </Text>
    </View>
  );
}

/**
 * Stable keys for one derived list: the item's own identity, with an occurrence suffix only for
 * items whose identities are identical (which are interchangeable, so the position never becomes
 * the key).
 */
function withKeys<T>(
  items: readonly T[],
  identity: (item: T) => string,
): readonly { readonly item: T; readonly key: string }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = identity(item);
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return { item, key: occurrence === 0 ? base : `${base}\u0000${String(occurrence)}` };
  });
}

/**
 * The announced failures.
 *
 * A refused submit is the one failure worth interrupting a reader for. Android says so through the
 * assertive live region when its text changes and through an explicit announcement when an
 * existing region says the same thing. iOS has no live region and is announced explicitly, and the
 * Web target moves focus into the summary so the region speaks from where the reader now is. The
 * attempt counter is the signal, not the summary appearing: a reason can be decided before any
 * submit, so a painted summary says nothing about one.
 *
 * Every reason keeps its own text, and a reason that names a control with a registered focus
 * target is that control: activating it moves the reader to the field it names.
 *
 * Painted from a host-built tree through `LayoutTree` there is no submit owner above it, so it
 * states the reasons without submit-driven focus or an explicit announcement: only `ErrorSummary`
 * knows an attempt was refused. The live-region prop still applies on platforms that support it.
 */
function ErrorSummaryView({
  node,
}: {
  readonly node: Extract<RenderNode, { kind: 'error_summary' }>;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  const props = toNativeProps(node);
  const form = useFormState();
  const idPrefix = useIdPrefix();
  const chain = useContext(InputChainContext);
  const wizard = useWizard();
  const reveal = useRevealCoordinator();
  const claimVerdictAnnouncement = useClaimVerdictAnnouncement();
  // A host that painted this summary outside the form's own tree shares its registry through
  // `FormFocusProvider`; without one, mounted-step reasons stay plain text while cross-step
  // shortcuts can still reveal their target step through the shared session coordinator.
  const focusable = useSyncExternalStore(
    chain?.subscribe ?? subscribeToNothing,
    chain?.focusableBindings ?? emptyFocusableBindings,
    chain?.focusableBindings ?? emptyFocusableBindings,
  );
  const summaryTargets = useMemo(
    () => summaryTargetsOf(focusable, idPrefix),
    [focusable, idPrefix],
  );
  const summaryRef = useRef<ViewInstance | null>(null);
  const firstReasonRef = useRef<PressableInstance | null>(null);
  const owner = useContext(ErrorSummaryOwnerContext);
  const isAlert = owner.tone === 'alert';
  const previousMessageRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const liveRegionChanged = previousMessageRef.current !== props.accessibilityLabel;
    previousMessageRef.current = props.accessibilityLabel;
    if (!owner.announceVerdict) return;
    if (!form.verdictStated || form.verdict === 'SUBMIT') return;
    if (!claimVerdictAnnouncement(form.verdictSequence)) return;
    announceUpdate(props.accessibilityLabel, Platform.OS, liveRegionChanged);
    // A plain native View is not an iOS accessibility element. Focus the first reason there,
    // which is accessible whether it is plain text or a field shortcut, rather than grouping the
    // container and hiding its interactive children. The Web target focuses the container itself.
    const target = movesAccessibilityFocus(Platform.OS)
      ? (firstReasonRef.current ?? summaryRef.current)
      : summaryRef.current;
    focusTarget(target, Platform.OS);
  }, [
    owner.announceVerdict,
    form.verdictStated,
    form.verdict,
    form.verdictSequence,
    claimVerdictAnnouncement,
    props.accessibilityLabel,
  ]);
  const textStyle = isAlert ? styles.danger : styles.body;
  return (
    <View
      ref={summaryRef}
      // Programmatic focus only: the summary takes focus after a refused submit without joining
      // the tab order.
      tabIndex={-1}
      {...(isAlert
        ? {
            accessibilityRole: props.accessibilityRole,
            accessibilityLiveRegion: props.accessibilityLiveRegion,
          }
        : {
            role: 'status',
            accessibilityLiveRegion: 'polite',
          })}
      style={isAlert ? styles.calloutDanger : styles.callout}
    >
      {withKeys(node.items, (item) => `${item.targetId}\u0000${item.message}`).map(
        ({ item, key }, index) => {
          const sentence =
            item.label === undefined ? item.message : `${item.label}: ${item.message}`;
          const binding =
            summaryTargets.get(item.targetId) ??
            (item.fieldId !== undefined && item.targetId === item.fieldId
              ? summaryTargets.get(fieldDomId(idPrefix, bindingKeyOf(item.fieldId)))
              : undefined);
          const canFocusMounted = binding !== undefined && focusable.has(binding);
          const crossStepId =
            !canFocusMounted &&
            item.stepId !== undefined &&
            item.stepId !== wizard.stepId &&
            isReachableWizardStep(wizard.steps, item.stepId)
              ? item.stepId
              : undefined;
          if (!canFocusMounted && crossStepId === undefined) {
            return (
              <Text key={key} ref={index === 0 ? firstReasonRef : undefined} style={textStyle}>
                {sentence}
              </Text>
            );
          }
          return (
            <Pressable
              key={key}
              ref={index === 0 ? firstReasonRef : undefined}
              accessibilityRole="button"
              onPress={() => {
                if (canFocusMounted) {
                  chain?.focusBinding(binding);
                  return;
                }
                if (crossStepId !== undefined) {
                  reveal.request(crossStepId, item.targetId);
                  wizard.setStepId(crossStepId);
                }
              }}
              style={styles.option}
            >
              <Text style={textStyle}>{sentence}</Text>
            </Pressable>
          );
        },
      )}
    </View>
  );
}

/** Props for `RenderedForm`. */
export interface RenderedFormProps {
  /**
   * The declarations the tree resolves labels and controls from.
   *
   * Omit it and the form reads the declarations the enclosing `FormProvider` was opened with.
   */
  readonly fields?: readonly CompiledField[] | undefined;
  readonly translate: RenderTranslate;
  /** Host controls that replace default control entries; composes over outer context when supplied. */
  readonly components?: ControlComponents | undefined;
  /** Host containers that replace rendered containers; composes over outer context when supplied. */
  readonly layout?: LayoutComponents | undefined;
  /** Complete or partial theme overrides; composes over outer `NativeThemeProvider` when supplied. */
  readonly theme?: NativeTheme | NativeThemeOverrides | undefined;
  /**
   * The width of the container this form is painted in, in points, for a pane narrower than the
   * device window. The form always paints inside a `NativeViewportProvider`, so an omitted width
   * leaves an enclosing provider's width, or the device window's, in force.
   */
  readonly viewportWidth?: number | undefined;
  /** The width band to paint at, when the host already decided it rather than measured it. */
  readonly sizeClass?: NativeSizeClass | undefined;
  /** Active locale tag for built-in RTL layout direction; defaults to the session's resolved locale. */
  readonly locale?: string | undefined;
}

/** Hands a failure to the provider's own boundary instead of shadowing its stated fallback. */
function rethrowRenderError(error: unknown): never {
  throw error;
}

/** The layout walk and the tree it paints, inside the boundary that catches the walk throwing. */
function FormTree({
  fields,
  translate,
  components,
  layout: layoutOverride,
  viewportWidth,
  sizeClass,
  locale,
  direction,
}: {
  readonly fields: readonly CompiledField[];
  readonly translate: RenderTranslate;
  readonly components?: ControlComponents | undefined;
  readonly layout?: LayoutComponents | undefined;
  readonly viewportWidth?: number | undefined;
  readonly sizeClass?: NativeSizeClass | undefined;
  readonly locale?: string | undefined;
  readonly direction?: Direction | undefined;
}): ReactElement {
  const layout = useLayout();
  const nodes = useMemo(
    () => renderLayout({ layout, fields, translate }),
    [layout, fields, translate],
  );
  return (
    <LayoutTree
      nodes={nodes}
      translate={translate}
      {...(locale === undefined ? {} : { locale })}
      {...(direction === undefined ? {} : { direction })}
      {...(components === undefined ? {} : { components })}
      {...(layoutOverride === undefined ? {} : { layout: layoutOverride })}
      {...(viewportWidth === undefined ? {} : { viewportWidth })}
      {...(sizeClass === undefined ? {} : { sizeClass })}
    />
  );
}

/**
 * The chrome the layout states, and nothing that a value edit moves.
 *
 * The tree is built from the layout and memoised on its identity, so a keystroke that changes no
 * visibility, message or readout does not rebuild it. The announced failures are their own
 * component for the same reason.
 *
 * Wraps the layout walk in a React Native-safe `FormErrorBoundary` whenever the enclosing
 * `FormProvider` stated no `renderError` of its own, keeping `NativeThemeProvider` (when `theme`
 * is passed) and `LocaleContext.Provider` above the boundary so the fallback renders `<View>` and
 * `<Text>` in the active theme and locale with zero DOM primitives.
 */
export function RenderedForm({
  fields,
  translate,
  components,
  layout: layoutOverride,
  theme: themeOverride,
  viewportWidth,
  sizeClass,
  locale,
}: RenderedFormProps): ReactElement {
  const hasHostRenderError = useHasHostRenderError();
  const sessionFields = useFormFields();
  const sessionLocale = useLocaleAttributes(locale);
  const declarations = fields ?? sessionFields;
  const bounded = (
    <LocaleContext.Provider value={sessionLocale.lang}>
      <FormErrorBoundary
        renderError={hasHostRenderError ? rethrowRenderError : renderNativeFormError}
      >
        <FormTree
          fields={declarations}
          translate={translate}
          locale={sessionLocale.lang}
          direction={sessionLocale.dir}
          {...(components === undefined ? {} : { components })}
          {...(layoutOverride === undefined ? {} : { layout: layoutOverride })}
          {...(viewportWidth === undefined ? {} : { viewportWidth })}
          {...(sizeClass === undefined ? {} : { sizeClass })}
        />
      </FormErrorBoundary>
    </LocaleContext.Provider>
  );
  return themeOverride === undefined ? (
    bounded
  ) : (
    <NativeThemeProvider theme={themeOverride}>{bounded}</NativeThemeProvider>
  );
}

/**
 * The derived issue list for one form session: decided failures, waiting requirements, and
 * host-supplied `extraItems`, sharing one derivation with `ErrorSummary`.
 */
export interface IssueList {
  /** Decided failures first, then waiting requirements, then host-supplied `extraItems`. */
  readonly items: readonly RenderErrorInput[];
  /** Number of decided failures (including host `extraItems`). */
  readonly failureCount: number;
  /** Whether any decided failure is present (assertive alert vs polite status). */
  readonly failed: boolean;
  /** Total number of entries in `items`. */
  readonly count: number;
}

/**
 * Derives the session's ordered issue list (decided failures, waiting requirements, and host
 * `extraItems`) with wizard `stepId` attribution and `withheldMessage` fallback.
 */
export function useIssueList(
  fields: readonly CompiledField[] | undefined,
  translate: RenderTranslate,
  extraItems?: readonly RenderErrorInput[],
): IssueList {
  const summary = useFormState();
  const sessionFields = useFormFields();
  const declarations = fields ?? sessionFields;
  const stepByField = useFieldStepMap(declarations);
  const copy = useHostCopy();
  const idPrefix = useIdPrefix();
  return useMemo(() => {
    const translateIssue: RenderTranslate = (key, params, options) =>
      translateMessage(translate, key, params, options?.paramsWithheld, copy.withheldMessage);
    return deriveIssueItems({
      summary,
      fields: declarations,
      translate: translateIssue,
      copy,
      idPrefix,
      stepByField,
      extraItems,
      includeFieldIdOnCopyItems: true,
      formatMediaLabel: mediaLabel,
    });
  }, [summary, declarations, translate, copy, idPrefix, stepByField, extraItems]);
}

/**
 * Returns a callback that focuses one issue's mounted control via `InputChainRegistry` or
 * navigates and schedules a cross-step focus reveal via `useRevealCoordinator()`.
 */
export function useFocusBinding(
  fields?: readonly CompiledField[],
): (issue: RenderErrorInput) => boolean {
  const chain = useContext(InputChainContext);
  const idPrefix = useIdPrefix();
  const stepByField = useFieldStepMap(fields);
  const wizard = useWizard();
  const reveal = useRevealCoordinator();
  return useCallback(
    (issue: RenderErrorInput): boolean => {
      if (chain !== undefined) {
        const focusable = chain.focusableBindings();
        const binding = resolveChainBinding(focusable, idPrefix, issue.targetId, issue.fieldId);
        if (binding !== undefined) {
          return chain.focusBinding(binding);
        }
      }
      const targetStepId =
        issue.stepId ?? (issue.fieldId === undefined ? undefined : stepByField.get(issue.fieldId));
      const targetId = issueTargetId(issue, idPrefix);
      if (
        targetStepId !== undefined &&
        targetId !== undefined &&
        targetStepId !== wizard.stepId &&
        isReachableWizardStep(wizard.steps, targetStepId)
      ) {
        reveal.request(targetStepId, targetId);
        wizard.setStepId(targetStepId);
        return true;
      }
      return false;
    },
    [chain, idPrefix, stepByField, wizard, reveal],
  );
}

/** Props for `ErrorSummary`. */
export interface ErrorSummaryProps {
  /**
   * The declarations the labels and targets are resolved from.
   *
   * Omit it and the summary reads the declarations the enclosing `FormProvider` was opened with.
   */
  readonly fields?: readonly CompiledField[] | undefined;
  readonly translate: RenderTranslate;
  /**
   * Host-owned issues the shared adapter cannot derive, appended after the session's own and
   * counted as decided failures.
   */
  readonly extraItems?: readonly RenderErrorInput[] | undefined;
}

/** The announced failures, painted wherever the host places the summary. */
export function ErrorSummary({
  fields,
  translate,
  extraItems,
}: ErrorSummaryProps): ReactElement | null {
  const sessionFields = useFormFields();
  const declarations = fields ?? sessionFields;
  const issues = useIssueList(declarations, translate, extraItems);
  // The session's own prefix, so the announcement names this form's controls rather than the
  // first provider's on a page that renders two.
  const idPrefix = useIdPrefix();
  const node = renderErrorSummary({
    errors: issues.items,
    fields: declarations,
    translate,
    idPrefix,
  });
  return node === undefined ? null : (
    <ErrorSummaryOwnerContext.Provider value={issues.failed ? OWNER_ALERT : OWNER_STATUS}>
      <NodeView node={node} translate={translate} enclosingLevel={2} orderPath="0" />
    </ErrorSummaryOwnerContext.Provider>
  );
}

/**
 * The fallback a React Native host hands to `FormProvider`'s `renderError`, and the default
 * `RenderedForm` installs when the enclosing `FormProvider` stated no `renderError` of its own.
 *
 * `FormProvider`'s own default fallback is built from DOM elements, which React Native refuses;
 * rather than risk a second fatal error it paints nothing on a device. This is the visible
 * alternative: a themed alert in the active locale, naming the failure and repeating the error's
 * own message, painted where the failed subtree stood. The provider sits above the boundary, so
 * the record the user already entered is still held while this is shown.
 *
 * It returns an element instead of painting directly because `renderError` is called from a class
 * component's `render()`: a hook read here would be an invalid hook call. React mounts the
 * returned component as an ordinary child, so it reads the theme, locale, and copy providers
 * around the form like every other node does.
 */
export function renderNativeFormError(error: unknown): ReactElement {
  return <NativeFormError error={error} />;
}

function NativeFormError({ error }: { readonly error: unknown }): ReactElement {
  const activeTheme = useNativeTheme();
  const copy = useHostCopy();
  const locale = useLocale();
  const styles = treeStylesFor(activeTheme);
  const resolvedDirection = locale === undefined ? undefined : directionOf(locale);
  const resolvedLang = locale === undefined ? undefined : locale.replaceAll('_', '-');
  return (
    <View
      {...(resolvedDirection === undefined ? {} : { dir: resolvedDirection })}
      {...(resolvedLang === undefined
        ? {}
        : { lang: resolvedLang, accessibilityLanguage: resolvedLang })}
      style={[
        styles.calloutDanger,
        resolvedDirection === undefined ? undefined : { direction: resolvedDirection },
      ]}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
    >
      <Text style={styles.danger}>{copy.formRenderError()}</Text>
      <Text style={styles.muted}>{renderErrorDetail(error)}</Text>
    </View>
  );
}

function createTreeStyles(activeTheme: NativeTheme) {
  return StyleSheet.create({
    root: {
      backgroundColor: activeTheme.color.background,
    },
    // The size is the level's, stated inline by `flowHeadingSize`; this is the shared voice.
    flowHeading: {
      fontWeight: activeTheme.weight.semibold,
      marginTop: activeTheme.space.medium,
      color: activeTheme.color.ink,
    },
    sectionHeading: {
      fontSize: activeTheme.text.section,
      fontWeight: activeTheme.weight.bold,
      marginTop: activeTheme.space.large,
      color: activeTheme.color.ink,
    },
    groupHeading: {
      fontSize: activeTheme.text.body,
      fontWeight: activeTheme.weight.semibold,
      marginTop: activeTheme.space.medium,
      color: activeTheme.color.ink,
    },
    subheading: {
      fontSize: activeTheme.text.section,
      fontWeight: activeTheme.weight.semibold,
      marginTop: activeTheme.space.medium,
      color: activeTheme.color.ink,
    },
    body: {
      fontSize: activeTheme.text.body,
      color: activeTheme.color.ink,
    },
    // The current checkpoint is bolder as well as ringed: a reader who cannot tell the accent
    // border from a plain one still sees which page the flow is on.
    checkpointCurrent: {
      fontSize: activeTheme.text.body,
      fontWeight: activeTheme.weight.semibold,
      color: activeTheme.color.ink,
    },
    muted: {
      fontSize: activeTheme.text.caption,
      color: activeTheme.color.muted,
    },
    danger: {
      fontSize: activeTheme.text.body,
      color: activeTheme.color.danger,
    },
    callout: {
      padding: activeTheme.space.medium,
      borderWidth: 1,
      borderColor: activeTheme.color.border,
      borderRadius: activeTheme.radius.panel,
      backgroundColor: activeTheme.color.surface,
      gap: activeTheme.space.tight,
    },
    calloutDanger: {
      padding: activeTheme.space.medium,
      borderWidth: 1,
      borderColor: activeTheme.color.danger,
      borderRadius: activeTheme.radius.panel,
      backgroundColor: activeTheme.color.surface,
      gap: activeTheme.space.tight,
    },
    calloutInfo: {
      padding: activeTheme.space.medium,
      borderWidth: 1,
      borderColor: activeTheme.color.info,
      borderRadius: activeTheme.radius.panel,
      backgroundColor: activeTheme.color.infoSoft,
      gap: activeTheme.space.tight,
    },
    calloutWarning: {
      padding: activeTheme.space.medium,
      borderWidth: 1,
      borderColor: activeTheme.color.warn,
      borderRadius: activeTheme.radius.panel,
      backgroundColor: activeTheme.color.warnSoft,
      gap: activeTheme.space.tight,
    },
    calloutDangerTone: {
      padding: activeTheme.space.medium,
      borderWidth: 1,
      borderColor: activeTheme.color.danger,
      borderRadius: activeTheme.radius.panel,
      backgroundColor: activeTheme.color.dangerSoft,
      gap: activeTheme.space.tight,
    },
    calloutSuccess: {
      padding: activeTheme.space.medium,
      borderWidth: 1,
      borderColor: activeTheme.color.ok,
      borderRadius: activeTheme.radius.panel,
      backgroundColor: activeTheme.color.okSoft,
      gap: activeTheme.space.tight,
    },
    summaryCard: {
      padding: activeTheme.space.medium,
      borderWidth: 1,
      borderColor: activeTheme.color.border,
      borderRadius: activeTheme.radius.panel,
      backgroundColor: activeTheme.color.surface,
      gap: activeTheme.space.tight,
    },
    divider: {
      height: 1,
      backgroundColor: activeTheme.color.border,
      marginVertical: activeTheme.space.medium,
    },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: activeTheme.space.small },
    // Cells carry half the gutter as padding and the grid cancels it with a negative margin, so
    // a percentage-width cell keeps its whole share of the row: React Native has no unit that
    // subtracts a gap from a percentage, and a plain `gap` would push the second column down.
    grid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginHorizontal: -activeTheme.space.small / 2,
    },
    cell: { paddingHorizontal: activeTheme.space.small / 2 },
    option: {
      paddingHorizontal: activeTheme.space.medium,
      paddingVertical: activeTheme.space.tight,
      minHeight: activeTheme.size.target,
      minWidth: activeTheme.size.target,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: activeTheme.color.border,
      borderRadius: activeTheme.radius.chip,
      backgroundColor: activeTheme.color.surface,
    },
    selected: {
      paddingHorizontal: activeTheme.space.medium,
      paddingVertical: activeTheme.space.tight,
      minHeight: activeTheme.size.target,
      minWidth: activeTheme.size.target,
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: activeTheme.color.accent,
      borderRadius: activeTheme.radius.chip,
      backgroundColor: activeTheme.color.surface,
    },
  });
}

type TreeStyles = ReturnType<typeof createTreeStyles>;

function calloutStyleFor(
  styles: TreeStyles,
  tone: Extract<RenderNode, { readonly kind: 'callout' }>['tone'],
) {
  switch (tone) {
    case 'info':
      return styles.calloutInfo;
    case 'warning':
      return styles.calloutWarning;
    case 'danger':
      return styles.calloutDangerTone;
    case 'success':
      return styles.calloutSuccess;
    default:
      return assertNever(tone);
  }
}

const TREE_STYLES = new WeakMap<NativeTheme, TreeStyles>();

function treeStylesFor(activeTheme: NativeTheme): TreeStyles {
  const cached = TREE_STYLES.get(activeTheme);
  if (cached !== undefined) return cached;
  const created = createTreeStyles(activeTheme);
  TREE_STYLES.set(activeTheme, created);
  return created;
}
