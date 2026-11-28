import { assertNever } from '@azx-pbc/axiom-runtime';
import type { ExprNode, LayoutNode, LayoutReadout, LayoutTone } from '@azx-pbc/axiom-runtime';
import {
  crossCheckExpression,
  crossCheckMessageBinding,
  crossCheckParamslessMessage,
} from '../compile/cross-checks.js';
import type { MessageUse } from '../compile/cross-checks.js';
import { refuse } from '../compile/compilation.js';
import type { Compilation } from '../compile/compilation.js';
import type { CompiledMessageBinding } from '../compile/expression.js';
import { compileExpressionSlot, compileParams } from '../compile/expression.js';
import { crossCheckOptionCodes } from '../compile/option-codes.js';
import { isBoolean, typeName } from '../expr/typecheck/types.js';
import { isLayoutKind, isLayoutTone } from './grammar.js';
import { declaredFoldTargets } from './read.js';
import type { RawLayoutNode } from './read.js';

/**
 * Layout expression compilation: `visibleWhen`, message `params` and summary-card `readouts`
 * are compiled through the same typed expression path as a rule, so a chrome predicate is
 * checked against the document's fields and datasets before it can reach a device.
 *
 * The walk reads the shape the structural check already admitted. A node it cannot place is
 * left out rather than thrown over: the document has failed, and the diagnostics that say why
 * were recorded before this stage ran.
 */

/** The compiled expressions one chrome node carries, with the message arguments they bind. */
interface CompiledChrome {
  readonly visibleWhen: ExprNode | undefined;
  readonly params: Readonly<Record<string, ExprNode>> | undefined;
  readonly binding: CompiledMessageBinding;
}

function emptyBinding(): CompiledMessageBinding {
  return { nodes: {}, paramFields: new Map() };
}

/**
 * One chrome expression slot, held to the same checks a rule slot earns.
 *
 * A layout `visibleWhen`, message argument or readout is authored Expr v1, so an option code,
 * a table id or a rule reference in it must be checked exactly as the same text in a rule is.
 * The step folds are gate-only and are refused here by `crossCheckExpression` itself; the
 * option-domain walk has no row scope in chrome, so it answers against top-level paths.
 */
function checkChromeSlot(
  compilation: Compilation,
  path: string,
  node: ExprNode,
  targetIds: ReadonlySet<string>,
): void {
  crossCheckExpression(compilation, path, node, undefined, targetIds);
  crossCheckOptionCodes(compilation, path, node, undefined);
}

function compileChrome(
  compilation: Compilation,
  node: RawLayoutNode,
  targetIds: ReadonlySet<string>,
): CompiledChrome {
  const binding = compileParams(compilation, node.params, node.path, undefined, []);
  for (const [name, expression] of Object.entries(binding.nodes)) {
    checkChromeSlot(compilation, `${node.path}.params.${name}`, expression, targetIds);
  }
  const params = Object.keys(binding.nodes).length === 0 ? undefined : binding.nodes;
  const visibleWhenSlot =
    node.visibleWhen === undefined
      ? undefined
      : compileExpressionSlot(compilation, node.visibleWhen, `${node.path}.visibleWhen`);
  if (visibleWhenSlot !== undefined) {
    checkChromeSlot(compilation, `${node.path}.visibleWhen`, visibleWhenSlot.node, targetIds);
  }
  // A chrome predicate must produce an outcome (`EXPR-8.1.8`): only a decided `false` hides, and
  // a value of another type has no outcome at all. The presentation channel discards its own
  // diagnostics, so a predicate that can never fire would compile into chrome that is silently
  // never hidden — the refusal has to happen here.
  if (visibleWhenSlot !== undefined && !isBoolean(visibleWhenSlot.type)) {
    refuse(
      compilation,
      'TYPE_MISMATCH',
      `${node.path}.visibleWhen`,
      `\`visibleWhen\` decides whether this \`${node.kind}\` is shown, so it must produce a boolean outcome; this expression produces ${typeName(visibleWhenSlot.type)}, which decides nothing and would leave the node visible on every record`,
      { expected: 'boolean' },
    );
  }
  return { visibleWhen: visibleWhenSlot?.node, params, binding };
}

