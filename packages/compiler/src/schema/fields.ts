import { assertNever, isRecord, tryDecimalString } from '@azx-pbc/axiom-runtime';
import { indefiniteArticle, withArticle } from '../article.js';
import { closestNames } from '../expr/suggest.js';
import { boundedDiagnosticLabel, boundedDiagnosticValue } from '../expr/values/code-points.js';
import {
  BOUNDED_CONTROLS,
  CHOOSER_CONTROLS,
  controlsFor,
  OPTION_BOUND_CONTROLS,
  requiresControl,
} from './controls.js';
import type { SchemaDiagnostic } from './diagnostic.js';
import { listAt, textAt } from '../document-read.js';
import { documentItem, fieldDeclarations, isControlName, isPrimitiveName } from './document.js';
import { optionCodeKindFor } from './domains.js';

/** Whether a declaration is a scalar or attachment array: `items`, never `fields`. */
function isScalarArray(field: Record<string, unknown>): boolean {
  return textAt(field, 'primitive') === 'array' && isRecord(field['items']);
}

/** The refusal a source declared on a row inside another array receives, `MODEL-3.1.8`. */
const NESTED_OPTION_SOURCE_DETAIL =
  'An option source on a row inside a nested record array is not supported in v1; move this array to the top level or resolve these options from a top-level source.';

/**
 * The control hint and option-domain checks.
 *
 * Which hint a primitive admits is one matrix in the compiler rather than a second copy in
 * the metaschema, so the pairing is checked here and the refusal names the primitive, the
 * hint and the hints that were available. A `field` option domain names another declaration,
 * which only a whole-document pass can resolve.
 */
