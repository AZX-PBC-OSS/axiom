# The reference theme

The React package is headless: `renderLayout` returns a tree, and this adapter paints it. The
theme is the second half of that contract: a token sheet, a component sheet and one small typed
call, so an adopter can have a presentable form with **no design system of their own**, and can
replace any of it without touching the renderer.

Nothing in `@azx-pbc/axiom-react` imports these files. A host opts in:

```js
import '@azx-pbc/axiom-web/tokens.css'; // tokens only
import '@azx-pbc/axiom-web/styles.css'; // the .ax-* component rules
import { applyTheme } from '@azx-pbc/axiom-web';

applyTheme(document.documentElement, { scheme: 'auto', density: 'comfortable' });
```

`tokens.css` declares custom properties and no component rules. `styles.css` styles the `.ax-*`
hooks; every colour, space, radius and type size it uses is read from a token, and the few
literals it does carry are lengths the token scale does not name (a 1px hairline).
A host with its own design system can import neither sheet and still keep every class hook and
state attribute.

## The system

One flat, editorial surface:

- **Rounded by tokens.** `--ax-radius-sm` (4px) rounds a control, `--ax-radius-md` (8px) a card
  or popover, `--ax-radius-lg` (12px) a dialog, and `--ax-radius-full` (9999px) a pill, a switch
  or a circle. `--ax-radius-xs` (2px) is a tick or a small focus chip; `--ax-radius-0` is a flush
  join such as a compound control's inner seam. A host restates any of them through the token map.
- **No shadows.** A 1px hairline plus a background step is the only elevation.
- **One stack, two weights.** Body 13px/1.45, a control's answer 16px, labels 11px uppercase at
  0.06em in secondary ink, section titles 15px/600, the page title 24px/600. Weights: 400 and 600.
- **The 4px scale.** `4 / 8 / 12 / 16 / 24 / 32 / 48 / 64`. Density moves the scale one step;
  a row is 36px, a form control 40px, a touch target 44px, editor chrome 32px.
- **Neutral roles plus a status set.** Canvas, two surface steps, hairline, text and secondary
  text; a distinct green, amber, danger and information role, each with a soft fill. Information
  tracks the accent by design, except under a brand that would read as success (see below), when
  the sheet's own information hue stays in force. `--ax-border` is the one darker boundary, because
  WCAG 1.4.11 asks an input's edge to reach 3:1.
- **One accent, restated through a call.** A host rebrands with `applyBrandAccent`, which writes
  the accent role as scoped overrides and refuses a pair below the AA threshold with the
  measured ratio. The brand follows into `--ax-info` unless it sits in the same hue family as
  `--ax-ok`, where information keeps the sheet's distinct hue instead; success keeps its own
  semantic green either way. Type is fixed by design: density re-scales spacing only, never type.
- **Focus.** A focus ring whose width is `--ax-focus-ring-width` and whose offset is
  `--ax-focus-ring-offset`, 2px each by default. The ring follows `--ax-focus-ring`, which
  defaults to the accent, so a brand restates it with the accent role.

## Axes

| Axis    | Attribute         | Values                   | Default                                                 |
| ------- | ----------------- | ------------------------ | ------------------------------------------------------- |
| Scheme  | `data-ax-scheme`  | `light`, `dark`, `auto`  | `auto` when `applyTheme` runs; the sheet alone is light |
| Density | `data-ax-density` | `comfortable`, `compact` | `comfortable`                                           |

`applyTheme` writes the attributes on the element it is given (or on
`document.documentElement`), mirrors the density onto `data-density`, and answers a tagged
result: `{ kind: 'applied' }`, `{ kind: 'skipped' }` when there is no root and no document (a
server render), or `{ kind: 'refused', token, reason }` for an override map it rejected. It
writes nothing inline unless the call asks it to, so a host's own inline token and a brand
`applyBrandAccent` wrote both survive it. Shape and focus-ring geometry are tokens rather than
options: a host restates them through the same validated map.

The scheme default has a consequence for hosts that own the palette. `auto` writes
`data-ax-scheme="auto"`, which the sheet maps to `color-scheme: light dark` and pairs with the
dark token values under `prefers-color-scheme: dark`. A host applying a token-only light
palette, or a density-only override on a light host, passes `scheme: 'light'` explicitly: with
the default, native user-agent controls (scrollbars, inputs, selects, checkboxes, date pickers)
can paint dark inside a light-token theme on a dark-mode device. `<ThemeScope>` differs: with
its `scheme` prop omitted it writes no attribute, so the subtree inherits the enclosing scheme
rather than switching to `auto`.

