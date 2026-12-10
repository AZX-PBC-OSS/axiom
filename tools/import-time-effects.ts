import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import { discoverBuildSurfaces } from './dist-freshness.js';

/**
 * The `sideEffects` claim a published manifest makes, checked against the modules the build
 * emitted rather than trusted.
 *
 * A bundler reads that flag and drops an unused import. If a module nevertheless reaches for the
 * host while it is imported — starts a timer, writes the console, registers itself in a global —
 * the dropped import was not free and the flag is a lie, so an application that needed the effect
 * silently loses it.
 *
 * A shipped module therefore does two things at most: it declares, and it computes constants from
 * its own declarations and the language's intrinsics. The build does the second throughout — frozen
 * tables assembled at module scope are how these packages ship their data — so the rule cannot be
 * "no work at import". It is "no host at import": a statement may not reach a timer, the console,
 * `process`, `globalThis`, the clock or the DOM, because those are the effects a dropped import
 * would lose, and a statement that runs rather than declares is refused outright. An initializer
 * is therefore read, not skipped: the walk follows the expression a declaration evaluates and
 * names any binding it reaches that the module neither declares nor imports and that is not an
 * ECMAScript intrinsic.
 *
 * Function bodies and class constructors are read only where the statement itself may run them: an
 * immediately-invoked function, a named local function called directly, a local class constructed
 * with `new` (its instance fields, constructor body, and any `this` methods they invoke), or a
 * callback handed to a call at module scope. A function or method the module merely stores runs
 * later, when a caller invokes it, so its body is the module's API rather than its import cost.
 *
 * Scope is every workspace package whose manifest points an `exports`/`main` target at `dist` —
 * `discoverBuildSurfaces`, the same set the freshness gate holds, so a package that starts
 * publishing a built entry is covered without an edit here. A module may be a program rather than a
 * door when the manifest names it as a `bin` target and it runs: it is reached through `bin` and
 * not through `exports`/`main`, and deciding whether to run is exactly what it must do at import.
 * That exemption is derived from the manifest, so a package that adds or drops a `bin` entry cannot
 * leave a stale patch behind, and no file name is special-cased. A module published through both
 * remains a door and gets no exemption.
 *
 * Why a tool and not a Vitest case: the property belongs to the built artifact, so the walk runs
 * over `dist` in the packaging lane (`pnpm side-effects:check`, CI static-checks, release verify)
 * and never on the `pnpm lint` path, where parsing every emitted module would tax the edit loop. The
 * statement rule below is pure and `test/packaging/import-time-effects.test.ts` holds it over
 * in-memory modules, so no test walks the repository to restate what the gate proves.
 */

/** A top-level statement in a shipped module that runs when the module is imported. */
export interface ImportTimeEffect {
  /** The module, relative to the workspace root, with POSIX separators. */
  readonly module: string;
  /** The Babel statement kind that runs. */
  readonly statement: string;
  /** The statement's first source line, so the report names what to move. */
  readonly excerpt: string;
  /** The host bindings the statement reaches at import, so the report says why it is an effect. */
  readonly reaches: readonly string[];
}

/** What one run of the gate found. */
export interface ImportTimeReport {
  /** The packages whose emitted modules were read, in manifest order. */
  readonly packages: readonly string[];
  /** How many emitted modules were parsed. */
  readonly modules: number;
  /** The `bin` targets that were read as programs rather than doors. */
  readonly programs: readonly string[];
  /** The top-level statements that run at import. Empty when the claim holds. */
  readonly findings: readonly ImportTimeEffect[];
}

/** The names a module-scope expression may reach: the language's constructors and namespaces, which
 *  build and inspect values instead of touching the host. A timer, the console, `process`,
 *  `globalThis`, the clock and the DOM are host handles, and reaching one while the module loads is
 *  the effect a bundler's dropped import would lose. */
const INTRINSIC_BINDINGS: ReadonlySet<string> = new Set([
  'Array',
  'ArrayBuffer',
  'BigInt',
  'Boolean',
  'DataView',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'Error',
  'EvalError',
  'Float32Array',
  'Float64Array',
  'Infinity',
  'Int16Array',
  'Int32Array',
  'Int8Array',
  'isFinite',
  'isNaN',
  'JSON',
  'Map',
  'Math',
  'NaN',
  'Number',
  'Object',
  'parseFloat',
  'parseInt',
  'Promise',
  'Proxy',
  'RangeError',
  'ReferenceError',
  'Reflect',
  'RegExp',
  'Set',
  'String',
  'Symbol',
  'SyntaxError',
  'TypeError',
  'URIError',
  'Uint8Array',
  'Uint16Array',
  'Uint32Array',
  'WeakMap',
  'WeakSet',
  'undefined',
]);

