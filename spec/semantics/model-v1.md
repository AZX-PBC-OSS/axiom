# Axiom Model v1 — Normative Semantics

**Status:** Normative. **Applies to:** every schema document with `exprVersion: 1`.

This document defines the data model a schema document declares: the seventeen first-class wire
primitives, the layout node, the thirty-two semantic control hints, governed annotations, and the
closed form of the document itself. RFC 2119 keywords apply. Each clause carries a permanent `[MODEL-x.y.z]`
identifier.

The authoritative machine-readable form of every rule below is `spec/metaschema/schema.v1.json`. Where
this document and the metaschema disagree, the metaschema governs shape and this document governs
meaning; both MUST be changed together.

## 1. Document form and closure

[MODEL-1.1.1] A schema document is a JSON object validated against the closed metaschema. An unknown
keyword at any depth is invalid; the validator MUST reject it rather than ignoring it.

[MODEL-1.1.2] A document has two valid states. In **authored** form, expression and message slots
hold source text. In **compiled** form, the same slots hold closed ASTs. The compiler is the only
producer of the compiled form, and both forms validate against the same metaschema.

[MODEL-1.1.3] `schemaId` identifies the schema for its whole life and MUST NOT change. `schemaVersion`
is a monotonically increasing integer `>= 1` and MUST increase on every published change to values,
validation or computed behaviour. `exprVersion` is `1`.

[MODEL-1.1.4] A schema document MUST declare at least one field. Field identifiers are unique within
the document, including inside nested record and array item declarations; the compiler MUST reject a
duplicate `fieldId`.

[MODEL-1.1.5] A `fieldId` is permanent. A published `fieldId` MUST NOT be renamed or reused for
different meaning, because signatures and digests bind to it. A retired field is marked
`annotations.deprecated` and kept (see `spec/semantics/evolution-v1.md`).

[MODEL-1.1.6] `locales` declares the locales a document commits to, and `defaultLocale` names the one
a renderer shows when the host states none. The two are optional as a pair, for a single-locale
document: without `locales`, every message entry MUST state exactly one locale, and an entry that
states several is a compile error telling the author to declare the set — a catalogue with two
locales and no declared default is a document a renderer has to guess about. When `locales` is
declared, `defaultLocale` is required and MUST be a member of `locales`, and every message entry MUST
state exactly the declared locales: a missing locale, and a locale key outside the set, are compile
errors naming the message key and the locale, reported once per message with every missing locale
listed so one message is one finding. The equality is what makes completeness non-vacuous — an entry
that states fewer locales than the document commits to is half-translated however many slots
reference it.

A locale tag is written in the canonical BCP-47 spelling: a two- or three-letter language, an
optional four-letter script, and an optional two-letter or three-digit region (`pt-BR`, `zh-Hant`,
`es-419`). Case is not significant to BCP-47, so any spelling is admitted and a non-canonical one is
refused with the canonical form named, so `locales` and the catalogue keys compare as exact strings.
A declared locale need not have CLDR cardinal rules: its text renders as authored, and only a
`plural` needs those rules, which is refused at the node that states it (`MODEL-6.1.6`).

[MODEL-1.1.7] A rule declaration MAY state `note`: plain text of 1 to 500 characters after
trimming, recording why the rule exists. An empty or whitespace-only note is refused at the
member, because a blank note is noise rather than documentation. A note is author-facing only: it
is never rendered, never translated and is no message key, so a respondent never sees it. It
travels into the compiled artifact, so a shipped document remains self-describing, and it is
outside the behaviour identity (`RULES-5.1.2`): annotating a rule changes no decision, no report
and no seal, so two documents that differ only in `note` share one `behaviorHash` and one
`reportHash`.

## 2. The seventeen wire primitives

[MODEL-2.1.1] `string` is a UTF-8 string. Its length in validation is counted in code points. An
optional enumerated domain is declared with `options`.

[MODEL-2.1.2] `boolean` is exactly `true` or `false`. A tri-state such as `PASS | FAIL | NA` MUST be
declared as `string` with `options`, never as a nullable boolean.

[MODEL-2.1.3] `integer` is a JSON integer within `-(2^53 - 1) .. (2^53 - 1)`. A fractional number or
an unsafe integer is invalid input, not a value to coerce.

[MODEL-2.1.4] `decimal` is canonical fixed-point text: no exponent, no leading zeros, no trailing
fractional zeros, never `-0`. The canonical spelling of a decimal is `1.5` for the value one and a
half, `1` for one, and `0` for zero; a wire value spelled `1.50`, `1.00` or `-0` is invalid input and
MUST be refused, never silently normalised (`MODEL-7.1.2`). A JSON number is never a valid `decimal`
wire value.

[MODEL-2.1.5] `money` is `{ minor, currency, scale }` where `minor` is a canonical integer string,
`currency` is three upper-case ASCII letters, and `scale` is an integer `0..6`. Comparison and
arithmetic require identical `currency` and `scale`. A declaration of this primitive MUST state the
domain it admits: every field, and every array item, whose primitive is `money` declares `currency`
and `scale` together (`MODEL-2.1.15`).

[MODEL-2.1.6] `date` is a civil date spelled `YYYY-MM-DD` with no time and no zone. The record date is
supplied by the host as the local civil date and MUST NOT be derived from an instant.

[MODEL-2.1.7] `instant` is spelled `YYYY-MM-DDTHH:mm:ss.sssZ` with exactly three fractional digits,
so that one instant has exactly one canonical spelling and therefore one hash.

[MODEL-2.1.8] `media_ref` is
`{ id, sha256, mime, byteSize, capturedAt?, geo?, source?, tags[], status }`. `geo` carries `lat`,
`lon` and `accuracyM` as canonical decimal strings, never JSON floats. `source` and `status` are
host-owned codes; Axiom closes their shape, not their vocabulary. There is no blob or camera SDK
inside Axiom.

[MODEL-2.1.9] `signature_ref` is
`{ id, mediaRefId, signerRole, signedAt, schemaVersion, coveredTargets[], dataHash, status }` where
each covered target is `{ fieldId, rowKey? }`. Coverage binds to immutable `fieldId`s and the schema
version, never to a mutable path, so a path rename cannot invalidate a seven-year-old signature.
`dataHash` is the binding digest `CANON-4.1.1` computes over those targets and that version. A
signature MUST cover at least one target.

[MODEL-2.1.10] `record` is a keyed JSON object whose members are declared by nested `fields`. An
undeclared member is invalid input.

[MODEL-2.1.11] `array` is an ordered JSON array whose items share exactly one item declaration:
`fields` for a record array, or `items` for a scalar or attachment array. The two are mutually
exclusive, and an array declares one of them. Array identity follows section 4.

[MODEL-2.1.12] No JSON float, `NaN`, `Infinity`, `BigInt` or exponential number appears anywhere in a
canonical value. Values that need fractions use `decimal`; values that need magnitude use `money`.

