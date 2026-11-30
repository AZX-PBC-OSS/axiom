# React Native integration

`@azx-pbc/axiom-native` is Axiom's reference renderer for React Native and Expo. It paints the
host-neutral `RenderNode` tree produced by `@azx-pbc/axiom-react` with React Native primitives,
built-in nine-locale host copy, runtime design tokens, typed device capture ports, and control and
container override seams.

See the [Expo mobile example](../../examples/mobile-rn-expo) for a complete runnable Expo app
wiring these APIs together.

## 1. Install and runtime constraints

Install the runtime, the headless React bindings, and the React Native renderer:

```sh
pnpm add @azx-pbc/axiom-native @azx-pbc/axiom-react @azx-pbc/axiom-runtime react@^19 react-native
```

The package targets React 19 (`^19.0.0`), React Native `>=0.78.0` (verified on 0.88), and Expo `>=53.0.0` (optional peer, verified on 58) on Hermes:

- **ES2023 floor on Hermes:** Every shipped module compiles to ES2023 without DOM globals, Node
  built-ins, or ES2024-only string methods.
- **Zero `Intl` calls:** Localization uses Axiom's compiled message catalogue and the nine shipped
  host copy locales in `@azx-pbc/axiom-native/copy` so formatted output matches across iOS, Android,
  and Node without relying on device ICU builds.
- **No compiler in the mobile bundle:** Never import `@azx-pbc/axiom-compiler` or
  `@azx-pbc/axiom-builder` in app code. Compile schemas at build time or on the server and ship the
  compiled artifact JSON to the device.
- **Narrow runtime imports for Metro:** Metro does not tree-shake unused exports from a barrel.
  Import evaluator and cache helpers from narrow subpaths such as `@azx-pbc/axiom-runtime/evaluate`
  and `@azx-pbc/axiom-runtime/cache`. See [Proving your document on Hermes](./hermes-parity.md) for
  verifying your artifacts directly on Hermes.

## 2. Mount a form screen

Wrap your screen with `HostActionsContext.Provider`, `HostCopyContext.Provider`, and
`FormProvider`, then render `ErrorSummary` and `RenderedForm` inside a `ScrollView` with
`keyboardShouldPersistTaps="handled"` inside your `SafeAreaView` and `KeyboardAvoidingView`. In
production React Native and Expo apps, import `SafeAreaView` from `react-native-safe-area-context`
rather than React Native's legacy iOS-only export so insets work consistently on both iOS and
Android:

```tsx no-extract
import type { ReactElement } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FormProvider, useFormatMessage } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import {
  ErrorSummary,
  HostActionsContext,
  HostCopyContext,
  NativeThemeProvider,
  RenderedForm,
  hostCopy,
} from '@azx-pbc/axiom-native';
import type { HostActions, NativeThemeOverrides } from '@azx-pbc/axiom-native';

function FormBody(props: {
  readonly compiled: CompiledSchema;
  readonly locale: string;
}): ReactElement {
  const translate = useFormatMessage(props.locale);
  return (
    <>
      <ErrorSummary fields={props.compiled.fields} translate={translate} />
      <RenderedForm fields={props.compiled.fields} translate={translate} />
    </>
  );
}

export function FormScreen(props: {
  readonly compiled: CompiledSchema;
  readonly initialValues: WireRecord;
  readonly access: readonly AccessEntry[];
  readonly locale: string;
  readonly hostActions: HostActions;
  readonly themeOverrides?: NativeThemeOverrides;
}): ReactElement {
  const copy = hostCopy(props.locale);
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView keyboardShouldPersistTaps="handled">
          <NativeThemeProvider
            {...(props.themeOverrides === undefined ? {} : { theme: props.themeOverrides })}
          >
            <HostActionsContext.Provider value={props.hostActions}>
              <HostCopyContext.Provider value={copy}>
                <FormProvider
                  compiled={props.compiled}
                  initialValues={props.initialValues}
                  access={props.access}
                  valueDisplay={copy.display}
                >
                  <FormBody compiled={props.compiled} locale={props.locale} />
                </FormProvider>
              </HostCopyContext.Provider>
            </HostActionsContext.Provider>
          </NativeThemeProvider>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
```

