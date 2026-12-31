# The Web example

A demo surface over the committed business-process fixtures: a gallery, one form per document,
and the same form's artifact, rules, decision, report, access answer, authoring path and records
beside it.

Nothing here is a second product. The application admits the compiled artifact the corpus ships,
paints the layout the document declares, and asks the Node process for every decision the device
is not allowed to make. The rendering is `@azx-pbc/example-shared`'s one generic renderer; this
package supplies the host facts, the chrome and the appearance.

## Install, build, serve

From the repository root:

```sh
pnpm install
pnpm --dir examples/web run build     # Vite builds dist/
pnpm --dir examples/web run serve     # Node serves dist/ and the fixture API on :4173
```

Open <http://127.0.0.1:4173/>. `PORT=…` moves the server; the Playwright lane uses the same
variable.

`pnpm --dir examples/web run dev` starts Vite for iterating on the page. A dev server has no
marker saying an API owns the record, so the application takes the offline path and evaluates
against the bundled seed. A served page never falls back to the device's own answer when the API is
unavailable, and a static build must not pretend one is behind it.

## The demo in five minutes

The landing page opens with a short **Start here** and groups the forms by the job they do:
collect a request, assess a site, quote with line items, get feedback, book a time and a
branching questionnaire. Follow this order; each card names one thing to try.

1. **A public intake form.** Open _Sign-up_ (fixture `signup`). Fill the name and address. Every
   field is painted from the compiled artifact: labels, hints, required markers and validation
   messages come from the document, not from this page.
2. **A multipage assessment with branching.** Back to the gallery, open _Site close-out_
   (`home-inspection`). Walk the four steps. The safety answers change which later checks are
   relevant, and the record's own rules decide what the close-out gate requires.
3. **Progressive disclosure.** Open _Feedback request_ (`request-info`) or _Household details_
   (`pet-branch`). Answer "there is a pet" or choose the "other" kind: a field appears, and a
   signature that covers that branch refuses a submission that hides it.
4. **A validation caught at entry and fixed.** In _Sign-up_, type `not-an-email`. The failure is
   announced in the summary and beside the control. Fix it and the summary empties; the Submit
   control is offered again.
5. **A computed total.** Open _Measure totals_ (`site-visit`). Edit a measure and watch
   the record total and the per-row deviation follow the document's `compute` rules.
6. **A signature.** In _Service visit_ (`scheduling`) or _Site close-out_, use the signature
   action. The signer is the server; the page adopts the value the signer returns.
7. **A submit refused, then accepted.** In _Feedback request_, hide the pet branch and submit:
   the signature-covered target is excluded, so the page refuses the submission. Show the branch
   again and submit; the server accepts the record.
8. **The sealed report and its hash.** The Form tab prints the server's canonical report. Open
   the **Report** tab for the structured view: verdict, gate results, `reportHash`,
   `behaviorHash`, diagnostics, lookup provenance and composition when present. The Report tab
   can also ask the server to seal the record as it stands.
9. **A second principal, fields withheld.** With _Sign-up_ open, switch **Principal** to
   `auditor`. The contact controls disappear and the payload no longer carries the values. Open
   **Access** to see the server's per-field answer and the raw projection.
10. **The offline path.** Switch **Simulate offline**. The page states it is offline, reloads
    the bundled seed and evaluates the record on the device; the report is labelled as the
    device's. Drafts still save, and a submission is sealed on the device. Deliberately simulated
    receipts stay local; receipts queued after a real connection loss flush when the connection
    returns. Switch it off to return to the server. The service worker caches the build's own
    files and never an `/api/` answer: a server record belongs to the session that read it, and
    an offline read of one is deliberately out of scope — the unmarked shell is the device's own
    answer.
11. **The authoring path.** Open **Builder**. The tab names the compile commands and links the
    Studio commands and URLs, and prints the authored JSON (and YAML, where the corpus keeps it)
    beside the compiled artifact.

