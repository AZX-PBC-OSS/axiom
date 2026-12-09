import { compileExpr, parseExpr, printExpr } from '@azx-pbc/axiom-compiler';
import type {
  CompileExprResult,
  ExpressionDeclarationsInput,
  ParseExprResult,
  PrintResult,
} from '@azx-pbc/axiom-compiler';
import {
  CURRENCY_CODE_PATTERN,
  DECIMAL_TEXT_PATTERN,
  INSTANT_PATTERN,
  INTEGER_TEXT_PATTERN,
  PLAIN_DATE_PATTERN,
} from '@azx-pbc/axiom-runtime';
import type {
  DatasetColumn,
  DatasetDeclaration,
  ExprNode,
  FieldItem,
  LiteralNode,
  Primitive,
} from '@azx-pbc/axiom-runtime';
import type {
  CompileCheck,
  ExpressionBuild,
  ExpressionProblem,
  RuleContext,
  RuleField,
  RuleTable,
  ValueOperand,
} from './types.js';

const MONEY_AMOUNT_PATTERN = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

/** The field a draft names, or `undefined`. */
export function fieldById(fields: readonly RuleField[], fieldId: string): RuleField | undefined {
  return fields.find((field) => field.fieldId === fieldId);
}

/** The table a draft names, or `undefined`. */
export function tableById(tables: readonly RuleTable[], tableId: string): RuleTable | undefined {
  return tables.find((table) => table.tableId === tableId);
}

/** The path one field is read by, honouring a repeater's binder (`r.f_qty`). */
export function fieldPath(fieldId: string, context: RuleContext): ExprNode {
  const prefix = context.pathPrefix;
  return { kind: 'path', path: prefix === undefined ? fieldId : `${prefix}.${fieldId}` };
}

/** A bare table identifier: a dataset built-in's first operand, never a read. */
export function tablePath(tableId: string): ExprNode {
  return { kind: 'path', path: tableId };
}

/** A literal node of the domain the field declares. */
export type LiteralBuild =
  | { readonly ok: true; readonly node: LiteralNode }
  | { readonly ok: false; readonly problem: ExpressionProblem };

/**
 * Parses one authored operand against the field it is compared with.
 *
 * The domain is the field's, not a guess from the text: `"1.5"` typed against a decimal field is
 * the decimal 1.5, and the same text against a text field is the string. A value outside the
 * domain is reported here rather than handed to the compiler, so the editor can point at the
 * operand the author typed.
 */
export function literalFor(field: RuleField, text: string): LiteralBuild {
  switch (field.primitive) {
    case 'string':
      return { ok: true, node: { kind: 'literal', domain: 'string', value: text } };
    case 'boolean': {
      if (text === 'true') {
        return { ok: true, node: { kind: 'literal', domain: 'boolean', value: true } };
      }
      if (text === 'false') {
        return { ok: true, node: { kind: 'literal', domain: 'boolean', value: false } };
      }
      return invalid(field, text, 'a yes/no value is written `true` or `false`');
    }
    case 'integer': {
      const trimmed = text.trim();
      if (!INTEGER_TEXT_PATTERN.test(trimmed)) {
        return invalid(field, text, 'a whole number has no fraction, no leading zero and no `-0`');
      }
      const value = Number(trimmed);
      if (!Number.isSafeInteger(value)) {
        return invalid(field, text, 'the number is outside the safe integer range');
      }
      return { ok: true, node: { kind: 'literal', domain: 'integer', value } };
    }
    case 'decimal': {
      const trimmed = text.trim();
      if (!DECIMAL_TEXT_PATTERN.test(trimmed)) {
        return invalid(
          field,
          text,
          'a decimal has no exponent, no leading zero and no trailing fractional zero',
        );
      }
      return { ok: true, node: { kind: 'literal', domain: 'decimal', value: trimmed } };
    }
    case 'quantity': {
      // A quantity is a decimal with a unit domain: the literal is spelled like a decimal, and
      // the unit the field's domain admits is the compiler's check rather than this parser's.
      const trimmed = text.trim();
      if (!DECIMAL_TEXT_PATTERN.test(trimmed)) {
        return invalid(
          field,
          text,
          'a quantity has no exponent, no leading zero and no trailing fractional zero',
        );
      }
      return { ok: true, node: { kind: 'literal', domain: 'quantity', value: trimmed } };
    }
    case 'money':
      return moneyLiteral(field, text);
    case 'date': {
      const trimmed = text.trim();
      if (!PLAIN_DATE_PATTERN.test(trimmed)) {
        return invalid(field, text, 'a date is written `YYYY-MM-DD`');
      }
      return { ok: true, node: { kind: 'literal', domain: 'date', value: trimmed } };
    }
    case 'instant': {
      const trimmed = text.trim();
      if (!INSTANT_PATTERN.test(trimmed)) {
        return invalid(field, text, 'an instant is written `YYYY-MM-DDTHH:mm:ss.sssZ`');
      }
      return { ok: true, node: { kind: 'literal', domain: 'instant', value: trimmed } };
    }
    case 'media_ref':
    case 'signature_ref':
    case 'timeslot':
    case 'time':
    case 'duration':
    case 'address':
    case 'coordinate':
    case 'record':
    case 'array':
      return {
        ok: false,
        problem: { code: 'unsupported-primitive', primitive: field.primitive },
      };
  }
}

