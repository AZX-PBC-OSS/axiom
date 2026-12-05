import { FormProvider, seededIdFactory, useForm, useFormatMessage } from '@azx-pbc/axiom-react';
import type { LocaleAttributes, OptionLoader, ValueDisplay } from '@azx-pbc/axiom-react';
import { assertNever, directionOf } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledField } from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';
import { lazy, Suspense, useContext, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  initialWindowMetrics,
} from 'react-native-safe-area-context';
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
  HostCopy,
  NativeSizeClass,
  NativeTheme,
} from '@azx-pbc/axiom-native';
import { SERVED_FIXTURES } from './src/artifacts';
import { DEMO_HOST_ACTIONS } from './src/demo-host';
import { ScaleScreen } from './src/bench/mounted';
import type { FixtureSource } from './src/artifacts';
import { hostChrome } from './src/host-chrome';
import type { HostChrome } from './src/host-chrome';
import { DEVICE_OPTION_SOURCES } from './src/options';
import { admitFixture, evaluateAdmitted } from './src/readiness';
import type {
  AdmittedFixture,
  FixtureAdmission,
  MalformedFixture,
  RefusedFixture,
} from './src/readiness';
import { createReferenceSigner } from './src/signer';

/**
 * The SQLite cache screen is loaded on demand: `expo-sqlite` is a native module, and the
 * workspace's jsdom lane must be able to mount this app without instantiating it.
 */
const CachedScreen = lazy(() => import('./src/offline/CacheScreen'));