Access is fail-closed: any field omitted from `access` (or `overlay`) renders read-only. Pass
`copy.display` to `FormProvider`'s `valueDisplay` prop so booleans, lists, dates, quantities, and
durations render in the active locale.

### Submit the form

Use `useForm().handleSubmit` and `useFormState()` inside `FormProvider` to wire your submit button.
`handleSubmit` only invokes your callback when `verdict` is `SUBMIT` and passes the writable
projection of the record:

```tsx no-extract
import type { ReactElement } from 'react';
import { Pressable, Text } from 'react-native';
import { useForm, useFormState } from '@azx-pbc/axiom-react';
import { useNativeTheme } from '@azx-pbc/axiom-native';

export function SubmitButton(props: {
  readonly onSubmit: (values: Readonly<Record<string, unknown>>) => Promise<void>;
}): ReactElement {
  const form = useForm();
  const summary = useFormState();
  const activeTheme = useNativeTheme();

  return (
    <Pressable
      accessibilityRole="button"
      disabled={summary.isSubmitting}
      onPress={() => void form.handleSubmit(props.onSubmit)}
      style={{
        minHeight: activeTheme.size.target,
        justifyContent: 'center',
        alignItems: 'center',
        borderRadius: activeTheme.radius.chip,
        backgroundColor: activeTheme.color.accent,
        opacity: summary.isSubmitting ? 0.6 : 1,
      }}
    >
      <Text style={{ color: activeTheme.color.onAccent, fontWeight: '600' }}>Submit</Text>
    </Pressable>
  );
}
```

## 3. Customize brand and dark-mode themes

`@azx-pbc/axiom-native` ships a default light `theme` object with six token groups: `color`,
`space`, `radius`, `size`, `text`, and `weight`. Every control, layout container, and
`NativeConfigurator` panel reads the active theme from `NativeThemeContext` via `useNativeTheme()`.

Use `createNativeTheme` to construct reusable palettes without mutating `theme`, and mount
`NativeThemeProvider` around your app or screen. Nested `NativeThemeProvider` components compose
partial overrides over the inherited parent theme:

```tsx no-extract
import type { ReactElement, ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { NativeThemeProvider, createNativeTheme, theme } from '@azx-pbc/axiom-native';
import type { NativeTheme, NativeThemeOverrides } from '@azx-pbc/axiom-native';

const darkTheme: NativeTheme = createNativeTheme({
  color: {
    background: '#101216',
    surface: '#1c2026',
    ink: '#f5f7fa',
    muted: '#9aa4b2',
    border: '#323842',
    accent: '#4dabf7',
    onAccent: '#0b0e14',
    danger: '#ff6b6b',
  },
});

const brandAccent: NativeThemeOverrides = {
  color: { accent: '#0f766e' },
  radius: { chip: 8, panel: 12 },
};

export function AppTheme({ children }: { readonly children: ReactNode }): ReactElement {
  const scheme = useColorScheme();
  const baseTheme = scheme === 'dark' ? darkTheme : theme;
  return (
    <NativeThemeProvider theme={baseTheme}>
      <NativeThemeProvider theme={brandAccent}>{children}</NativeThemeProvider>
    </NativeThemeProvider>
  );
}
```

Keep `size.target` at or above `44` points so touchable chips and action buttons maintain a
reliable hit target on iOS and Android. You can also pass `theme` directly to `<RenderedForm>` or
`<LayoutTree>` for scoped overrides; omitting the prop inherits the outer `NativeThemeProvider`.

## 4. Override individual controls and layout containers

