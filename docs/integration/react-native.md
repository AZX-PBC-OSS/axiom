# React Native integration

`@azx-pbc/axiom-native` is Axiom's reference renderer for React Native and Expo. It renders the platform-neutral `RenderNode` tree from `@azx-pbc/axiom-react` using standard React Native components, and includes built-in nine-locale UI copy, runtime design tokens, typed device capture hooks, and override slots for custom controls and layout containers.

For a complete runnable Expo application wiring these APIs together, see the [Expo mobile example](../../examples/mobile-rn-expo).

## 1. Install and runtime constraints

Install the runtime, headless React bindings, and React Native renderer. Add `react-native-safe-area-context` when you follow the safe-area guidance in the next section, as the Expo example does:

```sh
pnpm add @azx-pbc/axiom-native @azx-pbc/axiom-react @azx-pbc/axiom-runtime react@^19 react-native
pnpm add react-native-safe-area-context
```

`@azx-pbc/axiom-native` targets React 19 (`^19.0.0`), React Native `>=0.78.0` (verified on 0.88), and Expo `>=53.0.0` (optional peer, verified on 58) running on Hermes:

- **ES2022 floor on Hermes:** Every shipped module compiles to ES2022 (`target` and `lib`) without using ES2023 change-array-by-copy methods, ES2024 string methods, DOM globals, or Node built-ins.
- **No `Intl` dependency:** Localization uses Axiom's compiled message catalogue and the nine built-in locales in `@azx-pbc/axiom-native/copy`, so formatted text is identical across iOS, Android, and Node regardless of device ICU builds. Code that needs one language's copy without the renderer takes the matching per-locale copy door instead.
- **No compiler in the mobile bundle:** Keep `@azx-pbc/axiom-compiler` and `@azx-pbc/axiom-builder` out of your app bundle. Compile schemas at build time or on the server and ship the compiled JSON artifact to devices.
- **Use narrow runtime imports for Metro:** Metro does not tree-shake unused exports from barrel files. Import helpers from dedicated subpath exports such as `@azx-pbc/axiom-runtime/evaluate` and `@azx-pbc/axiom-runtime/cache`. To verify your artifacts directly on Hermes, see [Proving your document on Hermes](./hermes-parity.md).

## 2. Mount a form screen

Wrap your screen in `HostActionsContext.Provider`, `HostCopyContext.Provider`, and `FormProvider`, then render `ErrorSummary` and `RenderedForm` inside a `FormFocusProvider` in a `ScrollView` with `keyboardShouldPersistTaps="handled"`, nested inside `SafeAreaView` and `KeyboardAvoidingView`. For consistent safe-area insets on both iOS and Android, use `react-native-safe-area-context` (MIT) instead of React Native's legacy `SafeAreaView`, which is iOS-only and deprecated: mount `SafeAreaProvider` at the root with `initialWindowMetrics` so the first paint already carries the device's insets, and import `SafeAreaView` from the same package. On Android this is what keeps the chrome and the scrolling form out from under the status and navigation bars in an edge-to-edge window.

```tsx no-extract
import type { ReactElement } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  initialWindowMetrics,
} from 'react-native-safe-area-context';
import { FormProvider, useFormatMessage } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import {
  ErrorSummary,
  FormFocusProvider,
  HostActionsContext,
  HostCopyContext,
  NativeThemeProvider,
  RenderedForm,
  hostCopy,
  nativeDefer,
  renderNativeFormError,
} from '@azx-pbc/axiom-native';
import type { HostActions, NativeThemeOverrides } from '@azx-pbc/axiom-native';

function FormBody(props: {
  readonly compiled: CompiledSchema;
  readonly locale: string;
}): ReactElement {
  const translate = useFormatMessage(props.locale);
  return (
    <FormFocusProvider>
      <ErrorSummary fields={props.compiled.fields} translate={translate} />
      <RenderedForm fields={props.compiled.fields} translate={translate} locale={props.locale} />
    </FormFocusProvider>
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
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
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
                    defer={nativeDefer}
                    renderError={renderNativeFormError}
                  >
                    <FormBody compiled={props.compiled} locale={props.locale} />
                  </FormProvider>
                </HostCopyContext.Provider>
              </HostActionsContext.Provider>
            </NativeThemeProvider>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
```

