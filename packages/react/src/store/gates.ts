import type { GateItemResult, GateOutcome, Outcome } from '@azx-pbc/axiom-runtime';
import type { SessionFormState } from '../session-engine.js';
import type { SessionSource } from '../session-source.js';
import { sameFieldRefs, sameWireParams } from './derive.js';

/**
 * One gate a control presents, exactly as the derived state folded it.
 *
 * The gate surface is a projection, never a second verdict: `status` is the rule's own
 * four-valued result and `outcome` is `gateOutcome`'s table, so a UI badge and a submitted
 * readiness answer cannot disagree. `open` is a presentation convenience, not an
 * authorisation — the server decides again (`[ACCESS-7.1.1]`).
 */
export interface GateView {
  readonly gateId: string;
  readonly hard: boolean;
  readonly status: Outcome;
  readonly outcome: GateOutcome;
  readonly items: readonly GateItemResult[];
  readonly open: boolean;
}

/** The gate a caller acts on when it names none is the artifact's designation. */
export function gateViewOf(
  source: Pick<SessionSource, 'schemaId' | 'primaryGateId'>,
  form: SessionFormState,
  gateId: string | undefined,
): GateView | undefined {
  const named = gateId ?? source.primaryGateId;
  if (named === undefined) return undefined;
  const gate = form.gates.find((entry) => entry.gateId === named);
  if (gate === undefined) {
    throw new Error(
      `@azx-pbc/axiom-react: gate ${JSON.stringify(named)} is not declared by schema ${source.schemaId}`,
    );
  }
  return Object.freeze({
    gateId: gate.gateId,
    hard: gate.hard,
    status: gate.status,
    outcome: gate.outcome,
    items: gate.items,
    open: gate.outcome === 'OPEN' || gate.outcome === 'OVERRIDDEN' || gate.outcome === 'INACTIVE',
  });
}

/** Whether two gate views state the same facts, so an unrelated publish keeps the identity. */
export function sameGateView(left: GateView | undefined, right: GateView | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.gateId === right.gateId &&
    left.hard === right.hard &&
    left.status === right.status &&
    left.outcome === right.outcome &&
    left.open === right.open &&
    sameItems(left.items, right.items)
  );
}

/** Whether two item lists state the same verdicts; a new engine rebuilds them each pass. */
function sameItems(left: readonly GateItemResult[], right: readonly GateItemResult[]): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        item.itemId === other.itemId &&
        item.status === other.status &&
        item.messageKey === other.messageKey &&
        item.ruleId === other.ruleId &&
        item.paramsWithheld === other.paramsWithheld &&
        sameWireParams(item.params, other.params) &&
        sameFieldRefs(item.fields, other.fields)
      );
    })
  );
}
