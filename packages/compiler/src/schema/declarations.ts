import { isRecord } from '@azx-pbc/axiom-runtime';
import {
  canonicalMediaAcceptEntry,
  compareDecimalTexts,
  DECIMAL_PRECISION,
  parseClockTime,
  parseInstant,
  parsePlainDate,
  tryDecimalString,
  UNIT_CODE_PATTERN,
} from '@azx-pbc/axiom-runtime';
import { indefiniteArticle } from '../article.js';
import { documentPath } from '../document-path.js';
import { closestNames } from '../expr/suggest.js';
import { boundedDiagnosticLabel } from '../expr/values/code-points.js';
import type { SchemaDiagnostic } from './diagnostic.js';
import { fieldDeclarations, listAt, textAt } from './document.js';
import type { FieldDeclaration } from './document.js';
import { noteWriterComparison } from './measurement.js';

function boundedJsonValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(boundedDiagnosticLabel(value));
  return boundedDiagnosticLabel(JSON.stringify(value) ?? String(value));
}

/** Rule kinds that write a field, so two of them naming one field is conflict. */
const WRITER_KINDS: ReadonlySet<string> = new Set(['compute', 'defaultCompute']);

/**
 * The rule kinds an array row member must not be named by outside `item` scope: a writer cannot
 * say which row's value it produced, and a `required` rule cannot say which row it constrains.
 * `RULES-1.1.11` names the one spelling of both.
 */
const ROW_MEMBER_FORBIDDEN_KINDS: ReadonlySet<string> = new Set([
  'compute',
  'defaultCompute',
  'required',
]);

/**
 * The rule kinds refused at `item` scope: each reports through one section per
 * declaration, and a per-row verdict has no consumer that could act on it.
 */
const ITEM_FORBIDDEN_KINDS: ReadonlySet<string> = new Set(['visible', 'gate', 'screen']);

/** The item-scoped kinds that must name the row member they write or constrain. */
const ITEM_TARGET_KINDS: ReadonlySet<string> = new Set([
  'compute',
  'defaultCompute',
  'required',
  'enabled',
]);

/** The refusal a rule on an array declared inside another array receives, `RULES-1.1.11`. */
const NESTED_ITEM_ARRAY_DETAIL =
  'Item-scoped rules on nested record arrays are not supported in v1; move this array to the top level or remove the item-scoped rule.';

/** The primitives a natural `rowKey` may name. */
const ROW_KEY_PRIMITIVES: ReadonlySet<string> = new Set(['string', 'integer']);

/**
 * One curated member refusal and the metaschema clauses it supersedes.
 *
 * The metaschema states member admissibility as `allOf`/`not` pairs, so the generic validation
 * says only that the instance matched a `not` schema. The curated refusal names the member, the
 * kinds that admit it and the repair; the clause it replaces is still the backstop for any case
 * this pass does not cover.
 */
export interface MemberAdmissibilityDiagnostic {
  readonly diagnostic: SchemaDiagnostic;
  /** The declaration the refusal is about, as instance segments. */
  readonly owner: readonly (string | number)[];
  /** The `rule`/`field` `allOf` clause indexes in `schema.v1.json` that restate this cause. */
  readonly supersededClauses: readonly number[];
}

/**
 * The repair a count written on a non-array offers.
 *
 * The same sentence the metaschema's own refusal states: a bounded primitive has a value bound
 * with the nearest name, a string has a length bound, and anything else admits neither, so the
 * count belongs on an array field or nowhere. Suggesting `minimum` on a `media_ref` would name
 * a member that field does not admit either.
 */
function countAlternative(primitive: string | undefined, bound: 'minimum' | 'maximum'): string {
  if (primitive !== undefined && BOUNDED_PRIMITIVES.has(primitive)) {
    return `did you mean \`${bound}\`?`;
  }
  if (primitive === 'string') {
    return `did you mean \`${bound === 'minimum' ? 'minLength' : 'maxLength'}\`?`;
  }
  return 'declare the count on an `array` field';
}

/**
 * The article a primitive name takes, so a refusal reads "a `decimal` field" or "an `integer`
 * field" rather than assembling the sentence with the wrong one.
 */
const articleForPrimitive = indefiniteArticle;

/** One curated member refusal, built at the member that is not admitted. */
function memberRefusal(
  document: Record<string, unknown>,
  owner: readonly (string | number)[],
  member: string,
  detail: string,
  supersededClauses: readonly number[],
): MemberAdmissibilityDiagnostic {
  const at = [...owner, member];
  return {
    diagnostic: {
      code: 'SCHEMA_INVALID',
      path: documentPath(pointerOf(at), document),
      detail,
      instancePath: at,
      // Every curated detail states the action it takes, so the generic SCHEMA_INVALID repair
      // would only follow a sentence that already ended with one.
      repairStated: true,
    },
    owner,
    supersededClauses,
  };
}

/** One instance path as the RFC 6901 URI fragment the document-path renderer reads. */
function pointerOf(segments: readonly (string | number)[]): string {
  return `#/${segments
    .map((segment) => String(segment).replaceAll('~', '~0').replaceAll('/', '~1'))
    .join('/')}`;
}

/**
 * A curated refusal stated at a nested member path — one entry of an `accept` list, for
 * example. `memberRefusal` names a member of the declaration; this names the instance the
 * refusal is about, so a duplicate entry is reported at its own index.
 */
function locatedRefusal(
  document: Record<string, unknown>,
  owner: readonly (string | number)[],
  detail: string,
  supersededClauses: readonly number[] = [],
): MemberAdmissibilityDiagnostic {
  return {
    diagnostic: {
      code: 'SCHEMA_INVALID',
      path: documentPath(pointerOf(owner), document),
      detail,
      instancePath: owner,
      repairStated: true,
    },
    owner,
    supersededClauses,
  };
}

/** Whether a field's value is one captured `media_ref` or a list of them, `MODEL-2.1.20`. */
function capturesMedia(field: Record<string, unknown>): boolean {
  const primitive = textAt(field, 'primitive');
  if (primitive === 'media_ref') return true;
  if (primitive !== 'array') return false;
  const items = field['items'];
  return isRecord(items) && items['primitive'] === 'media_ref';
}

/**
 * The `(currency, scale)` pair one `money` declaration must state, `MODEL-2.1.15`.
 *
 * A money value carries its own spelling, so a declaration that names only one of the pair
 * states no domain the reader can enforce. Fields are held to the pair by the metaschema and the
 * member wording; a context root reaches this curated pass so the author is told to add both
 * rather than left with a raw `uniqueItems`-style keyword.
 */
function moneyDomainRefusals(
  document: Record<string, unknown>,
  owner: readonly (string | number)[],
  holder: Record<string, unknown>,
  primitive: string | undefined,
  label: string,
  refusals: MemberAdmissibilityDiagnostic[],
): void {
  const currency = holder['currency'];
  const scale = holder['scale'];
  if (primitive !== 'money') {
    const primitiveLabel = boundedDiagnosticLabel(String(primitive));
    if (currency !== undefined) {
      refusals.push(
        memberRefusal(
          document,
          owner,
          'currency',
          `\`currency\` is the domain of a \`money\` declaration; ${label} is \`${primitiveLabel}\` — declare the money domain on a \`money\` root, or remove \`currency\``,
          [],
        ),
      );
    }
    // `scale` is the fraction limit of a quantity as well as the money scale, so only the
    // primitives that admit neither are refused it.
    if (scale !== undefined && primitive !== 'quantity') {
      refusals.push(
        memberRefusal(
          document,
          owner,
          'scale',
          `\`scale\` is the domain of a \`money\` or \`quantity\` declaration; ${label} is \`${primitiveLabel}\` — declare the domain on a measured root, or remove \`scale\``,
          [],
        ),
      );
    }
    return;
  }
  if (currency === undefined || scale === undefined) {
    refusals.push(
      locatedRefusal(
        document,
        owner,
        `${label} is \`money\`, so it must declare \`currency\` and \`scale\` together; a money value carries its own spelling, and a root that states only one of the pair admits a value this artifact cannot check`,
      ),
    );
  }
}

/**
 * The `units` refusals of one quantity declaration, `MODEL-2.1.21`.
 *
 * A unit code is identifier-like, so a unit is one token; the list is the field's domain and
 * therefore non-empty and duplicate-free. The metaschema states the same bounds, but this pass
 * names the member and the repair rather than leaving the author with a bare `uniqueItems`.
 */