`@azx-pbc/axiom-native` provides the same two disjoint override seams as `@azx-pbc/axiom-web`:

- `ControlComponents` replaces the interactive entry for one control kind (`text`, `select`,
  `date`, `radio`, `signature`, `media`, and the rest) while `<Control>` keeps the field wrapper,
  visible label, required marker, description hint, withheld notice, and error banner intact.
- `LayoutComponents` wraps or replaces any non-field container (`section`, `group`, `wizard`,
  `step`, `records`, `record`, `summary_card`, `heading`, `callout`, `divider`, `sop_block`,
  `error_summary`) while receiving the adapter's default rendered element as `children`.

### Custom control slot

Every custom control receives `ControlComponentProps`: `node`, `field`, `translate`, `a11y`,
`theme`, `value`, `setValue`, `trySetValue`, `error`, `required`, `disabled`, `readOnly`,
`mayWrite`, `options`, and `constraints`. Spread `a11y` onto your interactive element so
`accessibilityLabel`, `accessibilityHint`, `aria-describedby`, and `aria-invalid` stay aligned with
the binding:

```tsx no-extract
import type { ReactElement } from 'react';
import { TextInput } from 'react-native';
import type { ControlComponentProps, ControlComponents } from '@azx-pbc/axiom-native';

function BrandedTextInput({
  value,
  trySetValue,
  a11y,
  theme: activeTheme,
  mayWrite,
  field,
}: ControlComponentProps): ReactElement {
  return (
    <TextInput
      {...a11y}
      editable={mayWrite}
      value={typeof value === 'string' ? value : ''}
      onChangeText={(next) => {
        trySetValue(next === '' ? null : next);
      }}
      onBlur={field.onBlur}
      style={{
        minHeight: activeTheme.size.target,
        borderWidth: 1,
        borderColor: field.showError ? activeTheme.color.danger : activeTheme.color.border,
        borderRadius: activeTheme.radius.chip,
        paddingHorizontal: activeTheme.space.medium,
        color: activeTheme.color.ink,
        backgroundColor: activeTheme.color.surface,
      }}
    />
  );
}

const components: ControlComponents = {
  text: BrandedTextInput,
};
```

Computed, masked, and stored `write_only` fields bypass custom control slots and stay static
read-only text so a host override never exposes an input for a value the session will not accept.

### Custom layout container slot

Every layout container slot receives `LayoutSlotProps`: `node`, `translate`, `level`, `children`,
and `theme`. Return `children` inside your own chrome to wrap a container without re-walking the
tree or re-implementing row bindings and wizard state, or ignore `children` to replace chrome
nodes such as `callout` or `divider`:

```tsx no-extract
import type { ReactElement } from 'react';
import { Text, View } from 'react-native';
import type { LayoutComponents, LayoutSlotProps } from '@azx-pbc/axiom-native';

const layout: LayoutComponents = {
  section: ({ children, theme: activeTheme }: LayoutSlotProps): ReactElement => (
    <View
      style={{
        marginBottom: activeTheme.space.large,
        padding: activeTheme.space.medium,
        borderRadius: activeTheme.radius.panel,
        backgroundColor: activeTheme.color.surface,
        borderWidth: 1,
        borderColor: activeTheme.color.border,
      }}
    >
      {children}
    </View>
  ),
  callout: ({ node, theme: activeTheme }: LayoutSlotProps): ReactElement => (
    <View
      style={{
        padding: activeTheme.space.medium,
        borderLeftWidth: 4,
        borderLeftColor: activeTheme.color.accent,
        backgroundColor: activeTheme.color.surface,
      }}
    >
      <Text style={{ color: activeTheme.color.ink }}>
        {node.kind === 'callout' ? node.body : ''}
      </Text>
    </View>
  ),
};
```

Pass overrides either through `ControlComponentsContext.Provider` /
`LayoutComponentsContext.Provider` or directly on `<RenderedForm>` / `<LayoutTree>`:

