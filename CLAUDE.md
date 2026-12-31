# CLAUDE.md — seLe4n Website Project Guidance

## Project Overview

This repository is the static website for **seLe4n**, a formally verified microkernel written in Lean 4. It consists of three pages and a data pipeline:

- `index.html` — Marketing/overview landing page
- `map.html` — Interactive codebase map with dependency graph, theorem coupling, and declaration explorer
- `run.html` — Simulator: hand-written scenarios replayed step by step, every kernel decision recomputed and every cited name grounded in the kernel source
- `data/*.json` — Bundled snapshots consumed by the browser runtime
- `scripts/*.mjs` — Node.js tooling to regenerate and validate those snapshots

**Upstream kernel repository:** `swva-technologies/seLe4n` (moved from `hatter6822/seLe4n` in December 2026; GitHub redirects the old path, but every link, the sync's clone URL and `sourceRepo` name the new one). `hatter6822/hatter6822.github.io` is this site's own repository.

**Stack:** Pure HTML5 + CSS3 + Vanilla JavaScript ES6+ (no frameworks, no bundler). Node.js for offline tooling only.

**Website version:** `0.39.5`
**Lean toolchain target:** `4.28.0`

## Build and Validation Commands

### Required before every commit

`bash scripts/check.sh` runs all of the below (tests found by glob, so a new
`*.test.mjs` is covered the day it lands); CI and the sync workflow run the
same script.

```bash
# Parser and validation tests (all must pass, zero warnings)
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
node scripts/lib/static-values.test.mjs
node scripts/lib/source-anchors.test.mjs
node scripts/lib/i18n-locales.test.mjs
node scripts/lib/i18n-runtime.test.mjs
node scripts/lib/csp-html.test.mjs
node scripts/lib/theme-contrast.test.mjs
node scripts/lib/workflows.test.mjs

# Bundled data integrity
node scripts/validate-data.mjs
node scripts/validate-traces.mjs

# JavaScript syntax checks
node --check assets/js/map.js
node --check assets/js/run.js
node --check assets/js/run-scenes.js
node --check assets/js/trace-engine.js
node --check assets/js/header-nav.js
node --check assets/js/site.js
node --check assets/js/i18n.js
node --check assets/js/theme-init.js
```

### Data refresh (when upstream seLe4n repo changes)

```bash
node scripts/sync-upstream.mjs         # one clone → site-data + map-data + traces
node scripts/apply-static-values.mjs   # stamp index.html + locales/*.json from site-data.json
```

## Validation Tiers

| Tier | Scope | When to run |
|------|-------|-------------|
| 0 | JS syntax checks (`node --check`) | Every commit |
| 1 | Unit tests (`scripts/lib/*.test.mjs`) | Every commit |
| 2 | Data validation (`scripts/validate-data.mjs`) | Every commit, after data changes |
| 3 | Manual browser verification (desktop + mobile) | UI/layout changes |
| 4 | Playwright probes: `scripts/map-smoke.mjs` (code map layout and behaviour in headless Chromium), `scripts/index-smoke.mjs` (landing page: every stamped figure survives hydration, no label clipped, card grids even and inside the viewport, deep links match the resolved inventory), `scripts/run-smoke.mjs` (simulator: every scene of every step at 1:1 with nothing past its edge, tabs, sandbox, phone, a translated locale, focus kept across re-renders, the inspector following the before/after toggle, failure states, first-paint layout shift, forced colours) — CI runs all three on every push, and `index-smoke.mjs` also serves a poisoned locale string and checks Trusted Types is enforced — and `scripts/nav-stability-smoke.py` (navigation) | Map layout, landing-page figures, simulator scenes, navigation or scroll behaviour changes |

Run at least Tiers 0-2 before any commit. Tier 3 for front-end changes. Tier 4 when touching navigation, scroll behaviour, the code map's layout, the simulator's scenes, or any published figure.

## Large File Handling

Several files exceed 500 lines:

| File | Lines | Notes |
|------|-------|-------|
| `assets/js/map.js` | ~6,800 | Largest runtime; read in chunks of ≤500 lines |
| `scripts/lib/map-runtime.test.mjs` | ~3,390 | Map runtime tests |
| `assets/css/style.css` | ~2,060 | Global design system |
| `assets/js/trace-engine.js` | ~1,480 | Shared trace engine (fold, kernel decisions, invariant mirrors) |
| `assets/js/run-scenes.js` | ~1,370 | Simulator scenes (seven SVG scenes and their text alternatives; decides nothing) |
| `assets/js/run.js` | ~1,360 | Simulator controller (transport, inspector, guarantees, sandbox, URL state) |
| `assets/css/run.css` | ~640 | Simulator styles (scene primitives per scene) |
| `assets/css/map.css` | ~1,160 | Map-specific styles (hero, workspace, scope toggle, chart, sidebar) |
| `assets/js/header-nav.js` | ~749 | Shared navigation controller |
| `scripts/lib/rust-analysis.mjs` | ~1,660 | Rust crate inventory scanner, TOML reader |
| `scripts/lib/rust-analysis.test.mjs` | ~1,390 | Rust scanner tests |
| `assets/js/site.js` | ~260 | Landing page runtime (renders the bundled snapshot; derives nothing) |

**Rules:**
- Never read an entire large file in one operation. Use offset/limit (≤500 lines per read).
- Use the Edit tool for modifications to existing files, never Write.
- Keep edits surgical — one logical change per Edit call.

## Key Architectural Conventions

### Runtime data strategy (bundle-only)

Every page renders its bundled `data/*.json` and nothing else, and every
page pins `connect-src 'self'`. There is no live refresh and no
`localStorage` data cache anywhere. Each page once had one, and each time it
became a second pipeline that disagreed with the first (see below for the
landing page, the code map and the simulator in turn). The weekly sync
workflow keeps the bundles current instead.

The landing page's statistics come from `data/site-data.json` alone, which
`scripts/sync-upstream.mjs` projects offline from the kernel's canonical
`docs/codebase_map.json`; `index.html` ships with those same values stamped
into the markup, so a failed fetch degrades to the correct numbers.

**`map.html` renders `data/map-data.json` and nothing else** — plus
`data/map-callgraph.json`, the declaration call graph split from it in the same
run, fetched the first time a declaration is shown (at boot when the URL
carries `decl=`) and refused unless its `commitSha` is the snapshot's. Until it
lands the declaration view says it is loading rather than claiming the
declaration has no calls. Boot is one same-origin fetch, `normalizeMapData()`,
a yield, render; a failed fetch shows
`map.status_load_failed` in the status line, and success shows
`map.status_ready_integrated` with the snapshot's commit. Through 0.32.0 the page
also refreshed live on every boot, focus and reconnect: it downloaded the
10 MB upstream artifact (which carries no import edges), replaced the bundled
graph with it — Import Edges 1,139 → 0, from an older commit — and then fetched
every Lean file to regex the edges back, silently dropping failures. That was a
second data pipeline, which the next section forbids; the weekly
`.github/workflows/sync-sele4n-data.yml` keeps the bundle current through the
one pipeline instead. There is no `localStorage` copy of the snapshot (it never
fit the quota) and no refresh loop; `purgeLegacyStorage()` removes the retired
keys from returning visitors. `connect-src` is `'self'` on every page, and
`csp-html.test.mjs` pins it; `map-runtime.test.mjs` pins that `map.js` fetches
only named `data/*.json` endpoints, and `map-smoke.mjs` fails on any request
that leaves the origin.

### One pipeline, one revision

`scripts/sync-upstream.mjs` is the only thing that fetches upstream. It clones
seLe4n once and writes all four `data/*.json` snapshots from that single
checkout, plus two files the kernel CI published at that same commit: the
codebase map and the image report.

- **The codebase map comes from the kernel CI**, not the checkout: artifact
  `codebase-map` (`codebase_map.json`) of a completed `push` or
  `workflow_dispatch` run of `lean_action_ci.yml` at exactly the commit, whose
  Tier 0 job (`KERNEL_MAP_JOB`) passed. Commits from before the kernel stopped
  committing `docs/codebase_map.json` carry it in their tree, and there the
  tree is read and the download skipped (`codebaseMapSource`), so a pinned
  sync of history still works. The site never generates the map: that would
  run kernel code against a checkout the sync treats as hostile.
- **The map is held to the checkout, with no recovery.** Its `source_digest`
  must equal the digest the sync computes over the checkout's Lean sources,
  and an artifact map must also name the checkout's commit
  (`repository.head.commit_sha`; a committed map cannot name the commit that
  contains it, so a tree map is held to the digest alone). A mismatch fails
  the sync naming both commits (`codebaseMapProvenanceIssues`). There is no
  generation-commit recovery any more; never add one back.
- **One reader for both artifacts.** `fetchCiArtifactEntry()` is the
  run → job → artifact → zip → entry path, over `findCiArtifact()`, the run →
  job → artifact choice made from the API's listings alone; the choices are
  pure functions in `scripts/lib/kernel-ci.mjs` (`ciRunCandidates`,
  `ciJobSucceeded`, `liveArtifact`, `artifactEntry`), tested on fixtures. Do
  not copy it for a third artifact; call it.
- **A snapshot is a commit with both artifacts.** A commit is a candidate
  only when the map (tree or `codebase-map` artifact) **and** the image report
  (`rpi5-kernel-image` artifact of a passing image job) can both be read at
  exactly that commit. `snapshotAt()` reads and verifies the two together, at
  the tip and in the walk alike, and hands the report on to
  `buildKernelSize()`, so the commit that was checked is the commit that is
  quoted; `firstSnapshotCommit(history, has)` in `kernel-ci.mjs` is the pure
  choice. The kernel CI cancels a run on `main` that a newer merge overtakes,
  and Tier 0 finishes long before the image job, so a head with the map and
  no image report is common: asking about the map alone stopped the walk on
  such a commit and failed the sync while an older commit had both.
- **Unpinned, an older revision is said out loud.** When `main`'s head is not
  a snapshot, the sync walks back along first-parent history, at most
  `WALK_BACK_COMMITS` (20), to the newest commit that is, warns naming it and
  what each commit it passed over lacked ("map", "image report" or both), and
  records it as `commitSha`. A pinned `SELE4N_REF` takes no walk, and fails
  naming the half its commit lacks.

Three separate sync scripts preceded it and drifted: `site-data.json` was
generated at one commit and `map-data.json` at another, and each re-derived the
same quantities by its own method, so the landing page and the code map quoted
different module and theorem counts for the same kernel. Both snapshots now
record the same `commitSha` and `sourceDigest`, and `validateCrossFile` fails
the build when they disagree — including when the module or theorem totals
diverge. Do not add a second fetcher.

### Landing-page metrics are canonical or absent

`docs/codebase_map.json` is the source of truth for every published statistic —
the kernel generates it, and seLe4n's own README table is rendered from its
`readme_sync` block.

- A metric may fall back to another key **of the same artifact**; it may never
  fall back to a source outside it. A README parse, a `GET /languages` byte
  estimate and a `modules × 2` build-job count all shipped as facts this way.
- A missing key aborts the sync (`canonicalMetricsIssues`). Publishing a partial
  projection is how the page drifted in the first place.
- Scope is **production Lean**: the artifact's production set (everything
  outside `tests/`) **minus the in-tree testing framework** `SeLe4n/Testing/`,
  so the headline figures describe one corpus. `modules` and `theorems` are
  counted over that inventory; `lines` is the artifact's `production_loc` minus
  the framework files' physical lines, measured on the digest-verified sources
  (the same count reproduces `production_loc` exactly, and
  `canonicalCrossChecks` says so if it ever stops). Recorded as `metricsScope`
  and pinned by `validate-data.mjs`, which also rejects any map module under
  `tests/` or `SeLe4n/Testing/`. The scope lives in one place,
  `scripts/lib/canonical-map.mjs` (`isProductionModule`). The kernel's own
  README table is rendered from the same artifact at its wider scope, so its
  totals run above the landing page's. A one-line disclosure under the hero
  stats (`hero.scope_note`) said so until it was taken out of the hero in
  September 2026; restore it from that history rather than rewording it.