/** Declaration kinds that bind a name rather than evaluate an expression. */
const DECLARATIONS: ReadonlySet<string> = new Set([
  'ClassDeclaration',
  'FunctionDeclaration',
  'VariableDeclaration',
]);

/** As much of a parsed node as the walk reads; structural, so the tool carries no AST library types. */
interface SyntaxNode {
  readonly type: string;
  readonly [field: string]: unknown;
}

/** Node fields that carry positions and comments rather than syntax. */
const NOT_SYNTAX: ReadonlySet<string> = new Set([
  'end',
  'extra',
  'innerComments',
  'leadingComments',
  'loc',
  'range',
  'start',
  'trailingComments',
]);

function isSyntaxNode(value: unknown): value is SyntaxNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value['type'] === 'string'
  );
}

/** The longest statement excerpt a report prints before eliding. */
const EXCERPT_LIMIT = 120;

/** Whether a value is a JSON object, so a nested member can be read without a cast. */
function isJsonObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every string a nested manifest target can resolve to. */
function moduleTargets(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(moduleTargets);
  if (isJsonObject(value)) return Object.values(value).flatMap(moduleTargets);
  return [];
}

function targetPath(packageDirectory: string, target: string): string {
  return path.posix.join(packageDirectory, target.replace(/^\.\//, ''));
}

interface PackageTargets {
  readonly bin: ReadonlySet<string>;
  readonly doors: ReadonlySet<string>;
}

/** The program and public-door modules one package manifest names, relative to the workspace. */
function packageTargets(root: string, packageDirectory: string): PackageTargets {
  const manifestFile = path.join(root, packageDirectory, 'package.json');
  const parsed: unknown = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (!isJsonObject(parsed)) throw new Error(`${manifestFile} is not a JSON object`);
  const bin = parsed['bin'];
  const named = typeof bin === 'string' ? [bin] : isJsonObject(bin) ? Object.values(bin) : [];
  return {
    bin: new Set(
      named
        .filter((value): value is string => typeof value === 'string')
        .map((value) => targetPath(packageDirectory, value)),
    ),
    doors: new Set(
      [parsed['exports'], parsed['main'], parsed['module']]
        .flatMap(moduleTargets)
        .map((value) => targetPath(packageDirectory, value)),
    ),
  };
}

/** Every emitted module under one `dist` tree, as absolute paths in stable order. */
function emittedModules(directory: string): readonly string[] {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((entry) => /\.(?:js|mjs|cjs)$/.test(entry))
    .map((entry) => path.join(directory, entry))
    .sort();
}

/** The syntax nodes an array field holds, ignoring positions, comments and holes. */
function nodes(value: unknown): readonly SyntaxNode[] {
  return Array.isArray(value) ? value.filter(isSyntaxNode) : [];
}

/** The names a binding pattern introduces, so a callback's parameters read as its own. */
function boundNames(pattern: unknown, into: Set<string>): void {
  if (Array.isArray(pattern)) {
    for (const element of pattern) boundNames(element, into);
    return;
  }
  if (!isSyntaxNode(pattern)) return;
  switch (pattern['type']) {
    case 'Identifier': {
      const name = pattern['name'];
      if (typeof name === 'string') into.add(name);
      return;
    }
    case 'VariableDeclarator':
      boundNames(pattern['id'], into);
      return;
    case 'AssignmentPattern':
      boundNames(pattern['left'], into);
      return;
    case 'RestElement':
      boundNames(pattern['argument'], into);
      return;
    case 'ObjectPattern':
      boundNames(pattern['properties'], into);
      return;
    case 'ObjectProperty':
      boundNames(pattern['value'], into);
      return;
    case 'ArrayPattern':
      boundNames(pattern['elements'], into);
      return;
    default:
      return;
  }
}

/** The names one module binds at its top level: what it imports and what it declares. */
function moduleBindings(body: readonly SyntaxNode[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const statement of body) {
    if (statement['type'] === 'ImportDeclaration') {
      for (const specifier of nodes(statement['specifiers'])) {
        const local = specifier['local'];
        if (isSyntaxNode(local) && typeof local['name'] === 'string') names.add(local['name']);
      }
      continue;
    }
    const declaration =
      statement['type'] === 'ExportNamedDeclaration' ||
      statement['type'] === 'ExportDefaultDeclaration'
        ? statement['declaration']
        : statement;
    if (!isSyntaxNode(declaration)) continue;
    if (declaration['type'] === 'VariableDeclaration')
      boundNames(declaration['declarations'], names);
    else if (DECLARATIONS.has(declaration['type'])) boundNames(declaration['id'], names);
  }
  return names;
}

/**
 * Whether a statement runs when the module is imported rather than only declaring.
 *
 * An export is as quiet as what it exports, and a directive prologue (`'use strict'`) is a string
 * literal in expression position: neither does anything. Every other statement does.
 */
function executesAtImport(statement: SyntaxNode): boolean {
  switch (statement['type']) {
    case 'ImportDeclaration':
    case 'ExportAllDeclaration':
    case 'EmptyStatement':
      return false;
    case 'ExportNamedDeclaration': {
      const declaration = statement['declaration'];
      return isSyntaxNode(declaration) && !DECLARATIONS.has(declaration['type']);
    }
    case 'ExportDefaultDeclaration':
      // The expression walk judges the exported value just as it judges a variable initializer.
      return false;
    case 'ExpressionStatement': {
      const expression = statement['expression'];
      return !(isSyntaxNode(expression) && expression['type'] === 'StringLiteral');
    }
    default:
      return !DECLARATIONS.has(statement['type']);
  }
}

/** Whether a node is a class declaration or class expression. */
function isClass(node: SyntaxNode): boolean {
  return node['type'] === 'ClassDeclaration' || node['type'] === 'ClassExpression';
}

/** Records a function/class declaration or a variable directly holding a function or class. */
function noteCallable(
  node: SyntaxNode,
  functions: Map<string, SyntaxNode>,
  classes: Map<string, SyntaxNode>,
): void {
  if (node['type'] === 'FunctionDeclaration') {
    const id = node['id'];
    if (isSyntaxNode(id) && typeof id['name'] === 'string') {
      functions.set(id['name'], node);
      classes.delete(id['name']);
    }
    return;
  }
  if (node['type'] === 'ClassDeclaration') {
    const id = node['id'];
    if (isSyntaxNode(id) && typeof id['name'] === 'string') {
      classes.set(id['name'], node);
      functions.delete(id['name']);
    }
    return;
  }
  if (node['type'] !== 'VariableDeclaration') return;
  const declared = new Set<string>();
  boundNames(node['declarations'], declared);
  // A local value hides an outer function or class even when the local value is not callable.
  for (const name of declared) {
    functions.delete(name);
    classes.delete(name);
  }
  for (const declarator of nodes(node['declarations'])) {
    const id = declarator['id'];
    const init = declarator['init'];
    if (isSyntaxNode(id) && typeof id['name'] === 'string' && isSyntaxNode(init)) {
      if (isFunction(init)) functions.set(id['name'], init);
      else if (isClass(init)) classes.set(id['name'], init);
    }
  }
}

/** The functions and classes a module binds at its top level, including values held in variables. */
function moduleCallables(body: readonly SyntaxNode[]): {
  readonly functions: ReadonlyMap<string, SyntaxNode>;
  readonly classes: ReadonlyMap<string, SyntaxNode>;
} {
  const functions = new Map<string, SyntaxNode>();
  const classes = new Map<string, SyntaxNode>();
  for (const statement of body) {
    const declaration =
      statement['type'] === 'ExportNamedDeclaration' ||
      statement['type'] === 'ExportDefaultDeclaration'
        ? statement['declaration']
        : statement;
    if (isSyntaxNode(declaration)) noteCallable(declaration, functions, classes);
  }
  varCallablesInside(body, functions, classes);
  return { functions, classes };
}

const EMPTY_METHODS: ReadonlyMap<string, SyntaxNode> = new Map();

/** The names, callable bindings, and active `this` methods visible to one expression. */
interface WalkScope {
  readonly names: ReadonlySet<string>;
  readonly functions: ReadonlyMap<string, SyntaxNode>;
  readonly classes: ReadonlyMap<string, SyntaxNode>;
  readonly thisMethods: ReadonlyMap<string, SyntaxNode>;
}

/**
 * Adds the functions and classes a running body declares, without crossing into a nested function
 * that waits for its own caller or a nested block whose bindings end with that block.
 */
function callablesInside(
  value: unknown,
  functions: Map<string, SyntaxNode>,
  classes: Map<string, SyntaxNode>,
): void {
  if (Array.isArray(value)) {
    for (const item of value) callablesInside(item, functions, classes);
    return;
  }
  if (!isSyntaxNode(value)) return;
  switch (value['type']) {
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
    case 'VariableDeclaration':
      noteCallable(value, functions, classes);
      return;
    case 'BlockStatement':
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement':
      return;
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
    case 'ObjectMethod':
    case 'ClassMethod':
    case 'ClassPrivateMethod':
    case 'ClassExpression':
      return;
    default: {
      for (const [field, child] of Object.entries(value)) {
        if (!NOT_SYNTAX.has(field)) callablesInside(child, functions, classes);
      }
    }
  }
}

/**
 * Adds `var` bindings, which remain visible after a nested block or loop. Lexical declarations
 * stay with `callablesInside` at the block that owns them; nested functions and classes are new
 * scopes and must not contribute their `var` bindings to the caller.
 */
function varCallablesInside(
  value: unknown,
  functions: Map<string, SyntaxNode>,
  classes: Map<string, SyntaxNode>,
): void {
  if (Array.isArray(value)) {
    for (const item of value) varCallablesInside(item, functions, classes);
    return;
  }
  if (!isSyntaxNode(value)) return;
  switch (value['type']) {
    case 'VariableDeclaration':
      if (value['kind'] === 'var') noteCallable(value, functions, classes);
      return;
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
    case 'ObjectMethod':
    case 'ClassMethod':
    case 'ClassPrivateMethod':
    case 'ClassDeclaration':
    case 'ClassExpression':
      return;
    default:
      for (const [field, child] of Object.entries(value)) {
        if (!NOT_SYNTAX.has(field)) varCallablesInside(child, functions, classes);
      }
  }
}

/** Resolves a `new` callee or `extends` target to a local class AST node when available. */
function resolveLocalClass(node: unknown, scope: WalkScope): SyntaxNode | undefined {
  if (!isSyntaxNode(node)) return undefined;
  if (isClass(node)) return node;
  if (node['type'] === 'Identifier' && typeof node['name'] === 'string') {
    return scope.classes.get(node['name']);
  }
  return undefined;
}

/** The lookup key for a non-computed member property (`name` for public, `#name` for private). */
function memberKeyOf(property: unknown): string | undefined {
  if (!isSyntaxNode(property)) return undefined;
  if (property['type'] === 'Identifier' && typeof property['name'] === 'string') {
    return property['name'];
  }
  if (property['type'] === 'PrivateName') {
    const id = property['id'];
    if (isSyntaxNode(id) && typeof id['name'] === 'string') return `#${id['name']}`;
  }
  return undefined;
}

/** Collects a class's own and inherited methods (instance or static) keyed by member name. */
function classMethodsOf(
  classNode: SyntaxNode,
  scope: WalkScope,
  staticOnly: boolean,
  seen: Set<SyntaxNode> = new Set(),
): ReadonlyMap<string, SyntaxNode> {
  if (seen.has(classNode)) return EMPTY_METHODS;
  seen.add(classNode);
  const methods = new Map<string, SyntaxNode>();
  const superClass = resolveLocalClass(classNode['superClass'], scope);
  if (superClass !== undefined) {
    for (const [key, method] of classMethodsOf(superClass, scope, staticOnly, seen)) {
      methods.set(key, method);
    }
  }
  const classBody = classNode['body'];
  if (!isSyntaxNode(classBody)) return methods;
  for (const member of nodes(classBody['body'])) {
    if (member['type'] !== 'ClassMethod' && member['type'] !== 'ClassPrivateMethod') continue;
    if (Boolean(member['static']) !== staticOnly) continue;
    if (member['kind'] === 'constructor' || member['computed'] === true) continue;
    const key = memberKeyOf(member['key']);
    if (key !== undefined) methods.set(key, member);
  }
  return methods;
}

/**
 * The host bindings one statement reaches while the module loads.
 *
 * The walk follows the expression a declaration evaluates (an initializer, an exported expression)
 * and reads every identifier in it that the module neither declares nor imports and that is not
 * an ECMAScript intrinsic. A function body or class constructor is read only where the statement
 * may run it: an immediately-invoked function, a named local call, a `new` expression targeting a
 * local class (including its instance fields, constructor, and `this` methods they invoke), or a
 * callback handed to a call at module scope, whether that callback is inline or a function the
 * module declares by name. A stored function runs later, when a caller invokes it, so its body is
 * the module's API, not its import cost. An object or class method is read the same way: its body
 * waits for a caller, but a computed key is evaluated when the literal or the class is made, and a
 * class's `extends` expression is too.
 */
function reachedHostBindings(
  statement: SyntaxNode,
  bound: ReadonlySet<string>,
  functions: ReadonlyMap<string, SyntaxNode>,
  classes: ReadonlyMap<string, SyntaxNode>,
): readonly string[] {
  const reached = new Set<string>();
  const runningCallables = new Set<SyntaxNode>();
  const visitClassConstruction = (classNode: SyntaxNode, scope: WalkScope): void => {
    if (runningCallables.has(classNode)) return;
    runningCallables.add(classNode);
    const names = new Set(scope.names);
    const innerFunctions = new Map(scope.functions);
    const innerClasses = new Map(scope.classes);
    const id = classNode['id'];
    boundNames(id, names);
    if (isSyntaxNode(id) && typeof id['name'] === 'string') {
      innerClasses.set(id['name'], classNode);
      innerFunctions.delete(id['name']);
    }
    const baseScope: WalkScope = {
      names,
      functions: innerFunctions,
      classes: innerClasses,
      thisMethods: EMPTY_METHODS,
    };
    const instanceMethods = classMethodsOf(classNode, baseScope, false);
    const constructionScope: WalkScope = {
      ...baseScope,
      thisMethods: instanceMethods,
    };
    const superClass = resolveLocalClass(classNode['superClass'], constructionScope);
    if (superClass !== undefined) visitClassConstruction(superClass, constructionScope);
    const classBody = classNode['body'];
    if (isSyntaxNode(classBody)) {
      for (const member of nodes(classBody['body'])) {
        if (
          (member['type'] === 'ClassProperty' || member['type'] === 'ClassPrivateProperty') &&
          member['static'] !== true
        ) {
          visit(member['value'], constructionScope);
        } else if (member['type'] === 'ClassMethod' && member['kind'] === 'constructor') {
          visitFunction(member, constructionScope, visit);
        }
      }
    }
    runningCallables.delete(classNode);
  };
  const visit = (value: unknown, scope: WalkScope): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, scope);
      return;
    }
    if (!isSyntaxNode(value)) return;
    switch (value['type']) {
      case 'Identifier': {
        const name = value['name'];
        if (typeof name === 'string' && !scope.names.has(name) && !INTRINSIC_BINDINGS.has(name)) {
          reached.add(name);
        }
        return;
      }
      case 'ImportExpression':
        // A dynamic import starts loading and evaluating another module even though it has no
        // identifier for the ordinary binding walk to name. Babel 8 represents it directly.
        reached.add('import');
        visit(value['source'], scope);
        visit(value['options'], scope);
        return;
      case 'Import':
        // Babel 7 spells the same operation as a call whose callee is this node.
        reached.add('import');
        return;
      // A name in binding or export position (`export { x }`, `import { x }`) is not a read; a
      // function or class body, and a function stored in a declaration, run only when called.
      case 'ImportDeclaration':
      case 'ImportSpecifier':
      case 'ImportDefaultSpecifier':
      case 'ImportNamespaceSpecifier':
      case 'ExportAllDeclaration':
      case 'ExportSpecifier':
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        return;
      // An object or class method's body runs when it is called, but a computed key is evaluated
      // when the object literal or the class is made.
      case 'ObjectMethod':
      case 'ClassMethod':
      case 'ClassPrivateMethod':
        if (value['computed'] === true) visit(value['key'], scope);
        return;
      // A class body defines members; only a static field or block runs when the class is made,
      // and every member's computed key does, static or not. The `extends` expression runs then
      // too, because it is evaluated to make the class.
      case 'ClassDeclaration':
      case 'ClassExpression': {
        // A class's own name is local to its heritage and body, including a named expression's.
        const names = new Set(scope.names);
        const innerFunctions = new Map(scope.functions);
        const innerClasses = new Map(scope.classes);
        const id = value['id'];
        boundNames(id, names);
        if (isSyntaxNode(id) && typeof id['name'] === 'string') {
          innerClasses.set(id['name'], value);
          innerFunctions.delete(id['name']);
        }
        const baseInner: WalkScope = {
          names,
          functions: innerFunctions,
          classes: innerClasses,
          thisMethods: EMPTY_METHODS,
        };
        const staticMethods = classMethodsOf(value, baseInner, true);
        const inner: WalkScope = { ...baseInner, thisMethods: staticMethods };
        visit(value['superClass'], inner);
        const classBody = value['body'];
        if (!isSyntaxNode(classBody)) return;
        for (const member of nodes(classBody['body'])) {
          if (member['static'] === true || member['type'] === 'StaticBlock') visit(member, inner);
          else if (member['computed'] === true) visit(member['key'], inner);
        }
        return;
      }
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement': {
        const innerFunctions = new Map(scope.functions);
        const innerClasses = new Map(scope.classes);
        callablesInside(value['init'] ?? value['left'], innerFunctions, innerClasses);
        const inner: WalkScope = {
          names: scope.names,
          functions: innerFunctions,
          classes: innerClasses,
          thisMethods: scope.thisMethods,
        };
        visit(value['init'], inner);
        visit(value['left'], inner);
        visit(value['right'], inner);
        visit(value['test'], inner);
        visit(value['update'], inner);
        visit(value['body'], inner);
        return;
      }
      case 'BlockStatement': {
        const innerFunctions = new Map(scope.functions);
        const innerClasses = new Map(scope.classes);
        callablesInside(value['body'], innerFunctions, innerClasses);
        visit(value['body'], {
          names: scope.names,
          functions: innerFunctions,
          classes: innerClasses,
          thisMethods: scope.thisMethods,
        });
        return;
      }
      case 'StaticBlock': {
        const names = new Set(scope.names);
        const innerFunctions = new Map(scope.functions);
        const innerClasses = new Map(scope.classes);
        declareInside(value['body'], names);
        callablesInside(value['body'], innerFunctions, innerClasses);
        varCallablesInside(value['body'], innerFunctions, innerClasses);
        visit(value['body'], {
          names,
          functions: innerFunctions,
          classes: innerClasses,
          thisMethods: scope.thisMethods,
        });
        return;
      }
      case 'ClassProperty':
      case 'ClassPrivateProperty':
        if (value['computed'] === true) visit(value['key'], scope);
        visit(value['value'], scope);
        return;
      // Only a computed member or key is evaluated; the name it selects is not a binding, except
      // when reading a getter on `this` during construction or static initialization.
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        const object = value['object'];
        if (
          isSyntaxNode(object) &&
          object['type'] === 'ThisExpression' &&
          value['computed'] !== true
        ) {
          const key = memberKeyOf(value['property']);
          const getter = key === undefined ? undefined : scope.thisMethods.get(key);
          if (getter !== undefined && getter['kind'] === 'get' && !runningCallables.has(getter)) {
            runningCallables.add(getter);
            visitFunction(getter, scope, visit);
            runningCallables.delete(getter);
          }
          return;
        }
        visit(object, scope);
        if (value['computed'] === true) visit(value['property'], scope);
        return;
      }
      case 'ObjectProperty':
        if (value['computed'] === true) visit(value['key'], scope);
        visit(value['value'], scope);
        return;
      case 'CatchClause': {
        const names = new Set(scope.names);
        const innerFunctions = new Map(scope.functions);
        const innerClasses = new Map(scope.classes);
        const parameter = new Set<string>();
        boundNames(value['param'], parameter);
        for (const name of parameter) {
          names.add(name);
          innerFunctions.delete(name);
          innerClasses.delete(name);
        }
        const inner: WalkScope = {
          names,
          functions: innerFunctions,
          classes: innerClasses,
          thisMethods: scope.thisMethods,
        };
        visit(value['param'], inner);
        visit(value['body'], inner);
        return;
      }
      case 'VariableDeclarator':
        // A destructuring default (`const { timer = setInterval(…) } = source`) is evaluated too.
        visit(value['id'], scope);
        visit(value['init'], scope);
        return;
      case 'TaggedTemplateExpression':
        visit(value['tag'], scope);
        visit(value['quasi'], scope);
        return;
      case 'CallExpression':
      case 'OptionalCallExpression':
      case 'NewExpression': {
        const callee = value['callee'];
        const localClass =
          value['type'] === 'NewExpression' ? resolveLocalClass(callee, scope) : undefined;
        const thisMethod =
          value['type'] !== 'NewExpression' &&
          isSyntaxNode(callee) &&
          (callee['type'] === 'MemberExpression' ||
            callee['type'] === 'OptionalMemberExpression') &&
          isSyntaxNode(callee['object']) &&
          callee['object']['type'] === 'ThisExpression' &&
          callee['computed'] !== true
            ? (() => {
                const key = memberKeyOf(callee['property']);
                return key === undefined ? undefined : scope.thisMethods.get(key);
              })()
            : undefined;
        const called =
          isSyntaxNode(callee) &&
          callee['type'] === 'Identifier' &&
          typeof callee['name'] === 'string'
            ? scope.functions.get(callee['name'])
            : undefined;
        if (localClass !== undefined) {
          visitClassConstruction(localClass, scope);
        } else if (thisMethod !== undefined && !runningCallables.has(thisMethod)) {
          runningCallables.add(thisMethod);
          visitFunction(thisMethod, scope, visit);
          runningCallables.delete(thisMethod);
        } else if (isSyntaxNode(callee) && isFunction(callee)) {
          visitFunction(callee, scope, visit);
        } else if (called !== undefined && !runningCallables.has(called)) {
          // A named local call runs now just as an IIFE does; its declaration being in scope is
          // not evidence that its body is pure.
          runningCallables.add(called);
          visitFunction(called, scope, visit);
          runningCallables.delete(called);
        } else {
          visit(callee, scope);
        }
        for (const argument of nodes(value['arguments'])) {
          // A callback may be invoked while the module loads; anything else is only read. A named
          // callback is the same code as an inline one, and the active set makes recursion finite.
          const name = argument['name'];
          const named = typeof name === 'string' ? scope.functions.get(name) : undefined;
          const callback = isFunction(argument) ? argument : named;
          if (callback === undefined || runningCallables.has(callback)) {
            visit(argument, scope);
            continue;
          }
          runningCallables.add(callback);
          visitFunction(callback, scope, visit);
          runningCallables.delete(callback);
        }
        return;
      }
      default: {
        for (const [field, child] of Object.entries(value)) {
          if (!NOT_SYNTAX.has(field)) visit(child, scope);
        }
      }
    }
  };
  visit(statement, { names: bound, functions, classes, thisMethods: EMPTY_METHODS });
  return [...reached];
}

