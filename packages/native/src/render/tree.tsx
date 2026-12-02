import {
  freeNaturalKey,
  renderDisplayText,
  renderErrorSummary,
  renderLayout,
  renderRowName,
  renderValueText,
  useField,
  useFieldArray,
  useFormState,
  useIdPrefix,
  useLayout,
  useLayoutNode,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  RenderHeadingLevel,
  RenderNode,
  RenderRecordNode,
  RenderRecordsNode,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import type { CompiledField, FormBlocker, WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  findNodeHandle,
} from 'react-native';
import type { PressableInstance, ViewProps } from 'react-native';
import { useHostCopy } from '../copy.js';
import type { HostCopy } from '../copy.js';
import { ControlComponentsContext, useControlComponents } from '../controls.js';
import type { ControlComponents } from '../controls.js';
import { Control } from '../fields.js';
import { InputChainContext, InputOrderContext, createInputChain } from '../input-chain.js';
import { NativeThemeProvider, useNativeTheme } from '../theme.js';
import type { NativeTheme, NativeThemeOverrides } from '../theme.js';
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
}

function LayoutTreeBody({
  nodes,
  translate,
}: {
  readonly nodes: readonly RenderNode[];
  readonly translate: RenderTranslate;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  const parentChain = useContext(InputChainContext);
  const parentOrder = useContext(InputOrderContext);
  const [localChain] = useState(createInputChain);
  const chain = parentChain ?? localChain;
  return (
    <InputChainContext.Provider value={chain}>
      <View style={styles.root}>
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
}: LayoutTreeProps): ReactElement {
  const outerComponents = useControlComponents();
  const outerLayout = useLayoutComponents();
  const mergedComponents = useMemo(
    () =>
      components === undefined
        ? outerComponents
        : outerComponents === undefined
          ? components
          : { ...outerComponents, ...components },
    [outerComponents, components],
  );
  const mergedLayout = useMemo(
    () =>
      layout === undefined
        ? outerLayout
        : outerLayout === undefined
          ? layout
          : { ...outerLayout, ...layout },
    [outerLayout, layout],
  );
  let tree: ReactElement = <LayoutTreeBody nodes={nodes} translate={translate} />;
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
          <Text style={node.kind === 'heading' ? styles.heading : styles.subheading}>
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
          style={node.tone === 'danger' ? styles.calloutDanger : styles.callout}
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
  return (
    <View {...headingViewProps(props)}>
      {heading === undefined ? null : <Text style={styles.sectionHeading}>{heading}</Text>}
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
  const name = copy.sectionToggle(heading, expanded);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      aria-expanded={expanded}
      accessibilityLabel={name}
      onPress={onToggle}
      style={styles.option}
    >
      <Text style={styles.body}>
        {name}
        {slice.errorCount === 0 ? '' : ` (${String(slice.errorCount)})`}
      </Text>
    </Pressable>
  );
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
  const wizard = useWizard();
  const current = node.children.find((step) => step.stepId === wizard.stepId) ?? node.children[0];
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
  return (
    <WizardUiContext.Provider value={uiState}>
      <View>
        <View style={styles.row}>
          {node.children.map((step) => {
            const isCurrent = step.stepId === current?.stepId;
            return (
              <Pressable
                key={step.stepId}
                accessibilityRole="button"
                accessibilityLabel={step.title}
                accessibilityState={{ selected: isCurrent }}
                aria-selected={isCurrent}
                onPress={() => wizard.setStepId(step.stepId)}
                style={isCurrent ? styles.selected : styles.option}
              >
                <Text style={styles.body}>{step.title}</Text>
              </Pressable>
            );
          })}
        </View>
        {current === undefined ? null : (
          <NodeView
            node={current}
            translate={translate}
            enclosingLevel={current.level}
            orderPath={orderPath}
          />
        )}
      </View>
    </WizardUiContext.Provider>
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
  return (
    <View {...headingViewProps(props, `step:${node.stepId}`)}>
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
  const copy = useHostCopy();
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
        >{`${readout.label}: ${renderDisplayText(
          renderValueText(readout.value, copy.display),
        )}`}</Text>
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
  // `field.text` is the provider's display answer, so a boolean or list reads as the host
  // states it; an undecided value uses the shared dash projection instead of painting blank.
  return <Text style={styles.body}>{`${label}: ${renderDisplayText(field.text)}`}</Text>;
}

/** Where focus goes once the row list has committed the removal. */
type RowFocusTarget =
  | { readonly kind: 'remove'; readonly rowKey: string | number }
  | { readonly kind: 'add' };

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
 * Moves focus to a row control after a removal.
 *
 * A host element exposes `focus`; on a device a non-text control has only the platform's
 * accessibility focus, which is addressed through the native tag.
 */
function focusRowControl(target: PressableInstance | null): void {
  if (target === null) return;
  const focus = Reflect.get(target, 'focus');
  if (typeof focus === 'function') {
    Reflect.apply(focus, target, []);
    return;
  }
  if (Platform.OS === 'web') return;
  const handle = findNodeHandle(target);
  if (typeof handle === 'number') AccessibilityInfo.setAccessibilityFocus(handle);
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
}: {
  readonly node: RenderRecordNode;
  readonly translate: RenderTranslate;
  readonly enclosingLevel: RenderHeadingLevel;
  readonly orderPath: string;
  readonly rowKey?: string | number;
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
        />
      ))}
    </View>
  );
}