[MODEL-2.1.13] `timeslot` is `{ slotId, localDate, start, end }`. `start` and `end` are `instant`
values and `start` MUST be earlier than `end`; the reader refuses a slot that is not. `localDate` is
the service-local civil date of `start` and is supplied by the host: Axiom carries no timezone
database and never derives one from an instant, so `localDate` is a host commitment it cannot verify.
`slotId` is the slot's option identity, so two resources may share one range.

[MODEL-2.1.14] A scalar or attachment array's `items` declares one of `string`, `integer`, `decimal`,
`money`, `date`, `media_ref`, `quantity`, `duration`, `boolean`, `instant` or `time`, so
`media_ref[]` needs no wrapper record. A `contextRoot` whose primitive is `array` MAY declare the
same `items` shape. An element that is not of the declared item primitive is invalid input, exactly
as a scalar of the wrong domain is.

[MODEL-2.1.15] Every field whose primitive is `money`, and every array item whose primitive is
`money`, MUST declare `currency` and `scale` together; a half declaration is `SCHEMA_INVALID`. The
declaration is the parse, validation and upcast authority for the field: the wire value still carries
`minor`, `currency` and `scale` (`MODEL-2.1.5`), and a non-null value whose own currency or scale
disagrees with the declaration is `ENGINE_ERROR` at the concrete value path. Neither side wins such a
disagreement — a value is never re-denominated to the declaration, and the declaration is never
widened to the value. Dataset columns remain self-describing and are not part of this requirement.

The declaration is mandatory because the generic renderer parses a field from it: without a declared
domain every money field would need host-supplied format configuration, and two hosts would render one
field differently.

[MODEL-2.1.16] A field MAY declare `required: true` to state that it must hold a value, and
`requiredMessageKey` to state the sentence a missing value shows. The declaration compiles to exactly
the `required` rule an author writes by hand: `scope: "field"` with `expr: "true"`, or, for a direct
member of a top-level array, `scope: "item"` with the array as `fieldId` and the member as
`targetFieldId`. It compiles to one rule with the deterministic id `r_<fieldId>_required`, so a gate
may name it in `rule_ok(...)`, and a document that states the same requirement as a rule and one that
states it as a declaration produce the same report. A conditional requirement is also expressible as
`requiredWhen` (`MODEL-2.1.18`).