Call `clearTheme(root?)` to unwind what `applyTheme` and `applyBrandAccent` wrote on `root` (or on
`document.documentElement` when omitted). Teardown is ownership-aware and idempotent: every axis
attribute, controlled token override, and brand accent role returns to what stood there before
Axiom wrote it (or is removed when none stood there), while any value the host wrote after
`applyTheme` or `applyBrandAccent` is preserved untouched. `style.cssText` is never overwritten,
and passing `null`, an element Axiom never wrote to, or calling during SSR with no `document` is
a safe no-op.

The accent is an explicit option owned by a second call:

```ts
import { applyBrandAccent } from '@azx-pbc/axiom-web';

const panel = document.querySelector<HTMLElement>('[data-acme-form]');
if (panel !== null) {
  const result = applyBrandAccent(panel, {
    accent: '#1f46cc',
    accentHover: '#1a3aa8',
    accentSoft: '#eef2ff',
    accentContrast: '#1b2f6e',
    onAccent: '#ffffff',
  });
  if (result.kind === 'refused') {
    console.warn(result.reason);
  }
}
```

The brand is scoped overrides on the element it is given, so two forms on one page can carry
two brands and a later `applyTheme` leaves them alone. Information follows the one accent, so a
notice is never painted in a second, unbranded accent. That rule stops at a brand whose hue is
the success green's own family (within 45 degrees on the colour wheel): there the brand leaves
`--ax-info` and `--ax-info-soft` to the sheet, whose information hue is distinct from `--ax-ok`
and clears AA on the surface and on its soft fill. A green corporate brand therefore restyles the
accent without making information and success the same colour. Success is never restated by a
brand. A pair below the AA minimum refuses the whole brand and writes nothing; the reason
names the failing pair and the ratio it measured, for example `Brand accent refused: #777777
on #ffffff measures 4.48:1, below the 4.5:1 AA minimum for accent text on the surface.`

Because the brand is measured against the live `--ax-surface`, a host that restates a surface
and a brand applies the surface first: `applyTheme(root, { scheme, tokens })`, then
`applyBrandAccent(root, brand)`. The other order measures the new accent against the old
surface.

## Controlled token overrides

Pass `tokens` (a partial map of active `--ax-*` tokens) to override palette or layout tokens on a
target element. Every entry is validated before any write; an unknown key or an invalid value
refuses the map atomically with no DOM changes and returns the failing token and reason.

```ts
const result = applyTheme(panel, {
  scheme: 'dark',
  tokens: { '--ax-surface': '#101014', '--ax-space-3': '0.875rem' },
});
if (result.kind === 'refused') console.warn(result.token, result.reason);
// Removing a key (or passing `{}`) restores the prior inline value.
applyTheme(panel, { scheme: 'dark', tokens: {} });
```

A token-only light palette states its scheme for the same reason: `applyTheme(panel, { scheme:
'light', tokens })` keeps native user-agent controls light on dark-mode devices, where the
`auto` default would paint them dark inside the light-token theme.

Use `ThemeScope` for the declarative React equivalent. It sets attributes and validated custom
properties on its wrapper element without touching `document.documentElement`:

```tsx
<ThemeScope scheme="auto" density="compact" tokens={{ '--ax-surface': '#101014' }}>
  <RenderedForm … />
</ThemeScope>
```

`applyTheme` and `ThemeScope` validate grammar only. A map is refused for an unknown name or a
value that does not match its token's grammar (a colour, a length, a unitless number, a duration,
an easing, a font stack); it is never refused for how the colours look together. A value may also
be a reference to one of your own custom properties, `var(--ui-primary)` or
`var(--ui-radius, 0.5rem)`: the reference names one non-empty custom property and may carry a
fallback that satisfies the token's literal grammar, and it is refused for nesting, declaration
delimiters, unbalanced parentheses, invalid fallbacks, or a loop through the token or the sheet's
font alias. WCAG AA contrast is a separate boundary owned by `applyBrandAccent`, which measures
the brand pairs before it writes, and by `tokens.css` itself, whose shipped pairings are the
tested contract. A host that pairs a surface with a low-contrast ink through the token map gets
exactly what it asked for.

Token maps are validated during render; if any entry is invalid, no token overrides are written
and the refusal is reported to the optional `onRefused` callback inside `useEffect`. Removing a
token from the prop removes it from the wrapper's inline style on the next commit.

## Tokens

Every name below is the contract. Colour is one axis and density is another: a scheme changes
colour only, and a density changes spacing only. The third table lists the tokens whose value is
the same under every scheme and every density.

### Colour axis

