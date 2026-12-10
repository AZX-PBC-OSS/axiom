import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkImportTimeEffects,
  formatImportTimeEffects,
  importTimeEffects,
} from '../../tools/import-time-effects.js';

/**
 * The `sideEffects` gate, held to its own failure.
 *
 * A manifest may claim a package has no import-time effects only when every shipped module's top
 * level runs nothing and every declaration it makes computes its value from the module's own
 * bindings and the language's intrinsics, because a bundler that drops an unused import would drop
 * whatever that module reached for on the way in. `tools/import-time-effects.ts` proves the claim
 * against the emitted modules in the packaging lane; the cases here hold its statement rule and its report to
 * in-memory and temporary-workspace fixtures, so this suite never walks the repository to restate
 * what the gate already proves over `dist`.
 */

const WORKSPACE = 'packages:\n  - packages/*\n';

function write(absolute: string, text: string): void {
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, text, 'utf8');
}

/** A package whose default export is `./dist/index.js`, plus whatever modules a case emits. */
function writeBuiltPackage(
  root: string,
  directory: string,
  name: string,
  modules: Readonly<Record<string, string>>,
  bin?: Readonly<Record<string, string>>,
  entry = 'index.js',
): void {
  write(
    path.join(root, directory, 'package.json'),
    `${JSON.stringify({
      name,
      exports: { '.': { types: './dist/index.d.ts', default: `./dist/${entry}` } },
      ...(bin === undefined ? {} : { bin }),
    })}\n`,
  );
  for (const [relative, text] of Object.entries(modules)) {
    write(path.join(root, directory, 'dist', relative), text);
  }
}

function withWorkspace(test: (root: string) => void): void {
  const root = mkdtempSync(path.join(os.tmpdir(), 'axiom-import-time-effects-'));
  try {
    write(path.join(root, 'pnpm-workspace.yaml'), WORKSPACE);
    test(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('a module may declare at the top level, never run', () => {
  it('accepts every declaration kind and counts the module', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', {
        'index.js': [
          "import { helper } from './helper.js';",
          'export const value = 1;',
          'export function run() {}',
          'export class Runner {}',
          "export { helper } from './helper.js';",
          "export * from './helper.js';",
          'export default function main() {}',
          ';',
        ].join('\n'),
      });

      const report = checkImportTimeEffects(root);

      expect(report.findings).toEqual([]);
      expect(report.modules).toBe(1);
      expect(report.packages).toEqual(['@azx-pbc/alpha']);
    });
  });

  it('accepts a directive prologue, which reads as a statement but runs nothing', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', {
        'index.js': "'use strict';\nexport const value = 1;\n",
      });

      expect(checkImportTimeEffects(root).findings).toEqual([]);
    });
  });

  it('accepts a default-exported constant computed from intrinsics', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'export default Object.freeze({ answer: 42 });\n',
    );

    expect(effects).toEqual([]);
  });
});

