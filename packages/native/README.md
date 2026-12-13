# @azx-pbc/axiom-native

Axiom's drop-in React Native renderer for React 19 and React Native (`>=0.78`, tested on 0.88). `<RenderedForm>` renders a compiled schema's layout tree and every built-in control in `Control`, with nine-locale copy, runtime theming (`NativeThemeProvider` and `createNativeTheme`), override seams (`ControlComponents` and `LayoutComponents`), native accessibility projection, and typed capture action ports over `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime`.

## Install

```sh
pnpm add @azx-pbc/axiom-native @azx-pbc/axiom-react @azx-pbc/axiom-runtime react@^19 react-native
```

The package is ESM-only, requires Node `>=24` for tooling, and lists `react` (`^19.0.0`), `react-native` (`>=0.78.0`), and optional `expo` (`>=53.0.0`) as peer dependencies. It targets Hermes (ES2022 `target` and `lib`) with zero `Intl`, DOM, or Node imports.

## Quickstart

Wrap your screen in `FormProvider` and pass a formatter from `useFormatMessage` to `RenderedForm`:

```tsx
import type { ReactElement } from 'react';
import { FormProvider, useFormatMessage } from '@azx-pbc/axiom-react';
import type {
  AccessEntry,
  CompiledField,
  CompiledSchema,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { HostCopyContext, RenderedForm, hostCopy } from '@azx-pbc/axiom-native';

function FormBody(props: { readonly fields: readonly CompiledField[] }): ReactElement {
  const translate = useFormatMessage('en');
  return <RenderedForm fields={props.fields} translate={translate} />;
}

export function Screen(props: {
  readonly compiled: CompiledSchema;
  readonly record: WireRecord;
  readonly access: readonly AccessEntry[];
}): ReactElement {
  const copy = hostCopy('en');
  return (
    <HostCopyContext.Provider value={copy}>
      <FormProvider
        compiled={props.compiled}
        initialValues={props.record}
        access={props.access}
        valueDisplay={copy.display}
      >
        <FormBody fields={props.compiled.fields} />
      </FormProvider>
    </HostCopyContext.Provider>
  );
}
```

## Subpath exports

- `@azx-pbc/axiom-native`: React Native components (`RenderedForm`, `LayoutTree`, `ErrorSummary`, `FormFocusProvider`, `renderNativeFormError`, `Control`, `NativeConfigurator`), focus-chain registration (`InputChainContext`, `useInputChain`), runtime theming (`theme`, `darkTheme`, `createNativeTheme`, `NativeThemeContext`, `NativeThemeProvider`, `useNativeTheme`), override contexts (`ControlComponentsContext`, `useControlComponents`, `LayoutComponentsContext`, `useLayoutComponents`), copy, device action ports, accessibility projection, `createHostAbortController`, and `isTimeslotValue`, the `timeslot` guard `@azx-pbc/axiom-runtime` publishes, re-exported so a device control judges a slot by the engine's own rule.
- `@azx-pbc/axiom-native/copy`: the nine-locale aggregate copy catalogue (`HOST_COPY_LOCALES`, `hostCopy(locale, projectTimeslot?)`, `HostCopyContext`, `LocaleContext`, `useHostCopy`, `useLocale`) without importing `react-native`. It reaches all nine languages, so take it when the screen resolves its language at runtime; the renderer's own root reaches it too, so the root is not a one-language bundle.
- One door per language (`./copy/en`, `./copy/es`, `./copy/pt`, `./copy/fr`, `./copy/ar`, `./copy/de`, `./copy/it`, `./copy/ru`, `./copy/zh`): that language's `hostCopy(projectTimeslot?)` plus its `HostCopy`, `HostCopyLocale`, `BufferParams` and `ExtraBufferReason` types, without importing `react-native`. `hostCopy()` returns the aggregate door's own object for that language, so a screen that reads both gets one sentence, and the door's Metro closure reaches one language's sentences and one catalogue engine. Only a per-locale door promises a one-language closure; the root and `./copy` do not.
- `@azx-pbc/axiom-native/projection`: Pure accessibility and column-width helpers (`toNativeProps`, `columnStyle`, `controlA11yProps`) and the responsive breakpoints (`NATIVE_BREAKPOINTS`, `NativeSizeClass`, `sizeClassForWidth`, `effectiveColumns`) without importing `react-native`.

## Extension points

