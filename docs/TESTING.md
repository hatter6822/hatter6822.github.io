# Testing and Validation Matrix

This repository uses lightweight Node-based checks.

> Documentation baseline: website release **0.39.3**.

## Automated checks

Tiers 0-2 in one command — every `scripts/lib/*.test.mjs`, both validators and
`node --check` on every `assets/js/*.js`, discovered by glob:

```bash
./scripts/check.sh
```

CI and the data-sync workflow both run this script (the sync job before it
pushes, together with the two browser probes). The individual commands follow.

### Parser and extraction regression tests

```bash
node scripts/lib/lean-analysis.test.mjs
node scripts/lib/rust-analysis.test.mjs
node scripts/lib/canonical-map.test.mjs
node scripts/lib/data-validation.test.mjs
node scripts/lib/map-runtime.test.mjs
node scripts/lib/map-toolbar.test.mjs
node scripts/lib/trace-analysis.test.mjs
node scripts/lib/kernel-size.test.mjs
node scripts/lib/kernel-ci.test.mjs
node scripts/lib/run-runtime.test.mjs
node scripts/lib/csp-html.test.mjs
node scripts/lib/static-values.test.mjs
node scripts/lib/source-anchors.test.mjs
node scripts/lib/i18n-locales.test.mjs
node scripts/lib/i18n-runtime.test.mjs
node scripts/lib/workflows.test.mjs
node scripts/lib/theme-contrast.test.mjs
```

