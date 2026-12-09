import {
  AxiomError,
  isRecord,
  parsePlainDate,
  toContextRootKey,
  toWireValue,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type { WireDeclaration } from '@azx-pbc/axiom-runtime';
import { boundedDiagnosticLabel } from '../expr/values/code-points.js';
import { listAt } from '../document-read.js';
import type { SchemaDiagnostic } from './diagnostic.js';
import { declaredContextRoots, declaredFields } from './document.js';

/** Reads one vector value against the declaration it must satisfy, or names why not. */
function testValueDiagnostic(
  value: unknown,
  path: string,
  declaration: WireDeclaration,
): SchemaDiagnostic | undefined {
  try {
    toWireValue(value, path, declaration);
    return undefined;
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return { code: 'INVALID_TEST_VALUE', path, detail: cause.message };
  }
}

/**
 * Every value an embedded test vector supplies — its `values` against the field it names
 * and its `context` against the root it names. The metaschema closes the
 * vector's shape but not the cross-reference from a value to its declaration, so a vector
 * spelling a decimal `"1.50"`, an impossible date or an instant without its fixed
 * millisecond would pass validation and only fail when the rule was eventually exercised —
 * or never, if no one ran it. The runtime reads both slots through the same wire reader, so
 * a vector it would refuse is refused here instead.
 */
export function testValueDiagnostics(
  document: Record<string, unknown>,
): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  const fields = declaredFields(document);
  const contextRoots = declaredContextRoots(document);
  listAt(document, 'rules').forEach((rule, ruleIndex) => {
    if (!isRecord(rule)) return;
    listAt(rule, 'testCases').forEach((testCase, caseIndex) => {
      if (!isRecord(testCase)) return;
      const base = `$.rules[${String(ruleIndex)}].testCases[${String(caseIndex)}]`;
      const values = testCase['values'];
      if (isRecord(values)) {
        for (const [fieldId, value] of Object.entries(values)) {
          const path = `${base}.values.${fieldId}`;
          const field = fields.get(fieldId);
          if (field === undefined) {
            diagnostics.push({
              code: 'INVALID_TEST_VALUE',
              path,
              detail: `test vector names \`${boundedDiagnosticLabel(fieldId)}\`, which is not a declared top-level field; a vector keys \`values\` the way the engine reads it, so a record member is supplied inside its container `,
            });
            continue;
          }
          // `toWireValue` carries every declared member, so a nested record value is read
          // down to its leaves rather than only the container it arrived in.
          const declaration: WireDeclaration = wireDeclarationOf(field);
          const diagnostic = testValueDiagnostic(value, path, declaration);
          if (diagnostic !== undefined) diagnostics.push(diagnostic);
        }
      }
      const context = testCase['context'];
      if (isRecord(context)) {
        for (const [rootPath, value] of Object.entries(context)) {
          const path = `${base}.context.${rootPath}`;
          const root = contextRoots.get(rootPath);
          if (root === undefined) {
            const stripped = toContextRootKey(rootPath);
            const prefixHint =
              stripped !== rootPath && contextRoots.has(stripped)
                ? `; key \`context\` entries without the leading \`context.\` prefix as \`${boundedDiagnosticLabel(stripped)}\``
                : '';
            diagnostics.push({
              code: 'INVALID_TEST_VALUE',
              path,
              detail: `test vector names context \`${boundedDiagnosticLabel(rootPath)}\`, which is not a declared context root${prefixHint}`,
            });
            continue;
          }
          const diagnostic = testValueDiagnostic(value, path, root);
          if (diagnostic !== undefined) diagnostics.push(diagnostic);
        }
      }
      // The metaschema's `plainDate` pattern bounds the shape of a case's record date but
      // not the calendar: an impossible date such as 2026-02-30 would pass validation and
      // only raise `ENGINE_ERROR` when the vector was eventually run. The runtime's own
      // parser is the check, so the vector is refused where it is authored.
      const recordDate = testCase['recordDate'];
      if (typeof recordDate === 'string') {
        try {
          parsePlainDate(recordDate, `${base}.recordDate`);
        } catch (cause) {
          if (!(cause instanceof AxiomError)) throw cause;
          diagnostics.push({
            code: 'INVALID_TEST_VALUE',
            path: `${base}.recordDate`,
            detail: cause.message,
          });
        }
      }
    });
  });
  return diagnostics;
}
