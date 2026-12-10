import { describe, expect, it } from 'vitest';
import { checkLayerManifests, checkWorkspace } from '../../tools/check-layer-manifests.js';
import { parseLayerPolicy } from '../../tools/layer-policy.js';
import type { LayerPolicy, WorkspaceEntry, WorkspaceFacts } from '../../tools/layer-policy.js';
import { ROOT } from './support.js';

/**
 * The manifest layer gate against synthetic workspaces.
 *
 * `tools/check-layer-manifests.ts` is a tool, so its contract is tested against its own fixtures:
 * each case plants one manifest defect in an in-memory workspace and asserts the refusal it
 * produces. That keeps the gate's own failure modes honest without the test editing the repository
 * or depending on which package happens to be mid-change.
 */

const POLICY = {
  packages: {
    runtime: { level: 0, label: 'the runtime', allows: [] },
    compiler: { level: 1, label: 'the compiler', allows: ['runtime'] },
    web: { level: 2, label: 'the rendered web form', allows: ['runtime'] },
    'form-builder': {
      level: 3,
      label: 'the authoring UI',
      allows: ['runtime', 'web'],
    },
  },
  examples: {
    web: { level: 4, label: 'the web demo', allows: ['runtime'] },
  },
  optionalPeers: { 'packages/form-builder': ['@azx-pbc/axiom-web'] },
  forbiddenDependencies: ['^@mantine/'],
  sideEffects: { withoutStylesheets: false, withStylesheets: ['*.css'] },
};

function policy(): LayerPolicy {
  return parseLayerPolicy(POLICY);
}

interface ManifestInput {
  readonly dependencies?: Readonly<Record<string, string>> | undefined;
  readonly peerDependencies?: Readonly<Record<string, string>> | undefined;
  readonly optionalDependencies?: Readonly<Record<string, string>> | undefined;
  readonly devDependencies?: Readonly<Record<string, string>> | undefined;
  readonly peerDependenciesMeta?:
    | Readonly<Record<string, Readonly<Record<string, unknown>>>>
    | undefined;
  readonly sideEffects?: unknown;
}

function workspaceEntry(
  kind: 'package' | 'example',
  directory: string,
  manifest: ManifestInput = {},
): WorkspaceEntry {
  const suffix = directory.slice(directory.indexOf('/') + 1);
  return {
    kind,
    directory,
    manifest: {
      name: kind === 'package' ? `@azx-pbc/axiom-${suffix}` : `@azx-pbc/example-${suffix}`,
      sideEffects: false,
      ...manifest,
    },
  };
}

function facts(
  entries: readonly WorkspaceEntry[],
  stylesheets: Readonly<Record<string, readonly string[]>> = {},
): WorkspaceFacts {
  return { entries, emittedStylesheets: new Map(Object.entries(stylesheets)) };
}

/** A workspace whose manifests all satisfy the fixture policy. */
function compliant(): WorkspaceFacts {
  return facts(
    [
      workspaceEntry('package', 'packages/runtime'),
      workspaceEntry('package', 'packages/compiler', {
        dependencies: { '@azx-pbc/axiom-runtime': 'workspace:*' },
      }),
      workspaceEntry('package', 'packages/web', {
        dependencies: { '@azx-pbc/axiom-runtime': 'workspace:*' },
        sideEffects: ['*.css'],
      }),
      workspaceEntry('package', 'packages/form-builder', {
        dependencies: { '@azx-pbc/axiom-runtime': 'workspace:*' },
        peerDependencies: { '@azx-pbc/axiom-web': 'workspace:*' },
        peerDependenciesMeta: { '@azx-pbc/axiom-web': { optional: true } },
        sideEffects: ['*.css'],
      }),
      workspaceEntry('example', 'examples/web', {
        dependencies: { '@azx-pbc/axiom-runtime': 'workspace:*' },
      }),
    ],
    {
      'packages/web': ['styles.css'],
      'packages/form-builder': ['styles.css'],
    },
  );
}

/** The same workspace with one manifest replaced. */
function withManifest(
  workspace: WorkspaceFacts,
  directory: string,
  manifest: ManifestInput,
): WorkspaceFacts {
  return {
    ...workspace,
    entries: workspace.entries.map((entry) =>
      entry.directory === directory
        ? { ...entry, manifest: { ...entry.manifest, ...manifest } }
        : entry,
    ),
  };
}