- `SELE4N_REF=<40-hex commit> node scripts/sync-upstream.mjs` regenerates the
  snapshots at a pinned upstream revision, so a data change can be reviewed
  against one known commit. The snapshot still records `sourceRef: main`. A
  pinned run regenerates at that revision or not at all: that commit's
  codebase map, from its tree or its CI artifact, or a failure.
- `lines` is published only while a physical count over the artifact's own
  production files reproduces `production_loc` (`productionLocReproduction`);
  otherwise the subtraction would mix two counting methods and the sync
  refuses to publish rather than quote a wrong figure.
- Theorem counts come from the artifact's comment-aware `modules[].declarations`
  inventory, **not** from `readme_sync.proved_theorem_lemma_decls`. That field is
  a bare per-line regex: on the current artifact it counts 78 prose lines inside
  doc comments and misses 15 `protected`/`noncomputable` declarations. See the
  reconciliation at the top of `scripts/lib/canonical-map.mjs`.
- **The version is the one exception**, and deliberately: the artifact carries
  no version outside its README-mirroring `readme_sync` block, so taking it
  from there published a mirror of a mirror. `lakefile.toml` is where the
  project *declares* its version — `readme_sync.version`, the README badge and
  `rust/Cargo.toml` are all copies of it, and Cargo.toml says so in a comment.
  `readProjectVersion()` reads the declaration from the same pinned checkout,
  and `canonicalCrossChecks` reports any disagreement with the artifact rather
  than letting a stale artifact pass silently.
- Four figures are counted off the **digest-verified Lean sources**, because the
  artifact records declarations but not what this needs from them. Each one was
  hand-written until 0.32.0 and each one was wrong:

  | Metric | Read from | Was | Is |
  |--------|-----------|-----|-----|
  | `operations` | constructors of `inductive OperationId` | 30 | 35 |
  | `externs` | `@[extern …]` declarations across production Lean | 17 | 73 |
  | `enforcementOps` | the length `enforcementBoundaryExtended_count` proves | 38 | 44 |
  | `enforcementOpsPerCore` | the length `enforcementBoundaryPerCore_count` proves | — | 59 |

  The enforcement figures come off a machine-checked statement, which is as
  close to the truth as a published number gets — and upstream's own docstring
  asks for exactly that: "the entry count is **not** restated here … a number
  repeated in prose goes stale the first time an entry lands".
- **An operation is selected by its label, not numbered.** Since WS-SX SX7
  (kernel 0.37.33) x7 carries one of seL4-MCS's eleven syscalls and x1's
  invocation label selects the operation, so `OperationId.toNat` is internal.
  `invocationLabels` records `OperationId.label?` of every labelled operation,
  ascending (`syscallInvocationLabels`; the IPC operations and the yield take
  none), and `static-values.test.mjs` holds the API table to it: one
  `<code data-op>` entry per operation (`operations` of them) and every label
  once as `(label N)`. It once held the table to `OperationId.toNat`, and before
  that to `0 … operations-1`, which broke when retired numbers left gaps. The
  sync fails if a constructor has no `label?` arm or two share a label.
- `niSteps` is published **only while the claim it supports is still true**. The
  page says every kernel step has its own non-interference proof, so
  `nonInterferenceCoverage()` checks the correspondence rather than comparing
  totals: each constructor of `NonInterferenceStep` must have a
  `nonInterference_perCore_<step>` theorem (a `…High` constructor pairs with
  the base-named theorem). A constructor with no proof fails the sync and names
  it. `niCrossCore` counts the SMP half by the kernel's own naming convention.
- `subsystems` carries the architecture diagram's per-layer figures — `{key:
  {modules, theorems}}` over the same corpus and the same declaration inventory
  as the headline counts. The layers live in one place, `SITE_SUBSYSTEMS` in
  `scripts/lib/canonical-map.mjs`; the markup addresses them as
  `data-live="subsystem.<key>.modules"`. Ten of the twelve original labels had
  gone stale (IPC read 52 files against 66, information flow 801 theorems
  against 1,680). `validate-data.mjs` rejects a snapshot key the page does not
  name, reconciles every layer against `map-data`'s graph, and
  `static-values.test.mjs` rejects a page span the snapshot cannot fill — so a
  diagram label cannot go back to being hand-written. A figure that is a *sum*
  of two layers (`462 theorems across Object (218) and State (244)`) is an
  entry with `namespaces` (plural) rather than a literal: a hard-coded total
  beside two live components contradicts them the first time either moves.
- `sourceAnchors` records where each deep link's declaration is written
  (`path → label → line`). Sixteen of the page's thirty-seven `#L` anchors
  pointed at unrelated code by 0.31.0. The sync reads the committed surfaces to
  learn which links exist — adding a link to the page is enough — resolves each
  label in the checkout and records the line; `apply-static-values.mjs` stamps
  it on both surfaces. A label it cannot place is **reported, never guessed**:
  a declaration that left its file is an editorial call (the link may belong
  somewhere else entirely), so fix the path by hand and let the next sync
  resolve it. See `scripts/lib/source-anchors.mjs`. A lookup matches only when
  the identifier **ends** the declared name: a trailing `\b` is satisfied by
  the dot in `def Foo.bar`, so asking for `Foo` silently took that member's
  line instead of reporting the link. Comments are stripped first, line for
  line (`stripLeanComments` / `stripRustCommentsAndStrings`, both of which
  preserve line numbers): a declaration that moves away often leaves its name
  in a doc-comment example shaped exactly like a header, and stamping that
  line publishes a wrong anchor that looks resolved.
- **An anchored link names the commit its line belongs to**, recorded as
  `sourceAnchorRef` and written into the href in place of `main`. A line number
  against a branch is a line number on a moving target: the unpinned sync walks
  back from `main`'s head when that commit has no readable codebase map yet,
  and a line resolved there is not a line on `main`. Bare file and tree links still track `main` — only a link
  that carries a line carries a revision.
- **"All the operations have wrappers" is verified before it is published.**
  `operations` counts Lean `OperationId` constructors (the snapshot key was
  `syscalls` through website 0.39.4) and knows nothing about
  `sele4n-sys`, so on its own it would let a new Lean operation land before its
  wrapper and have the next sync silently upgrade the claim; the prose it
  replaced said "27 of 30", which is the proof these surfaces lag each other.
  `assertOperationWrapperCoverage()` folds case and separators (Lean
  `cspaceMint`, Rust `OperationId::CSpaceMint`) and fails the sync naming any
  operation the wrapper crate does not reference. Comments and string literals
  are stripped first: an operation named only in a doc comment or an error
  message is not a wrapper. This is a **gate on publishing
  a figure, not a figure**: the landing page still states nothing the Rust
  inventory derives.
- **The `unsafe` claim is about an operation, not a block.** `sele4n-abi`
  declares `raw_syscall` twice — one per target, only one of which compiles —
  and the call site is itself an `unsafe` block, so the scanner counts two
  `unsafe fn` and two blocks while the kernel has exactly one unsafe
  *operation*, the `svc #0` `asm!`. Upstream's own comment says as much. Saying
  "one unsafe block" contradicted the counters the code map ships from the same
  revision; say "operation".
- Never write a metric into `index.html` or a locale by hand. Every literal copy
  is stamped by `scripts/apply-static-values.mjs`; `static-values.test.mjs`
  fails when the committed tree drifts.