function quantityUnitsRefusals(
  document: Record<string, unknown>,
  owner: readonly (string | number)[],
  holder: Record<string, unknown>,
  primitive: string | undefined,
  fieldId: string,
  refusals: MemberAdmissibilityDiagnostic[],
): void {
  const units = holder['units'];
  // Misplaced `units` on a non-quantity declaration is refused by the metaschema's `false`
  // subschema and worded by `FIELD_MEMBER_WORDING`, so `closedShapeErrors` and `checkSchema`
  // state the same sentence.
  if (primitive !== 'quantity') return;
  if (units === undefined) {
    refusals.push(
      memberRefusal(
        document,
        owner,
        'units',
        `\`quantity\` ${fieldId} declares no \`units\`; state the non-empty, duplicate-free list of unit codes the value may name, such as \`["sqm", "lm", "each"]\``,
        [15],
      ),
    );
    return;
  }
  if (!Array.isArray(units) || units.length === 0) {
    refusals.push(
      locatedRefusal(
        document,
        [...owner, 'units'],
        `\`units\` on \`quantity\` ${fieldId} lists no unit; state at least one lower-case unit code such as \`sqm\``,
      ),
    );
    return;
  }
  const seen = new Map<string, number>();
  units.forEach((unit, index) => {
    const at = [...owner, 'units', index];
    if (typeof unit !== 'string' || !UNIT_CODE_PATTERN.test(unit)) {
      refusals.push(
        locatedRefusal(
          document,
          at,
          `\`units\` entry ${boundedJsonValue(unit)} on \`quantity\` ${fieldId} is not a lower-case unit code; write one like \`sqm\`, \`lm\`, \`each\`, \`m3\` or \`kg\``,
        ),
      );
      return;
    }
    const first = seen.get(unit);
    if (first !== undefined) {
      refusals.push(
        locatedRefusal(
          document,
          [...owner, 'units'],
          `\`units\` on \`quantity\` ${fieldId} lists \`${boundedDiagnosticLabel(unit)}\` twice (entries ${String(first)} and ${String(index)}); the unit set is a domain, so remove the duplicate`,
        ),
      );
      return;
    }
    seen.set(unit, index);
  });
}

/**
 * The `unit` refusals of one duration declaration, `MODEL-2.1.24`.
 *
 * A unit belongs to a duration and to nothing else; a duration that states none is `minutes`,
 * so the member is optional. This pass names the member and the repair rather than leaving the
 * author with the generic shape refusal.
 */
function durationUnitRefusals(
  document: Record<string, unknown>,
  owner: readonly (string | number)[],
  holder: Record<string, unknown>,
  primitive: string | undefined,
  fieldId: string,
  refusals: MemberAdmissibilityDiagnostic[],
): void {
  const unit = holder['unit'];
  // Misplaced `unit` on a non-duration declaration is refused by the metaschema's `false`
  // subschema and worded by `FIELD_MEMBER_WORDING`, so `closedShapeErrors` and `checkSchema`
  // state the same sentence.
  if (unit === undefined || primitive !== 'duration') return;
  if (unit !== 'minutes' && unit !== 'hours' && unit !== 'seconds') {
    refusals.push(
      locatedRefusal(
        document,
        [...owner, 'unit'],
        `\`unit\` on duration ${fieldId} is ${boundedJsonValue(unit)}; a duration unit is \`minutes\`, \`hours\` or \`seconds\``,
      ),
    );
  }
}

/**
 * The `accept`, `minBytes` and `maxBytes` refusals of one field, `MODEL-2.1.20`.
 *
 * A constraint declared on a field that captures nothing would be a declaration that does
 * nothing, so it is refused at the member with the kinds that admit it. An `accept` entry is
 * canonicalised before it is stored: a duplicate is a duplicate of the lower-case spelling, so
 * `IMAGE/PNG` and `image/png` are one entry rather than two, and a value the vocabulary does not
 * admit is refused at its own index.
 */
function mediaConstraintRefusals(
  document: Record<string, unknown>,
  owner: readonly (string | number)[],
  field: Record<string, unknown>,
  primitive: string | undefined,
  fieldId: string,
  refusals: MemberAdmissibilityDiagnostic[],
): void {
  const media = capturesMedia(field);
  for (const member of ['accept', 'minBytes', 'maxBytes'] as const) {
    if (field[member] === undefined || media) continue;
    const kind =
      primitive === 'array'
        ? 'a list whose `items.primitive` is not `media_ref`'
        : `${articleForPrimitive(primitive)} \`${boundedDiagnosticLabel(String(primitive))}\` value`;
    refusals.push(
      memberRefusal(
        document,
        owner,
        member,
        `\`${member}\` constrains a captured \`media_ref\`; field \`${fieldId}\` holds ${kind} — declare the constraint on a \`media_ref\` field or on an \`array\` whose \`items.primitive\` is \`media_ref\``,
        [33],
      ),
    );
  }
  if (!media) return;

  const accept = field['accept'];
  if (accept !== undefined) {
    if (!Array.isArray(accept) || accept.length === 0) {
      refusals.push(
        locatedRefusal(
          document,
          [...owner, 'accept'],
          `\`accept\` on field \`${fieldId}\` lists no media type; state at least one media type such as \`image/*\` or \`application/pdf\`, or an extension such as \`.pdf\``,
        ),
      );
    } else {
      const seen = new Map<string, number>();
      accept.forEach((entry, index) => {
        const canonical = canonicalMediaAcceptEntry(entry);
        const at = [...owner, 'accept', index];
        if (canonical === undefined) {
          refusals.push(
            locatedRefusal(
              document,
              at,
              `\`accept\` entry ${boundedJsonValue(entry)} on field \`${fieldId}\` is not a media type or a leading-dot extension; write a lower-case media type such as \`image/png\` or \`image/*\`, or an extension such as \`.pdf\``,
            ),
          );
          return;
        }
        const first = seen.get(canonical);
        if (first !== undefined) {
          refusals.push(
            locatedRefusal(
              document,
              at,
              `\`accept\` on field \`${fieldId}\` lists \`${boundedDiagnosticLabel(canonical)}\` twice (entries ${String(first)} and ${String(index)}); remove the duplicate, because one entry states the constraint`,
            ),
          );
          return;
        }
        seen.set(canonical, index);
      });
    }
  }

  const minBytes = field['minBytes'];
  const maxBytes = field['maxBytes'];
  for (const [member, bound] of [
    ['minBytes', minBytes],
    ['maxBytes', maxBytes],
  ] as const) {
    if (bound === undefined) continue;
    if (typeof bound !== 'number' || !Number.isSafeInteger(bound) || bound < 1) {
      refusals.push(
        memberRefusal(
          document,
          owner,
          member,
          `\`${member}\` on field \`${fieldId}\` is ${boundedDiagnosticLabel(String(bound))}; a byte bound is a positive safe integer, so write a whole number of bytes such as \`5000000\``,
          [33],
        ),
      );
    }
  }
  if (
    typeof minBytes === 'number' &&
    Number.isSafeInteger(minBytes) &&
    typeof maxBytes === 'number' &&
    Number.isSafeInteger(maxBytes) &&
    minBytes > maxBytes
  ) {
    refusals.push(
      memberRefusal(
        document,
        owner,
        'minBytes',
        `\`minBytes\` is ${String(minBytes)} and \`maxBytes\` is ${String(maxBytes)} on field \`${fieldId}\`; a capture cannot need more bytes than it permits — set \`minBytes\` at or below \`maxBytes\``,
        [33],
      ),
    );
  }
}

/** The availability members a declared option may state, `RULES-7.1.1` and `RULES-7.1.4`. */
const OPTION_AVAILABILITY_MEMBERS = [
  'availableWhen',
  'unavailableMessageKey',
  'unavailableParams',
  'suggests',
] as const;

/**
 * The refusal a field earns when it declares both `options` and `optionSource`.
 *
 * The two members are two authorities for one value domain, so one of them goes. When the
 * declared options also state availability, the choice is already made: availability is a
 * declaration about codes the document declares, and a dynamically sourced code has none the
 * compiler could evaluate, so the sentence names the member and the repair instead of leaving the
 * author to infer it from the pair.
 */
function optionAuthorityDetail(field: Record<string, unknown>, label: string): string {
  const stated = new Set<string>();
  for (const option of listAt(field, 'options')) {
    if (!isRecord(option)) continue;
    for (const member of OPTION_AVAILABILITY_MEMBERS) {
      if (Object.hasOwn(option, member)) stated.add(`\`${member}\``);
    }
  }
  if (stated.size === 0) {
    return '`options` and `optionSource` are two authorities for one value domain, not both: remove `options` to keep the dynamic source, or remove `optionSource` to keep the static list';
  }
  return `${label} takes its codes from \`optionSource\` and its \`options\` state ${[...stated].join(', ')}; availability and alternatives are a declaration about codes the document declares, and a dynamically sourced code has none to evaluate — remove \`optionSource\` to keep the declared codes and their availability, or remove \`options\` and the availability they state to keep the dynamic source`;
}

/**
 * The member-admissibility refusals the metaschema states as `allOf`/`not` pairs, plus the
 * members it requires conditionally, restated with the member, the admitted kinds and the repair.
 *
 * These run before the metaschema because the generic `not` error is what an author would
 * otherwise receive, and the metaschema cannot say which member caused it or what to write
 * instead. Each check therefore also names the clause it supersedes, so the caller can suppress
 * that one generic reason while keeping every other reason the document has. The metaschema
 * clause remains the backstop: this pass adds no admission the contract does not already state.
 */
