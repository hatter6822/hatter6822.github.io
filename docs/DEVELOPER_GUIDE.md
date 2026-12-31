# Developer Guide: File-by-File Orientation

This guide explains what each major file in the repository is responsible for, how data and control flow through the system, and where to make common changes safely.

It is intended to help a new contributor answer two questions quickly:

1. **Where does a behavior come from?**
2. **Which file should I edit for a given change?**

## 1) Mental model of the project

The repository is a static website with two pages and a data pipeline:

- `index.html` is the marketing/overview page.
- `map.html` is the interactive codebase map page.
- `data/*.json` stores local snapshots consumed by the browser.
- `scripts/*.mjs` regenerates and validates those snapshots.

The runtime renders bundled snapshots first:

1. Render from bundled `data/*.json` immediately.
2. Never refresh from the network. The landing page, the code map and the
   Simulator render `data/site-data.json`, `data/map-data.json` (plus the lazily
   fetched `data/map-callgraph.json`) and `data/execution-traces.json` alone,
   and all three pin `connect-src 'self'`. The Simulator's source links point
   at the commit its snapshot was grounded at, so a remote document could not
   be shown honestly either.

## 2) Top-level files

### `README.md`
Project entrypoint and operational quickstart. Keep this concise and link deeper docs rather than duplicating deep implementation notes.

### `CONTRIBUTING.md`
Contributor policy and required validation commands before commit.

### `CLAUDE.md`
AI-assisted development guidance file. Contains project overview, build commands, validation tiers, large file handling rules, architectural conventions, file ownership reference, and documentation sync requirements.

### `LICENSE`, `THIRD_PARTY_NOTICES.md`
Licensing and attribution compliance documents. Do not remove third-party notices when refactoring imported/vendor code.

### `CNAME`
Custom domain binding for GitHub Pages deployment.

## 3) HTML entrypoints

### `index.html` (landing page)
Owns:

- SEO metadata (`description`, OpenGraph, Twitter tags, canonical URL).
- security posture (`Content-Security-Policy`, `Permissions-Policy`, `referrer` policy).
- accessible global nav and section anchors.
- placeholders marked with `data-live="..."` that runtime JS updates from `data/site-data.json`, pre-filled at build time with the values from that same snapshot.
- script load order:
  1. `theme-init.js` (early, in `<head>`) to avoid theme flash.
  2. `i18n.js` (early, in `<head>`) for locale detection and DOM translation.
  3. `header-nav.js`, `site.js` (deferred in body).