/**
 * Offline device example app rendering committed fixtures under `NativeThemeProvider scheme="auto"`.
 *
 * `SafeAreaProvider` owns the insets on both platforms: React Native's own `SafeAreaView` is
 * iOS-only and deprecated, while `react-native-safe-area-context` also answers Android's
 * edge-to-edge window, where the status and navigation bars paint over an unpadded root.
 * `initialWindowMetrics` is the platform's first measurement on a device and `null` on the
 * web-mapped lane, where the provider measures its own element after mount.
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
  /**
   * Fallback locale for host chrome when the current screen has no readable artifact locale and
   * the reader has not picked one, such as the empty, cache, or unreadable-fixture screens.
   */
  readonly locale?: string;
} = {}): ReactElement {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <NativeThemeProvider scheme="auto">
        <AppShell
          fixtures={fixtures}
          optionSources={optionSources}
          actions={actions}
          locale={hostLocale}
        />
      </NativeThemeProvider>
    </SafeAreaProvider>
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
  // One locale for the whole screen. Keeping the reader's choice here preserves it while the
  // form re-renders; selecting another fixture clears it so the next artifact opens in its own
  // default language rather than the one a previous form was read in.
  const [chosenLocale, setChosenLocale] = useState<string | undefined>(undefined);
  const builtin = SCREENS.find((screen) => screen.key === name);
  const source =
    builtin === undefined
      ? (fixtures.find((fixture) => fixture.name === name) ?? fixtures[0])
      : undefined;
  const admission = useMemo(
    () => (source === undefined ? undefined : admitFixture(source)),
    [source],
  );
  const locale = chosenLocale ?? defaultLocaleOf(admission) ?? hostLocale;
  const chromeCopy = hostChrome(locale);
  const localeAttributes: LocaleAttributes = {
    lang: locale ?? 'en',
    dir: directionOf(locale ?? 'en'),
  };
  const split = sizeClass !== 'compact';
  // The detail pane, not the screen, is the container an authored form is painted in, so a
  // two-column section stacks on a tablet whose rail and dock leave a phone-width pane.
  const paneWidth = split ? detailWidthFor(containerWidth, sizeClass) : undefined;
  const select = (key: string): void => {
    if (key === name) return;
    setName(key);
    setChosenLocale(undefined);
  };
  const entries: readonly NavEntry[] = [
    ...fixtures.map((fixture) => ({ key: fixture.name, label: fixture.name })),
    ...SCREENS,
  ];
  const destinations = entries.map((entry) => (
    <NavChip key={entry.key} entry={entry} selected={entry.key === name} onSelect={select} />
  ));
  const chrome = (
    <>
      <Text accessibilityRole="header" style={styles.heading}>
        {chromeCopy.title}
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
  const page = (
    <ScreenPage
      page={selectedPageOf(builtin, admission)}
      locale={locale}
      optionSources={optionSources}
      actions={actions}
      sizeClass={sizeClass}
      paneWidth={paneWidth}
      onLocale={setChosenLocale}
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
        {/* The language and direction facts describe everything below them: the `dir` attribute
            mirrors logical edges for the web-mapped target, the `direction` style is what Yoga
            mirrors `borderStartWidth` and `borderEndWidth` from, and `accessibilityLanguage` is
            what voices an Arabic form as Arabic. `lang` and `dir` reach the DOM through
            react-native-web, which is the only target that reads them. `direction` stays inline because
            react-native-web's development-only style validator drops it from a created sheet. */}
        <View
          {...localeAttributes}
          accessibilityLanguage={localeAttributes.lang}
          testID="screen-body"
          style={[split ? styles.rowBody : styles.columnBody, { direction: localeAttributes.dir }]}
        >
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
      // A button has no `aria-selected`; `aria-current` is the state a screen switcher states on
      // the web target, and the selection trait is what iOS and Android announce.
      accessibilityState={{ selected }}
      aria-current={selected ? 'page' : undefined}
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

/** The locale a readable fixture's artifact declares, including one another document invalidates. */
function defaultLocaleOf(admission: FixtureAdmission | undefined): string | undefined {
  if (admission === undefined) return undefined;
  return admission.kind === 'ready' ? admission.artifact.defaultLocale : admission.defaultLocale;
}

/**
 * The one page the switcher's current entry names.
 *
 * The switcher selects exactly one of these, so the states are a union rather than a pair of
 * optional props that could both be set: a built-in screen, a fixture's form, a fixture this
 * device refuses, or a build that bundles no fixture at all.
 */
type SelectedPage =
  | { readonly kind: 'builtin'; readonly screen: NavEntry }
  | { readonly kind: 'empty' }
  | { readonly kind: 'form'; readonly fixture: AdmittedFixture }
  | { readonly kind: 'refusal'; readonly admission: RefusedFixture | MalformedFixture };

function selectedPageOf(
  screen: NavEntry | undefined,
  admission: FixtureAdmission | undefined,
): SelectedPage {
  if (screen !== undefined) return { kind: 'builtin', screen };
  if (admission === undefined) return { kind: 'empty' };
  if (admission.kind === 'ready') return { kind: 'form', fixture: admission };
  return { kind: 'refusal', admission };
}

/**
 * The page the switcher's current entry names.
 *
 * A refusal is painted here rather than thrown, because the composition root is above the
 * boundary that renders it.
 */
function ScreenPage({
  page,
  locale,
  optionSources,
  actions,
  sizeClass,
  paneWidth,
  onLocale,
}: {
  readonly page: SelectedPage;
  readonly locale: string | undefined;
  readonly optionSources: Readonly<Record<string, OptionLoader>>;
  readonly actions: HostActions | undefined;
  readonly sizeClass: NativeSizeClass;
  readonly paneWidth: number | undefined;
  readonly onLocale: (locale: string) => void;
}): ReactElement {
  const styles = useAppStyles();
  switch (page.kind) {
    case 'builtin':
      return (
        <PageFrame>
          {page.screen.key === 'scale' ? (
            <ScaleScreen />
          ) : (
            <Suspense fallback={<Text style={styles.body}>{hostCopy(locale).cacheLoading()}</Text>}>
              <CachedScreen {...(locale === undefined ? {} : { locale })} />
            </Suspense>
          )}
        </PageFrame>
      );
    case 'empty':
      return (
        <PageFrame>
          <Text style={styles.body}>{hostChrome(locale).empty}</Text>
        </PageFrame>
      );
    case 'form':
      return (
        <FormPage
          key={page.fixture.name}
          fixture={page.fixture}
          optionSources={optionSources}
          actions={actions}
          sizeClass={sizeClass}
          paneWidth={paneWidth}
          locale={locale}
          onLocale={onLocale}
        />
      );
    case 'refusal':
      return (
        <PageFrame>
          <RefusedScreen admission={page.admission} copy={hostCopy(locale)} />
        </PageFrame>
      );
    default:
      return assertNever(page);
  }
}

/**
 * The screen that replaces a form this device may not open, and the reason in the reader's words.
 *
 * Both refusal arms are sentences from the host catalogue, so the stale screen names the failure
 * without printing the digests, table ids or document paths that describe it internally.
 */
function RefusedScreen({
  admission,
  copy,
}: {
  readonly admission: RefusedFixture | MalformedFixture;
  readonly copy: HostCopy;
}): ReactElement {
  const styles = useAppStyles();
  return (
    <View accessibilityRole="alert" accessibilityLabel={copy.cacheOffline()}>
      <Text style={styles.subheading}>{copy.cacheOffline()}</Text>
      <Text testID="stale-reason" style={styles.body}>
        {refusalDetailOf(admission, copy)}
      </Text>
    </View>
  );
}

function refusalDetailOf(admission: RefusedFixture | MalformedFixture, copy: HostCopy): string {
  switch (admission.kind) {
    case 'refused':
      return copy.cacheRefusal(admission.refusal);
    case 'malformed':
      return copy.cacheOpenFailedDetail();
    default:
      return assertNever(admission);
  }
}

function FormPage({
  fixture,
  optionSources,
  actions,
  sizeClass,
  paneWidth,
  locale,
  onLocale,
}: {
  readonly fixture: AdmittedFixture;
  readonly optionSources: Readonly<Record<string, OptionLoader>>;
  readonly actions: HostActions | undefined;
  readonly sizeClass: NativeSizeClass;
  readonly paneWidth: number | undefined;
  readonly locale: string | undefined;
  readonly onLocale: (locale: string) => void;
}): ReactElement {
  const accessProps =
    fixture.vector.input.overlay === undefined
      ? { access: fixture.vector.input.access ?? editableAccess(fixture) }
      : { overlay: fixture.vector.input.overlay };
  const copy = hostCopy(locale);
  const stage = useConfirmationStage();
  return (
    <HostCopyContext.Provider value={copy}>
      <FormProvider
        compiled={fixture.artifact}
        initialValues={fixture.initialValues}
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
          onLocale={onLocale}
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
  const chrome = hostChrome(locale);
  const locales = fixture.artifact.locales ?? [];
  const fields = fixture.artifact.fields;
  // The reference signer links a captured media reference when the host can produce one, so the
  // `SIGNED` record names a real `media_ref` rather than a minted placeholder id.
  const captureMedia = actions?.captureMedia ?? DEMO_HOST_ACTIONS.captureMedia;
  const defaultSigner = useMemo(
    () =>
      createReferenceSigner({
        form,
        artifact: fixture.artifact,
        ...(fixture.vector.env.recordDate === undefined
          ? {}
          : { signedAt: `${fixture.vector.env.recordDate}T00:00:00.000Z` }),
        translate,
        captureMediaRef: async (fieldId) => {
          const media = await captureMedia(fieldId, { accept: ['image/*'] });
          const id = media?.['id'];
          return typeof id === 'string' ? id : undefined;
        },
      }),
    [form, fixture.artifact, fixture.vector.env.recordDate, translate, captureMedia],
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
  const usesDemoSigner = actions?.captureSignature === undefined;
  const standInSigner = usesDemoSigner && declaresSignature(fields);
  const docked = sizeClass === 'expanded';
  const [report, setReport] = useState<string | undefined>(undefined);
  const [submissionError, setSubmissionError] = useState<string | undefined>(undefined);
  const summary = <ErrorSummary fields={fields} translate={translate} />;
  const submit = (
    <SubmitPanel
      fixture={fixture}
      chrome={chrome}
      standInSigner={standInSigner}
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
            // A language switch is a toggle-like button, so `aria-pressed` states whether this is
            // the language being read; `aria-selected` belongs to tabs and options, not buttons.
            accessibilityState={{ selected: option === locale }}
            aria-pressed={option === locale}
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
 * grants `read_write` on every field the artifact declares, a repeating record's members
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
 * Whether any field in the artifact is signed.
 *
 * The stand-in note describes a capability, so it belongs on the forms that use it and nowhere
 * else; a records member is a field declaration like any other, so the walk descends into them.
 */
function declaresSignature(fields: readonly CompiledField[]): boolean {
  return fields.some((field) =>
    field.primitive === 'signature_ref'
      ? true
      : field.fields === undefined
        ? false
        : declaresSignature(field.fields),
  );
}

function SubmitPanel({
  fixture,
  chrome,
  standInSigner,
  report,
  submissionError,
  onReport,
  onSubmissionError,
}: {
  readonly fixture: AdmittedFixture;
  readonly chrome: HostChrome;
  readonly standInSigner: boolean;
  readonly report: string | undefined;
  readonly submissionError: string | undefined;
  readonly onReport: (report: string | undefined) => void;
  readonly onSubmissionError: (error: string | undefined) => void;
}): ReactElement {
  const form = useForm();
  const styles = useAppStyles();
  return (
    <>
      {standInSigner ? (
        <Text testID="demo-signer" style={styles.body}>
          {chrome.demoSigner}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={chrome.submit}
        onPress={() => {
          onReport(undefined);
          onSubmissionError(undefined);
          void form
            .handleSubmit((values) => {
              onReport(evaluateAdmitted(fixture, values));
            })
            .catch((error: unknown) => {
              onSubmissionError(error instanceof Error ? error.message : chrome.submitFailed);
            });
        }}
        style={styles.submit}
      >
        <Text style={styles.submitText}>{chrome.submit}</Text>
      </Pressable>
      {submissionError === undefined ? null : (
        <Text accessibilityRole="alert" style={styles.danger}>
          {submissionError}
        </Text>
      )}
      {report === undefined ? null : (
        <View>
          <Text style={styles.subheading}>{chrome.report}</Text>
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
      // Logical edges, so a right-to-left screen keeps the divider on the seam between the rail
      // and the detail pane instead of on the outside of the window.
      borderEndWidth: 1,
      borderEndColor: active.color.border,
    },
    railContent: { padding: active.space.section, gap: active.space.small },
    railList: { gap: active.space.small },
    compactNav: { flexDirection: 'row', gap: active.space.small },
    detail: { flex: 1 },
    detailScroll: { flex: 1 },
    dock: {
      width: DOCK_WIDTH,
      flexGrow: 0,
      borderStartWidth: 1,
      borderStartColor: active.color.border,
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