### The kernel's size is the image's, not the proof corpus's

The headline `lines` figure is production Lean: specification, invariants and
proofs. None of it is in the image the board boots, and quoting it as "the
kernel" was the confusion this section exists to prevent. The landing page
states the kernel's own size from `site-data.json#kernel`, beside the corpus
and never in place of it.

- **The image comes from the kernel CI's own report.** `kernel-image-report.json`
  (`scripts/kernel_image_report.py`, artifact `rpi5-kernel-image`, job
  `KERNEL_IMAGE_JOB` in `kernel-ci.mjs`) is read through the same
  `fetchCiArtifactEntry()` as the codebase map, from a run at **exactly the snapshot's commit**
  (the commit was chosen because it has one: see "A snapshot is a commit with
  both artifacts" above):
  a `push` or `workflow_dispatch` run, never `pull_request` (that builds a merge
  commit), and only when the image job itself passed (the artifact is uploaded
  `if: always()`, so its presence is no evidence). A commit with no such run
  is not a snapshot: the walk passes over it, and a pinned sync fails naming
  the image report; another revision's image is never quoted. The report's
  own `commit` must equal the snapshot's `commitSha` as well (the kernel
  writes it only when the archive's tree is that commit's).
  `kernelImageFacts` re-checks the report's totals against its section map
  before quoting any of them.
- **Compiled Lean is the report's reached declarations, counted here.** When
  the report carries `lean_compiled_source.declarations`
  (`{name, module, start_line, end_line, inlined}`), `compiledLeanLines` counts the
  union of their ranges over the digest-verified sources, comments and blanks
  out. An `inlined` declaration is one no reached IR declaration folds to: the
  compiler copied its body into reached code and the optimiser may have
  dropped the copy, so its lines are an upper bound, published apart
  (`leanInlinedLines`) and never in `leanLines` or `codeLines`. Until it does, `leanLines` is absent: markup that quotes it carries
  `data-live-when="kernel.lean-lines"` and its stand-in
  `data-live-unless="kernel.lean-lines"`, and `applyPresence` (and `site.js`)
  show exactly one. Never estimate the figure from the call graph.
- **Rust and assembly are the crates the kernel binary links.** `kernelCrates`
  follows the package declaring the `sele4n-kernel` bin target and its
  unconditional workspace dependencies; `kernelRustLines` sums their
  production `codeLines` (the library and the kernel binary, not another
  binary, the build script or test code). Assembly is the `.S`/`.s` under those
  crates' `src/`. No crate list is typed anywhere: a crate the snapshot links
  must have its `kernel.crate.<name>.lines` span (`static-values.test.mjs`).
- `withKernelTotals` derives `imageMiB`, `textMiB` and `codeLines` in one
  place; `kernelBlockErrors` (in `validate-data.mjs`) holds them to their parts.
- `SELE4N_KERNEL_IMAGE=skip` is for development where the artifact host is
  unreachable: it drops the image report from the snapshot test, omits the
  block, validation refuses the snapshot, and
  `workflows.test.mjs` fails any workflow that sets it.

### Locale files embed live metrics

`data-i18n-html` replaces the element's children wholesale with sanitized nodes, so each `locales/*.json` carries
its own copy of the `data-live` spans **and the numbers inside them**. They
silently drifted to `546` while `index.html` said `574`. Any change touching a
metric must run `apply-static-values.mjs`, and `index.html`, `data/` and
`locales/` must be committed together.

### Code map page structure (0.31.0)

`map.html` is **one section**, the production module workspace, and
`map-toolbar.test.mjs` asserts it is the only one. Through 0.30.0 it carried
two more — a Rust crate card grid and a repository file inventory — and both
are gone: the Rust codebase is navigated in the workspace itself, behind a
scope toggle. Production code is the subject in every scope.

#### Scope

- Three readings, chosen by the toolbar's radiogroup and carried in the URL as
  `scope=`: `lean` (Lean modules alone), `both` (the default — both languages
  with the boundary between them drawn) and `rust` (the Rust workspace alone).
  `SCOPES` and `DEFAULT_SCOPE` in `map.js` are the one place that says so, and
  the static markup must mark the same option active or the toggle flashes on
  boot — `map-toolbar.test.mjs` checks the two agree.
- Switching scope keeps the selected node when it survives the switch and falls
  back to that scope's own default when it does not. `DEFAULT_MODULE` is
  unchanged: every scope carrying Lean still opens on `SeLe4n.Kernel.API`.
- Node names come off the URL, so `sanitizeModuleName()` is a tight whitelist:
  `[A-Za-z0-9_.:-]` and nothing else. It had to widen for `::` and the hyphen a
  crate name may carry; never widen it further. Anything the runtime *builds*
  into a node name goes through `urlSafeNodeSegment()` first — the collision
  suffix for two Rust files with one name used to be `@` plus a slash-bearing
  path, which the whitelist rejects, so the node could be selected but not
  reloaded or shared.
- The enclosing-module lane on the Rust chart is a **chain**: root → … →
  parent → selected. Edging every ancestor straight to the centre said the
  crate root declares `sele4n-abi::args::cspace` when `args` does.
- Switching scope replaces a selection the new scope cannot show, and sets the
  replacement as `flowScrollTarget`. An empty target means "keep the scroll you
  had" on desktop, which left the fallback node off-screen after scrolling down
  a band and narrowing the scope.
- **A scope with no Lean offers no declarations to find.**
  `declarationSearchAvailable()` gates both `declarationSearchMatch()` and
  `declarationSearchMatches()`, so nothing unreachable is suggested or
  matched. The same applies to an exactly-typed **module**: `matchModule()`
  asks `nodeExists()`, not `state.moduleMap`. Three separate acceptance points
  had the scope-blind test, and each let the search control disagree with the
  chart. Refusing only the *selection* was not enough: every caller still
  overwrote the input, closed the suggestions and announced "Declaration: …",
  so the control claimed to show Lean content while the Rust chart stayed put.
  `selectDeclaration()` also reports whether it took the selection.
- A declaration only becomes the selection when `nodeExists()` accepts the
  module it resolves to — in `selectDeclaration()`, which the search field
  calls, as well as on the URL-restore path. `scope=rust` paired with a Lean
  declaration otherwise pulled the Lean module into the selection while the
  toggle and badge still read Rust. Both paths must use the scope-aware
  predicate; `state.moduleMap` is the Lean inventory whatever the scope.

#### The Lean chart

- The workspace opens on `SeLe4n.Kernel.API` whenever the URL carries no
  `module=`. `DEFAULT_MODULE` in `map.js` is the one place that says so;
  `defaultModuleName()` falls back to the first module only when the snapshot
  lacks the API module. A previous release opened on `Main` (the first
  module in name order); when a live tree rebuild dropped `Main.lean`, the
  chooser fell back to the top-scored module,
  `SeLe4n.Kernel.IPC.Invariant.Structural.EndpointQueueMembership`. Never
  reintroduce the score heuristic as a default, and keep `Main.lean` in the
  production scope (`isProductionModule`).
- A lane with more modules than the detail budget groups them by
  `moduleSubsystem()` (the parent namespace, capped at three segments) and opens
  each group in place. The budget cut ("+38 more imports") is kept only for
  expanded flow mode.
- **The chart is never drawn below 1:1.** `.flowchart-svg` is `width: auto;
  min-width: 100%` at every width, and `minimumFlowWidth()` returns 900 from
  900px up, so the layout is `max(900, column width)` and a wider layout
  scrolls inside `.flowchart-wrap`. Never put `width: 100%` back on the SVG
  and never raise the desktop minimum: a fixed 1180 beside the sidebar scaled
  the chart to 0.58–0.86 at every desktop width, which is what got 0.30.0
  reverted the first time. **The Rust chart reuses `computeFlowLayout()` and
  `createFlowSvg()` for exactly this reason** — never give it a layout of its
  own.
- The declaration sidebar sits beside the chart only from **90rem** (1440px),
  the narrowest viewport that leaves the chart a ~900px column beside a
  22.5rem sidebar (75rem left 738px). It is sticky there, and its list height
  is viewport-bound so the pinned sidebar fits a 720px-tall screen. Below
  90rem it stacks under the chart.
- **A proof pair is two module trees** (`proofSide()`): the first
  `Operations`/`Invariant` segment of a name decides its half, a pair needs
  both halves, and it is linked when an import path joins them either way.
  Hub files are import-only re-exports, so reading pairs off hub names alone
  published "8 pairs, 1 linked" for five pairs, all linked. `kind`/`base` are
  derived from the name and are not shipped in `moduleMeta`.
- Imports the graph does not contain are labelled by what they are: `SeLe4n`
  is "in-repo · library root", `SeLe4n.Testing.*` is "in-repo · outside
  production scope", everything else "external dependency".
- **A declaration lane is a bounded tree, never "show all".** `SystemState`
  has 18,880 callers (10,712 when this was measured); drawing them built a
  974,000px chart in one 3.4 s task.
  `buildDeclarationLane` draws ≤ 12 matches flat, then groups by module (≤ 12
  modules) or by subsystem, the selected declaration's own module hoisted
  first; a group opens onto pages of `DECL_LANE_PAGE`, and no lane draws more
  than `DECL_LANE_NODE_BUDGET` nodes — past it the lane says how many it left
  out. The breadcrumb filter narrows before grouping. A grouped lane shares
  one edge spine (`drawLaneSpine`). Never reintroduce an uncapped expansion;
  `map-smoke.mjs` reads the budget from `map.js` and holds the page to it.
