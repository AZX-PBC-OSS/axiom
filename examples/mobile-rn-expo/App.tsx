import { FormProvider, seededIdFactory, useForm, useFormatMessage } from '@azx-pbc/axiom-react';
import type { OptionLoader, ValueDisplay } from '@azx-pbc/axiom-react';
import { assertNever, toWireValue, wireDeclarationOf } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledField, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';
import { lazy, Suspense, useContext, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  ErrorSummary,
  FormFocusProvider,
  HostActionsContext,
  HostCopyContext,
  NativeConfigurator,
  NativeThemeProvider,
  NativeViewportContext,
  NativeViewportProvider,
  RenderedForm,
  declaresAlternatives,
  hostCopy,
  renderNativeFormError,
  useConfirmationStage,
  useNativeSizeClass,
  useNativeTheme,
} from '@azx-pbc/axiom-native';
import type {
  ConfirmationStage,
  HostActions,
  NativeSizeClass,
  NativeTheme,
} from '@azx-pbc/axiom-native';
import { SERVED_FIXTURES } from './src/artifacts';
import { DEMO_HOST_ACTIONS } from './src/demo-host';
import { ScaleScreen } from './src/bench/mounted';
import type { FixtureSource } from './src/artifacts';
import { DEVICE_OPTION_SOURCES } from './src/options';
import { admitFixture, evaluateAdmitted } from './src/readiness';
import type { AdmittedFixture, FixtureAdmission } from './src/readiness';
import { createReferenceSigner } from './src/signer';

/**
 * The SQLite cache screen is loaded on demand: `expo-sqlite` is a native module, and the
 * workspace's jsdom lane must be able to mount this app without instantiating it.
 */
const CachedScreen = lazy(() => import('./src/offline/CacheScreen'));

/**
 * Offline device example app rendering committed fixtures under `NativeThemeProvider scheme="auto"`.
 */
export default function App({
  fixtures = SERVED_FIXTURES,
  optionSources = DEVICE_OPTION_SOURCES,
  actions,
  locale: hostLocale,
}: {
  /**
   * The fixtures this device offers. The default is the sealed corpus plus this example's own
   * demonstration forms; a host that serves a subset, or a test that presents a stale
   * installation, supplies its own list.
   */
  readonly fixtures?: readonly FixtureSource[];
  /**
   * The host loaders an `optionSource` names. The default answers the availability window and
   * laptop delivery area from the device itself; a host that owns those domains supplies loaders.
   */
  readonly optionSources?: Readonly<Record<string, OptionLoader>>;
  /**
   * The capabilities this device brings. When `captureSignature` is not explicitly provided, the
   * app wires the reference signer (`createReferenceSigner`) into `HostActionsContext`.
   */
  readonly actions?: HostActions;
  /** Locale used for host-level chrome such as the lazy cache screen fallback. */
  readonly locale?: string;
} = {}): ReactElement {
  return (
    <NativeThemeProvider scheme="auto">
      <AppShell
        fixtures={fixtures}
        optionSources={optionSources}
        actions={actions}
        locale={hostLocale}
      />
    </NativeThemeProvider>
  );
}