describe('a module that runs at import fails the claim', () => {
  it('rejects an effect hidden in a variable initializer', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'const timer = setInterval(() => undefined, 1);\nexport { timer };\n',
    );

    expect(effects).toEqual([
      {
        module: 'dist/index.js',
        statement: 'VariableDeclaration',
        excerpt: 'const timer = setInterval(() => undefined, 1);',
        reaches: ['setInterval'],
      },
    ]);
  });

  // The accepted shape the build actually ships: frozen tables computed from the module's own
  // bindings, the intrinsics, and a helper it imports. An imported factory is treated as the
  // module's own binding, so a host effect hidden inside one is the rule's stated limit rather
  // than something this case claims to prove absent.
  it('accepts a table computed from the module’s own bindings, an imported helper and the intrinsics', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        "import { hints } from './hints.js';",
        'const TABLE = Object.freeze(new Set([1, 2]));',
        "const COPY = hints('text');",
        'const KEY = "size";',
        'const BY_KEY = { [KEY]: TABLE.size };',
        'export const COUNT = TABLE.size;',
      ].join('\n'),
    );

    expect(effects).toEqual([]);
  });

  it('rejects a dynamic import the declaration starts while the module loads', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      "const settings = import('./settings.js');\nexport { settings };\n",
    );

    expect(effects).toMatchObject([{ statement: 'VariableDeclaration', reaches: ['import'] }]);
  });

  it('rejects host work the initializer runs through an immediately-invoked function', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'const ready = (() => { process.exitCode = 1; return true; })();\n',
    );

    expect(effects).toMatchObject([{ statement: 'VariableDeclaration', reaches: ['process'] }]);
  });

  it('rejects host work in a named function the initializer calls directly', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      ['function register() { globalThis.__axiom = {}; }', 'const registered = register();'].join(
        '\n',
      ),
    );

    expect(effects).toMatchObject([{ statement: 'VariableDeclaration', reaches: ['globalThis'] }]);
  });

  it('accepts a named function expression’s own binding when it is invoked', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        'const value = (function recurse(count) {',
        '  return count === 0 ? 0 : recurse(count - 1);',
        '})(2);',
      ].join('\n'),
    );

    expect(effects).toEqual([]);
  });

  it('accepts the arguments binding of an immediately-invoked function', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'const count = (function () { return arguments.length; })(1);\n',
    );

    expect(effects).toEqual([]);
  });

  it('accepts the arguments binding of a named function callback', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      ['function count() { return arguments.length; }', 'const counts = [1].map(count);'].join(
        '\n',
      ),
    );

    expect(effects).toEqual([]);
  });

  it('accepts a local value that shadows a function with the same name', () => {
    for (const source of [
      [
        'function register() { globalThis.__axiom = {}; }',
        'const result = (() => {',
        '  const register = 1;',
        '  return Math.max(register, 2);',
        '})();',
      ].join('\n'),
      [
        'function register() { globalThis.__axiom = {}; }',
        'function count(register) { return Math.max(register, 2); }',
        'const result = [1].map(count);',
      ].join('\n'),
      [
        'function register() { globalThis.__axiom = {}; }',
        'function count() {',
        '  if (Math.random() > 0.5) { const register = 1; return [1].map(register); }',
        '  return 0;',
        '}',
        'const result = [1].map(count);',
      ].join('\n'),
    ]) {
      expect(importTimeEffects('dist/index.js', source), source).toEqual([]);
    }
  });

  it('keeps an outer callback visible outside a shadowing lexical scope', () => {
    for (const declaration of [
      'if (Math.random() > 0.5) { const register = 1; }',
      'for (const register of [1]) { Math.max(register, 2); }',
    ]) {
      const effects = importTimeEffects(
        'dist/index.js',
        [
          'function register() { globalThis.__axiom = {}; }',
          'function count() {',
          `  ${declaration}`,
          '  return [1].map(register);',
          '}',
          'const result = [1].map(count);',
        ].join('\n'),
      );

      expect(effects, declaration).toMatchObject([
        { statement: 'VariableDeclaration', reaches: ['globalThis'] },
      ]);
    }
  });

  it('follows a function-scoped callback beyond the block that declares it', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        'const result = (() => {',
        '  if (Math.random() > 0.5) {',
        '    var register = () => { globalThis.__axiom = {}; };',
        '  }',
        '  return [1].map(register);',
        '})();',
      ].join('\n'),
    );

    expect(effects).toMatchObject([{ statement: 'VariableDeclaration', reaches: ['globalThis'] }]);
  });

  it('accepts a named class expression’s own binding in a static initializer', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'export const Table = class Named { static size = Named.name.length; };\n',
    );

    expect(effects).toEqual([]);
  });

  it('accepts a catch binding local to an immediately-invoked function', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        'const value = (() => {',
        "  try { return JSON.parse('1'); }",
        '  catch (error) { return error; }',
        '})();',
      ].join('\n'),
    );

    expect(effects).toEqual([]);
  });

  it('rejects host work the initializer hands to a callback it calls', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'const marks = ["a"].map((name) => document.title + name);\n',
    );

    expect(effects).toMatchObject([{ statement: 'VariableDeclaration', reaches: ['document'] }]);
  });

  it('rejects host work in a named callback the initializer calls', () => {
    for (const declaration of [
      'function register() { globalThis.__axiom = {}; }',
      'const register = () => { globalThis.__axiom = {}; };',
    ]) {
      const effects = importTimeEffects(
        'dist/index.js',
        `${declaration}\nconst registered = ["axiom"].map(register);\n`,
      );

      expect(effects, declaration).toMatchObject([
        { statement: 'VariableDeclaration', reaches: ['globalThis'] },
      ]);
    }
  });

  it('rejects host work in a callback local to an immediately-invoked function', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        'const registered = (() => {',
        '  function register() { globalThis.__axiom = {}; }',
        '  return ["axiom"].map(register);',
        '})();',
      ].join('\n'),
    );

    expect(effects).toMatchObject([{ statement: 'VariableDeclaration', reaches: ['globalThis'] }]);
  });

  it('rejects a host read in a destructuring default, which runs with the declaration', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        "import { options } from './options.js';",
        'const { startedAt = performance.now() } = options;',
      ].join('\n'),
    );

    expect(effects).toMatchObject([{ statement: 'VariableDeclaration', reaches: ['performance'] }]);
  });

  it('reads a parameter default the module supplies when it calls the function', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'const earliest = [1, 2].map((value = Date.now()) => value);\n',
    );

    expect(effects).toMatchObject([{ statement: 'VariableDeclaration', reaches: ['Date'] }]);
  });

  it('leaves a stored function alone, because it runs when a caller invokes it', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'export const report = () => console.log("x");\nexport default () => console.log("y");\n',
    );

    expect(effects).toEqual([]);
  });

  it('reads a class by its static members, which run when the class is made', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        'export class Runs {',
        '  static startedAt = performance.now();',
        '  later() { return console.log(1); }',
        '}',
      ].join('\n'),
    );

    expect(effects).toMatchObject([
      { statement: 'ExportNamedDeclaration', reaches: ['performance'] },
    ]);
  });

  it('accepts a static block that computes from its own local declarations', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        'export class Table {',
        '  static {',
        '    const size = 1;',
        '    this.size = size;',
        '  }',
        '}',
      ].join('\n'),
    );

    expect(effects).toEqual([]);
  });

  it('rejects host work inside a static block', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'export class Runs { static { setInterval(() => undefined, 1); } }\n',
    );

    expect(effects).toMatchObject([
      { statement: 'ExportNamedDeclaration', reaches: ['setInterval'] },
    ]);
  });

  it('rejects host work in a local class constructor when constructed at module scope', () => {
    for (const source of [
      [
        'class Registry { constructor() { globalThis.__axiom = this; } }',
        'export const registry = new Registry();',
      ].join('\n'),
      [
        'const Registry = class { constructor() { globalThis.__axiom = this; } };',
        'export const registry = new Registry();',
      ].join('\n'),
      'export const registry = new (class { constructor() { globalThis.__axiom = this; } })();\n',
    ]) {
      expect(importTimeEffects('dist/index.js', source), source).toMatchObject([
        { statement: 'ExportNamedDeclaration', reaches: ['globalThis'] },
      ]);
    }
  });

  it('rejects host work in instance-field initializers of a constructed local class', () => {
    for (const field of ['startedAt = performance.now();', '#startedAt = performance.now();']) {
      const effects = importTimeEffects(
        'dist/index.js',
        [`class Table { ${field} }`, 'export const table = new Table();'].join('\n'),
      );

      expect(effects, field).toMatchObject([
        { statement: 'ExportNamedDeclaration', reaches: ['performance'] },
      ]);
    }
  });

  it('follows instance methods and getters called during local class construction', () => {
    for (const source of [
      [
        'class Registry {',
        '  constructor() { this.init(); }',
        '  init() { globalThis.__axiom = this; }',
        '}',
        'export const registry = new Registry();',
      ].join('\n'),
      [
        'class Registry {',
        '  ready = this.#init();',
        '  #init() { globalThis.__axiom = this; return true; }',
        '}',
        'export const registry = new Registry();',
      ].join('\n'),
      [
        'class Registry {',
        '  constructor() { void this.token; }',
        '  get token() { return globalThis.__axiom; }',
        '}',
        'export const registry = new Registry();',
      ].join('\n'),
    ]) {
      expect(importTimeEffects('dist/index.js', source), source).toMatchObject([
        { statement: 'ExportNamedDeclaration', reaches: ['globalThis'] },
      ]);
    }
  });

  it('follows superclass construction and static blocks constructing a local class', () => {
    const inherited = importTimeEffects(
      'dist/index.js',
      [
        'class Base { constructor() { console.log("base"); } }',
        'class Child extends Base {}',
        'export const child = new Child();',
      ].join('\n'),
    );
    expect(inherited).toMatchObject([
      { statement: 'ExportNamedDeclaration', reaches: ['console'] },
    ]);

    const fromStaticBlock = importTimeEffects(
      'dist/index.js',
      [
        'class Registry {',
        '  constructor() { globalThis.__axiom = this; }',
        '  static { new Registry(); }',
        '}',
      ].join('\n'),
    );
    expect(fromStaticBlock).toMatchObject([
      { statement: 'ClassDeclaration', reaches: ['globalThis'] },
    ]);
  });

  it('accepts constructing a pure local class whose uncalled methods touch the host', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        'class Store {',
        '  items = new Map();',
        '  constructor(seed) { this.seed = seed; }',
        '  logLater() { console.log(this.items); }',
        '  static make(seed) { return new Store(seed); }',
        '}',
        'export const store = new Store(1);',
      ].join('\n'),
    );

    expect(effects).toEqual([]);
  });

  it('terminates on self-constructing local classes without overflowing the walk', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      [
        'class Node {',
        '  constructor(depth) {',
        '    this.child = depth > 0 ? new Node(depth - 1) : null;',
        '  }',
        '}',
        'export const root = new Node(1);',
      ].join('\n'),
    );

    expect(effects).toEqual([]);
  });

  it('rejects a host read in a computed class member key, which runs when the class is made', () => {
    for (const prefix of ['static ', '']) {
      const effects = importTimeEffects(
        'dist/index.js',
        `export class Table {\n  ${prefix}[window.name]() { return 1; }\n}\n`,
      );

      expect(effects).toMatchObject([{ statement: 'ExportNamedDeclaration', reaches: ['window'] }]);
    }
  });

  it('rejects a host read in the extends expression, which runs when the class is made', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'export class Policy extends process.Policy {}\n',
    );

    expect(effects).toMatchObject([{ statement: 'ExportNamedDeclaration', reaches: ['process'] }]);
  });

  it('rejects a host read in a computed object-method key, which runs with the literal', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      'const table = { [document.title]() { return 1; } };\n',
    );

    expect(effects).toMatchObject([{ statement: 'VariableDeclaration', reaches: ['document'] }]);
  });

  it('names the module, the statement kind and the statement', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', {
        'index.js': 'export const value = 1;\nsetInterval(() => undefined, 1);\n',
      });

      const report = checkImportTimeEffects(root);

      expect(report.findings).toEqual([
        {
          module: 'packages/alpha/dist/index.js',
          statement: 'ExpressionStatement',
          excerpt: 'setInterval(() => undefined, 1);',
          reaches: ['setInterval'],
        },
      ]);
      const message = formatImportTimeEffects(report);
      expect(message).toContain('packages/alpha/dist/index.js: ExpressionStatement');
      expect(message).toContain('reaches `setInterval`');
      expect(message).toContain('setInterval(() => undefined, 1);');
    });
  });

  it('reaches a nested emitted module, not only the declared entry', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', {
        'index.js': 'export const value = 1;\n',
        'internal/register.js': 'globalThis.__axiom = {};\n',
      });

      expect(checkImportTimeEffects(root).findings).toMatchObject([
        { module: 'packages/alpha/dist/internal/register.js', statement: 'ExpressionStatement' },
      ]);
    });
  });

  it('reads a `bin` target as the program it is, and only that module', () => {
    withWorkspace((root) => {
      writeBuiltPackage(
        root,
        'packages/alpha',
        '@azx-pbc/alpha',
        {
          'index.js': 'export const value = 1;\n',
          'cli.js': 'program.parse(process.argv);\n',
          'internal/register.js': 'register();\n',
        },
        { alpha: './dist/cli.js' },
      );

      const report = checkImportTimeEffects(root);

      expect(report.programs).toEqual(['packages/alpha/dist/cli.js']);
      expect(report.findings).toMatchObject([
        { module: 'packages/alpha/dist/internal/register.js' },
      ]);
    });
  });

  it('does not exempt a `bin` module that is also a published door', () => {
    withWorkspace((root) => {
      writeBuiltPackage(
        root,
        'packages/alpha',
        '@azx-pbc/alpha',
        { 'cli.js': 'program.parse(process.argv);\n' },
        { alpha: './dist/cli.js' },
        'cli.js',
      );

      const report = checkImportTimeEffects(root);

      expect(report.programs).toEqual([]);
      expect(report.findings).toMatchObject([
        { module: 'packages/alpha/dist/cli.js', statement: 'ExpressionStatement' },
      ]);
    });
  });

  it('holds a `bin` target that declares only to the same silence as a door', () => {
    withWorkspace((root) => {
      writeBuiltPackage(
        root,
        'packages/alpha',
        '@azx-pbc/alpha',
        { 'index.js': 'export const value = 1;\n', 'cli.js': 'export const main = () => 0;\n' },
        { alpha: './dist/cli.js' },
      );

      const report = checkImportTimeEffects(root);

      expect(report.programs).toEqual([]);
      expect(report.findings).toEqual([]);
    });
  });
});