The records view is deliberately small: the server keeps submitted records in memory, scoped to
the principal that submitted them. Restarting the server forgets them; the report it returned is
the sealed copy. The page says so.

## If you have another minute

- **Capabilities** (a tab on any form) shows six live records: a typed list of money, a table of
  rows, an aggregate, iteration with a condition, a branch that appears, and a decision table.
  Change a value and the result beside it follows.
- **Rules** reads every rule as a sentence with a live status: passes, fails with the reason, or
  not answered. The compiled expression is shown underneath, not instead.
- **Validation** leads with a check summary (“2 checks pass, 1 fails, 1 not answered”) before
  the detail.
- **Try it**, on a branching form such as _Site request_ or _Feedback request_, changes the
  controlling answer through the real form and shows the section before and after.

## Appearance

The theme panel is a contract, not a preference screen. It sets:

- `data-ax-scheme="light|dark|auto"` on the document root (`auto` follows the operating system);
- `data-ax-density="comfortable|compact"`.

Every value it changes is printed beside the control, and the choice is stored in
`localStorage` under `axiom.example.web.theme`. Comfortable density keeps the 44 px touch
target; compact is for a pointer-driven laptop.

The rest of the appearance is the shared `--ax-*` token contract, printed live in the panel: the
accent and the focus ring from `--ax-accent` and `--ax-focus-ring`, the shape from
`--ax-radius-sm` (4 px by default, the same chip step the native renderer uses), the control
height and the density's spacing step. A host restates any of them through `applyTheme` or
`ThemeScope`, which validate the value before a single property is written:

```ts
applyTheme(document.documentElement, {
  tokens: { '--ax-radius-sm': '8px', '--ax-focus-ring-width': '3px' },
});
```

The stylesheet reads only `--ax-*` tokens, so a second theme can be dropped in without touching a
rule.

## Tests

```sh
pnpm --dir examples/web run e2e        # builds dist, then runs Playwright
pnpm exec vitest run examples/web/src  # the page's unit and DOM cases
pnpm typecheck                         # whole workspace
```

The browser lane starts this repository's own server (`server.ts`) over `dist`, never a Vite dev
server. It covers the five original journeys unchanged, plus the gallery, the tabs and their
keyboard contract, the principal switch, the locale switch, the offline path, the records view,
the theme panel, focus after a submit, and per-page readiness in a wizard.

## How the server is put together

`server.ts` derives the served list from the shared `FIXTURES` tuple rather than a hand-written
list of names, then admits each fixture's committed files through the same offline gate the
browser uses. A fixture added to the corpus is served without an edit here. A fixture whose pin
or tables this process cannot admit is reported on stderr and skipped; it does not take the rest
of the demo down.

The process owns every decision the device may not make:

| Path                                   | Answer                                                            |
| -------------------------------------- | ----------------------------------------------------------------- |
| `POST /api/session`                    | a server-side session for one demo principal (cookie or bearer)   |
| `GET /api/fixtures`                    | the served fixture names                                          |
| `GET /api/principals`                  | the principals this process authorises                            |
| `GET /api/fixtures/:name`              | the readable record, its context, environment and overlay         |
| `GET /api/fixtures/:name/access`       | the per-field decision and the raw projection                     |
| `POST /api/fixtures/:name/submissions` | a sealed report and a stored record                               |
| `POST /api/queue/submissions`          | a queued submission's seal, or the original record on a replay    |
| `GET /api/queue/submissions/:clientId` | one queued submission's record, for the principal that minted it  |
| `POST /api/fixtures/:name/report`      | the sealed report for the record as submitted, without storing it |
| `POST /api/fixtures/:name/signature`   | a signature over the record this process holds                    |
| `POST /api/fixtures/:name/agent`       | one field filled by a caller holding `agent_fill`                 |
| `POST /api/media`                      | an unguessable id for a capture this principal owns               |
| `GET /api/media/:id`                   | those bytes, for the owner or a record reader, with `nosniff`     |
| `GET /api/records`                     | the records this principal submitted, newest first                |
| `GET /api/records/:id`                 | one record and its report                                         |

