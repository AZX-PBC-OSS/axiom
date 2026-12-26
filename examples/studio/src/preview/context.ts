import {
  isRecord,
  isReservedContextRoot,
  toContextRootKey,
  toContextRoots,
} from '@azx-pbc/axiom-runtime';
import type { ContextRoot } from '@azx-pbc/axiom-runtime';

/**
 * Projects a host's hydrated context onto the roots one preview artifact declares.
 *
 * The engine refuses an undeclared key and a reserved root by name, which is the right boundary
 * for a deployed form whose host owns the context. A studio preview is mounted over a draft that
 * may declare only a subset of the host's facts, or none at all, so the pane filters the host
 * object to the preview's own declarations before the session sees it. The declared path may be
 * spelled bare or with its leading `context.` prefix (the runtime owns that normalization), and
 * a nested host object is kept only where it navigates to a declared root; a declared structured
 * root is kept whole, exactly as it is for the runtime's converter.
 */
export function previewContextOf(
  contextRoots: readonly ContextRoot[] | undefined,
  hydrated: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (hydrated === undefined || contextRoots === undefined) return undefined;
  const declaredRoots = contextRoots.filter(
    (root) => !isReservedContextRoot(toContextRootKey(root.path)),
  );
  if (declaredRoots.length === 0) return undefined;
  const declared = new Set(declaredRoots.map((root) => toContextRootKey(root.path)));
  const prefixes = new Set<string>();
  for (const key of declared) {
    let end = key.indexOf('.');
    while (end !== -1) {
      prefixes.add(key.slice(0, end));
      end = key.indexOf('.', end + 1);
    }
  }
  const entries = projectEntries(hydrated, '', declared, prefixes);
  if (entries.length === 0) return undefined;
  return toContextRoots({ context: { roots: declaredRoots } }, Object.fromEntries(entries));
}

/** The entries of one context object that lead to a declared root, at any navigation depth. */
function projectEntries(
  source: Readonly<Record<string, unknown>>,
  prefix: string,
  declared: ReadonlySet<string>,
  prefixes: ReadonlySet<string>,
): readonly [string, unknown][] {
  const entries: [string, unknown][] = [];
  for (const [key, value] of Object.entries(source)) {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (isReservedContextRoot(path)) continue;
    if (declared.has(path)) {
      entries.push([key, value]);
      continue;
    }
    if (!prefixes.has(path)) continue;
    if (!isRecord(value)) {
      // Let the converter name an invalid declared navigation path rather than hiding it as UNKNOWN.
      entries.push([key, value]);
      continue;
    }
    const nested = projectEntries(value, path, declared, prefixes);
    if (nested.length > 0) entries.push([key, Object.fromEntries(nested)]);
  }
  return entries;
}
