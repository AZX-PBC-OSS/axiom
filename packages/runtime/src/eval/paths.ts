import type { LiteralDomain } from '../model/types.js';

/**
 * The path answers a binder scope gives, memoised for one evaluation.
 *
 * A comprehension asks the same question of the same path once per element — what segments
 * it spells, which declared path the binder maps it to, and the primitive that declaration
 * pins — while the declaration cannot change during the evaluation. Splitting and joining
 * the text again was pure per-element allocation. The memo is per evaluator, so it never
 * outlives the artifact and record it was derived for.
 */
export class BinderPaths {
  private readonly segments = new Map<string, readonly string[]>();
  private readonly declarations = new Map<string, string | undefined>();
  private readonly domains = new Map<string, LiteralDomain | undefined>();

  /** The segments of a dotted path. */
  segmentsOf(path: string): readonly string[] {
    const cached = this.segments.get(path);
    if (cached !== undefined) return cached;
    const segments = path.split('.');
    this.segments.set(path, segments);
    return segments;
  }

  /**
   * The declared path a binder path names. A binder alone has no member path to descend
   * through; only a member below it is resolved against the array's declaration.
   */
  declarationOf(path: string, origin: string, head: string): string | undefined {
    if (head === '$i') return undefined;
    const key = `${origin}\u0000${path}`;
    if (this.declarations.has(key)) return this.declarations.get(key);
    const rest = this.segmentsOf(path).slice(1);
    const declaration = rest.length === 0 ? undefined : `${origin}.${rest.join('.')}`;
    this.declarations.set(key, declaration);
    return declaration;
  }

  /** The primitive a declaration pins, memoised by the declaration path. */
  domainOf(
    declaration: string,
    declaredDomain: (path: string) => LiteralDomain | undefined,
  ): LiteralDomain | undefined {
    if (this.domains.has(declaration)) return this.domains.get(declaration);
    const domain = declaredDomain(declaration);
    this.domains.set(declaration, domain);
    return domain;
  }
}
