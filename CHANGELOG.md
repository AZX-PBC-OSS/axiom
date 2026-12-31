# Changelog

User-visible changes to the packages and the compiled artifact. The expression language has its
own record in [`docs/expr/CHANGELOG.md`](./docs/expr/CHANGELOG.md).

## [0.0.40](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.39...v0.0.40) (2026-12-31)


### Fixed

* **web:** set terminal frame text direction for RTL locales ([3f9361e](https://github.com/AZX-PBC-OSS/axiom/commit/3f9361e629630afd406234f8fc0ec8559b32a40d)), refs [#174](https://github.com/AZX-PBC-OSS/axiom/issues/174)

## [0.0.39](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.38...v0.0.39) (2026-12-31)


### Fixed

* **web:** cancel stale gallery scroll frames and localize terminal headings ([4174673](https://github.com/AZX-PBC-OSS/axiom/commit/41746731fee24bc93f199b3e6c070042202e1692)), refs [#170](https://github.com/AZX-PBC-OSS/axiom/issues/170) [#171](https://github.com/AZX-PBC-OSS/axiom/issues/171)

## [0.0.38](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.37...v0.0.38) (2026-12-31)


### Fixed

* **web:** state a retired receipt's end on history return instead of reopening the form ([7173c2c](https://github.com/AZX-PBC-OSS/axiom/commit/7173c2cf5a4f66ccf1f63355c453f0b58bc02c79)), refs [#166](https://github.com/AZX-PBC-OSS/axiom/issues/166) [#167](https://github.com/AZX-PBC-OSS/axiom/issues/167)

## [0.0.37](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.36...v0.0.37) (2026-12-30)


### Fixed

* **web:** fence offline receipt teardown and preserve navigation state ([c95b0f7](https://github.com/AZX-PBC-OSS/axiom/commit/c95b0f7584acb3db12e33c07c41f211723d9387f)), refs [#160](https://github.com/AZX-PBC-OSS/axiom/issues/160)

## [0.0.36](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.35...v0.0.36) (2026-12-30)


### Fixed

* **web,react,runtime:** close offline receipt lifecycle and session-write retention gaps ([#161](https://github.com/AZX-PBC-OSS/axiom/pull/161)) ([3e889b8](https://github.com/AZX-PBC-OSS/axiom/commit/3e889b8a12764f13f02fb0f7c2e9b67dcbe20788)), refs [#152](https://github.com/AZX-PBC-OSS/axiom/issues/152) [#157](https://github.com/AZX-PBC-OSS/axiom/issues/157)

## [0.0.35](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.34...v0.0.35) (2026-12-30)


### Fixed

* **web:** harden handoff parsing, submission settlement, and queue localization ([#158](https://github.com/AZX-PBC-OSS/axiom/issues/158)) ([8d323b6](https://github.com/AZX-PBC-OSS/axiom/commit/8d323b65f4d50d89b989383fc2ca0e8143e126d3))

## [0.0.34](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.33...v0.0.34) (2026-12-30)


### Fixed

* **web:** make interactive submissions idempotent across the offline fallback ([#153](https://github.com/AZX-PBC-OSS/axiom/issues/153)) ([8f93ca3](https://github.com/AZX-PBC-OSS/axiom/commit/8f93ca3e0eda82d34a2b57139d677e3c52f9d9a1))

## [0.0.33](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.32...v0.0.33) (2026-12-29)


### Fixed

* **web:** close capture-after-submit race in signature gating ([#149](https://github.com/AZX-PBC-OSS/axiom/issues/149)) ([64fd405](https://github.com/AZX-PBC-OSS/axiom/commit/64fd40599f19ed8dc98de5d8a0f567cb6b727d62))

## [0.0.32](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.31...v0.0.32) (2026-12-29)


### Fixed

* **web:** report record-detail and access failures with localized retry ([17a8b81](https://github.com/AZX-PBC-OSS/axiom/commit/17a8b81650ac240a95370dfe7100432c8ff8d0fa))

## [0.0.31](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.30...v0.0.31) (2026-12-29)


### Fixed

* **web:** classify terminal session refusals and cancel session requests ([6d4b100](https://github.com/AZX-PBC-OSS/axiom/commit/6d4b100a3f0dd6c5b4444f40ee954745158edec3))

## [0.0.30](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.29...v0.0.30) (2026-12-28)


### Fixed

* **web:** bound example requests and hold Submit during signature capture ([edb0f7c](https://github.com/AZX-PBC-OSS/axiom/commit/edb0f7c3dd845cf453ce43508c47ebc7e27c7bba))

## [0.0.29](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.28...v0.0.29) (2026-12-28)


### Fixed

* **e2e:** wait for signature capture to commit in sign helper ([69de36a](https://github.com/AZX-PBC-OSS/axiom/commit/69de36a32ffbdedf61cde5931d8b4354c509f44b))

## [0.0.28](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.27...v0.0.28) (2026-12-27)


### Fixed

* **runtime,react,web,native:** treat partial option domains as incomplete evidence ([724c627](https://github.com/AZX-PBC-OSS/axiom/commit/724c6270430151af0e698975f69bfbde214f3271))

## [0.0.27](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.26...v0.0.27) (2026-12-26)


### Added

* **runtime,compiler,react:** add batch 2 consumer API helpers and boundaries ([#132](https://github.com/AZX-PBC-OSS/axiom/issues/132)) ([3736597](https://github.com/AZX-PBC-OSS/axiom/commit/3736597e10bceb3d6a813a1d55f09fb7409485f1))

## [0.0.26](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.25...v0.0.26) (2026-12-26)


### Added

* **runtime,react,builder:** export consumer introspection, warning, source, and pinned-dataset helpers ([38c3822](https://github.com/AZX-PBC-OSS/axiom/commit/38c3822f62e621233ec9a1a0ed4dd36a14c43f52))

## [0.0.25](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.24...v0.0.25) (2026-12-26)


### Fixed

* **render:** default extraItems targetId and correct integration docs ([2a46e86](https://github.com/AZX-PBC-OSS/axiom/commit/2a46e8673a8a96954eec27bcac6ba91c26cc4552))
* **runtime:** harden context receipts, held-row refusal, and tryEvaluateSubmission ([e927906](https://github.com/AZX-PBC-OSS/axiom/commit/e927906db943120e627c43a4b0dbe479318d9fcf))

## [0.0.24](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.23...v0.0.24) (2026-12-23)


### Fixed

* **security:** pin dev-only domutils to patched 4.1.2 ([#124](https://github.com/AZX-PBC-OSS/axiom/issues/124)) ([97ca113](https://github.com/AZX-PBC-OSS/axiom/commit/97ca113727806d3545275ae733547d8c51f13173))

## [0.0.23](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.22...v0.0.23) (2026-12-22)


### Fixed

* **security:** override vulnerable plist and parse5 transitive ranges ([9955015](https://github.com/AZX-PBC-OSS/axiom/commit/9955015626161afb95eb42d81e425ebc68ee0928))

## [0.0.22](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.21...v0.0.22) (2026-12-17)


### Fixed

* **security:** override vulnerable semver &lt;7.8.6 for cdxgen ([#115](https://github.com/AZX-PBC-OSS/axiom/issues/115)) ([250687e](https://github.com/AZX-PBC-OSS/axiom/commit/250687eb3702f748e593a2dd8a5c1e0a4a653cae))

## [0.0.21](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.20...v0.0.21) (2026-12-13)


### Added

* **react,web,native:** add per-locale copy doors, English default closure, and buffered numeric locale parity ([#105](https://github.com/AZX-PBC-OSS/axiom/issues/105)) ([d75ff8b](https://github.com/AZX-PBC-OSS/axiom/commit/d75ff8bc4bcd469ba14e1dc0988a2ce06c98e20f))
* **runtime,builder,compiler:** add toContextRoots, preview allow-lists, YAML depth bounds, and Expr v1 sentinel fixes ([#102](https://github.com/AZX-PBC-OSS/axiom/issues/102)) ([3a24cf9](https://github.com/AZX-PBC-OSS/axiom/commit/3a24cf91bc75febf3a4f0ef83b9a5f50521eb37b))
* **runtime,compiler,builder,web:** admit boolean/instant/time scalar arrays and authored withheldMessageKey alternates ([#107](https://github.com/AZX-PBC-OSS/axiom/issues/107)) ([edd48b9](https://github.com/AZX-PBC-OSS/axiom/commit/edd48b93938a34a2ca1d057748fbda38d78886d3))
* **runtime,web,native:** export canonical isTimeslotValue and native createHostAbortController ([#104](https://github.com/AZX-PBC-OSS/axiom/issues/104)) ([f44dbbd](https://github.com/AZX-PBC-OSS/axiom/commit/f44dbbdbf2da5c24453eefbc8f6abd29f89b27a6))
* **runtime,web:** publish durable SQLite and IndexedDB OfflineStore adapters ([#108](https://github.com/AZX-PBC-OSS/axiom/issues/108)) ([e87d5fa](https://github.com/AZX-PBC-OSS/axiom/commit/e87d5fa8fd40f2a4f5d90a23c0f9d81d2f6cb49c))


### Fixed

* **studio:** install jsdom layout stubs globally and make source text replacement atomic ([#109](https://github.com/AZX-PBC-OSS/axiom/issues/109)) ([d2259dc](https://github.com/AZX-PBC-OSS/axiom/commit/d2259dce712817a54be736be1f52813fa7bf4e18))

## [0.0.20](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.19...v0.0.20) (2026-12-12)


### Fixed

* **mobile-rn-expo:** flush PressResponder passive effect before pressing re-enabled controls ([#99](https://github.com/AZX-PBC-OSS/axiom/issues/99)) ([86e7ae5](https://github.com/AZX-PBC-OSS/axiom/commit/86e7ae57141ac5cc2d66e185e1157b7586c8513c))

## [0.0.19](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.18...v0.0.19) (2026-12-12)


### Added

* **runtime,compiler:** share DATASET_LIMITS and enforce unified dataset bounds in the runtime lookup reader ([#96](https://github.com/AZX-PBC-OSS/axiom/issues/96)) ([de5d2a4](https://github.com/AZX-PBC-OSS/axiom/commit/de5d2a4570c820edea8e72d019055b8acb83c9b3))


### Fixed

* **react,web:** harden locale resolution, index form snapshots linearly, and make test teardown hermetic ([#97](https://github.com/AZX-PBC-OSS/axiom/issues/97)) ([b48e855](https://github.com/AZX-PBC-OSS/axiom/commit/b48e85585f9632e1cc4103e37b9affed2358ca79))


### Changed

* **builder,studio:** stream evidence synthesis, share bounded compile reuse, and trim Studio edit-loop work ([#94](https://github.com/AZX-PBC-OSS/axiom/issues/94)) ([5a13afb](https://github.com/AZX-PBC-OSS/axiom/commit/5a13afbbb8ec7137ab05044c9bb7541aa5646465))

## [0.0.18](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.17...v0.0.18) (2026-12-11)


### Added

* share capture contracts, nine-locale copy door, portable lint floor, and linear cascade collapse ([#90](https://github.com/AZX-PBC-OSS/axiom/issues/90)) ([ed7de7a](https://github.com/AZX-PBC-OSS/axiom/commit/ed7de7a5e62b99e68dd87704c0fb56b34aeb983a))

## [0.0.17](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.16...v0.0.17) (2026-12-11)


### Added

* **lint:** enable all nine type-aware oxlint families across non-test code ([#79](https://github.com/AZX-PBC-OSS/axiom/issues/79)) ([22c5ec7](https://github.com/AZX-PBC-OSS/axiom/commit/22c5ec7b1ea9558543dfa094f4d576660e4800ea))
* **react,web,native:** expose stable session-owned renderKey across natural-key edits ([#89](https://github.com/AZX-PBC-OSS/axiom/issues/89)) ([e3b6ea0](https://github.com/AZX-PBC-OSS/axiom/commit/e3b6ea09d5e9c71fee72dacd77c8007813734015))
* **react,web:** expose validate-warning operand fields and focusable descendant reveal ([#84](https://github.com/AZX-PBC-OSS/axiom/issues/84)) ([c1213e6](https://github.com/AZX-PBC-OSS/axiom/commit/c1213e64c3182ad5970ba477f3bff082cf2e8237))
* **runtime,react,builder:** expose opt-in pre-override defaultCompute sideband evidence ([#86](https://github.com/AZX-PBC-OSS/axiom/issues/86)) ([20fbcb3](https://github.com/AZX-PBC-OSS/axiom/commit/20fbcb363ae33ec88fd9b7a8d39c186e78d74f59))
* **runtime,react:** withhold absent redacted references and expose export-aligned rowIdentity ([#82](https://github.com/AZX-PBC-OSS/axiom/issues/82)) ([bcf87c8](https://github.com/AZX-PBC-OSS/axiom/commit/bcf87c8734dab922be0e34dd1c7216a29d125400))


### Fixed

* **deps:** resolve css-what advisories via transitive override ([#83](https://github.com/AZX-PBC-OSS/axiom/issues/83)) ([16d09c1](https://github.com/AZX-PBC-OSS/axiom/commit/16d09c11f253a5e656c1f10f3a18031e0163bc34))
* **runtime:** protect held write_only bindings and unseen rows in submission reconciliation ([#87](https://github.com/AZX-PBC-OSS/axiom/issues/87)) ([e2b12ae](https://github.com/AZX-PBC-OSS/axiom/commit/e2b12ae68c22d2358b3f7031a8bbbf1a5e9e3233))

## [0.0.16](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.15...v0.0.16) (2026-12-09)


### Fixed

* resolve pre-publish release audit defects across runtime, compiler, react, web, and examples ([#72](https://github.com/AZX-PBC-OSS/axiom/issues/72)) ([a16c339](https://github.com/AZX-PBC-OSS/axiom/commit/a16c339320757dfbd10700bc235bc9fa5784787b))

## [0.0.15](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.14...v0.0.15) (2026-12-09)


### Added

* implement authoring atomicity, runtime contracts, renderer parity, and exactOptionalPropertyTypes inputs ([#71](https://github.com/AZX-PBC-OSS/axiom/issues/71)) ([606f679](https://github.com/AZX-PBC-OSS/axiom/commit/606f679e9ec566f4e7f162233b139a47443ed7ab))


### Fixed

* wire geolocation abort, fix item decision room, and unify dataset bounds ([#56](https://github.com/AZX-PBC-OSS/axiom/issues/56)) ([647e2cd](https://github.com/AZX-PBC-OSS/axiom/commit/647e2cd24ffd417f9f65bb9feeb9733185a36c49))

## [0.0.14](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.13...v0.0.14) (2026-12-08)


### Added

* **react:** expose FormHandle.getRowManifest() for assigned-row persistence ([#52](https://github.com/AZX-PBC-OSS/axiom/issues/52)) ([ea7a56f](https://github.com/AZX-PBC-OSS/axiom/commit/ea7a56f6467e5f40aac216b26eed61e9a07ad632))


### Fixed

* **security:** harden currency parsing, static server containment, HTML stripping, and minimatch override ([#54](https://github.com/AZX-PBC-OSS/axiom/issues/54)) ([bad24a2](https://github.com/AZX-PBC-OSS/axiom/commit/bad24a2d48b7a00d41b7516647dbe694444becea))
* **test:** restore stubbed globals between shared-worker files and remove studio multi-tab race ([#50](https://github.com/AZX-PBC-OSS/axiom/issues/50)) ([10fe327](https://github.com/AZX-PBC-OSS/axiom/commit/10fe3270d5395c22a96d5f18a8450a266126de57))
* wire host capture cancellation, studio lint boundary, and test/doc parity ([#53](https://github.com/AZX-PBC-OSS/axiom/issues/53)) ([d246723](https://github.com/AZX-PBC-OSS/axiom/commit/d246723f0e383e846308a6d81e4755ed04959545))

## [0.0.13](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.12...v0.0.13) (2026-12-08)


### Added

* **react,native,web:** pass abort signals on HostActions capture requests ([#48](https://github.com/AZX-PBC-OSS/axiom/issues/48)) ([99016f0](https://github.com/AZX-PBC-OSS/axiom/commit/99016f08504f583b577c167bf1cf3278c3407dbb))


### Fixed

* **ci,studio,native:** harden CI gates, eliminate coverage-shard timeout, and fix native test races ([#43](https://github.com/AZX-PBC-OSS/axiom/issues/43)) ([e969273](https://github.com/AZX-PBC-OSS/axiom/commit/e9692732571b87bbfb8d2e7800bcd44ff8ec9329))
* **react:** observe descendant layout-effect publishes in SessionProvider ([#47](https://github.com/AZX-PBC-OSS/axiom/issues/47)) ([06e9631](https://github.com/AZX-PBC-OSS/axiom/commit/06e96314d3736ea74ecb02d0f967a7c5c34a9df2))

## [0.0.12](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.11...v0.0.12) (2026-12-07)


### Fixed

* **runtime,web,native:** separate quote eligibility from delivery for write_only values ([#40](https://github.com/AZX-PBC-OSS/axiom/issues/40)) ([6930e81](https://github.com/AZX-PBC-OSS/axiom/commit/6930e812b0e0568cdc4a7482c48b66474d0abc62))

## [0.0.11](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.10...v0.0.11) (2026-12-06)


### Fixed

* **form-builder,studio:** repair authoring workflows, compact layout, rules, translations, and preview fixes ([#35](https://github.com/AZX-PBC-OSS/axiom/issues/35)) ([e137e6a](https://github.com/AZX-PBC-OSS/axiom/commit/e137e6a15d2e71e8563a69a97f417ca0063206bc))
* **native:** improve control buffering, focus, wizard gating, RTL, and mobile journeys ([#34](https://github.com/AZX-PBC-OSS/axiom/issues/34)) ([f9e12e8](https://github.com/AZX-PBC-OSS/axiom/commit/f9e12e8e9fcfb6cc6ac1d94ad9716fc157cfcd2f))
* **runtime,react,web,native:** omit hidden record and repeating-row members ([#37](https://github.com/AZX-PBC-OSS/axiom/issues/37)) ([446b49d](https://github.com/AZX-PBC-OSS/axiom/commit/446b49ddf265d409febeae7488d5cbbabe1dbbca)), closes [#36](https://github.com/AZX-PBC-OSS/axiom/issues/36)
* **web:** repair control usability, picker bounds, a11y, and e2e coverage ([#32](https://github.com/AZX-PBC-OSS/axiom/issues/32)) ([ef8a54b](https://github.com/AZX-PBC-OSS/axiom/commit/ef8a54b62be752aef744d7345ef8e45ffe33d8ea))

## [0.0.10](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.9...v0.0.10) (2026-12-06)


### Added

* pre-release hardening, preview/renderer parity, and studio decomposition ([0dec556](https://github.com/AZX-PBC-OSS/axiom/commit/0dec55660547e64eeb79f3e159ee9f53dd9a4e6c)), closes [#18](https://github.com/AZX-PBC-OSS/axiom/issues/18) [#19](https://github.com/AZX-PBC-OSS/axiom/issues/19) [#20](https://github.com/AZX-PBC-OSS/axiom/issues/20) [#21](https://github.com/AZX-PBC-OSS/axiom/issues/21) [#22](https://github.com/AZX-PBC-OSS/axiom/issues/22) [#23](https://github.com/AZX-PBC-OSS/axiom/issues/23) [#24](https://github.com/AZX-PBC-OSS/axiom/issues/24) [#25](https://github.com/AZX-PBC-OSS/axiom/issues/25) [#26](https://github.com/AZX-PBC-OSS/axiom/issues/26) [#27](https://github.com/AZX-PBC-OSS/axiom/issues/27)

## [0.0.9](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.8...v0.0.9) (2026-12-02)


### Added

* **web,form-builder,studio:** customizable theme tokens and Checks/RuleBuilder UX overhaul ([0c21801](https://github.com/AZX-PBC-OSS/axiom/commit/0c218014328709e70cf77eafb04abb09207fe366))

## [0.0.8](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.7...v0.0.8) (2026-12-02)


### Added

* add barcode control, audio capture extensions, adaptive native layout, and RN-safe error fallback ([#12](https://github.com/AZX-PBC-OSS/axiom/issues/12)) ([8483ef5](https://github.com/AZX-PBC-OSS/axiom/commit/8483ef524de8c6ea2576e10a171b8936090b29f2))

## [0.0.7](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.6...v0.0.7) (2026-12-01)


### Fixed

* **web,native:** unify token contract, scope dark mode, and add host-controlled theme overrides ([7cdc62a](https://github.com/AZX-PBC-OSS/axiom/commit/7cdc62a738ff1d613695a4462d46a1bbd09a1dcf))

## [0.0.6](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.5...v0.0.6) (2026-11-28)


### Fixed

* **release:** accept async HTTP 202 npm publish without blocking on CDN read-back ([f25de2e](https://github.com/AZX-PBC-OSS/axiom/commit/f25de2ee8a4959f263ecbb5818db0e78b5d15618))

## [0.0.5](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.4...v0.0.5) (2026-11-28)


### Fixed

* **release:** pass --repo on SBOM upload and simplify OIDC npm publish ([f3d8894](https://github.com/AZX-PBC-OSS/axiom/commit/f3d8894007221edc8103513d542ad73935769a19))

## [0.0.4](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.3...v0.0.4) (2026-11-28)


### Fixed

* **ci:** remove machine-dependent CPU timing gate from publish.yml ([1552726](https://github.com/AZX-PBC-OSS/axiom/commit/15527263587350f96fa2cd455bd5e085eaed5ada))

## [0.0.3](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.2...v0.0.3) (2026-11-28)


### Fixed

* **release:** accept release-please changelog headings and version-agnostic mismatch test ([7f1725f](https://github.com/AZX-PBC-OSS/axiom/commit/7f1725fd356a58da97b49f7bec45d4ecf1f895b8))

## [0.0.2](https://github.com/AZX-PBC-OSS/axiom/compare/v0.0.1...v0.0.2) (2026-11-28)


### Added

* release Axiom 0.0.1 across all eight packages ([52a7523](https://github.com/AZX-PBC-OSS/axiom/commit/52a75238e815a1c6b6b8a3da167427fbcdbb4941))


### Fixed

* **runtime:** keep invalid-pattern refusal engine-independent ([a72934b](https://github.com/AZX-PBC-OSS/axiom/commit/a72934bba7bc3af726483dc424c989e5c2657578))
* **test:** avoid ES2023 toSorted in Hermes bundle and match web failure copy ([513e8d4](https://github.com/AZX-PBC-OSS/axiom/commit/513e8d455d00753c55cff6a6f0d5f6d0b8326202))

## 0.0.1 — 2026-11-24

### Added

- `@azx-pbc/axiom-native` is the eighth lockstep published package (`native -> react, runtime`),
  providing the reference React Native renderer over `@azx-pbc/axiom-react` (`RenderedForm`,
  `LayoutTree`, `ErrorSummary`, `Control`, `NativeConfigurator`, `theme`, `HostCopyContext`,
  `HostActionsContext`) alongside `./copy` (nine-locale copy catalogues with zero `Intl` usage) and
  `./projection` (`toNativeProps`, `controlA11yProps`, `columnStyle`).
- `OfflineStore` (`@azx-pbc/axiom-runtime`) adds `readSubmissions()` returning `StoredSubmission[]`
  without exposing active `claimToken` values, `reclaimStale(request)` atomically reopening
  abandoned claims earlier than a host-supplied `staleBefore` cutoff without reading a clock, and
  `SubmissionEnvelope.principal` persisting the originating principal authority so a flush on a
  shared device never adopts an ambient session.
- `SessionRefusalCode` (`@azx-pbc/axiom-runtime`) adds `DRAIN_BUDGET_EXCEEDED` (dropping queued
  listener writes when a cascade exceeds the commit drain bound) and `EMISSION_IN_PROGRESS`
  (refusing `hydrate` issued during a listener emission until notification completes).

- A failing `validate` result states the `suggestions` a host may offer, and an unavailable option states its `availableWhen` condition with `unavailableMessageKey`, `unavailableParams` and `suggests`; the availability members are now refused without the condition they belong to. `EvaluatedSuggestion` is the evaluated alternative that rides on a rule result or an unavailable-option blocker, and `toEngineOperations` projects it onto the engine operations a host applies.

- `examples/studio` is the reference Admin Studio: a Vite + React 19 application over
  `@azx-pbc/axiom-builder`, the compiler's scenario suites and publish gate, and the
  `@azx-pbc/axiom-react` bindings, with four capability-named fixtures (a time-window booking, a
  multi-column request with an approval gate, an offline multi-section assessment, a multi-locale
  feedback survey). Its suite drives one fixture at a time through the store, a visual rule in both
  modes, the opaque preview, the translation work list, a captured scenario plus a JSON and a CSV
  suite import, the revision diff, the strict build and the publish gate, and reproduces the captured
  report hash from a runtime evaluation. It is the only browser application in the repository that
  imports the compiler and the builder; `examples/web` and `examples/mobile-rn-expo` stay compiler-
  and builder-free.

- `docs/integration/admin-studio.md` documents embedding the headless store — the
  `useSyncExternalStore` bridge, field and layout edits, the visual rule editor with its advanced
  fallback, `compilePreview` versus strict `compile`, translation work, JSON and CSV scenario suites
  in a studio and in CI, and the revision diff and publish gate.

- `pnpm e2e:packed` (`tools/packed-e2e.ts`) proves the published artifacts rather than the
  workspace: it packs all eight packages once, asserts one lockstep version across all eight packed
  manifests, installs them into a consumer outside the workspace (`packages: []`, `file:` tarballs,
  React from the registry) with no workspace link, typechecks a consumer importing every public entry
  door, reproduces every committed artifact and report vector from the packed compiler and runtime,
  commits one authoring-store command, builds the served application from the packed packages and
  drives the served journey in Chromium. It plants one defect — a published runtime file removed —
  asserts the lane fails, restores it, and prints its measured wall time.

- `createEngine(compiled, { identity })` opens a session over a payload that already carries its
  identity manifest, keyed by array `fieldId`. The rows are reconciled against those ids by the same
  walk `hydrate` uses — a repeated id is `ROW_KEY_DUPLICATE`, a count the record does not hold is
  `IDENTITY_UNSUPPORTED`, an assigned array the manifest omits stays `unsupported` — so a resumed
  draft keeps its row keys and `reportHash` on the first pass, and the `sessionWrites` beside it
  still unlock their `write_only` values. The host's `idFactory` is still required for later
  structural operations. `Engine.rowManifest()` returns a defensive copy of the current manifest
  for persistence and replay, independently of the access-filtered control view.
- `@azx-pbc/axiom-react` exports `seededIdFactory(seed)`, a deterministic source of assigned
  row ids for a server render and the hydration that matches it, and `FormProvider` takes the
  identity manifest a resumed record carries as `rowManifest` — `{ [arrayFieldId]: rowIds }` —
  so replaying a saved draft keeps its row keys and its `reportHash` instead of acquiring fresh
  ones. A manifest that names an id twice or a count its record does not hold is refused with
  the runtime's own `ROW_KEY_DUPLICATE`/`IDENTITY_UNSUPPORTED`.
- `diffAgainstPublished(published, draft, { datasets?, catalogue?, upcasters? })` is the builder's
  revision diff against the published artifact, taking the compiled table declarations a
  dataset-bound draft needs, the retained artifacts of any editions the draft skips, and the
  transforms the host publishes (keyed by hop, then by `fieldId`): `none` when only layout or copy
  moved (equal behaviour hashes, publishable without a version bump), `additive` when behaviour moved
  at a later edition and recorded values need nothing further, and `requires-migration` when the
  revision is lawful but not yet migratable — `migrations` then names what it asks of the values
  recorded under
  the published one, one entry per kind (`requires-upcaster` for a changed primitive or money
  domain, `requires-mapping` for a lost option code or an open or host-supplied domain becoming closed,
  `requires-identity-review` for a changed `rowKey`, `requires-host-mapping` for a re-typed or
  vanished context root, `requires-measure-review` for a changed table pin), each with the ids it is
  about. A transform the host states for a field on a hop answers the two value requirements for that
  field — `requires-upcaster` and `requires-mapping` — so a covered transition publishes
  `additive`; row identity, archived context and the measurement basis are not values an upcast sees
  and stand whatever the map holds. A draft that skips an edition whose artifact the caller does not supply is refused as
  `version_not_retained` with the missing edition named, because each hop states its own requirements
  and the upcast refuses a version nobody retains. A draft that no longer declares a published
  `fieldId` — or a record container, which carries its leaves with it — is refused as
  `removal_forbidden` with every dropped id in `removedFields`: `EVOL-3.1.2` retires a field by
  deprecating it, and the upcast refuses the recorded value of a declaration either version does not
  name, so no catalogue entry makes a deletion publishable. A rule newly acquired by a deprecated
  field is refused as `deprecated_field_rule` with every rule/field pair in `violations`. A
  declaration that changes which array scope holds its value — out of an array into the record root,
  or between arrays — is refused as `row_scope_unpairable` in `fieldIds`, because `EVOL-2.1.6`
  pairs a value row for row and a row is never an upcaster key: the host re-establishes where the
  value belongs. A transform that names no value-bearing field on both sides of its hop is refused
  as `upcaster_unresolved` with every stale id in `fieldIds`, using the runtime's own validity check.
  A behaviour change at the published edition is refused as `version_not_advanced`, a draft that does not compile as
  `draft_not_compiling` with the compiler's diagnostics attached, and a draft of another schema as
  `different_schema`. The artifact classification is the compiler's new
  `classifyArtifactDiff(published, draft)`, which `axiom-cli diff` now prints from rather than deriving
  its own, and `axiom-cli diff` also states the migration a revision needs, through the compiler's new
  `revisionRequirements(before, after, transforms?)`; a nested member is named by its `fieldId` there, not by its
  dotted path. A classifier the caller supplies must agree with `artifactBehaviour`, so a
  presentation-only claim over a moved hash throws `AxiomError` (`ENGINE_ERROR`) rather than
  returning a flag.

- `inspectSchemaDocument(source)` exposes the compiler's authored-document first stage, and
  `compileInspected(inspection, options?)` continues an accepted inspection without parsing or
  validating that document again. Accepted inspections are sealed with a frozen tree; a refusal
  carries both the compile's diagnostics and the closed-shape walk's own answer. The builder's
  candidate gate uses the pair to validate once per dispatch. The compiler's
  `metaschemaValidations()` and the runtime's `artifactBehaviourDerivations()` expose the counted
  budgets, and scenario runs and revision classification accept an exact precomputed behaviour
  identity rather than deriving it again.

- All eight packages publish `./package.json`, so tooling that reads a manifest resolves it through
  the package specifier instead of guessing an install path.

- `@azx-pbc/axiom-runtime` publishes a door per subsystem — `.`, `./evaluate`, `./lookup`,
  `./cache`, `./messages`, `./messages/categories`, `./docs` and `./package.json` — so a host loads
  only the module graph it calls. `./evaluate` is the stateless evaluator alone: every name it
  exports is also on `.`, but Metro instantiates every module the entry it imports reaches, so a
  host that only calls `evaluate` would otherwise pay for the wire contracts, canonical hashing and
  the rest of the umbrella. `test/runtime-entry-split.test.ts` measures the bundle each entry
  shape emits.

- Every evaluation entry (`evaluate`, `explain`, `evaluateGate`, `evaluateSubmission`,
  `evaluateExpr`, `createEngine`) receipts the artifact it is handed: a non-object, an
  `exprVersion` other than `1`, a missing `schemaId`, a non-integer `schemaVersion` or no `fields`
  throws naming the member instead of evaluating. A stored artifact from another release is
  refused rather than read as this one. `evaluate`/`explain`/`evaluateGate`/`evaluateExpr` also
  default `env`, and `createEngine` defaults `ports`, so the canonical call a guide shows compiles.

- `@azx-pbc/axiom-builder` gains the edit half of its command union: `editField` (control,
  description, placeholder, per-field hiding policy and annotations, with `null` clearing a member),
  `deprecateOption` (one code of a domain, kept a legal value), `editLayoutNode` (members merged
  over a node at a child-index path, with `kind` checked and the tree below it kept),
  `removeLayoutNode` and `setLocales` (the set and the default as one pair; a dropped locale's texts
  go with it). `UNKNOWN_OPTION` joins the closed refusal set, and every edit command is a single
  undo step like the create-only commands before it.

- `readDocument(value)` is the builder's one door for a draft that came from outside the process:
  `unknown` in, the authoring document or a tagged refusal out. The restricted-profile reader first
  copies the value onto plain data without invoking host accessors, then the closed metaschema
  answers with the compiler's own refusal; the narrowing keeps the authored forms only — expression
  source rather than the parsed AST (including layout conditions, parameters and readouts), ICU
  source rather than a compiled message AST, and the required `testCase.values`. `DocumentRead` is
  the tagged outcome.

- `parseDocumentPath(path)` is the compiler's inverse of the notation every diagnostic `path`
  renders (`$.rules[0].expr`): the steps the path names, or a tagged refusal carrying the offset it
  stopped at. The builder's card projection reads diagnostics through it instead of its own second
  reading of the notation, and a path the reader refuses names no card rather than a prefix of one.

- `@azx-pbc/axiom-runtime`'s dependency facts are split by responsibility inside `src/graph/`:
  `record-index` derives the declared shape a path resolves against, `read-walk` answers what a set
  of expressions reads (the one `collectReadRefs`), `inspect` turns those reads into a
  recalculation order or states why there is none, and `freeze` is the one step that makes an
  artifact safe to cache against. `graph/index.ts` is their public surface and holds no behaviour;
  the runtime entry's exports are unchanged.

- `@azx-pbc/axiom-compiler` gains `parseScenarioCsv(text, compiled)` and
  `exportScenarioCsv(suite, compiled)`: a flat, injection-safe scenario matrix with locked header
  families (`caseId`, `tier`, `recordDate`, `value.<fieldId>`, `context.<rootPath>`,
  `expect.rule.<ruleId>`, `expect.gate.<ruleId>.<itemId>`, `expect.computed.<fieldId>`,
  `expect.hidden.<fieldId>`), a never-coercing cell grammar (an empty value/context cell is absent,
  `null` is the wire null, a text value is a JSON string literal, and numbers, dates and instants are their one
  canonical spelling), and the bounds an operator can plan against (8 MiB, 1,000 rows, 256 columns,
  64 KiB per cell). `axiom-cli test --suite <matrix.csv>` reads it into the same closed suite and the
  same publish gate a JSON suite runs through; the export is deterministic RFC 4180 and neutralises
  a cell a spreadsheet would read as a formula. A shape the grid cannot carry is refused with the
  JSON suite named as the alternative.

- `@azx-pbc/axiom-builder` — the fourth lockstep leaf package (`builder -> compiler -> runtime <-
  react`): a framework-free, browser-safe authoring store. `createEmptySchema` starts a document in
  an explicit locale with no starter template; `createAuthoringStore` applies a closed command union
  (fields, options, rules, layout, record arrays and their members, translations) over an immutable
  200-step undo/redo chain whose states are structurally shared documents; a hard refusal — a
  duplicate id, an unknown member, a published declaration being rewritten, a C11 or column
  violation — commits nothing, while an unfinished expression, an unresolved reference, a cycle, a
  duplicate writer or a missing translation commits with the compiler's diagnostics attached and
  mapped onto cards. Published-ness is derived per dispatch from the host's baseline, so
  `deprecateField` is the only change a published field admits. Locale-safe by construction:
  `addField` writes the default locale only, `translationGaps` is the compiler's own completeness
  walk, and `compilePreview` returns an opaque handle over a single-locale fallback compiled in a
  closure — a live `FormState`, an engine whose `report()` is the hash-free body, and no schema,
  artifact or `reportHash` anywhere a caller can reach. The manifest, the client-bundle exclusion
  markers and the lint perimeter are gated; the decision is recorded in
  `docs/adr/0003-axiom-builder-package.md`.
- `@azx-pbc/axiom-builder` also authors dataset tables. `createDatasetTable` starts one and
  `createDatasetStore` applies a closed dataset command union (`addDatasetRow`,
  `replaceDatasetRow`, `removeDatasetRow`, `setDatasetCell`, `setDatasetColumns`,
  `setDatasetValues`, `setDatasetHitPolicy`, `setDatasetEffectiveRange`) over the same immutable
  undo chain. The dataset compiler is the candidate gate, so a committed table is one
  `axiom-cli compile-dataset` also admits, and `checkDatasetPin`/`publishDataset` keep a pinned
  version honest: an edit changes the digest without changing the version, and publishing refuses
  `DATASET_PIN_MISMATCH` rather than serialising bytes the pin does not name. A table's `tableId`,
  `tableVersion`, `binding` and `kind` (and a keyed table's initial `hitPolicy`) are constructor
  arguments, because changing one is a new table rather than an edit; CSV authoring and installing
  a set of tables together remain the compiler's `axiom-cli compile-dataset` and
  `compileDatasetInstallation`.

- `docs/integration/` — four enterprise adoption guides, one task each: hosting a form in Web and
  React Native, backend evaluation and workflow guards (including agent loops over
  `describeFormState`), mapping RBAC onto the server-authoritative `AccessOverlay` with the
  `[ACCESS-7.1.1]`–`[ACCESS-7.1.6]` security boundary, and offline artifacts, readiness and
  seven-year records. Every fenced snippet is extracted into
  `spec/corpus/integration/snippets.json` by `tools/extract-doc-snippets.ts` (joined to
  `pnpm docs:gen`/`pnpm docs:check`) and typechecked against the packed tarballs by
  `test/integration-docs.test.ts`; `test/domain-free.test.ts` keeps a client business-domain
  vocabulary out of the shipped docs. The root README indexes the guides and `docs/llms.txt`.
- `tools/escrow-check.sh` — the clean-runner escrow proof: the archive listing must equal the
  tracked file list with no build artifact among the members, one archive extracted twice must
  digest equal on the built `dist` trees and packed tarballs (`tools/content-digest.ts`,
  normalised content — not byte-identical archives), and every gate of quality-bar §10 items 1
  and 2 runs in the extraction, the list printed as it runs. The `escrow-clean-build` CI lane
  runs the script.

- `renderLayout({ layout, fields, translate })` turns the presentation channel's chrome into one
  host-neutral render tree: sections, groups, wizard steps, controls and repeating records,
  headings, callouts, dividers, SOP blocks and summary cards. The announced error summary is its own
  call, `renderErrorSummary({ fields, errors })`, because a host places it rather than the layout.
  Both are pure functions of the closed layout and control unions and import neither `react-dom` nor
  `react-native`, so a Web adapter and a React Native adapter paint the same tree and a locale switch
  re-translates it without recompiling the artifact.

- `createEngine(compiled, { input, env, ports })` opens a stateful session over a compiled
  artifact: a four-phase pass (`rebuild`, `recalculate`, `revalidate`, `refresh`) that evaluates only
  the rules a change's dependency closure reaches, and a sealed report equal byte for byte to a
  stateless `evaluate()` of the same record, context, overlay, environment and identity
  (`ENGINE-3.1.1`–`ENGINE-3.1.3`, `ENGINE-7.1.4`).
- The session's operations are atomic and guarded by the one write predicate: `setValue`, `setNull`,
  `removeValue`, `setContext`, `setEnv`, `setAccess`, `batch`, `append`, `insert`, `remove`, `move`
  and `moveRow`. A batch stages in issue order and commits once; every refusal is a tagged outcome
  naming the code and the field or row, and a `user` write to a signature, to a writer-owned value
  or to a disabled field is refused (`ENGINE-2.1.1`–`ENGINE-2.1.7`).
- `SessionIdentity` keeps `values[i]` and an assigned array's manifest aligned across every
  structural operation. A duplicate natural, value or host-assigned key is refused at open and
  `hydrate` with `ROW_KEY_DUPLICATE`, an assigned array without an `idFactory` with
  `ID_FACTORY_REQUIRED`, and a
  payload hydrated without a manifest stays `rowAddressing: 'unsupported'` and refuses a
  row-addressed write with `IDENTITY_UNSUPPORTED` instead of inferring identity from position
  (`IDENT-2.1.4`, `IDENT-3.1.1`, `IDENT-3.1.2`). A value write that would break a row-identified
  array — clearing a natural key member, duplicating a key, or nulling the item value that is a
  row's identity — is refused the same way and assigns nothing (`IDENT-2.1.6`, `IDENT-2.1.8`).
- Observation seams a host can act on: `getField(fieldId, rowKey?)` returns the frozen derived state
  of one binding and the same object while its facts hold, `lastPass()` states the counted facts of
  the last commit (`ruleEvaluations`, `consideredReads`, `consideredContextReads`, `patches`,
  `notified`, `dropped`), `explainField()` reports the rules and provenance behind one binding, and
  `inspectFieldDeps()` reports the closure a change to a field reaches (`ENGINE-7.1.1`–`ENGINE-7.1.3`).
  `sessionWrites()` returns the frozen, value-free references a later session can replay, with row
  re-keying and retirement owned by the engine. The `observer` port sees each rule evaluation and
  `onListenerError` reports a listener that threw.
- `preview(operations)` derives a candidate view without assigning committed state, and
  `commit(candidate)` applies it or refuses a basis that is no longer committed (`STALE_BASIS`)
  (`ENGINE-8.1.1`, `ENGINE-8.1.2`). A write issued from a listener during an emission is queued,
  committed after it, and dropped with `ACCESS_DENIED` when the overlay revoked it
  (`ENGINE-2.1.8`, `ENGINE-5.1.2`). The writes one emission queues commit as one batch: a refusal
  abandons the whole group, and an access change is a barrier that commits on its own so a write it
  revoked is dropped with `ACCESS_DENIED` (`ENGINE-2.1.3`, `ENGINE-2.1.8`). A listener that throws
  and has no `onListenerError` channel does not vanish: the other listeners are still delivered to
  and the first failure is thrown after them.
- Item-scoped rules, row-addressed reads and `evaluateAllNaive(compiled, input, env, assignedRowKeys)`
  all name an assigned row by the session's manifest, through the reader's one row-key authority, so
  a `compute`/`validate`/`required`/`enabled` rule evaluates on every assigned row instead of
  failing with `ENGINE_ERROR` (`IDENT-2.1.4`, `RULES-1.1.11`).
- `evaluateAllNaive()` is a deliberately separate assembler for parity: it evaluates every rule once
  in declaration order with a fresh reader and reuses no contribution, proving the session's cache
  and closure completeness (not stateless correctness — that is the Python corpus).
- `FormRowState` carries `access`, `computation` and `invalidValue` beside the row's submitted value,
  so a control, a guard, an explanation and a patch all state the same row's facts rather than its
  container's or a sibling's.
- The runtime resolves a host's 4-level `AccessOverlay`
  (`{ accessVersion, defaultAccess, allowMaskedRead?, rules[] }`, rules at `exact`, `template`,
  `container` or `section` specificity) with the full 5×5 meet table, fail-closed `read_only`
  default, and `allowMaskedRead` lifting `masked`/`hidden` for rule reads only. The report derives
  `accessVersion` from the resolved overlay; `env.accessVersion` disagreeing with it and an input
  supplying both an overlay and a flattened projection are `ENGINE_ERROR` (`ACCESS-2.1.1`,
  `ACCESS-2.1.3`, `ACCESS-2.1.5`, `ACCESS-5.1.1`).
- Rows are addressed by one authority in the runtime: the key an array's rows are named by — a
  natural key member, a value-identified item, or a host-assigned id — is derived once and read by
  both the session identity that moves rows and the derived form state that reports them. An array
  declared inside another array addresses no row of its own in v1: `rowAddressing` reports
  `unsupported`, `addressableRows` is empty and a structural operation on it is
  `IDENTITY_UNSUPPORTED`, so a nested declaration never answers with the row keys of the array that
  encloses it. It remains a per-row member of that enclosing array, so the value it holds in a row
  is still that row's cell (`IDENT-3.1.4`, `MODEL-3.1.8`).
- `describeFormState()` and `deriveFormState()` state a form in one shape: one `ValueState` per
  field (`withheld` names its reason), `visible`/`enabled`/`required`/`writable`/`fillable`,
  `missingRequired` as `missing`/`satisfied`/`undetermined`, computed values, messages,
  `invalidValue`, per-row `required`/`enabled`/cell messages and `rowAddressing`. `ready` is not
  `report.status`: a hidden conditional field's `FAIL` changes nothing a caller must fix, while a
  visible missing required value, a visible block validation failure or a non-`SCREEN_PASS` block
  screen refuses submission. `hasDeferredChecks` distinguishes a ready server handoff from a
  finished form, and `isFiring` is the one firing table shared by compiler publish readiness and a
  scenario runner (`ENGINE-7.1.5`).
- `checkWrite` and `permitsUserWrite` are the single write predicate, exported with the four refusal
  codes (`ACCESS_DENIED`, `DISABLED`, `ROW_UNADDRESSABLE`, `INVALID_VALUE`), and a `user` write to
  `signature_ref` is refused regardless of overlay (`ACCESS-1.2.4`). The React store consumes the
  runtime derivation instead of keeping a private one.

- A rule may be `item`-scoped: it answers once per row of a top-level record array, keyed by the
  row's natural `rowKey` rather than an array position, and a `compute`, `defaultCompute`,
  `required` or `enabled` rule names the direct row member it writes or constrains in
  `targetFieldId` (`validate` may omit it and speak about the row as a whole). An item writer
  owns `(targetFieldId, rowKey)`: the export carries the decided value, a row it could not decide
  is omitted rather than carried as submitted, and a signature covering a withheld value fails
  closed (`RULES-1.1.11`, `RULES-2.1.11`). A rule that reads the member it writes or constrains —
  directly, through a bare `$it`, through `$prev`/`$next`, or through another computed member — is
  `CYCLE_DETECTED` at `$.rules[n].expr` with a kind-specific repair; a `validate` is exempt. A
  target-less writer, a target that is not a direct member of a top-level array, the natural row
  key, and an array declared inside another array are `INVALID_RULE_SCOPE`. Two writers of one
  target — and a writer of a container beside a writer of one of its members, whose value the
  container's value carries — are `DUPLICATE_WRITER` (`RULES-5.1.4`).
- An `optionSource` inside an array is keyed by its static `fieldId` and the row identity, so one
  row's dependency change loads that row and no sibling (`MODEL-3.1.8`). A reference that would
  read another array's row — a `field` source's `fieldId` or a `dependsOn` entry naming another
  array's member — and a source declared on a row inside a nested array are `INVALID_RULE_SCOPE`.

- A schema's `layout` is the closed ten-kind grammar — `section`, `group`, `wizard`, `step`,
  `field`, `heading`, `callout`, `divider`, `sop_block`, `summary_card` — and is carried on the
  compiled artifact without entering `behaviorHash` or `reportHash`. Compiler Check C11 confines
  `visibleWhen` to non-data chrome (`callout`, `sop_block`, `summary_card`, instruction-only
  `step`), and the one structural predicate refuses illegal containment, a second wizard, a
  duplicated interactive field, an overflowing `colSpan`, an unresolved `gateId` and an unresolved
  or duplicated section anchor with `LAYOUT_STRUCTURE` (`MODEL-3.1.1`, `MODEL-3.1.2`,
  `MODEL-3.1.9`).
- The runtime carries a presentation-only channel: `evaluatePresentation` returns the layout view
  with resolved visibility, evaluated message parameters and summary readouts. Its reads never
  enter `report.access`, `report.lookups` or `report.diagnostics`; chrome fails visible on
  `UNKNOWN`/`DEFERRED`, and `hideWhenEmpty` counts `write_only` and `masked` as present
  (`MODEL-3.1.10`, `MODEL-3.1.11`).
- A `money` field, and a `money` array item, declare their `(currency, scale)`; the pair is
  required together and the declaration is the parse and validation authority. A `null` value is
  the empty value of the domain, and a non-null value whose currency or scale disagrees with the
  declaration is refused at its own path with `ENGINE_ERROR` rather than converted or trusted
  (`MODEL-2.1.15`). A dataset column, which states no field declaration, keeps its
  self-describing values.
- A schema may declare any number of gates and any number of screens. Each reports through the
  keyed `gates`/`screens` record under its own `ruleId`, and the document designates the one a
  caller acts on when it names none in the root `primaryGateId`/`primaryScreenId`. A document that
  declares a section without designating one is refused, as is a designation naming no declared
  rule (`PRIMARY_SELECTION`, at the root member's path). A document that declares none states
  neither the record nor the designation.
- A screen declares its own `reasons[]` as `{ code, messageKey, params?, when }`: the reason is
  reported when its condition decides true, with the arguments it binds, and the artifact stores it
  once. Reasons the engine derives from the diagnostics it recorded are unchanged and are never
  stored twice.
- A gate declares `activeWhen`. A gate whose condition decides false is not in force: it reports
  `active: false` with no item verdicts, judges nothing it would check, and its rule result is `PASS`,
  so `rule_ok` answers true on it. Only a decided false deactivates; an undecided condition leaves
  the gate in force.
- `checkWrite` and `WriteRefusedError` are the one write guard: `ACCESS_DENIED`, `DISABLED`,
  `ROW_UNADDRESSABLE` and `INVALID_VALUE`. A disabled control refuses a user write instead of
  accepting it, and the access resolver and write path share one writability rule.
- Schema documents accept root `locales` and `defaultLocale`. Declaring `locales` requires a
  `defaultLocale` that is one of them, and every `messages` entry must state exactly the declared
  locales; a catalogue that states several locales without declaring the set is refused. Compiled
  artifacts carry both members.
- Plural selection covers the full CLDR cardinal registry instead of three locales, resolves the
  complete tag before the language (`pt-PT`, `kok-Latn`), and selects from the magnitude of the
  count.
- Public exports: `MESSAGE_SLOTS` and `MessageSlot` from the compiler; `formatMessage`,
  `cardinalCategory` and `PluralCategory` from the runtime's `./messages` entry, and
  `cardinalCategories` from its `./messages/categories` entry. The built-in documentation
  registry (`WALKING_SKELETON_BUILTINS`, `BuiltinDoc`, `BuiltinExample`) is served from the
  runtime's `./docs` entry for the tools that generate the reference pages. The root runtime
  entry carries neither CLDR data nor the reference pages, so a rule-only host loads no plural
  registry and no documentation.
- Scalar and attachment arrays, the `timeslot` primitive, semantic controls and `optionSource`
  from the model ticket that precedes this one.
- Schema evolution: `upcastRecord()` carries a stored record from one published `schemaVersion` to
  another by immutable `fieldId`, so a field that moved between record containers is read at its old
  path and written at its new one, and a field inside an array is carried row for row. What the record
  holds is kept as it was recorded — an empty record, an empty list, the authored `null` and every row,
  including a row the user added and never filled, keep their place — while a container the record does
  not hold is never invented. A version with
  no upcast map is an identity hop; a value domain that changed without an upcaster, a declaration
  either version does not name, an older target version and an unretained version are named refusals
  (`version_not_retained`, `no_path`, `field_unresolved`, `value_refused`). The record passed in is
  never mutated (`EVOL-2.1.5`–`EVOL-2.1.8`).
- `selectEffectiveSchema(catalogue, { recordedVersion, adoptInFlight })` reports the artifact a record
  or in-flight draft evaluates under: the recorded version first, and the newest retained version as
  a second only when the host adopts one. Adoption is data, so the answer reads no clock and
  `recordDate` still selects dataset rows only (`EVOL-5.1.4`–`EVOL-5.1.5`).
- The evolution vocabulary is public: `SchemaCatalogue`, `Upcasters`, `Upcaster`, `UpcastDecision`,
  `UpcastContext`, `CurrencyContext`, `CurrencyRate` and `currencyRate`, `UpcastRequest`,
  `UpcastOutcome` with its refusal kinds, and `SchemaSelection`/`EffectiveSchema`.
- `verifySignature(catalogue, input, signatureFieldId, signature)` resolves the signature's recorded
  version through the catalogue and recomputes the binding from the values that version declared,
  before any upcast. A seven-year-old signature survives a layout change and an upcast that
  transforms a covered value; a version the catalogue does not retain is `unverifiable`, never
  `tampered` (`CANON-4.1.3`, `EVOL-2.1.9`). Every refusal that reports `ENGINE_ERROR` names the
  occurrence it refused at — the unretained `schemaVersion`, the `$.signature.*` member that did not
  parse, or the `fieldId` it could not declare or read — so a host that failed to retain a published
  artifact is distinguishable from a corrupt signature blob.
- The documentation pipeline executes whole documents, not only single expressions. A
  `axiom-schema` block states a schema, a record, an environment, the datasets it names and the
  report members it claims; `pnpm docs:check` compiles it, evaluates it and compares the result with
  the claim, and the corpus commits every block to `spec/corpus/expr/doc-examples.json` beside the
  expression vectors. The pages for hiding a field, several gates and a screen, the scale, slot,
  ranking and layout declarations, and tables with as-of resolution now carry those blocks.
- `docs/llms.txt` is generated by `pnpm docs:gen` from the metaschema, the control matrix, the
  built-in registry and the diagnostic catalogue. It is bounded by one declared size ceiling and
  compared byte for byte with a missing or edited page failing `pnpm docs:check`.
- `spec/metaschema/authoring.llm.json` is generated by `pnpm metaschema:gen`: the authored-only
  projection of `schema.v1.json`, with string-only expression and message entries and every
  definition only the compiled form reached pruned. `pnpm metaschema:check` compares it byte for
  byte against a declared size ceiling, and a soundness test proves every document it accepts is one
  the full metaschema accepts.
- `printExpr(node)` from the compiler is the inverse of `parseExpr(source)`: it writes a compiled
  expression tree back as canonical Expr v1 source, then re-parses that text and compares the two
  trees, so a successful print always reads back as the same AST and the same `ruleHash`. Structure
  and operand order survive — `and(and(a, b), c)` keeps its inner connective, and a one-argument `-`
  call stays `-(1)` instead of folding into the negative literal `-1`. A tree no source spells
  returns `{ ok: false, reason, detail }` with `reason` drawn from the closed `PrintRefusal` union
  (`root_comprehension`, `singleton_connective`, `unsupported_literal_domain`,
  `reserved_path_segment`, `self_check_failed`), and never a lossy spelling.

- `@azx-pbc/axiom-builder` reads a draft's rules as visual when/then forms and reports field
  impact without compiling. `projectRule(rule, documentIndex(document))` returns either the closed
  visual form — comparisons over declared fields, row members and context roots, list membership,
  the text, presence, format and uniqueness checks, counts, signed date windows, a capability flag,
  and `and`/`or`/`not` in their own nesting — or the rule's stored source, byte for byte, when the
  expression is outside that vocabulary. `emitVisual` rebuilds the exact AST, `visualSource` spells
  it with the compiler's printer (the builder holds no grammar and no second emitter), and
  `representVisual` refuses a form the draft does not read back at that rule's scope.
  `referencesOf(document, fieldId)` reports the rules and layout nodes that read a field, the
  members that name it (rule targets, layout placements, signature coverage, option sources, natural
  row keys, test cases), the message keys it owns, and every expression slot the parser refused — on a draft that
  has not compiled. `collectReadRefs` and `recordIndexFromDeclarations` are the runtime's one read
  walk and index derivation, so the rule-sourced `dependencyReads` equal the compiled `ruleReads`
  for that rule — the same field set and the same row-scoped flags. Layout reads are reported by
  `dependencyReads` only, which is more than a compiled dependency report states, and `inspectDeps`
  de-duplicates every read to its `fieldId`.
- The builder's rule-expression door is one member: `AddRuleSpec.expression` (and the new
  `setRuleExpr` command) takes `{ mode: 'visual', visual }` or `{ mode: 'advanced', source }`, so a
  visual rule and a typed one are stored by the same path — the first as the printer's canonical
  source, the second unchanged. Two refusals join the closed set: `UNKNOWN_RULE` and
  `UNREPRESENTABLE_EXPRESSION`.

### Documentation

- The `allowMaskedRead` contract is stated precisely across the runtime README, the RBAC guide,
  the assurance map and the boundaries page: it lifts `masked`/`hidden` for expression reads only,
  a field's own value and any payload that quotes the read stay withheld, and a stored `write_only`
  value is never lifted. A `compute`/`defaultCompute` that reads a lifted field delivers the value
  it derives on a deliverable target, so listing a secret here lets a writer derive and deliver it;
  withhold the writer's target if it must not travel.
- The access spec's `write_only` clauses now name `sessionWrites` as the host-supplied exception to
  "a stored value is never shown", matching `permitsReadOf` and the case in `evaluate.test.ts` that
  includes a stored value the host listed.
- `signature_ref` verification is documented as an integrity check over the covered values, their
  target list and the recorded schema version. It does not establish an issuer, and EdDSA signing,
  blob storage, key custody and signer/revocation policy remain host-owned.
- Gate-override wording now matches `applyApprovedOverrides`: the record cannot approve itself
  (`status` must be `PENDING_APPROVAL`), and the low-level replay applies only records whose
  `gateId`, `ruleHash` and `behaviorHash` match the report's gate, throwing at `$.gateRuleId` or
  `$.accepted` when none survives. `evaluateGate` is still the untrusted door, because it also
  weighs `inputHash` and a gate's `hard` declaration — facts the report does not carry.
- `evidenceHash` coverage is stated exactly: behaviour hash, baseline environment hash, resolved
  pins, and each executed vector's and scenario's own environment and verdict or assertion result.
  `ready`, `gaps`, `coverage` and `observedOnly` are outside it.
- The backend guide's `judge()` now shows which inputs are the client's: the body's `values` cross
  into the decision, while a client-carried `overlay`, `access`, `context`, `redacted` or
  `sessionWrites` is discarded and replaced with the server's own facts before `evaluate()`,
  `exportSubmission()` and `evaluateGate()` run.

### Changed

- `evaluateSubmission`'s authority no longer admits a value carrying `values`: `SubmissionAuthority`
  types the member as `never`, so the typed value a host holds after merging its authority into a
  request — a stored projection, a merged request object — is refused at the call rather than
  passed as authority. The record is still read from the body alone, which is where it always came
  from.

- `@azx-pbc/axiom-react` no longer mints assigned row ids: `FormProvider` requires the host's
  `idFactory` when the artifact declares an `assigned` array and refuses to open without one
  (`ID_FACTORY_REQUIRED`, `[IDENT-2.1.7]`). The removed constant `axiom-row` prefix made two
  independent sessions mint the same persistent keys, so merging or syncing their rows collided;
  the store now only replays the ids a candidate session must keep and leaves every new id to
  the host. A host that renders a form with no assigned array is unaffected.
- `PreviewOptions` no longer accepts a caller-supplied `artifact`. A `sourceHash` and a locale are
  assertions beside a schema, not facts derived from it, so a supplied artifact could render a
  draft the document no longer is; nothing cheaper than the compile proves which draft an artifact
  belongs to. The preview reuses only the artifact a committed dispatch compiled from the same
  document object and the same serialized source.

- Text direction is derived from CLDR 49.0.0 and gated over the release's whole inventory (184
  scripts, 7 284 languages): Ugaritic is left-to-right (it was answered right-to-left), Garay and
  Sidetic are right-to-left, and Eteocypriot and Sidetic are answered as languages.
- The builder's preview hold keeps one compiled artifact instead of one per history step: a
  200-dispatch chain retains 0.65 MiB where it retained 138 MiB.
- A scenario suite resolves its environment through the same authority as a publish run: a tier
  outside `server`/`client` is refused at the member instead of rewritten, and a caller and a suite
  that state different record dates are refused instead of the later declaration winning.

- `CompileSuccess.publish` is now `declaredEvidence`: `kind: 'declared'` and the gaps its embedded
  vectors declare — `no_evidence`, `no_firing`, `no_non_firing` or `unreadable_expectation`, never an
  executed case — with no `ready` member, because only `verifyPublishReadiness()` and `axiom-cli test`
  execute evidence and state a publish verdict. A `validate`, `visible`, `required` or `enabled` rule
  whose expression folds to a constant needs evidence only for the branch it can take — `not false`
  and `true and true` relax the requirement exactly as a literal does — and a writer whose expression
  is constant can never state its `UNKNOWN` case. Passing field and row consequence assertions now
  credit the one rule that decided them, while a case that decided nothing (`undecided`), a deferred
  rule, an override and an access-explained observation earn nothing: `UNKNOWN` is a writer's
  non-firing case and proves no branch for any other kind. `axiom-cli diff` labels these declarations
  rather than claiming readiness, and a stored `--out` report is explicitly an unauthenticated
  proposal a gate must re-derive. The runtime exports `firingBranch` and `unreachableBranchOf` beside
  the shared firing table.

- The publish report now binds the evidence it rests on. `PublishReport` carries `environment` (the
  normalized `{ tier, recordDate?, capabilities? }` the run judged under), `environmentHash` (its
  canonical digest) and `evidenceHash` (the artifact, the environment, the resolved pins and every
  executed vector and suite). Two runs that differ only in a member no rule read — a record date no
  table resolved against — state different digests, a stored report hands its `environment` back to
  the replay's `environment` option, and an environment edited beside a stored digest no longer
  matches it. `verifyPublishReadiness` takes that environment from its options or from the suites'
  defaults and refuses declarations that contradict each other with a `conflicting_environment` gap.
  A device artifact is refused before any case runs with `client_artifact`: its server rules are
  deferred stubs and its cases do not travel, so no evidence can be executed against it. A lookup
  that cannot answer at the pinned version is a `stale_dataset` gap naming the case, from a vector or
  a suite (`ScenarioResult.stale` states the table on the scenario), and `CreditRefusal` gains
  `undecided` so both evidence paths state the same word. No evaluation `reportHash` moves: the
  environment is a publish-report commitment, not a member of the evaluation report.

- `captureScenario` records rather than refuses: a target whose observation holds but earns no
  coverage credit — a deferred rule, a version-mismatched lookup, an overridden default — is written
  down with the value the run produced and reported in the new `CaptureResult.observedOnly` with its
  `CreditRefusal`, so the replay keeps the same decision and `reportHash` while the assertion counts
  for no branch. An empty target list and a malformed expectation are still refused, by the same
  parser and reference checks a hand-written suite passes through. `SCENARIO_NO_EVIDENCE` is removed
  from `ScenarioDiagnosticCode` with its last producer. (The package is unreleased, so no
  deprecation cycle.)

- `report.status` and `no_blocking(kind)` fold one classification of what blocks: a `visible`,
  `required` or `enabled` rule's `FAIL` states a branch — the field is hidden, the requirement does
  not apply, the control is not enabled — so it no longer makes the record fail, while those kinds'
  `UNKNOWN` and `DEFERRED` results still fold because nothing was decided (`RULES-1.1.5`,
  `RULES-1.1.9`, `ENGINE-3.1.7`). `rule_ok(ruleId)` still reports the rule's own four-valued
  outcome, so a consumer that wants the branch reads the result. One corpus golden moves —
  `workflow.request-info`, whose report a hidden reviewer-note field held at `FAIL` and which now
  states the `DEFERRED` server check it also carries. The stdlib-only oracle now models `present`
  (`EXPR-9.1.4`) and defers a server-tier rule folded through `rule_ok` (`RULES-1.1.6`), so that
  fixture is derived independently rather than replayed as a hand derivation: the golden claim is
  145 of 148 manifest vectors (the three `hand` derivations are the business-process fixtures), and
  no other hash moves. `RULES-1.1.10` also now says a result's
  target resolves from the declaration as `(rule.targetFieldId ?? rule.fieldId, result.rowKey)`,
  which is what the shipped report and metaschema already state; the report carries no target
  member.

- `AddRuleSpec.expr` became `AddRuleSpec.expression` in `@azx-pbc/axiom-builder`: a rule's
  expression is stated as the editor holds it — a visual form or source text — rather than as an
  opaque string, so creating and editing a rule go through one door. The package is unpublished and
  no alias is carried.

- `behaviorHash` is a projection of the compiled artifact rather than a hand-listed composition:
  every member participates unless it is named as presentation — `layout`, `messages`, `locales`,
  `defaultLocale`, `titleKey`, `labelKey`, `descriptionKey`, `placeholderKey`, a rule's `testCases`,
  and the root `primaryGateId`/`primaryScreenId` designation — and `rules` is stated as the sorted
  `(ruleId, ruleHash)` pairs so a revision diff still names the rules that moved (`CANON-3.1.2`,
  `RULES-5.1.2`). Two artifacts that can decide differently no longer share one hash: field
  declarations, option domains and sources, row keys, context roots, dataset pins, annotations,
  money domains, hiding policy and signature coverage now take part. A declaration list of fields is
  stated in `fieldId` order, so where a declaration sits in the document is not behaviour. The
  change re-pins every committed golden report; the independent oracle computes the same projection,
  and a totality test over a fully populated artifact proves each included member moves the hash and
  each excluded member does not.
- A derived form state carries the report body (`ReportFacts`) rather than a sealed report, and
  `sealReport(body)` states the digest. A session assembles the body per pass and seals once per
  committed state on the first `report()`, so a keystroke that never asks for the report no longer
  canonicalises and hashes it (`ENGINE-7.1.4`, `CANON-3.1.3`). The packed-package harness now installs
  the runtime tarball and typechecks a strict consumer of `createEngine`, `evaluateAllNaive`,
  `getField`, `explainField` and `inspectFieldDeps` against its declarations.

- The access contract states its boundary instead of implying enforcement: an overlay decides what a
  form presents and lets a user appear to change, the client is untrusted, the host API redacts or
  omits on read and validates and authorises on write, and a server re-derives any client answer it
  acts on rather than accepting a `reportHash`, `accessVersion`, access projection, gate verdict or
  submission projection as evidence (`ACCESS-7.1.1`–`ACCESS-7.1.6`). The client half the engine can
  prove is non-amplification: a field's own value that its access answer withholds never appears in
  the report, an explanation, the presentation view, a diagnostic argument or the derived form
  state, and a payload that would quote the read is dropped. The stated exception is a writer that
  reads a field `allowMaskedRead` lifts: the value it derives is its own output and is delivered on
  its target.
- A report's collections are in canonical order, so the order an author writes declarations in is
  not observable: `rules` is in `ruleId` order, and `diagnostics` is in
  `(code, ruleId, fieldId, itemId)` order — an absent member before every present one, with the
  diagnostic's own canonical text as the final tiebreak — rather than the order production
  happened to raise it. Two artifacts that differ only in declaration order now share one
  `reportHash`, not only one `behaviorHash` (`CANON-3.1.6`). The walking-skeleton golden is
  re-pinned from the independent oracle.
- `axiom-cli test` compares a vector's expected outcome with the rule's outcome — the fold of its row
  results (`RULES-2.1.15`) — instead of requiring every row to state the expectation, so a record
  with one failing row satisfies an `expected: "FAIL"` case, while a case whose rows disagree with
  the expectation is still refused and names the row whose result decided it. The same clause states
  the empty-list and absent-list cases: a rule over an empty list ran no row and folds to `PASS`,
  while an absent or `null` list reports one undetermined result against the array.
- The report's `primaryGateId`/`primaryScreenId` are the artifact's designation rather than the sole
  key of the record, so a schema with several gates reports the one it designates instead of naming
  none. Re-designating the primary moves `primaryGateId` and `reportHash` and nothing else: the
  section's entries and every recorded override stay valid.
- `gateInputHash` and `gateInputHashOrNone` take the gate id the hash binds, so an approval is
  recorded against a gate's own decision inputs; `decidedGateStatus` takes the same id.
  `evaluateGate` weighs every override against the gate its `gateId` names, not only the primary,
  refuses an override naming no declared gate as `unknown_gate`, and `GateReport` is a union whose
  active arm carries `items` — read them with `gateItemsOf`.
- Two gate items of one gate may not share an item id (`DUPLICATE_IDENTIFIER`): the id is the item's
  identity in the report and in an override, so a repeated one left an approval unable to say which
  item it was approved against.
- The React bindings are written for the React Compiler: render is pure, props and state are not
  mutated, and refs are not read or written during render. Both examples compile with the compiler
  enabled, so the hooks and components are eligible for automatic memoisation; no public API
  changed.
- A message referenced from a params-less slot may no longer interpolate an argument
  (`MESSAGE_BINDING`). A `select` bound to a field needs that field to declare `options` or
  `optionSource`; a field that declares neither has no domain and is refused. Expression and
  context bindings remain admitted, with `other` handling values outside the written branches.
- A document that declares no `messages` needs no locale members and gains no obligation.
- Plural selection reads only the vendored `make-plural` registry; the host's
  `Intl.PluralRules` is never consulted, so two hosts on different ICU releases render the same
  text.
- A compiled comprehension `binder` carries its declared `name` and nothing else. The optional
  `index` member is removed from `schema.v1.json` and from `ComprehensionBinder`: the source grammar
  declares no index syntax, so no parser path ever produced the member, no reader ever consumed it,
  and `$i` is resolved from the element's position in the loop rather than from a recorded name
  (`EXPR-6.1.8`). No artifact has been published at `exprVersion: 1`, so no retained artifact needs
  an upcaster.

- `@azx-pbc/axiom-react` now binds a form session through one engine rather than evaluating the
  record itself, and exposes the React Hook Form ergonomics a host expects:
  `FormProvider` (with `validationDisplay` and a host-supplied `maskedDisplay`), `useField(fieldId,
  rowKey?)`, `useFormState()`, `useForm()`/`useFormHandle()`, `useWatch(fieldId, rowKey?)` and the
  pure `getInputHints(control)`. A binding is keyed by the runtime's `fieldKey`, so one row of an
  array is its own binding and the integer row `1` and the text row `"1"` never collapse. `useField`
  returns a frozen view carrying value, access, `visible`/`enabled`/`disabled`/`readOnly`/`required`,
  the computed value, messages, `errors` (tagged `validate | deferred | required | invalid-value |
  access | gate | screen`), `readOnlyDiagnostics`, `invalid`/`showError`, `touched`/`dirty`,
  `initialValue`, `descriptor`, `maskedDisplay`, `a11y`, Web and React Native input hints and the
  stable `setValue`/`onChange`/`setNull`/`removeValue`/`onBlur` callbacks. `useForm()` never
  subscribes and returns one identity for the life of the provider: `handleSubmit` (coalesced while
  in flight, touching only the bindings that block, exporting the `onHide: "exclude"` projection),
  `reset` (re-baselining through the wire contract and clearing the session writes), `setAccess`,
  `batch`, `getField`, `getState`, `explainField` and `inspectFieldDeps`. `useFormState()` reads a
  separate form channel memoised once per changed snapshot, so the second keystroke in one field
  renders it no more; `useWatch` caches by value alone, so an unrelated edit or a message-only change
  renders nothing. `FormProvider` also accepts an `onPublish` callback reporting the bindings a
  publish notified and the rule evaluations the engine's last pass counted.
- `getInputHints(control)` returns the Web (`type`, `inputMode`, `autoComplete`) and React Native
  (`keyboardType`, `textContentType`, `autoCapitalize`) hints for every control of the closed union,
  with a defined neutral answer for a container binding. It is pure and module-cached, imports no DOM
  or React Native types, and a control added to the union without a table entry fails typecheck.
- `dirty` states whether the _record_ moved, never whether access changed what this device may read:
  a `masked`, `hidden` or server-redacted value that becomes readable is not an edit, a computed
  value is never one, and `initialValue` is the baseline as the device may read it (so `undefined`
  where the access answer withholds the stored value). `EngineFieldState` carries `systemComputed`,
  the fact that a writer owns a binding's value, which is what lets a binding tell an edit from a
  computed change without a second copy of the artifact's rules.
- `@azx-pbc/axiom-react` completes the zero-DOM hook surface:
  `useFieldArray(arrayFieldId)` publishes identity-stable `rows` and the `append`/`insert`/`remove`/
  `move`/`moveRow` operations with the container's `mutations` permissions. The list subscribes to
  structure alone, so a keystroke in one row re-renders that row's binding and neither the list nor
  its siblings.
- `useBufferedInput(fieldId, format, rowKey?)` owns the one text↔value contract for `decimal`,
  `integer`, `money`, `phone` and `date`. A half-typed entry (`12.`, `-`, `+`, `2026-03`) is kept as
  text and never written as `null` or `0`; a complete one is parsed and written canonically; a
  refused one carries a plain-language `parseError`. The committed wire value is authoritative: an
  external update resyncs a clean buffer and never clobbers a dirty one, and `dirty` compares the
  parsed value rather than the text, so `1,200.00` over `1200` is clean while still shown as typed.
  `money` reads its `(currency, scale)` from the mandatory field declaration, so no host supplies a
  per-field format.
- `useAsyncOptions(fieldId, rowKey?, pageSize?)` loads a host `optionSource` in bounded, cancellable
  pages keyed by `bindingKey(fieldId, rowKey?)`, the resolved `dependsOn` values, the session
  `recordDate`, the access version and the artifact identity. A change to any member starts exactly
  one load through the same path a manual `reload` takes; editing one row's dependency loads that
  row and no sibling, and a reorder loads nothing. Staleness is the cancellation signal alone: a
  request that arrives after a newer one began, or after unmount, commits nothing on either arm.
- The runtime's one option-eligibility authority: `OptionItem`/`OptionPage`, `optionEligibility`,
  `ineligibleOptionValue` and `OPTION_NO_LONGER_ELIGIBLE`, comparing with `sameWireValue` so a
  `timeslot` or money amount matches by its members. A host that has loaded a domain hands it to the
  derivation through `FormStateOptions.optionDomains`, and `deriveFormState` surfaces a selection the
  domain no longer offers as that binding's `invalidValue` without wiping the value — the engine
  stores no option state. A `field` source is judged the same way (`[MODEL-3.1.8]`): its domain is
  the source field's delivered array, a row-scoped declarer reads its same-row sibling, a cleared
  array refuses every non-empty selection, and a source the access answer withholds decides nothing
  rather than being read from the record. `createCancellationPort()` is the structural default port: `begin()`
  cancels the previous request before returning.
- `useGate(gateId?)`, `useLayout()`/`useLayoutNode(nodeId)`/`useSection(sectionId)` (with `visible`,
  `access`, resolved `text`, `readouts`, `hasErrors` and the `errorCount` a collapsed accordion
  badge shows), and `useWizard()`/`useStep(stepId)` with a host-owned cursor and pure
  `nextVisibleStepId`/`previousVisibleStepId` helpers that skip hidden steps. The layout array is
  identity-stable across an edit that moves no chrome, and a gate's verdict is the derived state's
  own fold.
- `useMessage(key, params?)` and `useFormatMessage(locale?, formatValue?)` render compiled ICU MF1
  messages with zero `Intl`, using the runtime's own CLDR cardinal data. The host's
  `formatValue(name, value, descriptor)` port formats dates, instants, money, timeslots and
  percentages; a structured value no formatter answers falls back to the message key rather than
  shipping its wire spelling as prose.
- `test/packed-consumer.test.ts` packs `@azx-pbc/axiom-react`, installs the tarball beside the
  runtime's, and runs `tsc --strict` on a consumer importing every hook and every exported type.

- The React bindings no longer claim to protect anything. The README states where the overlay and
  `maskedDisplay` props are described that the bindings only reflect an access decision the host
  already made, that `readOnly`/`hidden` and `WriteRefusedError` are UI consistency rather than
  authorisation, and that `useFormState().ready` is a client readiness answer, never a submission
  authorisation (`[ACCESS-7.1.1]`).

### Removed

- `examples/web/src/decimal-draft.ts` and `examples/mobile-rn-expo/src/decimal-draft.ts` were
  byte-identical copies of the text↔value contract; both, and their tests, are deleted and the two
  example controls delegate to `useBufferedInput`.

### Fixed

- A dataset diff orders its canonical set values by code point, so `U+1F600` follows `U+FFFD`
  where the former UTF-16 comparison put it first. The CLI and the revision classifier sort through
  the runtime's `compareCodePoints` instead of restating the comparison, and each identifier list
  keeps the order it had (`[CANON-1.1.8]`).
- Every artifact-evaluating door applies the artifact receipt, including submission export,
  presentation, form-state derivation and naive evaluation. A client-target artifact is refused at
  the server tier rather than crediting its deferred stubs as checks that ran.
- An engine candidate is frozen with its operation tree and names its producing `session`; committing
  it through another session is `STALE_BASIS` even when both sessions have the same numeric basis.
- `isWireValue` now gives the canonical copier's answer on sparse arrays, arrays with named members,
  cycles, over-deep nesting and an unpaired surrogate in a value or a member name, and the async
  option boundary refuses those host values rather than overflowing while it copies them.
- A preview seals the operation tree it copied without freezing the environment's `lookup` port,
  which the engine borrows: a host's store stays as mutable in the host's hands as it was before.

- The builder's visual round trip re-raises a host fault (a proxy or accessor that throws while
  the form is read) instead of reporting it as `non_canonical`, which is reserved for the
  canonicaliser's own refusals.

- `printExpr` keeps a tree the parser accepted inside the source budget printable: when the
  canonical typed decimal spelling (`decimal "1.5"`) would overrun the 4000-token budget, it
  retries with the untyped spelling (`1.5`) that reads back as the same value, and a text that
  still does not fit is refused as `printed_budget_exceeded` rather than `self_check_failed`. A
  malformed fixed-arity node (`if`, `compare`, `not`) returns a tagged refusal instead of raising a
  `TypeError`, and a shape pass over every node makes the exported printer total for any hand-built
  tree, including holes, missing operand lists and unknown kinds. The printer also reads back the
  tokens it measured instead of tokenizing its own text twice.
- The session's open honours `input.sessionWrites`: a host that resumes a draft sees the
  `write_only` values it names, exactly as `evaluateForm` on the same input does. A reference for
  another binding unlocks nothing.
- A field-level reference to an array replaces the container, which is how a multiselect, tags or
  ranking control writes its value; a row reference still names one element. Before this a container
  value was read against the item declaration and refused as `INVALID_VALUE`.
- A container write unlocks the `write_only` members the written value carries, at any depth, so a
  record control that writes members it cannot read leaves them readable and rule-visible in the
  session instead of delivering no value at all (`[ACCESS-1.3.1]`).
- Assigned-row item writers now reach `exportSubmission` through the session manifest, and
  `verifySignature` accepts an optional `assignedRowKeys` supplier so a stored signature over an
  assigned row verifies against that identity instead of becoming unconditionally unverifiable.
- Submission projection withholds exact redacted references on both the stateless and session paths;
  the engine now carries its flattened access and redaction inputs into that projection.
- Writes to record-nested arrays use their declared record path for row members and scalar elements,
  and a scalar array's rows honour the container's `enabled` rules instead of permitting a write
  through a disabled container.
- A row reference on a field that declares no rows (`f_member@rowKey` for an array member) resolves
  to the field's own access answer rather than the fail-closed `read_only`, so a write to one row's
  member is judged by the overlay that governs that member (`ACCESS-2.1.4`).
- A session report states each diagnostic once: identical facts observed by several rules collapse
  to the first in canonical order rather than repeating per observing rule.
- `verifySignature`'s `uncovered` refusal spells its `actualTargets` with `fieldKey`, so a covered
  target names its row with the row key's wire type: the integer row `1` is `f_qty@number:1` and the
  text row `"1"` is `f_qty@string:1`. Both previously serialised as `f_qty@1`, so the refusal named
  one row twice instead of the two it refused.
- A negative count selects the category of its magnitude, and an integer wider than 2^53 keeps
  every digit instead of being rounded by a platform call.
- An `=n` plural branch matches by amount rather than by the count's spelling, so a count of
  `1.0` takes `=1` while its category is still `other`.
- `formatMessage` refuses a locale that differs from the one a message was compiled for, instead
  of silently selecting that locale's plural rules.
- Locale tags are case-canonicalised (`pt-br` is refused with `pt-BR` named), accept a three-digit
  region (`es-419`), and share one grammar between the metaschema and the compiler.