/** Whether a node is a function expression; a declaration is handled by the statement rule. */
function isFunction(node: SyntaxNode): boolean {
  return node['type'] === 'FunctionExpression' || node['type'] === 'ArrowFunctionExpression';
}

/** Reads one function body as running now, with its parameters and its own declarations bound. */
function visitFunction(
  node: SyntaxNode,
  scope: WalkScope,
  visit: (value: unknown, scope: WalkScope) => void,
): void {
  const names = new Set(scope.names);
  const functions = new Map(scope.functions);
  const classes = new Map(scope.classes);
  const id = node['id'];
  boundNames(id, names);
  if (isSyntaxNode(id) && typeof id['name'] === 'string') {
    functions.set(id['name'], node);
    classes.delete(id['name']);
  }
  // Every non-arrow function receives `arguments` even when its parameter list is empty.
  if (node['type'] !== 'ArrowFunctionExpression') names.add('arguments');
  const params = node['params'];
  const parameters = new Set<string>();
  boundNames(params, parameters);
  for (const name of parameters) {
    names.add(name);
    functions.delete(name);
    classes.delete(name);
  }
  const body = node['body'];
  declareInside(body, names);
  varCallablesInside(body, functions, classes);
  const preservesThis =
    node['type'] === 'ArrowFunctionExpression' ||
    node['type'] === 'ClassMethod' ||
    node['type'] === 'ClassPrivateMethod';
  const inner: WalkScope = {
    names,
    functions,
    classes,
    thisMethods: preservesThis ? scope.thisMethods : EMPTY_METHODS,
  };
  // A parameter default is evaluated when the function is called, so it runs with the body.
  visit(params, inner);
  visit(body, inner);
}