The light column applies to `:root`, `[data-ax-scheme="light"]`, and `[data-ax-scheme="auto"]`
(so a light subtree inside a dark page stays light). The dark column applies to
`[data-ax-scheme="dark"]` and the dark media branch of `auto`.

| Token                  | Light                 | Dark               | Role                                                |
| ---------------------- | --------------------- | ------------------ | --------------------------------------------------- |
| `--ax-bg`              | `#f7f7f8`             | `#0f0f11`          | Page canvas                                         |
| `--ax-surface`         | `#ffffff`             | `#161618`          | The form area, controls                             |
| `--ax-surface-2`       | `#f2f2f4`             | `#1d1d20`          | A background step: wells, read-only values          |
| `--ax-surface-3`       | `#f2f2f4`             | `#1d1d20`          | The same step; there is no third neutral            |
| `--ax-fg`              | `#111113`             | `#f4f4f5`          | Body text                                           |
| `--ax-fg-muted`        | `#6c6c74`             | `#a1a1aa`          | Labels, hints, secondary text                       |
| `--ax-fg-subtle`       | `#6c6c74`             | `#a1a1aa`          | Disabled text; the same secondary role              |
| `--ax-fg-on-accent`    | `#ffffff`             | `#0b1020`          | Text on a filled accent                             |
| `--ax-border`          | `#767680`             | `#8b8b93`          | A control's edge (3:1)                              |
| `--ax-border-strong`   | `#111113`             | `#f4f4f5`          | Hover and the strongest rule                        |
| `--ax-divider`         | `#e4e4e7`             | `#2a2a2e`          | Section and row hairlines                           |
| `--ax-accent`          | `#2b5cff`             | `#6d8bff`          | The one accent                                      |
| `--ax-accent-hover`    | `#1f46cc`             | `#8ca4ff`          | Accent hover                                        |
| `--ax-accent-soft`     | `#eef2ff`             | `#1a2240`          | Accent-tinted fill                                  |
| `--ax-accent-contrast` | `#1b3575`             | `#cfe0ff`          | Accent text on `--ax-accent-soft`                   |
| `--ax-ok`              | `#157347`             | `#4ade80`          | Success: a distinct semantic green                  |
| `--ax-ok-soft`         | `#eaf7f0`             | `#12291c`          | Success fill                                        |
| `--ax-warn`            | `#8a4b00`             | `#f5b841`          | A warning's ink                                     |
| `--ax-warn-soft`       | `#fff4e5`             | `#2b2110`          | Warning fill                                        |
| `--ax-danger`          | `#b42318`             | `#ff8a80`          | The one danger                                      |
| `--ax-danger-soft`     | `#fdf1f0`             | `#2b1715`          | Danger fill                                         |
| `--ax-info`            | `#2b5cff`             | `#6d8bff`          | The accent, or the sheet hue under a green brand    |
| `--ax-info-soft`       | `#eef2ff`             | `#1a2240`          | Information fill, kept with the hue above           |
| `--ax-focus-ring`      | `#2b5cff`             | `#6d8bff`          | Focus outline (≥3:1 on every surface)               |
| `--ax-overlay-scrim`   | `rgb(17 17 19 / 0.5)` | `rgb(0 0 0 / 0.6)` | The scrim behind a dialog; the one translucent fill |
| `--ax-dialog-surface`  | `#ffffff`             | `#161618`          | A dialog's surface                                  |

### Density axis

Spacing is the only thing a density changes. Compact moves every step from `--ax-space-4` down
one step of the scale; `--ax-space-1` to `--ax-space-3` keep their value. The four heights are
fixed, so a compact form on a touch device keeps its 44px target.

| Token          | Comfortable | Compact |
| -------------- | ----------- | ------- |
| `--ax-space-0` | `0px`       | `0px`   |
| `--ax-space-1` | `4px`       | `4px`   |
| `--ax-space-2` | `8px`       | `8px`   |
| `--ax-space-3` | `12px`      | `12px`  |
| `--ax-space-4` | `16px`      | `12px`  |
| `--ax-space-5` | `24px`      | `16px`  |
| `--ax-space-6` | `32px`      | `24px`  |
| `--ax-space-7` | `48px`      | `32px`  |
| `--ax-space-8` | `64px`      | `48px`  |

### Fixed tokens