describe('the layer policy parser', () => {
  it('refuses a policy it cannot read, rather than answering a short ladder', () => {
    expect(() => parseLayerPolicy({ ...POLICY, unexpected: true })).toThrowError(
      'tools/layer-policy.json has an unknown key `unexpected`',
    );
    expect(() =>
      parseLayerPolicy({
        ...POLICY,
        optionalPeers: { 'examples/web': ['@azx-pbc/axiom-web'] },
      }),
    ).toThrowError('optionalPeers names `examples/web`, which is not a registered package');
    expect(() =>
      parseLayerPolicy({
        ...POLICY,
        packages: { runtime: { level: 0, label: 'the runtime', allows: ['compiler'] } },
      }),
    ).toThrowError('allows names `compiler`, which is not a registered package or example');
  });

  it('refuses a forbidden-dependency pattern that is not a regular expression', () => {
    expect(() => parseLayerPolicy({ ...POLICY, forbiddenDependencies: ['['] })).toThrowError(
      'forbiddenDependencies pattern "[" is not a regular expression',
    );
  });

  it('refuses an empty stylesheet side-effect pattern', () => {
    for (const withStylesheets of [[], ['']]) {
      expect(() =>
        parseLayerPolicy({
          ...POLICY,
          sideEffects: { withoutStylesheets: false, withStylesheets },
        }),
      ).toThrowError(
        'sideEffects.withStylesheets must name the pattern a shipped stylesheet matches',
      );
    }
  });
});

