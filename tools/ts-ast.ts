import { parse } from '@babel/parser';

/**
 * The AST readers a gate uses instead of a regular expression.
 *
 * A `.ts`/`.tsx` file is a program, and this repository already parses programs with
 * `@babel/parser` (the import-graph audit). A regex over source text cannot tell an import from the
 * same words inside a comment, a string, or a template literal; the parser can, and it also reads
 * forms the text cannot — a dynamic `import()`, a type-only edge, a re-export.
 */

/** Parse TypeScript/TSX source into a Babel AST. A parse failure is the gate's failure. */
export function parseSource(text: string): unknown {
  try {
    return parse(text, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return parse(text, { sourceType: 'module', plugins: ['typescript'] });
    }
    throw error;
  }
}

/** An AST node's `type`, when the value is one. */
export function nodeType(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const type = (value as Readonly<Record<string, unknown>>)['type'];
  return typeof type === 'string' ? type : undefined;
}

/** The `name` of an identifier node, when the value is one. */
function identifierName(value: unknown): string | undefined {
  if (nodeType(value) !== 'Identifier') return undefined;
  const name = (value as Readonly<Record<string, unknown>>)['name'];
  return typeof name === 'string' ? name : undefined;
}

/** The value of a string-literal node, when the value is one. */
export function literalOf(value: unknown): string | undefined {
  if (nodeType(value) !== 'StringLiteral') return undefined;
  const literal = (value as Readonly<Record<string, unknown>>)['value'];
  return typeof literal === 'string' ? literal : undefined;
}

/** Every AST node, without following location, comment or token metadata. */
export function walkAst(
  value: unknown,
  visit: (node: Readonly<Record<string, unknown>>) => void,
): void {
  if (Array.isArray(value)) {
    for (const child of value) walkAst(child, visit);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const node = value as Readonly<Record<string, unknown>>;
  if (nodeType(node) !== undefined) visit(node);
  for (const [key, child] of Object.entries(node)) {
    if (
      key === 'loc' ||
      key === 'start' ||
      key === 'end' ||
      key === 'range' ||
      key === 'leadingComments' ||
      key === 'trailingComments' ||
      key === 'innerComments' ||
      key === 'comments' ||
      key === 'tokens'
    ) {
      continue;
    }
    walkAst(child, visit);
  }
}

/** One module edge a source declares, with the line a reviewer reads. */
export interface ModuleEdge {
  readonly specifier: string;
  readonly line: number;
  /** `import`, `reexport`, `dynamic` or `require`: the form that names the module. */
  readonly form: 'import' | 'reexport' | 'dynamic' | 'require';
}

/** The 1-based line a node starts on. */
function lineOf(node: Readonly<Record<string, unknown>>): number {
  const loc = node['loc'];
  if (typeof loc !== 'object' || loc === null) return 0;
  const start = (loc as Readonly<Record<string, unknown>>)['start'];
  if (typeof start !== 'object' || start === null) return 0;
  const line = (start as Readonly<Record<string, unknown>>)['line'];
  return typeof line === 'number' ? line : 0;
}

/** Every module specifier a source declares: static imports, re-exports, `import()` and `require`. */
export function moduleEdges(text: string): readonly ModuleEdge[] {
  const edges: ModuleEdge[] = [];
  const record = (
    specifier: string,
    node: Readonly<Record<string, unknown>>,
    form: ModuleEdge['form'],
  ): void => {
    edges.push({ specifier, line: lineOf(node), form });
  };
  walkAst(parseSource(text), (node) => {
    switch (nodeType(node)) {
      case 'ImportDeclaration': {
        const specifier = literalOf(node['source']);
        if (specifier !== undefined) record(specifier, node, 'import');
        return;
      }
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration': {
        const specifier = literalOf(node['source']);
        if (specifier !== undefined) record(specifier, node, 'reexport');
        return;
      }
      case 'TSImportType': {
        const argument = node['argument'];
        const nested =
          typeof argument === 'object' && argument !== null
            ? (argument as Readonly<Record<string, unknown>>)['literal']
            : undefined;
        const specifier = literalOf(argument) ?? literalOf(nested);
        if (specifier !== undefined) record(specifier, node, 'import');
        return;
      }
      case 'TSExternalModuleReference': {
        const specifier = literalOf(node['expression']);
        if (specifier !== undefined) record(specifier, node, 'require');
        return;
      }
      case 'ImportExpression': {
        const specifier = literalOf(node['source']);
        if (specifier !== undefined) record(specifier, node, 'dynamic');
        return;
      }
      case 'CallExpression': {
        const callee = node['callee'];
        const args = node['arguments'];
        if (!Array.isArray(args) || args.length === 0) return;
        const specifier = literalOf(args[0]);
        if (specifier === undefined) return;
        if (nodeType(callee) === 'Import') record(specifier, node, 'dynamic');
        else if (identifierName(callee) === 'require') record(specifier, node, 'require');
        return;
      }
      default:
        return;
    }
  });
  return edges;
}

