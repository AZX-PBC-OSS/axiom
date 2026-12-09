import { diagnosticDoc } from '@azx-pbc/axiom-runtime';
import type { CompileWarning } from '../compile/warning.js';
import { conditionNeverFires } from '../expr/lint.js';
import { parseExpression } from '../expr/parser.js';
import { textAt } from '../document-read.js';
import { fieldDeclarations } from './document.js';

/**
 * The authoring advice a document's field declarations earn without refusing it.
 *
 * `required: true` asks whether the record states a value, and an empty list is a value
 * (`MODEL-2.1.16`, `MODEL-2.1.17`). A form that must hold at least one entry states that on the
 * declaration with `minItems: 1`, which the runtime folds into readiness as a blocking fact.
 * An author who writes `required: true` on a list therefore gets no block and no warning, so the
 * compile names the shape, the reason it admits `[]`, and the member that does what was meant.
 * The advice never refuses the document: `required` on an array is legitimate, and the runtime
 * still evaluates the rule the declaration compiles to.
 */
export function declarationWarnings(document: Record<string, unknown>): readonly CompileWarning[] {
  const warnings: CompileWarning[] = [];
  for (const declaration of fieldDeclarations(document).values()) {
    const field = declaration.field;
    const fieldId = textAt(field, 'fieldId') ?? declaration.path;
    // An array declared inside another array compiles, and nothing can then address the rows it
    // holds: no bound, no item rule and no typed binding names an entry (`MODEL-2.1.17`,
    // `RULES-1.1.11`). The declaration is admitted because a record's members are how a document
    // states structure, so the author is told the list is inert here rather than when the first
    // rule that names it is refused.
    if (declaration.rowArray !== undefined && textAt(field, 'primitive') === 'array') {
      warnings.push({
        code: 'NESTED_ARRAY_INERT',
        path: declaration.path,
        detail: `field \`${fieldId}\` is an array declared inside array \`${String(declaration.rowArray)}\`; v1 addresses no row for a nested array, so no bound, item rule or typed binding can name its entries — move this array to the top level`,
        messageKey: 'compiler.warning.nested_array_inert',
        suggestions: [],
      });
    }
    // A member of an array's row compiles its `required` to an item-scoped rule, and an array
    // declared inside one is refused as a nested array; neither is the declaration this advice
    // is about.
    if (declaration.rowArray === undefined) {
      if (textAt(field, 'primitive') === 'array' && field['required'] === true) {
        const minItems = field['minItems'];
        if (typeof minItems !== 'number' || minItems < 1) {
          warnings.push({
            code: 'REQUIRED_ON_ARRAY',
            path: `${declaration.path}.required`,
            detail: `field \`${fieldId}\` declares \`required: true\`, which asks only that a value is present — the empty list \`[]\` is a value, so a form with no entries still satisfies it; declare \`minItems: 1\` on \`${fieldId}\` if at least one entry is required, because a count outside the declared range blocks the submission`,
            messageKey: diagnosticDoc('REQUIRED_ON_ARRAY').messageKey,
            suggestions: ['minItems: 1'],
          });
        }
      }
    }
    const required = field['required'] === true || field['requiredWhen'] !== undefined;
    const visibleWhen = field['visibleWhen'];
    if (!required || typeof visibleWhen !== 'string' || visibleWhen.trim() === '') continue;
    let reason: string | undefined;
    try {
      reason = conditionNeverFires(parseExpression(visibleWhen).node);
    } catch {
      // A condition that does not parse is already a refusal at its own slot; this advice has
      // nothing to add and must not report the same source twice.
      continue;
    }
    if (reason === undefined) continue;
    warnings.push({
      code: 'REQUIRED_NEVER_VISIBLE',
      path: `${declaration.path}.visibleWhen`,
      detail: `field \`${fieldId}\` is required but its \`visibleWhen\` can never hold (${reason}), so the requirement is addressed to a control the form never shows; correct the visibility condition, or remove the requirement if the field is genuinely never shown`,
      messageKey: diagnosticDoc('REQUIRED_NEVER_VISIBLE').messageKey,
      suggestions: [],
    });
  }
  return warnings;
}
