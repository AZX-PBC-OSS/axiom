/**
 * The three answers the wire boundary cannot give, and the stance that enables them.
 *
 * `evaluateSubmission` closes the *shape* of an untrusted body. This module is the door's second
 * half: it judges what the body claims against what the host says it trusts — write authority,
 * a server-captured signature, and the artifact's declared tables — and returns a tagged refusal
 * for each rather than a report.
 */
export { UNSTATED_TRUST } from './authority.js';
export type {
  CapturedSignature,
  SubmissionTrust,
  SubmissionTrustKind,
} from './authority.js';
export type {
  SignatureRefusal,
  SubmissionRefusal,
  SubmissionRefusalCause,
  SubmissionRefusalCode,
} from './refusals.js';
export { datasetRefusal, undeclaredDataset } from './datasets.js';
export { auditSignatures } from './signatures.js';
export { auditWrites, collectUnattestedWriteOnly } from './writes.js';
export type { UnattestedWriteOnlyRefusal } from './writes.js';