A withheld value is absent from a response, never blanked. A request's own report, hash, gate
verdict or projection is not read; the server derives the decision from `values` and its own
record. `clientId` names the retry identity and `artifactVersion` checks document compatibility.
A signature binds the record the process holds, narrowed to the targets the principal may read.
Those properties are asserted by the workspace suite (`test/server-*.test.ts`), not only by this
demo.

### Identity is the session, not the URL

No read or write endpoint accepts a `?principal=` query member; the code ignores one if it is
sent. The page's own `?principal=` states which demo session it asks the server to establish, and
the server is the only place a session becomes a principal:

- `POST /api/session` issues an opaque session id. In its default mode it sets
  `axiom_demo_session` (HttpOnly, SameSite=Lax); the value names a server-side session, not the
  principal, so a caller cannot read an identity out of it or forge one by editing it.
- A `mode: "bearer"` session returns the same id in the body. The offline queue uses one per
  flush, for the principal its entry was queued under, so a flush cannot inherit another tab's
  identity. The browser does not persist the token; like the other demo sessions, it remains in
  server memory until the process stops.
- A request with no session acts as the default principal, which is the demo's anonymous reader.
  A caller may ask the demo for any principal's session because there are no accounts to log in
  with; what it cannot do is name a principal on someone else's request.

Media is per principal too. An upload is authenticated, named by random bytes rather than a
sequence, and its type is confirmed from the bytes against the media allow-list; SVG is refused.
A read requires a session and answers only the owner or a principal that can read the record
referencing it, with `X-Content-Type-Options: nosniff` and a sandboxing CSP. Another principal's
id answers 404, exactly as an unknown id does.

### A submission is sealed once per client id

For each new interactive or queued intent, the device mints a `clientId` when the reader submits,
before the first request leaves. A queued offline receipt carries that id through the receipt,
the queued row and every retry, so a lost response cannot seal a second record. Receipts created
as local-only, and deliberately simulated receipts, do not queue and carry no key. A receipt that
was already queued keeps its key if the queue later becomes unavailable, preserving its replay
identity if queueing recovers:

- `POST /api/fixtures/:name/submissions` takes `{ clientId, artifactVersion, values }`, and
  `POST /api/queue/submissions` takes the same body plus the `fixture`. `artifactVersion` is the
  served artifact's `schemaVersion`. A new seal is refused when the version no longer matches the
  served artifact; a request the ledger already holds is answered before that check, so a lost
  response still recovers after the artifact moves.
- The process keeps one in-memory ledger keyed by client id and scoped to the session's
  principal, shared by both write routes, the record list, a record's detail and the queue-status
  read. A replay (the same principal, id, fixture, artifact version and values) returns the
  original sealed report and record marked `duplicate: true` and evaluates nothing again. The
  fingerprint omits a declared signature field, because a queued retry recaptures a fresh
  signature from the signer.
- The same id under a different principal is refused with `409 client_id_conflict`; the same
  principal reusing an id for a different request is refused with `409 client_id_payload_conflict`;
  a missing or malformed id is refused with `400 invalid_client_id`. A refused attempt is
  never recorded, so an id that has not yet sealed anything stays free for a corrected retry;
  an id the ledger already holds answers only its exact replay.
- The ledger holds at most 256 sealed submissions (`MAX_STORED_SUBMISSIONS`) and evicts the
  oldest on insert; records and replays share that one window.

## Authoring and the Studio

A fixture is an authored `schema.json` (or `schema.yaml`) compiled by the command line:

```sh
pnpm exec axiom-cli check schema.json
pnpm exec axiom-cli compile schema.json   # artifact.json plus the pin beside it
```

The Studio is the reference authoring surface over the same builder store:

```sh
pnpm --dir examples/studio run dev     # http://localhost:5173/
pnpm --dir examples/studio run serve   # built: http://127.0.0.1:4174/
```