Wrap the shell, not just the form, in the safe area. State the reading language and direction on that same container with `useLocaleAttributes`, `accessibilityLanguage`, and a `direction` style, so a screen reader voices the form in its own language and Yoga resolves `borderStartWidth`, `paddingEnd` and every other logical edge from the direction the row runs in. Keep `direction` in an inline style: react-native-web's development-only style validator drops it from a `StyleSheet.create` sheet.

Pass the host's hydrated context on `FormProvider`'s `context` prop so rules that read `context.<root>` evaluate against the facts the artifact declares. Convert a nested host object with `toContextRoots(compiled, hydrated)` from `@azx-pbc/axiom-runtime`, and pass only the roots the artifact declares (the [Expo example](../../examples/mobile-rn-expo/src/form-config.ts) forwards `input.context` through its shared `FormProvider` props). Omitting a required declared root makes its reads `UNKNOWN`, so a rule that cannot settle without it stays undecided; if client and server hydrate different roots, their sealed reports' `reportHash` values can differ even when neither side raises a rule failure, so hydrate the same declared roots on both sides and compare the reports or independently re-evaluate the submission on the server. See [Host a form: Forward hydrated host context](./host-a-form.md#forward-hydrated-host-context) for the shared contract across Web, previews, and React Native.

```tsx react-native
import type { ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import { useLocaleAttributes } from '@azx-pbc/axiom-react';

function LocaleFrame(props: {
  readonly locale: string;
  readonly children: ReactNode;
}): ReactElement {
  // Mounted under `FormProvider`: the attributes describe the locale the artifact actually renders.
  const { lang, dir } = useLocaleAttributes(props.locale);
  return (
    <View {...{ lang, dir }} accessibilityLanguage={lang} style={{ direction: dir }}>
      {props.children}
    </View>
  );
}
```

An Arabic form then paints right to left, and the rail and the dock keep their dividers on the pane seam instead of moving them to the window edge.

`FormFocusProvider` shares one focus registry between the summary and the form, which is what lets a summary reason move the reader to the field it names: activate a reason naming a text or numeric answer and focus lands in that `TextInput` on every platform. Non-text controls (switches, choices, ranks, and capture triggers) also register focus targets on Web (through element `focus()`) and on iOS and macOS (through `AccessibilityInfo.sendAccessibilityEvent` with the `focus` event). Android has no call that moves accessibility focus, so reasons for non-text controls and repeating records stay plain text there rather than offering a shortcut that cannot move focus. Without `FormFocusProvider`, each reason is plain text and the form's own return-key chain is unaffected.

A reason names the field it belongs to by the label the artifact declares, including a record member or repeating-row control, so a reader meets an internal field identifier only where a declaration states no label of its own. A requirement that declared `requiredMessageKey` states that authored sentence instead of the host's generic one; a requirement that declared none falls back to the host copy in the active locale.

`ErrorSummary` chooses its live-region tone from the failures on screen. When the summary lists only untouched, unanswered required fields, it renders as a polite status region (`role="status"` and `accessibilityLiveRegion="polite"`). Once a decided failure stands (any visible blocker, non-required blocker, or refused submit), `ErrorSummary` renders as an assertive alert (`accessibilityRole="alert"` and `accessibilityLiveRegion="assertive"`), so Android and `react-native-web` announce the change immediately. Android also receives an explicit `AccessibilityInfo.announceForAccessibility` call when a new refusal leaves the existing summary text unchanged, so repeated refused submits remain audible. iOS has no live region and is always announced explicitly. A refused submit also moves focus into the summary: the Web target focuses the summary element, and iOS sends the first reason a `focus` accessibility event. Android cannot move accessibility focus, so there the announcement, not focus movement, is what tells the reader the submit did not go.