describe('the gate fails closed on what it cannot check', () => {
  it('names a missing build rather than reporting an empty pass', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', {});
      rmSync(path.join(root, 'packages/alpha/dist'), { recursive: true, force: true });

      expect(() => checkImportTimeEffects(root)).toThrow(/packages\/alpha\/dist.*pnpm typecheck/);
    });
  });

  it('names an emitted module it cannot parse', () => {
    withWorkspace((root) => {
      writeBuiltPackage(root, 'packages/alpha', '@azx-pbc/alpha', {
        'index.js': 'export const = ;\n',
      });

      expect(() => checkImportTimeEffects(root)).toThrow(
        /packages\/alpha\/dist\/index\.js: emitted module could not be parsed/,
      );
    });
  });

  it('walks only packages whose manifest publishes a built entry', () => {
    withWorkspace((root) => {
      write(
        path.join(root, 'packages/beta/package.json'),
        `${JSON.stringify({ name: '@azx-pbc/beta', exports: './src/index.ts' })}\n`,
      );
      write(path.join(root, 'packages/beta/src/index.ts'), 'startTimer();\n');

      expect(checkImportTimeEffects(root).modules).toBe(0);
    });
  });
});

describe('the excerpt the report prints', () => {
  it('keeps a multi-line statement to its first line and elides a long one', () => {
    const effects = importTimeEffects(
      'dist/index.js',
      `setTimeout(\n  () => {\n    register();\n  },\n  1,\n);\nregister('${'0'.repeat(200)}');\n`,
    );

    expect(effects.map((effect) => effect.statement)).toEqual([
      'ExpressionStatement',
      'ExpressionStatement',
    ]);
    expect(effects[0]?.excerpt).toBe('setTimeout(');
    expect(effects[1]?.excerpt).toHaveLength(121);
    expect(effects[1]?.excerpt.endsWith('…')).toBe(true);
  });
});