A field whose primitive is `integer`, `decimal`, `money`, `quantity`, `date`, `instant` or `time` MAY
declare `minimum` and `maximum` (inclusive), with `minimumMessageKey`/`maximumMessageKey` naming the
sentence each bound raises. `money` bounds are minor units in the field's declared currency and scale,
and a `decimal` or `quantity` bound is canonical decimal text, because restricted JSON carries no
non-integer number (`quantity` bounds the amount across the field's unit domain). The bound compiles
to the `validate` rule an author writes by hand, with the deterministic id
`r_<fieldId>_minimum`/`r_<fieldId>_maximum`; `minimum > maximum`, a non-integer bound on an integer
or money field, and a bound on another primitive are `SCHEMA_INVALID` at the member. Each bound is
**guarded**: `empty(f) or f >= minimum` and `empty(f) or f <= maximum`. An absent or explicitly
cleared value passes the bound, because presence is `required`'s question (`RULES-2.1.5`); an
unguarded compare would answer `UNKNOWN` on absence and make an optional validated field
unsubmittable. A numeric, money, quantity, date, instant or time value has content whenever it exists,
so `empty` there is absence or `null`; a zero is not empty (`EXPR-7.2.3`).

The bounds a field declares also **travel on the compiled field** as `minimum` and `maximum`, so a
renderer can set a native input's range without re-parsing the declaration. They are presentation
hints and not a second decision: the compiled `validate` rule decides, and `behaviorHash` excludes the
two members, so an artifact that paints a range and one that does not still share a behaviour identity
for the same rule. An `integer` or `decimal` field MAY additionally declare `step`, the positive
increment a number control advances by — a safe integer on an `integer` field and canonical positive
decimal text on a `decimal` field — which also travels as a presentation hint. `step` is admitted on
both number primitives with or without a slider, because a stepper and a slider both advance by it;
on any other primitive it is `SCHEMA_INVALID` at the member.

A `slider` control is admitted on `integer` and `decimal` and MUST state both `minimum` and `maximum`:
a range control with no range has no track to paint. A slider missing either bound is `INVALID_CONTROL`
at the field's `control`, naming the missing members and the number controls that need no range. The
bounds remain the compiled rules above; the control changes only how the range is presented.

[MODEL-2.1.17] An `array` field MAY declare `minItems` and `maxItems`, the smallest and largest
number of entries it may hold. A count outside the range is a **decided, blocking fact**, not a rule
that can be left undecided: an absent array counts as zero entries, so `minItems: 1` over a never-
touched array blocks. The runtime states `belowMin`/`aboveMax` with the count and the limit and folds
them into readiness as a blocker naming the array; the same fact is stated by `evaluateReadiness()`,
so the two doors cannot disagree about it, while `report.status` stays the rules fold. A value the
device may not read states `undetermined` and never exposes its length. The bound is admitted on an
`array` field only, and a nested array (an array declared inside another array) is refused because v1
addresses no row for it.

A document that declares `required: true` on an `array` field with no `minItems` of at least one
MUST be reported with a warning naming the field and `minItems`, because `required` asks whether a
value is present and an empty list is a value (`MODEL-2.1.16`). The warning never refuses the
document: `required` on an array is legitimate, and the runtime still evaluates the rule the
declaration compiles to.

[MODEL-2.1.18] A field MAY declare `visibleWhen` and `requiredWhen`, expressions that reveal or
require it exactly where they hold. Each compiles to the hand-written `visible`/`required` rule with
the same scope and condition and the deterministic id `r_<fieldId>_visible`/`r_<fieldId>_required`;
the declared and written forms produce the same report and the same `is_relevant` answer. A `record`
container may carry `visibleWhen`, which is how a group of fields is revealed with a data-visibility
rule: the value and its submission policy follow, where a section predicate is presentation only.
A field states `required: true` or `requiredWhen`, not both. A condition MUST name an
expression: an empty or whitespace-only `requiredWhen` or `visibleWhen` states nothing, so it is a
`SCHEMA_INVALID` compile refusal at the member naming the condition to write, or `required: true`
when the requirement is unconditional. A direct member of an array MUST NOT declare `visibleWhen`:
visibility decides whether a host renders a declaration and whether a submission carries it, and v1
answers both per declaration, never per row (`RULES-1.1.10`). The compiler refuses the declaration
with `INVALID_RULE_SCOPE` at `$.fields[n].visibleWhen` rather than emitting an item-scoped `visible`
rule the runtime cannot apply: under `onHide: "exclude"` the value the author withheld from a row
would still travel. State the reveal on the array's own declaration, or express the per-row
condition as `requiredWhen` or an item-scoped `validate`.

[MODEL-2.1.19] A `string` field MAY declare `minLength` and `maxLength`, the smallest and largest
number of Unicode code points it may hold, with `minLengthMessageKey`/`maxLengthMessageKey`. They
compile to the guarded rule a careful author writes by hand, `absent(field) or field == null or
len(field ?? "") >= minLength` and `absent(field) or field == null or len(field ?? "") <= maxLength`,
with deterministic ids `r_<fieldId>_min_length` and `r_<fieldId>_max_length`. Length is counted as
`len` counts it — Unicode code points, not UTF-16 units. An absent or explicitly cleared value passes
both bounds; `required` is the one declaration that makes a value mandatory (`RULES-2.1.5`). The
guard is the point: `len(absent)` is undecided, and without the absence arm an optional bounded field
would be unsubmittable and raise a message nothing checked. The guard MUST NOT be `empty`: `empty("")`
is true (`EXPR-7.2.3`), so an emptiness guard would let the blank text `minLength: 1` exists to
refuse pass the bound.

[MODEL-2.1.20] A `media_ref` field, or an `array` whose `items.primitive` is `media_ref`, MAY declare
`accept`, `minBytes` and `maxBytes`. They constrain a captured value, so they are admitted on no
other field and are refused with the member named.

`accept` is a non-empty list. Each entry is either a media type — `image/*`, `application/pdf`,
`image/png` — or a leading-dot extension — `.pdf`, `.jpg` — and the compiler stores the lower-case
spelling, so `IMAGE/PNG` and `image/png` are one entry. An entry that is empty, malformed, or the
second spelling of an entry the list already states is refused at its own index, naming the member.
A captured `mime` is admitted when at least one entry matches it: an exact media type matches itself;
a type wildcard `image/*` matches every `image/…`; and an extension matches exactly the media type the
closed table below maps it to. An extension outside the table is malformed, because the runtime has no
open-ended guess to apply and a declaration it cannot decide would be a constraint that does nothing.

| Extension | Media type                                                                |
| --------- | ------------------------------------------------------------------------- |
| `.aac`    | `audio/aac`                                                               |
| `.bmp`    | `image/bmp`                                                               |
| `.csv`    | `text/csv`                                                                |
| `.doc`    | `application/msword`                                                      |
| `.docx`   | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` |
| `.flac`   | `audio/flac`                                                              |
| `.gif`    | `image/gif`                                                               |
| `.heic`   | `image/heic`                                                              |
| `.heif`   | `image/heif`                                                              |
| `.jpeg`   | `image/jpeg`                                                              |
| `.jpg`    | `image/jpeg`                                                              |
| `.json`   | `application/json`                                                        |
| `.m4a`    | `audio/mp4`                                                               |
| `.mov`    | `video/quicktime`                                                         |
| `.mp3`    | `audio/mpeg`                                                              |
| `.mp4`    | `video/mp4`                                                               |
| `.ogg`    | `audio/ogg`                                                               |
| `.opus`   | `audio/opus`                                                              |
| `.pdf`    | `application/pdf`                                                         |
| `.png`    | `image/png`                                                               |
| `.svg`    | `image/svg+xml`                                                           |
| `.tif`    | `image/tiff`                                                              |
| `.tiff`   | `image/tiff`                                                              |
| `.txt`    | `text/plain`                                                              |
| `.wav`    | `audio/wav`                                                               |
| `.webm`   | `video/webm`                                                              |
| `.webp`   | `image/webp`                                                              |
| `.xls`    | `application/vnd.ms-excel`                                                |
| `.xlsx`   | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`       |
| `.xml`    | `application/xml`                                                         |
| `.zip`    | `application/zip`                                                         |

`minBytes` and `maxBytes` are positive safe integers bounding the captured `byteSize`; `minBytes >
maxBytes` is refused at `minBytes`.

The constraints are a **decided, blocking fact**, not a rule that can be left undecided: a captured
`media_ref` whose `mime` no `accept` entry admits, or whose `byteSize` is outside the declared range,
folds into readiness as a blocker naming the field, the limit and the offending value. A single
capture and each element of an array are checked; an array element that is `null` is no capture. A
value the device may not read states `undetermined`, exposes neither its media type nor its size, and
never blocks. An absent field, and the authored `null`, are not a capture: presence is a `required`
rule's question, not a media constraint's.

[MODEL-2.1.21] `quantity` is `{ value, unit }`. `value` is canonical decimal text and `unit` is one
of the unit codes the declaration admits. A `quantity` field, and a quantity item declaration, MUST
state `units`: a non-empty, duplicate-free, ordered list of lower-case unit codes (`sqm`, `lm`,
`each`, `m3`, `kg`). The unit set is the declaration's domain, the way `options` is a chooser's. A
quantity declaration MAY state `scale`, an integer `0..6` defaulting to `0`: `0` is the integer
quantity, and `2` is a decimal measurement. A captured `value` whose canonical text has more
fractional digits than `scale` is refused, never rounded. `scale` and `units` are refused on any
other primitive, and a `quantity` without `units` is refused.

The three member operations are the intrinsics `value` (a `decimal`) and `unit` (a `string`), read
through the same member path as `money`'s `minor`, `currency` and `scale`.

`+` and `-` add and subtract quantities of one unit with exact decimal arithmetic; `sum`, `sum`,
`min` and `max` fold a list of one unit. A statically known mismatch — two declarations whose unit
sets share no unit — is a compile error naming both unit sets and the fields that declared them. A
mismatch the values state at run time raises `ENGINE_ERROR`; it is neither `UNKNOWN` nor a
conversion. **v1 defines no unit conversion**: a document that needs one converts at the host
boundary and states the converted quantity under its own field. `sum` over a quantity list answers
`UNKNOWN` when the list is empty, because a quantity with no value names no unit to total; declare
`minItems: 1` when a list with no rows is impossible.

`==`, `!=`, `<`, `<=`, `>`, `>=` and `between` compare quantities within one unit, under the same
static and runtime rules. `round(q.value, digits, mode)` is a decimal operation on the amount: the
engine never rounds a quantity implicitly, and a computed amount with more fractional digits than
the target field's `scale` is refused when it is written. `minimum` and `maximum` bound the amount,
across every unit the field admits, and compile to the same guarded rules a `decimal` bound does,
over `q.value`.

An `array` whose `items.primitive` is `quantity` declares the item's `units` and `scale`; `minItems`
and `maxItems` count its entries exactly as they count any array's, and an item-scoped rule reads
one row's quantity. The wire profile canonicalises `{ value, unit }` by member name, so two
spellings of one quantity are one value and the object round-trips unchanged.

[MODEL-2.1.22] An `array` field MAY declare `rowsFrom`, an Expr v1 expression typechecked to
`integer` in the array's scope. Its value is the **expected number of rows**; the array's length is
the actual number. The expression may read an integer field (`f_pet_count`), the length of a list
(`len(f_pet_names)`), arithmetic over either (`f_adults + f_children`), or a count aggregate
(`count_where(r in f_rooms: r.occupied)`). Indexing a list or a list-producing comprehension is not
the count mechanism; `len`, the count aggregates and arithmetic are. The authored text travels
beside the compiled AST as `rowsFromSource`, so a host names the source in its sentence.

A difference between the expected and actual counts is a **decided, blocking fact**, not a rule that
can be left undecided: the runtime states a blocker naming the array, the source, the expected and
the actual count, and folds it into readiness exactly as `minItems`/`maxItems` do. An absent or
undetermined source states `undetermined` rather than a mismatch. A negative count and a count above
the admitted ceiling of 1000 are named refusals, never a silently empty list. `minItems`/`maxItems`,
when declared, still bound the actual rows independently. The engine derives the count and never
creates or removes a row; the host renders and reconciles exactly that many rows from the same fact.

The compiler refuses `rowsFrom` on a non-array field, an expression that is not `integer`, an
expression that reads the array it sizes directly or through a computed writer, a cycle through
other `rowsFrom` members, a negative integer literal, and an array declared inside another array.
Every refusal names the offending sub-expression and the repair. The expression is behaviour: it is
part of `behaviorHash` because it changes the decision.

**Three names begin with "min", and they mean three different things.**

| Member                  | What it counts            | In one sentence                                                                   |
| ----------------------- | ------------------------- | --------------------------------------------------------------------------------- |
| `minItems` / `maxItems` | entries in a list         | How many entries the list is allowed to hold.                                     |
| `minimum` / `maximum`   | one field's value         | The smallest and largest value the field is allowed to hold.                      |
| `min(...)` / `max(...)` | an expression over a list | The aggregate an expression calls to get the smallest or largest value in a list. |

`minItems` on a scalar field and `minimum` on an array field are refused with the member named and
the other member suggested, rather than silently ignored.

[MODEL-2.1.23] `time` is a local time of day with no date and no zone, spelled 24-hour as `HH:MM`
when the seconds are zero and `HH:MM:SS` otherwise. `HH:MM` is the canonical spelling of a whole
minute, so `09:00:00` is invalid input rather than a second spelling of `09:00`; a spelling no clock
can hold (`24:00`, `09:60`) is refused by the pattern's own ranges. The value is a civil clock
reading, never an instant: a host that needs a zone resolves it where the date is known.

`time` admits the `time` control. Its values compare by the canonical text's order, which is the
clock's order because the hour and minute fields are fixed-width. `add_minutes(t, n)` advances by a
whole number of minutes and **wraps inside the day** (`23:30` plus 60 is `00:30`), because a time
names no date to cross. `minutes_between(from, to)` answers the whole minutes from `from` to `to` as
`to - from`, unwrapped: `23:00` to `01:00` is negative, and a host that means "until tomorrow" adds
the day it knows. A time field MAY declare `minimum` and `maximum`, which compile to the same
`validate` rules a date bound does and travel on the compiled field as presentation hints.

[MODEL-2.1.24] `duration` is `{ amount, unit }` where `amount` is a whole number at least zero and
`unit` is `minutes`, `hours` or `seconds`. A duration field, and a duration item declaration, MAY
state `unit`; absent means `minutes`, and every captured value MUST name the declared unit. The unit
travels with the value so a mixed operation is a refusal rather than a conversion: **v1 defines no
unit conversion**, and the only conversions are the explicit `duration_minutes(d)` and
`duration_seconds(d)`, which answer whole numbers and refuse a conversion that would lose a part.

The intrinsic members are `amount` (an `integer`) and `unit` (a `string`), read through the same
member path as money's. `+` and `-` add and subtract durations of one unit; `sum`, `sum`, `min` and
`max` fold a list of one unit, and `sum`/`sum` over a possibly empty list are undecided because an
empty list names no unit. `==`, `!=`, `<`, `<=`, `>`, `>=` and `between` compare durations within one
unit, and `minutes_between(a, b)` answers whole minutes between two durations of one unit. A
statically known unit mismatch — two declarations whose units differ — is a compile error naming
both units; a mismatch the values state at run time raises `ENGINE_ERROR`, never a conversion.

A duration field MAY declare `options`, the positive whole amounts the control offers; the unit
stays the declaration's, so a choice states an amount and never a second unit. The `duration`
control accepts any amount, and `radio`/`select` present the declared options. An
`array` whose `items.primitive` is `duration` declares the item's `unit` and may declare `options`;
`multiselect` is its list control.

[MODEL-2.1.25] `address` is `{ line1, line2?, city, region?, postalCode?, country }`. `line1`,
`city` and `country` are required, and `postalCode` is optional because some countries issue no
postal code and a partial geocoder reply may not carry one; every present member is
non-empty text, `country` is an upper-case ISO 3166-1 alpha-2 code, and no other member is
admitted. Axiom checks the structure only: it validates no world postal format, no subdivision
vocabulary and no address against a geocoder; a host that needs those resolves them and states the
address it accepted. The intrinsic members are the six names above, each a `string`; a read of an
absent optional member is the empty value the member path already defines. The `address` control is
the only hint it admits.

[MODEL-2.1.26] `coordinate` is `{ latitude, longitude, accuracy? }`: `latitude` and `longitude` are
canonical decimal text in `-90..90` and `-180..180`, and `accuracy` is an optional canonical decimal
radius in metres, at least zero. Coordinates are decimal text rather than JSON numbers so no float
enters a canonical hash, and the ranges are checked by the implementation because restricted JSON
admits no non-integer number. The intrinsic members are `latitude`, `longitude` and `accuracy`, each
a `decimal`. v1 computes no distance and resolves no place from a coordinate, and a coordinate is
not the `geo` member of a `media_ref`. Capture is the host's: a device may be offline, and a map
tile is a renderer's choice, never a value the artifact carries. The `map` control is the only hint
it admits.

[MODEL-2.1.27] A `decimal` field MAY declare `maxScale`, the largest number of fractional digits
a value may carry, with `maxScaleMessageKey` naming the sentence a value above the bound states.
The bound counts the fractional digits the value's **canonical decimal text** carries: `1.25` has
scale 2 and `1.5` has scale 1. A trailing fractional zero is not a second spelling of a value in
this language — `1.50` is refused as non-canonical before any scale is read (`MODEL-2.1.4`) — so
the count is taken from the canonical text the record holds rather than from a parsed number, and
the digits the canonical text keeps are exactly the digits the value carries. The bound is at
most the language's decimal precision, 34; a larger set is `SCHEMA_INVALID` at `maxScale`, naming
the precision, rather than a rule that silently never knows.

The member belongs to a `decimal` field and no other. A `money` field states `scale`, the
minor-unit digits of its declared currency, and a `quantity` field states `scale`, its own fraction
limit; an `integer` carries no fractional part at all. `maxScale` on any other primitive is
`SCHEMA_INVALID` at the member with a repair naming those alternatives, and `maxScaleMessageKey`
is required with `maxScale` and refused without it.

A value whose scale exceeds the bound is a **decided, blocking fact**, not a rule that can be left
undecided: `report.status` stays the rules fold (`PASS`) while readiness answers `BLOCKED`, exactly
as a count outside `minItems`/`maxItems` does (`MODEL-2.1.17`). The runtime states a `scale`
blocker naming the field, `member: "maxScale"`, the bound as `limit`, the fractional digits the
value carries as `scale`, the canonical value, and the declared `maxScaleMessageKey`; the same fact
is stated by `evaluateReadiness()` and by the derived field state. A value the device may not read,
and a computation that has not decided, are `undetermined` and never block; an absent value and
the authored `null` carry no scale to judge. A row member states the fact once per row, with the
row's `rowKey`, exactly as a media constraint does.

## 3. Layout and control hints

[MODEL-3.1.1] The layout grammar is closed and has exactly ten node kinds. Layout is presentation
only: it never appears in `values`, never takes part in evaluation and never affects `behaviorHash`
or `reportHash` (`RULES-5.1.2`). There is no `tabs` kind.

- `section` (`sectionId?`, `titleKey`, `descriptionKey?`, `columns?: 1..4` default `1`,
  `collapsible?`, `defaultExpanded?`, `hideWhenEmpty?`, `children`) holds chrome and fields, never a
  `wizard` or a `step`.
- `group` (`titleKey?`, `descriptionKey?`, `columns?: 1..4` default `1`, `collapsible?`,
  `defaultExpanded?`, `hideWhenEmpty?`, `children`) holds the same kinds as a `section`.
- `wizard` (`children` of `step` only) is declared at the top level, at most once per document.
- `step` (`stepId`, `titleKey`, `descriptionKey?`, `sectionId?`, `gateId?`, `hideWhenEmpty?`,
  `columns?: 1..4` default `1`, `children`) is only a direct child of a `wizard` and never holds a
  `wizard` or another `step`. A `stepId` is unique across the document. A present `gateId` MUST name
  a declared `gate` rule.
- `field` (`fieldId`, `colSpan?: 1..4` default `1`) is a leaf that places a declared field. Every
  interactive `field` leaf appears at most once across the layout, and `colSpan` MUST NOT exceed its
  parent's `columns` (the top level lays out one column).
- `heading` (`titleKey`, `textKey?`) is a leaf and names no section anchor.
- `callout` (`tone`: `info | warning | danger | success` default `info`, `titleKey?`, `textKey`,
  `params?`) is a leaf.
- `divider` is a leaf.
- `sop_block` (`sectionId?`, `titleKey`, `textKey?`, `params?`) is a leaf.
- `summary_card` (`sectionId?`, `titleKey`, `textKey?`, `params?`, `readouts?`, `fields?` read-only)
  is a leaf; `fields` names declared fields the card lists without placing a control, and each
  `readouts` entry is `{ labelKey, value }` where `value` is an expression.

An unknown `kind` and a `callout.tone` outside the vocabulary are refused by the closed metaschema as
`SCHEMA_INVALID`; the structural predicate also refuses them when an authoring store calls it
before validation. A member a kind does not admit, a `step` outside a `wizard`, a nested `wizard`, a
second top-level `wizard`, a wizard holding a non-`step`, a duplicate interactive `field` or
`stepId`, an undeclared field reference, a `summary_card.fields` entry naming no declared field, a
`colSpan` wider than its parent, and a `step.gateId` naming no declared gate rule are `LAYOUT_STRUCTURE` compile
diagnostics. Illegal-member and nesting refusals are reported at the node's `$.layout...` path; the
column, anchor, gate and C11 refusals are reported at the node or the offending member
(`$.layout[i].sectionId`, `$.layout[i].visibleWhen`). `visibleWhen` on a node C11 forbids is
`LAYOUT_STRUCTURE`, never `INVALID_RULE_SCOPE`; a `section` is admitted because its fields stay data
and only the painted page and the local readiness fold treat them as off-screen.

[MODEL-3.1.2] A `section`, `step`, `sop_block` and `summary_card` MAY declare a `sectionId` as an
optional presentation anchor; a `heading`, `callout`, `divider`, `field`, `group` and `wizard` MUST
NOT declare one. A present anchor MUST resolve to at least one field's declared
`annotations.sectionId`, and an anchor that names none is `LAYOUT_STRUCTURE` at
`$.layout[i].sectionId` naming the anchor and the repair: `sectionId "<id>" names no field annotation
section; declare that section on a field or remove the layout anchor.` An anchor is unique among the
layout `section` nodes that declare one, and a duplicate is the same refusal at the second node;
a `sop_block` and a `summary_card` may both anchor to the same section. A node with no
anchor compiles. A layout `sectionId` is a presentation anchor, never an access authority:
`annotations.sectionId` owns section access (`spec/semantics/access-v1.md` `ACCESS-2.1.4`), so a
control's location in the layout never changes a grant, and no layout edit changes a record's
access.

[MODEL-3.1.3] The thirty-two control hints are `text`, `textarea`, `email`, `phone`, `url`,
`password`, `barcode`, `select`, `radio`, `checkbox`, `combobox`, `switch`, `integer`, `decimal`,
`money`, `quantity`, `duration`, `date`, `datetime`, `time`, `slider`, `media_capture`,
`signature_capture`, `multiselect`, `rank`, `tags`, `rating`, `likert`, `percentage`, `timeslot`,
`address` and `map`. They are library-agnostic: a hint names a semantic affordance, never a
UI component from a particular design system, and it implies no validation, formatting or range.

`password` is presentation only: the value is a `string`, a rule reads it as one, and the hint
states only that a renderer should mask the input and ask the host's credential manager not to
complete it. A host MUST NOT treat it as a hash, a secret, or a value the record omits.

`barcode` is presentation only as well: the value is a `string`, and the hint states only that a
renderer should offer single-line manual entry that asks the platform not to autofill, spell-check
or capitalise the entry. It names no symbology: a barcode is whatever the scanner decodes or the
reader types, a host with a scanner MAY write the decoded value through the same write path, and a
format rule belongs in a `validate` expression such as `ascii_match(f_code, "^[A-Z0-9]{4,32}$")`,
never in the hint. A renderer MUST keep the manual entry whatever other capture it offers.

[MODEL-3.1.4] A field MUST declare a `control` its primitive admits, and a primitive with no hint in
the matrix below MUST NOT declare one. The matrix is the whole rule:

| Primitive       | Controls                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| `string`        | `text`, `textarea`, `email`, `phone`, `url`, `password`, `barcode`, `select`, `radio`, `checkbox`, `combobox` |
| `boolean`       | `checkbox`, `switch`, `radio`, `select`                                                                       |
| `integer`       | `integer`, `slider`, `select`, `radio`, `combobox`, `rating`, `likert`, `percentage`                          |
| `decimal`       | `decimal`, `slider`, `percentage`                                                                             |
| `money`         | `money`                                                                                                       |
| `quantity`      | `quantity`                                                                                                    |
| `date`          | `date`                                                                                                        |
| `instant`       | `datetime`                                                                                                    |
| `time`          | `time`                                                                                                        |
| `duration`      | `duration`, `select`, `radio`, `combobox`                                                                     |
| `address`       | `address`                                                                                                     |
| `coordinate`    | `map`                                                                                                         |
| `media_ref`     | `media_capture`                                                                                               |
| `signature_ref` | `signature_capture`                                                                                           |
| `timeslot`      | `timeslot`                                                                                                    |
| scalar `array`  | `multiselect`, `rank`, `tags`                                                                                 |
| `record`        | none                                                                                                          |

A scalar _or attachment_ array declares one of the array hints; a record array declares none, because
its items declare their own controls. `multiselect` is a list affordance and is therefore not a
`string` control: a multi-select field is a scalar array.

`slider` is a number affordance: it requires both declared bounds (`MODEL-2.1.16`) and reads `step`
when the field states one. The hint names a range input with the value shown and the declared range as
its track; the bounds and step are the presentation hints the compiled field carries, and the stored
value is the same `integer` or `decimal` the plain number controls hold.

[MODEL-3.1.5] `options` declares a closed domain of `{ code, labelKey, deprecated? }` and is permitted
only where a primitive's values are codes: `string`, `integer`, `boolean` (whose codes are the
strings `true` and `false` with localised labels, for a scalar boolean only, because an array of
booleans has no codes), `duration` (whose codes are positive whole amounts in the field's declared
unit) and a scalar array whose `items` are `string`, `integer` or `duration`. An option `code` MUST be
unique within the field, and its wire type MUST match the field's primitive (or the array's item
primitive): a `string` domain has string codes, an `integer` domain has safe-integer codes, and a
`duration` domain has positive safe-integer amount codes. A boolean's codes are the strings `true`
and `false`, which its control maps to the boolean values.