For host-sourced `combobox` fields (`optionSource: { kind: "host", ... }`), pass `defer={nativeDefer}` (exported from `@azx-pbc/axiom-native`) to `FormProvider`. `OptionPages.search` requires a host `defer` timer so loader calls wait 250 ms after typing stops; calling search without `defer` refuses loudly before moving pages or invoking the loader. Unlike `browserDefer` in `@azx-pbc/axiom-web`, `nativeDefer` does not reference `window` and works on Hermes, iOS, Android, Node, and Web.

Every focusable option a choice, boolean choice, host-offered choice, multiple selection, ranking, or source-ordered list paints carries the field's question and its active error. React Native gives a plain `View` no group relation with which to name its children, so the question leads each option's accessible name (`Pickup time: 09:00 to 11:00`), and an error the field is showing reaches the option as a hint and, on `react-native-web`, through `aria-describedby` and `aria-invalid`.

Access control fails closed: any field omitted from `access` (or `overlay`) renders as read-only. Pass `copy.display` to `FormProvider`'s `valueDisplay` prop so booleans, lists, dates, quantities, and durations format properly in the active locale. A formatter you state there answers first wherever the renderer paints a value, and for an offered option label it answers immediately after the artifact's own translated `labelKey`, including in timeslot pickers; `HostCopy.display` answers next, so a zone-aware service label goes on the provider once instead of into a cloned `HostCopyContext`.

Address editing follows the same optional-member contract as the Web renderer: `postalCode` is optional in `{ line1, line2?, city, region?, postalCode?, country }`. A blank postal code commits a record without the key, the postal code input is never marked required even when the enclosing field is, and display formatting omits the segment instead of leaving a dangling separator. Countries that issue no postal code therefore do not block the form.

Buffered numeric entries (`integer`, `decimal`, `percentage`, `money`, `quantity`, and the `slider` steppers) read their decimal and grouping marks from `RenderedForm`'s `locale` prop, the same language the tree states as `lang` and `dir`. With it set, a German entry prints `1.234,56` and accepts `1.234,56` while the record still holds the canonical `1234.56`, and its refusals state that language's copy when `HostCopyContext` keeps its default. Omit the prop to follow the form session's resolved locale, which falls back to English when the session declares none. Supplying another language only through `HostCopyContext` changes the sentences, not the numeric marks.

`renderError` is the fallback painted when a descendant throws while painting. The provider sits above that boundary, so the session keeps the record and every answer already typed; only the painted subtree is replaced. `renderNativeFormError` is the React Native fallback this package ships: a themed `View` with `accessibilityRole="alert"` and `accessibilityLiveRegion="assertive"`, carrying the nine-locale fallback sentence and the failure's own message, so the failure reaches a screen reader instead of the user meeting a blank screen. Omitting `renderError` is still safe on a device, but the default fallback is built from DOM elements React Native refuses, so it paints nothing rather than crash.

### Submit the form

Use `useForm().handleSubmit` and `useFormState()` inside `FormProvider` to wire your submit button. `handleSubmit` calls your handler only when `verdict` is `SUBMIT`, passing the writable subset of field values:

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

`@azx-pbc/axiom-native` includes light `theme` and `darkTheme` presets organized into six token groups: `color`, `space`, `radius`, `size`, `text`, and `weight`. Every built-in control, layout container, and `NativeConfigurator` panel reads the active theme from `NativeThemeContext` via `useNativeTheme()`.

Set `NativeThemeProvider`'s controlled `scheme` prop to `'light'`, `'dark'`, or `'auto'`; `auto` follows the system appearance reported by React Native and repaints when it changes. Partial `theme` overrides compose over the selected preset, and removing an override restores that preset's value. Omit `scheme` to inherit and extend the nearest parent provider instead. Use `createNativeTheme(overrides, base)` when a reusable custom palette needs a base other than the default light theme:

```tsx no-extract
import type { ReactElement, ReactNode } from 'react';
import { NativeThemeProvider } from '@azx-pbc/axiom-native';
import type { NativeThemeOverrides } from '@azx-pbc/axiom-native';

const brandAccent: NativeThemeOverrides = {
  color: { accent: '#0f766e' },
  radius: { chip: 8, panel: 12 },
};

export function AppTheme({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <NativeThemeProvider scheme="auto">
      <NativeThemeProvider theme={brandAccent}>{children}</NativeThemeProvider>
    </NativeThemeProvider>
  );
}
```

Keep `size.target` at `44` points or higher so touch targets remain comfortable on iOS and Android. You can also pass `theme` directly to `RenderedForm` or `LayoutTree` for localized overrides; omitting the prop inherits the outer `NativeThemeProvider`.

## 4. Override individual controls and layout containers

`@azx-pbc/axiom-native` supports the same two override maps as `@azx-pbc/axiom-web`:

- `ControlComponents` replaces the interactive input for a specific control kind (`text`, `select`, `date`, `radio`, `signature`, `media`, and others), while `Control` continues to handle the outer field wrapper, label, required indicator, description, withheld notice, and error banner.
- `LayoutComponents` wraps or replaces non-field containers (`section`, `group`, `wizard`, `step`, `records`, `record`, `summary_card`, `heading`, `callout`, `divider`, `sop_block`, `error_summary`) and receives the default rendered output as `children`.

### Custom control slot

Each custom control receives `ControlComponentProps`: `node`, `field`, `translate`, `a11y`, `theme`, `value`, `setValue`, `trySetValue`, `error`, `required`, `disabled`, `readOnly`, `mayWrite`, `options`, and `constraints`. Spread `a11y` onto your input element so `accessibilityLabel`, `accessibilityHint`, `aria-describedby`, and `aria-invalid` stay wired to the field binding:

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

Computed, masked, and non-writable stored `write_only` fields render as static read-only text and bypass custom control slots, preventing overrides from exposing an editable input for a value the session will reject. A stored `write_only` field the access answer permits the reader to write stays an editable blind-write control, with the deferral notice beside it, so a new value can be submitted without revealing the stored one; the notice clears and the typed value appears once the session writes.

### Custom layout container slot

Each layout slot receives `LayoutSlotProps`: `node`, `translate`, `level`, `children`, and `theme`. Wrap `children` in your own container to style sections without re-implementing tree traversal, row bindings, or wizard navigation, or render directly from `node` to replace display elements like `callout` or `divider`:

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

Supply overrides either via `ControlComponentsContext.Provider` and `LayoutComponentsContext.Provider`, or directly as props on `RenderedForm` or `LayoutTree`:

```tsx no-extract
<RenderedForm
  fields={compiled.fields}
  translate={translate}
  theme={brandAccent}
  components={components}
  layout={layout}
/>;
```

Omitting `components`, `layout`, or `theme` on `RenderedForm` or `LayoutTree` preserves the values inherited from outer context providers.

## 5. Wire device capabilities and offline persistence

Axiom performs no device I/O, file storage, or permission prompts. Provide native integrations through `HostActionsContext.Provider`:

- `captureMedia(fieldId, request?)`: Opens the camera or document picker, hashes the file bytes with `sha256HexOfBytes` from `@azx-pbc/axiom-runtime`, saves or queues the binary in your app's storage, and returns the `media_ref` object (or `undefined` if the user cancels). The renderer validates `accept`, `minBytes`, and `maxBytes` before committing.
- `mediaSrc(reference)`: Returns a local or signed preview URI for a captured `media_ref`. An image reference the handler answers a URI for is painted as a thumbnail whose accessible name is the file's own name, in a `media_ref[]` row and beside a single `media_ref`; a reference of any other media type, or a handler that answers `undefined`, keeps the text-only row. Omit the port and no preview is attempted.
- `capturePosition(fieldId)`: Requests location permission and returns a tagged `HostPositionResult`: `granted` with latitude, longitude and an optional accuracy, or `denied`, `unavailable`, or `timed-out`. The adapter converts the coordinates into exact decimal text. A `granted` result may also carry `capturedAt`, the instant the platform took the reading; the coordinate wire record has no member for a timestamp, so the adapter does not store it. If you need the reading time on the record, keep it in a field of your own.
- `captureSignature(fieldId, request?)`: Runs your signature flow over the current rendered field values, commits the `signature_ref` through `form.batch` with `origin: 'system'`, and returns `undefined` on success or an error message on failure.
- `scanBarcode(fieldId, request?)`: Runs your barcode scanning flow for a `barcode` field and resolves with the decoded code as a string, or `undefined` when the user cancels. The renderer commits a non-empty result through the field's normal write path, treats an empty string or `undefined` as a cancel, and shows the localized `barcodeFailed` copy while keeping manual keyboard entry editable if your callback throws or rejects. The request accepts an optional `label` so your scanning UI can name the field it scans for.

If you omit a capability from `HostActions`, its control stays read-only so users never see an action button that cannot succeed. The `barcode` control is the exception: an editable binding keeps manual keyboard entry, and omitting `scanBarcode` only hides the scan button.

Every capture request also carries an optional `signal`, typed as `HostAbortSignal`: `aborted`, plus the `addEventListener` and `removeEventListener` a host needs. At runtime it is the platform's own `AbortSignal`, the same object a native module observes; a host whose own code names React Native's wider type states that at its own boundary. Register an `'abort'` listener, check `signal?.aborted` before opening a scanner, camera, signing sheet or permission prompt, dismiss that foreground UI or release the hardware when it fires, and remove the listener on every exit. The signal aborts when the control leaves the screen (including `access: 'hidden'` and a keyed rebind) or when `handle.reset()` replaces the record. An ordinary answer never aborts it, and a host that ignores the member keeps working because the renderer still drops a late answer. A runtime that provides no `AbortController` refuses the capture and states the failure rather than opening work nothing can cancel.

### Custom capture controllers

The built-in capture controls use the controller every request carries. A custom control that runs its own capture obtains the same factory from the package root: import `createHostAbortController` from `@azx-pbc/axiom-native` and pass it straight to `useCaptureRequest`'s `createController` option. The factory answers `{ outcome: 'ready', controller }` with the platform's own `AbortController`, or `{ outcome: 'unavailable' }` when the runtime has none; in the unavailable case the hook calls the request's `onUnavailable` instead of starting work nothing can cancel. The hook aborts the controller when the binding is replaced or the control unmounts, and releases it after a normal answer, so the host is never told that a capture it completed was cancelled:

```tsx react-native
import { useState } from 'react';
import type { ReactElement } from 'react';
import { Pressable, Text } from 'react-native';
import { useCaptureRequest } from '@azx-pbc/axiom-react';
import type {
  ControlComponentProps,
  ControlComponents,
  HostAbortSignal,
} from '@azx-pbc/axiom-native';
import { createHostAbortController, useHostCopy } from '@azx-pbc/axiom-native';

declare function scanWith(signal: HostAbortSignal): Promise<string | undefined>;

function CustomScanControl(props: ControlComponentProps): ReactElement {
  const copy = useHostCopy();
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const capture = useCaptureRequest({
    // A record reset that replaces this writer, or an unmount, aborts the capture through the
    // controller the hook created.
    writer: props.field.setValue,
    retire: () => setFailure(undefined),
    createController: createHostAbortController,
  });
  const disabled = !props.mayWrite || capture.pending;
  const label = props.translate(props.field.descriptor.labelKey ?? props.field.fieldId);

  return (
    <>
      <Pressable
        {...props.a11y}
        accessibilityRole="button"
        accessibilityLabel={copy.scanBarcode(props.a11y.accessibilityLabel)}
        accessibilityState={{ disabled, busy: capture.pending }}
        aria-disabled={disabled}
        aria-busy={capture.pending}
        disabled={disabled}
        onPress={() => {
          if (!props.mayWrite) return;
          capture.start({
            invoke: (signal) => scanWith(signal),
            onStart: () => setFailure(undefined),
            onSuccess: (scanned) => {
              if (scanned === undefined || scanned === '') return;
              const result = props.trySetValue(scanned);
              if (result.outcome === 'refused') {
                setFailure(copy.barcodeFailed());
              }
            },
            onError: () => setFailure(copy.barcodeFailed()),
            onUnavailable: () => setFailure(copy.barcodeFailed()),
          });
        }}
      >
        <Text>{capture.pending ? copy.barcodeScanning() : copy.scanBarcode(label)}</Text>
      </Pressable>
      {failure === undefined ? null : (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {failure}
        </Text>
      )}
    </>
  );
}

export const components: ControlComponents = {
  barcode: CustomScanControl,
};
```