| Token                        | Value                        | Role                                       |
| ---------------------------- | ---------------------------- | ------------------------------------------ |
| `--ax-radius-0`              | `0px`                        | A flush join, never a visible corner       |
| `--ax-radius-xs`             | `2px`                        | A tick or a small focus chip               |
| `--ax-radius-sm`             | `4px`                        | A control, a button, an option row         |
| `--ax-radius-md`             | `8px`                        | A card, a callout, a popover, a summary    |
| `--ax-radius-lg`             | `12px`                       | A dialog                                   |
| `--ax-radius-full`           | `9999px`                     | A radio, a switch, a pill, a circle        |
| `--ax-focus-ring-width`      | `2px`                        | The focus ring's thickness                 |
| `--ax-focus-ring-offset`     | `2px`                        | The focus ring's distance from the edge    |
| `--ax-measure`               | `46rem`                      | The reading column                         |
| `--ax-width-fill`            | `72rem`                      | The widest `fill` column                   |
| `--ax-width-narrow`          | `390px`                      | The phone column                           |
| `--ax-dialog-width`          | `32rem`                      | A dialog's maximum width                   |
| `--ax-font-sans`             | one UI stack                 | No webfont request                         |
| `--ax-font-mono`             | the same stack               | One stack; tabular figures do the aligning |
| `--ax-text-xs`               | `11px`                       | The generic scale's smallest size          |
| `--ax-text-sm`               | `12px`                       | The generic scale's small size             |
| `--ax-text-base`             | `13px`                       | The generic scale's base size              |
| `--ax-text-lg`               | `15px`                       | The generic scale's large size             |
| `--ax-text-xl`               | `24px`                       | The generic scale's title size             |
| `--ax-text-2xl`              | `24px`                       | The same title size under a second name    |
| `--ax-text-label`            | `11px`                       | Uppercase labels                           |
| `--ax-text-hint`             | `12px`                       | Help text                                  |
| `--ax-text-error`            | `12px`                       | Inline failures                            |
| `--ax-text-body`             | `13px`                       | Body and prose                             |
| `--ax-text-control`          | `16px`                       | The answer a respondent types              |
| `--ax-text-question`         | `16px`                       | The form's own question text               |
| `--ax-text-group`            | `13px`                       | A group heading                            |
| `--ax-text-section`          | `15px`                       | A section heading                          |
| `--ax-text-page`             | `24px`                       | The page title                             |
| `--ax-leading-body`          | `1.45`                       | One body leading                           |
| `--ax-leading-tight`         | `1.25`                       | Labels and headings                        |
| `--ax-letter-label`          | `0.06em`                     | The uppercase tracking                     |
| `--ax-weight-regular`        | `400`                        | Body and controls                          |
| `--ax-weight-medium`         | `600`                        | Actions, labels, headings                  |
| `--ax-weight-semibold`       | `600`                        | The same weight                            |
| `--ax-weight-bold`           | `700`                        | A blocked checkpoint's marker              |
| `--ax-row-height`            | `36px`                       | A row in a list                            |
| `--ax-control-height`        | `40px`                       | A form control                             |
| `--ax-touch-height`          | `44px`                       | A button or row a finger must hit          |
| `--ax-chrome-height`         | `32px`                       | Editor chrome: tabs, stepper, actions      |
| `--ax-control-mark`          | `18px`                       | A checkbox, radio or switch mark           |
| `--ax-control-switch-inline` | `36px`                       | A switch track's width                     |
| `--ax-control-switch-block`  | `20px`                       | A switch track's height                    |
| `--ax-control-switch-thumb`  | `18px`                       | A switch thumb                             |
| `--ax-checkpoint-size`       | `28px`                       | A checkpoint circle's diameter             |
| `--ax-duration-fast`         | `120ms`                      | Hover, focus                               |
| `--ax-duration-base`         | `200ms`                      | Disclosure                                 |
| `--ax-ease`                  | `cubic-bezier(0.2, 0, 0, 1)` | One easing curve                           |

## Class hooks

The adapter adds these and never renames an existing one. Every name below is emitted. Where the
sheet has no rule of its own, the hook is still stable and a host may style it.