An option MAY also state `availableWhen`, `unavailableMessageKey`, `unavailableParams`,
`unavailableWithheldMessageKey` and `suggests`
(`MODEL-3.1.12`, `RULES-7.1.1`, `RULES-7.1.4`). An option that states no `availableWhen` is
unconditionally available. `unavailableMessageKey`, `unavailableParams` and `suggests` each require
`availableWhen`, and `unavailableParams` also requires `unavailableMessageKey`, because the closed
metaschema refuses a reason, its arguments or an alternative with no condition to be unavailable
under, and arguments with no sentence to bind. `unavailableWithheldMessageKey` requires
`availableWhen`, `unavailableMessageKey` and `unavailableParams`, because it replaces a sentence and
its arguments when they are withheld.

`rating` and `likert` MUST declare `options`: the point count of a star rating and of a 4- or 5-point
Likert scale is read from the declared domain, so a renderer with none has nothing to draw.

`select`, `radio` and `combobox` MUST declare their domain, as `options` or as `optionSource`
(`MODEL-3.1.8`): a chooser presents a set the field states, so one with neither member has nothing
to offer and a renderer could only paint the stored value read-only. The declaration is
`INVALID_CONTROL` at the field's `control`, naming the field, the control and the missing member. A
boolean chooser states the codes `true` and `false`, exactly as it states them for `options`
everywhere else.