- Caller lookups are memoized against the identity of the indexes they read
  (`callerRefsDeps`), and so is their sorted order
  (`declarationCallerRefsSorted`): `SystemState`'s callers were re-sorted on
  every open, page and filter. Replace an index object rather than mutating
  it in place, or the memo keeps answering for the old one.
- The call graph is indexed in slices (`buildCallGraphIndexesInSlices`,
  `CALL_GRAPH_SLICE_MS`) into fresh objects and swapped in at once by
  `commitCallGraph()`. Never index into the live objects: a half-built index
  answers "no callers" for everything it has not reached yet.
- The hero stats strip's geometry is content-independent (`--stat-cols`, four
  columns, two below 64rem; the status line reserves two lines). Never size it
  by its text, which arrives after first paint: it shifted the page by 0.41.
  `map-smoke.mjs` holds first-paint layout shift under 0.02.
- Re-selecting the current module must not repaint the declaration sidebar
  unless it shows another module: the search field's `change` fires on blur,
  and rebuilding the list under the pointer swallowed the click that caused it.

#### The Rust chart

- **A node is one production Rust source file**, addressed by the Rust module
  path that reaches it (`sele4n-abi::args::cspace`); a crate's library root is
  the bare crate name. A file records the `target` its module path is measured
  from, so a nested binary module (`src/bin/tool/helper.rs`, module path
  `helper`) hangs off that binary rather than off whichever library happens to
  exist alongside it. The parent index is keyed by **target and module path
  together**: two targets in one package can carry the same nested path
  (`src/args/cspace.rs` and `src/bin/tool/args/cspace.rs` both reach
  `args::cspace`), and a path-only index held one `args`. A target that is its own crate root — a binary, the
  build script — takes that target as a path segment
  (`sele4n-hal::bin::rw_lock_oracle`) and the node states which kind of target
  it is, so the segment is never read as a module of the library. Which target
  that is, Cargo says: `targetName` carries a declared target's manifest name
  (`[[bin]] name = "runner", path = "tool/entry.rs"` builds `runner`), because
  a nonconventional path has its identity written down nowhere else and
  `bin::tool_entry` addresses a target the manifest does not have — in the
  chart and in the shareable `module=` URL alike.
- **A file's address is the path it is declared under, not its pathname.**
  `modulePath` and `target` come from walking `mod` declarations out from each
  target root, breadth-first, first assignment winning (the shallower path, and
  at equal depth the earlier root — the library before its binaries). The two
  readings agree wherever Cargo's conventions are followed, and they agree
  across the whole current workspace; they part exactly where `#[path = "…"]`
  redirects a declaration. `#[path = "impl/foo.rs"] mod renamed;` compiles as
  `renamed`, so an `impl::foo` node names a module the crate does not have —
  and hangs it off a parent chain that does not exist either. A file nothing
  declares keeps the pathname derivation; it is listed, never drawn.
- **Neither test code nor unreachable files are nodes.** Production code is
  the map's subject, as the Lean scope leaves out `tests/` and
  `SeLe4n/Testing/`. A file no Cargo target reaches through `mod` declarations
  compiles into nothing; the scanner lists it (its text is real) and marks it
  `reachable: false`, and the graph leaves it out rather than presenting stale
  or generated source as part of the module tree. **Compilation reachability
  and export reachability are two sets** — everything exported is compiled,
  not everything compiled is exported (a file behind a private `mod`) — so
  `reachable` and `exported` are tracked apart and neither stands in for the
  other. Test-ness is a third: `role` reads the pathname and so calls
  `src/tests.rs` a module, while the common `#[cfg(test)] mod tests;` makes
  that file and everything it declares in turn test-only. `testOnly` is the
  flag that knows, and the graph excludes on it as well as on the role. The
  three conditions live in one predicate, `isProductionGraphFile` in
  `rust-analysis.mjs`; the runtime applies the same three and
  `map-runtime.test.mjs` holds the two to each other over the bundled
  snapshot, so `map-smoke.mjs` sizes its expectations from the predicate
  rather than from a number typed into it. The crate root's
  summary still names the crate's test surface, so nothing is hidden.
- Lanes: the module path that reaches the file (left), the modules it declares
  (right) and the crate's dependency context (below). A **leaf declares
  nothing**, so its right lane holds the modules its *parent* declares
  alongside it, with the edges drawn from that parent — never from the centre,
  which would assert a relation that does not exist.
- The sidebar's four Rust tabs are Types, Functions, Impls/Mods and Tests, the
  last holding every test item under a `test:` kind prefix. The remembered Rust
  group starts **unset** so a crate root, which declares only modules, does not
  open on an empty Types tab.
- A Rust kind is a keyword: `fn` reads `fn` in every locale. Only the "(test)"
  qualifier around it is prose.
- The sidebar's listing count and the snapshot's `productionItems` are two
  quantities — an `impl` block is listed but never counted. Keep them apart:
  the node summary quotes the snapshot's figure, the sidebar's stays inside the
  sidebar.

#### The Lean ↔ Rust boundary

- Two declarations are the same declaration when `toBridgeKey()` folds them to
  one key (snake case, `r#` stripped, anonymous names excluded). The Rust side
  contributes production items of a nameable kind that are **exported**, not
  merely `pub`: `impl` and `mod` are named after other things, and without the
  visibility filter `fn main` in a build script matches `Main.main`. `pub` is
  syntax; `exported` is reachability, and matching on syntax published
  boundary links for `sele4n-hal`'s `error_code::VM_FAULT` and
  `USER_EXCEPTION` — `pub` constants inside a private module, unreachable from
  outside the crate. The scanner emits `exported` on **every** item so its
  absence is a schema fact (a pre-flag snapshot, which falls back to
  visibility) rather than a value.
- **Direction comes from the Lean declaration's kind, not from the crate.** A
  Lean `opaque`/`axiom` has no Lean body, so a Rust `fn` of that name is its
  implementation and the kernel calls down (`implements`). Everything else is
  labelled as what it is: `invokes` (a user-space wrapper naming a Lean-
  implemented operation), `mirrors` (a HAL routine of the same name either side
  of the seam — not a call) and `shares` (a type or constant on both sides).
- **Each of the four relations gets its own band, its own colour and its own
  legend row.** `mirrors` was folded into `shared` and so was relabelled
  "definitions shared across the boundary", which is the opposite of what it
  means: two implementations of one contract, not one definition both sides
  hold.
- **Only `implements` and `invokes` are drawn with an arrowhead.**
  `BRIDGE_UNDIRECTED` is the one place that says so, and `drawFlowEdge()` omits
  `marker-end` for those relations. An arrow on a shared type asserts a call
  that does not happen.