describe('the manifest layer gate', () => {
  it('accepts a workspace whose manifests state the policy', () => {
    expect(checkLayerManifests(policy(), compliant())).toEqual([]);
  });

  it('refuses a manifest with no rung, and a policy rung with no manifest', () => {
    const workspace = compliant();
    const withExtra: WorkspaceFacts = {
      ...workspace,
      entries: [...workspace.entries, workspaceEntry('package', 'packages/extra')],
    };
    expect(checkLayerManifests(policy(), withExtra)).toEqual([
      'packages/extra/package.json is not registered in tools/layer-policy.json; add extra to packages.',
    ]);

    const stalePolicy = parseLayerPolicy({
      ...POLICY,
      packages: {
        ...POLICY.packages,
        ghost: { level: 9, label: 'a package nobody wrote', allows: [] },
      },
    });
    expect(checkLayerManifests(stalePolicy, compliant())).toEqual([
      'tools/layer-policy.json registers packages/ghost, but packages/ghost/package.json does not exist',
    ]);
  });

  it('refuses an example with no rung, and a policy example with no manifest', () => {
    const workspace = compliant();
    const withExtra: WorkspaceFacts = {
      ...workspace,
      entries: [...workspace.entries, workspaceEntry('example', 'examples/extra')],
    };
    expect(checkLayerManifests(policy(), withExtra)).toEqual([
      'examples/extra/package.json is not registered in tools/layer-policy.json; add extra to examples.',
    ]);

    const stalePolicy = parseLayerPolicy({
      ...POLICY,
      examples: {
        ...POLICY.examples,
        ghost: { level: 9, label: 'an example nobody wrote', allows: [] },
      },
    });
    expect(checkLayerManifests(stalePolicy, compliant())).toEqual([
      'tools/layer-policy.json registers examples/ghost, but examples/ghost/package.json does not exist',
    ]);
  });

  it('refuses a dependency, peer or optional edge beside or above the rung', () => {
    for (const member of ['dependencies', 'peerDependencies', 'optionalDependencies'] as const) {
      const workspace = withManifest(compliant(), 'packages/compiler', {
        [member]: { '@azx-pbc/axiom-web': 'workspace:*' },
      });
      expect(checkLayerManifests(policy(), workspace)).toEqual([
        `packages/compiler/package.json: ${member} declares packages/web (the rendered web form), an upward dependency; the compiler allows runtime`,
      ]);
    }
  });

  it('refuses a workspace specifier that no manifest provides', () => {
    const workspace = withManifest(compliant(), 'packages/compiler', {
      dependencies: { '@azx-pbc/axiom-ghost': 'workspace:*' },
    });
    expect(checkLayerManifests(policy(), workspace)).toEqual([
      'packages/compiler/package.json: dependencies declares @azx-pbc/axiom-ghost, a workspace package with no manifest in this repository',
    ]);
  });

  it('does not let a shared short key admit the example instead of the package', () => {
    // `form-builder` allows `web`, which names the renderer package. The web demo shares the key
    // and must not become an allowed dependency through it.
    const workspace = withManifest(compliant(), 'packages/form-builder', {
      dependencies: {
        '@azx-pbc/axiom-runtime': 'workspace:*',
        '@azx-pbc/example-web': 'workspace:*',
      },
    });
    expect(checkLayerManifests(policy(), workspace)).toEqual([
      'packages/form-builder/package.json: dependencies declares examples/web (the web demo), an upward dependency; the authoring UI allows runtime, web',
    ]);
  });

  it('refuses a default-component peer that a host cannot omit', () => {
    const required = withManifest(compliant(), 'packages/form-builder', {
      dependencies: {
        '@azx-pbc/axiom-runtime': 'workspace:*',
        '@azx-pbc/axiom-web': 'workspace:*',
      },
      peerDependencies: undefined,
      peerDependenciesMeta: undefined,
    });
    expect(checkLayerManifests(policy(), required)).toEqual([
      'packages/form-builder/package.json: declares @azx-pbc/axiom-web under dependencies, a required dependency; a default-component peer must be peerDependencies with peerDependenciesMeta["@azx-pbc/axiom-web"].optional = true',
    ]);

    const nonOptional = withManifest(compliant(), 'packages/form-builder', {
      peerDependenciesMeta: undefined,
    });
    expect(checkLayerManifests(policy(), nonOptional)).toEqual([
      'packages/form-builder/package.json: peerDependencies declares @azx-pbc/axiom-web without peerDependenciesMeta["@azx-pbc/axiom-web"].optional = true; a host that brings its own components could not install the package',
    ]);
  });

  it('refuses a default-component package installed as an optional dependency', () => {
    const workspace = withManifest(compliant(), 'packages/form-builder', {
      optionalDependencies: { '@azx-pbc/axiom-web': 'workspace:*' },
      peerDependencies: undefined,
      peerDependenciesMeta: undefined,
    });
    expect(checkLayerManifests(policy(), workspace)).toEqual([
      'packages/form-builder/package.json: declares @azx-pbc/axiom-web under optionalDependencies, an optional dependency; a default-component peer must be peerDependencies with peerDependenciesMeta["@azx-pbc/axiom-web"].optional = true',
    ]);
  });

  it('refuses a design-system dependency in any member of a published package', () => {
    for (const member of [
      'dependencies',
      'peerDependencies',
      'optionalDependencies',
      'devDependencies',
    ] as const) {
      const workspace = withManifest(compliant(), 'packages/runtime', {
        [member]: { '@mantine/core': '^8' },
      });
      const problems = checkLayerManifests(policy(), workspace);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`${member} declares @mantine/core`);
      expect(problems[0]).toContain('forbidden UI dependency');
    }
  });

  it('refuses a sideEffects claim that contradicts the emitted stylesheets', () => {
    const falseWithSheet = withManifest(compliant(), 'packages/form-builder', {
      sideEffects: false,
    });
    expect(checkLayerManifests(policy(), falseWithSheet)).toEqual([
      'packages/form-builder/package.json: declares sideEffects: false, but dist ships styles.css; a bundler would drop the sheet, so declare ["*.css"]',
    ]);

    const claimWithNothing: WorkspaceFacts = {
      ...compliant(),
      emittedStylesheets: new Map([['packages/web', ['styles.css']]]),
    };
    expect(checkLayerManifests(policy(), claimWithNothing)).toEqual([
      'packages/form-builder/package.json: declares the stylesheet side effect ["*.css"], but dist carries no emitted .css; run `pnpm packages:styles`',
    ]);

    const invalidShape = withManifest(compliant(), 'packages/web', { sideEffects: 'css' });
    expect(checkLayerManifests(policy(), invalidShape)).toEqual([
      'packages/web/package.json: declares sideEffects: "css"; a published package may declare false or ["*.css"]',
    ]);
  });

  it('passes against the committed workspace and its built stylesheets', () => {
    const result = checkWorkspace(ROOT);
    expect(result.problems).toEqual([]);
    expect(result.message).toContain('tools/layer-policy.json');
  });
});