/**
 * Adds every name a body declares at any depth, so a read later in the same body resolves locally.
 *
 * The body of a function the module runs at import is one scope from the claim's point of view: a
 * `const` inside an `if` reads the same as one at the top of the body, and a nested function
 * declares its own names when it is visited as a callback in turn.
 */
function declareInside(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) declareInside(item, into);
    return;
  }
  if (!isSyntaxNode(value)) return;
  switch (value['type']) {
    case 'VariableDeclaration':
      boundNames(value['declarations'], into);
      return;
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
      boundNames(value['id'], into);
      return;
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
    case 'ObjectMethod':
    case 'ClassMethod':
    case 'ClassPrivateMethod':
    case 'ClassExpression':
      return;
    default: {
      for (const [field, child] of Object.entries(value)) {
        if (!NOT_SYNTAX.has(field)) declareInside(child, into);
      }
    }
  }
}

/** The statement's first line, so the report names what to move. */
function excerptOf(text: string, statement: SyntaxNode): string {
  const start = statement['start'];
  const end = statement['end'];
  const slice = typeof start === 'number' && typeof end === 'number' ? text.slice(start, end) : '';
  const firstLine = (slice.split('\n')[0] ?? '').trim();
  return firstLine.length > EXCERPT_LIMIT ? `${firstLine.slice(0, EXCERPT_LIMIT)}…` : firstLine;
}