export function memberAdmissibilityDiagnostics(
  document: unknown,
): readonly MemberAdmissibilityDiagnostic[] {
  if (!isRecord(document)) return [];
  const refusals: MemberAdmissibilityDiagnostic[] = [];

  const visitFields = (fields: readonly unknown[], path: readonly (string | number)[]): void => {
    fields.forEach((field, index) => {
      if (!isRecord(field)) return;
      const owner = [...path, index];
      const rawFieldId = textAt(field, 'fieldId');
      const fieldId = rawFieldId === undefined ? 'this field' : boundedDiagnosticLabel(rawFieldId);
      if (field['options'] !== undefined && field['optionSource'] !== undefined) {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'optionSource',
            optionAuthorityDetail(
              field,
              rawFieldId === undefined ? fieldId : `field \`${fieldId}\``,
            ),
            [13],
          ),
        );
      }
      // `MODEL-2.1.16` gives a field one requirement: `required` compiles the generated
      // `required` rule with a constant, and `requiredWhen` compiles that same rule with a
      // condition. Both members would state it twice, which the metaschema refuses as a bare
      // `not`; this names the pair and the member to remove.
      if (field['required'] !== undefined && field['requiredWhen'] !== undefined) {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'requiredWhen',
            '`required` and `requiredWhen` state one requirement twice, not both: a field declares either an unconditional requirement (`required`) or a conditional one (`requiredWhen`) — remove `required` to keep the condition, or remove `requiredWhen` to keep the unconditional one',
            [33],
          ),
        );
      }
      // A blank condition is not a condition: `""` satisfies the metaschema's `minLength` for an
      // expression slot and compiles to no rule at all, while a whitespace-only string parses to
      // no expression. Either way the authored requirement or reveal silently does nothing, so
      // the member is refused here with the two spellings that state the intent.
      for (const member of ['requiredWhen', 'visibleWhen'] as const) {
        const condition = field[member];
        if (typeof condition !== 'string' || condition.trim() !== '') continue;
        refusals.push(
          memberRefusal(
            document,
            owner,
            member,
            member === 'requiredWhen'
              ? `field \`${fieldId}\` states no condition for \`requiredWhen\`; name the condition that makes the field required (for example \`f_service == "premium"\`), or declare \`required: true\` when the field is always required`
              : `field \`${fieldId}\` states no condition for \`visibleWhen\`; name the condition that reveals the field (for example \`f_service == "premium"\`), or remove \`visibleWhen\` when the field is always shown`,
            [],
          ),
        );
      }
      const control = textAt(field, 'control');
      if (field['covers'] !== undefined && control !== 'signature_capture') {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'covers',
            `\`covers\` is admitted only on a \`signature_capture\` field, because it states the targets that signature binds; \`${fieldId}\` ${
              control === undefined
                ? 'declares no control'
                : `declares control \`${boundedDiagnosticLabel(control)}\``
            }, so remove \`covers\` or declare the field as \`signature_capture\``,
            [14],
          ),
        );
      }
      // `covers` is mandatory on a signature capture, not merely admitted: a signature only
      // binds what its coverage declares, so a capture with no list states nothing a verifier
      // could recompute. The metaschema's `then.required` is the backstop; this names the
      // member and the repair instead of leaving the author with the keyword.
      if (control === 'signature_capture' && field['covers'] === undefined) {
        refusals.push({
          diagnostic: {
            code: 'SCHEMA_INVALID',
            path: documentPath(pointerOf(owner), document),
            detail: `signature field \`${fieldId}\` declares no \`covers\` list; state the fields and context roots this signature binds, naming each declared \`fieldId\` in binding order`,
            keyword: 'required',
            instancePath: owner,
            repairStated: true,
          },
          owner,
          supersededClauses: [14],
        });
      }
      const primitive = textAt(field, 'primitive');
      const primitiveLabel = boundedDiagnosticLabel(String(primitive));
      mediaConstraintRefusals(document, owner, field, primitive, fieldId, refusals);
      if (primitive !== 'array') {
        for (const member of ['rowsFrom', 'rowsFromSource'] as const) {
          if (field[member] === undefined) continue;
          refusals.push(
            memberRefusal(
              document,
              owner,
              member,
              `\`${member}\` sizes an \`array\` field; field \`${fieldId}\` is ${articleForPrimitive(primitive)} \`${primitiveLabel}\` value — move the row-count source to the array it describes`,
              [34],
            ),
          );
        }
      }
      quantityUnitsRefusals(document, owner, field, primitive, `field \`${fieldId}\``, refusals);
      durationUnitRefusals(document, owner, field, primitive, `field \`${fieldId}\``, refusals);
      const items = field['items'];
      if (isRecord(items)) {
        quantityUnitsRefusals(
          document,
          [...owner, 'items'],
          items,
          textAt(items, 'primitive'),
          `item declaration of field \`${fieldId}\``,
          refusals,
        );
        durationUnitRefusals(
          document,
          [...owner, 'items'],
          items,
          textAt(items, 'primitive'),
          `item declaration of field \`${fieldId}\``,
          refusals,
        );
      }
      if (field['minItems'] !== undefined && primitive !== 'array') {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'minItems',
            `\`minItems\` counts entries; field \`${fieldId}\` holds one \`${primitiveLabel}\` value — ${countAlternative(primitive, 'minimum')}`,
            [16],
          ),
        );
      }
      if (field['maxItems'] !== undefined && primitive !== 'array') {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'maxItems',
            `\`maxItems\` counts entries; field \`${fieldId}\` holds one \`${primitiveLabel}\` value — ${countAlternative(primitive, 'maximum')}`,
            [16],
          ),
        );
      }
      if (field['maxScale'] !== undefined && primitive !== 'decimal') {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'maxScale',
            `\`maxScale\` bounds the fractional digits of a \`decimal\` value; field \`${fieldId}\` is ${articleForPrimitive(primitive)} \`${primitiveLabel}\` ${primitive === 'money' || primitive === 'quantity' ? 'field, which states its fractional digits in `scale` — declare `maxScale` on a `decimal` field' : primitive === 'integer' ? 'field, which carries no fractional part — use a `decimal` field when a fraction is needed' : 'value — declare `maxScale` on a `decimal` field'}`,
            [38],
          ),
        );
      }
      if (
        typeof field['maxScale'] === 'number' &&
        Number.isSafeInteger(field['maxScale']) &&
        field['maxScale'] > DECIMAL_PRECISION
      ) {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'maxScale',
            `\`maxScale\` is ${String(field['maxScale'])} on field \`${fieldId}\`; a decimal carries at most ${String(DECIMAL_PRECISION)} significant digits — state a bound at or below ${String(DECIMAL_PRECISION)}`,
            [38],
          ),
        );
      }
      if (field['minimum'] !== undefined && primitive === 'array') {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'minimum',
            `\`minimum\` bounds a value; field \`${fieldId}\` is a list of entries — did you mean \`minItems\`?`,
            [17],
          ),
        );
      }
      if (field['maximum'] !== undefined && primitive === 'array') {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'maximum',
            `\`maximum\` bounds a value; field \`${fieldId}\` is a list of entries — did you mean \`maxItems\`?`,
            [17],
          ),
        );
      }
      if (field['minLength'] !== undefined && primitive !== 'string') {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'minLength',
            `\`minLength\` counts the characters of a string; field \`${fieldId}\` is ${articleForPrimitive(primitive)} ${primitiveLabel} value${primitive === 'array' ? ' — did you mean `minItems`?' : ''}`,
            [22],
          ),
        );
      }
      if (field['maxLength'] !== undefined && primitive !== 'string') {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'maxLength',
            `\`maxLength\` counts the characters of a string; field \`${fieldId}\` is ${articleForPrimitive(primitive)} ${primitiveLabel} value${primitive === 'array' ? ' — did you mean `maxItems`?' : ''}`,
            [22],
          ),
        );
      }
      visitFields(listAt(field, 'fields'), [...owner, 'fields']);
    });
  };
  visitFields(listAt(document, 'fields'), ['fields']);

  // A context root declares the same value domain a field does, `CTX-3.1.6`, so the same
  // units/unit/pair checks apply. The root's value comes from the host, which makes an
  // unenforceable domain the one claim a reader cannot repair later.
  const context = document['context'];
  if (isRecord(context)) {
    listAt(context, 'roots').forEach((root, index) => {
      if (!isRecord(root)) return;
      const owner: readonly (string | number)[] = ['context', 'roots', index];
      const primitive = textAt(root, 'primitive');
      const path = textAt(root, 'path') ?? '$';
      const label = `context root \`${boundedDiagnosticLabel(path)}\``;
      moneyDomainRefusals(document, owner, root, primitive, label, refusals);
      quantityUnitsRefusals(document, owner, root, primitive, label, refusals);
      durationUnitRefusals(document, owner, root, primitive, label, refusals);
      const items = root['items'];
      if (isRecord(items)) {
        quantityUnitsRefusals(
          document,
          [...owner, 'items'],
          items,
          textAt(items, 'primitive'),
          `item declaration of ${label}`,
          refusals,
        );
        durationUnitRefusals(
          document,
          [...owner, 'items'],
          items,
          textAt(items, 'primitive'),
          `item declaration of ${label}`,
          refusals,
        );
      }
    });
  }

  listAt(document, 'rules').forEach((rule, index) => {
    if (!isRecord(rule)) return;
    const kind = textAt(rule, 'kind');
    if (kind === undefined) return;
    const kindLabel = boundedDiagnosticLabel(kind);
    const rawRuleId = textAt(rule, 'ruleId');
    const ruleId = boundedDiagnosticLabel(rawRuleId ?? `$.rules[${String(index)}]`);
    const owner: readonly (string | number)[] = ['rules', index];
    // A note is documentation, and documentation that states nothing is noise: a blank note
    // would sit in the artifact as an empty explanation, and one past the bound is an essay
    // where the contract admits a note. Both are refused at the member with the bound stated.
    const note = rule['note'];
    if (typeof note === 'string') {
      const trimmed = note.trim();
      if (trimmed === '') {
        refusals.push(
          memberRefusal(
            document,
            owner,
            'note',
            `a \`note\` documents why rule \`${ruleId}\` exists; this one is blank after trimming, so it documents nothing — write the reason in 1 to 500 characters, or remove \`note\``,
            [],
          ),
        );
      } else {
        const length = Array.from(trimmed).length;
        if (length > 500) {
          refusals.push(
            memberRefusal(
              document,
              owner,
              'note',
              `a \`note\` documents why rule \`${ruleId}\` exists in 1 to 500 characters after trimming; this one is ${String(length)} — shorten it to the reason, or move the explanation to the authoring file`,
              [],
            ),
          );
        }
      }
    }
    if (rule['fieldIds'] !== undefined && kind !== 'visible' && kind !== 'enabled') {
      refusals.push(
        memberRefusal(
          document,
          owner,
          'fieldIds',
          `\`fieldIds\` is admitted only on a \`visible\` or \`enabled\` record-scoped rule, which decides several targets at once; a \`${kindLabel}\` rule decides one field in \`fieldId\`, so remove \`fieldIds\`, or declare a record-scoped \`visible\` or \`enabled\` rule`,
          [9, 10],
        ),
      );
    }
    if (rule['reasons'] !== undefined && kind !== 'screen') {
      refusals.push(
        memberRefusal(
          document,
          owner,
          'reasons',
          `\`reasons\` is admitted only on a \`screen\` rule, where each reason is a declared screen outcome; a \`${kindLabel}\` rule raises one message, so remove \`reasons\`, or declare the rule as \`kind: "screen"\``,
          [5],
        ),
      );
    }
    if (rule['gate'] !== undefined && kind !== 'gate') {
      refusals.push(
        memberRefusal(
          document,
          owner,
          'gate',
          `\`gate\` is admitted only on a \`gate\` rule; a \`${kindLabel}\` rule's expression is its own condition, so remove \`gate\`, or declare the rule as \`kind: "gate"\``,
          [7],
        ),
      );
    }
    // A verdict names a failure a host can clear; a kind that states a branch decides nothing a
    // host could act on, so an alternative to it names no failure. The metaschema admits the member
    // on every rule because the kind is one `if` away; the refusal is here, where the kind is known.
    if (rule['suggests'] !== undefined && kind !== 'validate') {
      refusals.push(
        memberRefusal(
          document,
          owner,
          'suggests',
          `\`suggests\` is admitted only on a \`validate\` rule, where each alternative names a change set that clears the failure; a \`${kindLabel}\` rule states a branch rather than a verdict, so an alternative to it names nothing a host could offer — remove \`suggests\`, or declare the rule as \`kind: "validate"\``,
          [],
        ),
      );
    }
    // An alternative set that holds nothing offers nothing, and an alternative with no operation
    // writes nothing (`RULES-6.1.1`). The metaschema states both as `minItems`, whose generic
    // sentence names no repair; the two refusals below state it, at the member an author can fill.
    // Only a `validate` rule reaches them: the member is refused outright on every other kind, and
    // one cause must not be reported twice.
    const suggests = rule['suggests'];
    if (kind === 'validate' && Array.isArray(suggests)) {
      if (suggests.length === 0) {
        refusals.push(
          locatedRefusal(
            document,
            [...owner, 'suggests'],
            `rule \`${ruleId}\` declares \`suggests\` with no alternative; an alternative set with nothing in it offers a host nothing, so state one alternative with its \`labelKey\` and the operations that clear the failure, or remove \`suggests\``,
          ),
        );
      }
      suggests.forEach((entry, suggestionIndex) => {
        if (!isRecord(entry)) return;
        const operations = entry['operations'];
        if (!Array.isArray(operations) || operations.length > 0) return;
        refusals.push(
          locatedRefusal(
            document,
            [...owner, 'suggests', suggestionIndex, 'operations'],
            `alternative ${String(suggestionIndex + 1)} of rule \`${ruleId}\` declares no operation; an alternative that writes nothing offers a host nothing, so state at least one \`value\`, \`null\`, \`remove\`, \`append\` or \`removeRow\` operation, or remove the alternative`,
          ),
        );
      });
    }
    // `ACCESS-6.1.2`: a hard gate always blocks, so it declares no read-only policy. A policy it
    // did declare could only be ignored, while still taking part in the rule's hash — an author
    // who wrote `warn` would believe the gate can let a refusal through.
    const gate = rule['gate'];
    if (
      kind === 'gate' &&
      isRecord(gate) &&
      gate['hard'] === true &&
      gate['onReadOnlyError'] !== undefined
    ) {
      refusals.push(
        memberRefusal(
          document,
          [...owner, 'gate'],
          'onReadOnlyError',
          `\`onReadOnlyError\` is admitted only on a non-hard gate: a hard gate always blocks, so it declares no read-only policy; remove \`onReadOnlyError\` from gate \`${boundedDiagnosticLabel(rawRuleId ?? '$')}\`, or set \`"hard": false\``,
          [],
        ),
      );
    }
  });

  return refusals;
}

