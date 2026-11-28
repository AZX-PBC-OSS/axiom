# Persona acceptance lane

Three personas, two served applications, one command:

```sh
pnpm personas
```

The script builds `examples/web` and `examples/studio`, then runs
`playwright test -c test/personas/playwright.personas.config.ts`. That config starts each
application's own `server.ts` over its built `dist` on **4173** (demo) and **4174** (Studio),
waits on each application's `/api/health`, and runs one Chromium project. `PERSONAS_WEB_PORT`
and `PERSONAS_STUDIO_PORT` move either server when a lane is already using the port.

The lane is excluded from Vitest (`test/personas/**/*.spec.ts`) so `pnpm test` never starts a
server or opens a browser.

Both ports are ordinary environment variables for a concurrent lane:

```sh
PERSONAS_WEB_PORT=4273 PERSONAS_STUDIO_PORT=4274 pnpm personas
```

`support/serve.ts` is the web-server command. It restarts an example's `server.ts` after a code
exit (the demo's static server can exit when a browser closes a connection mid-response) and
leaves a signal exit alone, so `kill` on a port does not start a restart loop. A restart is
printed on stderr, not hidden.

## What each suite proves

| Suite                   | Persona                     | Viewport | The claim                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------- | --------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `homeowner.spec.ts`     | member of the public        | 390×844  | The gallery opens an intake form; the first field is above the fold; nothing scrolls sideways; the submit action stays in thumb reach; a validation error is announced and clears on the keystroke; a completed form returns a sealed receipt and hash; a server failure offers the bundled artifact; a required photo blocks and clears; a language switch moves both labels and chrome.                                                                                |
| `contractor.spec.ts`    | field technician, no signal | 390×844  | The bundled artifact opens offline with no request; the failure branch is a door; a draft survives a reload; a reload with no network reopens the shell and the draft; an offline submission is queued and flushed to the server when the connection returns.                                                                                                                                                                                                            |
| `administrator.spec.ts` | operations manager          | 1440×900 | Six templates open on their form, never a diagnostics wall; a form is created from a template; every step is named in the change ledger; the six owner tasks are attempted (photo `minItems: 1`, label + Spanish, conditional reason, an authored line-item table with a computed total and a uniqueness check, a localised message, supervisor-only page); every refusal is a diagnostic row with a jump; a proven draft publishes with its edition and behaviour hash. |

The filler suite also runs `@axe-core/playwright` with the WCAG 2.2 AA tags over the three served
screens it visits — the sign-up form, the array/line-item step and the branching step — and fails
with the rule id and target node, so a violation names the control rather than the page.

## Expected failures are recorded, not skipped

There are no expected failures in the contractor suite. The offline shell and the submit queue
are claims the lane now proves, and the Studio cases remain ordinary failures: the controls are
offered, so a control that refuses its own command is a defect on the surface, not a missing
capability.

## Selectors

Helpers live in `support/`. They wait on state the application paints (`data-template`,
`data-tray-item`, `data-question-row`, `data-change`, `data-refusal`, `data-receipt`), never on a
clock. A page tab is activated before a control inside it is clicked: the rebuilt shell keeps every
panel mounted but only the active one visible. The unit lane's internal mocks are not used; the
only doubled boundary is the HTTP fixture endpoint in the homeowner's server-failure case.