/** The themed application: the provider is above it, so every style below reads a real palette. */
function AppShell({
  fixtures,
  optionSources,
  actions,
  locale: hostLocale,
}: {
  /** The fixtures this device offers; the caller has already applied the defaults. */
  readonly fixtures: readonly FixtureSource[];
  readonly optionSources: Readonly<Record<string, OptionLoader>>;
  readonly actions: HostActions | undefined;
  readonly locale: string | undefined;
}): ReactElement {
  const styles = useAppStyles();
  const sizeClass = useNativeSizeClass();
  const containerWidth = useContainerWidth();
  const [name, setName] = useState(fixtures[0]?.name ?? '');
  const source = fixtures.find((fixture) => fixture.name === name) ?? fixtures[0];
  const chromeCopy = hostCopy(hostLocale);
  const split = sizeClass !== 'compact';
  // The detail pane, not the screen, is the container an authored form is painted in, so a
  // two-column section stacks on a tablet whose rail and dock leave a phone-width pane.
  const paneWidth = split ? detailWidthFor(containerWidth, sizeClass) : undefined;
  const entries: readonly NavEntry[] = [
    ...fixtures.map((fixture) => ({ key: fixture.name, label: fixture.name })),
    ...SCREENS,
  ];
  const destinations = entries.map((entry) => (
    <NavChip key={entry.key} entry={entry} selected={entry.key === name} onSelect={setName} />
  ));
  const chrome = (
    <>
      <Text accessibilityRole="header" style={styles.heading}>
        Axiom client fixtures
      </Text>
      {split ? (
        <View style={styles.railList}>{destinations}</View>
      ) : (
        <ScrollView
          testID="fixture-switcher"
          horizontal
          contentContainerStyle={styles.compactNav}
          keyboardShouldPersistTaps="handled"
        >
          {destinations}
        </ScrollView>
      )}
    </>
  );
  const page =
    name === 'scale' ? (
      <PageFrame>
        <ScaleScreen />
      </PageFrame>
    ) : name === 'cache' ? (
      <PageFrame>
        <Suspense fallback={<Text style={styles.body}>{chromeCopy.cacheLoading()}</Text>}>
          <CachedScreen {...(hostLocale === undefined ? {} : { locale: hostLocale })} />
        </Suspense>
      </PageFrame>
    ) : source === undefined ? (
      <PageFrame>
        <Text style={styles.body}>No fixtures are bundled.</Text>
      </PageFrame>
    ) : (
      <FixturePage
        key={source.name}
        source={source}
        optionSources={optionSources}
        actions={actions}
        sizeClass={sizeClass}
        paneWidth={paneWidth}
      />
    );
  return (
    <SafeAreaView style={styles.frame} testID="screen-safe-area">
      {/* iOS uses KeyboardAvoidingView padding; Android relies on the pinned
          `expo.android.softwareKeyboardLayoutMode: "resize"` manifest setting in `app.json`
          paired with the scrollable form container so the window resizes above the soft keyboard
          without double-offsetting. */}
      <KeyboardAvoidingView
        style={styles.frame}
        testID="screen-keyboard"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View testID="screen-body" style={split ? styles.rowBody : styles.columnBody}>
          {split ? (
            <ScrollView
              testID="fixture-rail"
              style={styles.rail}
              contentContainerStyle={styles.railContent}
              keyboardShouldPersistTaps="handled"
            >
              {chrome}
            </ScrollView>
          ) : (
            <View testID="screen-chrome" style={styles.chrome}>
              {chrome}
            </View>
          )}
          <View style={styles.detail}>{page}</View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** One screen the switcher offers: a fixture the device serves, or one of the extra screens. */
interface NavEntry {
  readonly key: string;
  readonly label: string;
}

/** The screens this application adds beside the fixtures it serves. */
const SCREENS: readonly NavEntry[] = [
  { key: 'scale', label: 'scale' },
  { key: 'cache', label: 'cache' },
];

/** The width the fixture rail keeps for itself in the split view. */
const RAIL_WIDTH = 200;

/** The width the docked validation panel keeps for itself on an expanded screen. */
const DOCK_WIDTH = 300;

/**
 * The width this screen has to divide.
 *
 * A split view can be painted in a container narrower than the device window, and a host states
 * that container with `NativeViewportProvider`; the window measurement is the answer otherwise.
 */
function useContainerWidth(): number {
  const viewport = useContext(NativeViewportContext);
  const window = useWindowDimensions();
  return viewport?.width ?? window.width;
}

/** The detail pane's width: what the rail, and on an expanded screen the dock, leave over. */
function detailWidthFor(width: number, sizeClass: NativeSizeClass): number {
  const reserved = sizeClass === 'expanded' ? RAIL_WIDTH + DOCK_WIDTH : RAIL_WIDTH;
  return Math.max(width - reserved, 0);
}

/** One switcher control, at the shared touch target, naming the screen it opens. */
function NavChip({
  entry,
  selected,
  onSelect,
}: {
  readonly entry: NavEntry;
  readonly selected: boolean;
  readonly onSelect: (key: string) => void;
}): ReactElement {
  const styles = useAppStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={entry.label}
      accessibilityState={{ selected }}
      aria-selected={selected}
      onPress={() => onSelect(entry.key)}
      style={selected ? styles.selected : styles.option}
    >
      <Text style={styles.chipText}>{entry.label}</Text>
    </Pressable>
  );
}

/**
 * The scroll region a page paints in.
 *
 * The switcher or the rail stays outside it, so the page scrolls on its own in every
 * form factor. The page subtree therefore keeps its position in the tree as the device changes
 * band: an answer the reader typed survives a rotation, which a tree that wrapped the page in a
 * different scroller per form factor would discard.
 */
function PageFrame({ children }: { readonly children: ReactNode }): ReactElement {
  const styles = useAppStyles();
  return (
    <ScrollView
      testID="detail-scroll"
      style={styles.detailScroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

/** One fixture: its admission answer, then its form or the stale screen that replaces it. */
function FixturePage({
  source,
  optionSources,
  actions,
  sizeClass,
  paneWidth,
}: {
  readonly source: FixtureSource;
  readonly optionSources: Readonly<Record<string, OptionLoader>>;
  readonly actions: HostActions | undefined;
  readonly sizeClass: NativeSizeClass;
  readonly paneWidth: number | undefined;
}): ReactElement {
  const admission = useMemo(() => admitFixture(source), [source]);
  if (admission.kind === 'refused') {
    return (
      <PageFrame>
        <StaleScreen admission={admission} />
      </PageFrame>
    );
  }
  return (
    <FormPage
      fixture={admission}
      optionSources={optionSources}
      actions={actions}
      sizeClass={sizeClass}
      paneWidth={paneWidth}
    />
  );
}

function StaleScreen({
  admission,
}: {
  readonly admission: Extract<FixtureAdmission, { kind: 'refused' }>;
}): ReactElement {
  const styles = useAppStyles();
  return (
    <View accessibilityRole="alert" accessibilityLabel="This form cannot be opened offline">
      <Text style={styles.subheading}>This form cannot be opened offline</Text>
      <Text testID="stale-reason" style={styles.body}>
        {detailOf(admission.refusal)}
      </Text>
    </View>
  );
}

function detailOf(refusal: Extract<FixtureAdmission, { kind: 'refused' }>['refusal']): string {
  switch (refusal.reason) {
    case 'artifact_hash':
      return `The artifact is not the one this build was pinned to (expected ${refusal.expected}, found ${refusal.actual}).`;
    case 'no_record_date':
      return `The artifact pins ${refusal.tables.join(', ')} and this device holds no record date to check them against.`;
    case 'table_digest_missing':
      return `The artifact pins ${tableNamesOf(refusal.tables)} without a digest, so this device cannot verify the table it holds.`;
    case 'table_digest_mismatch':
      return refusal.tables
        .map(
          (table) =>
            `${table.tableId} v${String(table.tableVersion)} (expected ${table.expected}, found ${table.actual})`,
        )
        .join(', ');
    case 'table_missing':
      return `This device is missing ${namesOf(refusal.missing)}.`;
    case 'table_stale':
      return `${namesOf(refusal.stale)} does not cover this record's date.`;
    default:
      return assertNever(refusal);
  }
}

function namesOf(
  entries: readonly { readonly artifactId: string; readonly artifactVersion: number }[],
): string {
  return entries.map((entry) => `${entry.artifactId} v${String(entry.artifactVersion)}`).join(', ');
}

/** A table refusal names the table and version; its digest arms carry `tableId`, not `artifactId`. */
function tableNamesOf(
  entries: readonly { readonly tableId: string; readonly tableVersion: number }[],
): string {
  return entries.map((entry) => `${entry.tableId} v${String(entry.tableVersion)}`).join(', ');
}

function FormPage({
  fixture,
  optionSources,
  actions,
  sizeClass,
  paneWidth,
}: {
  readonly fixture: AdmittedFixture;
  readonly optionSources: Readonly<Record<string, OptionLoader>>;
  readonly actions: HostActions | undefined;
  readonly sizeClass: NativeSizeClass;
  readonly paneWidth: number | undefined;
}): ReactElement {
  const [locale, setLocale] = useState(fixture.artifact.defaultLocale ?? undefined);
  const accessProps =
    fixture.vector.input.overlay === undefined
      ? { access: fixture.vector.input.access ?? editableAccess(fixture) }
      : { overlay: fixture.vector.input.overlay };
  const copy = useMemo(() => hostCopy(locale), [locale]);
  const stage = useConfirmationStage();
  return (
    <HostCopyContext.Provider value={copy}>
      <FormProvider
        compiled={fixture.artifact}
        initialValues={initialValuesOf(fixture.artifact, fixture.vector.input.values)}
        idFactory={seededIdFactory(fixture.artifact.schemaId)}
        env={{ ...fixture.vector.env, lookup: fixture.store }}
        renderError={renderNativeFormError}
        {...accessProps}
        {...(fixture.vector.input.context === undefined
          ? {}
          : { context: fixture.vector.input.context })}
        {...(fixture.vector.input.redacted === undefined
          ? {}
          : { redacted: fixture.vector.input.redacted })}
        valueDisplay={copy.display}
        showErrors="touched"
        optionSources={optionSources}
        onWriteProposed={stage.onWriteProposed}
      >
        <FormSession
          fixture={fixture}
          locale={locale}
          onLocale={setLocale}
          stage={stage}
          actions={actions}
          sizeClass={sizeClass}
          paneWidth={paneWidth}
        />
      </FormProvider>
    </HostCopyContext.Provider>
  );
}

/**
 * One fixture's session: the capabilities it runs with, and the form factor it paints at.
 *
 * The detail pane is stated to the authored sections with `NativeViewportProvider`, so a section
 * asks the pane it is painted in for its columns rather than the tablet around it. On an expanded
 * screen the validation and status panel is docked beside the form; a narrower screen keeps the
 * summary inline where the reader meets it before the fields.
 */
function FormSession({
  fixture,
  locale,
  onLocale,
  stage,
  actions,
  sizeClass,
  paneWidth,
}: {
  readonly fixture: AdmittedFixture;
  readonly locale: string | undefined;
  readonly onLocale: (locale: string) => void;
  readonly stage: ConfirmationStage;
  readonly actions: HostActions | undefined;
  readonly sizeClass: NativeSizeClass;
  readonly paneWidth: number | undefined;
}): ReactElement {
  const translate = useFormatMessage(locale);
  const form = useForm();
  const styles = useAppStyles();
  const locales = fixture.artifact.locales ?? [];
  const fields = fixture.artifact.fields;
  const defaultSigner = useMemo(
    () =>
      createReferenceSigner({
        form,
        artifact: fixture.artifact,
        ...(fixture.vector.env.recordDate === undefined
          ? {}
          : { signedAt: `${fixture.vector.env.recordDate}T00:00:00.000Z` }),
        translate,
      }),
    [form, fixture.artifact, fixture.vector.env.recordDate, translate],
  );
  // The device answers the capture ports itself, and a host that passes one keeps it: a caller
  // that supplies a scanner, a media store or a signer overrides that capability by name.
  const hostActions = useMemo<HostActions>(
    () => ({
      ...DEMO_HOST_ACTIONS,
      ...(actions ?? {}),
      captureSignature: actions?.captureSignature ?? defaultSigner.captureSignature,
    }),
    [actions, defaultSigner],
  );
  const docked = sizeClass === 'expanded';
  const [report, setReport] = useState<string | undefined>(undefined);
  const [submissionError, setSubmissionError] = useState<string | undefined>(undefined);
  const summary = <ErrorSummary fields={fields} translate={translate} />;
  const submit = (
    <SubmitPanel
      fixture={fixture}
      report={report}
      submissionError={submissionError}
      onReport={setReport}
      onSubmissionError={setSubmissionError}
    />
  );
  const panel = docked ? (
    <ScrollView
      testID="validation-panel"
      style={styles.dock}
      contentContainerStyle={styles.dockContent}
      keyboardShouldPersistTaps="handled"
    >
      {summary}
      {submit}
    </ScrollView>
  ) : (
    <View testID="validation-panel" style={styles.stack}>
      {submit}
    </View>
  );
  const header =
    locales.length <= 1 ? null : (
      <View style={styles.row}>
        {locales.map((option) => (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityLabel={option}
            accessibilityState={{ selected: option === locale }}
            aria-selected={option === locale}
            onPress={() => onLocale(option)}
            style={option === locale ? styles.selected : styles.option}
          >
            <Text style={styles.chipText}>{option}</Text>
          </Pressable>
        ))}
      </View>
    );
  const formColumn = (
    <NativeViewportProvider {...(paneWidth === undefined ? {} : { width: paneWidth })}>
      <RenderedForm fields={fields} translate={translate} />
      {/* A document that declares an alternative or a condition on an option is the one the
          confirmation journey is for; every other form keeps the summary it already had. The
          same declaration is what makes a write stage at all, so a form without the panel has
          nothing that could wait for one. */}
      {declaresAlternatives(fixture.artifact) ? (
        <NativeConfigurator
          stage={stage}
          fields={fields}
          locale={locale}
          display={formDisplay(locale)}
        />
      ) : null}
    </NativeViewportProvider>
  );
  const body = (
    <View style={docked ? styles.rowBody : styles.columnBody} testID="form-detail">
      <PageFrame>
        {header}
        {/* The summary and the panel keep their slots whether they paint inline or docked, so the
            form holds its position in the tree as the device changes band: crossing one keeps the
            session and the controls mounted instead of starting the form again. */}
        {docked ? null : summary}
        {formColumn}
        {docked ? null : panel}
      </PageFrame>
      {docked ? panel : null}
    </View>
  );
  return (
    <HostActionsContext.Provider value={hostActions}>
      {/* The summary is painted beside the form in either layout, so the two share one focus
          registry: an activation on a summary reason moves the reader to the field it names. */}
      <FormFocusProvider>{body}</FormFocusProvider>
    </HostActionsContext.Provider>
  );
}

/**
 * The access a device that means the form to be editable states.
 *
 * The runtime resolves every field an overlay does not mention to `read_only`, because failing
 * closed is the only safe default when a host has not decided. This example is the host, and it
 * grants `read_write` on every field the artifact declares — a repeating record's members
 * included, because a member is its own field reference and an unmentioned one resolves just as
 * read-only as an unmentioned top-level field.
 */
function editableAccess(fixture: AdmittedFixture): readonly AccessEntry[] {
  const entries: AccessEntry[] = [];
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      entries.push({ fieldId: field.fieldId, access: 'read_write' });
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fixture.artifact.fields);
  return entries;
}

/**
 * The record an artifact starts from: every declared field the vector carries, read through the
 * runtime's own wire boundary so a value is canonical before a session adopts it.
 */
function initialValuesOf(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, WireValue>> {
  const wire: Record<string, WireValue> = {};
  for (const field of artifact.fields) {
    const raw = values[field.fieldId];
    if (raw === undefined) continue;
    wire[field.fieldId] = toWireValue(raw, `$.values.${field.fieldId}`, wireDeclarationOf(field));
  }
  return wire;
}

function SubmitPanel({
  fixture,
  report,
  submissionError,
  onReport,
  onSubmissionError,
}: {
  readonly fixture: AdmittedFixture;
  readonly report: string | undefined;
  readonly submissionError: string | undefined;
  readonly onReport: (report: string | undefined) => void;
  readonly onSubmissionError: (error: string | undefined) => void;
}): ReactElement {
  const form = useForm();
  const styles = useAppStyles();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Submit"
        onPress={() => {
          onReport(undefined);
          onSubmissionError(undefined);
          void form
            .handleSubmit((values) => {
              onReport(evaluateAdmitted(fixture, values));
            })
            .catch((error: unknown) => {
              onSubmissionError(
                error instanceof Error ? error.message : 'The form could not be submitted.',
              );
            });
        }}
        style={styles.submit}
      >
        <Text style={styles.submitText}>Submit</Text>
      </Pressable>
      {submissionError === undefined ? null : (
        <Text accessibilityRole="alert" style={styles.danger}>
          {submissionError}
        </Text>
      )}
      {report === undefined ? null : (
        <View>
          <Text style={styles.subheading}>Report</Text>
          <Text testID="report" style={styles.body}>
            {report}
          </Text>
        </View>
      )}
    </>
  );
}

/** The host's value formatter, for a value the confirmation panel states. */
function formDisplay(locale: string | undefined): ValueDisplay {
  return hostCopy(locale).display;
}

/** Every style this screen paints, from the palette the provider resolved. */
function createStyles(active: NativeTheme) {
  return StyleSheet.create({
    frame: { flex: 1, backgroundColor: active.color.background },
    columnBody: { flex: 1 },
    rowBody: { flex: 1, flexDirection: 'row' },
    screen: { padding: active.space.section, gap: active.space.small },
    chrome: { padding: active.space.section, gap: active.space.small },
    rail: {
      width: RAIL_WIDTH,
      flexGrow: 0,
      flexShrink: 0,
      borderRightWidth: 1,
      borderRightColor: active.color.border,
    },
    railContent: { padding: active.space.section, gap: active.space.small },
    railList: { gap: active.space.small },
    compactNav: { flexDirection: 'row', gap: active.space.small },
    detail: { flex: 1 },
    detailScroll: { flex: 1 },
    dock: {
      width: DOCK_WIDTH,
      flexGrow: 0,
      borderLeftWidth: 1,
      borderLeftColor: active.color.border,
    },
    dockContent: { padding: active.space.section, gap: active.space.small },
    stack: { gap: active.space.small },
    heading: {
      fontSize: active.text.title,
      fontWeight: active.weight.bold,
      color: active.color.ink,
    },
    subheading: {
      fontSize: active.text.section,
      fontWeight: active.weight.semibold,
      marginTop: active.space.medium,
      color: active.color.ink,
    },
    body: {
      fontSize: active.text.body,
      color: active.color.ink,
    },
    danger: {
      fontSize: active.text.body,
      color: active.color.danger,
    },
    row: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: active.space.small,
    },
    option: {
      paddingHorizontal: active.space.medium,
      paddingVertical: active.space.tight,
      minHeight: active.size.target,
      minWidth: active.size.target,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: active.color.border,
      borderRadius: active.radius.chip,
    },
    selected: {
      paddingHorizontal: active.space.medium,
      paddingVertical: active.space.tight,
      minHeight: active.size.target,
      minWidth: active.size.target,
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: active.color.accent,
      borderRadius: active.radius.chip,
    },
    chipText: {
      fontSize: active.text.label,
      color: active.color.ink,
    },
    submit: {
      marginTop: active.space.large,
      minHeight: active.size.target,
      minWidth: active.size.target,
      paddingVertical: active.space.small,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: active.color.accent,
      backgroundColor: active.color.accent,
      borderRadius: active.radius.chip,
    },
    submitText: {
      fontSize: active.text.body,
      fontWeight: active.weight.semibold,
      color: active.color.onAccent,
    },
  });
}

function useAppStyles() {
  const active = useNativeTheme();
  return useMemo(() => createStyles(active), [active]);
}