The **Builder** tab shows those commands in context and the authored document next to the
artifact this page actually admitted.

## Accessibility notes

- Focus after a submit: a successful submission moves focus to the report heading and announces
  the verdict in a polite live region; a server refusal is announced without moving focus. A
  local refusal moves focus to the first invalid control, or to the error summary when no control
  can take it.
- A principal whose payload omits a value sees the localized handoff beside that binding, with
  no required mark on a value the reader cannot settle. A genuinely empty fillable requirement
  still blocks with its declared sentence; a server-held value leaves Submit available. The
  server's projection is unchanged.
- A wizard page with blocking reasons disables the pages ahead and states the reason beside the
  step list. Going back stays available. The render tree exposes each step's gate but no
  field-level blocker list per step, so the host derives the page's blockers from `useLayout()`
  and the session summary.
- Host chrome comes from the selected locale's `chromeFor` table, and the artifact's own text
  keeps the same selected locale inside the localised subtree. On terminal screens for an
  admitted fixture, the heading uses the artifact's title only for a declared non-default
  locale and otherwise keeps the showcase title; a refused fixture keeps the showcase title.
  Terminal screens carry the active locale's direction as well as its language on their `main`
  element.
- Reduced motion is respected; every control has a visible focus ring; status is always stated
  in text as well as colour.

### The receipt's reference

The receipt's confirmation names the form, the time the record was recorded, and a short
**Record id**. On a server-sealed record that id is the server's own `rec_N`; on a record this
device sealed it is the first eight characters of the report digest, labelled as an id. The full
`reportHash` and the canonical JSON stay behind **Show the full record**. `?receipt=<hash>` still
uses the digest as the device's storage key; that key is not the reference a person reads. A
history entry or reload naming a receipt this device no longer holds states the record's end
instead of reopening the form: the accepted screen when the server took the record, an
unavailable screen otherwise.

## What this device keeps, and for how long

The page is a client, not a record system. Everything it keeps is plaintext personal data on the
device, and the browser profile is the security boundary.

| Kept here                    | Retention                                                                                                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A queued submission          | Until the server acknowledges it. An acknowledged entry is deleted immediately. The id minted at submit start is what makes the flush a replay rather than a second record. |
| A refused submission         | Until the reader removes it. A refusal is terminal, so the row stays with its values and report until **Remove from this device** deletes it.                               |
| A row this build cannot read | Moved to quarantine with its raw bytes and the reason, and kept until the reader removes it. It is counted and named in the status line; it is never silently deleted.      |
| A draft                      | Kept until the record is submitted, the reader starts another record, or 30 days pass (the next read deletes it).                                                           |
| A sealed receipt             | Kept so `?receipt=<hash>` survives a reload. Older than 30 days is swept when a form opens or a new receipt is written; the named receipt is deleted on reset.              |

The status line is the remove action's home: when it reports a failed or unreadable entry it
offers **Remove from this device**, which deletes terminal refusals and quarantined rows but never
cancels a submission that is still waiting to send. A production host should partition these keys
by principal and clear them on sign-out; this demo does neither.

## Known limits

- Server records are per process and per principal, in memory. There is no database, no login and
  no persistence across a restart.
- Idempotency is bounded by that same window. A retry after the ledger evicted the entry, after a
  restart, or against a different server process can seal a second record for an intent whose
  first attempt did seal. A reload before any receipt was persisted also starts a fresh attempt
  under a new id: the receipt on the device is what carries the key across a reload.
- There is no offline read of a server record, and no API response is cached. The demo's offline
  path evaluates the bundled artifact; a product that needed an offline read would have to key
  its cache by principal and revoke it when a session ended, which this host does not build.
- The served list is the shared `FIXTURES` tuple intersected with the corpus directories of the
  same name. A fixture the tuple names but the corpus lacks is skipped with a message on stderr.
- The Build/Studio links are documentation, not an embedded editor. The Studio is its own
  application.