/** One record member: a control, a nested record, or a nested repeating record. */
function MemberView({
  member,
  translate,
  enclosingLevel,
  orderPath,
  rowKey,
}: {
  readonly member: RenderRecordNode['members'][number];
  readonly translate: RenderTranslate;
  readonly enclosingLevel: RenderHeadingLevel;
  readonly orderPath: string;
  readonly rowKey?: string | number;
}): ReactElement {
  if (member.kind === 'field') {
    return (
      <InputOrderContext.Provider value={orderPath}>
        <Control
          node={member}
          translate={translate}
          {...(rowKey === undefined ? {} : { rowKey })}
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
    />
  );
}

function ContainerMemberView({
  member,
  translate,
  enclosingLevel,
  orderPath,
  rowKey,
}: {
  readonly member: Exclude<RenderRecordNode['members'][number], { readonly kind: 'field' }>;
  readonly translate: RenderTranslate;
  readonly enclosingLevel: RenderHeadingLevel;
  readonly orderPath: string;
  readonly rowKey?: string | number;
}): ReactElement {
  const copy = useHostCopy();
  const layoutComponents = useLayoutComponents();
  const activeTheme = useNativeTheme();
  switch (member.kind) {
    case 'record': {
      const content = (
        <RecordView
          node={member}
          translate={translate}
          enclosingLevel={enclosingLevel}
          orderPath={orderPath}
          {...(rowKey === undefined ? {} : { rowKey })}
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
      // v1 addresses no row for an array nested inside another array's row: the engine refuses
      // the binding (`IDENTITY_UNSUPPORTED`), so there is no list a host could paint here. Say
      // so in a localized sentence instead of throwing out of render.
      return rowKey === undefined ? (
        <NodeView
          node={member}
          translate={translate}
          enclosingLevel={enclosingLevel}
          orderPath={orderPath}
        />
      ) : (
        <Text style={treeStylesFor(activeTheme).muted} testID={`nested-records:${member.fieldId}`}>
          {copy.nestedListRefused()}
        </Text>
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

/**
 * A repeating record: one row per committed identity, each member bound by its row key.
 *
 * The rows are the session's own identities, so an edit in one row re-renders that row and the
 * list does not move. A row the container permits removing gets a control that names the row's
 * own key, because a position is not an identity once a row has been removed. A structural
 * refusal is painted rather than thrown out of the handler, and a successful removal moves
 * accessibility focus to the next row's control and announces how many remain.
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
  const wizardUi = useContext(WizardUiContext);
  const [localRefusal, setLocalRefusal] = useState<RowRefusalState | undefined>(undefined);
  const refusal = wizardUi !== undefined ? wizardUi.refusals[node.nodeId] : localRefusal;
  const setRefusal = (next: RowRefusalState | undefined): void => {
    if (wizardUi !== undefined) wizardUi.setRefusal(node.nodeId, next);
    else setLocalRefusal(next);
  };
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [focusTarget, setFocusTarget] = useState<RowFocusTarget | undefined>(undefined);
  const removeButtons = useRef<Map<string, PressableInstance> | null>(null);
  const addButton = useRef<PressableInstance | null>(null);
  const props = toNativeProps(node);
  useEffect(() => {
    if (focusTarget === undefined) return;
    focusRowControl(
      focusTarget.kind === 'add'
        ? addButton.current
        : (removeButtons.current?.get(String(focusTarget.rowKey)) ?? null),
    );
  }, [focusTarget]);
  const removeRow = (rowKey: string | number, index: number): void => {
    const next = array.rows[index + 1] ?? array.rows[index - 1];
    setRefusal(undefined);
    const error = tryRemoveRow(array.remove, rowKey, copy);
    if (error !== undefined) {
      setRefusal(error);
      return;
    }
    const announcement = copy.rowRemoved(array.rows.length - 1);
    setStatus(announcement);
    AccessibilityInfo.announceForAccessibility(announcement);
    setFocusTarget(next === undefined ? { kind: 'add' } : { kind: 'remove', rowKey: next.rowKey });
  };
  const appendRow = (): void => {
    setRefusal(undefined);
    const row: WireRecord =
      node.naturalKey === undefined ? {} : { [node.naturalKey]: freeNaturalKey(array.rows) };
    const error = tryAppendRow(array.append, row, copy);
    if (error !== undefined) setRefusal(error);
  };
  return (
    <View accessibilityRole={props.accessibilityRole} accessibilityLabel={props.accessibilityLabel}>
      <Text style={styles.subheading}>{node.label}</Text>
      {array.rows.length === 0 ? <Text style={styles.muted}>{copy.rowsEmpty()}</Text> : null}
      {array.rows.map((row, index) => {
        const rowName = renderRowName(node.label, row.rowName, index);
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
                enclosingLevel={enclosingLevel}
                orderPath={`${orderPath}.${String(index)}.${String(memberIndex)}`}
                translate={translate}
              />
            ))}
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
        <View>
          <Text style={styles.danger} accessibilityRole="alert">
            {refusal.sentence}
          </Text>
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

function ErrorSummaryView({
  node,
}: {
  readonly node: Extract<RenderNode, { kind: 'error_summary' }>;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = treeStylesFor(activeTheme);
  const props = toNativeProps(node);
  return (
    <View
      accessibilityRole={props.accessibilityRole}
      accessibilityLabel={props.accessibilityLabel}
      style={styles.calloutDanger}
    >
      {withKeys(node.items, (item) => `${item.targetId}\u0000${item.message}`).map(
        ({ item, key }) => (
          <Text key={key} style={styles.danger}>
            {item.label === undefined ? item.message : `${item.label}: ${item.message}`}
          </Text>
        ),
      )}
    </View>
  );
}

/** Props for `RenderedForm`. */
export interface RenderedFormProps {
  readonly fields: readonly CompiledField[];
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
}

/**
 * The chrome the layout states, and nothing that a value edit moves.
 *
 * The tree is built from the layout and memoised on its identity, so a keystroke that changes no
 * visibility, message or readout does not rebuild it. The announced failures are their own
 * component for the same reason.
 */
export function RenderedForm({
  fields,
  translate,
  components,
  layout: layoutOverride,
  theme: themeOverride,
  viewportWidth,
  sizeClass,
}: RenderedFormProps): ReactElement {
  const layout = useLayout();
  const nodes = useMemo(
    () => renderLayout({ layout, fields, translate }),
    [layout, fields, translate],
  );
  return (
    <LayoutTree
      nodes={nodes}
      translate={translate}
      {...(components === undefined ? {} : { components })}
      {...(layoutOverride === undefined ? {} : { layout: layoutOverride })}
      {...(themeOverride === undefined ? {} : { theme: themeOverride })}
      {...(viewportWidth === undefined ? {} : { viewportWidth })}
      {...(sizeClass === undefined ? {} : { sizeClass })}
    />
  );
}

/** The announced failures, above the form. */
export function ErrorSummary({
  fields,
  translate,
}: {
  readonly fields: readonly CompiledField[];
  readonly translate: RenderTranslate;
}): ReactElement | null {
  const summary = useFormState();
  const copy = useHostCopy();
  // The session's own prefix, so the announcement names this form's controls rather than the
  // first provider's on a page that renders two.
  const idPrefix = useIdPrefix();
  const node = renderErrorSummary({
    errors: blockingOf(summary.blockers, fields, translate, copy),
    fields,
    translate,
    idPrefix,
  });
  return node === undefined ? null : (
    <NodeView node={node} translate={translate} enclosingLevel={2} orderPath="0" />
  );
}

/**
 * The fallback a React Native host hands to `FormProvider`'s `renderError`.
 *
 * `FormProvider`'s own default fallback is built from DOM elements, which React Native refuses;
 * rather than risk a second fatal error it paints nothing on a device. This is the visible
 * alternative: a themed alert in the active locale, naming the failure and repeating the error's
 * own message, painted where the failed subtree stood. The provider sits above the boundary, so
 * the record the user already entered is still held while this is shown.
 *
 * It returns an element instead of painting directly because `renderError` is called from a class
 * component's `render()`: a hook read here would be an invalid hook call. React mounts the
 * returned component as an ordinary child, so it reads the theme and copy providers around the
 * form like every other node does.
 */
export function renderNativeFormError(error: unknown): ReactElement {
  return <NativeFormError error={error} />;
}

function NativeFormError({ error }: { readonly error: unknown }): ReactElement {
  const activeTheme = useNativeTheme();
  const copy = useHostCopy();
  const styles = treeStylesFor(activeTheme);
  return (
    <View
      style={styles.calloutDanger}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
    >
      <Text style={styles.danger}>{copy.formRenderError()}</Text>
      <Text style={styles.muted}>{errorDetailText(error)}</Text>
    </View>
  );
}

/** A render failure's own words, spelled the way the Web fallback spells them. */
function errorDetailText(error: unknown): string {
  try {
    return String(error instanceof Error ? error.message : error);
  } catch {
    // A thrown value has no conversion contract. Keep the alert and session when it has none.
    return '';
  }
}

/**
 * Every blocking reason as the summary states it, resolved to text.
 *
 * A rule or gate blocker carries a message key and no field name, so the tree is told which field
 * it belongs to and prepends that field's label. A missing required value is a `required` blocker
 * whose binding is named; the host writes the whole sentence in the selected locale, and naming
 * the field again in the tree would announce "Full name: Full name is required", so it is
 * announced from `missingRequiredFields` instead.
 */
function blockingOf(
  blockers: readonly FormBlocker[],
  fields: readonly CompiledField[],
  translate: RenderTranslate,
  copy: HostCopy,
): readonly { fieldId?: string; message: string }[] {
  const labels = new Map(fields.map((field) => [field.fieldId, field.labelKey]));
  const items: { fieldId?: string; message: string }[] = [];
  const required: { fieldId?: string; message: string }[] = [];
  for (const blocker of blockers) {
    // A required blocker states the host's own sentence, with the row name the runtime resolved.
    if (blocker.kind === 'required') {
      const labelKey = labels.get(blocker.fieldId);
      required.push({
        fieldId: blocker.fieldId,
        message: copy.required(
          labelKey === undefined ? blocker.fieldId : translate(labelKey),
          blocker.rowName,
        ),
      });
      continue;
    }
    const fieldId = 'fieldId' in blocker ? blocker.fieldId : undefined;
    if (blocker.kind === 'cardinality') {
      const labelKey = labels.get(blocker.fieldId);
      const label = labelKey === undefined ? blocker.fieldId : translate(labelKey);
      const message = copy.cardinality(label, blocker.bound, blocker.count, blocker.limit);
      if (message === undefined) continue;
      items.push({ fieldId: blocker.fieldId, message });
      continue;
    }
    if (blocker.kind === 'media') {
      // The artifact states no message for a capture constraint, so the host writes the sentence
      // and names the field, the limit and the offending value (`MODEL-2.1.20`).
      const labelKey = labels.get(blocker.fieldId);
      const label = labelKey === undefined ? blocker.fieldId : translate(labelKey);
      const named = mediaLabel(label, blocker);
      items.push({
        fieldId: blocker.fieldId,
        message:
          blocker.member === 'accept'
            ? copy.mediaConstraint(named, 'accept', blocker.limit, blocker.value)
            : copy.mediaConstraint(named, blocker.member, blocker.limit, blocker.value),
      });
      continue;
    }
    if (blocker.kind === 'rowCount') {
      // A `rowsFrom` count is host copy for the same reason: the declaration states an
      // expectation, not a message (`MODEL-2.1.22`).
      const labelKey = labels.get(blocker.fieldId);
      const label = labelKey === undefined ? blocker.fieldId : translate(labelKey);
      items.push({
        fieldId: blocker.fieldId,
        message: copy.rowCount(
          label,
          blocker.expected,
          blocker.actual,
          blocker.source,
          blocker.reason,
          blocker.ceiling,
        ),
      });
      continue;
    }
    if (blocker.kind === 'invalidOption') {
      // A held value the offered domain no longer lists carries no artifact message, so the
      // host writes the sentence and names the control (`[DATA-5.1.3]`).
      const labelKey = labels.get(blocker.fieldId);
      const label = labelKey === undefined ? blocker.fieldId : translate(labelKey);
      items.push({ fieldId: blocker.fieldId, message: copy.invalidValue(label) });
      continue;
    }
    if (blocker.kind === 'unavailableOption') {
      // The domain offers the held code and this record may not choose it, which is a different
      // cause from an unoffered value (`RULES-7.1.6`). A declaration or page that states its
      // reason speaks it; otherwise the host writes the sentence.
      const labelKey = labels.get(blocker.fieldId);
      const label = labelKey === undefined ? blocker.fieldId : translate(labelKey);
      items.push({
        fieldId: blocker.fieldId,
        message:
          blocker.messageKey === undefined
            ? copy.unavailableOption(label)
            : translate(blocker.messageKey, blocker.params),
      });
      continue;
    }
    if (blocker.kind === 'scale') {
      // The declaration requires `maxScaleMessageKey`, so the artifact states the sentence; a
      // hand-built artifact that omitted it names the field rather than inventing host copy.
      items.push({
        fieldId: blocker.fieldId,
        message: blocker.messageKey === undefined ? blocker.fieldId : translate(blocker.messageKey),
      });
      continue;
    }
    if (blocker.kind === 'screen') {
      // A screen's decision is form-level; its declared sentence and reasons are the words.
      items.push({ message: translate(blocker.messageKey ?? blocker.screenId) });
      for (const reason of blocker.reasons) {
        items.push({ message: translate(reason.messageKey, reason.params) });
      }
      continue;
    }
    items.push({
      ...(fieldId === undefined ? {} : { fieldId }),
      message: translate(blocker.messageKey, blocker.params),
    });
  }
  items.push(...required);
  return items;
}

function createTreeStyles(activeTheme: NativeTheme) {
  return StyleSheet.create({
    root: {
      backgroundColor: activeTheme.color.background,
    },
    heading: {
      fontSize: activeTheme.text.title,
      fontWeight: activeTheme.weight.bold,
      color: activeTheme.color.ink,
    },
    sectionHeading: {
      fontSize: activeTheme.text.section,
      fontWeight: activeTheme.weight.bold,
      marginTop: activeTheme.space.large,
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

const TREE_STYLES = new WeakMap<NativeTheme, TreeStyles>();

function treeStylesFor(activeTheme: NativeTheme): TreeStyles {
  const cached = TREE_STYLES.get(activeTheme);
  if (cached !== undefined) return cached;
  const created = createTreeStyles(activeTheme);
  TREE_STYLES.set(activeTheme, created);
  return created;
}