function invalid(field: RuleField, text: string, detail: string): LiteralBuild {
  return {
    ok: false,
    problem: { code: 'invalid-literal', fieldId: field.fieldId, text, detail },
  };
}

function moneyLiteral(field: RuleField, text: string): LiteralBuild {
  const { currency, scale } = field;
  if (currency === undefined || scale === undefined || !CURRENCY_CODE_PATTERN.test(currency)) {
    return {
      ok: false,
      problem: {
        code: 'invalid-literal',
        fieldId: field.fieldId,
        text,
        detail: 'the money field declares no currency and scale to spell an amount with',
      },
    };
  }
  const minor = amountToMinor(text, scale);
  if (!minor.ok) return invalid(field, text, minor.detail);
  return {
    ok: true,
    node: {
      kind: 'literal',
      domain: 'money',
      value: { minor: minor.minor, currency, scale },
    },
  };
}

type MinorResult =
  | { readonly ok: true; readonly minor: string }
  | { readonly ok: false; readonly detail: string };

/**
 * The minor-unit integer for an amount written in major units, exactly.
 *
 * String arithmetic, not `Number`: `19.99 * 100` is binary floating point, and a money literal
 * that silently became `1998.9999999999998` would not be the value the author typed. A fraction
 * longer than the declared scale is refused rather than rounded, because a literal has no rounding
 * mode to state.
 */
function amountToMinor(text: string, scale: number): MinorResult {
  const trimmed = text.trim();
  if (!Number.isInteger(scale) || scale < 0 || scale > 6) {
    return { ok: false, detail: 'the declared money scale is not an integer from 0 to 6' };
  }
  if (!MONEY_AMOUNT_PATTERN.test(trimmed)) {
    return {
      ok: false,
      detail: 'write the amount as a decimal without an exponent, such as `12.50`',
    };
  }
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  if (fraction.length > scale) {
    return {
      ok: false,
      detail: `the amount has more than ${String(scale)} fraction digit${scale === 1 ? '' : 's'}`,
    };
  }
  const padded = `${whole}${fraction.padEnd(scale, '0')}`;
  const digits = padded.replace(/^0+/, '');
  if (digits.length === 0) return { ok: true, minor: '0' };
  return { ok: true, minor: negative ? `-${digits}` : digits };
}

/** One operand's node: a typed literal or the declared path of another field. */
export function operandNode(
  operand: ValueOperand,
  field: RuleField,
  context: RuleContext,
): ExpressionBuild {
  if (operand.kind === 'field') {
    if (fieldById(context.fields, operand.fieldId) === undefined) {
      return { ok: false, problem: { code: 'missing-field', fieldId: operand.fieldId } };
    }
    return printNode(fieldPath(operand.fieldId, context));
  }
  const literal = literalFor(field, operand.text);
  if (!literal.ok) return { ok: false, problem: literal.problem };
  return printNode(literal.node);
}

/** Prints one node through the compiler's printer, the only Expr v1 source authority. */
export function printNode(node: ExprNode): ExpressionBuild {
  const printed: PrintResult = printExpr(node);
  if (!printed.ok) {
    return {
      ok: false,
      problem: { code: 'unprintable', detail: `${printed.reason}: ${printed.detail}` },
    };
  }
  return { ok: true, node, source: printed.source };
}

interface ProjectedFieldLeaf {
  readonly fieldId: string;
  readonly primitive: Primitive;
  readonly currency?: string;
  readonly scale?: number;
}

interface ProjectedField extends ProjectedFieldLeaf {
  readonly fields?: readonly ProjectedFieldLeaf[];
  readonly items?: FieldItem;
}