/** One chrome message's arguments against the node's own `params` block. */
function checkChromeMessage(
  compilation: Compilation,
  node: RawLayoutNode,
  member: 'titleKey' | 'textKey',
  key: string | undefined,
  binding: CompiledMessageBinding,
): void {
  if (key === undefined) return;
  const use: MessageUse = {
    key,
    path: `${node.path}.${member}`,
    owner: `layout \`${node.kind}\``,
    binding,
  };
  if (Object.keys(binding.nodes).length === 0) crossCheckParamslessMessage(compilation, use);
  else crossCheckMessageBinding(compilation, use);
}

function compileChildren(
  compilation: Compilation,
  nodes: readonly RawLayoutNode[],
  targetIds: ReadonlySet<string>,
): readonly LayoutNode[] {
  return nodes.flatMap((child) => {
    const compiled = compileNode(compilation, child, targetIds);
    return compiled === undefined ? [] : [compiled];
  });
}

function compileReadouts(
  compilation: Compilation,
  node: RawLayoutNode,
  targetIds: ReadonlySet<string>,
): readonly LayoutReadout[] | undefined {
  const readouts = node.readouts.flatMap((readout) => {
    if (readout.labelKey === undefined) return [];
    const slot = compileExpressionSlot(compilation, readout.value, `${readout.path}.value`);
    if (slot === undefined) return [];
    checkChromeSlot(compilation, `${readout.path}.value`, slot.node, targetIds);
    return [{ labelKey: readout.labelKey, value: slot.node }];
  });
  return readouts.length === 0 ? undefined : readouts;
}

function compileTone(node: RawLayoutNode): LayoutTone {
  return node.tone !== undefined && isLayoutTone(node.tone) ? node.tone : 'info';
}