/** A stable key for one `options[].code`, which the metaschema admits as a string or an integer. */
function optionCodeKey(code: string | number): string {
  return `${typeof code}:${String(code)}`;
}

/** Every field a `compute` or `defaultCompute` rule writes. */
function computedFieldIds(document: Record<string, unknown>): ReadonlySet<string> {
  const computed = new Set<string>();
  for (const rule of listAt(document, 'rules')) {
    if (!isRecord(rule)) continue;
    const kind = textAt(rule, 'kind');
    if (kind === undefined || !WRITER_KINDS.has(kind)) continue;
    const fieldId = textAt(rule, 'fieldId');
    if (fieldId !== undefined) computed.add(fieldId);
  }
  return computed;
}

/**
 * One rule that writes a field, as the duplicate check sees it.
 */
interface DeclaredWriter {
  readonly index: number;
  readonly ruleId: string;
  /** The declaration whose value the rule produces. */
  readonly written: string;
  /** The rule member that names the written declaration. */
  readonly member: 'fieldId' | 'targetFieldId';
}

/** How a refusal names the declaration a writer produces, and the array whose row holds it. */
function describeTarget(declared: ReadonlyMap<string, FieldDeclaration>, fieldId: string): string {
  const array = declared.get(fieldId)?.rowArray;
  return array === undefined ? `\`${fieldId}\`` : `\`${fieldId}\`, a member of array \`${array}\``;
}

/**
 * Two rules writing one field must be refused rather than resolved by position: the report
 * would otherwise carry two values for one field and the host would have to pick the one it
 * read first.
 *
 * A writer is keyed by the declaration whose value it produces: two item writers of one array
 * may write different members, and each owns its own. A writer of a container owns everything
 * the container holds, because the container's value carries its members — so a container
 * writer and a writer of one of its members are two writers of one value, whether the
 * container is a record or the row member an item writer addresses.
 */
function duplicateWriters(
  document: Record<string, unknown>,
  declared: ReadonlyMap<string, FieldDeclaration>,
): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  const writers: DeclaredWriter[] = [];
  listAt(document, 'rules').forEach((rule, index) => {
    if (!isRecord(rule)) return;
    const kind = textAt(rule, 'kind');
    if (kind === undefined || !WRITER_KINDS.has(kind)) return;
    const fieldId = textAt(rule, 'fieldId');
    if (fieldId === undefined) return;
    const itemTarget = textAt(rule, 'scope') === 'item' ? textAt(rule, 'targetFieldId') : undefined;
    // A target-less item writer is refused for the missing target; keying it here as well
    // would report a second defect for the one cause.
    if (textAt(rule, 'scope') === 'item' && itemTarget === undefined) return;
    // A writer outside `item` scope that names a row member is refused by
    // `writerRowMemberDiagnostics` for the same reason: one cause, one refusal.
    if (textAt(rule, 'scope') !== 'item' && declared.get(fieldId)?.rowArray !== undefined) {
      return;
    }
    const ruleId = textAt(rule, 'ruleId') ?? `$.rules[${String(index)}]`;
    writers.push({
      index,
      ruleId,
      written: itemTarget ?? fieldId,
      member: itemTarget === undefined ? 'fieldId' : 'targetFieldId',
    });
  });

  // The duplicate is the first earlier writer of the same declaration, of an ancestor of it, or
  // of a descendant of it. Indexing the writers already seen by what they write — and each
  // writer under the ancestors it sits below — answers those three questions with a handful of
  // map hits. Comparing every writer with every earlier one made the check the writers squared,
  // and a document of computed columns is exactly where that showed.
  const firstByWritten = new Map<string, DeclaredWriter>();
  const firstBelow = new Map<string, DeclaredWriter>();
  writers.forEach((writer) => {
    const ancestors = declared.get(writer.written)?.ancestors ?? [];
    let earlier: DeclaredWriter | undefined;
    const take = (candidate: DeclaredWriter | undefined): void => {
      if (candidate === undefined) return;
      if (earlier === undefined || candidate.index < earlier.index) earlier = candidate;
    };
    take(firstByWritten.get(writer.written));
    for (const ancestor of ancestors) take(firstByWritten.get(ancestor));
    take(firstBelow.get(writer.written));
    // Registered after the lookup so a writer never matches itself, and only when absent so
    // each map keeps the earliest writer that states the fact.
    noteWriterComparison();
    if (!firstByWritten.has(writer.written)) firstByWritten.set(writer.written, writer);
    for (const ancestor of ancestors) {
      if (!firstBelow.has(ancestor)) firstBelow.set(ancestor, writer);
    }
    if (earlier === undefined) return;
    const container =
      earlier.written === writer.written
        ? undefined
        : ancestors.includes(earlier.written)
          ? earlier.written
          : writer.written;
    // The report names the second writer, because that is the declaration the author can
    // move or delete; the detail names both spells and which one holds the other.
    const earlierHolds = container !== undefined && earlier.written === container;
    const containerRule = earlierHolds ? earlier : writer;
    const memberRule = earlierHolds ? writer : earlier;
    diagnostics.push({
      code: 'DUPLICATE_WRITER',
      path: `$.rules[${String(writer.index)}].${writer.member}`,
      detail:
        container === undefined
          ? `rule \`${writer.ruleId}\` and rule \`${earlier.ruleId}\` both write ${describeTarget(declared, writer.written)}; one rule owns each value, so a second writer is a compile error`
          : `rule \`${containerRule.ruleId}\` writes ${describeTarget(declared, containerRule.written)} and owns everything the container holds, while rule \`${memberRule.ruleId}\` writes ${describeTarget(declared, memberRule.written)}, which the container's value carries; one rule owns each value, so a container writer and a member writer cannot both exist`,
    });
  });
  return diagnostics;
}