The hero and footer logos are self-hosted WebP files (`assets/images/logo{,-dark}-{128,640,1024}.webp`, resized from upstream's `assets/logo{,_dark}.png`), so the page's CSP names no origin but its own. Refresh them by hand if upstream changes its logo; they are not part of the data sync.

The landing page includes documentation of the upstream seLe4n Rust syscall wrapper crates (`sele4n-types`, `sele4n-abi`, `sele4n-sys`, `sele4n-hal`) in the architecture diagram, feature grid, comparison table, project structure tree, getting started guide, and roadmap sections.

Edit this file when adding/removing a section, changing metadata defaults, or wiring new live data placeholders.

### `map.html` (interactive map page)
Owns:

- compact hero: status column with the snapshot stamp, one-line stats strip (`data-map="..."` placeholders, including `rustCrates`), section jump links.
- one page section, `#module-graph`: the toolbar shell (`#map-scope-toggle`, the context search, reset) and `.workspace-grid` with `#flowchart-wrap` and the `.declaration-explorer` sidebar holding `#flow-node-interior-menu`, side by side from 90rem. `map-toolbar.test.mjs` asserts it is the only section — the Rust crate grid and the repository inventory that stood beside it through 0.30.0 are gone.
- compact control surface (context search + reset).
- map status and stat placeholders.
- script load order:
  1. `theme-init.js` in head.
  2. `i18n.js` in head for locale detection and DOM translation.
  3. `header-nav.js`, `map.js` deferred.

Edit this file when adding map controls or changing semantic structure of map UI regions.

### `run.html` (Simulator page)
Owns:

- Simulator hero ("What the kernel does, how it checks, and why it is safe"), source badge, grounding-commit provenance line and status line.
- fixture note (the scenarios are hand-written until the upstream kernel emits `docs/execution-traces.json`; every name they cite is the kernel's own).
- shells for the scenario bar (selector, summary, "Demonstrates" chips), transport bar (play/step/scrub, sandbox toggle), scene tabs, SVG stage, inspector, the **Security guarantees** band (`#guarantees`), the **Kernel invariants** `<details>` (`#invariant-details`), the sandbox panel and the steps log.
- the page's CSP: `connect-src 'self'` and `img-src 'self'` — the page fetches its bundled snapshot and nothing else, so there is no GitHub origin and no `api.github.com` dns-prefetch.
- script load order mirrors `map.html`, with `trace-engine.js`, then `run-scenes.js`, then `run.js` deferred last (the scenes read `window.sele4nTraceEngine`, the controller reads both).
- the stage shell (`#theater-stage-shell`), scene tablist (`#theater-scenes`), legend, and the sandbox panel's eight `data-perturb` buttons.

Edit this file when adding scenes/controls or changing semantic structure of Simulator UI regions. The full design is in `docs/SIMULATOR_SPEC.md`.

### `404.html` (not-found page)
Minimal branded page served by GitHub Pages for unknown paths. Uses absolute asset URLs (it renders at arbitrary paths), the shared hero styling, `theme-init.js` only, and `noindex`. Covered by `csp-html.test.mjs`.

## 4) Browser runtime scripts (`assets/js/`)

### `assets/js/theme-init.js`
The one theme controller for every page. Responsibilities:

- before first paint: read the saved theme from `localStorage` key `sele4n-theme`, else resolve `prefers-color-scheme`, and set `data-theme` on `<html>` and the `theme-color` meta.
- on `DOMContentLoaded`: bind `#theme-toggle` (persisting the choice) and follow OS theme changes while nothing is saved.

Design goal: no dark/light flash, failure-safe if storage is unavailable, and one implementation. Until the 0.36.121 resync `site.js` and `map.js` each carried their own toggle handler, OS listener and link hardening, alongside `header-nav.js`'s nav controller and a 240-line nav fallback in each that never ran (`header-nav.js` always loads first).

### `assets/js/i18n.js`
Internationalization runtime for multi-language support. Responsibilities:

- detects preferred locale from URL param (`?lang=`), `localStorage`, or browser `navigator.languages`.
- fetches the appropriate locale JSON bundle from `/locales/<code>.json`.
- walks the DOM translating elements with `data-i18n`, `data-i18n-html`, `data-i18n-placeholder`, `data-i18n-aria-label`, `data-i18n-title`, and `data-i18n-content` attributes. `data-i18n-html` values pass through `sanitizeToFragment`, which parses them into a `<template>` (an inert document: no image is fetched and no handler runs while it is inspected), keeps only the `SAFE_TAGS` allowlist (`a`, `br`, `code`, `em`, `span`, `strong`, `wbr`, counted only in the HTML namespace) and a few attributes, and hands back the nodes it walked; `setHTML` adopts them with `replaceChildren`. Nothing is serialized and parsed a second time, which is the step every mutation-XSS needs. That template parse is the site's one HTML sink and goes through the one Trusted Types policy (`sele4n-i18n`, private to the file); every page sends `require-trusted-types-for 'script'`, so a string assigned to `innerHTML` anywhere else throws.
- exposes `window.sele4nI18n` API for JS-side translations: `t(key, vars)`, `setLocale(locale)`, `locale()`, `formatNumber(n)`, `pluralCategory(n)`, `onReady(cb)`, `translateDOM()`.
- supports interpolation via `{{variable}}` placeholders in locale strings; a numeric value is grouped by the active locale (`Intl.NumberFormat`).
- resolves plural families: when `vars.count` is a number and the bundle carries `key_one` / `key_few` / `key_many` / `key_other`, `t()` picks the CLDR category for the count (`Intl.PluralRules`) and falls back to `key_other`, then to `key`. `i18n-locales.test.mjs` compares families across locales; `i18n-runtime.test.mjs` exercises the resolution.
- initializes and manages the language switcher dropdown UI in the navigation bar.
- fires `sele4n:locale-changed` CustomEvent when the locale changes.
- supported locales: `en`, `es`, `fr`, `ja`, `uk`, `zh-CN`.

### `locales/*.json`
Locale string bundles organized by page section. Structure mirrors the site's section hierarchy (`nav`, `hero`, `about`, `architecture`, `comparison`, `features`, `security`, `verification`, `api`, `structure`, `getting_started`, `roadmap`, `footer`, `map`). Each key maps to a translated string with optional `{{variable}}` interpolation.

### `assets/js/site.js`
Main runtime for `index.html`. Responsibilities:

- renders `data/site-data.json` (one same-origin fetch with a timeout) into the `data-live` spans and the per-subsystem figures; derives nothing.
- updates the SEO description and JSON-LD metadata (`version`, optional `dateModified`) from the same snapshot.
- removes the retired live-cache keys from returning visitors (`purgeLegacyLiveCache`).

The theme toggle is `theme-init.js`'s and navigation is `header-nav.js`'s.

If a landing-page behavior looks dynamic, start here first.

### `assets/js/header-nav.js`
Navigation stability controller shared by both pages. Responsibilities:

- deterministic hash-link navigation behavior.
- stable `aria-current` updates under smooth scroll/layout shifts.
- fixed-header offset compensation so linked sections are not hidden.
- prevention of active-link oscillation in rapid click/scroll sequences.

Use this file when changing same-page hash behavior or accessibility semantics of active nav state.

### `assets/js/map.js`
Largest runtime module; owns map page data and rendering behavior. Responsibilities:

- hydrates graph state from `data/map-data.json` and nothing else: boot is one same-origin fetch (`fetchBundledMapData`), `normalizeMapData`, `applyData`, render. The status line reports the snapshot's commit or the load failure (`paintLoadStatus`, repainted with the locale); `purgeLegacyStorage` removes the retired cache keys.
- normalizes legacy/new payload shapes for compatibility.
- preserves declaration call-graph relationships (`called` field) into a merged `declarationGraph` and precomputed `declarationReverseGraph` for O(1) caller lookups during declaration context navigation. Also builds a `declarationIndex` mapping every declaration name to `{module, kind, line}` for O(1) metadata lookups, and `declarationsByModule` / `declarationModulesByName` so a name two modules declare resolves per module: every lookup takes an optional module (`declarationEntryIn`, `declarationCallerRefs`, `declarationCalleeRefs`, `resolveDeclarationModule`).
- resolves declaration module ownership via `declarationGraph` first, then falls back to `declarationIndex` for O(1) lookup (replacing the previous O(n*m) `moduleMeta` symbol scan).
- computes filtered graph neighborhood based on selected module and detail mode.
- renders module-context node/edge flowchart and legend semantics.
- renders declaration-context call-graph flowchart with breadcrumb navigation (`<nav>` element with `aria-label`) for bidirectional module/declaration context switching, including informative empty-state hints for declarations with zero relationships. Declaration flowchart preserves scroll position across re-renders.
- both flowchart renderers share six extracted helpers (`createFlowSvg`, `createFlowLegend`, `flowLaneLabel`, `applyFlowScrollTarget`, `computeFlowLayout`, `buildFlowNodeGroup`) to eliminate SVG setup, legend, layout, scroll-target, and node construction duplication. Node heights for proof and external sections are pre-computed during layout to avoid redundant recalculation. `buildFlowNodeGroup` clips all text content to the node rect via SVG `<clipPath>` to prevent overflow on mobile viewports.
- builds each declaration lane as a bounded tree (`buildDeclarationLane`): flat up to 12 matches, then grouped by module or by subsystem, opened a page of 20 at a time, never more than 150 nodes per lane, narrowed by the breadcrumb filter; grouped lanes share one edge spine (`drawLaneSpine`) and caller lookups are memoized.
- declaration flow-node `flow-meta` line numbers now render as clickable links to the exact upstream source line in `swva-technologies/seLe4n` (using current `commitSha` when available, else fallback ref), opening in a new tab with keyboard-accessible focus behavior.
- builds interior declaration panels (Objects, Contexts/Inits, Extensions) with all declarations navigable to declaration context; highlights the currently selected declaration in declaration context with a visual accent indicator.
- handles keyboard navigation, search, reset, and URL-state synchronization (including `decl` parameter for declaration context persistence). The generalized context search bar is context-aware: in declaration context it displays `Module.Declaration` in dot-append format with the label "Context search — declaration"; in module context it shows the module name with the label "Context search — module". The `flowchart-wrap` `aria-label` updates dynamically per context. The Reset button returns from declaration context to module context. Supports dot-append declaration search (e.g., `SeLe4n.Kernel.API.apiInvariantBundle`) via two complementary strategies: (1) `declarationSearchMatch()` progressively tries shorter dot-separated module prefixes and matches the remaining suffix against interior symbols via `searchDeclarationsInModule()`; (2) when no exact module prefix matches, a global search across all declarations uses a pre-built `declarationSearchList` index (constructed by `buildDeclarationSearchIndex()` during data load). `declarationSearchMatches()` returns multiple ranked results for dropdown suggestions. In-module lookups read `declarationSearchByModule`, the same entries grouped by module. Typing selects nothing: an exact match is taken on change, Enter or blur; partial matches appear as styled suggestions with `data-declaration` attributes. The search flow integrates `tryDeclarationSearch` as a fallback when no module match is found.
- caches frequently queried DOM elements (`flowchartWrap`, `moduleSearch`, `moduleSearchOptions`, `moduleSearchFeedback`, `moduleSearchLabel`, `flowNodeInteriorMenu`, `mapStatus`, `mainContent`, `moduleResults`) once at boot in a `DOM` namespace object via `cacheDomElements()` to avoid repeated `getElementById` calls during render cycles. All DOM-accessing functions use `DOM.xxx || document.getElementById(...)` fallback pattern.
- uses batch eviction (120 entries per cycle via `LABEL_WRAP_CACHE_EVICT_BATCH`) for the label-wrap cache to amortize eviction cost and prevent single-entry churn on cache-full renders.
- builds the tabbed declaration sidebar (Objects, Contexts/Inits, Extensions) with all declarations navigable to declaration context; highlights the currently selected declaration; remembers the active tab across module changes.
- opens on `DEFAULT_MODULE` (`SeLe4n.Kernel.API`) when the URL names no module (`defaultModuleName()`), on load and on Reset.
- groups over-budget lanes by subsystem (`moduleSubsystem`, `groupLaneModules`, `buildLaneEntries`, `toggleLaneGroup`, `drawLaneGuide`) and opens groups in place.
- lays the flow chart out at `max(minimumFlowWidth(), column width)`; from 900px up the minimum is 900, and the CSS never scales the SVG below 1:1, so a wider layout scrolls inside its frame rather than shrinking its text.
- labels imports the graph lacks by what they are (`isInRepoOutsideScope`, `isLibraryRoot`, `externalImportSubtitle`).
- formats every count for the active locale (`formatCount` → `Intl.NumberFormat(document.documentElement.lang)`) and builds count labels from plural families (`fileCountLabel`, `moduleCountLabel`, `theoremCountLabel`, `crateCountLabel`, `pluralEn` for the English fallback).
- projects `state.rust` into the Rust module graph (`buildRustGraph`, `rustNodeName`, `rustTargetName`, `rustSiblings`) and matches it against the Lean declarations to build the boundary index (`buildBridgeIndex`, `toBridgeKey`, `bridgeRelation`), once per data load.
- draws the Rust chart (`renderRustFlowchart`) and the boundary band under either chart (`bridgeBandRows`, `layoutBridgeBands`, `drawBridgeBands`), reusing `computeFlowLayout` and `createFlowSvg` so the 1:1 guarantee holds for both.
- owns the scope (`setScope`, `renderScopeToggle`, `setupScopeToggle`) and the scope-aware node accessors every renderer asks through (`nodeExists`, `nodePath`, `nodeSourceRef`, `scopeNodes`, `defaultNodeName`, `nodeSortScore`).
- reads a crate's `unsafe` (production) and `testUnsafe` (test code) counters apart (`rustUnsafeSummary`, `rustUnsafeDetail`), states target-scoped dependency tables under their cfg and dev-dependencies as test-only, and lists Rust test items only behind each card's toggle (`state.rustShowTests`, `visibleRustItems`, `rerenderRustCrateCard`).
- links every source file, Lean or Rust, at the snapshot's `commitSha` (`nodeSourceRef`), since both halves come from one snapshot.

If the map visualization, interactions, or data compatibility changes, this is the primary file.

### `assets/js/trace-engine.js`
The Simulator's one engine (`window.sele4nTraceEngine`), plain ES5 with no DOM so it runs unchanged under the page's CSP and inside Node's `Function` constructor. It owns the schema-v5 constants (`OPS`, `EVENT_OPS`, `PATH_STAGES`, `RIGHTS`, `IPC_STATES`, `REGISTERS`, `MSG_LIMITS`, `SEL4_SYSCALLS`, `INVOCATION_LABEL`), the fold (`applyOp`, `scenarioStates`), the decisions a trace is checked against (`selectOperation`, the operation seL4-MCS's syscall selects from the capability's type and the label; `receiveCanReply`; `selectOnCore`, `resolveAddressBits`, `resolveCap`, `lookupExtraCaps`, `lookupSlotForCNodeOp`, `retypeDestination`, `lookupTargetSlot`, `targetAccepted`, `flowsTo`, `flowGated`, `flowGateTwoWay`/`flowGateAdmits`, `msgInfoWord`/`msgInfoFields`, `carvePlacement`, `retypeRequest`, `transferPlan`, `irqBinding`, the refill algebra `sc*`), the entries it writes whole (`timerTickOps`, `rescheduleOps`, `yieldOps`, `interruptOps`), which theorems cover a step (`transitionKey`, `proofsCovering`), `modulePath` (a reference's file, derived from its module), `touched(ops)` for highlighting, and `checkState`, the executable mirrors of the invariant catalogue that the validator runs over every bundled state and the sandbox runs over a perturbed one. Change semantics here once and both consumers follow.

### `assets/js/run-scenes.js`
The Simulator's seven SVG scenes (`path`, `ipc`, `scheduler`, `cspace`, `memory`, `infoflow`, `irq`), their legends and their text alternatives. `window.sele4nRunScenes({ engine, tt, fmtNum })` returns `{ SCENES, available, render, legend }`. It draws through a small `Canvas` that measures every label (`fitText`, clipping with an ellipsis and a `<title>` where a box bounds it) and grows the SVG to what it drew, so a scene is always 1:1. It **decides nothing**: the capability walk, the type gate, the selection, the refill arithmetic, the carve placement and the interrupt binding are calls into the engine, and `run-runtime.test.mjs` asserts so. Styling is by class and data attribute only (the CSP refuses inline style).

### `assets/js/run.js`
The Simulator controller. It draws no scene: the seven scenes live in `run-scenes.js` (above), which it instantiates once and calls. Responsibilities:

- one same-origin fetch of `data/execution-traces.json`, the adoption gate (`isValidTraceData`), per-step states precomputed by the engine for O(1) seeking.
- the step head and step strip, the before/after reading of each step (`view=before`), and the invariant catalogue's per-transition proof rows (`stepProofs`, `proofRow`).
- the scene tablist (arrow keys, `Home`/`End`), transport and URL state, the inspector, the guarantees band, the invariant catalogue, the steps log.
- the sandbox (`PERTURB`): eight perturbations, each offered only where it applies and judged by `E.checkState`.
- keyboard focus across a re-render: `render()` and `selectObject()` rebuild the panels they own, so each takes a `focusToken()` first (the focused control's id, or its data attributes inside its panel) and `restoreFocus()` puts focus back on the rebuilt control. Without it every Step press dropped focus to `<body>`.
- every label through `t()` (`tt()` with an English fallback), repainted when the locale lands.

## 5) Stylesheets (`assets/css/`)

### `assets/css/style.css`
Global stylesheet for shared layout/design system:

- base tokens, colors, typography, and spacing.
- shared nav, buttons, cards, sections, utilities — among them the
  screen-reader-only utility under both spellings (`.visually-hidden`, and
  `.sr-only`, which `map.js` writes), defined here once for every page.
- responsive behavior used by both pages.

### `assets/css/map.css`
Map-page-only styles:

- flowchart workspace and toolbar layout.
- graph node/edge visual semantics.
- interior declaration panel styling with flex layout, hover states, CSS transitions, and kind label right-alignment.
- `:empty` state hiding for interior menu pre-selection.
- CSS `contain: layout style` on flowchart container for rendering performance.
- `focus-visible` outlines on interior menu buttons and source links for keyboard accessibility.
- responsive breakpoints for interior menu items (mobile touch targets, landscape compaction, narrow viewport overflow prevention).
- the workspace grid: single column by default; chart + sticky declaration sidebar side by side from `90rem`, where the chart keeps a ~900px column; the pinned sidebar's list is viewport-bound so it fits a 720px-tall screen.
- `.flowchart-svg { width: auto; min-width: 100% }` at every width — the chart is never scaled below 1:1 (a `width: 100%` here once shrank it to 58–86% beside the sidebar).
- the scope toggle (`.map-scope-toggle`, `.map-scope-option`), a segmented control that stretches to full width and keeps a 2.6rem tap target once the toolbar stacks.
- the Rust and boundary nodes (`.flow-node-rust`, `.flow-node-bridge`, `.flow-node-lean`) and the `pub` chip on public Rust sidebar items.
- map-specific responsive/mobile tuning.

### `assets/css/run.css`
Simulator-page-only styles: scenario bar, transport bar, stage/scene layout, the inspector (outcome badge, kernel-path stage strip with pass/fail/skip, state-change rows), the guarantee cards and their highlight, the invariant catalogue's preserved/holds/violated states, the sandbox banner and the steps log, and every scene's SVG classes (register and bit cells, pipeline pills, queue lanes and wait edges, priority buckets and budget meters, slot strips and derivation edges, untyped bars and VSpace rows, the lattice and audit log), with a reduced-motion block. The scene SVG is `max-width: none` at every width — drawn at 1:1, scrolling inside its shell — and `.theater-page .container` widens to 92rem so a 1440px desktop fits the stage without scrolling.

Rule of thumb: shared primitive in `style.css`; map-only styling in `map.css`; Simulator-only styling in `run.css`.

## 6) Runtime data snapshots (`data/`)

### `data/site-data.json`
The only source of the landing page's statistics. Fields:

- versioning (`version`, `leanVersion`)
- counts (`modules`, `theorems`, `lines`, `scripts`, `docs`, `admitted`)
- provenance (`commitSha`, `updatedAt`, `sourceRepo`, `sourceRef`,
  `metricsSource`, `metricsScope`, `schemaVersion`, `sourceDigest`)
- timestamps (`updatedAt`, `generatedAt`)

`metricsSource`, `metricsScope`, `sourceRepo` and `sourceRef` are checked
against fixed values by `validate-data.mjs`, which makes "these figures came
from the canonical artifact" a claim CI verifies rather than a comment. Scope is
production Lean: `theorems`, `lines` and `modules` describe one corpus — the
artifact's production set (everything outside `tests/`) minus the in-tree
testing framework `SeLe4n/Testing/`. `commitSha` and `updatedAt` name the commit the
statistics were *measured* at — the artifact's own `repository.head` — not the
tip of `main`. `lines` is the one metric published pre-grouped (`"325,346"`) so
the static fallback and the hydrated value render identically. The kernel
README's table comes from the same artifact at its wider scope, so its totals
run above these.

Generated by `scripts/sync-upstream.mjs`; validated by `scripts/validate-data.mjs`.

### `data/map-data.json`
Bundled graph snapshot used by map runtime. Includes:

- `modules` inventory.
- `moduleMap` module -> file path.
- `importsFrom` dependency edges (the runtime rebuilds `importsTo`; it is not shipped).
- `externalImportsFrom` external dependencies per module.
- `moduleMeta` theorem/symbol metadata by module (`byKind`, only the kinds a
  module declares). The call graph is not here; see `data/map-callgraph.json`
  below.
- `rust` — the production crate inventory from the same checkout, built by
  `scripts/lib/rust-analysis.mjs`: crates in workspace order with manifest
  facts (description, edition, dependencies split into internal, external,
  dev, build and target-scoped tables — internal by path, never by name —
  optional dependencies with their enabling features, features),
  `deniesUnsafe` read from the crate root with
  its lint list parsed, and per-file item lists (kind, name, line, visibility,
  inline-module path, `test` flag) with counts — `productionItems`,
  `publicItems`, `testItems`, `unsafe` and `testUnsafe`. Descriptive only; it
  feeds no landing-page statistic. Measured on the current workspace (four
  crates, 66 source files) the block is about 271 KB raw and 31 KB gzipped;
  this is the one place that figure is quoted.
- `commitSha`, `generatedAt` provenance.

Written **compact** (no indentation), as is `map-callgraph.json`: at 96f442d
they are 1.8 MB (274 KB gzipped) and 3.7 MB (379 KB gzipped), the dominant
payloads on map.html, and indenting it costs roughly 100 KB of gzipped
transfer for a generated file no one reads as text. `site-data.json` and
`execution-traces.json` stay indented.

The call graph is stored as plain per-module objects rather
than in an interned string table. Measured on the real corpus — 119,506 edges
over ~10,000 distinct targets — interning halves the raw file but saves only
23 KB gzipped, because gzip already captures the repetition; dropping the
derived `symbols.theorems`/`functions` arrays saves another 21 KB. Interning is
not worth a bespoke format and a decoder in the runtime. The derived copies
(`symbols.theorems`/`functions`, `importsTo`, empty `byKind` arrays) are no
longer shipped, and `validate-data.mjs` rejects them.

Generated by `scripts/sync-upstream.mjs`; validated by `scripts/validate-data.mjs`.

### `data/map-callgraph.json`
The declaration call graph, split from `map-data.json` by `splitCallGraph()` in
the same run: `callGraph[module][declaration]` lists the identifiers it
references, and it drives the declaration-context flowchart (outgoing calls,
and incoming callers via the reverse index the runtime builds from it). It
records the snapshot's `commitSha`, `sourceDigest`, `metricsSource` and
`generatedAt`. `map.js` fetches it on the first declaration view (at boot for a
`decl=` URL) through `ensureCallGraph()`, merges it into `moduleMeta` and
rebuilds the call indexes; a payload naming another commit is refused.

Graphs the same production corpus `site-data.json` counts, from the same
checkout: `modules` mirrors the canonical artifact's production module list, and
`moduleMeta[].symbols` is projected from its declaration inventory rather than
re-parsed. Only the import edges are read from the Lean sources, because only
the import edges are missing from the artifact. `commitSha` and `sourceDigest`
match `site-data.json`, which `validateCrossFile` requires.

### `data/execution-traces.json`
Bundled Simulator trace snapshot, schema v5 (`source: "fixture"` until the upstream kernel emits the artifact). Contains the `propertyCatalog` (11 security properties), the `invariantCatalog` (18 invariants, each with its predicate, its preservation theorems — each naming its `subject` and the transitions it `covers` — and optional runtime check) and 12 scenarios (87 steps) whose steps carry an outcome, the decoded registers, the checked syscall path and a delta folded by `assets/js/trace-engine.js`. Every declaration it names is a `{ name, module }` reference carrying the `line` the sync stamped (the file is derived from the module), and `sourceRef` records the seLe4n commit those lines belong to. Schema and fold semantics are specified in `docs/SIMULATOR_SPEC.md`.

Never hand-edit a stamped `path`, `line` or `sourceRef`: written by `scripts/sync-upstream.mjs` (which validates and grounds it, and refuses to write on any issue); checked by `scripts/validate-traces.mjs`, which fails when `sourceRef` is not `map-data.json`'s commit or a stamped line is not where the code map has that declaration.

## 7) Data-generation scripts (`scripts/`)

### `scripts/sync-upstream.mjs`
The website's whole data pipeline. One shallow clone of seLe4n at one revision
produces all three bundled snapshots:

```
git clone --depth 1 seLe4n@main
  └─ codebase map            ─┬─→ data/site-data.json          (landing page)
     Lean sources            ─┤   data/map-data.json           (code map)
     docs/execution-traces.json ─→ data/execution-traces.json  (simulator)
```

**Where the map comes from.** The kernel CI's `codebase-map` artifact from a
completed push or dispatch run at exactly the checkout's commit whose Tier 0
job passed, read through `fetchCiArtifactEntry()` (the image report's path,
shared; the choices are in `scripts/lib/kernel-ci.mjs`). A commit that still
carries `docs/codebase_map.json` in its tree is read from the tree instead.
A commit is a snapshot only when its image report (`rpi5-kernel-image`) can be
read as well; `snapshotAt()` reads the two together and hands the report on to
the kernel-size step. Unpinned, when `main`'s head lacks either, the sync walks
back at most 20 first-parent commits to the newest that has both
(`firstSnapshotCommit`) and warns, naming what each commit it passed over
lacked; a pinned commit that lacks one fails, naming it.

**Verification first.** `source_sync.source_digest` — a sha256 over the
artifact's declared source scope — is recomputed over the checkout before
anything is written, and an artifact map must also name the checkout's commit.
A mismatch fails the sync; there is no recovery to another revision. Reproducing the
digest requires ordering paths the way Python's `PurePath` does, component by
component: a flat string compare puts `SeLe4n/Kernel.lean` before
`SeLe4n/Kernel/API.lean` and every digest then mismatches plausibly.

**Projection.** Every published statistic comes from the artifact.
`canonicalMetricsIssues()` gates the write: a missing key aborts the sync naming
what it feeds, so an upstream schema change surfaces as a red build instead of a
plausible-looking wrong number. The Lean sources contribute the one thing the
artifact does not record, the import graph. Declaration names and call targets
come from the artifact as they are (schema 2.x records full names and resolves
each call the way Lean does); the sync only places each target on the module
and listed name the map shows it under. The repository's non-Lean inventory
(`scripts`, `docs`) is counted from the same checkout's git tree.

**Coherence.** Both snapshots record the same `commitSha` and `sourceDigest`,
and `map-data.json` graphs exactly the production corpus `site-data.json`
counts. `validate-data.mjs` fails when they disagree.

**Traces.** `writeTraces()` adopts `docs/execution-traces.json` from the same
checkout if the kernel ships one, and otherwise keeps the bundled fixture.
Either way it validates the document, grounds it in the checkout
(`trace-anchors.mjs`: every declaration reference stamped with its file and line,
every syscall, required right and error checked against the kernel's own
definitions) and records the commit as `sourceRef` — so the trace snapshot
carries map-data's `commitSha` too. Any issue aborts the write, naming it.

Network shape: one shallow clone, plus one commit fetch on the rare path where
upstream has committed Lean changes without regenerating the artifact, then
the kernel image's size report: a few REST calls to api.github.com and one
download of the kernel CI's `rpi5-kernel-image` artifact at the snapshot's
commit. GitHub serves artifacts only to an authenticated caller, so the sync
needs `GH_TOKEN` (any token that can read a public repository); it removes the
token from its environment before spawning anything and sends it to
api.github.com only. `SELE4N_KERNEL_IMAGE=skip` is a development escape that
leaves the kernel block out, which `validate-data.mjs` refuses.

Run when any upstream data needs refreshing.

### `scripts/apply-static-values.mjs`
Rewrites the static fallback values in `index.html` (mapped `data-live` spans including the footer's `commit-sha`, JSON-LD version, the snapshot `<time>`'s `datetime` and visible date) and the `lastmod` of `/` and `/map.html` in `sitemap.xml`, **and in every `locales/*.json` bundle** from `data/site-data.json` via `scripts/lib/static-values.mjs`. Locales need stamping because `data-i18n-html` replaces an element's innerHTML wholesale, so each translation carries its own copy of the spans — they once said "546 build jobs" while `index.html` said 574. Idempotent; run after `sync-upstream.mjs`. The committed tree must stay in sync — `static-values.test.mjs` fails otherwise.

### `scripts/lib/source-anchors.mjs`
Keeps the page's deep links into the kernel tree pointing at the right line. `collectSourceAnchors` finds every `…/blob/main/<path>#L<n>` link with a `<code>` label, on either surface (index.html's bare quotes and a locale file's escaped ones); `resolveSourceAnchors` looks each label's declaration up in the pinned checkout; `applySourceAnchors` stamps the result back. The sync records the resolution in `data/site-data.json#sourceAnchors`, so the numbers are generated rather than maintained — sixteen of thirty-seven were pointing at unrelated code before this existed. A label that no longer resolves is reported and left as written: a declaration that changed file is an editorial call, not a substitution. The stamped href names the commit the line was resolved at rather than `main` — a line number against a branch is a line number on a moving target, and the unpinned sync can fall back to the artifact's generation commit.

### `scripts/check.sh`
Tiers 0-2 in one command: every `scripts/lib/*.test.mjs`, `validate-data.mjs`, `validate-traces.mjs` and `node --check` on every `assets/js/*.js`, discovered by glob so a new test or runtime file is covered without being listed. `ci.yml` and `sync-sele4n-data.yml` both run it — the sync job before it pushes.

### `scripts/validate-data.mjs`
Schema/consistency gate for the site and map snapshots. Fails non-zero if either payload violates required invariants.

### `scripts/validate-traces.mjs`
Gate for `data/execution-traces.json`: the schema-v5 validator (which recomputes every decision listed in `SIMULATOR_SPEC.md` §4.8 and runs the invariant mirrors over every state), `validateProofCoverage` (every `preservedBy` theorem is about the transitions it is cited for, by `data/map-callgraph.json` at the same commit; an unreadable call graph fails), and `validateGrounding` — `sourceRef` must equal `map-data.json`'s `commitSha`, every declaration reference must carry its stamped `line`, and a reference into a module the code map covers must name one of that module's declarations at the stamped line (`moduleMeta[].symbols.byKind`; `SeLe4n.Testing` and `SeLe4n.Prelude` are outside the map and skipped) — then a fold dry-run. Warns when the bundled traces are fixtures rather than a kernel export.

### `scripts/nav-stability-smoke.py`
Optional Playwright smoke probe for nav-hash stability and active-link determinism across browsers.

### `scripts/map-smoke.mjs`
Headless-Chromium probe for `map.html` (Tier 3/4; needs `playwright-core` and a
static server on port 4173): the default module, grouped lanes, sidebar-driven
declaration context, the flow chart drawn at 1:1 at 1200–1920px, the sidebar
beside the chart from 1440px and below it under that, the pinned sidebar
fitting a 720px viewport, no horizontal overflow, a clean console, both themes,
a tablet and a phone width, a Spanish deep link with locale digit grouping,
and a locale held back until after the snapshot has painted (the generated
labels must still come out in Spanish). `.github/workflows/ci.yml` runs it with the runner's Chrome
(`MAP_SMOKE_CHANNEL=chrome`) after the unit tests on every push and pull
request; `PLAYWRIGHT_CHROMIUM=<path>` points it at another binary.

## 8) Script libraries and tests (`scripts/lib/`)

### `scripts/index-smoke.mjs`
Headless-Chromium probe for `index.html`. Asserts on the rendered page what `static-values.test.mjs` asserts in the file: every `data-live` span shows exactly what `data/site-data.json` holds (a mismatch means hydration visibly rewrites a figure), no figure label is clipped, no width scrolls sideways, every card grid has even columns inside the viewport, the console is clean, a locale arriving after the snapshot does not carry a stale copy of a figure back onto the page, and every `#L` anchor matches the resolved `sourceAnchors` inventory. Runs at 1920/1440/1024/390px, in both themes, and against a deliberately delayed Spanish locale. `INDEX_SMOKE_BASE` picks the server, `PLAYWRIGHT_CHROMIUM` or `INDEX_SMOKE_CHANNEL` the browser. CI runs it on every push.

### `scripts/run-smoke.mjs`
Headless-Chromium probe for `run.html`. Walks every scene of every step of every scenario at 1440px (each drawn at 1:1, none wider than the stage, no text past the SVG's edge), then the scene tabs from the keyboard and the URL they write, object selection, a sandbox perturbation breaking an invariant and reset restoring it, a phone at 390px (1:1, scrolling inside the stage), a Spanish locale, and a clean console with no request leaving the origin. `RUN_SMOKE_BASE` picks the server (default port 4175), `PLAYWRIGHT_CHROMIUM` or `RUN_SMOKE_CHANNEL` the browser. CI runs it on every push.

### `scripts/lib/canonical-map.mjs`
The contract with seLe4n's canonical `docs/codebase_map.json`: the schema it
targets, the production scope the site reports, the source-digest reproduction
that proves an artifact and a checkout are one corpus, the metric projection,
the admitted-proof derivation, and the declaration→symbol projection the code
map renders.

It also documents why the theorem count comes from the artifact's comment-aware
`modules[].declarations` inventory rather than `readme_sync.proved_theorem_lemma_decls`:
that field is a bare per-line regex, and on the current artifact it counts 78
prose lines inside doc comments while missing 15 `protected`/`noncomputable`
declarations.

The site's production scope also lives here: `isArtifactProductionModule`
(outside `tests/`), `isProductionModule` (also outside `SeLe4n/Testing/`),
`artifactProductionModules`, `productionModules`, `excludedFrameworkModules`,
and the `lines` subtraction in `siteMetricsFromCodebaseMap` driven by the
`lineCount` option the sync script supplies, guarded by
`productionLocReproduction`: `lines` is withheld unless the physical count
reproduces `production_loc` over the artifact's own files.

### `scripts/lib/lean-analysis.mjs`
Lean source parsing. Two roles:

- `extractImportTokens` is used by the pipeline — import edges are the one thing
  the canonical artifact does not record.
- the declaration parsers mirror the copies inside `assets/js/map.js`, which the
  map runtime uses when it fetches an individual `.lean` file. The pipeline no
  longer calls them; keeping them here keeps that runtime logic under test.

### `scripts/lib/rust-analysis.mjs`
The Rust workspace scanner behind `map-data.json#rust`: `stripRustCommentsAndStrings`
(nested block comments, raw/byte strings, char literals), `scanRustSource` (item
headers at item scope with visibility, `unsafe`, inline-module path and test
marking; `unsafe fn` / `unsafe impl` / `unsafe { … }` sites at any depth split
between production and test code; line counts), `cfgIsTestOnly` and
`cfgHoldsInProduction` (one three-valued evaluator: a `cfg` predicate is
test-only for `test` and `all(test, …)`, not for `not(test)` or `any(test,
feature = "…")`; it holds in every production build for `not(test)`, not for
a feature or a target), `parseToml` and `parseCargoManifest` (the TOML subset
Cargo uses, then package fields, workspace inheritance, dependency tables with
target-scoped tables kept apart, features, `[lib]`, `[[bin]]`), `cargoTargets`
(the roots Cargo would build: the library root and the binaries, declared or
conventional, which roles and module paths follow, plus `names` — what Cargo
builds each binary and test root under, a conventional path naming itself and a
declared target carrying its manifest `name`), `isProductionGraphFile` (the
three conditions the code map draws on: not a test target, not test-only, not
unreachable), `rustFileRole` /
`rustModulePath`, `childModuleFiles` (rustc's rule for where `mod x;` lives:
crate roots and `mod.rs` files resolve beside themselves, other files under a
directory of their own name, inline-module path and `#[path]` included), and
`buildRustInventory`, which assembles the
crates in workspace order from a file list and a reader, rescanning
out-of-line modules with the test and export status they inherit from their
`mod` declarations and addressing each reached file by the module path it is
declared under rather than the one its pathname suggests (they part only where
`#[path = "…"]` redirects a declaration). Anonymous `const _` assertions are not items; raw
identifiers keep their `r#`; `#[macro_export]` macros are public; a
`#[cfg(test)]` on an associated method sends its `unsafe` sites to the test
counters. Not a Rust parser; it lists a crate's
surface the way a rustdoc sidebar does, one item header per line.

### `scripts/lib/data-validation.mjs`
Pure validation utilities for site/map payload objects. Centralizes schema checks used in tests and CI checks, including the optional `rust` inventory block (paths must exist in `files[]`, item kinds/visibilities/lines, per-crate totals equal to per-file sums for items, test items, lines and both `unsafe` counters, target-scoped dependency tables, and the file-level facts the code map draws on — `reachable`, `testOnly` never narrower than the role, and a `targetName` only on a file that is a Cargo target).

### `scripts/lib/trace-analysis.mjs`
The Node side of trace schema v5 (also exporting `checkProofCoverage` and `transitionRoots`, the call-graph check on which theorems cover which transitions), shared by `validate-traces.mjs`, `sync-upstream.mjs` and the Simulator tests. It evaluates `assets/js/trace-engine.js` — the same file the page runs — with `new Function`, re-exports its constants (`SCHEMA_VERSION`, `OPS`, `EVENT_OPS`, `PATH_STAGES`, `RIGHTS`, `REGISTERS`, …) and `scenarioStates`/`reconstructState`, and adds `validateTraceDataObject`: the catalogues, every reference's shape, step outcomes and registers, the path rules (stages in order, exactly one `fail` matching the outcome's error on a refusal, `skip` after it), then a fold of every scenario that recomputes each decision the trace records (the caller is current, `resolveCap`, the required right, `flowsTo`, `selectOnCore`, `capAttenuates`) and runs `checkState` after every step.

### `scripts/lib/trace-anchors.mjs`
Grounds every name the Simulator shows in the pinned kernel checkout. `collectTraceRefs` finds every `{ name, module }` reference (property theorems, invariant predicate/preservedBy/runtimeCheck, step `sourceRefs`, `path[].ref`); `anchorTraceRefs` resolves each in its module's own file — qualified name first, then the last segment, comments stripped — and stamps `path` and `line`, returning what it could not place rather than guessing; `checkTraceKernelFacts` checks each `syscall.id` against `inductive OperationId` (`SeLe4n/Model/Object/Types.lean`), each `requiredRight` against the `operationRequiredRight` arm (`SeLe4n/Kernel/API.lean`) and each error against `KernelError` (`SeLe4n/Model/KernelError.lean`); `groundTrace` runs both and records `sourceRef`, `kernelCommit` and `kernelVersion`. Called by `sync-upstream.mjs`'s `writeTraces`, which refuses to write the snapshot on any issue. Reuses `declarationLine` from `source-anchors.mjs`, so a trace reference and a landing-page deep link resolve by the same rule.

### `scripts/lib/static-values.mjs`
The `data/site-data.json` → `index.html` + `locales/*.json` static-fallback mapping used by `scripts/apply-static-values.mjs` and the weekly sync workflow. Single source of truth for which spans are rewritten, and for how a value renders: counts are comma-grouped here exactly as `assets/js/site.js` groups them on hydration, so the figure does not visibly rewrite itself on load.

### `scripts/lib/*.test.mjs`
Node tests for parser and validation correctness:

- `lean-analysis.test.mjs`: parser behavior, edge cases, `isLikelyModuleToken` validation, theorem deduplication, null/empty input guards, noncomputable theorem counting, comment-only continuation line handling, non-numeric metric cell robustness.
- `rust-analysis.test.mjs`: comment/string stripping with line structure preserved, item scanning (kinds, visibility, `unsafe`, nested-body exclusion, inline modules, multi-line signatures, `static mut`), `unsafe` sites at any depth split by test code, `cfg` predicate reading, public-item reachability, manifest parsing (workspace inheritance, dependency and target-scoped tables, `[[bin]]`), file roles and module paths, declared module addressing under `#[path]`, declared target names, file-level test classification, and `buildRustInventory` assembly with the crate-root lint rule.
- `data-validation.test.mjs`: schema and invariant validation checks, null/non-object root rejection, type enforcement, duplicate module detection, non-string module array entries.
- `map-runtime.test.mjs`: map runtime compatibility, behavior checks, all four assurance levels (linked/partial/local/none), the default module rule, `moduleSubsystem`, subsystem-grouped lane entries, inventory retention across canonical and tree refreshes, `rust` block pass-through, the production/test `unsafe` summary and detail line, plural fallbacks, tab selection, locale digit grouping — and the 0.31.0 model: the Rust graph (one node per production file, test targets excluded, node addressing per role, parent/child and sibling edges), the boundary index (key normalisation, the four relations, the FFI seam in the bundled snapshot, band symmetry and direction), and the scope (node membership, defaults, URL whitelisting, selection fallback on a narrowing switch).
- `map-toolbar.test.mjs`: structural assertions for map toolbar placement, accessibility labels, removed controls, `.sr-only` CSS definition, `:empty` interior menu behavior, empty initial container state, CSS containment, cursor interactivity, legend ARIA roles, self-edge guard, clean function signatures, DocumentFragment usage, interior menu item flex layout and hover state, CSS transitions, kind label alignment, `focus-visible` outlines, scrollbar styling, grid overflow prevention, navigable item flex-wrap, href guards, declaration search function exports (`declarationSearchMatch`, `declarationSearchMatches`, `buildDeclarationSearchIndex`, `searchDeclarationsInModule`), `declarationSearchList` state tracking, and edge layer `aria-hidden` accessibility.
- `kernel-size.test.mjs`: the kernel image report and the compiled-Lean and Rust/assembly line counts (`kernel-size.mjs`; see `docs/TESTING.md`).
- `kernel-ci.test.mjs`: which kernel CI run, job, artifact and entry the sync reads the codebase map and the image report from, and the map's provenance check (`kernel-ci.mjs`; see `docs/TESTING.md`).
- `trace-analysis.test.mjs`: trace schema v5 validation (one broken decision per test), the engine's semantics, and grounding (`trace-anchors.mjs`) (see `docs/TESTING.md`).
- `run-runtime.test.mjs`: boots the real `assets/js/trace-engine.js`, `assets/js/run-scenes.js` and `assets/js/run.js` in a `vm` DOM shim and exercises the Simulator end-to-end: every scene, the sandbox's perturbations, adoption refusals (see `docs/TESTING.md`).
- `csp-html.test.mjs`: each page carries exactly the reviewed Content-Security-Policy, directive by directive, ahead of anything it governs; no inline script, handler, `javascript:` link or `style="…"` attribute; `rel="noopener noreferrer"` on every `target="_blank"` link in the pages and the locales.
- `static-values.test.mjs`: pins the static-fallback rewriter mapping and asserts that the committed `index.html`, every locale bundle and `sitemap.xml` match `data/site-data.json`, and that the API Surface table lists syscall IDs `0 … syscalls-1` exactly once each.
- `i18n-locales.test.mjs`: locale key parity with `en.json` (plural forms compared as families), no empty values, and every `data-i18n*` key referenced by the pages resolves.
- `i18n-runtime.test.mjs`: boots the real `i18n.js` in a `vm` shim and checks interpolation, plural-form selection for English and Ukrainian counts, and locale digit grouping; holds the locale sanitizer to its design and the site to one HTML sink.
- `workflows.test.mjs`: the two workflows' pins, permissions, credential handling, timeouts, concurrency and gate order.
- `theme-contrast.test.mjs`: WCAG contrast of the colour tokens, both themes.

## 9) Documentation folder (`docs/`)

### `docs/ARCHITECTURE.md`
System architecture and evolution notes. Use for bigger design decisions and invariants.

### `docs/CODEBASE_MAP.md`
Deep map-specific pipeline and runtime behavior reference.

### `docs/TESTING.md`
Manual and scripted testing matrix.

### `docs/DEVELOPER_GUIDE.md` (this file)
Fast onboarding and file-by-file “what belongs where” reference.

## 10) Common change recipes

### A) “I need to update a number on the landing page”

1. Update snapshot source logic in `scripts/sync-upstream.mjs` if the source changed.
2. Regenerate with `node scripts/sync-upstream.mjs`.
3. Validate with `node scripts/validate-data.mjs`.
4. If rendering logic changed, adjust `assets/js/site.js` and maybe `index.html` placeholders.

### B) “I need to adjust map graph behavior or controls”

1. Edit `assets/js/map.js` (logic) and possibly `assets/css/map.css` (presentation).
2. If control structure changed, update `map.html`.
3. Run map-related tests and data validation.

### C) “I changed parsing/validation logic”

1. Update `scripts/lib/canonical-map.mjs` (artifact contract),
   `scripts/lib/lean-analysis.mjs` (Lean source parsing), or
   `scripts/lib/data-validation.mjs` (snapshot schema).
2. Update/add tests in matching `*.test.mjs`.
3. Run all parser/validation test commands from `CONTRIBUTING.md`.

## 11) What to read first as a new developer

Suggested order:

1. `README.md` (workflow + constraints)
2. `docs/ARCHITECTURE.md` (system-level model)
3. `docs/CODEBASE_MAP.md` (map-specific deep dive)
4. `docs/DEVELOPER_GUIDE.md` (file ownership lookup while coding)
5. Source files relevant to the feature area.

This sequence gives context first, then implementation detail, then quick lookup while making edits.
