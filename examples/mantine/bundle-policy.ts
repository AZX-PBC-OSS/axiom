/**
 * The policy `verify-bundle` applies to one production build, as a pure function.
 *
 * The application owns its UI: it may ship Axiom's headless layer (`@azx-pbc/axiom-runtime`) and
 * its React bindings (`@azx-pbc/axiom-react`), and nothing above them. Rollup's `chunk.modules`
 * is the assembly record — it names every module the bundler read, including one whose
 * contribution was tree-shaken out of the emitted bytes — so the package closure is decided from
 * that map rather than from text found in minified output. A forbidden third-party package
 * (`@radix-ui/*`, `lucide-react`) can be reachable without its name appearing in the emitted
 * bytes, which is why the text scan alone cannot enforce the policy; it is kept for the CSS and
 * token leakage a stylesheet carries.
 *
 * Kept apart from `verify-bundle.ts` so the refusals are exercised by a planted-defect test
 * without running a Vite build.
 */

/** The only Axiom packages a host that owns its own UI may ship. */
export const ALLOWED_AXIOM_PACKAGES: ReadonlySet<string> = new Set([
  '@azx-pbc/axiom-react',
  '@azx-pbc/axiom-runtime',
]);

/**
 * The Axiom packages this sample must actually reach: the headless engine and the bindings. A
 * build that dropped either would still paint, so "the graph carries some Axiom package" is not
 * the claim this gate makes.
 */
export const REQUIRED_AXIOM_PACKAGES: readonly string[] = [
  '@azx-pbc/axiom-runtime',
  '@azx-pbc/axiom-react',
];

/** Third-party package ids or prefixes no custom-UI host may carry. */
export const FORBIDDEN_PACKAGES: readonly string[] = ['@radix-ui/', 'lucide-react'];

/** Text that reaches the bundle only through an Axiom UI package or its stylesheets. */
export const FORBIDDEN_TEXT: readonly { readonly pattern: RegExp; readonly because: string }[] = [
  { pattern: /--ax-/u, because: 'the page ships Mantine CSS and no Axiom token sheet' },
  { pattern: /axiom-form-builder/u, because: 'the authoring UI is above this level' },
  { pattern: /@azx-pbc\/axiom-web/u, because: 'the reference renderer is above this level' },
];

/** One build's assembly record and emitted bytes, as the policy reads them. */
export interface BundleFacts {
  /** Every module id Rollup read, from its chunk module maps. */
  readonly modules: readonly string[];
  /** The JavaScript files the build emitted. */
  readonly scripts: readonly string[];
  /** The CSS files the build emitted. */
  readonly styles: readonly string[];
  /** Every emitted file's text, concatenated. */
  readonly text: string;
}

/** The npm package one module id belongs to, or `undefined` for first-party example source. */
export function packageOf(moduleId: string): string | undefined {
  const normalised = moduleId.replaceAll('\\', '/');
  const installed = normalised.lastIndexOf('/node_modules/');
  if (installed >= 0) {
    const segments = normalised
      .slice(installed + '/node_modules/'.length)
      .split('/')
      .filter((segment) => segment !== '');
    const first = segments[0];
    if (first === undefined) return undefined;
    if (first.startsWith('@')) {
      const second = segments[1];
      return second === undefined ? first : `${first}/${second}`;
    }
    return first;
  }
  const workspace = /(?:^|\/)packages\/([a-z0-9-]+)\//u.exec(normalised);
  const directory = workspace?.[1];
  if (directory === undefined) return undefined;
  return directory === 'axiom' ? '@azx-pbc/axiom' : `@azx-pbc/axiom-${directory}`;
}

/** Every way one build breaks the host's bundle policy, in the order a reader needs. */
export function bundleProblems(facts: BundleFacts): readonly string[] {
  const problems: string[] = [];
  if (facts.scripts.length === 0) problems.push('the build emitted no JavaScript');
  if (facts.styles.length === 0) problems.push('the build emitted no CSS');
  if (facts.modules.length === 0) problems.push('the build emitted no Rollup module map');

  const packages = new Set(
    facts.modules.flatMap((moduleId) => {
      const name = packageOf(moduleId);
      return name === undefined ? [] : [name];
    }),
  );

  for (const required of REQUIRED_AXIOM_PACKAGES) {
    if (!packages.has(required)) {
      problems.push(
        `the module graph does not reach ${required}, so the build did not exercise it`,
      );
    }
  }
  for (const name of [...packages].sort()) {
    if (name.startsWith('@azx-pbc/') && !ALLOWED_AXIOM_PACKAGES.has(name)) {
      problems.push(`the module graph carries ${name}, which is above this host's level`);
    }
    for (const forbidden of FORBIDDEN_PACKAGES) {
      if (name === forbidden || (forbidden.endsWith('/') && name.startsWith(forbidden))) {
        problems.push(`the module graph carries ${name}, which this host may not ship`);
      }
    }
  }
  for (const { pattern, because } of FORBIDDEN_TEXT) {
    if (pattern.test(facts.text)) {
      problems.push(`the emitted bytes match ${String(pattern)}: ${because}`);
    }
  }
  return [...new Set(problems)];
}