/**
 * Whether a source imports a name from one module and calls it.
 *
 * Both halves matter for a wiring claim: an import with no call, or a call on a local function of
 * the same name, would satisfy a text search but not the behaviour the gate names.
 */
export function importsAndCalls(text: string, source: string, name: string): boolean {
  let imported = false;
  let called = false;
  walkAst(parseSource(text), (node) => {
    switch (nodeType(node)) {
      case 'ImportDeclaration': {
        if (literalOf(node['source']) !== source) return;
        const specifiers = node['specifiers'];
        if (!Array.isArray(specifiers)) return;
        for (const specifier of specifiers) {
          if (nodeType(specifier) !== 'ImportSpecifier') continue;
          const record = specifier as Readonly<Record<string, unknown>>;
          if (
            identifierName(record['imported']) === name &&
            identifierName(record['local']) === name
          ) {
            imported = true;
          }
        }
        return;
      }
      case 'CallExpression': {
        if (identifierName(node['callee']) === name) called = true;
        return;
      }
      default:
        return;
    }
  });
  return imported && called;
}

/** The pattern text of every regular-expression literal in one source, as written between `/`. */
export function regexPatterns(text: string): readonly string[] {
  const patterns: string[] = [];
  walkAst(parseSource(text), (node) => {
    if (nodeType(node) !== 'RegExpLiteral') return;
    const pattern = node['pattern'];
    if (typeof pattern === 'string') patterns.push(pattern);
  });
  return patterns;
}

/** The string members of `const <name> = [ … ]` in one source, in the order written. */
export function stringArrayVariable(text: string, name: string): readonly string[] {
  let members: readonly string[] = [];
  let found = false;
  walkAst(parseSource(text), (node) => {
    if (nodeType(node) !== 'VariableDeclaration') return;
    const declarations = node['declarations'];
    if (!Array.isArray(declarations)) return;
    for (const declaration of declarations) {
      if (typeof declaration !== 'object' || declaration === null) continue;
      const record = declaration as Readonly<Record<string, unknown>>;
      if (identifierName(record['id']) !== name) continue;
      const init = untyped(record['init']);
      if (nodeType(init) !== 'ArrayExpression') continue;
      const elements = (init as Readonly<Record<string, unknown>>)['elements'];
      if (!Array.isArray(elements)) continue;
      found = true;
      members = elements.flatMap((element) => {
        const literal = literalOf(element);
        return literal === undefined ? [] : [literal];
      });
    }
  });
  if (!found) throw new Error(`no \`const ${name} = [ … ]\` array in the source`);
  return members;
}

/** The expression under a type-only wrapper: `[ … ] as const`, `<T>[ … ]`, or `[ … ] satisfies T`. */
function untyped(value: unknown): unknown {
  const type = nodeType(value);
  if (type === 'TSAsExpression' || type === 'TSSatisfiesExpression' || type === 'TSTypeAssertion') {
    return untyped((value as Readonly<Record<string, unknown>>)['expression']);
  }
  return value;
}

/**
 * The string a `const <name> = '…'` declaration binds, from the declaration rather than a comment.
 *
 * A text search for `NAME = '…'` also matches the same words in a comment or a string; an AST read
 * finds the declarator. `undefined` means the source declares no such constant, which each caller
 * turns into its own refusal rather than treating as a match.
 */
export function constStringValue(text: string, name: string): string | undefined {
  let value: string | undefined;
  walkAst(parseSource(text), (node) => {
    if (nodeType(node) !== 'VariableDeclaration') return;
    const declarations = node['declarations'];
    if (!Array.isArray(declarations)) return;
    for (const declaration of declarations) {
      if (typeof declaration !== 'object' || declaration === null) continue;
      const record = declaration as Readonly<Record<string, unknown>>;
      if (identifierName(record['id']) !== name) continue;
      const literal = literalOf(untyped(record['init']));
      if (literal !== undefined) value = literal;
    }
  });
  return value;
}