`percentage` states that the value is already in the author's `0..100` convention. The control
neither scales a stored fraction by 100 nor range-checks the value: validation belongs to a `validate`
rule, and the wire value is unchanged.

[MODEL-3.1.6] Control-driven ordering is forbidden. An array's order is the order of its values, so a
`rank` field's order is the ranking the respondent expressed; no `control` sorts, normalises or
otherwise rewrites a value, and no hint names a default order.

[MODEL-3.1.7] `descriptionKey` and `placeholderKey` are optional presentation metadata: message keys
that MUST resolve against the document's catalogue, exactly as `labelKey` does. They never change what
a field holds, how it validates, or what an artifact hashes.

[MODEL-3.1.8] A field whose option domain does not live in the document declares
`optionSource` instead of `options`:

`{ kind: "host", sourceId, dependsOn? }` names a loader the host resolves for `sourceId`, keyed by the
current values of `dependsOn` where declared; `{ kind: "field", fieldId }` derives the domain from
another field's scalar array of `string` or `integer` items, which is what makes "name three cheeses,
then rank them" configuration rather than code.

An option source declared inside an array keys by its static `fieldId` together with the row identity
— `bindingKey(fieldId, rowKey?)` — and then, as a top-level source does, by the resolved `dependsOn`
references and values, its source id, the record date, the `accessVersion` and the artifact identity.
The host loader receives the row key as addressing metadata, not as an undeclared dependency: changing
one row's dependency loads that row alone, a reorder invalidates nothing, and a removal cancels or
evicts. A same-row `{ kind: "field" }` source reads the sibling array in that row, and a top-level
source reads the top-level field; a top-level field has no row identity to confuse, so it is a valid
source target or `dependsOn` entry from any row.

