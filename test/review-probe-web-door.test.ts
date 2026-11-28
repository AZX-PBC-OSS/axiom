import { describe, expect, it } from 'vitest';
import * as webRoot from '@azx-pbc/axiom-web';

/**
 * Review probe: the web root door publishes no member that exists for a test.
 *
 * Three host doors in this tree are reviewed as closed sets — `@azx-pbc/axiom-react`,
 * `@azx-pbc/axiom-form-builder` and the compiler root, in `test/package-entry-surface.test.ts`,
 * and the runtime root in `test/runtime-entry-split.test.ts`. Each states the reason: "Each one
 * enlarges the surface a host must treat as API, so the door is pinned by name", and the React
 * door keeps its test seams as module members on purpose ("`FormSession`, `FormStore`,
 * `FormCandidate` and `useFormSession` stay module members").
 *
 * The web root has no such list, and `resetCaptureMemory` is what accumulates without one: its
 * own docstring says "A test calls this; a host reloads the page instead"
 * (`packages/web/src/capture/permissions.ts`), and no non-test module reads it.
 */

describe('the web host door', () => {
  it('publishes no member a test needs and a host must not call', () => {
    expect(Object.keys(webRoot)).not.toContain('resetCaptureMemory');
  });
});