| Class                        | Painted on                                                                                         | State / notes                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `.ax-form`                   | The render-tree root `<div data-render-tree>`                                                      | Theming scope                                                                                                    |
| `.ax-section`                | A layout `section` (`<section>` or `<div>` when untitled)                                          | A flat block separated by a hairline                                                                             |
| `.ax-group`                  | A layout `group`                                                                                   | Same element shape as a section                                                                                  |
| `.ax-grid`                   | The section/step body grid                                                                         | Inline `grid-template-columns` keeps the authored count above 34 rem; below it the sheet collapses to one column |
| `.ax-field`                  | One control wrapper (`data-control`, `data-binding`)                                               | `data-invalid`, `data-required`, `data-readonly`, `data-deferred`                                                |
| `.ax-label`                  | The control's `<label>` or a group's `<legend>`                                                    | 11px uppercase secondary ink                                                                                     |
| `.ax-required`               | The required marker beside a standalone boolean's label                                            | `aria-hidden`; the control carries `aria-required`                                                               |
| `.ax-hint`                   | A declared description, a deferred note, an option status                                          | —                                                                                                                |
| `.ax-error`                  | Each visible failure paragraph, a buffer refusal, an option failure                                | `role="alert"` where it appears live                                                                             |
| `.ax-control`                | Every `input`, `select`, `textarea`, `output`                                                      | 40px, `--ax-radius-sm`, `aria-invalid`, `aria-busy`, `readonly`, `disabled`                                      |
| `.ax-control--<kind>`        | Same element; `<kind>` is the declared control (`text`, `money`, `select`, `signature_capture`, …) | Lets a host size one affordance                                                                                  |
| `.ax-checklist`              | A multi-pick fieldset (`legend` visible; the group names itself)                                   | One checkbox per option, each a 44 px target                                                                     |
| `.ax-check`                  | One checkbox row in `.ax-checklist`                                                                | Wraps the input and its label text                                                                               |
| `.ax-choice`                 | One boolean or radio row: the mark beside its label                                                | A 44 px row                                                                                                      |
| `.ax-radio-group`            | A radio group or rating `<fieldset>`                                                               | The group is the summary link's landing point                                                                    |
| `.ax-rating`                 | The same `<fieldset>` when the declared control is `rating`                                        | The stops are radios, each label carrying a star                                                                 |
| `.ax-rating-star`            | The decorative star beside a rating stop                                                           | `aria-hidden`; one per stop                                                                                      |
| `.ax-choice-list`            | A field painted as a choice list: the `<fieldset>` around the listbox                              | `aria-disabled` on the group when the field is disabled                                                          |
| `.ax-option`                 | One entry in the listbox (`role="option"`)                                                         | `data-option-state`, `aria-selected`, `aria-disabled` on an unavailable entry, `aria-describedby` with a reason  |
| `.ax-option-label`           | The entry's label                                                                                  | The entry's accessible name; a deprecated code appends the copy's suffix                                         |
| `.ax-option-reason`          | The sentence beside an unavailable or undetermined entry                                           | Secondary ink at hint size; the description `aria-describedby` names                                             |
| `data-option-state`          | An `.ax-option`                                                                                    | `unavailable` or `undetermined`; an available entry carries no attribute                                         |
| `.ax-stepper`                | A whole-number entry: the input between its step buttons                                           | One shared border, one focus ring                                                                                |
| `.ax-stepper__button`        | Either step button                                                                                 | At the control height, separated by one hairline                                                                 |
| `.ax-slider`                 | A slider control's root                                                                            | The value, the bounds and the declared marks are text                                                            |
| `.ax-slider-head`            | The value-and-bounds row above the track                                                           | —                                                                                                                |
| `.ax-slider-value`           | The current value                                                                                  | Tabular figures                                                                                                  |
| `.ax-slider-bounds`          | The declared ends                                                                                  | Secondary ink                                                                                                    |
| `.ax-slider-ticks`           | The declared marks row                                                                             | `aria-hidden`; the input keeps the accessible name                                                               |
| `.ax-slider-tick`            | One declared mark                                                                                  | —                                                                                                                |
| `.ax-money`                  | A money entry: the currency prefix attached to the input                                           | —                                                                                                                |
| `.ax-money-prefix`           | The stated currency                                                                                | Secondary ink on the quiet surface                                                                               |
| `.ax-quantity`               | A quantity entry: the amount beside its unit picker                                                | The step buttons, the amount and the unit picker in one row                                                      |
| `.ax-quantity-step`          | A quantity stepper button                                                                          | A step button, labelled by the copy                                                                              |
| `.ax-control-suffix`         | The unit shown beside a buffered amount                                                            | The percent sign beside the entry                                                                                |
| `.ax-duration`               | A duration entry: the amount beside its unit                                                       | —                                                                                                                |
| `.ax-duration-unit`          | The declared unit                                                                                  | Secondary ink on the quiet surface                                                                               |
| `.ax-datetime`               | A local date-time entry                                                                            | —                                                                                                                |
| `.ax-date-field`             | A date entry: the input beside its toggle                                                          | Owns the popover                                                                                                 |
| `.ax-date-row`               | The input-and-toggle row                                                                           | —                                                                                                                |
| `.ax-date-toggle`            | The button that opens the calendar                                                                 | —                                                                                                                |
| `.ax-date-popover`           | The calendar popover                                                                               | A non-modal dialog; Escape closes it and returns focus                                                           |
| `.ax-time`                   | A clock-time entry                                                                                 | —                                                                                                                |
| `.ax-time-segments`          | The hour/minute segments                                                                           | Tabular figures                                                                                                  |
| `.ax-time-period`            | The AM/PM half                                                                                     | —                                                                                                                |
| `.ax-address`                | An address `<fieldset>`                                                                            | Two columns where there is room, one below the grid breakpoint                                                   |
| `.ax-address-member`         | One address member                                                                                 | —                                                                                                                |
| `.ax-address-member--wide`   | A member that spans the row                                                                        | —                                                                                                                |
| `.ax-location`               | A coordinate `<fieldset>`                                                                          | Capture row plus two manual entries                                                                              |
| `.ax-location-capture`       | The capture button row                                                                             | —                                                                                                                |
| `.ax-location-manual`        | The latitude/longitude pair                                                                        | Same two-column rhythm as an address                                                                             |
| `.ax-location-member`        | One manual member                                                                                  | —                                                                                                                |
| `.ax-position-status`        | The capture outcome line                                                                           | Hidden when empty                                                                                                |
| `.ax-position-summary`       | The captured reading as a definition list                                                          | Tabular figures                                                                                                  |
| `.ax-media`                  | A media value: the thumbnail beside its body                                                       | —                                                                                                                |
| `.ax-media-thumb`            | The preview image                                                                                  | —                                                                                                                |
| `.ax-media-thumb--glyph`     | The neutral glyph when no preview resolves                                                         | —                                                                                                                |
| `.ax-media-glyph`            | The glyph itself                                                                                   | `aria-hidden`                                                                                                    |
| `.ax-media-type`             | The friendly media type                                                                            | —                                                                                                                |
| `.ax-media-audio`            | The inline player for an audio value                                                               | None                                                                                                             |
| `.ax-media-link`             | The alternate link a recording the browser cannot decode offers                                    | Underlined                                                                                                       |
| `.ax-media-body`             | The lines and actions beside the thumbnail                                                         | —                                                                                                                |
| `.ax-media-line`             | One media line                                                                                     | Monospace, tabular                                                                                               |
| `.ax-media-list`             | A list of media values                                                                             | —                                                                                                                |
| `.ax-media-item`             | One media value and its actions                                                                    | —                                                                                                                |
| `.ax-schedule`               | A timeslot picker: the month grid beside the day column                                            | —                                                                                                                |
| `.ax-schedule-calendar`      | The month grid                                                                                     | —                                                                                                                |
| `.ax-schedule-day`           | The selected day's chronological slot column                                                       | —                                                                                                                |
| `.ax-schedule-day-title`     | The day column's heading                                                                           | Plain heading; the separate status line states loading and empty answers                                         |
| `.ax-schedule-slots`         | The stacked slot list                                                                              | —                                                                                                                |
| `.ax-schedule-slot`          | One bookable slot                                                                                  | `data-selected`, `data-active`                                                                                   |
| `.ax-schedule-slot-time`     | The slot's time                                                                                    | Tabular figures                                                                                                  |
| `.ax-schedule-slot-duration` | The slot's duration                                                                                | Secondary ink                                                                                                    |
| `.ax-schedule-error`         | The loader failure                                                                                 | Danger ink on the danger fill                                                                                    |
| `.ax-capture`                | A media capture `<fieldset>`                                                                       | Touch targets throughout; state is stated in words                                                               |
| `.ax-capture__legend`        | The capture group's legend                                                                         | —                                                                                                                |
| `.ax-capture__sources`       | The live-source list                                                                               | —                                                                                                                |
| `.ax-capture__source`        | One live source                                                                                    | —                                                                                                                |
| `.ax-capture__required`      | The required note inside a capture group                                                           | The visible "(required)" text inside the legend                                                                  |
| `.ax-capture__live-wrap`     | The live preview wrapper                                                                           | Wraps the live preview and its actions                                                                           |
| `.ax-capture__live`          | The live preview                                                                                   | —                                                                                                                |
| `.ax-capture__file`          | The file fallback                                                                                  | —                                                                                                                |
| `.ax-capture__file-input`    | The file input                                                                                     | —                                                                                                                |
| `.ax-capture__preview`       | The captured preview                                                                               | —                                                                                                                |
| `.ax-capture__open`          | The link that opens a capture                                                                      | —                                                                                                                |
| `.ax-capture__timer`         | The recording timer                                                                                | Tabular figures                                                                                                  |
| `.ax-capture__status`        | A capture status line                                                                              | `role="status"` where it appears live                                                                            |
| `.ax-capture__file-line`     | One captured file's line                                                                           | —                                                                                                                |
| `.ax-capture__refusal`       | A capture refusal                                                                                  | `role="alert"`                                                                                                   |
| `.ax-capture__error`         | A capture failure                                                                                  | `role="alert"`                                                                                                   |
| `.ax-capture__recording`     | The recording row                                                                                  | The live preview, timer and status while recording                                                               |
| `.ax-capture__review`        | The review row                                                                                     | The captured preview and the file line                                                                           |
| `.ax-capture__actions`       | The capture action row                                                                             | The action row under a capture                                                                                   |
| `.ax-signature`              | A signature capture `<fieldset>`                                                                   | —                                                                                                                |
| `.ax-signature__legend`      | The signature group's legend                                                                       | —                                                                                                                |
| `.ax-signature__modes`       | The draw/type/upload mode choice                                                                   | —                                                                                                                |
| `.ax-signature__pad`         | The drawing pad                                                                                    | Touch drawing, no scroll takeover                                                                                |
| `.ax-signature__field`       | The typed-name or upload field                                                                     | —                                                                                                                |
| `.ax-signature__typed`       | The typed-name input                                                                               | —                                                                                                                |
| `.ax-signature__upload`      | The upload input                                                                                   | —                                                                                                                |
| `.ax-signature__actions`     | The signature action row                                                                           | —                                                                                                                |
| `.ax-rows`                   | A repeating record's `<ul data-rows>`                                                              | Named by the record's label                                                                                      |
| `.ax-row`                    | Each `<li data-row="<key>">`                                                                       | A hairline row, not a card                                                                                       |
| `.ax-row-key`                | The visible natural key inside a row                                                               | `aria-hidden`; the group's name already states it                                                                |
| `.ax-actions`                | The add/remove row bar, the signature capture bar                                                  | A host may reuse it for its submit bar                                                                           |
| `.ax-button`                 | A media or capture action                                                                          | At the touch target                                                                                              |
| `.ax-button--secondary`      | The action that adds                                                                               | Secondary ink                                                                                                    |
| `.ax-button--danger`         | The action that destroys                                                                           | Quiet danger                                                                                                     |
| `.ax-summary`                | The error summary (`data-error-summary`, `role="alert"`)                                           | Receives focus after a refused submit                                                                            |
| `.ax-summary-title`          | The quiet heading above the painted failures                                                       | —                                                                                                                |
| `.ax-summary-item`           | Each `<li>` in the error summary                                                                   | Holds the link to the control it names                                                                           |
| `.ax-wizard`                 | The wizard root (`data-wizard`)                                                                    | Holds the step nav and the current step                                                                          |
| `.ax-checkpoints`            | The step navigation                                                                                | One numbered circle per step                                                                                     |
| `.ax-checkpoints__list`      | The checkpoint row                                                                                 | —                                                                                                                |
| `.ax-checkpoint`             | One checkpoint                                                                                     | Joined to the next by a hairline                                                                                 |
| `.ax-checkpoint__item`       | The checkpoint itself (button or text)                                                             | `aria-current="step"` on the current page                                                                        |
| `.ax-checkpoint__marker`     | The numbered circle                                                                                | Glyph plus text carry every state, never colour alone                                                            |
| `.ax-checkpoint__label`      | The step title beneath the circle                                                                  | Ellipsised past ten characters                                                                                   |
| `.ax-checkpoint__count`      | The visible blocked count                                                                          | Danger ink beside the warning glyph                                                                              |
| `.ax-step`                   | The current step `<section data-step>`                                                             | Heading is focusable after a step change                                                                         |
| `.ax-readout`                | A summary card (`data-summary`)                                                                    | Flat rows of computed evidence                                                                                   |
| `.ax-rank`                   | An ordered list control's root                                                                     | A ranking is order, so it is a list, not a multi-select                                                          |
| `.ax-rank-list`              | The current order                                                                                  | One `<li>` per stored value                                                                                      |
| `.ax-rank-item`              | One ranked value                                                                                   | Holds the value and its move/remove actions                                                                      |
| `.ax-rank-label`             | The value's label inside a rank item                                                               | —                                                                                                                |
| `.ax-callout`                | A layout callout `<aside role="note">`                                                             | `data-tone`: `info`, `warning`, `danger`, `success`                                                              |
| `.ax-sop`                    | A standard-operating-procedure `<section>`                                                         | —                                                                                                                |
| `.ax-visually-hidden`        | Text for assistive technology only                                                                 | Not `display: none`                                                                                              |
| `.axiom-grid-item`           | Legacy name on each grid cell                                                                      | Sets `min-inline-size: 0`                                                                                        |
| `.axiom-visually-hidden`     | Legacy name alongside `.ax-visually-hidden`                                                        | Clipped by the rule on `.ax-visually-hidden`                                                                     |

