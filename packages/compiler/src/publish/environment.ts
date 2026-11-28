import type { CommittedEnvironment } from '../scenarios/environment.js';

export { resolveRunEnvironment } from '../scenarios/environment.js';

/**
 * The environment a publish run judges under, and the commitment a stored report states.
 *
 * The shape is `scenarios/environment.ts`'s `CommittedEnvironment`: the tier (a server rule defers
 * on a device), the host's record date (a data-bound table resolves against it) and the
 * capability flags (`has_cap`). `PublishEnvironment` is the publish-facing name for that shared
 * commitment, so the suite report and the publish report cannot spell one environment two ways.
 *
 * The resolver lives with the shape rather than here: a suite run and a publish run decide the same
 * question about the same declarations, and one authority is what stops them answering it two ways.
 */
export type PublishEnvironment = CommittedEnvironment;