/** The top-level statements in one module that run when the module is imported. */
export function importTimeEffects(module: string, text: string): readonly ImportTimeEffect[] {
  let program: ReturnType<typeof parse>;
  try {
    program = parse(text, { sourceType: 'module' });
  } catch (error) {
    const cause = error instanceof Error ? `: ${error.message}` : '';
    throw new Error(
      `${module}: emitted module could not be parsed, so its import-time effects are unknown${cause}`,
      { cause: error },
    );
  }
  const body = nodes(program.program.body);
  const bound = moduleBindings(body);
  const { functions, classes } = moduleCallables(body);
  const effects: ImportTimeEffect[] = [];
  for (const statement of body) {
    const reaches = reachedHostBindings(statement, bound, functions, classes);
    if (!executesAtImport(statement) && reaches.length === 0) continue;
    effects.push({
      module,
      statement: statement['type'],
      excerpt: excerptOf(text, statement),
      reaches,
    });
  }
  return effects;
}

/** Holds every workspace package that ships a built entry to the claim its manifest makes. */
export function checkImportTimeEffects(root: string): ImportTimeReport {
  const surfaces = discoverBuildSurfaces(root);
  const findings: ImportTimeEffect[] = [];
  const programs: string[] = [];
  let modules = 0;
  for (const surface of surfaces) {
    const distDirectory = path.join(root, surface.distDirectory);
    if (!existsSync(distDirectory)) {
      throw new Error(
        `${surface.distDirectory} does not exist; the sideEffects claim can only be checked against emitted modules. Run \`pnpm typecheck\` first.`,
      );
    }
    const targets = packageTargets(root, surface.packageDirectory);
    for (const file of emittedModules(distDirectory)) {
      const module = path.relative(root, file).split(path.sep).join('/');
      modules += 1;
      const effects = importTimeEffects(module, readFileSync(file, 'utf8'));
      // A `bin` target is a program, so running at import is what it is for — but only a module
      // that actually runs earns the exemption. A `bin` target that declares and does nothing is
      // held to the same silence as every door, so the exemption cannot grow to cover a module
      // that never needed it.
      if (effects.length > 0 && targets.bin.has(module) && !targets.doors.has(module)) {
        programs.push(module);
        continue;
      }
      findings.push(...effects);
    }
  }
  return { packages: surfaces.map((surface) => surface.packageName), modules, programs, findings };
}