### Known collision: the combobox popup

The filtering combobox paints its popup as `ul.ax-rank-list` with `role="listbox"`. That name
is borrowed, not owned: a rule that styles `.ax-rank-list` to look like a ranked order also
restyles every combobox dropdown. Scope the popup through its `role="listbox"` context or its
`aria-label` so a rule meant for a ranked order reaches only the order.

### Reserved hooks: the dialog

No markup emits these three names yet. The rules in `base.css` paint them from the dialog tokens
above, so the dialog a host opens keeps the theme from its first paint.

| Hook               | Will be painted on        | Notes                                      |
| ------------------ | ------------------------- | ------------------------------------------ |
| `.ax-overlay`      | The scrim behind a dialog | `--ax-overlay-scrim`; centres the dialog   |
| `.ax-dialog`       | The dialog itself         | `--ax-dialog-surface`, `--ax-dialog-width` |
| `.ax-dialog-title` | The dialog's title        | Section-size semibold                      |

### State attributes

| Attribute       | On                                                      | Meaning                                                                                            |
| --------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `data-invalid`  | `.ax-field`                                             | The binding has a failure the display rule reveals; the control also carries `aria-invalid="true"` |
| `data-required` | `.ax-field`                                             | The binding is required; the control also carries `aria-required="true"`                           |
| `data-readonly` | `.ax-field` and the read-only `<output>`                | A writer owns the value, access withholds it, or the access answer is `read_only`                  |
| `data-withheld` | The visually hidden sentence inside a masked `<output>` | The value exists and this device may not read it                                                   |
| `data-density`  | The theme root, mirrored from `data-ax-density`         | `comfortable` or `compact`; a host may mirror it onto a panel                                      |