export function fieldDiagnostics(document: Record<string, unknown>): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  const declarations = fieldDeclarations(document);
  for (const [fieldId, declaration] of declarations) {
    const { field, path: at } = declaration;
    const primitive = textAt(field, 'primitive');
    if (primitive === undefined || !isPrimitiveName(primitive)) continue;
    const control = textAt(field, 'control');
    const items = documentItem(field['items']);
    const allowed = controlsFor({ primitive, ...(items === undefined ? {} : { items }) });

    if (control === undefined) {
      if (requiresControl({ primitive, ...(items === undefined ? {} : { items }) })) {
        diagnostics.push({
          code: 'INVALID_CONTROL',
          path: `${at}.control`,
          detail: `field \`${fieldId}\` is ${indefiniteArticle(primitive)} \`${primitive}\` and must declare a control; ${withArticle(primitive)} accepts ${allowed.join(', ')}`,
          ...(allowed.length === 0
            ? {}
            : { expected: allowed.join(' | '), suggestions: [...allowed] }),
        });
      }
    } else if (!isControlName(control) || !allowed.includes(control)) {
      diagnostics.push({
        code: 'INVALID_CONTROL',
        path: `${at}.control`,
        detail:
          allowed.length === 0
            ? `field \`${fieldId}\` is ${indefiniteArticle(primitive)} \`${primitive}\` and declares no control; ${withArticle(primitive)} renders its own declaration, so a control hint would name nothing`
            : `field \`${fieldId}\` declares control \`${control}\`, which ${indefiniteArticle(primitive)} \`${primitive}\` does not accept; ${withArticle(primitive)} accepts ${allowed.join(', ')}`,
        ...(allowed.length === 0 ? {} : { expected: allowed.join(' | ') }),
        ...(allowed.length === 0 ? {} : { suggestions: closestNames(control, [...allowed]) }),
      });
    }

    // A rating and a Likert scale take their point count from the declared domain, so a
    // renderer that has none cannot know how many stars or points to draw.
    if (
      control !== undefined &&
      isControlName(control) &&
      OPTION_BOUND_CONTROLS.has(control) &&
      listAt(field, 'options').length === 0
    ) {
      diagnostics.push({
        code: 'INVALID_CONTROL',
        path: `${at}.control`,
        detail: `field \`${fieldId}\` declares control \`${control}\`, which needs an explicit scale; the point count comes from \`options\`, so declare the 4- or 5-point domain`,
      });
    }

    // A slider paints a value on a track between two bounds, so it needs both. The bounds are
    // still the compiled `validate` rules; the control's copy of them is the renderer's hint.
    if (
      control !== undefined &&
      isControlName(control) &&
      BOUNDED_CONTROLS.has(control) &&
      allowed.includes(control)
    ) {
      const missing = (['minimum', 'maximum'] as const).filter(
        (member) => field[member] === undefined,
      );
      if (missing.length > 0) {
        diagnostics.push({
          code: 'INVALID_CONTROL',
          path: `${at}.control`,
          detail: `field \`${fieldId}\` declares control \`${control}\`, which sets a value between two bounds, but states no ${missing.map((member) => `\`${member}\``).join(' or ')}; declare both \`minimum\` and \`maximum\`, or choose one of the number controls that need no range (${allowed.filter((hint) => !BOUNDED_CONTROLS.has(hint)).join(', ')})`,
          ...(allowed.length === 0
            ? {}
            : { expected: 'minimum | maximum', suggestions: [...missing] }),
        });
      }
    }

    // `step` is the increment a number input or a slider advances by. It belongs to a value the
    // control can step through, and it is positive: a zero or negative step is not a size.
    if (field['step'] !== undefined) {
      const step = field['step'];
      const positive =
        primitive === 'integer'
          ? typeof step === 'number' && Number.isSafeInteger(step) && step > 0
          : primitive === 'decimal'
            ? typeof step === 'string' &&
              tryDecimalString(step) !== undefined &&
              !step.startsWith('-') &&
              step !== '0'
            : false;
      if (primitive !== 'integer' && primitive !== 'decimal') {
        diagnostics.push({
          code: 'SCHEMA_INVALID',
          path: `${at}.step`,
          detail: `\`step\` is the increment a number control advances by; field \`${fieldId}\` is ${indefiniteArticle(primitive)} \`${String(primitive)}\` value, so it declares no \`step\``,
        });
      } else if (!positive) {
        const stepLabel = boundedDiagnosticValue(step);
        diagnostics.push({
          code: 'SCHEMA_INVALID',
          path: `${at}.step`,
          detail:
            primitive === 'integer'
              ? `\`step\` on integer field \`${fieldId}\` must be a positive whole number; \`${stepLabel}\` is not — write a safe integer greater than zero`
              : `\`step\` on decimal field \`${fieldId}\` must be positive canonical decimal text; \`${stepLabel}\` is not — write a value greater than zero without an exponent, leading zeros or trailing fractional zeros`,
        });
      }
    }

    // A chooser asks the user to pick one of a declared set, so a field that states neither
    // `options` nor `optionSource` offers nothing to pick: the renderer paints the stored value
    // read-only and the field can never receive the choice its control exists to collect.
    if (
      control !== undefined &&
      isControlName(control) &&
      CHOOSER_CONTROLS.has(control) &&
      listAt(field, 'options').length === 0 &&
      field['optionSource'] === undefined
    ) {
      const domain =
        primitive === 'boolean'
          ? ', where a boolean chooser states the codes `"true"` and `"false"`'
          : '';
      diagnostics.push({
        code: 'INVALID_CONTROL',
        path: `${at}.control`,
        detail: `field \`${fieldId}\` declares control \`${control}\`, which asks the user to choose, but states no option domain; declare \`options\` or \`optionSource\` with the values the control offers${domain}`,
      });
    }

    const source = field['optionSource'];
    const optionCodeKind = optionCodeKindFor(primitive, items?.primitive);
    if (optionCodeKind !== undefined) {
      const optionPrimitive = primitive === 'array' ? (items?.primitive ?? primitive) : primitive;
      // A code is a value the control can write, not merely a label identifier. Its wire type
      // therefore matches the field (or array item) domain; a boolean's two codes are the
      // strings `true` and `false` by contract, and a duration's are the positive amounts it
      // offers, because the unit is the declaration's and only the amount varies.
      listAt(field, 'options').forEach((option, index) => {
        if (!isRecord(option)) return;
        const code = option['code'];
        let admitted: boolean;
        let expectation: string;
        switch (optionCodeKind) {
          case 'boolean':
            admitted = code === 'true' || code === 'false';
            expectation = 'the strings `true` and `false`';
            break;
          case 'text':
            admitted = typeof code === 'string';
            expectation = 'strings';
            break;
          case 'amount':
            admitted = typeof code === 'number' && Number.isSafeInteger(code) && code > 0;
            expectation = 'positive whole amounts';
            break;
          case 'ordinal':
            admitted = typeof code === 'number';
            expectation = 'safe integers';
            break;
          default:
            return assertNever(optionCodeKind);
        }
        if (admitted) return;
        diagnostics.push({
          code: 'INVALID_CONTROL',
          path: `${at}.options[${String(index)}].code`,
          detail: `field \`${fieldId}\` holds \`${optionPrimitive}\` values, so its option codes must be ${expectation}; \`${boundedDiagnosticLabel(String(code))}\` is outside that domain`,
        });
      });
    }
    if (!isRecord(source)) continue;
    const atSource = `${at}.optionSource`;
    // A row inside a nested array has no identity this version can state, so a source
    // declared there could never be keyed by the row it belongs to (`MODEL-3.1.8`).
    if (declaration.arrays.length > 1) {
      diagnostics.push({
        code: 'INVALID_RULE_SCOPE',
        path: atSource,
        detail: NESTED_OPTION_SOURCE_DETAIL,
      });
      continue;
    }
    const row = declaration.rowArray;
    if (source['kind'] === 'field') {
      const target = textAt(source, 'fieldId');
      if (target === undefined) continue;
      const targetLabel = boundedDiagnosticLabel(target);
      const declared = declarations.get(target);
      if (target === fieldId) {
        diagnostics.push({
          code: 'UNKNOWN_IDENTIFIER',
          path: `${atSource}.fieldId`,
          detail: `field \`${fieldId}\` takes its options from itself; a field source names another declaration`,
        });
        continue;
      }
      if (declared === undefined) {
        diagnostics.push({
          code: 'UNKNOWN_IDENTIFIER',
          path: `${atSource}.fieldId`,
          detail: `field \`${fieldId}\` takes its options from \`${targetLabel}\`, which this document does not declare`,
          suggestions: closestNames(target, [...declarations.keys()]),
        });
        continue;
      }
      // A row member is a value a row holds, so a source may read the array in its own row
      // or a top-level array, and never another row's member: the loader is keyed by this
      // field's row identity, which says nothing about which row the value came from.
      if (declared.rowArray !== undefined && declared.rowArray !== row) {
        diagnostics.push({
          code: 'INVALID_RULE_SCOPE',
          path: `${atSource}.fieldId`,
          detail: `field \`${fieldId}\` takes its options from \`${targetLabel}\`, a member of array \`${declared.rowArray}\`${row === undefined ? '' : ` rather than of \`${row}\``}; a field source reads a top-level array or a sibling array in the same row, because another row's values have no row identity here`,
        });
        continue;
      }
      const targetItems = isScalarArray(declared.field)
        ? documentItem(declared.field['items'])
        : undefined;
      const usable =
        targetItems !== undefined &&
        (targetItems.primitive === 'string' || targetItems.primitive === 'integer');
      if (!usable) {
        diagnostics.push({
          code: 'TYPE_MISMATCH',
          path: `${atSource}.fieldId`,
          detail:
            targetItems === undefined
              ? `field \`${fieldId}\` takes its options from \`${targetLabel}\`, which is not a scalar array; a field source is a \`string\` or \`integer\` array whose items are the option values`
              : `field \`${fieldId}\` takes its options from \`${targetLabel}\`, whose items are \`${targetItems.primitive}\`; a field source is a \`string\` or \`integer\` array whose items are the option values`,
        });
      } else {
        const destinationPrimitive = primitive === 'array' ? items?.primitive : primitive;
        if (destinationPrimitive !== targetItems.primitive) {
          diagnostics.push({
            code: 'TYPE_MISMATCH',
            path: `${atSource}.fieldId`,
            detail: `field \`${fieldId}\` holds \`${destinationPrimitive ?? primitive}\` values but takes its options from \`${targetLabel}\`, whose items are \`${targetItems.primitive}\`; a field source and its destination must hold the same item domain`,
          });
        }
      }
    }
    for (const [index, dependency] of listAt(source, 'dependsOn').entries()) {
      if (typeof dependency !== 'string') continue;
      const dependencyLabel = boundedDiagnosticLabel(dependency);
      const dependencySite = declarations.get(dependency);
      if (dependencySite === undefined) {
        diagnostics.push({
          code: 'UNKNOWN_IDENTIFIER',
          path: `${atSource}.dependsOn[${String(index)}]`,
          detail: `field \`${fieldId}\` keys its host options on \`${dependencyLabel}\`, which this document does not declare`,
          suggestions: closestNames(dependency, [...declarations.keys()]),
        });
        continue;
      }
      // Same row boundary as a field source: a dependency in another array's row is a value
      // this source cannot name, so the key would mix two rows' identities.
      if (dependencySite.rowArray !== undefined && dependencySite.rowArray !== row) {
        diagnostics.push({
          code: 'INVALID_RULE_SCOPE',
          path: `${atSource}.dependsOn[${String(index)}]`,
          detail: `field \`${fieldId}\` keys its host options on \`${dependencyLabel}\`, a member of array \`${dependencySite.rowArray}\`${row === undefined ? '' : ` rather than of \`${row}\``}; a row-scoped source keys by values in its own row, or by a top-level field that has no row`,
        });
      }
    }
  }
  return diagnostics;
}