/** One node compiled into the artifact's layout contract, or `undefined` when it cannot be. */
function compileNode(
  compilation: Compilation,
  node: RawLayoutNode,
  targetIds: ReadonlySet<string>,
): LayoutNode | undefined {
  if (!isLayoutKind(node.kind)) return undefined;
  switch (node.kind) {
    case 'section': {
      if (node.titleKey === undefined) return undefined;
      const chrome = compileChrome(compilation, node, targetIds);
      checkChromeMessage(compilation, node, 'titleKey', node.titleKey, chrome.binding);
      return {
        kind: 'section',
        ...(node.sectionId === undefined ? {} : { sectionId: node.sectionId }),
        titleKey: node.titleKey,
        ...(node.descriptionKey === undefined ? {} : { descriptionKey: node.descriptionKey }),
        columns: node.columns ?? 1,
        ...(node.collapsible === undefined ? {} : { collapsible: node.collapsible }),
        ...(node.defaultExpanded === undefined ? {} : { defaultExpanded: node.defaultExpanded }),
        ...(node.hideWhenEmpty === undefined ? {} : { hideWhenEmpty: node.hideWhenEmpty }),
        ...(chrome.visibleWhen === undefined ? {} : { visibleWhen: chrome.visibleWhen }),
        children: compileChildren(compilation, node.children, targetIds),
      };
    }
    case 'group': {
      checkChromeMessage(compilation, node, 'titleKey', node.titleKey, emptyBinding());
      return {
        kind: 'group',
        ...(node.titleKey === undefined ? {} : { titleKey: node.titleKey }),
        ...(node.descriptionKey === undefined ? {} : { descriptionKey: node.descriptionKey }),
        columns: node.columns ?? 1,
        ...(node.collapsible === undefined ? {} : { collapsible: node.collapsible }),
        ...(node.defaultExpanded === undefined ? {} : { defaultExpanded: node.defaultExpanded }),
        ...(node.hideWhenEmpty === undefined ? {} : { hideWhenEmpty: node.hideWhenEmpty }),
        children: compileChildren(compilation, node.children, targetIds),
      };
    }
    case 'wizard':
      return {
        kind: 'wizard',
        children: node.children.flatMap((child) => {
          if (child.kind !== 'step') return [];
          const compiled = compileNode(compilation, child, targetIds);
          return compiled?.kind === 'step' ? [compiled] : [];
        }),
      };
    case 'step': {
      if (node.stepId === undefined || node.titleKey === undefined) return undefined;
      const chrome = compileChrome(compilation, node, targetIds);
      checkChromeMessage(compilation, node, 'titleKey', node.titleKey, chrome.binding);
      return {
        kind: 'step',
        stepId: node.stepId,
        titleKey: node.titleKey,
        ...(node.descriptionKey === undefined ? {} : { descriptionKey: node.descriptionKey }),
        ...(node.sectionId === undefined ? {} : { sectionId: node.sectionId }),
        ...(node.gateId === undefined ? {} : { gateId: node.gateId }),
        ...(node.hideWhenEmpty === undefined ? {} : { hideWhenEmpty: node.hideWhenEmpty }),
        columns: node.columns ?? 1,
        ...(chrome.visibleWhen === undefined ? {} : { visibleWhen: chrome.visibleWhen }),
        children: compileChildren(compilation, node.children, targetIds),
      };
    }
    case 'field': {
      if (node.fieldId === undefined) return undefined;
      return {
        kind: 'field',
        fieldId: node.fieldId,
        colSpan: node.colSpan ?? 1,
      };
    }
    case 'heading': {
      if (node.titleKey === undefined) return undefined;
      const binding = emptyBinding();
      checkChromeMessage(compilation, node, 'titleKey', node.titleKey, binding);
      checkChromeMessage(compilation, node, 'textKey', node.textKey, binding);
      return {
        kind: 'heading',
        titleKey: node.titleKey,
        ...(node.textKey === undefined ? {} : { textKey: node.textKey }),
      };
    }
    case 'callout': {
      if (node.textKey === undefined) return undefined;
      const chrome = compileChrome(compilation, node, targetIds);
      checkChromeMessage(compilation, node, 'titleKey', node.titleKey, chrome.binding);
      checkChromeMessage(compilation, node, 'textKey', node.textKey, chrome.binding);
      return {
        kind: 'callout',
        tone: compileTone(node),
        ...(node.titleKey === undefined ? {} : { titleKey: node.titleKey }),
        textKey: node.textKey,
        ...(chrome.params === undefined ? {} : { params: chrome.params }),
        ...(chrome.visibleWhen === undefined ? {} : { visibleWhen: chrome.visibleWhen }),
      };
    }
    case 'divider':
      return { kind: 'divider' };
    case 'sop_block': {
      if (node.titleKey === undefined) return undefined;
      const chrome = compileChrome(compilation, node, targetIds);
      checkChromeMessage(compilation, node, 'titleKey', node.titleKey, chrome.binding);
      checkChromeMessage(compilation, node, 'textKey', node.textKey, chrome.binding);
      return {
        kind: 'sop_block',
        ...(node.sectionId === undefined ? {} : { sectionId: node.sectionId }),
        titleKey: node.titleKey,
        ...(node.textKey === undefined ? {} : { textKey: node.textKey }),
        ...(chrome.params === undefined ? {} : { params: chrome.params }),
        ...(chrome.visibleWhen === undefined ? {} : { visibleWhen: chrome.visibleWhen }),
      };
    }
    case 'summary_card': {
      if (node.titleKey === undefined) return undefined;
      const chrome = compileChrome(compilation, node, targetIds);
      checkChromeMessage(compilation, node, 'titleKey', node.titleKey, chrome.binding);
      checkChromeMessage(compilation, node, 'textKey', node.textKey, chrome.binding);
      const readouts = compileReadouts(compilation, node, targetIds);
      return {
        kind: 'summary_card',
        ...(node.sectionId === undefined ? {} : { sectionId: node.sectionId }),
        titleKey: node.titleKey,
        ...(node.textKey === undefined ? {} : { textKey: node.textKey }),
        ...(chrome.params === undefined ? {} : { params: chrome.params }),
        ...(readouts === undefined ? {} : { readouts }),
        ...(node.fields.length === 0 ? {} : { fields: node.fields }),
        ...(chrome.visibleWhen === undefined ? {} : { visibleWhen: chrome.visibleWhen }),
      };
    }
    default:
      return assertNever(node.kind);
  }
}

/** The document's layout compiled into the artifact contract, in declaration order. */
export function compileLayout(
  compilation: Compilation,
  layout: readonly RawLayoutNode[],
): readonly LayoutNode[] {
  return compileChildren(compilation, layout, declaredFoldTargets(layout));
}
