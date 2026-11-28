import { isRecord } from '@azx-pbc/axiom-runtime';
import type { SchemaDiagnostic } from './diagnostic.js';

/**
 * A publish vector pasted where a document belongs, as the one refusal that explains it.
 *
 * A vector wraps the form document as its `schema` member and states the input, environment
 * and expectation the run judges it by. Checked as a document, the wrapper is a root missing
 * every required member and carrying several it cannot admit, so the author reads one refusal
 * per member and a suggestion that the wrapper's `schema` was a misspelling of `schemaId`.
 * None of that names the mistake: the file is a vector, and the document inside it is what the
 * command was asked to check.
 *
 * The wrapper is recognised from the data alone: the root declares no `schemaId`, and its
 * `schema` member is an object that does. A document cannot carry a `schema` member at all, so
 * a tree that answers this way is a vector and never a document with an odd spelling.
 */
export function publishVectorDiagnostic(document: unknown): SchemaDiagnostic | undefined {
  if (!isRecord(document)) return undefined;
  if (document['schemaId'] !== undefined) return undefined;
  const inner = document['schema'];
  if (!isRecord(inner)) return undefined;
  if (typeof inner['schemaId'] !== 'string') return undefined;
  return {
    code: 'SCHEMA_INVALID',
    path: '$',
    detail:
      'this is a publish vector, not a document: its `schema` member is the document — save that member alone as the file to check, because the other members describe the run rather than the form',
    instancePath: [],
    repairStated: true,
  };
}