/** The operator-facing reason one run failed, naming each statement that must move. */
export function formatImportTimeEffects(report: ImportTimeReport): string {
  const lines = [
    'A published manifest says the package has no import-time effects (`sideEffects: false`, or',
    '`["*.css"]`), but a shipped module runs a statement or reaches the host while it is imported.',
    'A bundler that drops an unused import would drop that work:',
    '',
  ];
  for (const finding of report.findings) {
    const reaches =
      finding.reaches.length === 0
        ? ''
        : ` (reaches ${finding.reaches.map((name) => `\`${name}\``).join(', ')})`;
    lines.push(`  ${finding.module}: ${finding.statement}${reaches}`);
    lines.push(`    ${finding.excerpt}`);
  }
  lines.push(
    '',
    'Move the work behind a function the caller invokes; this policy admits no JavaScript side effect.',
    `Checked ${report.modules} emitted modules in ${report.packages.length} packages; ${describeBinExemption(report.programs)}.`,
  );
  return lines.join('\n');
}

/** The one clause that says which `bin` programs, if any, were exempted and why. */
export function describeBinExemption(programs: readonly string[]): string {
  if (programs.length === 0) return 'no `bin` target needed an exemption';
  return `${programs.length} \`bin\` program(s) exempt: ${programs.join(', ')}`;
}
