import { FormProvider, seededIdFactory, useForm, useFormatMessage } from '@azx-pbc/axiom-react';
import type { OptionLoader, ValueDisplay } from '@azx-pbc/axiom-react';
import { assertNever, toWireValue, wireDeclarationOf } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledField, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { lazy, Suspense, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  ErrorSummary,
  HostActionsContext,
  HostCopyContext,
  NativeConfigurator,
  RenderedForm,
  declaresAlternatives,
  hostCopy,
  theme,
  useConfirmationStage,
} from '@azx-pbc/axiom-native';
import type { ConfirmationStage, HostActions } from '@azx-pbc/axiom-native';
import { FIXTURES } from './src/artifacts';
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
 * The device application: one generic renderer over every committed fixture, offline.
 *
 * What it paints comes from the artifact it admitted — layout, declarations and messages — so a
 * fixture added to the bundle adds a form here. The application supplies only host facts: which
 * fixtures are offered, the locale rendered, the ready/stale screen and the report a submit
 * produces.
 */
export default function App({
  fixtures = FIXTURES,
  optionSources = DEVICE_OPTION_SOURCES,
  actions,
  locale: hostLocale,
}: {
  /**
   * The fixtures this device offers. The default is the committed corpus; a host that serves a
   * subset — or a test that presents a stale installation — supplies its own list.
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
  const [name, setName] = useState(fixtures[0]?.name ?? '');
  const source = fixtures.find((fixture) => fixture.name === name) ?? fixtures[0];
  const chromeCopy = hostCopy(hostLocale);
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
        <ScrollView
          testID="screen-scroll"
          contentContainerStyle={styles.screen}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.heading}>Axiom client fixtures</Text>
          <View style={styles.row}>
            {fixtures.map((fixture) => (
              <Pressable
                key={fixture.name}
                accessibilityRole="button"
                accessibilityLabel={fixture.name}
                accessibilityState={{ selected: fixture.name === name }}
                aria-selected={fixture.name === name}
                onPress={() => setName(fixture.name)}
                style={fixture.name === name ? styles.selected : styles.option}
              >
                <Text>{fixture.name}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="scale"
            accessibilityState={{ selected: name === 'scale' }}
            aria-selected={name === 'scale'}
            onPress={() => setName('scale')}
            style={name === 'scale' ? styles.selected : styles.option}
          >
            <Text>scale</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="cache"
            accessibilityState={{ selected: name === 'cache' }}
            aria-selected={name === 'cache'}
            onPress={() => setName('cache')}
            style={name === 'cache' ? styles.selected : styles.option}
          >
            <Text>cache</Text>
          </Pressable>
          {name === 'scale' ? (
            <ScaleScreen />
          ) : name === 'cache' ? (
            <Suspense fallback={<Text>{chromeCopy.cacheLoading()}</Text>}>
              <CachedScreen {...(hostLocale === undefined ? {} : { locale: hostLocale })} />
            </Suspense>
          ) : source === undefined ? (
            <Text>No fixtures are bundled.</Text>
          ) : (
            <FixturePage
              key={source.name}
              source={source}
              optionSources={optionSources}
              actions={actions}
            />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** One fixture: its admission answer, then its form or the stale screen that replaces it. */
function FixturePage({
  source,
  optionSources,
  actions,
}: {
  readonly source: FixtureSource;
  readonly optionSources: Readonly<Record<string, OptionLoader>>;
  readonly actions: HostActions | undefined;
}): ReactElement {
  const admission = useMemo(() => admitFixture(source), [source]);
  if (admission.kind === 'refused') return <StaleScreen admission={admission} />;
  return <FormPage fixture={admission} optionSources={optionSources} actions={actions} />;
}

function StaleScreen({
  admission,
}: {
  readonly admission: Extract<FixtureAdmission, { kind: 'refused' }>;
}): ReactElement {
  return (
    <View accessibilityRole="alert" accessibilityLabel="This form cannot be opened offline">
      <Text style={styles.subheading}>This form cannot be opened offline</Text>
      <Text testID="stale-reason">{detailOf(admission.refusal)}</Text>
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
}: {
  readonly fixture: AdmittedFixture;
  readonly optionSources: Readonly<Record<string, OptionLoader>>;
  readonly actions: HostActions | undefined;
}): ReactElement {
  const locales = fixture.artifact.locales ?? [];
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
        {locales.length <= 1 ? null : (
          <View style={styles.row}>
            {locales.map((option) => (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityLabel={option}
                accessibilityState={{ selected: option === locale }}
                aria-selected={option === locale}
                onPress={() => setLocale(option)}
                style={option === locale ? styles.selected : styles.option}
              >
                <Text>{option}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <SubmitPanel fixture={fixture} locale={locale} stage={stage} actions={actions} />
      </FormProvider>
    </HostCopyContext.Provider>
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
  locale,
  stage,
  actions,
}: {
  readonly fixture: AdmittedFixture;
  readonly locale: string | undefined;
  readonly stage: ConfirmationStage;
  readonly actions: HostActions | undefined;
}): ReactElement {
  const translate = useFormatMessage(locale);
  const form = useForm();
  const [report, setReport] = useState<string | undefined>(undefined);
  const [submissionError, setSubmissionError] = useState<string | undefined>(undefined);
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
  const hostActions = useMemo<HostActions>(() => {
    if (actions !== undefined && 'captureSignature' in actions) {
      return actions;
    }
    return {
      ...(actions ?? {}),
      captureSignature: defaultSigner.captureSignature,
    };
  }, [actions, defaultSigner]);
  return (
    <HostActionsContext.Provider value={hostActions}>
      <View>
        <ErrorSummary fields={fixture.artifact.fields} translate={translate} />
        <RenderedForm fields={fixture.artifact.fields} translate={translate} />
        {/* A document that declares an alternative or a condition on an option is the one the
            confirmation journey is for; every other form keeps the summary it already had. The
            same declaration is what makes a write stage at all, so a form without the panel has
            nothing that could wait for one. */}
        {declaresAlternatives(fixture.artifact) ? (
          <NativeConfigurator
            stage={stage}
            fields={fixture.artifact.fields}
            locale={locale}
            display={formDisplay(locale)}
          />
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Submit"
          onPress={() => {
            setReport(undefined);
            setSubmissionError(undefined);
            void form
              .handleSubmit((values) => {
                setReport(evaluateAdmitted(fixture, values));
              })
              .catch((error: unknown) => {
                setSubmissionError(
                  error instanceof Error ? error.message : 'The form could not be submitted.',
                );
              });
          }}
          style={styles.submit}
        >
          <Text>Submit</Text>
        </Pressable>
        {submissionError === undefined ? null : (
          <Text accessibilityRole="alert">{submissionError}</Text>
        )}
        {report === undefined ? null : (
          <View>
            <Text style={styles.subheading}>Report</Text>
            <Text testID="report">{report}</Text>
          </View>
        )}
      </View>
    </HostActionsContext.Provider>
  );
}

/** The host's value formatter, for a value the confirmation panel states. */
function formDisplay(locale: string | undefined): ValueDisplay {
  return hostCopy(locale).display;
}

const styles = StyleSheet.create({
  frame: { flex: 1, backgroundColor: theme.color.background },
  screen: { padding: theme.space.section, gap: theme.space.small },
  heading: { fontSize: theme.text.title, fontWeight: theme.weight.bold, color: theme.color.ink },
  subheading: {
    fontSize: theme.text.section,
    fontWeight: theme.weight.semibold,
    marginTop: theme.space.medium,
    color: theme.color.ink,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.small },
  option: {
    paddingHorizontal: theme.space.medium,
    paddingVertical: theme.space.tight,
    minHeight: theme.size.target,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.color.border,
    borderRadius: theme.radius.chip,
  },
  selected: {
    paddingHorizontal: theme.space.medium,
    paddingVertical: theme.space.tight,
    minHeight: theme.size.target,
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: theme.color.accent,
    borderRadius: theme.radius.chip,
  },
  submit: {
    marginTop: theme.space.large,
    minHeight: theme.size.target,
    paddingVertical: theme.space.small,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.color.accent,
    borderRadius: theme.radius.chip,
  },
});
