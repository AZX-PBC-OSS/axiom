# Support

Axiom is a library, not a hosted service. There is no support contract, no response-time promise
and no support mailbox. This page says where a question, a defect and a security report go, and what
the maintainers will and will not answer.

## Before you ask

Read [Capabilities](./docs/capabilities.md) first. It states, per capability, whether the shipped
packages do it, the test or fixture that proves it, and the honest limit. If the row says **not in
v1**, the workaround is the host's, and a request to make it the library's is a feature proposal
rather than a defect.

The [integration guides](./docs/integration/README.md) cover the first five minutes, hosting a form,
backend guards, access, offline artifacts, versioning and the authoring studio. The generated
[`docs/llms.txt`](./docs/llms.txt) is the authoring contract; the [Expr guide](./docs/expr/guide.md)
is the language by task.

## Ask a question

Open an issue at <https://github.com/AZX-PBC-OSS/axiom/issues>. This repository enables one issue
template, **Bug report**, and disables blank issues. If your question is not a defect, use that
template and say in the first line that you are asking a question rather than reporting a defect;
the form asks for the same smallest input a good question needs. A maintainer will answer, or turn
the issue into a defect or a proposal.

There is no chat room or discussion forum named in this repository's issue configuration. If one is
enabled later, this page will name it. Do not post the same question in several places.

## Report a defect

Use the [Bug report](https://github.com/AZX-PBC-OSS/axiom/issues/new?template=bug_report.yml)
template and include:

- the package and version, for example `@azx-pbc/axiom-runtime 0.0.1`;
- the smallest artifact, record and environment that reaches the behaviour;
- the sentence or clause the documentation or specification states, quoted or linked;
- what happened, and the surface it appeared on (report, diagnostics, presentation, binding,
  submission projection or CLI).

Do not paste a value an access answer withholds. A withheld-value leak can be described by the
access state (`masked`, `hidden`, `write_only`, `read_only`) and the surface; the value itself is
not evidence a maintainer needs.

## What is in scope for 0.0.1

The seven packages publish at one version, `0.0.1`:

`@azx-pbc/axiom-runtime`, `@azx-pbc/axiom-compiler`, `@azx-pbc/axiom-react`,
`@azx-pbc/axiom-web`, `@azx-pbc/axiom-builder`, `@azx-pbc/axiom-form-builder` and the
batteries-included `@azx-pbc/axiom`. The [adoption ladder](./docs/architecture/adoption-ladder.md)
and each package's own `README.md` state which one to install for each use.

In scope:

- a behaviour that contradicts the documentation, the specification in `spec/` or a test;
- a refusal that names the wrong member, hides the reason, or echoes a value it must withhold;
- a canonical form, report hash or signature binding that two different inputs share;
- an artifact, environment or evidence record that is accepted as something it is not;
- a documentation link, install command or example that does not work as written.

Out of scope, because the host owns them by design (see
[Adoption limits](./docs/integration/adoption-limits.md)):

- your authorization decision, your RBAC mapping, or the data you choose to send to a device;
- HTTP payload limits, transport, persistence, queues and notifications;
- signature issuer, role, revocation and trust — `verifySignature` proves integrity of the covered
  values, not who signed them;
- retention and archiving of your artifacts, data and reports;
- defects in a downstream application, or in a dependency outside the published packages.

`@azx-pbc/axiom` re-exports the headless bindings and the runtime, and the host paints every
control; `@azx-pbc/axiom-web` is the published reference renderer for React 19. The ladder's level 3
(`@azx-pbc/axiom-ui`) is not published yet.

## What the maintainers will and will not answer

The maintainers will answer a reproducible defect, a documentation contradiction, a specification
question that `spec/` leaves genuinely ambiguous, and a security report sent privately. They will
say when a question is out of scope rather than guess.

They will not:

- debug an application's integration code, build or deployment from a screenshot;
- decide a host's authorization model or sign off a system as compliant;
- backport a fix to a version that is not the current release;
- accept a feature request by promising a date, or treat an issue as a support ticket with a
  response-time target;
- discuss a suspected vulnerability in public.

Pre-1.0, a breaking change publishes a minor version. What each version number covers, and what a
host must pin, is [Versioning](./docs/integration/versioning.md).

## Report a vulnerability

Never open a public issue for a suspected vulnerability. Use GitHub's private advisory form:
<https://github.com/AZX-PBC-OSS/axiom/security/advisories/new>. [`SECURITY.md`](./SECURITY.md)
states what a useful report contains, what is in scope and how disclosure works.