Here `scanWith(signal)` is your app's own scanner, running with the platform's `AbortSignal` and dismissing its foreground UI when the signal aborts.

### The Expo example's stand-in signer

The Expo example ships a reference signer (`examples/mobile-rn-expo/src/signer.ts`) so its signature fields are reachable with no native signing product wired in, and it says so on screen. The stand-in reads every covered target, hashes the exact values it attests, commits the record with `origin: 'system'`, and links a media reference it obtains through `captureMediaRef`: with no host recorder that reference is the demo media port's stand-in image rather than bytes a camera produced. A fixture that declares a record date signs at that date; otherwise the reference signer's usual clock applies. It demonstrates the contract rather than performing a signing ceremony; a shipped application supplies its own `captureSignature`, and the notice disappears as soon as it does.

## 6. Responsive breakpoints and container width

`@azx-pbc/axiom-native` collapses multi-column containers on narrow screens using three size classes: `compact` (below 600 dp), `medium` (600 to 839 dp), and `expanded` (840 dp and above). The breakpoints live in `NATIVE_BREAKPOINTS` (`medium: 600`, `expanded: 840`), and `sizeClassForWidth(width)` maps a width onto its class (non-finite widths are treated as `compact`).

Inside a `RenderedForm`, every section, group, and wizard step resolves the active size class and applies `effectiveColumns(node.columns, sizeClass)`: `compact` renders one full-width column, `medium` caps authored columns at two, and `expanded` keeps the authored count. This is what makes the same compiled schema work on a phone and a tablet split view without authoring two layouts.

By default the size class follows React Native's `useWindowDimensions()`. Wrap a subtree in `NativeViewportProvider` when a section lives inside a pane whose width is not the window width, such as a tablet master-detail detail pane, or pass `viewportWidth` (or an explicit `sizeClass`) to `RenderedForm` or `LayoutTree`:

```tsx no-extract
import type { ReactElement } from 'react';
import { View } from 'react-native';
import type { CompiledField } from '@azx-pbc/axiom-runtime';
import { NativeViewportProvider, RenderedForm } from '@azx-pbc/axiom-native';

function DetailPane(props: {
  readonly paneWidth: number;
  readonly fields: readonly CompiledField[];
}): ReactElement {
  // A detail pane is often narrower than the window, so supply its width explicitly
  // instead of letting the provider read the window.
  return (
    <View style={{ flex: 1, maxWidth: props.paneWidth }}>
      <NativeViewportProvider width={props.paneWidth}>
        <RenderedForm fields={props.fields} translate={(key) => key} />
      </NativeViewportProvider>
    </View>
  );
}
```

`RenderedForm` and `LayoutTree` accept optional `viewportWidth` and `sizeClass` props, and their output always paints inside a `NativeViewportProvider` so that a pane width arriving after the first paint restates the container instead of remounting the form and discarding its UI state. Passing either prop is the shortest path for a split-view host that already knows its pane width. `useNativeSizeClass()` reads the nearest provider, falling back to the window width when no provider states a width or a band.

