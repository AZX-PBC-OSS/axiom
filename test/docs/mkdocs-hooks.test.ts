import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Runs the page hook MkDocs calls, with only the page object its link rewriting reads. */
function normalizePage(markdown: string, sourcePath = 'integration/react-native.md'): string {
  const hook = path.join(import.meta.dirname, '../../tools/mkdocs-hooks.py');
  const program = `
import importlib.util
import json
import sys
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location("mkdocs_hooks", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
page = SimpleNamespace(file=SimpleNamespace(src_uri=sys.argv[2]))
sys.stdout.write(module.on_page_markdown(json.load(sys.stdin), page, {}, []))
`;
  const result = spawnSync('python3', ['-c', program, hook, sourcePath], {
    input: JSON.stringify(markdown),
    encoding: 'utf8',
    timeout: 10_000,
  });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

describe('the documentation page fence normalization', () => {
  it('removes corpus metadata before the renderer consumes the fence and following section', () => {
    const markdown = [
      '```tsx react-native',
      "import { View } from 'react-native';",
      '```',
      '',
      '### Submit the form',
      '',
    ].join('\n');
    expect(normalizePage(markdown)).toBe(
      ['```tsx', "import { View } from 'react-native';", '```', '', '### Submit the form', ''].join(
        '\n',
      ),
    );
  });

  it('preserves a quoted multi-word renderer title', () => {
    const markdown = ['```ts title="Host setup guide"', 'const ready = true;', '```', ''].join(
      '\n',
    );
    expect(normalizePage(markdown, 'authoring/getting-started.md')).toBe(markdown);
  });
});