## Reduced motion

`base.css` honours `prefers-reduced-motion: reduce`. Inside `.ax-form`, every element and
pseudo-element takes a `0.01ms` animation and transition duration, one animation iteration, and
`scroll-behavior: auto`. The declared durations and the easing curve stay in place for a reader
who has not asked for less motion; a host that overrides `--ax-duration-fast` or `--ax-duration-base`
still gets the shortened value under the query.

## Forced colours

`base.css` honours `forced-colors: active`. The platform palette replaces the token palette:
decorative layers are dropped, focus takes the `Highlight` outline, and an invalid field keeps its
failure sentence while its label gains an underline.

- Focus rings become a 3px `Highlight` outline with a 2px offset; an option's ring is inset by
  2px, and the error summary's focus ring is `Highlight` at 3px.
- A control's border is `ButtonText`. An invalid control takes a 2px `Mark` border, and its label
  takes `Mark` ink plus a 2px underline, so the failure survives without colour.
- Disabled controls, actions and buttons take `GrayText` ink and a `Canvas` background. A
  read-only control gains a dashed border.
- A checked checkbox, radio or switch, and the current checkpoint marker, take `Highlight` as
  their background and `HighlightText` as their ink. A complete checkpoint marker takes
  `Highlight` for its border and glyph.