/**
 * Every declared fieldId in the document, nested declarations included.
 */
function declaredFieldIds(document: Record<string, unknown>): ReadonlySet<string> {
  const ids = new Set<string>();
  const visit = (fields: readonly unknown[]): void => {
    for (const field of fields) {
      if (!isRecord(field)) continue;
      const fieldId = textAt(field, 'fieldId');
      if (fieldId !== undefined) ids.add(fieldId);
      visit(listAt(field, 'fields'));
    }
  };
  visit(listAt(document, 'fields'));
  return ids;
}

/**
 * The array each row-scoped declaration belongs to, keyed by `fieldId`.
 *
 * A member of an `array` is only readable with the row it belongs to, so a `covers` entry —
 * which carries no `rowKey` — cannot name it: the one stored target that could satisfy the
 * declaration reads nothing. The container is the declaration that binds the whole list.
 */
function arrayMemberDeclarations(document: Record<string, unknown>): ReadonlyMap<string, string> {
  const containers = new Map<string, string>();
  const visit = (fields: readonly unknown[], inside: string | undefined): void => {
    for (const field of fields) {
      if (!isRecord(field)) continue;
      const fieldId = textAt(field, 'fieldId');
      if (fieldId !== undefined && inside !== undefined) containers.set(fieldId, inside);
      const container = textAt(field, 'primitive') === 'array' ? (fieldId ?? inside) : inside;
      visit(listAt(field, 'fields'), container);
    }
  };
  visit(listAt(document, 'fields'), undefined);
  return containers;
}

/**
 * The coverage a `signature_capture` field declares.
 *
 * A signature binds values, so its declared coverage has to name values this document
 * declares, and it must not name the signature itself: the value behind that target contains
 * the digest of the coverage, so covering it would make the binding depend on its own result.
 * A target declared inside an array is refused for the same kind of reason: a declaration
 * names a field and never a row, so the container is the only target that can bind its rows.
 * The absent and the empty list are refused by the closed metaschema before this check runs —
 * a `signature_capture` field must declare at least one target. Whether the
 * `digest(...)` the artifact verifies the signature with binds the same targets is checked
 * where expressions are compiled, because a target list is an expression and this pass reads
 * declarations only.
 */
function signatureCoverageDiagnostics(
  document: Record<string, unknown>,
): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  const declared = declaredFieldIds(document);
  const arrayMembers = arrayMemberDeclarations(document);
  const visit = (fields: readonly unknown[], path: string, ancestors: readonly string[]): void => {
    fields.forEach((field, index) => {
      if (!isRecord(field)) return;
      const at = `${path}[${String(index)}]`;
      const fieldId = textAt(field, 'fieldId');
      listAt(field, 'covers').forEach((target, targetIndex) => {
        if (typeof target !== 'string') return;
        const targetAt = `${at}.covers[${String(targetIndex)}]`;
        const targetLabel = boundedDiagnosticLabel(target);
        if (target === fieldId) {
          diagnostics.push({
            code: 'SIGNATURE_COVERAGE',
            path: targetAt,
            detail: `signature field \`${targetLabel}\` covers itself; a signature cannot bind the value that carries its own digest`,
          });
          return;
        }
        if (ancestors.includes(target)) {
          diagnostics.push({
            code: 'SIGNATURE_COVERAGE',
            path: targetAt,
            detail: `signature field \`${boundedDiagnosticLabel(fieldId ?? at)}\` is declared inside \`${targetLabel}\` and cannot cover its own container; a signature cannot bind the value that carries its own digest`,
          });
          return;
        }
        if (!declared.has(target)) {
          diagnostics.push({
            code: 'SIGNATURE_COVERAGE',
            path: targetAt,
            detail: `covers \`${targetLabel}\`, which this document does not declare; a signature can only bind the values of a declared field`,
          });
          return;
        }
        const container = arrayMembers.get(target);
        if (container === undefined) return;
        const containerLabel = boundedDiagnosticLabel(container);
        diagnostics.push({
          code: 'SIGNATURE_COVERAGE',
          path: targetAt,
          detail: `covers \`${targetLabel}\`, a member of the array \`${containerLabel}\`; a declared target names a field, never a row, so declare \`${containerLabel}\` itself — its value is the whole list`,
        });
      });
      const nextAncestors = fieldId === undefined ? ancestors : [...ancestors, fieldId];
      visit(listAt(field, 'fields'), `${at}.fields`, nextAncestors);
    });
  };
  visit(listAt(document, 'fields'), '$.fields', []);
  return diagnostics;
}

/**
 * Refuses a writer or a `required` rule outside `item` scope that names a row member,
 * `RULES-1.1.4` `RULES-1.1.11`.
 *
 * A member of an array holds one value per row and none of its own, so a `field`- or
 * `record`-scoped writer naming it cannot say which row's value it produced, and a
 * `field`-scoped requirement cannot say which row it constrains — its expression runs once
 * against the record and the row facts never see it. `item` scope with `targetFieldId` is the
 * one spelling of both in v1, and a writer of the container itself is the other; both are named
 * in the refusal so the author has a repair.
 */
function writerRowMemberDiagnostics(
  rule: Record<string, unknown>,
  at: string,
  ruleId: string,
  sites: ReadonlyMap<string, FieldDeclaration>,
): readonly SchemaDiagnostic[] {
  const kind = textAt(rule, 'kind');
  if (kind === undefined || !ROW_MEMBER_FORBIDDEN_KINDS.has(kind)) return [];
  const scope = textAt(rule, 'scope');
  if (scope === undefined || scope === 'item') return [];
  const fieldId = textAt(rule, 'fieldId');
  if (fieldId === undefined) return [];
  const array = sites.get(fieldId)?.rowArray;
  if (array === undefined) return [];
  const detail =
    kind === 'required'
      ? `rule \`${ruleId}\` constrains \`${fieldId}\`, a member of array \`${array}\`, at \`${scope}\` scope; a requirement that holds once per row is stated by an \`item\`-scoped rule, so declare \`scope: "item"\` with \`fieldId: "${array}"\` and \`targetFieldId: "${fieldId}"\``
      : `rule \`${ruleId}\` writes \`${fieldId}\`, a member of array \`${array}\`, at \`${scope}\` scope; a value that exists once per row is written by an \`item\`-scoped rule, so declare \`scope: "item"\` with \`fieldId: "${array}"\` and \`targetFieldId: "${fieldId}"\`, or write the container \`${array}\` itself`;
  return [{ code: 'INVALID_RULE_SCOPE', path: `${at}.fieldId`, detail }];
}

/**
 * Whether one `item`-scope rule declares the target the contract admits, `RULES-1.1.11`.
 *
 * An item writer, `required` or `enabled` rule must name the direct member of the row it
 * writes or constrains, and that array must be top level in v1: a row identity nested inside
 * another array is a composite target this version does not state, so the rule is refused
 * rather than left to write a row no report can address. A `validate` rule may omit the
 * target and speak about the row as a whole.
 */