- `RUST_CRATE_STRATUM` is the one editorial fact in the model, five entries
  restating what the crates' manifests say of themselves. It decides how a
  matched **function** is labelled, and a crate it does not name is "shared" —
  no direction rather than a guessed one. The one entry that decides
  existence is `runtime` (`sele4n-lean-runtime`, "the runtime Lean-compiled C
  links against"): it implements Lean's own primitives, so its names never
  denote kernel declarations. Never grow it into a heuristic over crate
  descriptions.
- **Only declarations code runs with cross the boundary, and only like with
  like.** `BRIDGE_LEAN_KINDS` leaves out theorems, lemmas, examples and
  instances (a proof has no runtime presence: `fn cspace_mint` matched 26
  lemmas), and `bridgeKindsAgree()` pairs a Rust type only with a Lean type
  and a value only with a value, reading a `def`/`abbrev`/`opaque` by Lean's
  case convention. `map-runtime.test.mjs` holds every bundled link to both.
- Both readings index the same edge objects (`byLean` and `byRust` hold the
  same records), so the Lean view and the Rust view of one edge cannot drift
  apart. An edge **names** the declarations behind it rather than counting
  them: the names are the evidence.
- The band is what the combined scope adds. `bridgeBandsFor()` returns nothing
  in `lean` and `rust` scope, and the legend loses its boundary entries with
  it.

#### Chrome, localisation and data retention

- Generated labels are painted with `t()` at render time, and the first
  locale load dispatches no `sele4n:locale-changed` event. `setupLocaleReady()`
  registers on `sele4nI18n.onReady()` before anything paints, and the callback
  repaints once, only if a lookup fell back before the locale
  arrived (`paintedBeforeLocale`, set by `t()` itself). A non-English locale
  that landed after the bundled snapshot otherwise left every generated label
  in English; the probe holds the locale back to prove the repaint.
- **Every visible label in every chart goes through `t()`** — lane labels,
  budget-node affordances, the boundary band's rows, both legends. Each is
  looked up **once** and used for both the node's measurement and its painting:
  a translated label measured at its English width wraps wrongly. Node tooltips
  and the SVG `aria-label` summaries are still English; that is a known
  pre-existing surface, not a licence to add more.
- Count labels use plural families (`key_one` / `key_few` / `key_many` /
  `key_other`) resolved by `t(key, { count })`, and every number handed to
  `t()` or `formatCount()` is grouped by the active locale (`10,929`,
  `10 929`, `10.929`). Never hard-code a separator or a plural in a string.
- The Rust graph renders `map-data.json#rust` and derives nothing beyond the
  module tree and the boundary match. `rustUnsafeSummary()` reads `unsafe`
  (production) and `testUnsafe` apart: the node's headline is the production
  figure, the detail names the fn/impl/block counts, the item-level `allow`
  exception (`sele4n-abi`) and "+N in test code". Never show one total that
  mixes the two; a reverted build's "118 sites" was neither figure. The crate
  lint (`deniesUnsafe`) is a separate fact and never stands in for the counts.
- A target-scoped dependency table is stated under its cfg ("under
  cfg(loom)"), dev-dependencies as "test-only", build dependencies as
  "build-time"; only unconditional tables are "external". A dependency is
  navigable when it names a workspace member, whichever table it came from.
- Both halves come from one snapshot and so from one commit: every source
  link, Lean or Rust, names `state.commitSha` (`nodeSourceRef()`), never
  `main`, and the header's figures all describe the revision beside the
  "Generated" stamp. The retained-inventory machinery that let the Rust half
  sit a commit behind a live-refreshed Lean graph (`retainInventory()`,
  `#map-inventory-note`) went with the live refresh.
- `node scripts/map-smoke.mjs` renders the page in headless Chromium and
  asserts the guarantees above (chart at 1:1 at 1200–1920 in **both** scopes,
  sidebar placement, the pinned sidebar at 720p, no sideways overflow, clean
  console and no request that leaves the origin, the status line naming the
  snapshot's commit, both themes, a Spanish deep link, a locale held back until after the
  snapshot paints, the scope toggle end to end, the boundary band's direction,
  crossing into the other language, a Rust deep link, tappable scope options on
  a phone, nothing clipped in the sidebar, and `SystemState`'s 18,880 callers
  staying inside the declaration lanes' node budget). `.github/workflows/ci.yml` runs
  it with the runner's Chrome on every push. A layout guarantee the docs make
  gets a probe assertion.

### Rust crate inventory (`map-data.json#rust`)

`scripts/lib/rust-analysis.mjs` scans the `rust/` workspace of the same pinned
checkout and bundles one descriptive block: crates in workspace order, each
with its manifest facts, per-file item lists (kind, name, line, visibility,
inline-module path, `test` flag) and counts. It feeds **no landing-page
statistic**; the landing page stays canonical-or-absent.

- **Code lines follow the `unsafe` counters' attribution.** `codeLines` and
  `testCodeLines` count lines that carry code once comments are stripped,
  split by the same test regions, scopes and pending attributes; a test-only
  file has no `codeLines`. `validate-data.mjs` reconciles both with the files
  and with each file's physical lines.
- **Counts describe the production surface.** `items` counts nameable
  declarations (`fn`, `struct`, `enum`, `union`, `trait`, `type`, `const`,
  `static`, `mod`, `macro_rules!`) outside test code; `impl` blocks are listed
  but not counted. `publicItems` counts those declared `pub` whose enclosing
  inline modules are all `pub`. `testItems` is everything flagged `test`.
- **`unsafe` and `testUnsafe` are two counters with one definition each**:
  `unsafe fn` headers at any depth (free functions and methods alike),
  `unsafe impl` blocks and `unsafe { … }` blocks, attributed to test or
  production by the innermost enclosing item. An earlier scanner counted
  functions and impls at file scope only, and blocks everywhere including test
  modules, so the HAL's total was neither figure; never reintroduce a counter
  that mixes scopes.
  An `unsafe` keyword that ends a line binds to the block, `fn` or `impl`
  that starts the next non-blank line (`let x = unsafe` / `{ … }`), so a site
  split across lines is still a site.
- **Test code is decided by the `cfg` predicate, not by the word `test`.**
  `cfgIsTestOnly` treats `cfg(test)` and `cfg(all(test, …))` as test-only, and
  `cfg(not(test))` and `cfg(any(test, feature = "…"))` as production, because
  those compile into production builds. `#[test]` functions, everything inside
  a marked module or block, and every line of an integration-test file are
  test code. One three-valued evaluator (`evaluateCfg`) answers both questions
  the scanner asks of a predicate — is it test-only, does it hold in every
  production build — so the two cannot drift apart.
- **Target-scoped dependency tables stay separate.** `[target.'cfg(loom)'
  .dependencies]` is bundled as `targetDependencies: [{ cfg, table, names }]`,
  never as an external dependency: the HAL's `loom` enters no ordinary build.
- **A target is named by its manifest, not by its path.** `cargoTargets` is
  the one place that says so: alongside the roots it returns `names`, each
  binary and test root mapped to what Cargo builds it under — a conventional
  path names itself (`src/bin/x.rs` and `src/bin/x/main.rs` both build `x`,
  `src/main.rs` the package), and a declared target carries its manifest
  `name`, applied last so it overrides the path it also claims.
- **`deniesUnsafe` is read from the crate root only**: the library root
  (`[lib] path`, else `src/lib.rs`) or, for a package without one, its first
  binary root — `src/main.rs`, a `[[bin]] path`, or a conventional
  `src/bin/<name>.rs` / `src/bin/<name>/main.rs` target, in that order;
  `autobins = false` turns the conventional binaries off, `src/main.rs`
  included, and `autolib = false` the conventional library. A `[[test]]`,
  `[[bench]]` or `[[example]]` path outside the conventional directories is
  test code. `cargoTargets` is the one place
  those rules live; roles and module paths follow from it, so a file nested
  under a directory-style binary is that binary's module, not a root. A lint
  in a `src/bin/*.rs` target speaks for that binary, not for the library.
  `crateDeniesUnsafe` parses the
  inner attributes' argument lists in order — `#![deny(dead_code,
  unsafe_code)]`, a multi-line list, `forbid`, and a `cfg_attr` whose
  predicate holds in every production build (`not(test)`) all count; `warn`
  does not, a feature- or target-conditional `cfg_attr` is no crate policy,
  and a later `allow` lifts a deny — never one exact spelling.
- **A dependency is internal by path, and listed by package identity.** Each
  member's manifest is read first; an entry is a workspace edge only when its
  `path` — its own, or the one it inherits through `[workspace.dependencies]`
  — resolves to a member's directory, which is the one way Cargo resolves a
  dependency to a member. Never compare the table key with directory names,
  and never match by package name alone: a renamed dependency and a member
  whose directory is not its name went external the first way, and a
  registry dependency that shares a member's name went internal the second.
  Every dependency list carries package identities (the `package` field when
  renamed, else the key).
  An `optional = true` entry is no unconditional edge: it is listed under
  `optionalDependencies` with the features that enable it
  (`enablingFeatures`: `dep:name`, `name`, `name/…`, or the implicit feature
  of the same name), and the strip draws nothing for it.
- **Manifests are read structurally.** `parseToml` reads the TOML subset
  Cargo uses (sub-tables, dotted keys, one-line and multi-line arrays, inline
  tables, three-quoted strings, comments) into an object and
  `parseCargoManifest` takes its facts from that; an entry written
  `{ workspace = true }` resolves through the root's `[workspace.dependencies]`.
  The line-shaped reader it replaced silently dropped a `[dependencies.foo]`
  sub-table, a dotted `foo.path = "…"` and a one-line `members = ["a", "b"]`.
  Packages are discovered at any depth under `rust/` (`crates/app` is a valid
  member path), ordered by `[workspace] members` with globs expanded
  (`crates/*`), then the packages the workspace does not list; build output
  under `target/` is skipped, and a package nested inside another owns its
  own files.
  A non-virtual workspace's root package (`rust/Cargo.toml` carrying
  `[package]`) is a member too, first in order, and owns the files no nested
  package does.
  Packages the workspace `exclude`s are left out, as Cargo leaves them out of
  the workspace, even when a member glob matches them.
- **An out-of-line test module is test code throughout.** `#[cfg(test)] mod
  tests;` resolves to `src/tests.rs` or `src/tests/mod.rs`
  (`childModuleFiles`, rustc's rule), that file is rescanned as test code, and
  so is every module it declares in turn. The file records it as `testOnly`,
  which is the only place that fact survives: `role` is read off the pathname
  and calls `src/tests.rs` a module, so a consumer filtering on the role alone
  puts test code on a production map.
- **`const _: () = assert!(…)` is anonymous**: neither listed nor counted. The
  first snapshot carried 37 items named `_`. A raw identifier (`fn r#match`)
  keeps its prefix as its name and resolves to the bare file name as a module.
- **Public means reachable.** `publicItems` counts `pub` items whose enclosing
  inline modules are all `pub` *and* whose file is reached through `pub mod`
  declarations from the crate root (`buildRustInventory` carries export
  status into out-of-line files alongside test status). A `#[macro_export]`
  macro is public wherever it sits.
  Export status starts at the target roots and travels only through `pub mod`
  declarations, so a file nothing declares — stale, generated input,
  `include!`d — is unreachable and its `pub` items are not public API.
- **Attributes bind by one rule at every depth.** An outer attribute binds to
  the next construct — an item at item scope, an associated method, a `use`,
  a statement — and the body that construct opens is a test region when the
  attribute is test-only. The binding is released by the `{` that opens the
  body, the `;` that ends the construct, the `,` that ends a field, a variant
  or a match arm, or the `}` that closes the enclosing body; an `=` completes
  the header only, so a test-only `const`/`static` keeps its status across a
  block initializer, and a `;`, `,` or `=` inside `(…)`, `[…]` or `<…>` ends
  nothing. An attribute may share its
  line with its declaration (`#[cfg(test)] mod tests {`). `#[test]`,
  `#[<path>::test]` and a test-only `cfg` mark tests; `#![cfg(test)]` at the
  top of a file or an inline module makes that whole scope test code. Three
  earlier scanners each bound attributes for one scope or one construct kind
  and misfiled `unsafe` sites for the others: never add a scope-specific
  flag again.
- **Module files follow rustc's rule in full.** `mod x;` resolves under the
  directory the declaring file owns, one level deeper per enclosing inline
  module (`mod outer { mod x; }` is `outer/x.rs`), or to the file a
  `#[path = "…"]` names; an inline `mod x { … }` names no file. A crate root
  (`src/lib.rs`, `src/main.rs`, a `src/bin/<name>.rs` or
  `src/bin/<name>/main.rs` binary, or a root the manifest declares) and a
  `mod.rs` own the directory they sit in; any other file, a directory-style
  binary's nested module included, owns a directory of its own name. Test and
  export status travel down that resolution (`childModuleFiles`).
  A test crate root (`tests/<name>.rs`, `tests/<name>/main.rs`, a declared
  `[[test]]` path) resolves `mod common;` beside itself, so
  `tests/common/mod.rs` is a module of the test crates, not a target.
- **The scanner's boundaries are designed, not gaps.** It reads declarations,
  not paths: `pub use` re-exports do not make a private module's items
  public; an `include!`d file is neither part of the including file nor
  reachable through a module declaration; macro-generated items are
  invisible; one declaration is read per line; `unsafe trait` declarations
  are not sites (the counters are `unsafe fn`, `unsafe impl` and `unsafe { …
  }`). Moving any of these changes published figures: it is a decision to
  state, not a patch to slip in.
- `validate-data.mjs` reconciles every crate total with its per-file lists,
  counter by counter, and rejects a crate file the snapshot's `files[]` does
  not list.

### Simulator (`run.html`)

The simulator shows, for every step of a scenario, what the kernel did (the
state change), how it got there (the checked syscall path, gate by gate) and
why that is safe (the security properties the step relies on and the
theorems that preserve each invariant across it). Its data is
`data/execution-traces.json`, schema **v5**, validated by
`scripts/lib/trace-analysis.mjs`. `docs/SIMULATOR_SPEC.md` is the full
specification; this section is the set of rules a change must not break.

- **Three files, one direction.** `assets/js/trace-engine.js`
  (`window.sele4nTraceEngine`) is the only fold, the only op vocabulary and
  the only copy of the decisions a trace is checked against.
  `assets/js/run-scenes.js` draws the scenes and **decides nothing**: every
  fact it shows is read off the state or asked of the engine.
  `assets/js/run.js` is the controller. `run.html` loads them in that order;
  `trace-analysis.mjs` evaluates the engine with `new Function`. Keep the
  engine plain ES5 with no DOM, and never copy any of it into `run.js`,
  `run-scenes.js` or the validator: the two copies it replaced were held equal
  only by a test.
- **A trace records effects; the validator recomputes decisions.** A step
  carries the registers the kernel decodes (x0 `capPtr`, x1 `msgInfo`, x2–x5
  `args`, x6 `replyCap` on a receive that may reply, x7 `number` with its
  `trap`, the seL4-MCS syscall; a word past x5, such as a mint's badge, comes
  from the IPC buffer), and the validator checks, rather than believes, each
  decision the kernel makes from the state: which operation the trap selects
  from the capability's type and the label (`selectOperation`, mirroring
  `Syscall.selectOperation` — `syscall.id` is that answer, never a register),
  the caller is current on its core, where x0
  resolves over all 64 bits from the caller's root capability, guard read from
  each CNode capability (`resolveAddressBits`, `resolveCap`), the extra
  capabilities the invocation names (`lookupExtraCaps`), the type gate (`targetAccepted`), the right and the
  error without it (`missingRightError`), message truncation, whether the arm
  gates the flow and what a denial answers (`flowGated`, `flowDeniedError`), a
  flow check's answer (`flowsTo` one way, or both ways on the arms
  `twoWayLabelGate` guards: `flowGateTwoWay`, `flowGateAdmits`), where a
  Page_Unmap unmaps (the frame's own mappings), every dispatch (`selectOnCore`), and a
  reschedule, a timer tick, a yield and an interrupt **whole**
  (`rescheduleOps`, `timerTickOps`, `yieldOps`, `interruptOps`: the step's ops
  must equal what the engine derives). Where a retype carves
  (`carvePlacement`), what an IPC rendezvous transfers (`transferPlan`) and
  where a kernel-issued capability lands (`retypeDestination`,
  `lookupTargetSlot`, `lookupSlotForCNodeOp`) are recomputed too. `docs/SIMULATOR_SPEC.md` §4.8 maps each to its Lean.
  `checkState`'s sixteen executable mirrors run after the initial state and
  every step, and each must have a catalogue entry (the catalogue has
  seventeen: `auditLogBounded` has no mirror). A scenario that needs the kernel
  to decide differently from the engine is a bug in one of the two — find
  which, against the Lean.
- **The flow table is grounded, never hand-edited.** `FLOW_GATED` is the
  twenty-one operations whose arm consults the policy (it was eleven, and nothing
  noticed, because no scenario ran `serviceQuery` or `serviceRevoke`; WS-SX
  added the notification bind and the label gates in front of the
  scheduling-context bind and the ASID-pool assign; kernel 0.37.198 deleted
  the service registry and its three arms; kernel 0.38.24–25 gated eight more
  capability-only operations — the register read, write and copy, Consumed,
  YieldTo, GetAddress, the untyped's Describe and the CNode's SlotOccupied —
  under one rule, gated in every direction the call moves contents or writes
  state). Every label gate in front of a capability-only operation maps to
  `null` in `POLICY_GATED_OPERATIONS`, because none is a `.policyGated` entry.
  `checkEngineTables` (`trace-anchors.mjs`) compares it with two things the
  kernel writes independently: the dispatch arms that take the labelling
  context `ctx` (minus `CONTEXT_ARMS_UNGATED`), and `enforcementBoundary`'s
  `.policyGated` entries (`POLICY_GATED_OPERATIONS`). The sync fails when
  either disagrees. A gated arm's committed step shows exactly one `flow`
  stage; an ungated arm shows none.
- **The scenarios are hand-written; their names are not.** The kernel exports
  no JSON traces yet (`source: "fixture"`). Every `{ name, module }` the trace
  cites — a property's theorems, an invariant's predicate, preservation
  theorems and runtime check, a step's source refs and each path stage — is
  resolved by `scripts/lib/trace-anchors.mjs` in the same digest-verified
  checkout the map is generated from and stamped with its `line`; the file
  path is derived from the module, not stored. `sourceRef` records the commit.
  `checkTraceKernelFacts` also checks what a step restates about the
  interface: the operation is a `OperationId` constructor, its `trap` a
  `Syscall` constructor and its x7 `number` that syscall's `Syscall.number`,
  its label the operation's `OperationId.label?` where one selects it, its
  `requiredRight` the `operationRequiredRight` arm (absent where that is `none`,
  with no rights stage), every error a `KernelError`; `checkEngineTables`
  holds the engine's `SEL4_SYSCALLS` and `INVOCATION_LABEL` to the same two
  tables. `sync-upstream.mjs` refuses to write the
  traces when any of this fails, and `validate-traces.mjs` cross-checks every
  stamped line against `map-data.json` at the same commit. The 0.33.6 fixture
  is why: by 0.36.41 fifteen of its names were off the executed path, two
  required rights and one syscall were wrong, and nothing noticed. A name that
  stops resolving is an editorial call — rewrite the step, do not repoint it.
- **A preservation theorem is cited for the transitions it is about.** Each
  `preservedBy` entry names its `subject`, the transition kinds it `covers`
  and optionally the bundle it sits `within`. `checkProofCoverage` holds every
  claim to `data/map-callgraph.json` at the same commit: the theorem refers to
  its subject, reaches the predicate (directly or through the `within` chain),
  and the operation of every step of each covered kind is the subject, reaches
  it or is reached from it. `covers: []` means a theorem about a function no
  step runs (a single-core reference definition): it is shown as reference
  only and never counted. This is reachability over references, not a proof
  check; what it rules out is what shipped before, a theorem about code the
  executed path does not contain.
- **A refused step changes nothing.** A kernel transition is
  `σ → Except ε (α × σ)`: an error carries no state. The validator rejects a
  step with `outcome.status: "error"` whose ops are anything but event ops
  (`flowCheck`, `vspaceReject`, `note`), and the runtime's adoption
  gate refuses the whole document. A syscall `path` has exactly one `fail`
  stage, matching `outcome.error`, and every later stage is `skip`. The gates
  run in kernel order: `entry → decode → lookup → type → rights`, then the
  arm's own `args` and `flow` in the arm's order, then `operation`.
- **Ops follow the kernel, not a story about it.** Capabilities live in CNode
  slots, so `capInsert`/`capDelete`/`capRevoke` act on `"<cnode>/<slot>"` and
  the CDT is slot → slots; a delete splices the slot's children up to its
  parent. `capRevoke` removes a capability's derivations and keeps the
  capability (`cspaceRevoke`). A carve names the untyped capability's
  `slot`, because the free index is the capability's: `untypedCarve` starts
  there, or at 0 when the slot has no derivation child — which is the reset,
  since the kernel has no reset invocation (`retypeFreeIndex`) — rounds up to
  the object's boundary and refuses an id that already names an object (the
  kernel draws ids from the untyped's range, `drawObjIds`); deleting the last
  capability to a carved object retires it. Deriving from an untyped
  capability follows `untypedDeriveRefused` / `untypedSourceSetFull`. A missing
  right is refused with `operationMissingRightError`'s answer
  (`invalidCapability` on the IPC syscalls, `illegalAuthority` elsewhere); a
  mint masks the rights it is asked for rather than refusing; `flowsTo`
  follows `integrityFlowsTo dst src` (untrusted → trusted allowed, not Biba);
  declassification is `auditAppend` — it never edits the policy. Scheduling
  contexts follow the refill algebra of `SchedContext/Budget.lean`
  (`scCharge`, `scRelease`, the per-core release queue; used budget returns
  one period after the refill it came from) and the clock advances only by
  `clockTick`. Endpoint and notification queues are wait rings held by
  priority, first come within a priority (`WaitRing.insertByPriority`): the
  fold places an enqueued thread, and `epPopHead` / `ntfnPopHead` throw on
  anything but the head. An endpoint is one ring and a side bit, read as
  `send` or `recv`. The v1 ops (`untypedRevoke`,
  `ifPolicyAdd/Remove`, `servicePatch`), the v2 ops (`setCurrent`,
  `rqInsert/Remove`, `epDequeue`, `notifPatch`, `cdt*`, `untypedRetype`),
  the v3 `scPatch` and the v4 `untypedReset` are rejected by name.
- **Seven scenes, each a lens on the one folded state** (`SCENES` in
  `run-scenes.js`): `path` (the register file, x1's `MessageInfo` fields at
  their encoded bit positions, the CPtr walk, every gate in kernel order, or a
  tick's, reschedule's or interrupt's own mechanism), `ipc`, `scheduler`
  (per-core priority buckets, eligibility, the next pick, release queues,
  refills), `cspace` (slots and the derivation tree), `memory` (untyped
  regions to scale, aligned carves, VSpace and TLB), `infoflow` (the lattice,
  the flow checks, the declassification audit log) and `irq` (line → node slot
  → notification → waiter). A scene is offered only when the scenario's state
  carries what it draws; a scenario's `focus` names the one it opens on. Each
  scene reads as **before** or **after** the step, marks what the step's ops
  touched (`E.touched`, not a structural diff), and has a translated text
  alternative that labels the SVG. The only motion sits inside
  `prefers-reduced-motion: no-preference`.
- **Every scene is drawn at 1:1, at every width.** `.theater-svg` is
  `max-width: none`; a scene wider than the stage scrolls inside
  `#theater-stage-shell`, and `.theater-page .container` is 92rem so the
  stage fits at 1440px. Scaled to fit, the scenes shrank to 0.86 on a
  desktop and to about six-pixel labels on a phone. A label that could outgrow
  its box goes through `fitText` with `clip` (ellipsis plus a `<title>`), and
  `Canvas.text` grows the SVG to what it drew. `scripts/run-smoke.mjs` walks
  every scene of every step, before and after, and fails on any text past the
  SVG's edge.
- **Re-renders keep the reader's place.** `render()`, `selectObject()` and the
  before/after toggle rebuild their panels, so each takes `focusToken()` first
  and calls `restoreFocus()` after; a new re-render path must do the same. The
  inspector reads a selected object from the state on show, so anything that
  changes the view re-renders it too. Containers the trace fills reserve their
  height while `:empty`, and `run-smoke.mjs` holds first-paint layout shift
  under 0.02.
- **The sandbox is judged by the validator's own mirrors.** Each of its
  perturbations (`PERTURB` in `run.js`) breaks one named invariant on a copy
  of the state and is offered only where it applies; `E.checkState` decides
  what broke. Never add a second set of browser-only checks.
- **Runtime checks are tests.** An invariant's `runtimeCheck` names the test
  harness's executable mirror (`SeLe4n.Testing.InvariantChecks`); the page
  labels it so, and the proof is the `preservedBy` theorem.
- **Links are built from stamped fields only.** `sourceHref()` takes the
  40-hex `sourceRef`, a whitelisted `.lean` path and an integer line; an
  unstamped reference is shown as text. Code-map links are offered only for
  production modules.
- **Bundle-only**, like the landing page: `run.js` fetches
  `data/execution-traces.json` and nothing else, keeps no trace cache, and
  `run.html`'s `connect-src` is `'self'`. A remote document could not have been
  grounded against the revision the bundle was.
- **Trace prose is data.** Titles, narratives and stage labels stay in
  English in every locale; every other visible string goes through the
  locale files.
- `run-runtime.test.mjs` boots the real `trace-engine.js`, `run-scenes.js`
  and `run.js` in a DOM shim; the shim must implement every DOM call the
  runtime makes (it lacked `createTextNode`, and boot failed silently into
  "Could not load trace data").

### Map data normalization

- `modules[]` array is the canonical source of graph nodes
- Legacy top-level maps (`moduleMap`, `importsFrom`, `moduleMeta`) are fallbacks only
- Branch-ref metadata keys (e.g. `main`) are excluded from module inventories
- Declaration-centric payloads (`modules[].declarations`) are projected into symbol buckets
- The call graph ships in `data/map-callgraph.json` (`{ commitSha,
  sourceDigest, metricsSource, generatedAt, callGraph: { module: { decl:
  [targets] } } }`), split off by `splitCallGraph()`; `map-data.json` carries
  none (`validate-data.mjs` rejects an inline copy). `validateCrossFile` fails
  when the two files disagree on `commitSha` or `sourceDigest`, names a module
  the snapshot does not graph, or carries a caller that module's `byKind` lists
  do not — the runtime resolves a declaration through one and its calls
  through the other
- No derived copies are shipped: `symbols.theorems`/`functions`, `importsTo`
  and empty `byKind` arrays are rebuilt by the runtime and rejected by
  `validate-data.mjs`
- Reverse import edges (`importsTo`) are always rebuilt from `importsFrom`
- **A declaration is its module and its name.** A declaration is listed under
  the name it is written with, relative to its namespace, and 117 such names
  are declared in more than one module (`leaves` in both `BarrierComposition`
  and `TlbCacheComposition`). The name-keyed indexes (`declarationGraph`,
  `declarationIndex`, `declarationReverseGraph`) stay for callers that know no
  module; everything that does — the URL's `module=` beside `decl=`, a sidebar
  row, a lane node — asks the module-aware lookups (`declarationEntryIn`,
  `declarationCalls(name, module)`, `declarationCallerRefs`,
  `declarationCalleeRefs`). A deep link to a colliding name once switched the
  chart to the other module and quoted the first module's line for it.
- **Inside one module a listed name is unique.** `siteDeclarationNames()`
  keeps the bare name for the outermost of a colliding group (`ipcInvariant`)
  and widens the others by namespace segments of their `full_name`
  (`ipcInvariantFull.ipcInvariant`) — 289 declarations collapsed onto shared
  keys before. Every listed name is still a suffix of the full name.
- **Call targets are resolved upstream, never guessed here.** The artifact
  (schema 2.x, `CANONICAL_SCHEMA_MAJOR`; a 1.x artifact is refused) records
  each target by full name, resolved the way Lean resolves names, and marks
  `private` declarations — 13 private full names repeat across modules. Since
  schema 2.1 a private target is written as Lean names it,
  `_private.<Module>.0.<full name>`, and `parsePrivateName()` places it on
  exactly that module's private declaration; looked up as a plain full name it
  placed nowhere and was silently dropped. The sync places each target on a listed
  declaration and writes it bare when the name alone places it (the caller's
  own module, or the one module that lists it), else `Module#name`;
  `callTargetRef()` reads it back and `validateCrossFile` fails on a target
  that lands on no declaration or on several. `resolveDeclarationModule()`'s
  import heuristic only ever sees names that are unambiguous. Targets outside
  the production inventory (the testing framework, `sorryAx`) are dropped.

### CSS override weight (media queries add no specificity)

A rule inside `@media`, `@supports`, or `@media print` competes on ordinary
specificity. A responsive override written with fewer classes than the base rule
it means to replace silently loses, and the desktop value survives into the
mobile layout. This has caused five separate visual defects in this codebase.

- Write a responsive override with **at least** the weight of the base rule it
  overrides. Prefer making the base rule *less* specific over making the
  override *more* specific.
- When both rules end up at equal weight (e.g. two `[data-theme="light"] .x`
  rules), source order decides — put the fallback block last and say so in a
  comment.
- For values that change per breakpoint, prefer a custom property consumed by a
  single rule (see `--arch-cols`). Re-declare the property on the element that
  consumes it; a declaration on the element always beats a value inherited from
  an ancestor, whatever the ancestor selector's specificity.
- `@media print` colour resets are the one place `!important` is correct — a
  bare `a` or `code` selector loses to every component rule on the page.

### A `1fr` track is not a share of the row

`1fr` means `minmax(auto, 1fr)`: a track never shrinks below its widest
unbreakable run. One slash-joined list in an architecture card
(`suspend/resume/setPriority/…`) made its column 521px against 267px for the
other two at 1440px, and on a phone pushed every card 80px past the screen,
where `overflow-x: hidden` silently cut it off rather than scrolling.

- Card grids use `minmax(0, 1fr)` at every breakpoint, and `.card` sets
  `overflow-wrap: break-word` so a run longer than the column wraps.
- A long list joined by `/` carries `<wbr>` after each slash, in `index.html`
  and in every locale (`wbr` is in `i18n.js`'s `SAFE_TAGS`).
- A sideways-overflow check cannot see a clipped card; `index-smoke.mjs`
  measures the cards themselves (even columns, right edge inside the viewport).

### An override wins only the properties it names

Winning is per-declaration, not per-rule: a component rule that outranks a base
rule for `content` inherits everything the base rule declares and the component
does not. `.card ul li::before` painted an absolutely positioned 6px dot on
every list item inside a card, and the code map's whole workspace is one card.
The declaration sidebar's `pub` chip re-generated that pseudo-element with its
own text, colour and padding — and with the base rule's `position: absolute;
left: 0; top: 0.7rem; width: 6px; height: 6px` still live underneath, so the
word was painted across the row's corner, over the name, in a box a fifth of
its size. The same rule was silently overriding the search listbox's inset and
its top margin. Nothing here was a specificity failure; the chip rule outranked
the bullet everywhere it spoke.

- A base rule written as a **descendant** selector (`.card ul li`) reaches into
  every component nested inside it. If it describes prose, scope it to the
  prose: `.card > ul > li` keeps a card's own list and stops at the first
  widget that happens to be a list. Undoing it per widget, property by
  property, is the state that breaks — the next property is always the one
  nobody named.
- A component that wants a box of its own should state the box: a chip's
  padding and its text are not a size if something upstream still says
  `width: 6px`.
- Generated content contributes nothing to `scrollHeight`, so an overflow
  check over the row will not see it. A probe for a chip has to measure the
  chip (`getComputedStyle(el, '::before')`) — `map-smoke.mjs` now does.
- Sidebar rows carry `content-visibility: auto`, so a row scrolled out of the
  list is not laid out and can never measure as clipped. A probe over the rows
  sets `content-visibility: visible` on them (through CSSOM — the CSP refuses
  an injected `<style>`) for the duration of the reading, as `map-smoke.mjs`
  does.

### A winning declaration can still do nothing (inline boxes)

Specificity is only half of it — the box has to be able to accept the property.
On an **inline** box, `width`, `height`, `min-height`, and vertical padding
contribute nothing to layout, so a responsive rule that sets them applies and is
silently inert. `.nav-links a` is the case that bit: its anchors are inline, so
the mobile drop-down's `width: 100%` and `min-height: 2.75rem` did nothing and
every row overlapped its neighbour.

- Before setting a box property in a responsive override, check the element's
  used `display`. Anything that must own a row needs `block` or `flex` first.
- `getBoundingClientRect().height` on an inline box reports the union of its
  *painted* fragments, vertical padding included. It is not the element's
  contribution to flow, and it will confirm a row height the layout does not
  have. Measure the offset between consecutive rows instead.
- A property that only makes sense in one formatting context does not carry
  over: `text-align: center` centres nothing once the element becomes a flex
  container sized to its content — that is `justify-content: center`.

### `nav.*` locale values are layout-constrained

The desktop menu is sized to its content and clamped by `.container`'s max-width,
so the ten items share a hard **932px** ceiling that does not grow with the
window — a locale that exceeds it wraps to two lines at every desktop width,
2560px included. English sits at 816px. Check the menu at 1280px after touching
any `nav.*` value; a wide window hides the defect rather than revealing it.

- Keep a `nav.*` value in the nav. `run.html`'s footer once rendered from
  `nav.code_map`, so compacting the menu label silently rewrote a footer that had
  no width pressure. Surfaces with different constraints get different keys
  (`footer.code_map`); share one only for locale-invariant strings like "GitHub".
- Menu labels are independent of the section headings they link to in every
  locale, so a shorter label costs no consistency.

### Security posture

Every HTML page (`index.html`, `map.html`, `run.html`, `404.html`) carries:
- `Content-Security-Policy`: `default-src 'none'` with each type the page
  uses named `'self'` (script, style, img, connect), `object-src 'none'`,
  `base-uri 'none'`, `form-action`, `require-trusted-types-for 'script'` and
  `trusted-types sele4n-i18n` (`'none'` on the 404 page, which has no
  translated markup). `csp-html.test.mjs` pins the whole policy per page.
- **One HTML sink on the site**: `sanitizeToFragment` in `i18n.js` parses a
  locale string into an inert `<template>` through the `sele4n-i18n` policy,
  walks it against the allowlist and returns **nodes**, which are adopted and
  never re-serialised (a second parse is the precondition for mutation XSS).
  Never assign `innerHTML` anywhere else — under Trusted Types it throws — and
  clear a container with `textContent` or `replaceChildren()`.
  `i18n-runtime.test.mjs` scans for a second sink; `index-smoke.mjs` serves a
  poisoned locale string and proves both the sanitizer and the enforcement.
- `isSafeHref` refuses any control character or whitespace in a locale href,
  not only a bad scheme: the URL parser strips them (`java\tscript:`).
- `referrer` policy (`strict-origin-when-cross-origin`)
- `Permissions-Policy` and `X-Content-Type-Options` as `<meta http-equiv>` are
  **inert**: GitHub Pages cannot send headers, and browsers honour neither in
  markup. They stay as documentation of intent; do not count them as controls.
  For the same reason there is no `frame-ancestors`; nothing on the site
  changes state, so framing has nothing to hijack.
- All external links hardened with `rel="noopener noreferrer"`
- No third-party origin on the landing page: the hero logo is self-hosted
  (`assets/images/logo{,-dark}-{128,640,1024}.webp`), so `img-src` is `'self'`

The pipeline and CI:
- Both workflows check out with `persist-credentials: false`; the sync
  workflow hands its token to the `git push` step through `http.extraheader`,
  and to the sync step as `GH_TOKEN` because GitHub serves the kernel CI's
  image artifact only to an authenticated caller. The sync reads it once,
  deletes it from its environment before spawning anything (git, unzip), and
  sends it only to api.github.com with redirects not followed, never to the
  storage host the download redirects to; the archive is read with `unzip -p`
  for one plain entry name, so nothing in it is written under a name it chose.
  The token is never on disk. Installs use `--ignore-scripts` and exact
  versions; each workflow has a concurrency group and timeouts; actions are
  pinned by SHA. `workflows.test.mjs` holds all of this.
- The sync treats the upstream checkout as hostile input: artifact-supplied
  paths go through `checkoutRelativePath` / `inCheckout()`, the clone sets
  `core.symlinks=false`, and `SELE4N_REF` must pass `isSafeGitRef`. It runs no
  kernel code: the codebase map is the CI's artifact (or the tree's copy),
  checked against a digest the sync computes itself, never generated here.
- The sync reads exactly `SELE4N_REF`, `SELE4N_KERNEL_IMAGE` and the token
  from its environment, and no workflow sets a `SELE4N_*` variable, so
  nothing can pin the scheduled sync elsewhere or skip the map download
  (`workflows.test.mjs`). Both CI artifacts are read with the same caps,
  redirect rule and `unzip -Z1` / `unzip -p` of one plain entry.

### Colour and contrast

- Text on a filled control uses `--on-accent`, defined per theme.
- Never de-emphasise text with `opacity`: it lowers contrast against whatever
  is behind it. Use a muted ink token, and a dashed border where a state must
  read as inactive.
- Each stylesheet ends in a `forced-colors: active` block; a new state
  indicator (current step, chosen scope, open tab) needs an entry there, or it
  disappears in Windows high-contrast mode. The probes check it.
- `theme-contrast.test.mjs` computes the text tokens' contrast against the
  surfaces they sit on, in both themes, and fails below 4.5:1.

### Operations/Invariant split (upstream seLe4n convention)

The codebase map recognizes the Operations.lean/Invariant.lean pair pattern. Proof pairs are detected, scored, and visualized with assurance labels (linked/partial/local/none).

## File Ownership Quick Reference

| Change area | Primary file(s) |
|-------------|-----------------|
| Map graph behavior | `assets/js/map.js` |
| Map scope toggle + Rust graph + boundary | `assets/js/map.js` |
| Map browser smoke probe | `scripts/map-smoke.mjs` |
| Landing page smoke probe | `scripts/index-smoke.mjs` |
| Continuous integration | `.github/workflows/ci.yml` |
| Map controls/layout/sections | `map.html`, `assets/css/map.css` |
| Landing page metrics | `assets/js/site.js`, `index.html` |
| Navigation behavior | `assets/js/header-nav.js` |
| Theme switching (the toggle on every page) | `assets/js/theme-init.js` |
| Static fallback sync | `scripts/apply-static-values.mjs`, `scripts/lib/static-values.mjs` |
| Deep-link line anchors | `scripts/lib/source-anchors.mjs` |
| Per-subsystem figures | `SITE_SUBSYSTEMS` in `scripts/lib/canonical-map.mjs` |
| Kernel size (image report, compiled and native lines) | `scripts/lib/kernel-size.mjs` |
| Kernel CI artifacts (run, job, artifact, entry choice; map provenance) | `scripts/lib/kernel-ci.mjs` |
| Upstream data pipeline | `scripts/sync-upstream.mjs` |
| Canonical artifact contract | `scripts/lib/canonical-map.mjs` |
| Locale key parity | `scripts/lib/i18n-locales.test.mjs`, `locales/*.json` |
| Internationalization | `assets/js/i18n.js`, `locales/*.json` |
| Lean parsing | `scripts/lib/lean-analysis.mjs` |
| Rust crate inventory (map) | `scripts/lib/rust-analysis.mjs` |
| Data validation | `scripts/lib/data-validation.mjs` |
| Global styles | `assets/css/style.css` |
| Simulator (kernel-in-action) | `run.html`, `assets/js/run.js`, `assets/css/run.css` |
| Simulator scenes | `assets/js/run-scenes.js` |
| Trace engine (fold, decisions, invariant mirrors) | `assets/js/trace-engine.js` |
| Trace data + validator | `data/execution-traces.json`, `scripts/lib/trace-analysis.mjs` |
| Simulator browser smoke probe | `scripts/run-smoke.mjs` |
| Trace grounding (names → kernel lines) | `scripts/lib/trace-anchors.mjs` |
| Tiers 0-2 gate | `scripts/check.sh` |
| Workflow hardening | `.github/workflows/*.yml`, `scripts/lib/workflows.test.mjs` |
| Colour contrast | `scripts/lib/theme-contrast.test.mjs` |

## Documentation Sync Requirements

When making changes, keep these documents in sync:

- `README.md` — Project overview and workflow
- `CONTRIBUTING.md` — Required checks and checklists
- `docs/ARCHITECTURE.md` — System architecture decisions
- `docs/CODEBASE_MAP.md` — Map pipeline and runtime behavior
- `docs/SIMULATOR_SPEC.md` — Simulator design + trace schema
- `docs/UPSTREAM_TRACE_EXPORT.md` — Kernel-side trace export bridge (source: fixture → kernel)
- `docs/DEVELOPER_GUIDE.md` — File-by-file orientation
- `docs/TESTING.md` — Testing matrix and manual verification

## Security Reporting

Any suspected CVE-worthy vulnerability discovered during work — whether in code logic, dependencies, build infrastructure, or specification gaps — must be reported immediately before continuing other work.