Validates:
- Static fallback sync (`static-values.test.mjs`): pins the `data/site-data.json` → `index.html` + `locales/*.json` static-value mapping used by `scripts/apply-static-values.mjs` (every mapped `data-live` span including `frozen-syscalls` and the footer's `commit-sha`, JSON-LD version, the `<time>` stamp's `datetime` and visible date, and the `sitemap.xml` `lastmod` of `/` and `/map.html`), checks that the API Surface table lists syscall IDs `0 … syscalls-1` exactly once each, verifies idempotence, `$`-safe replacement, and that counts are comma-grouped exactly as `assets/js/site.js` groups them on hydration; and asserts that the committed `index.html` *and every locale bundle* are byte-identical to what the rewriter produces from the committed snapshot — a diff means someone changed `data/site-data.json` without re-running `node scripts/apply-static-values.mjs`
- Deep-link anchors (`source-anchors.test.mjs`): collecting line-anchored blob links off both surfaces (index.html's bare attribute quotes and a locale bundle's escaped ones), ignoring links with no anchor or a prose label, resolving a declaration past attributes and modifiers and through a qualified Lean name, the one label alias (`Untyped` → `UntypedObject`), reporting an unplaceable label or a missing file instead of guessing a line, stamping onto both surfaces without breaking the locale JSON, refusing any "line" that is not a positive integer, and the whole round trip page → resolve → stamp. `static-values.test.mjs` adds the committed-tree guards: every `subsystem.*` span on the page is one `data/site-data.json` can fill, and every deep link on the page is one the sync resolved — a failure there means a hand-written line number crept back in
- Locale completeness (`i18n-locales.test.mjs`): every `locales/*.json` has exact key parity with `en.json` (this silently broke before — four locales shipped without the entire simulator `run.*` surface), no empty or non-string leaf values, and every `data-i18n*` key referenced by the HTML pages resolves in `en.json`
- Content-Security-Policy (`csp-html.test.mjs`): each of `index.html`, `map.html`, `run.html` and `404.html` must carry **exactly** the reviewed policy, directive by directive (`POLICY` in the test, with `404.html`'s two overrides): `default-src 'none'`, `script-src`/`style-src`/`img-src`/`connect-src` `'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action`, `require-trusted-types-for 'script'`, `trusted-types sele4n-i18n` and `upgrade-insecure-requests` — no directive twice, no `unsafe-*`, scheme source or wildcard. The one policy tag must precede the first script, stylesheet or preload (a meta policy governs only what the parser reaches after it); every `<script>` loads a same-origin file; no inline event handler, no `javascript:` link and no inline `style="…"` attribute (the policy would drop it silently, which is how the status-legend swatches once rendered colourless); every `target="_blank"` link in the pages and the locales carries `rel="noopener noreferrer"`
- Simulator runtime (`run-runtime.test.mjs`): boots the real `assets/js/trace-engine.js`, `assets/js/run-scenes.js` and `assets/js/run.js`, in that order, inside a `vm` context backed by a minimal DOM shim, and asserts the end-to-end pipeline — the bundle loads and the stage, inspector, guarantees, invariant catalogue and step strip render; every scenario offers exactly the scenes its state supports and opens on its `focus`; every scene of every step of every scenario draws and has a text alternative; each scene draws its signature elements (the kernel path's registers, CPtr walk, every gate and the `Except` result, the selection a dispatch made with every candidate, and an interrupt's delivery, bound or not; IPC queues, the notification word and the delivered message; one box per core and the scheduling contexts; every CNode slot and one arc per derivation link; a refused retype where it would have gone and a refused W+X mapping; the label lattice, the denied flow and the audit entry); the before/after toggle shows the state a step found and the URL carries it; exactly the guarantees the current step names are highlighted, and the invariant list marks exactly the invariants a catalogue theorem `covers` for the current transition (none on a refused step); the inspector lists the checked path and names the stage that refused, and shows a state diff for a transition but not for boot; every grounded name links to its line at the bundle's `sourceRef`, built from its module and never from a stored path; transport and deep-link restore (`scenario`/`step`/`scene`/`view`/`object`); the sandbox offers every perturbation the runtime knows; strict adoption; every `run.*` key the runtime asks for exists in `en.json`; **the scenes decide nothing** (every kernel decision they draw is asked of the engine); and the runtime is **bundle-only**: it fetches `data/execution-traces.json` and nothing else
- Kernel size (`kernel-size.test.mjs`, over `kernel-size.mjs`): the image report's totals held to each other and to its section map (padding, text, loaded and `NOLOAD` sums), the compiled-Lean line count (overlapping ranges once, comments and blanks out, inlined declarations counted apart and only past the firm lines, an entry without its `inlined` flag or a wrong `inlined_declarations` total refused, a module with no file or a range past its end refused), the crates the kernel binary links (its package and unconditional workspace dependencies, never a dev-dependency) and their production lines (no other binary, build script, stale file or test code), and assembly comments.
- Kernel CI artifacts (`kernel-ci.test.mjs`, over `kernel-ci.mjs`): the CI runs that may carry a commit's map or image (push and dispatch only, newest first; a `pull_request` run refused), the producing job asked rather than the run (a failed or duplicated job refused), an expired artifact skipped, the one plain entry of an artifact listing (no pattern characters), the in-tree map preferred while a commit carries one, and a map whose `commit_sha` or `source_digest` differs from the checkout refused (a tree map held to its digest alone).
- Simulator trace analysis (`trace-analysis.test.mjs`, over `trace-analysis.mjs`, `trace-engine.js` and `trace-anchors.mjs`): the bundled document is schema v5, valid, grounded and folds cleanly, and every syscall step carries its registers. Then one broken decision per test, each of which the validator must catch: another schema version or source, a non-sequential index or a boot step with ops, an op the kernel has no path for, an unresolved catalogue reference, a step that still lists its invariants or a reference that still stores its path, a refused step that changes state, a second `fail` stage, a rights stage that disagrees with the capability, a capability of the wrong type, a lookup the guard bits would refuse, a dispatch the selection rule would not make, an operation the trap, capability type and label would not select, a flow check that disagrees with the lattice (one way, or both ways on a two-way gate), a Page_Unmap that unmaps anywhere but where its frame is mapped, a gated arm with no flow stage or an ungated one with a check, a message shorter than its arm needs, a derived capability that gains a right, an enqueue of a blocked thread. Whole-transition recomputation: a timer tick (clock, releases, charge, scheduling point), the refill algebra, a reschedule, a yield, an interrupt, the four interrupt syscalls, capability transfer across an endpoint, `carvePlacement` and `retypeRequest`, untyped derivation (refused over a child, the copy takes the index, the source is set full), an issuing invocation installing where its arguments say (`issuingDestination`), `irqHandlerClear` and the acknowledgement of an off-board line. `checkState` over every bundled state and against each class of breakage (run-queue duplicates and running entries, blocked threads queued, W+X, stale TLB entries and reused ASIDs, overspent budgets, a stranded refill, a lost tick, a release queue out of order, overlapping or above-watermark children, derivation links to empty slots and cycles), with a catalogue entry for every check it can report and its lookup tables keyed without a prototype. The engine's own semantics (`selectOnCore`, `resolveCap`, `flowsTo`, `msgInfoWord`/`msgInfoFields`, `missingRightError`, `capDelete` splicing and `capRevoke` keeping the capability, `untypedCarve` (a childless slot carving from 0), a wait ring holding its waiters by priority and first come within a priority (and a ring out of order refused), TLB caching and shootdown, `touched`, `applyOp` throwing on dangling references). Proof coverage: `modulePath`, `transitionKey`/`proofsCovering`, the `preservedBy` entry shape, and `checkProofCoverage` over the bundled call graph with the mutations it must reject. Grounding: `collectTraceRefs`, `anchorTraceRefs` stamping and skipping comments, `requiredRightTable`, `syscallNumberTable` (`Syscall.number`), `invocationLabelTable` (`OperationId.label?`) and `matchArmTable` reading the kernel's match arms, `dispatchArms` reading a dispatcher's outermost arms, `checkTraceKernelFacts` rejecting an unknown operation, an unknown trap or a wrong x7, a wrong invocation label, a wrong right and an unknown error, and `checkEngineTables` comparing the engine's tables with the kernel's — the flow table against both the arms that take the labelling context and `enforcementBoundary`'s `.policyGated` entries, with a drifted fixture for each
- Rust crate inventory (`rust-analysis.test.mjs`): comment and string stripping that keeps line numbers (nested block comments, raw and byte strings, character literals such as `'"'`); item scanning at item scope with visibility, `unsafe`, inline-module paths, multi-line signatures and `where` clauses, `static mut` naming; `unsafe fn` headers counted at any depth (methods, trait items) with `unsafe impl` and `unsafe { … }` blocks, split between production and test code; `cfgIsTestOnly` over `test`, `all`, `any` and `not` predicates and multi-line attributes; public items counted only under all-`pub` modules; integration-test files as test code throughout; manifest parsing (workspace inheritance, dependency tables, target-scoped tables kept apart, `[[bin]]`); file roles and module paths; anonymous `const _` assertions neither listed nor counted; raw identifiers kept whole; `#[macro_export]` macros public wherever they sit; test-only attributes on associated items sending their `unsafe` sites to the test counters; `childModuleFiles`, out-of-line `#[cfg(test)]` modules (and their submodules) rescanned as test code, and export status carried into files behind private `mod` declarations; `buildRustInventory` assembly in workspace order with the crate-root lint rule
- Rust inventory validation (`validateMapDataObject`): the optional `rust` block must name files the snapshot's own `files[]` lists, use known item kinds, visibilities and positive lines, carry per-crate totals equal to the per-file sums (`items` over counted kinds outside test code, `testItems` over flagged items, `unsafe` and `testUnsafe` counter by counter, `lines`), keep `publicItems` within `productionItems`, and describe target-scoped dependency tables as `{ cfg, table, names }`; a malformed block is rejected with a message naming the field
- Code map runtime (`map-runtime.test.mjs`): the runtime makes no cross-origin request (no GitHub host named, one `fetch()` call, only named same-origin `data/*.json` endpoints, `mode: "same-origin"`), keeps no `localStorage` copy of the snapshot and runs no refresh loop, and the status line names the snapshot's commit or the load failure; the workspace defaults to `SeLe4n.Kernel.API` and falls back to the first module only when the snapshot lacks it; `moduleSubsystem` caps at three segments; over-budget lanes group by subsystem (largest first, singletons plain, members listed nested when a group is open, flat within budget and in expanded mode); in-repository imports outside the scope and the library root are labelled as such; a malformed `rust` block is dropped on normalization; `rustUnsafeSummary` / `rustUnsafeDetail` keep the lint, the production sites and the test sites apart; plural fallbacks; tab selection; locale digit grouping. The 0.31.0 model: `buildRustGraph` gives one node per production source file with test targets excluded, addresses each role correctly and links parents, children and siblings; `toBridgeKey` folds case convention; `bridgeRelation` reads the four relations off the Lean kind and only then the crate stratum; `buildBridgeIndex` reproduces the FFI seam on the bundled snapshot with both readings indexing the same edges; `bridgeBandRows` mirrors direction; the scope decides node membership, defaults and the fallback on a narrowing switch, and `sanitizeModuleName` admits `::` and `-` while rejecting everything else
- Page structure (`map-toolbar.test.mjs`): the workspace grid is single-column by default and gains the sticky sidebar column only from `90rem`; the declaration explorer is a tablist; `.flowchart-svg` is `width: auto; min-width: 100%` and no rule scales it to its column; the desktop minimum flow width is 900; the default module constant and the lane-grouping functions exist; the page carries exactly one section and neither removed container remains; the scope toggle is a radiogroup whose statically active option is the one `DEFAULT_SCOPE` names; the hero stats carry the Rust module and boundary-link counts and no longer the repository file count; the removed sections leave no styles behind; the unsafe summary names production and test sites apart; target-scoped dependencies keep their cfg; the Rust graph, chart and boundary functions exist and the Rust chart reuses the shared layout
- i18n runtime (`i18n-runtime.test.mjs`): `t()` interpolation, plural-family resolution for English (`one`/`other`) and Ukrainian (`one`/`few`/`many`/`other`) counts, and `Intl.NumberFormat` grouping per locale. It also holds the locale sanitizer to its design: `sanitizeToFragment` parses into a `<template>` (an inert document), checks an allowed tag name in the HTML namespace only, and returns the nodes it walked rather than a string to be parsed again; `SAFE_TAGS` admits no `img`, `svg`, `script`, `iframe`, `object`, `style` or `template`; `isSafeHref` is run directly against `javascript:`, protocol-relative, backslash, tab-, newline- and control-prefixed forms; every `href` a shipped locale carries passes it. **One HTML sink on the whole site**: a scan of `assets/js/*.js` for `innerHTML`/`outerHTML` assignment, `insertAdjacentHTML`, `document.write`, `DOMParser`, `createContextualFragment`, `srcdoc`, `eval`, `new Function` and string timers must find exactly the template parse in `i18n.js`, behind the one Trusted Types policy, which is not exported
- Workflows (`workflows.test.mjs`): every `uses:` is pinned to a 40-hex commit; top-level `permissions` are `contents: read` and only the sync job raises them; every checkout sets `persist-credentials: false`; no `${{ … }}` expression is spliced into a `run:` script; every workflow has a job timeout and a concurrency group; test-time installs pass `--ignore-scripts` and pin an exact version; no `pull_request_target` or `workflow_run` trigger; the sync job runs `check.sh` and all three probes before the step that pushes, there is one push, never forced, and the token is named once
- Theme contrast (`theme-contrast.test.mjs`): reads the colour tokens out of `style.css` for both themes and computes WCAG contrast for the pairs the pages draw (text, muted text, the accent and the green on each surface; the accent and the green on their own washes; `--on-accent` on every fill); each must reach 4.5:1
- Lean import token extraction
- interior symbol extraction across all supported declaration kinds and line tracking
- theorem counting behavior over Lean source text (`theoremCount`)
- data schema and graph consistency validation behavior, including `updatedAt` undefined/empty/valid ISO handling
- map runtime normalization (modules-array-first hydration, rejection of payloads that omit `modules[]`, filtering of branch-ref pseudo-modules and URL module paths, declaration-centric payload support, declaration projection into symbol buckets, theorem/function fallback derivation from `byKind` when explicit arrays are empty, path-based dependency normalization, deterministic module/file ordering, stable per-module defaults, `symbolsLoaded` correctness, interior-kind group aggregation/default-selection behavior, interior search caret-range normalization used by live filter rerenders, declaration call-graph preservation and cross-module merging from `modules[].declarations[].called`, precomputed reverse graph index for O(1) caller lookups, declaration-context legend entries, reverse call-graph resolution for caller lookup, `declarationModuleOf` fallback resolution via `declarationIndex` for declarations not in `declarationGraph`, zero-relationship declaration context validation with kind/line resolution, reverse-graph-only declaration module resolution and metadata access, large declaration lane sorting verification for module-relevance prioritization, dense declaration lanes (the limits, flat/module/subsystem grouping with the selected module hoisted, paging, the node budget accounting for every declaration as drawn or omitted, the name/module filter), memoized caller lookups that reset with the indexes and never hand out the memo, `applyTestState` acceptance of the declaration lane state/`flowContext`/`selectedDeclaration`, interior menu active-declaration tracking in declaration context, assurance level computation for linked/local/none proof pair states, related proof module neighbor detection for Operations/Invariant pairs, external import deduplication and internal module exclusion, nearest linked-proof path discovery via BFS, and `declarationIndex` construction and O(1) lookup verification for module/kind/line resolution)
- map toolbar structural integrity (toolbar placement before interior menu, compact-density semantics, flowchart aria-controls ownership, removed legacy controls, `.sr-only` CSS definition for screen-reader elements, `:empty` interior menu hiding, empty initial container state, declaration breadcrumb `<nav>` element and `aria-label`, context-aware search label updates, dynamic `flowchart-wrap` `aria-label` switching, flowchart-shell container structure, mobile hint element presence, flow node rect CSS transition, light-theme assurance fallback colors, `buildFlowNodeGroup` shared helper existence, `role="img"` for non-interactive SVG nodes, `aria-roledescription="flowchart"` on SVG element, `declarationIndex` presence in normalization output, instant scroll positioning via `scrollBehavior = "auto"`, CSS `contain: layout style` on flowchart container, `cursor: pointer` on navigable interior items, legend `role="list"`/`role="listitem"` and `aria-hidden` swatches, self-edge guard in `drawFlowEdge`, clean function signatures without unused parameters, `DocumentFragment` batch DOM insertion, interior menu item flex layout and hover state, interior menu item CSS transitions, kind label `white-space: nowrap` and `margin-left: auto` right-alignment, `focus-visible` outlines on interior buttons, items list `scrollbar-width: thin`, grid `min()` overflow prevention, navigable item `flex-wrap: nowrap`, span fallback for empty hrefs, legacy src-link removal guard, `declarationSearchMatch` function existence and test hook export, `moduleSearchMatches` test hook export, `tryDeclarationSearch` fallback in search flow, `.module-search-option-decl` CSS styling for declaration suggestions, `scrollbar-gutter: stable` on interior menu items, `searchDeclSuggestions` state tracking, `data-declaration` attribute support in option list, `declarationSearchMatches` function existence and test hook export, `buildDeclarationSearchIndex` pre-indexing function, `declarationSearchList` state tracking, `searchDeclarationsInModule` helper, and edge layer `aria-hidden` for screen reader exclusion)
- search bar context correctness (context search uses dot-append format `Module.Declaration` in declaration context with dynamic "Context search — declaration"/"Context search — module" labeling, `selectDeclaration` syncs search bar value, Reset button returns to module context from declaration view, scroll preservation in declaration flowchart re-renders)
- DOM element caching (`cacheDomElements` initialization on boot, `DOM` namespace for flowchartWrap/moduleSearch and other frequently accessed elements)
- label wrap cache batch eviction (`LABEL_WRAP_CACHE_EVICT_BATCH` constant, 120-entry batch eviction cycle)
- declaration search via dot-append notation (`declarationSearchMatch` exact/prefix/substring matching, module-qualified declaration resolution, cross-module search via pre-built `declarationSearchList` global index, edge cases for missing dots and module-only queries, `declarationSearchMatches` multi-result ranked search for dropdown suggestions, `buildDeclarationSearchIndex` pre-indexing pipeline verification, `searchDeclarationsInModule` module-scoped declaration matching)
- module search scoring algorithm (`moduleSearchMatches` exact match ranking, prefix-before-substring ordering, empty query behavior returning first 10 modules)
- accessibility: edge layer `aria-hidden` attribute on flowchart SVG group for screen reader exclusion of decorative edges
- interior kind color coding (`interiorKindColor` known kind resolution, plural normalization fallback via `normalizeDeclarationKind`, gray fallback for unknown kinds, `normalizeDeclarationKind` plural-to-singular/case/whitespace normalization)
- assurance level computation (`assuranceForModule` theorem density tracking, descriptive detail text with theorem counts, structural-only detail for zero-theorem linked pairs, `ASSURANCE_COLORS` constant validation for all four levels with hex color format verification, partial assurance level detection for proof pairs where invariant exists but does not import operations)
- flow legend expansion (10-entry legend with individual assurance level colors verified against `assuranceColors` hook)
- `isLikelyModuleToken` standalone validation (valid module paths accepted, lowercase/empty/null/malformed rejected)
- theorem deduplication (`theoremCountFromCodebaseMap` skips modules in `moduleMeta` already counted from `modules[]`)
- edge case robustness (zero-theorem sources, null/undefined/string inputs to `theoremCount` and `theoremCountFromCodebaseMap`, empty import sources)
- production scope (`canonical-map.test.mjs`): the site scope is the artifact's production set minus the in-tree testing framework (`isProductionModule`, `excludedFrameworkModules`); `siteMetricsFromCodebaseMap` counts modules and theorems over it and publishes `lines` as `production_loc` minus the framework files' physical lines when a `lineCount` is supplied, omitting `lines` rather than publishing it over the wrong scope when it is not, and withholding it when `productionLocReproduction` finds the physical count no longer reproduces `production_loc`; `canonicalCrossChecks` reads `production_files` and the theorem tally against the artifact's own scope and reports when the mechanical line count stops reproducing `production_loc`
- scope enforcement (`validateMapDataObject`): a map module under `tests/` or `SeLe4n/Testing/` is rejected by name and path
- canonical metrics projection (`canonical-map.test.mjs`, `siteMetricsFromCodebaseMap`) against a fixture shaped like the real `docs/codebase_map.json` at `schema_version` 1.0.0 — production scope, `lean_toolchain` tag stripping, the comment-aware declaration inventory winning over `readme_sync.proved_theorem_lemma_decls`, and the projection inventing no metric the artifact does not carry (the `buildJobs = modules × 2` regression)
- canonical schema guard (`canonicalMetricsIssues`): each required key, what it feeds, and refusal of an artifact with no usable declaration inventory
- source-digest reproduction (`canonicalSourcePaths`, `canonicalSourceDigest`, `compareCanonicalPaths`): the generator's scope and ordering, including the component-wise path compare that Python's `PurePath` uses — a flat string compare puts `SeLe4n/Kernel.lean` before `SeLe4n/Kernel/API.lean` and every digest then mismatches plausibly
- declaration-name recovery (`resolveDeclarationName`): identifiers the artifact truncates at `?` are read back from the verified source line, and the recovered name is adopted only when it *extends* the recorded one, so multi-name declarations (`variable x y z`) are left alone
- symbol projection (`symbolsFromDeclarations`): kind bucketing, unknown kinds preserved, and distinct declarations sharing a truncated name both kept — deduplicating by name alone hid 145 production theorems
- admitted-proof derivation (`admittedCountFromCodebaseMap`): counts `axiom` declarations and declarations reaching `sorry`/`sorryAx`, and returns `undefined` — never a published zero — when there is no declaration inventory to inspect
- artifact self-consistency reporting (`canonicalCrossChecks`): surfaces `readme_sync` disagreeing with the inventory, which is how the `proved_theorem_lemma_decls` miscount was found
- data validation root guards (`validateSiteDataObject` and `validateMapDataObject` reject null/non-object roots, wrong types on numeric fields, duplicate module entries, non-string entries in modules array)
- snapshot provenance (`validateSiteDataObject` rejects a `data/site-data.json` that does not declare `metricsSource: docs/codebase_map.json`, `metricsScope: production`, and the expected `sourceRepo`/`sourceRef`, or that carries a malformed `commitSha`/`sourceDigest` or an ungrouped `lines` value) — this is the check that would have caught the shipped defect, where every type validated cleanly while the figures came from a README parse and a bytes-per-line estimate
- declaration call graph (`validateCallGraphDataObject` and `validateCrossFile` over `data/map-callgraph.json`): provenance, shape, and the invariant that every caller is a declaration in the same module's `byKind` lists in `map-data.json` — the runtime resolves a declaration through `byKind` and its calls through `callGraph`, so a name in only one yields a dead lookup. A snapshot carrying no call graph at all is rejected, because the map still renders modules and imports without it and the regression would only surface on clicking a declaration
- one-pipeline enforcement (`validateCrossFile`): `site-data.json` and `map-data.json` must record the same `commitSha`, `sourceDigest` and `metricsSource`, and their module and theorem totals must agree — the two snapshots were previously produced by separate scripts that synced at different commits, so the landing page and the code map quoted different counts for the same kernel
- `Main` module survival (`map-runtime.test.mjs`): the dotless kernel entry module is kept while the lowercase `main` branch ref is still filtered — a case-insensitive guard dropped it, so the map graphed 310 modules while the page said 311
- noncomputable theorem counting (`theoremCount` correctly matches `noncomputable theorem` and `noncomputable lemma` declarations with attributes)
- empty declarations array edge case (`theoremCountFromCodebaseMap` returns zero for modules with empty `declarations: []`)
- import continuation with comment-only lines (`extractImportTokens` skips comment-only continuation lines and resumes parsing subsequent continuation imports)

### Bundled data integrity

```bash
node scripts/validate-data.mjs
node scripts/validate-traces.mjs
```

Validates:
- `data/site-data.json` shape, content, and canonical provenance
- `data/map-data.json` shape/content
- `data/execution-traces.json` schema v5 shape/content (including every recomputed decision — the type gate, lookup, rights, flow gates, each dispatch, and whole timer ticks, reschedules, yields and interrupts — and the invariant mirrors over every state), its grounding against `data/map-data.json` (`sourceRef` equals map-data's `commitSha`; every declaration reference carries its stamped `line`, the file being derived from the module; a reference into a module on the code map names one of that module's declarations at the stamped line), **proof coverage** against `data/map-callgraph.json` at the same commit (every `preservedBy` theorem refers to its `subject`, reaches the invariant's predicate, and its subject lies on the path of each transition it `covers`; a missing call graph is a failure, not a skip), and a fold dry-run over every scenario. It also warns when `source` is not `"kernel"`, i.e. the bundled traces are hand-written illustrations rather than a kernel export

### JavaScript syntax checks

```bash
node --check assets/js/map.js
node --check assets/js/run.js
node --check assets/js/run-scenes.js
node --check assets/js/trace-engine.js
node --check assets/js/header-nav.js
node --check assets/js/site.js
node --check assets/js/i18n.js
node --check assets/js/theme-init.js
```

## Manual verification recommendations

- Confirm `index.html` and `map.html` load from a static server.
- Confirm header navigation active-link stability: clicking a same-page nav hash keeps the selected nav item marked (`aria-current="location"` for in-page section tracking; cross-page nav entries use `aria-current="page"`) while smooth scrolling settles, with no rapid oscillation to adjacent sections.
- Stress-test long hash jumps (top-to-lower sections and back) in Chromium: active nav state should transition once per section boundary and stay stable near boundaries (no alternating flicker), including after repeated clicks on links whose sections are near midpoint boundaries.
- While a lower section is active (for example `/#verification`), trigger an asynchronous layout shift (expand/collapse content above the fold using DevTools or temporary DOM edits): active nav selection should remain deterministic (no back-and-forth oscillation) and converge to the true in-focus section after layout settles.
- Verify hash-near-header behavior: when the URL hash matches a section whose heading is currently inside the fixed-header focus window, that section's nav link remains active even if tiny scroll jitter is present.
- Verify repeated same-page hash clicks (especially `/#verification`, `/#api`, `/#roadmap`) do not produce alternating `aria-current` assignments in Chrome after smooth-scroll completes.
- Verify rapid alternating clicks across multiple hash links (for example `/#features` → `/#security` → `/#verification` → `/#getting-started`) converge to the final clicked section without post-settle `aria-current` oscillation.
- Confirm only one nav controller is active on `index.html`: with normal script order (`header-nav.js` before `site.js`), `header-nav.js` should own same-page hash behavior and no duplicate `aria-current` toggling should be observable in DevTools event listener traces.
- Test map page on mobile viewport (~390px width). Verify flow-node text does not overflow node boundaries — text should wrap within the node rect and be clipped cleanly at node edges.
- Open the drop-down menu at ~390px on all three pages. Every row should occupy its own band with no background bleeding into the row above or below (the GitHub CTA pill is the one to watch), each row should be tappable across its full width — not just across its text — and no row should measure under 44px. Measure the gap between consecutive rows rather than one anchor's own rect: an inline anchor reports a padded height it does not actually occupy.
- Verify the hero stats block at ~390px: the value/label pairs share one seam, every label starts at the same offset regardless of how wide its number is, and the block as a whole is centered under the tagline. Between ~481 and ~580px it should read as a balanced 2x2, never 3 + 1.
- Repeat both of the above in a long-label locale (`es` or `uk`): menu entries and stat labels should wrap inside their row or track, never widen the page.
- Switch through every locale at a desktop width and confirm the header menu stays on one line. The centre track caps at 932px once the window reaches 1152px, so a locale whose ten items exceed that wraps at *every* desktop width and widening the window will not reveal the problem — check at 1280px, not 1920px. Current footprints: `zh-CN` 581px, `ja` 777px, `fr` 815px, `en` 816px, `es` 831px, `uk` 857px.
- When adding or retranslating a `nav.*` label, measure the menu afterwards: these values are layout-constrained. If another surface needs the same words, give it its own key rather than reusing the `nav.*` one (see `footer.code_map`).
- Confirm `map.html` with no URL state opens on `SeLe4n.Kernel.API`, the URL stays clean until the first selection, and Reset returns to the same view.
- Confirm the imports lane of `SeLe4n.Kernel.API` shows subsystem group nodes (`SeLe4n.Kernel.IPC`, `SeLe4n.Kernel.Architecture`, …) instead of "+38 more imports"; clicking a group opens its members in place on a dotted guide rail without moving the scroll position, and clicking a member selects that module.
- Confirm the flow chart is drawn at full size at 1280, 1366, 1440 and 1920px (the SVG's rendered width equals its `width` attribute; a wider layout scrolls inside its frame) — this is the defect that reverted the first 0.30.0.
- Confirm the declaration sidebar sits beside the chart at 1440px and above and stays visible while the page scrolls, that the pinned sidebar fits a 1440×720 viewport, and that below 1440px it stacks under the chart.
- Confirm `Main`'s import of `SeLe4n.Testing.MainTraceHarness` renders in the external lane as "in-repo · outside production scope" and its import of `SeLe4n` as "in-repo · library root", not "external dependency".
- Confirm switching the locale re-labels the sidebar tabs, the chart's lane labels and both legends without a reload, groups the theorem count the locale's way (`10.929` in Spanish), and pluralises count labels ("1 file", "2 files"; four forms in Ukrainian).
- Confirm the scope toggle opens on **Lean + Rust**, that the section badge reads `production · Lean 4 + Rust`, and that switching to Rust and back changes the badge and the `scope=` parameter (absent at the default).
- Confirm the boundary band: select `SeLe4n.Platform.FFI` in the combined scope and check it shows one coral row, "Declared here · implemented in Rust", pointing *out* to `sele4n-hal::ffi` with the matched `ffi_*` names on the node; select `SeLe4n.Kernel.Capability.Operations` and check the teal row points *in* from `sele4n-sys::cspace`. In the Lean and Rust scopes neither band nor its legend entries appear.
- Confirm clicking a boundary node crosses into the other language: the chart switches to the Rust renderer, the sidebar switches to the four Rust tabs (Types, Functions, Impls/Mods, Tests) and opens on one that has items, and the URL names the Rust node.
- Confirm a Rust crate root quotes the snapshot's own counters (`data/map-data.json#rust.crates[]`: `items`, `unsafe`, `testUnsafe`) rather than any figure typed here. At the 0.36.41 snapshot `sele4n-abi` reads `17 files · 76 items · 4 unsafe sites (2 fn · 2 blocks · under item-level allow · +1 in test code)`, `sele4n-hal` reads `600 unsafe sites (182 fn · 6 impls · 412 blocks · … · +112 in test code)`, and `sele4n-types` reads `denies unsafe` — the crate lint never standing in for the counted sites, and production never mixed with test. Re-derive these from the snapshot after a sync.
- Confirm the crate dependency row states `loom` as `under cfg(loom)` and the HAL's `sele4n-types` / `sele4n-abi` as `test-only`, and that clicking a workspace member opens that crate's root.
- Confirm a leaf Rust module (`sele4n-hal::ffi`) shows its siblings under "Declared alongside, in sele4n-hal" with the edges drawn from the crate root, and that a module with children (`sele4n-abi`) shows those instead.
- Confirm public Rust items in the sidebar carry a `pub` chip that is not clipped, and that an item opens its source at the right line.
- At a phone width (390px) confirm the scope toggle spans the toolbar with three tappable options of at least 2.6rem, and that neither chart scrolls the page sideways.
- Confirm the compact toolbar is rendered before the interior declaration panel and contains only current module context search and reset, with compact-density toolbar semantics.
- Confirm map context-search keyboard navigation (Arrow/Home/End) and keyboard traversal still function.
- Confirm flow legend chips render in the flowchart upper-right corner (not as detached panels) and remain visible while panning/scrolling the chart.
- Confirm reset clears any search validity errors and preserves a minimal toolbar footprint across desktop/mobile breakpoints.
- Confirm the declaration sidebar's three tabs (Objects, Contexts/Inits, Extensions) carry counts, that Arrow/Home/End move between them, that the active tab's kind selector defaults to `All (N)` and can switch kinds, and that declarations deep-link to source lines.
- Confirm interior declaration chips and kind-select options are color-coded consistently by declaration kind (selector serves as key for chip colors).
- Confirm interior declaration ordering is case-insensitive alphabetical within each kind selection, including `All` aggregation.
- Confirm the `Filter declarations across all kinds…` search box accepts multi-character typing without dropping focus/caret after each keystroke.
- Confirm selecting a different module node in the flow chart updates the sidebar to the newly selected module while keeping the active tab.
- Confirm typing a module name in the context search, pressing Enter, then immediately clicking a declaration in the sidebar enters declaration context on the first click.
- Confirm modules-array payload compatibility by testing both string and object module entries, including branch-wrapper payloads where top-level `main` metadata must not become a module node.
- Confirm legacy symbol compatibility with snapshots that use `symbols.by_kind` and/or `constant` declaration keys.
- Confirm the map status line names the snapshot's commit after load, and reads as an error only when `data/map-data.json` fails to load.
- Confirm that clicking any declaration in the interior panel switches the flowchart to declaration context, showing the declaration as a center node with calls (left) and callers (right).
- Confirm that declarations with zero relationships display a centered node with an informative "No internal call relationships detected" hint text below the node.
- Confirm the declaration context breadcrumb displays "ModuleName › DeclarationName" using a semantic `<nav>` element with `aria-label="Declaration breadcrumb"`, and clicking the module name returns to module context.
- Confirm the context search bar shows `Module.Declaration` in dot-append format in declaration context and the label reads "Context search — declaration"; in module context, it shows only the module name with label "Context search — module". Confirm the Reset button returns to module context from declaration context.
- Confirm the `flowchart-wrap` container `aria-label` updates to "Declaration call graph for [name]" in declaration context and "Dependency and proof flow chart" in module context.
- Confirm the center (selected) declaration node is keyboard-focusable (tabindex="0") so keyboard users can navigate to it.
- Confirm declaration flowchart scroll position is preserved when opening a lane group, drawing the next page, or filtering.
- Confirm that navigable declaration nodes in the declaration flowchart (those with forward or reverse call-graph entries) can be clicked to chain into further declaration contexts.
- Confirm the `decl` URL parameter is set when entering declaration context and cleared when returning to module context.
- Confirm that all declarations in the interior panel display a clickable name button for uniform declaration-context navigation.
- Confirm that a declaration with more than 12 calls or callers shows grouped lanes (by module, or by subsystem past 12 modules) with the selected declaration's own module first, and that the lane label carries the lane's size.
- Open `?module=SeLe4n.Model.State&decl=SystemState`: open a caller subsystem, a module inside it and its pages; confirm "+N more" draws 20 at a time, the lane stops at its budget with a "not drawn" note, and the page never freezes.
- Type in the breadcrumb filter: both lanes narrow, the labels read `matched / total`, the caret stays in the field, and Escape clears it.
- Confirm that the declaration lane state (open groups, filter) resets when navigating to a new declaration or returning to module context.
- Confirm the currently selected declaration is visually highlighted in the interior menu with an accent-colored border and background.
- Confirm the "Selected declaration" lane label is always visible in declaration context (even when no calls/callers exist).
- Confirm interior menu items show a visible hover state (kind-color-tinted border and background) on mouse hover.
- Confirm interior menu item kind labels (e.g., "theorem", "def") are right-aligned and do not wrap to the next line.
- Confirm interior menu declaration chips have symmetric left/right padding so kind labels remain visually aligned to the right edge.
- Confirm interior menu declaration buttons show a visible focus outline when navigated via keyboard (Tab key).
- Confirm interior menu items have adequate touch target size on mobile (~390px width) — items should be at least 2.2rem tall.
- Confirm the interior menu grid does not cause horizontal overflow on narrow viewports (< 420px).
- Confirm the breadcrumb module-return button has adequate touch target size on mobile.
- Confirm interior menu items without a resolvable source path display the declaration name as plain text (not a broken link).
- Confirm the interior menu items list scrolls smoothly with a thin scrollbar when the list exceeds the container height.
- Confirm that typing a dot-appended query like `Module.Name.declarationName` in the search bar navigates to the declaration context for that declaration within the specified module.
- Confirm that partial dot-appended queries (e.g., `Module.Name.api`) show declaration suggestions in the dropdown with distinct italic styling and a left border accent.
- Confirm that selecting a declaration suggestion via keyboard (Enter) or mouse click navigates to declaration context and displays the search feedback "Declaration: name in Module".
- Confirm that the search bar correctly falls back to declaration search when no module match is found, with an appropriate error message when no declaration match exists either.

### Simulator (`run.html`)

- Confirm `run.html` loads from a static server, shows the source badge (e.g. "hand-written scenarios · names grounded in seLe4n 0.37.19"), the "Every link opens the kernel at commit …" line linking to that tree, and the fixture note when `source` is not `"kernel"`.
- Confirm in DevTools' Network panel that the page requests `data/execution-traces.json` and no GitHub URL, and that the console reports no CSP violation.
- Confirm the scenario bar: the selector switches scenarios, and the summary and "Demonstrates" chips follow; a chip scrolls to its card in the guarantees band.
- Confirm the transport bar: play auto-advances and stops at the last step; prev/next and the scrubber seek correctly; the step counter and caption update.
- Confirm keyboard transport works off-input: `Space` play/pause, `←`/`→` (and `h`/`l`) step, `Home`/`End` jump to first/last.
- Confirm each scene draws the kernel's own structure: the kernel path shows x0/x1/x7 with the `MessageInfo` bit fields, the CPtr walked through guard and radix bits to its slot, and the six gates; the IPC scene puts each blocked thread on its object's queue with a wait edge; the scheduler scene shows one box per core with priority buckets and the next pick marked; touched objects are highlighted and a delivered message's path draws itself in.
- Confirm the scene tabs: Scheduler always, the others only for scenarios carrying their state; arrow keys, `Home` and `End` move between tabs. In `capability-derivation`, the revoke removes the derived capabilities and keeps the revoked one; in `untyped-retype`, the oversized retype is drawn as a jagged overrun, the first reset is refused and the region is reclaimed only after the revoke; in `information-flow`, the denied flow is red and the declassification adds an audit-log row without touching the policy curves; in `vspace-wx`, the W+X request is a refused row and the unmap shoots the TLB entry down.
- Confirm the inspector on a refused step (e.g. `capability-gate` step 1): the outcome badge reads "refused · invalidCapability"; the kernel path shows the syscall, its required right, a ✕ on the refusing stage with the `KernelError` it returns, and "not reached" on every later stage; "Why it's safe" opens with the failure-atomicity note; "State changes" says "None". On a successful step, confirm the diff rows, the guarantees with their first theorem and the preserved invariants with their first preservation theorem; confirm clicking an object on the stage shows its field table.
- Confirm every source link opens `github.com/swva-technologies/seLe4n/blob/<40-hex commit>/<path>#L<line>` on the declaration it names, and that a Source entry's module link opens that module on `map.html` (no map link for `SeLe4n.Testing.*` modules).
- Confirm the Security guarantees band: the scenario's own properties come first, the cards the step names are highlighted, caveats appear under "Scope", and the summary line changes for a refused step, a step with guarantees, the boot step and a bookkeeping step.
- Confirm the Kernel invariants disclosure: entries grouped by subsystem with predicate, preserved-by and (where present) a runtime check labelled "test harness, not a proof"; entries the step preserves are marked; following an `#invariant-…` link opens the disclosure.
- Confirm the steps log mirrors the `[TAG]` steps with each refused step's error, highlights the active line, and that clicking a line seeks to that step.
- Confirm the sandbox toggle reveals the clearly-labeled "Unverified preview" panel, offers only the perturbations that apply to the current state, and opens the invariant catalogue; each perturbation flips the invariant it names to violated with the reason; "Reset to trace" restores the replayed state; and stepping clears any perturbation.
- Confirm deep links work: `run.html?scenario=<id>&step=<n>&scene=<scene>&object=<id>&sandbox=1` restores the corresponding view.
- At every width, confirm the scene is drawn at 1:1 (at 1440px the stage fits without scrolling); at ~390px it scrolls sideways inside the stage rather than shrinking, with no sideways scroll on the page itself.
- Confirm `prefers-reduced-motion` disables the highlight pulses and the message-path animation (states snap instead of animating).
- Verify desktop and ~390px mobile rendering in both light and dark themes; confirm the theme toggle behaves as on the other pages.

### Code map smoke probe (Playwright, run by CI)

`scripts/map-smoke.mjs` opens `map.html` in headless Chromium and asserts the
layout and behaviour guarantees the documentation makes: the workspace opens
on `SeLe4n.Kernel.API`, over-budget lanes are grouped and open in place, a
sidebar declaration click enters declaration context right after a search,
Reset returns to the default view; the flow chart is drawn at 1:1 at 1200,
1280, 1366, 1440, 1536 and 1920px; the sidebar sits beside the chart from
1440px and stacks below it under that; the pinned sidebar fits a 1440×720
viewport; no width scrolls sideways; the console stays clean in both themes,
at a tablet and a phone width, and through a Spanish deep link whose theorem
count is grouped `10.929`; with the locale JSON held back until after the
snapshot has painted, the chart's lane labels and legend must still come out
in Spanish, which is the first-load repaint. Since 0.31.0 it also drives the
scope toggle end to end: the boundary band appears in the combined scope and
vanishes in the single-language ones, a boundary node crosses into the other
language, the Rust chart holds the same 1:1 guarantee at every width and on a
phone, the Rust sidebar opens on a group that has items and clips nothing, a
leaf module browses its crate through its siblings, a Rust deep link
reconstructs scope and node from the URL alone, and a
dispatched `sele4n:locale-changed`. Since 0.32.0 it also measures the two list
widgets that sit inside the workspace's card, where a rule written for a card's
prose list would otherwise reach them: every `pub` chip is read through
`getComputedStyle(el, '::before')` and must be in flow, sized by its own text
and clear of the declaration's name (an overflow check cannot see generated
content, which is how a chip painted across the row's corner survived a
release), and the open search listbox's rows must carry no marker and keep
their own inset. It also opens `SystemState`, the densest declaration in the
kernel (18,880 callers at seLe4n 0.37.19): the closed lanes must state their size and draw a
summary, opening a caller subsystem, a module and every page there is must
stay inside `DECL_LANE_NODE_BUDGET` (read from `map.js`) and end in a "not
drawn" note, no task may run 1.5 s or longer, and the lane filter must keep
focus across its redraws, report what matched, and clear on Escape.

Since 0.35.0 every pass also records `layout-shift` entries and
`securitypolicyviolation` events from before the first script runs. First
paint must settle with a cumulative layout shift under 0.02 in English at
1440px and 390px (the stats strip is a content-independent grid and the status
line reserves its height, so nothing moves when the snapshot lands; it was
0.414 and 0.150) and under 0.1 in a translated locale, where the strings
arriving are the remainder. No policy violation may be reported. The failure
states are driven by intercepting the page's own requests: a missing snapshot,
one that is not JSON, an empty object and a truncated body must each leave the
status line saying the load failed, with no uncaught error; a missing call
graph must leave the declaration view saying so rather than claiming there are
no calls. In light theme the lane labels and the sidebar's kind labels are
sampled and must reach 4.5:1 against what is behind them; under
`forced-colors: active` the chosen scope, the open sidebar tab and the current
page must still differ from their neighbours.

```bash
# from the repository root
npm install --no-save playwright-core        # test-time only; node_modules/ is ignored
python3 -m http.server 4173 --bind 127.0.0.1 &
node scripts/map-smoke.mjs                    # PLAYWRIGHT_CHROMIUM=<path> or MAP_SMOKE_CHANNEL=chrome to pick the browser
```

### Landing page smoke probe (`scripts/index-smoke.mjs`)

The landing page states roughly a hundred figures and since 0.32.0 every one
of them is a `data-live` span stamped from `data/site-data.json`. The unit
tests prove the stamping is right in the file; this proves it is right on the
screen. At 1920, 1440, 1024 and 390px it asserts that every live span renders
exactly what the snapshot holds — a mismatch means hydration rewrites a number
in front of the reader — that no figure label is clipped now that the
architecture diagram's labels carry nested spans, that no width scrolls
sideways, that every card grid has even columns with no card past the viewport
(the page's `overflow-x: hidden` clips a too-wide card instead of scrolling,
so the sideways check alone cannot see it), and that the console stays clean. It then holds the Spanish locale
back until after the snapshot has painted, because `data-i18n-html` replaces an
element's innerHTML wholesale and that is exactly how a translator's stale copy
of a figure once survived a refresh; and it checks in light theme that every
`#L` anchor on the page matches `sourceAnchors`, so a hand-written line number
cannot creep back in.

Since 0.35.0 it also serves the page a poisoned locale: `data-i18n-html`
values carrying an `<img onerror>`, an `<svg onload>`, a `<script>`, a
`javascript:` link in several spellings, a protocol-relative link, an
`<iframe srcdoc>`, namespace-confusion payloads (`<math><mtext><table><mglyph>
<style>`, a `<noscript>` and a nested-`<form>` variant), a `<template>` and a
`<base>`. No payload may run, only allowlisted HTML elements and attributes
may reach the document, the one link that survives is the same-origin one,
hardened, and the page must report no policy violation — the sanitizer stops
it, not the policy. A second check assigns a string to
`innerHTML` from the page and expects the browser to throw, which is what
`require-trusted-types-for 'script'` being enforced looks like. First-paint
layout shift is recorded as on the code map.

Every request the landing page makes is same-origin: the kernel logo is
self-hosted under `assets/images/` (WebP, resized from upstream's 1024px PNGs)
and the page's CSP names no other origin, so the probe treats any failed
request or console error as a real one.

```bash
python3 -m http.server 4174 --bind 127.0.0.1 &
INDEX_SMOKE_BASE=http://127.0.0.1:4174 node scripts/index-smoke.mjs
```

`.github/workflows/ci.yml` runs the unit tests, the validators, the syntax
checks and the three probes (with the runner's Chrome) on every push and pull
request. A layout guarantee added to the docs gets a probe assertion.

### Simulator smoke probe (`scripts/run-smoke.mjs`)

Renders `run.html` in headless Chromium and walks every scene of every step of
every scenario at 1440px dark: each drawn at 1:1 (the SVG's rendered width
equals its `width`), none wider than the stage, and no `<text>` whose box runs
past the SVG's edge. Then, at 1280px light: an arrow key moves to the next scene
tab and focuses it, the URL carries the scene, a click opens an object in the
inspector, the first offered sandbox perturbation breaks an invariant (and the
catalogue opens to show it), and reset clears it. At 390px: no sideways page
scroll, the scene still at 1:1 and scrolling inside its shell, tappable tabs.
In Spanish: the tabs, legend and scene labels are translated. Every pass
requires a clean console and no request leaving the origin.

Since 0.35.0: first paint is held to a cumulative layout shift under 0.02 at
1440px and 390px (0.086 and 0.331 before the page reserved the height of what
the trace fills in) and under 0.1 in a translated locale, with no policy
violation reported. The failure states are driven through the page's own
request: a missing trace document, one that is not JSON, an empty object,
another schema version, and a refused step that nevertheless changes state must
each leave the load-failed message and no uncaught error — the last is the
adoption gate refusing the whole document. Keyboard focus must survive a
re-render: Enter on a step chip in the log moves to that step and focus stays
on its chip, Tab then reaches the next chip, Enter on an object in the scene
selects it and stays on it, clearing the selection returns focus to the
object, and a step taken from inside the guarantees band leaves focus there.
Before this, each of those dropped focus to `<body>`. Under
`forced-colors: active` the current step, the open scene tab, the chosen view
and the current page must still differ from their neighbours.

```bash
python3 -m http.server 4175 --bind 127.0.0.1 &
RUN_SMOKE_BASE=http://127.0.0.1:4175 node scripts/run-smoke.mjs   # PLAYWRIGHT_CHROMIUM or RUN_SMOKE_CHANNEL picks the browser
```

### Cross-browser nav stability probe (optional, Playwright)

If Playwright browsers are available in your environment, run a smoke probe that clicks a hash nav link and samples active nav state over time (requires Python Playwright package and browser binaries).

```bash
# serve the repository root
python3 -m http.server 4173 --bind 0.0.0.0

# in another shell, use Playwright (chromium/firefox/webkit)
python3 scripts/nav-stability-smoke.py
```

Expected: for each tested nav hash (`/#features`, `/#security`, `/#verification`, `/#getting-started`), the selected link remains active through the full sample window **and** the corresponding section remains in-focus under the fixed header offset window, with no unexpected active-link transitions after initial settle. The probe also injects a synthetic asynchronous layout shift while `/#verification` is active; `aria-current` must remain stable and the target section must stay aligned under the fixed header window. Finally, a rapid alternating-click stress sequence must converge to the final clicked link with stable `aria-current` and stable in-focus alignment after settle, and each sample must show the currently active link's own section aligned within the fixed-header focus window.