A reference that would read another array's row is `INVALID_RULE_SCOPE` at that reference — a `field`
source's `fieldId` or a `dependsOn` entry naming a member of an array other than the declaring
field's own — because the key states this field's row and says nothing about which row the value came
from. A source declared on a row inside a nested array is `INVALID_RULE_SCOPE` at `optionSource`, for
the boundary `RULES-1.1.11` states: neither can be keyed by a row this version can state.

`options` and `optionSource` are mutually exclusive: they are two authorities for one value domain. A
`field` source MUST name a declared field other than itself, and MUST name a scalar array whose items
are `string` or `integer`; a `dependsOn` entry MUST name a declared field. `optionSource` is permitted
on `string`, `integer`, `timeslot`, and an array whose `items.primitive` is `string`, `integer`,
`decimal`, `money`, `date`, or `media_ref`, and the compiler enforces all of it.

A loaded `host` domain states whether the pages read so far exhaust it (`[DATA-5.1.2]`). A selection
a complete loaded domain no longer offers is reported once, as that field's (or row's)
`invalidValue` carrying the selected value ([DATA-5.1.3]). While the loaded pages do not exhaust
the domain, absence from them answers nothing: a reopened selection whose value lives on a page the
reader has not loaded yet stays eligible, and no `invalidValue` or `invalidOption` blocker appears
for it until the domain completes. Loaded items answer for themselves either way: an item a partial
page carries with `available: false` still answers availability (`RULES-7.1.5`), and late-bound
type diagnostics still check every loaded item. The comparison is `sameWireValue`, never `===`, so
an integer code and its text spelling are two options and a `timeslot` compares by its four
members; an authored `null` is always eligible. The selected value is not replaced: the record
keeps what was chosen, and the host decides whether to clear it. A
`field` source's domain is the other field's **delivered** recorded array, so its eligibility follows
`options`-style reasoning with no loader involved: a declarer on a row reads its same-row sibling, and
any other declarer reads the source field's own value. A source the access answer withholds (`masked`,
`write_only`, `hidden` or redacted) decides nothing rather than being read from the record, so
eligibility can never be used to probe a value this device may not read; a readable but empty array is
an empty domain and refuses every non-empty selection, which is the "ranked a value, then cleared the
list" case.