- **Runtime theming**: `theme` and `darkTheme` define the light and dark color, spacing, radius, touch-target (`44pt`), typography, and weight tokens. `createNativeTheme(overrides?, base?)` returns a merged `NativeTheme` without mutating `theme` or `base`. Wrap a subtree in `NativeThemeProvider` with `scheme="light"`, `"dark"`, or `"auto"` to select a preset reactively, and pass partial `theme` overrides to compose over it; omit `scheme` to inherit the parent theme. Call `useNativeTheme()` to read active tokens in controls and custom components.
- **Control overrides**: Supply `ControlComponents` via `ControlComponentsContext.Provider` or the `components` prop on `RenderedForm` or `LayoutTree`. Custom controls replace only the input while keeping `<Control>`'s label, hint, withheld notice, and error banner intact. They receive `ControlComponentProps` (`node`, `field`, `translate`, `a11y`, `theme`, `value`, `setValue`, `trySetValue`, `error`, `required`, `disabled`, `readOnly`, `mayWrite`, `options`, `constraints`) and can call `useInputChain(field.fieldId, field.rowKey)` (or read `InputChainContext`) to register focus targets for `ErrorSummary` jumps and return-key navigation.
- **Layout container overrides**: Supply `LayoutComponents` via `LayoutComponentsContext.Provider` or the `layout` prop on `RenderedForm` or `LayoutTree` to wrap or replace any non-field container (`section`, `group`, `wizard`, `step`, `records`, `record`, `summary_card`, `heading`, `callout`, `divider`, `sop_block`, `error_summary`). Containers receive `LayoutSlotProps` (`node`, `translate`, `level`, `children`, `theme`).
- **Localized copy**: `HostCopy` includes nine languages (`en`, `es`, `pt`, `fr`, `ar`, `de`, `it`, `ru`, and `zh`) and falls back to English for unlisted locales. The aggregate `./copy` door answers for a tag; a screen that already knows its language mounts a `hostCopy()` from that language's `./copy/<locale>` door. That door's graph reaches one language, though a bundle that also renders a form reaches all nine through the root, which resolves copy at runtime. Pass `hostCopy(locale).display` to `FormProvider`'s `valueDisplay` prop to format booleans and lists. A formatter supplied there answers first wherever the renderer paints a value, and for an offered option label it answers immediately after the artifact's own translated `labelKey`, including in timeslot pickers; `HostCopy.display` answers next. A zone-aware service label therefore goes on the provider once, and the host does not need to clone `HostCopyContext` to have it honoured. A catalogue carrying a shipped unprojected `display` port (including `{ ...hostCopy('de'), ... }`) supplied through an explicit `HostCopyContext.Provider` follows `FormProvider`'s `projectTimeslot` clock while keeping host overrides, while a custom `display` function or a catalogue already bound to a clock stays as written.
- **Addresses**: the built-in `address` control and `HostCopy.display` both treat `postalCode` as optional, matching the wire shape `{ line1, line2?, city, region?, postalCode?, country }`. An address with no postal code commits a record without the key, and the postal code input is never marked required even when the enclosing field is; a country that issues no postal code therefore does not block the form.
- **Device actions**: `HostActions` provides native capabilities your app owns: `captureSignature`, `captureMedia`, `mediaSrc`, `capturePosition`, and `scanBarcode`. Capture requests (`MediaCaptureRequest`, `SignatureCaptureRequest`, `BarcodeScanRequest`, `PositionCaptureRequest`) forward `label` and, inside repeating records, `rowKey`. If a callback is omitted, the corresponding control displays the stored value as read-only. An editable `barcode` binding keeps manual text entry and omits only the scan button when `scanBarcode` is absent.
- **Cancelling a capture**: every capture request also carries an optional `signal`, typed as the structural `HostAbortSignal`; at runtime it is React Native's own `AbortSignal`. Register an `'abort'` listener, check `signal?.aborted` before opening a scanner, camera, signing sheet or permission prompt, dismiss the foreground UI or release the hardware when it fires, and remove the listener on every exit. The signal aborts when the control leaves the screen or when the record resets; a normal answer never aborts it. A host that ignores the member keeps working, because the renderer still drops a late answer. A runtime without `AbortController` refuses the capture with a stated failure instead of opening work nothing can cancel. A custom control obtains the same controller from the package root: `createHostAbortController()` answers `{ outcome: 'ready', controller }` with the platform's own `AbortController`, or `{ outcome: 'unavailable' }` on a runtime that has none; pass it directly to `useCaptureRequest`'s `createController` option, as the built-in capture controls do.
- **Responsive breakpoints**: `NATIVE_BREAKPOINTS` (`medium: 600`, `expanded: 840`) splits widths into `compact`, `medium`, and `expanded` size classes (`sizeClassForWidth`, `NativeSizeClass`). `RenderedForm` and `LayoutTree` collapse authored multi-column sections to one column on `compact` and cap them at two on `medium` (`effectiveColumns`). Wrap a pane in `NativeViewportProvider` or pass `viewportWidth`/`sizeClass` when a form's container width differs from the window, such as a tablet split-view detail pane; `useNativeSizeClass()` reads the resolved class.
- **Confirmation flow**: `NativeConfigurator` and `useConfirmationStage` render the inline confirmation step when a schema uses conditional option availability or rule suggestions.

## What your app owns

`@azx-pbc/axiom-native` renders forms and maps accessibility props. Your application owns artifact and dataset storage, draft persistence, submission queues, authentication, file upload and media storage, signature ceremonies, and location permissions.

## Links

- [Documentation home](https://azx-pbc-oss.github.io/axiom/)
- [React Native integration guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/react-native.md)
- [`@azx-pbc/axiom-react`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/react/README.md): headless React 19 hooks
- [Expo / React Native example app](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/mobile-rn-expo)