```tsx no-extract
<RenderedForm
  fields={compiled.fields}
  translate={translate}
  theme={brandAccent}
  components={components}
  layout={layout}
/>;
```

When `components`, `layout`, or `theme` are omitted on `<RenderedForm>` or
`<LayoutTree>`, outer context providers are inherited unchanged.

## 5. Wire device capabilities and offline persistence

Axiom performs no I/O, storage, or permission prompts. Provide native capabilities through
`HostActionsContext.Provider`:

- `captureMedia(fieldId, request?)`: opens the camera or document picker, hashes the file bytes
  with `sha256HexOfBytes` from `@azx-pbc/axiom-runtime`, stores or queues the binary in your app's
  storage, and returns the closed `media_ref` record (or `undefined` if cancelled). The renderer
  validates `accept`, `minBytes`, and `maxBytes` before committing.
- `mediaSrc(reference)`: returns a local or signed preview URI for a captured `media_ref` when
  your host displays previews.
- `capturePosition(fieldId)`: requests location permission and returns a tagged
  `HostPositionResult` (`granted` with latitude, longitude, optional accuracy, and `capturedAt`, or
  `denied`, `unavailable`, or `timed-out`). The adapter canonicalizes coordinates with exact
  decimals.
- `captureSignature(fieldId, request?)`: runs your host signature ceremony over the currently
  rendered record values, commits the `signature_ref` through `form.batch` with `origin: 'system'`,
  and returns `undefined` on success or an error detail string on failure.

If any capability is omitted from `HostActions`, its control stays read-only rather than rendering
a button that can only fail.

For offline-first mobile apps using `expo-sqlite` or another device SQLite store, follow
[Offline SQL device store](./offline-sql.md) for artifact and dataset admission, draft persistence,
sealed reports, and a claim-safe submission queue, and
[Offline artifacts and seven-year records](./offline-artifacts.md) for lookup provenance and
seven-year verification.

## 6. Subpath doors

`@azx-pbc/axiom-native` publishes three ESM entry points:

| Subpath                            | Contents                                                                                                                                                                                                                                                                                                                                                                                                                  | Imports `react-native`? |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `@azx-pbc/axiom-native`            | `RenderedForm`, `LayoutTree`, `ErrorSummary`, `Control`, `NativeConfigurator`, `useConfirmationStage`, `declaresAlternatives`, theming (`theme`, `createNativeTheme`, `NativeThemeContext`, `NativeThemeProvider`, `useNativeTheme`), override seams (`ControlComponentsContext`, `useControlComponents`, `LayoutComponentsContext`, `useLayoutComponents`), `HostActionsContext`, `useHostActions`, copy, and projection | Yes                     |
| `@azx-pbc/axiom-native/copy`       | Nine-locale host copy catalogue (`HOST_COPY_LOCALES`, `hostCopy`, `HostCopyContext`, `useHostCopy`)                                                                                                                                                                                                                                                                                                                       | No                      |
| `@azx-pbc/axiom-native/projection` | Pure native accessibility and column-width projection (`toNativeProps`, `controlA11yProps`, `columnStyle`)                                                                                                                                                                                                                                                                                                                | No                      |

Use `/copy` and `/projection` in Node tests or shared libraries that need localized native copy or
accessibility projection without pulling in `react-native`.

## Where to go next

- [Offline SQL device store](./offline-sql.md) — `OfflineStore` transactions, migrations, and the
  `expo-sqlite` adapter.
- [Offline artifacts and seven-year records](./offline-artifacts.md) — digest verification and
  lookup provenance on device.
- [Proving your document on Hermes](./hermes-parity.md) — verifying your own document's embedded
  cases on the pinned Hermes V1 engine.
- [Host a form](./host-a-form.md) — full headless hook reference (`useField`, `useFieldArray`,
  `useBufferedInput`, `useAsyncOptions`, and `useWizard`).
