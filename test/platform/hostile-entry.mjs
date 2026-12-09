import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/**
 * Loads one shipped entry in a bare Node process whose platform floor is removed and whose
 * ambient globals throw on first read, then exercises it once.
 *
 * The framework dependencies (`react`, `react-dom/server`, `react/jsx-runtime`) are imported
 * before the hostile globals are installed: they are peers the host supplies, not modules this
 * repository ships, and React's development build reads `process.env.NODE_ENV` at module scope.
 * Everything imported after the switch is the package under test and every module it reaches.
 *
 * Writes its answer as one JSON line through a bound stdout writer, because `process` itself is
 * one of the getters that throws after the switch.
 */

const [repoRoot, entryKind] = process.argv.slice(2);
if (repoRoot === undefined || entryKind === undefined) {
  throw new Error('usage: hostile-entry.mjs <repo-root> <runtime|react>');
}

const stdoutWrite = process.stdout.write.bind(process.stdout);
const write = (line) => stdoutWrite(`${line}\n`);
const require = createRequire(`${repoRoot}/package.json`);

/** The APIs above the ES2022 floor every shipped entry claims, removed before the entry loads. */
const FLOOR_OBJECT_MEMBERS = [
  ['Object', 'groupBy'],
  ['Array', 'fromAsync'],
  ['Promise', 'withResolvers'],
];

/** Prototype methods that arrived after the floor, removed for the same reason. */
const FLOOR_PROTOTYPE_MEMBERS = [
  ['Array', 'toSorted'],
  ['Array', 'toReversed'],
  ['Array', 'toSpliced'],
  ['Array', 'with'],
  ['String', 'isWellFormed'],
];

/** Globals a target-neutral module may never read at module scope or during a pass. */
const AMBIENT_GLOBALS = [
  'process',
  'Buffer',
  'require',
  '__dirname',
  'global',
  'Intl',
  'navigator',
];

const removed = [];
const armed = [];

function removeFloor() {
  for (const [ownerName, member] of FLOOR_OBJECT_MEMBERS) {
    const owner = globalThis[ownerName];
    if (owner !== undefined && Reflect.has(owner, member)) {
      if (!Reflect.deleteProperty(owner, member)) {
        throw new Error(`could not remove ${ownerName}.${member}`);
      }
      removed.push(`${ownerName}.${member}`);
    }
  }
  for (const [ownerName, member] of FLOOR_PROTOTYPE_MEMBERS) {
    const owner = globalThis[ownerName]?.prototype;
    if (owner !== undefined && Reflect.has(owner, member)) {
      if (!Reflect.deleteProperty(owner, member)) {
        throw new Error(`could not remove ${ownerName}.prototype.${member}`);
      }
      removed.push(`${ownerName}.prototype.${member}`);
    }
  }
  if (Reflect.has(globalThis, 'structuredClone')) {
    if (!Reflect.deleteProperty(globalThis, 'structuredClone')) {
      throw new Error('could not remove structuredClone');
    }
    removed.push('structuredClone');
  }
}

function armAmbient() {
  for (const name of AMBIENT_GLOBALS) {
    armed.push(name);
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        throw new Error(`ambient global read: ${name}`);
      },
    });
  }
  for (const [owner, property] of [
    [Date, 'now'],
    [Math, 'random'],
  ]) {
    const name = owner === Date ? 'Date.now' : 'Math.random';
    armed.push(name);
    Object.defineProperty(owner, property, {
      configurable: true,
      get() {
        throw new Error(`ambient property read: ${name}`);
      },
    });
  }
}

const MINIMAL_SCHEMA = {
  schemaId: 'platform_floor',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_a', primitive: 'decimal', control: 'decimal' }],
  rules: [],
};

async function exerciseReact(entryUrl, React, server) {
  const module = await import(entryUrl);
  const { FormProvider, useField } = module;
  function Control() {
    const field = useField('f_a');
    return React.createElement('span', null, field.text);
  }
  const html = server.renderToString(
    React.createElement(
      FormProvider,
      {
        compiled: MINIMAL_SCHEMA,
        initialValues: { f_a: '2' },
        access: [{ fieldId: 'f_a', access: 'read_write' }],
      },
      React.createElement(Control),
    ),
  );
  return { names: Object.keys(module).length, html };
}

async function exerciseRuntime(entryUrls) {
  const doors = [];
  let module;
  for (const [name, url] of entryUrls) {
    const loaded = await import(url);
    doors.push(`${name}:${String(Object.keys(loaded).length)}`);
    module ??= loaded;
  }
  const report = module.evaluate(MINIMAL_SCHEMA, { values: { f_a: '2' } });
  const canonical = module.canonicalizeRestricted({ b: 1, a: [true, null, 'x'] });
  return {
    names: doors.length,
    doors,
    status: report.status,
    canonical,
  };
}

let result;
try {
  let React;
  let server;
  let entryUrls;
  if (entryKind === 'react') {
    React = await import(pathToFileURL(require.resolve('react')).href);
    server = await import(pathToFileURL(require.resolve('react-dom/server')).href);
    await import(pathToFileURL(require.resolve('react/jsx-runtime')).href);
    entryUrls = [['react', pathToFileURL(require.resolve('@azx-pbc/axiom-react')).href]];
  } else {
    entryUrls = [
      ['runtime', '@azx-pbc/axiom-runtime'],
      ['evaluate', '@azx-pbc/axiom-runtime/evaluate'],
      ['describe', '@azx-pbc/axiom-runtime/describe'],
      ['lookup', '@azx-pbc/axiom-runtime/lookup'],
      ['cache', '@azx-pbc/axiom-runtime/cache'],
      ['messages', '@azx-pbc/axiom-runtime/messages'],
      ['categories', '@azx-pbc/axiom-runtime/messages/categories'],
      ['docs', '@azx-pbc/axiom-runtime/docs'],
    ].map(([name, specifier]) => [name, pathToFileURL(require.resolve(specifier)).href]);
  }

  removeFloor();
  armAmbient();

  result =
    entryKind === 'react'
      ? await exerciseReact(entryUrls[0][1], React, server)
      : await exerciseRuntime(entryUrls);
  result = { ok: true, entry: entryKind, removed, armed, ...result };
} catch (error) {
  result = {
    ok: false,
    entry: entryKind,
    removed,
    armed,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

write(JSON.stringify(result));
