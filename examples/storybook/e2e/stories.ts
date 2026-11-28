import type { APIRequestContext, Page } from '@playwright/test';

/** One story the built index names. */
export interface StoryEntry {
  readonly id: string;
  readonly title: string;
  readonly name: string;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textField(record: Readonly<Record<string, unknown>>, name: string): string {
  const value = record[name];
  if (typeof value !== 'string') throw new Error(`story index entry has no string ${name}`);
  return value;
}

/**
 * Every story in the built index.
 *
 * The index is an artifact of this build, but it is still read as `unknown` and narrowed:
 * a Storybook upgrade that renames a member should fail with the member's name, not silently
 * sweep zero stories and pass.
 */
export async function storyEntries(request: APIRequestContext): Promise<readonly StoryEntry[]> {
  const response = await request.get('/index.json');
  if (!response.ok()) throw new Error(`storybook index answered ${String(response.status())}`);
  const parsed: unknown = await response.json();
  if (!isRecord(parsed) || !isRecord(parsed['entries'])) {
    throw new Error('storybook index has no entries object');
  }
  const stories: StoryEntry[] = [];
  for (const entry of Object.values(parsed['entries'])) {
    if (!isRecord(entry)) throw new Error('storybook index entry is not an object');
    if (entry['type'] !== 'story') continue;
    stories.push({
      id: textField(entry, 'id'),
      title: textField(entry, 'title'),
      name: textField(entry, 'name'),
    });
  }
  if (stories.length === 0) throw new Error('storybook index names no stories');
  return stories;
}

/** The iframe URL for one story, optionally under one args override. */
export function storyUrl(id: string, args?: Readonly<Record<string, string>>): string {
  const query = new URLSearchParams({ id, viewMode: 'story' });
  if (args !== undefined && Object.keys(args).length > 0) {
    query.set(
      'args',
      Object.entries(args)
        .map(([key, value]) => `${key}:${value}`)
        .join(';'),
    );
  }
  return `/iframe.html?${query.toString()}`;
}

/**
 * Wait until a story has painted, and fail with the renderer's own message when it threw.
 *
 * A story that throws leaves Storybook's error display in place and `#storybook-root` empty.
 * Waiting only for the root would spend the whole test timeout on one broken story, so the
 * error display is part of the wait and its text is the failure.
 */
export async function waitForStory(page: Page, id: string): Promise<void> {
  await page.waitForFunction(
    () => {
      const root = document.querySelector('#storybook-root');
      const error = document.querySelector('.sb-show-errordisplay');
      return (root !== null && root.childElementCount > 0) || error !== null;
    },
    undefined,
    { timeout: 20_000 },
  );
  const error = page.locator('.sb-show-errordisplay');
  if ((await error.count()) > 0) {
    const text = (await error.innerText()).trim();
    throw new Error(`${id} failed to render: ${text.slice(0, 800)}`);
  }
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}