/** The compiler's declarations for a context, so a draft is checked against its own fields. */
function declarationsOf(context: RuleContext): ExpressionDeclarationsInput {
  return {
    fields: context.fields.map(compiledField),
    ...(context.tables === undefined ? {} : { datasets: context.tables.map(datasetDeclaration) }),
  };
}

function compiledField(field: RuleField): ProjectedField {
  const nested = nestedFields(field);
  const items = fieldItem(field);
  return {
    fieldId: field.fieldId,
    primitive: field.primitive,
    ...(field.currency === undefined ? {} : { currency: field.currency }),
    ...(field.scale === undefined ? {} : { scale: field.scale }),
    ...(nested === undefined ? {} : { fields: nested }),
    ...(items === undefined ? {} : { items }),
  };
}

function nestedFields(field: RuleField): readonly ProjectedFieldLeaf[] | undefined {
  if (field.columns === undefined) return undefined;
  return field.columns.map((column) => ({
    fieldId: column.fieldId,
    primitive: column.primitive,
    ...(column.currency === undefined ? {} : { currency: column.currency }),
    ...(column.scale === undefined ? {} : { scale: column.scale }),
  }));
}

function fieldItem(field: RuleField): FieldItem | undefined {
  if (field.itemPrimitive === undefined) return undefined;
  return {
    primitive: field.itemPrimitive,
    ...(field.currency === undefined ? {} : { currency: field.currency }),
    ...(field.scale === undefined ? {} : { scale: field.scale }),
  };
}

function datasetDeclaration(table: RuleTable): DatasetDeclaration {
  const columns: readonly DatasetColumn[] | undefined = table.columns?.map((column) => ({
    columnId: column.columnId,
    primitive: column.primitive,
    role: column.role,
  }));
  return {
    tableId: table.tableId,
    kind: table.kind,
    binding: table.binding,
    ...(table.hitPolicy === undefined ? {} : { hitPolicy: table.hitPolicy }),
    ...(columns === undefined ? {} : { columns }),
  };
}

/** The literal `true`, the expression of a rule with no condition. */
export function literalTrue(): LiteralNode {
  return { kind: 'literal', domain: 'boolean', value: true };
}

/** Parses one source into a node, or reports the parse diagnostic the author can fix. */
export function parseNode(
  source: string,
):
  | { readonly ok: true; readonly node: ExprNode; readonly source: string }
  | { readonly ok: false; readonly problem: ExpressionProblem } {
  const parsed: ParseExprResult = parseExpr(source);
  if (!parsed.ok) {
    return {
      ok: false,
      problem: {
        code: 'unprintable',
        detail: parsed.diagnostics[0]?.detail ?? 'the expression does not parse',
      },
    };
  }
  return { ok: true, node: parsed.node, source };
}

/** Parses a rule's stored source, for a reader that displays rather than edits it. */
export function parseSource(source: string): ParseExprResult {
  return parseExpr(source);
}

/** The canonical source of one node, or `undefined` when it has no source form. */
export function sourceOf(node: ExprNode): string | undefined {
  const printed = printNode(node);
  return printed.ok ? printed.source : undefined;
}

/** Compiles one source against the context's declarations. */
export function compileSource(source: string, context: RuleContext): CompileCheck {
  const result: CompileExprResult = compileExpr(source, declarationsOf(context));
  return result.ok ? { ok: true } : { ok: false, diagnostics: result.diagnostics };
}

/**
 * Compiles one guard expression against the context's declarations, enforcing a boolean outcome
 * (`boolean` or `null`) just as schema condition slots (`visibleWhen`, `requiredWhen`, gate items,
 * and validation rules) do.
 */
export function compileGuardSource(source: string, context: RuleContext): CompileCheck {
  const result: CompileExprResult = compileExpr(source, declarationsOf(context), {
    expectedType: 'boolean',
  });
  return result.ok ? { ok: true } : { ok: false, diagnostics: result.diagnostics };
}

/**
 * The context with a row binder, for a condition over a repeating table's rows.
 *
 * The fields become the table's columns and every path is prefixed with the binder, so the same
 * validation editor that reads `f_qty` at record level reads `r.f_qty` inside a comprehension.
 */
export function rowContext(
  table: RuleField,
  tables: readonly RuleTable[] | undefined,
): RuleContext {
  return {
    fields: table.columns ?? [],
    ...(tables === undefined ? {} : { tables }),
    pathPrefix: 'r',
  };
}
