// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import meta, {
  CapabilityGated,
  EmptyRequired,
  EmptyWriteOnly,
  Hidden,
  Masked,
  Redacted,
  SessionWrittenWriteOnly,
  StoredWriteOnly,
} from './AccessHandover.stories';

const Surface = meta.component;
const STORIES = [
  ['redacted', Redacted, 'referrer'],
  ['masked', Masked, 'referrer'],
  ['stored write-only', StoredWriteOnly, 'referrer'],
  ['session-written write-only', SessionWrittenWriteOnly, 'referrer'],
  ['empty write-only', EmptyWriteOnly, 'referrer'],
  ['hidden', Hidden, 'referrer'],
  ['capability-gated', CapabilityGated, 'supervisor'],
  ['empty required', EmptyRequired, 'referrer'],
] as const;

afterEach(cleanup);

describe('the access handover stories', () => {
  it.each(STORIES)('%s names the served route a reader can compare', (_name, story, principal) => {
    const arm = story.args?.arm;
    if (arm === undefined) throw new Error('the story names no access arm');
    const { container } = render(<Surface arm={arm} />);
    expect(container.textContent).toContain(`/?fixture=access-handover&principal=${principal}`);
  });
});