[MODEL-3.1.9] C11 is structural and compile-time. `visibleWhen` is unconditionally forbidden on
`group`, `wizard`, `field`, `heading` and `divider`, and on any `step` that carries a `gateId` or
any interactive `field` descendant. It is permitted on `section`, `callout`, `sop_block`,
`summary_card` and an instruction-only `step` (no interactive `field` descendant and no `gateId`).
A violation is `LAYOUT_STRUCTURE` at `$.layout[i].visibleWhen`, and the diagnostic names the node
that cannot be hidden and the repair. A `visibleWhen` MUST produce a boolean outcome (`EXPR-8.1.8`):
a predicate of any other type decides nothing, so it is a `TYPE_MISMATCH` compile error at the same
path rather than chrome that is never hidden, and the presentation channel has no report to carry
that engine error to. The predicate is evaluated in the presentation-only channel: only a decided
`false` hides; `UNKNOWN`, `DEFERRED` and an evaluation error leave the chrome visible, so a
presentation condition can never make data disappear.

A hidden `section` hides the fields it places from the screen and from readiness: a control the page
does not paint is not a control the respondent can repair, so the derived form state reports those
fields as not visible and leaves their required, validate and declared-fact blockers out of the
verdict. The values themselves still evaluate, still project into the submission under the field's
`onHide` policy, and still appear in the report. A presentation condition therefore changes what
the host paints and which local blockers it reports, never the record's data or its rule results.

[MODEL-3.1.10] `hideWhenEmpty` on a `section`, `group` or `step` collapses the container when it
places no visible `field` leaf. Presence, not readability, is counted: a `write_only` or `masked`
field counts as visible, and only `hidden` access, a `visible` rule that decided `FAIL`, or a
`visibleWhen` on an enclosing `section` that decided `FAIL` makes a field non-visible. Chrome never
makes a container non-empty.

[MODEL-3.1.11] Layout `params`, `readouts` and chrome `visibleWhen` evaluate in a presentation-only
projection of their own. Their reads never append to `report.access`, `report.lookups` or
`report.diagnostics`, and an access-safe projection returns `UNKNOWN` for a stored `write_only` or
a `masked` value without reading it, so a readout or chrome predicate never leaks a stored plaintext
value. A read that touches a field hidden by a `visible` rule whose effective `onHide` is `exclude`
is likewise undetermined in this projection: neither its value nor a visibility decision derived
from it is emitted. Because layout is excluded from `behaviorHash` and `reportHash`, a layout edit
that adds no expression and no field reference leaves both hashes byte-identical; a readout that
reads a new field is outside that invariant because the field read is a new evaluation input, not a layout
reordering.

[MODEL-3.1.12] A declared option MAY state the availability members `MODEL-3.1.5` lists, and a rule
MAY state `suggests` only on `kind: validate` (`RULES-6.1.1`, `RULES-7.1.1`). An option's five
members are one declaration: the condition it may be chosen under, the sentence and arguments a
reader sees when it may not, the parameter-free sentence for a withheld argument list, and the
alternatives it offers instead. A rule's alternatives and an option's state the same shape,
`{ labelKey, operations }`, so one operation type serves both.

An operation is one of five closed shapes tagged by `kind`: `value` with a `ref` and a `value`
expression, `null` and `remove` with a `ref`, `append` with a field id and a row template of
expressions, and `removeRow` with a field id and a row key. A `ref` names a `fieldId` and, inside an
array, the row it writes, where `rowKey` is a wire key or the symbolic `current` row the item-scoped
rule judged. Every expression is the same Expr v1 form a rule's own `expr` is, so an authored document
states source text and a compiled artifact states the parsed tree.

These members are behaviour, not presentation (`RULES-5.1.2`). An option's condition decides which
codes a record may hold, and a rule's alternatives change what a host may do with a failing verdict.
A rule's alternatives move its rule hash, and both kinds of declaration move the artifact's behavior
hash. An alternative's `labelKey` is presentation, as every label is. An artifact without these
members keeps the bytes, behavior hash and report hash it always had.

The report states an alternative with the values its operations write already evaluated
(`RULES-6.1.3`). Its `removeRow.rowKey` is the key the engine resolved, never the symbol `current`: a
host applying the alternative addresses one row, and a symbol names none.

[MODEL-3.1.13] A host-loaded option item MAY state `available`, `unavailableMessageKey` and
`unavailableParams` beside its value and label key (`RULES-7.1.5`). Those members answer for a code the
document does not declare; an absent `available` means the item is available, and the engine never
evaluates a declaration for an item the host answered for.

## 4. Record and array identity

[MODEL-4.1.1] An `array` field's identity follows its domain.

A record array (`fields`) MUST declare `rowKey`: `{ "mode": "natural", "fieldId": ... }` names a member
of the item declaration whose value is unique within the array, and `{ "mode": "assigned" }` declares
that the host assigns identifiers through `SessionIdentity.idFactory()`.

A scalar or attachment array **with a value domain** (`options` or `optionSource`) declares no
`rowKey` at all: its identity is the canonical item value, and uniqueness follows from the option
codes being unique within the field ([MODEL-3.1.5]).

A scalar or attachment array **without a value domain** (`media_ref[]`, `decimal[]`, `money[]`,
`date[]`, `quantity[]`, `boolean[]`, `instant[]`, `time[]`, or a freeform `rank`/`tags` list) MUST
declare `{ "mode": "assigned" }`: a value it holds is not a code, and nothing else about it
identifies a row.

[MODEL-4.1.2] A natural `rowKey` MUST be a `string` or `integer` member of the item declaration and
MUST NOT itself be computed. The compiler MUST reject any other declaration.

[MODEL-4.1.3] Values stay plain. A `_rowId` or any other runtime-injected member MUST NOT be written
into `values` (see `spec/semantics/identity-v1.md`).

## 5. Governed annotations