function itemScopeDiagnostics(
  rule: Record<string, unknown>,
  at: string,
  ruleId: string,
  sites: ReadonlyMap<string, FieldDeclaration>,
): readonly SchemaDiagnostic[] {
  if (textAt(rule, 'scope') !== 'item') return [];
  const fieldId = textAt(rule, 'fieldId');
  if (fieldId === undefined) return [];
  const site = sites.get(fieldId);
  if (site === undefined || textAt(site.field, 'primitive') !== 'array') return [];
  if (site.arrays.length > 0) {
    return [
      {
        code: 'INVALID_RULE_SCOPE',
        path: `${at}.fieldId`,
        detail: NESTED_ITEM_ARRAY_DETAIL,
      },
    ];
  }
  // An array a record holds is declared, but not at the top level the clause requires: its
  // rows sit on a declaration path inside that record. Refused here rather than left to the
  // expression pass, which would report the id as an undeclared array and so name neither the
  // real cause nor a repair.
  const container = site.ancestors[site.ancestors.length - 1];
  if (container !== undefined) {
    return [
      {
        code: 'INVALID_RULE_SCOPE',
        path: `${at}.fieldId`,
        detail: `rule \`${ruleId}\` is item-scoped on \`${fieldId}\`, which \`${container}\` holds; an item-scoped rule addresses a top-level array in v1, so declare this array at the top level or remove the item-scoped rule`,
      },
    ];
  }
  const kind = textAt(rule, 'kind');
  const targetFieldId = textAt(rule, 'targetFieldId');
  if (targetFieldId === undefined) {
    if (kind === undefined || !ITEM_TARGET_KINDS.has(kind)) return [];
    const verb = kind === 'required' || kind === 'enabled' ? 'constrains' : 'writes';
    return [
      {
        code: 'INVALID_RULE_SCOPE',
        path: `${at}.targetFieldId`,
        detail: `rule \`${ruleId}\` is a \`${kind}\` rule at \`item\` scope and declares no \`targetFieldId\`; an item-scoped \`${kind}\` rule must declare the row member it ${verb}`,
      },
    ];
  }
  const members = listAt(site.field, 'fields').filter(isRecord);
  if (!members.some((member) => textAt(member, 'fieldId') === targetFieldId)) {
    const targetSite = sites.get(targetFieldId);
    // A target reached through an array inside this array's row is the nested case the
    // clause names once: the boundary, not the member, is what an author has to move.
    const crossesInnerArray =
      targetSite !== undefined &&
      targetSite.rowArray !== undefined &&
      targetSite.rowArray !== fieldId &&
      targetSite.arrays.includes(fieldId);
    return [
      {
        code: 'INVALID_RULE_SCOPE',
        path: `${at}.targetFieldId`,
        detail: crossesInnerArray
          ? NESTED_ITEM_ARRAY_DETAIL
          : `rule \`${ruleId}\` names \`${targetFieldId}\` as its target, which is not a direct member of array \`${fieldId}\`; an item-scoped rule writes or constrains one member declared on that array's item declaration`,
      },
    ];
  }
  // A natural key identifies the row rather than holding a value a rule has any business
  // writing or constraining, so targeting it would let a rule rewrite row identity.
  const rowKey = isRecord(site.field['rowKey']) ? site.field['rowKey'] : undefined;
  if (
    rowKey !== undefined &&
    textAt(rowKey, 'mode') === 'natural' &&
    textAt(rowKey, 'fieldId') === targetFieldId
  ) {
    return [
      {
        code: 'INVALID_RULE_SCOPE',
        path: `${at}.targetFieldId`,
        detail: `rule \`${ruleId}\` targets \`${targetFieldId}\`, the natural row key of array \`${fieldId}\`; a row key identifies the row and cannot be written or constrained by an item-scoped rule`,
      },
    ];
  }
  // A `defaultCompute` keeps a stored value only while a companion is active, and an item
  // writer's companion is read as `$it.<overrideFieldId>`: a top-level record would be
  // invisible to that read, so the authority would silently never apply.
  if (kind === 'defaultCompute') {
    const override = textAt(rule, 'overrideFieldId');
    if (
      override !== undefined &&
      !members.some((member) => textAt(member, 'fieldId') === override)
    ) {
      return [
        {
          code: 'INVALID_RULE_SCOPE',
          path: `${at}.overrideFieldId`,
          detail: `rule \`${ruleId}\` names \`${override}\` as its \`overrideFieldId\`, which is not a direct member of array \`${fieldId}\`; an item-scoped \`defaultCompute\` keeps its stored value through a companion member of the same row`,
        },
      ];
    }
  }
  return [];
}

/** Whether a field's governed annotations mark it deprecated, `EVOL-3.1.3`. */
function isDeprecated(field: Record<string, unknown> | undefined): boolean {
  const annotations = field?.['annotations'];
  return isRecord(annotations) && annotations['deprecated'] === true;
}

/** The primitives that admit a value bound, `MODEL-2.1.16`. */
const BOUNDED_PRIMITIVES: ReadonlySet<string> = new Set([
  'integer',
  'decimal',
  'money',
  'date',
  'instant',
  'time',
  'quantity',
]);

/** The text a bound is stated in: canonical decimal text for a decimal field, else the value. */
function boundText(bound: unknown): string {
  return typeof bound === 'string' ? bound : String(bound);
}

/**
 * Whether `minimum` does not exceed `maximum` in the field's own domain.
 *
 * A `decimal` field states its bounds as canonical decimal text, and text does not compare the
 * way numbers do (`"10"` sorts before `"2"`), so the two spellings are parsed before the one
 * comparison. Every other bounded primitive compares its own domain: numbers numerically, and
 * canonical date/instant text lexicographically because the spelling is fixed-width.
 */
function boundsAreOrdered(
  primitive: string | undefined,
  minimum: unknown,
  maximum: unknown,
): boolean {
  if (primitive === 'decimal' || primitive === 'quantity') {
    const low = tryDecimalString(boundText(minimum));
    const high = tryDecimalString(boundText(maximum));
    if (low !== undefined && high !== undefined) return compareDecimalTexts(low, high) <= 0;
  }
  return (
    (typeof minimum === 'number' && typeof maximum === 'number' && minimum <= maximum) ||
    (typeof minimum === 'string' && typeof maximum === 'string' && minimum <= maximum)
  );
}

/**
 * The declaration members that compile down to a rule, checked where a JSON Schema keyword
 * cannot state the relation: the member only means something on one kind of field, and a pair
 * of bounds only means something in order.
 *
 * The refusal names the member and the field's kind, because `minItems` on a scalar and
 * `minimum` on an array are the two mistakes the vocabulary invites. A member silently ignored
 * would ship a form whose authored bound never ran.
 */
