import type { LiteralDomain } from '../../model/types.js';
import { walkFieldPath } from '../reader-paths.js';
import type { DeclaredPath } from '../reader-paths.js';
import { elementDomainOfField, isContextRootPath } from './declarations.js';
import type { RecordIndex } from './declarations.js';

/**
 * Path answers memoised for one evaluation.
 *
 * A comprehension asks the same question of the same path once per element — which
 * declaration it reaches, the primitive that declaration pins, and whether it is a context
 * root — while the declaration cannot change during the evaluation. Re-walking the path was
 * pure per-element work. The memo is per reader, so it never outlives the artifact and record
 * it was derived for.
 */
export class ReadMemo {
  private readonly index: RecordIndex;
  private readonly walkedPaths = new Map<string, DeclaredPath | undefined>();
  private readonly pathDomains = new Map<string, LiteralDomain | undefined>();
  private readonly elementDomains = new Map<string, LiteralDomain | undefined>();
  private readonly contextPaths = new Map<string, boolean>();

  constructor(index: RecordIndex) {
    this.index = index;
  }

  /** The declaration a path reaches, walked by the one resolver every path question uses. */
  walked(path: string): DeclaredPath | undefined {
    if (this.walkedPaths.has(path)) return this.walkedPaths.get(path);
    const walked = walkFieldPath(path, this.index.fieldsByPath);
    this.walkedPaths.set(path, walked);
    return walked;
  }

  /** Whether a path reads a context root rather than a declared record field. */
  isContextPath(path: string): boolean {
    const cached = this.contextPaths.get(path);
    if (cached !== undefined) return cached;
    const answer = isContextRootPath(path, this.index);
    this.contextPaths.set(path, answer);
    return answer;
  }

  /** The declared primitive of a path, from its context root or its field declaration. */
  domainOf(path: string): LiteralDomain | undefined {
    if (this.pathDomains.has(path)) return this.pathDomains.get(path);
    const domain = this.isContextPath(path)
      ? this.index.contextRoots.get(path.slice('context.'.length))?.primitive
      : // A member read carries the member's own domain, so a comparison or a key over
        // `f_fee.minor` asks the equality rule in `decimal` rather than guessing it from the
        // wire spelling.
        this.walked(path)?.field.primitive;
    this.pathDomains.set(path, domain);
    return domain;
  }

  /**
   * The declared element domain of a list path: the `items` a declared field states, or the
   * ones a context root states. A list whose declaration names no items — an open array or
   * one of record items — has no element domain, and a value's shape is not a declaration, so
   * nothing is inferred from what the list happens to hold.
   */
  elementDomainOf(path: string): LiteralDomain | undefined {
    if (this.elementDomains.has(path)) return this.elementDomains.get(path);
    const domain = this.isContextPath(path)
      ? this.index.contextRoots.get(path.slice('context.'.length))?.items?.primitive
      : elementDomainOfField(this.walked(path)?.field);
    this.elementDomains.set(path, domain);
    return domain;
  }
}