[MODEL-5.1.1] `annotations` is closed. The declared members are `pii`, `sectionId`, `mergeClass`,
`retentionClass`, `searchable`, `promote` and `deprecated`. Any other annotation is invalid, so a
misspelled annotation fails the build instead of silently doing nothing.

[MODEL-5.1.2] `mergeClass` and `retentionClass` are upper-case host-owned codes. Axiom stores and
reports them; it does not interpret them.

[MODEL-5.1.3] `pii`, `searchable`, `promote` and `deprecated` are booleans with no effect on evaluation.
They inform host pipelines and are preserved through compilation.

[MODEL-5.1.4] `annotations.sectionId` is the sole section access authority. A grant is resolved from
the declarations alone, and layout is never consulted for one (`MODEL-3.1.2`), so moving a control to
another layout section or renaming a display section changes no access, no `behaviorHash`
(`RULES-5.1.2`) and no `reportHash`.

## 6. Messages

[MODEL-6.1.1] Messages author in the ICU MessageFormat 1 subset: literal content, `{name}`
substitution, `select`, cardinal `plural` with `=n` exact matches, `offset`, and `#`. The `number`,
`date`, `time` and currency formatters are outside the subset and MUST be rejected by the compiler.

[MODEL-6.1.2] The compiler MUST validate that every argument name exists, that every `select` key is a
declared option code, that every plural branch is a CLDR category valid for the locale or an `=n`
match, and that an `other` branch is present.

[MODEL-6.1.3] The compiled form of a message is a data-only AST that retains its `source` text. The
runtime evaluates AST nodes and never parses message text. A compiled entry's `locale`, when present,
MUST equal the catalogue key it is filed under; a contradiction is a compile error, so text and plural
rules cannot come from different locales. The runtime carries its own cardinal plural data and
consults no other locale database, and formatting a value for display remains the host's job.

[MODEL-6.1.4] A message key is a dotted lower-case path. In a schema document, every `titleKey`,
`labelKey`, `descriptionKey`, `placeholderKey`, `textKey` and `messageKey` (a rule's, a gate item's,
a screen reason's and a layout node's alike) MUST resolve to a declared message; an unresolved key is
a compile error. The withheld alternates `withheldMessageKey` and
`unavailableWithheldMessageKey` name messages the same way. A field's `requiredMessageKey`,
`minimumMessageKey`, `maximumMessageKey`,
`minLengthMessageKey`, `maxLengthMessageKey` and `maxScaleMessageKey` name the sentence its
required, bound, length or scale failure shows; each is params-less and resolves the same way. An
option's `unavailableMessageKey` names the sentence a reader sees when the code may not be chosen,
and a suggestion's `labelKey` names the alternative (`RULES-6.1.1`, `RULES-7.1.1`).
The compiler's message-slot table is the normative list of those members. A report's `messageKey` for
a rule, gate item or screen reason resolves the same way, while its diagnostic `messageKey` resolves
against the runtime diagnostic catalogue (`spec/semantics/expr-v1.md` `EXPR-18.1.1`), which is not a
schema document's to declare.

[MODEL-6.1.5] A message slot is **params-bearing** when its owner declares a parameter block that
binds the message's arguments (a rule, a gate item, a screen reason, a layout `callout`, `sop_block`
or `summary_card`, or an option's `unavailableParams` beside its `unavailableMessageKey`), and
**params-less** otherwise
(a document or node title, a field's label, help text or placeholder, an option label, and a
withheld alternate). The slot table states which class a member belongs to, and for a member whose
owners _may_ declare a
parameter block the compiler asks the owning declaration: a rule without a `params` block is
params-less for its messages even though a sibling rule binds arguments, and an option without
`unavailableParams` is params-less for its reason. A message referenced by a
params-less slot MUST NOT interpolate an argument, including a `plural`'s count, because nothing
binds it and the slot would render with a missing argument on every record; that is a compile error.
A `select` branch is checked against the options of the field its argument is bound to. A field whose
domain is dynamic (`optionSource`) has real branches the compiler cannot enumerate, and an argument
bound to an expression or a context root has no declared list either; both are admitted, with the
`other` branch keeping a value outside the written branches renderable. A field that declares
neither `options` nor `optionSource` has no domain at all, and a `select` on it is refused.

[MODEL-6.1.6] Plural selection uses the CLDR cardinal data the runtime carries, and nothing else.
The vendored registry (`make-plural`, generated from a pinned `cldr-core` release) is both the
contract a plural branch is validated against and the only answer a renderer consults; the host's
`Intl.PluralRules` is never read, so a message is byte-identical on Node, in a browser and on a
device whose ICU data differs or is absent (Hermes implements `Intl` without `PluralRules`). A
count's category is selected from the magnitude of the number, because CLDR defines the operand its
rules read as the absolute value of the source number: `-1` and `1` select the same branch. A count
spelled with a fractional part keeps its visible fraction digits (`1.0` and `1` are different
cardinal inputs, and `pl` puts them in `other` and `one`). An `=n` branch matches by amount rather
than by spelling, so a count of `1.0` selects `=1` while its category is still selected from that
visible fraction digit. Locale resolution tries the complete tag
first (`pt-PT` takes the European Portuguese rule, `kok-Latn` the Latin-script Konkani one) and the
language subtag second; a locale neither resolves is refused rather than falling back to English.
Formatting a money amount or a date for display remains the host's job, and a host may use `Intl` for
it (`MODEL-6.1.3`).

[MODEL-6.1.7] A renderer selects the catalogue key it renders from the tag a host requests, and
stops at the first answer: an exact declared key, compared case-insensitively and answered in the
declared spelling; then each proper prefix of the tag, most specific first, accepting only a
declared key; then CLDR's likely script for a script-decomposed language, where the request's
region determines it; then `defaultLocale`. The likely-script step is a closed table and not a
locale database: `zh-CN` and `zh-SG` reach a declared `zh-Hans`; `zh-TW`, `zh-HK` and `zh-MO`
reach a declared `zh-Hant`; and a bare `zh` reaches the one script the document declares, or the
script its `defaultLocale` names when both are declared. The step never invents a region or a
script the request did not state: `pt-BR` does not become `pt-PT`, and a language whose region
does not determine a script is not inferred. `strict` refuses the `default` step with
`unsupported_tag`; it does not turn the first three steps into refusals. A request that is not a
locale tag is refused as `invalid_tag` before every step, and a catalogue with one locale answers
that locale whatever is requested.

## 7. Canonical scalar forms

[MODEL-7.1.1] `values` holds only canonical forms: `string`, `boolean`, JSON integer, canonical
decimal string, the `money` record, canonical `date` and `instant` strings, `media_ref`,
`signature_ref`, the `timeslot` record, record object and array. Any other form is invalid input.

[MODEL-7.1.2] Canonicalisation happens at the boundary, before validation and before hashing. An
implementation MUST NOT accept a non-canonical value and normalise it silently, because two spellings
of one value would produce two hashes.