function declarationMemberDiagnostics(
  document: Record<string, unknown>,
  declared: ReadonlyMap<string, FieldDeclaration>,
): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  const refuseAt = (
    path: string,
    detail: string,
    code: SchemaDiagnostic['code'] = 'SCHEMA_INVALID',
  ): void => {
    diagnostics.push({ code, path, detail });
  };
  for (const declaration of declared.values()) {
    const field = declaration.field;
    const primitive = textAt(field, 'primitive');
    const at = declaration.path;
    const fieldId = textAt(field, 'fieldId') ?? at;
    const isArray = primitive === 'array';
    const arrayInsideArray = declaration.rowArray !== undefined;
    const itemMember = declaration.rowArray !== undefined;

    if (
      typeof field['minLength'] === 'number' &&
      typeof field['maxLength'] === 'number' &&
      field['minLength'] > field['maxLength']
    ) {
      refuseAt(
        `${at}.minLength`,
        `\`minLength\` is ${String(field['minLength'])} and \`maxLength\` is ${String(field['maxLength'])} on field \`${fieldId}\`; a string cannot need more characters than it permits — set \`minLength\` at or below \`maxLength\``,
      );
    }
    if (field['required'] === true && field['requiredWhen'] !== undefined) {
      refuseAt(
        `${at}.requiredWhen`,
        `field \`${fieldId}\` states both \`required: true\` and \`requiredWhen\`; state one requirement, because two rules with one id would make the report ambiguous — use \`requiredWhen\` for a condition, or \`required: true\` for none`,
      );
    }
    if (
      (field['minimum'] !== undefined || field['maximum'] !== undefined) &&
      primitive !== undefined &&
      !isArray &&
      !BOUNDED_PRIMITIVES.has(primitive)
    ) {
      for (const member of ['minimum', 'maximum'] as const) {
        if (field[member] === undefined) continue;
        refuseAt(
          `${at}.${member}`,
          `\`${member}\` bounds the value of a numeric or date field; field \`${fieldId}\` is ${articleForPrimitive(primitive)} ${primitive} value, so it declares no \`${member}\``,
        );
      }
    }

    const minItems = field['minItems'];
    const maxItems = field['maxItems'];
    if (
      typeof minItems === 'number' &&
      typeof maxItems === 'number' &&
      Number.isSafeInteger(minItems) &&
      Number.isSafeInteger(maxItems) &&
      minItems > maxItems
    ) {
      refuseAt(
        `${at}.minItems`,
        `\`minItems\` is ${String(minItems)} and \`maxItems\` is ${String(maxItems)} on field \`${fieldId}\`; a list cannot need more entries than it permits — set \`minItems\` at or below \`maxItems\``,
      );
    }

    const minimum = field['minimum'];
    const maximum = field['maximum'];
    if (minimum !== undefined && maximum !== undefined) {
      // A validated document states both bounds in the field's own domain, so one comparison is
      // enough: decimal text compares numerically, other numbers numerically, and canonical
      // date/instant text lexicographically.
      if (!boundsAreOrdered(primitive, minimum, maximum)) {
        refuseAt(
          `${at}.minimum`,
          `\`minimum\` is greater than \`maximum\` on field \`${fieldId}\`; the smallest allowed value cannot exceed the largest — set \`minimum\` at or below \`maximum\``,
        );
      }
    }

    if ((primitive === 'integer' || primitive === 'money') && minimum !== undefined) {
      if (typeof minimum !== 'number' || !Number.isSafeInteger(minimum)) {
        refuseAt(
          `${at}.minimum`,
          `\`minimum\` on ${articleForPrimitive(primitive)} ${String(primitive)} field is a whole ${primitive === 'money' ? 'minor-unit count' : 'number'}; field \`${fieldId}\` declares ${String(minimum)}, which is not a safe integer`,
        );
      }
    }
    if ((primitive === 'integer' || primitive === 'money') && maximum !== undefined) {
      if (typeof maximum !== 'number' || !Number.isSafeInteger(maximum)) {
        refuseAt(
          `${at}.maximum`,
          `\`maximum\` on ${articleForPrimitive(primitive)} ${String(primitive)} field is a whole ${primitive === 'money' ? 'minor-unit count' : 'number'}; field \`${fieldId}\` declares ${String(maximum)}, which is not a safe integer`,
        );
      }
    }
    for (const member of ['minimum', 'maximum'] as const) {
      const bound = field[member];
      if (bound === undefined) continue;
      // Restricted JSON carries no non-integer number, so a `decimal` bound is authored as
      // canonical decimal text; a whole bound may still be a JSON number. Either way, the text
      // is what the bound literal is built from, and a spelling the brand refuses is refused
      // here rather than minted into an artifact the runtime cannot compare.
      if (
        (primitive === 'decimal' || primitive === 'quantity') &&
        tryDecimalString(boundText(bound)) === undefined
      ) {
        refuseAt(
          `${at}.${member}`,
          `\`${member}\` on ${String(primitive)} field \`${fieldId}\` must be canonical decimal text; \`${boundedDiagnosticLabel(boundText(bound))}\` is not — write it without an exponent, leading zeros or trailing fractional zeros`,
        );
      }
      // A date/instant bound's shape is the metaschema's `pattern`; whether the calendar holds
      // that day, or the clock that instant, is the implementation's answer, and it must be the
      // same answer the hand-written `date "…"`/`instant "…"` literal gets.
      if ((primitive === 'date' || primitive === 'instant') && typeof bound === 'string') {
        try {
          if (primitive === 'date') parsePlainDate(bound, `${at}.${member}`);
          else parseInstant(bound, `${at}.${member}`);
        } catch (error) {
          refuseAt(
            `${at}.${member}`,
            `\`${member}\` on ${primitive} field \`${fieldId}\` is \`${bound}\`, which is not a real ${primitive === 'date' ? 'civil date' : 'instant'}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      if (primitive === 'time' && typeof bound === 'string') {
        try {
          parseClockTime(bound, `${at}.${member}`);
        } catch (error) {
          refuseAt(
            `${at}.${member}`,
            `\`${member}\` on time field \`${fieldId}\` is \`${bound}\`, which is not a canonical local time of day: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }

    // Item-scoped rules are refused on an array declared inside another array (`RULES-1.1.11`),
    // and these declarations compile to item rules, so the refusal happens where the author
    // wrote the declaration rather than at a generated rule the author never saw.
    const compilesToItemRule =
      declaration.rowArray !== undefined &&
      declaration.ancestors[declaration.ancestors.length - 1] === declaration.rowArray;
    if (arrayInsideArray && field['minItems'] !== undefined) {
      refuseAt(
        `${at}.minItems`,
        `\`minItems\` on field \`${fieldId}\` counts the entries of an array declared inside array \`${String(declaration.rowArray)}\`; v1 addresses no row for a nested array, so move this array to the top level or drop \`minItems\``,
        'INVALID_RULE_SCOPE',
      );
    }
    if (arrayInsideArray && field['maxItems'] !== undefined) {
      refuseAt(
        `${at}.maxItems`,
        `\`maxItems\` on field \`${fieldId}\` counts the entries of an array declared inside array \`${String(declaration.rowArray)}\`; v1 addresses no row for a nested array, so move this array to the top level or drop \`maxItems\``,
        'INVALID_RULE_SCOPE',
      );
    }
    if (
      declaration.rowArray !== undefined &&
      !compilesToItemRule &&
      (field['required'] === true ||
        field['requiredWhen'] !== undefined ||
        field['visibleWhen'] !== undefined ||
        field['minimum'] !== undefined ||
        field['maximum'] !== undefined ||
        field['minLength'] !== undefined ||
        field['maxLength'] !== undefined)
    ) {
      refuseAt(
        `${at}.required`,
        `field \`${fieldId}\` is not a direct member of array \`${String(declaration.rowArray)}\`; an item-scoped declaration must name one of the array's own members, so move the field to the row's top level or state the requirement on the record that holds it`,
        'INVALID_RULE_SCOPE',
      );
    }
    if (
      itemMember &&
      declaration.arrays.length > 1 &&
      (field['required'] === true ||
        field['requiredWhen'] !== undefined ||
        field['visibleWhen'] !== undefined ||
        field['minimum'] !== undefined ||
        field['maximum'] !== undefined ||
        field['minLength'] !== undefined ||
        field['maxLength'] !== undefined)
    ) {
      refuseAt(
        `${at}.required`,
        `field \`${fieldId}\` is a member of array \`${String(declaration.rowArray)}\` declared inside another array; v1 refuses an item-scoped rule on a nested array, so a declaration that compiles to one is refused too — move the array to the top level or state the requirement as a record-level rule`,
        'INVALID_RULE_SCOPE',
      );
    }
    // A natural key is the row's identity, so it cannot also be constrained by an item rule:
    // an absent key leaves the row unaddressable and the constraint has no row to decide.
    if (itemMember && field['required'] === true) {
      const array =
        declaration.rowArray === undefined ? undefined : declared.get(declaration.rowArray);
      const keyMode = isRecord(array?.field['rowKey'])
        ? textAt(array.field['rowKey'], 'mode')
        : undefined;
      const keyFieldId = isRecord(array?.field['rowKey'])
        ? textAt(array.field['rowKey'], 'fieldId')
        : undefined;
      if (keyMode === 'natural' && keyFieldId === textAt(field, 'fieldId')) {
        refuseAt(
          `${at}.required`,
          `field \`${fieldId}\` is the natural row key of array \`${String(declaration.rowArray)}\`; a key identifies the row and cannot be constrained by an item-scoped rule, so remove \`required\` and let the row's identity carry the requirement`,
          'INVALID_RULE_SCOPE',
        );
      }
    }
  }
  return diagnostics;
}

/**
 * A field identifier is unique across the whole document, including nested record and
 * array declarations; a rule identifier is unique within the schema;
 * an option code is unique within its field; and the
 * declared context roots are a set keyed by path. Each duplicate would make
 * a read resolve to whichever declaration the walker reached first, so it is refused rather
 * than resolved by position.
 *
 * A natural `rowKey` is checked against the declaration it names: the
 * metaschema cannot see across the two declarations, and an unresolvable key would silently
 * leave every item without the identity a row-scoped access rule is matched against.
 *
 * Runs after closed-shape acceptance, where `$defs.identifier` already caps field and rule
 * identifiers at 64 characters.
 */
export function declarationDiagnostics(
  document: Record<string, unknown>,
): readonly SchemaDiagnostic[] {
  const fieldById = fieldDeclarations(document);
  const diagnostics: SchemaDiagnostic[] = [
    ...duplicateWriters(document, fieldById),
    ...signatureCoverageDiagnostics(document),
    ...declarationMemberDiagnostics(document, fieldById),
  ];
  const computed = computedFieldIds(document);
  const fieldIds = new Set<string>();

  const checkRowKey = (field: Record<string, unknown>, at: string): void => {
    const declaration = field['rowKey'];
    if (!isRecord(declaration) || textAt(declaration, 'mode') !== 'natural') return;
    const target = textAt(declaration, 'fieldId');
    if (target === undefined) return;
    const path = `${at}.rowKey.fieldId`;
    const members = listAt(field, 'fields').filter(isRecord);
    const member = members.find((candidate) => textAt(candidate, 'fieldId') === target);
    if (member === undefined) {
      diagnostics.push({
        code: 'INVALID_ROW_KEY',
        path,
        detail: `natural rowKey \`${target}\` names no member of the item declaration; declare that \`fieldId\` on this array`,
      });
      return;
    }
    const primitive = textAt(member, 'primitive');
    if (primitive === undefined || !ROW_KEY_PRIMITIVES.has(primitive)) {
      diagnostics.push({
        code: 'INVALID_ROW_KEY',
        path,
        detail: `natural rowKey \`${target}\` is ${articleForPrimitive(primitive)} ${String(primitive)} member; declare a \`string\` or \`integer\` member of the item declaration`,
      });
      return;
    }
    if (computed.has(target)) {
      diagnostics.push({
        code: 'INVALID_ROW_KEY',
        path,
        detail: `natural rowKey \`${target}\` is computed; choose an uncomputed member as the key`,
      });
    }
  };

  const visitFields = (fields: readonly unknown[], path: string): void => {
    fields.forEach((field, index) => {
      if (!isRecord(field)) return;
      const at = `${path}[${String(index)}]`;
      const fieldId = textAt(field, 'fieldId');
      if (fieldId !== undefined) {
        if (fieldIds.has(fieldId)) {
          diagnostics.push({
            code: 'DUPLICATE_IDENTIFIER',
            path: `${at}.fieldId`,
            detail: `fieldId \`${fieldId}\` is declared more than once; choose a \`fieldId\` no other declaration uses`,
          });
        }
        fieldIds.add(fieldId);
      }

      const codes = new Set<string>();
      listAt(field, 'options').forEach((option, optionIndex) => {
        if (!isRecord(option)) return;
        const code = option['code'];
        if (typeof code !== 'string' && typeof code !== 'number') return;
        const key = optionCodeKey(code);
        if (codes.has(key)) {
          diagnostics.push({
            code: 'DUPLICATE_IDENTIFIER',
            path: `${at}.options[${String(optionIndex)}].code`,
            detail: `option code \`${boundedDiagnosticLabel(String(code))}\` is declared more than once in field \`${boundedDiagnosticLabel(fieldId ?? at)}\`; choose an option \`code\` this field does not already use`,
          });
        }
        codes.add(key);
      });

      checkRowKey(field, at);
      visitFields(listAt(field, 'fields'), `${at}.fields`);
    });
  };
  visitFields(listAt(document, 'fields'), '$.fields');

  const ruleIds = new Set<string>();
  listAt(document, 'rules').forEach((rule, index) => {
    if (!isRecord(rule)) return;
    const ruleId = textAt(rule, 'ruleId');
    if (ruleId === undefined) return;
    if (ruleIds.has(ruleId)) {
      diagnostics.push({
        code: 'DUPLICATE_IDENTIFIER',
        path: `$.rules[${String(index)}].ruleId`,
        detail: `ruleId \`${ruleId}\` is declared more than once; choose a \`ruleId\` no other rule uses`,
      });
      return;
    }
    ruleIds.add(ruleId);
  });

  // The artifact pins one version per named table: two entries for one
  // table state two versions, and resolution could only honour one of them — silently the
  // last — so the document is refused rather than resolved against a pin its author did not
  // choose.
  const pinnedTables = new Set<string>();
  listAt(document, 'datasets').forEach((ref, index) => {
    if (!isRecord(ref)) return;
    const tableId = textAt(ref, 'tableId');
    if (tableId === undefined) return;
    if (pinnedTables.has(tableId)) {
      diagnostics.push({
        code: 'DUPLICATE_IDENTIFIER',
        path: `$.datasets[${String(index)}].tableId`,
        detail: `table \`${tableId}\` is declared more than once; pin each \`tableId\` once, because one artifact carries one version per table`,
      });
      return;
    }
    pinnedTables.add(tableId);
  });

  const declaredIds = [...fieldIds];
  const suggestion = (fieldId: string): string => {
    const closest = closestNames(fieldId, declaredIds);
    return closest.length === 0 ? '' : `; did you mean ${closest.join(' or ')}?`;
  };
  const nearest = (fieldId: string): readonly string[] => closestNames(fieldId, declaredIds);
  listAt(document, 'rules').forEach((rule, index) => {
    if (!isRecord(rule)) return;
    const at = `$.rules[${String(index)}]`;
    const ruleId = textAt(rule, 'ruleId') ?? at;
    const addressed = textAt(rule, 'fieldId');
    // `visible`, `gate` and `screen` each report through one section per declaration, so a
    // per-row verdict has nothing to act on it: a `gate` or `screen` item rule leaves every
    // evaluation blocked or undecided, and an item-scoped `visible` rule would decide rows no
    // report section, projection or binding reads — under `onHide: "exclude"` that is a value
    // the author withheld and the export would still carry. Refused here rather than left inert
    // which is what the clause already required of the first two.
    const kind = textAt(rule, 'kind');
    // EVOL-3.1.3 forbids a deprecated field from becoming required. The other half of the
    // clause — that it acquire no new rules — needs the retained declaration to compare
    // against, which a single document does not carry.
    if (kind === 'required') {
      const itemTarget = textAt(rule, 'scope') === 'item';
      const target = itemTarget ? textAt(rule, 'targetFieldId') : addressed;
      const targetField = target === undefined ? undefined : fieldById.get(target)?.field;
      if (target !== undefined && isDeprecated(targetField)) {
        diagnostics.push({
          code: 'SCHEMA_INVALID',
          path: `${at}.${itemTarget ? 'targetFieldId' : 'fieldId'}`,
          detail: `rule \`${ruleId}\` makes deprecated field \`${target}\` required; EVOL-3.1.3 forbids a deprecated field from becoming required, so remove the \`required\` rule or retire the deprecation`,
        });
      }
    }
    if (kind !== undefined && ITEM_FORBIDDEN_KINDS.has(kind) && textAt(rule, 'scope') === 'item') {
      diagnostics.push({
        code: 'INVALID_RULE_SCOPE',
        path: `${at}.scope`,
        detail: `rule \`${ruleId}\` is a \`${kind}\` rule at \`item\` scope; a \`${kind}\` rule decides one declaration in this version, and a per-row verdict has no consumer a report section, projection or binding could act on`,
      });
    }
    // An item-scoped rule reports one result per row, and a row is identified by its natural
    // key, the item value of a scalar array with a value domain, or, for an array whose identity
    // the session owns, the host-assigned id its manifest carries (`RULES-1.1.10`, `IDENT-4.1.3`).
    // An array with no identity at all has no rows a result can name, so it is refused where it is
    // authored rather than when it is first evaluated.
    if (textAt(rule, 'scope') === 'item' && addressed !== undefined) {
      const array = fieldById.get(addressed)?.field;
      const mode = isRecord(array?.['rowKey']) ? textAt(array['rowKey'], 'mode') : undefined;
      const valueIdentified = mode === undefined && isRecord(array?.['items']);
      if (
        array !== undefined &&
        textAt(array, 'primitive') === 'array' &&
        mode === undefined &&
        !valueIdentified
      ) {
        diagnostics.push({
          code: 'INVALID_RULE_SCOPE',
          path: `${at}.fieldId`,
          detail: `rule \`${ruleId}\` is item-scoped on \`${addressed}\`, which declares no rowKey; a per-row result names the row it belongs to, and only a natural or host-assigned key can state it`,
        });
      }
    }
    // A rule is about the field it names, and a computed default's
    // override record lives in a companion field. A typo in either one is
    // not visible to the metaschema: a compute then writes a field nothing declares and the
    // field it meant to write is never computed, and an override companion no declaration
    // names is `ENGINE_ERROR` on every record rather than a publish-time refusal.
    if (addressed !== undefined && !fieldIds.has(addressed)) {
      const candidates = nearest(addressed);
      diagnostics.push({
        code: 'UNKNOWN_IDENTIFIER',
        path: `${at}.fieldId`,
        detail: `rule \`${ruleId}\` addresses field \`${addressed}\`, which this document does not declare${suggestion(addressed)}; name a declared \`fieldId\`, or add the field first`,
        ...(candidates.length === 0 ? {} : { suggestions: candidates }),
      });
    }
    // A `visible` or `enabled` rule's target list names the fields it decides, and a target the
    // document does not declare would hide or disable nothing at all — the rule would report a
    // verdict about no field.
    listAt(rule, 'fieldIds').forEach((target, targetIndex) => {
      if (typeof target !== 'string' || fieldIds.has(target)) return;
      const candidates = nearest(target);
      diagnostics.push({
        code: 'UNKNOWN_IDENTIFIER',
        path: `${at}.fieldIds[${String(targetIndex)}]`,
        detail: `rule \`${ruleId}\` decides field \`${target}\`, which this document does not declare${suggestion(target)}; name a declared \`fieldId\` for this \`${textAt(rule, 'kind') ?? 'rule'}\` rule, or add the field first`,
        ...(candidates.length === 0 ? {} : { suggestions: candidates }),
      });
    });
    const companion = textAt(rule, 'overrideFieldId');
    if (companion !== undefined && !fieldIds.has(companion)) {
      const candidates = nearest(companion);
      diagnostics.push({
        code: 'UNKNOWN_IDENTIFIER',
        path: `${at}.overrideFieldId`,
        detail: `rule \`${ruleId}\` keeps its override record in \`${companion}\`, which this document does not declare${suggestion(companion)}; declare the companion field, or point \`overrideFieldId\` at a declared field`,
        ...(candidates.length === 0 ? {} : { suggestions: candidates }),
      });
    }
    diagnostics.push(...itemScopeDiagnostics(rule, at, ruleId, fieldById));
    diagnostics.push(...writerRowMemberDiagnostics(rule, at, ruleId, fieldById));
  });

  const context = document['context'];
  if (isRecord(context)) {
    const paths = new Set<string>();
    listAt(context, 'roots').forEach((root, index) => {
      if (!isRecord(root)) return;
      const rootPath = textAt(root, 'path');
      if (rootPath === undefined) return;
      if (paths.has(rootPath)) {
        diagnostics.push({
          code: 'DUPLICATE_IDENTIFIER',
          path: `$.context.roots[${String(index)}].path`,
          detail: `context root path \`${boundedDiagnosticLabel(rootPath)}\` is declared more than once; list each root \`path\` once`,
        });
      }
      paths.add(rootPath);
    });
  }

  return diagnostics;
}