For offline-first mobile apps backed by `expo-sqlite` or another SQLite database, see [Offline SQL device store](./offline-sql.md) for artifact and dataset storage, drafts, sealed reports, and a claim-safe submission queue, and [Offline artifacts and seven-year records](./offline-artifacts.md) for lookup provenance and long-term verification.

## 7. Subpath exports

`@azx-pbc/axiom-native` publishes three ESM entry-point families: the root, the copy catalogue, and the accessibility-projection helpers. The copy catalogue is one aggregate door plus nine explicit per-locale doors, so code that needs one language's copy imports one language rather than nine; the renderer root and the aggregate still reach all nine, because they resolve copy at runtime.

| Subpath                            | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Imports `react-native`? |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `@azx-pbc/axiom-native`            | `RenderedForm`, `LayoutTree`, `ErrorSummary`, `FormFocusProvider`, `renderNativeFormError`, `nativeDefer`, `Control`, `NativeConfigurator`, `useConfirmationStage`, `declaresAlternatives`, `createHostAbortController`, theming (`theme`, `createNativeTheme`, `NativeThemeContext`, `NativeThemeProvider`, `useNativeTheme`), override seams (`ControlComponentsContext`, `useControlComponents`, `LayoutComponentsContext`, `useLayoutComponents`), responsive viewport helpers (`NativeViewportContext`, `NativeViewportProvider`, `useNativeSizeClass`, `NATIVE_BREAKPOINTS`, `sizeClassForWidth`, `effectiveColumns`, `NativeSizeClass`), `HostActionsContext`, `useHostActions`, `isTimeslotValue`, copy, and projection | Yes                     |
| `@azx-pbc/axiom-native/copy`       | Nine-locale UI copy aggregate (`HOST_COPY_LOCALES`, `hostCopy(locale, projectTimeslot?)`, `HostCopyContext`, `LocaleContext`, `useHostCopy`, `useLocale`). It reaches all nine languages, so take it when the language is resolved at runtime.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | No                      |
| `./copy/<locale>`                  | One language's catalogue from `@azx-pbc/axiom-native` (`hostCopy(projectTimeslot?)`, plus its `HostCopy`, `HostCopyLocale`, `BufferParams` and `ExtraBufferReason` types) for `en`, `es`, `pt`, `fr`, `ar`, `de`, `it`, `ru` and `zh`. `hostCopy()` is the aggregate door's own object for that language, and the door's closure reaches one language.                                                                                                                                                                                                                                                                                                                                                                          | No                      |
| `@azx-pbc/axiom-native/projection` | Pure native accessibility, column-width, and breakpoint helpers (`toNativeProps`, `controlA11yProps`, `columnStyle`, `NATIVE_BREAKPOINTS`, `sizeClassForWidth`, `effectiveColumns`, `NativeSizeClass`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | No                      |

Use `/copy`, `/copy/<locale>` and `/projection` in Node tests or shared packages that need localized copy or accessibility props without importing `react-native`. Importing the package root, which renders a form, still carries the nine-locale aggregate; only a per-locale copy door promises a one-language Metro closure.

The root door also publishes `isTimeslotValue`, the same canonical `timeslot` guard `@azx-pbc/axiom-runtime` and `@azx-pbc/axiom-web` publish. Offer only windows it accepts: a slot whose civil date, instants, member set or range the wire would refuse is not a slot, and a custom `timeslot` control that skipped the guard would let a reader pick a value the session then rejects.

## Next steps

- [Offline SQL device store](./offline-sql.md): Implement `OfflineStore` transactions, migrations, and the `expo-sqlite` adapter.
- [Offline artifacts and seven-year records](./offline-artifacts.md): Handle digest verification and lookup provenance on device.
- [Proving your document on Hermes](./hermes-parity.md): Run your form's embedded test cases on the pinned Hermes V1 engine.
- [Host a form](./host-a-form.md): Complete reference for headless hooks (`useField`, `useFieldArray`, `useBufferedInput`, `useAsyncOptions`, and `useWizard`).