- The signature pad's decorative hatching is replaced by `Canvas`, so the platform owns its pixels.
- The combobox's selected option keeps a `Highlight` border, and the schedule's selected slot
  takes both a `Highlight` border and outline.

## Example: compact density on a field tablet

A 10-inch tablet in a van has less room than a desk but is still touched. Compact tightens the
rhythm one step of the spacing scale and leaves `--ax-control-height`, `--ax-touch-height` and
`--ax-chrome-height` alone, so every control keeps its target. The light host states its scheme
explicitly so user-agent controls stay light on dark-mode devices (see [Axes](#axes)):

```ts
applyTheme(document.documentElement, { density: 'compact', scheme: 'light' });
```

Scope it to one panel instead of the document when the tablet shows a host chrome around the form:

```ts
applyTheme(document.querySelector<HTMLElement>('[data-field-tablet]'), {
  density: 'compact',
  scheme: 'light',
});
```

## Example: a brand colour

The system has one accent; a host that needs a different one calls `applyBrandAccent` after
`applyTheme`. The contrast pairs are the contract, not the hexes: a pair below the AA minimum
refuses the whole brand with the measured ratio, and the target is left untouched.

```ts
import { applyBrandAccent } from '@azx-pbc/axiom-web';

const panel = document.querySelector<HTMLElement>('[data-acme-form]');
if (panel !== null) {
  const result = applyBrandAccent(panel, {
    accent: '#6a1b9a',
    accentHover: '#55147e',
    accentSoft: '#f3e8fb',
    accentContrast: '#4a126b',
    onAccent: '#ffffff',
  });
  if (result.kind === 'refused') {
    console.warn(result.reason);
  }
}
```
