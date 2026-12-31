# Website Architecture Audit and Growth Plan

> Documentation baseline: website release **0.38.2**.

## Audit summary

### Strengths
- Strict CSP/referrer/permissions policies are present on both pages.
- Every page renders its bundled snapshot and nothing else (see "Landing-page statistics have one source", "The code map renders its bundle and nothing else" and "The Simulator is grounded and bundle-only").
- The code map is feature rich and includes keyboard navigation, URL state sync, and caching.

### Primary growth constraints identified
1. **Flat asset layout** made future expansion harder (global files mixed at repo root).
2. **Map-page rendering hot paths** repeatedly recalculated filtered module lists during interactive operations.
3. **Mobile discoverability** for chart interaction was implicit; users had no mobile-specific guidance.
4. **Contributor onboarding** lacked architecture-level documentation for runtime data flow and page boundaries.

## Implemented architecture reorganization

To prepare for future growth, static assets were moved from root into explicit domains:

- `assets/css/`
  - `style.css`
  - `map.css`
- `assets/js/`
  - `site.js`
  - `map.js`
  - `i18n.js`
  - `theme-init.js`
  - `background-pattern.js`
- `locales/`
  - `en.json`, `es.json`, `fr.json`, `ja.json`, `zh-CN.json`

HTML references were updated in `index.html` and `map.html` with no runtime behavior changes.

## Runtime architecture (post-reorg)

### Pages
- `index.html`: marketing and live repository metrics
- `map.html`: codebase map workspace with filtering, graphing, and interior-symbol inspection

### Data contracts
- `data/site-data.json`: the *only* source of landing-page metrics, projected offline from the kernel's canonical `docs/codebase_map.json`
- `data/map-data.json`: baseline for codebase map

### Internationalization (i18n)
- `i18n.js` loads in `<head>` to detect locale before first paint.
- Locale resolution: URL `?lang=` param > `localStorage` > `navigator.languages` > `en` default.
- HTML elements use `data-i18n` attributes; JS code calls `sele4nI18n.t(key, vars)`.
- Locale bundles are JSON files in `/locales/`, fetched via XHR from `'self'` origin.
- Supported locales: English, Spanish, French, Japanese, Simplified Chinese, Ukrainian.
- Language switcher in the navigation bar allows runtime locale switching.

### Runtime refresh strategy
1. Load bundled snapshot.
2. On `run.html` only: optionally hydrate from local cache.
3. On `run.html` only: reconcile with live GitHub API data under rate/timeout policies.
4. Preserve snapshot fallback on network failure.

The landing page and the code map stop after step 1.

## Code map optimization changes

- Added derived-cache invalidation helpers to centralize state reset when filters/data change.
- Added memoization for `filteredModules()` keyed by active filter state, including correct caching of empty-result filter states.
- Rebuilt map hydration around `modules[]` as the only source of module identity; top-level maps are now fallback metadata only for modules explicitly listed in the array.
- Removed map-shape scoring heuristics and replaced canonical payload selection with a deterministic modules-array-first branch chooser, preventing ref metadata (for example top-level `main` URLs) from entering flow-chart nodes or stats.
- Added canonical sparse-graph recovery: if canonical payloads ship declarations without import edges, the runtime reconstructs imports from raw Lean sources so the flow chart and map-stats remain complete.
- Added a boot-disable test hook for `assets/js/map.js` so runtime normalization logic can be validated in Node tests without DOM bootstrapping.
- Preserved deterministic rendering behavior while reducing repeated list recomputation.
- Consolidated symbol-entry normalization into a shared helper and added per-module interior-symbol memoization to avoid redundant normalization work during rerenders.
- Integrated the flow legend into the flowchart container’s upper-right corner so semantic keys travel with the graph while preserving node/layout space.
- Added render-pass local interior caching in flowchart rendering to reduce repeated declaration aggregation calls while preserving deterministic node metadata.
- Added mobile interaction hint and improved touch/scroll behavior in chart container.
- Repositioned and simplified the map toolbar into the flow panel header region, removing subsystem/full-flow/proof-linked toggles in favor of a compact context-search + detail + reset control surface with explicit flowchart ownership (`aria-controls`), compact-density tagging, and stronger detail-preset keyboard navigation (Arrow/Home/End).

## Mobile hardening decisions

- Raised touch target minimum heights for pills/inputs/buttons on small screens.
- Reduced chart container padding and adjusted viewport-constrained min-height.
- Enabled smooth touch overflow behavior and constrained overscroll to chart container.
- Added chart region focusability (`tabindex="0"`) for keyboard and assistive navigation.

## Header navigation stability hardening

- Replaced the previous mismatch-driven nav-selection session flow with a simpler **selection lock + monotonic boundary model** in `header-nav.js`.
- A same-page hash click now opens a short-lived lock that pins `aria-current` to the selected hash while smooth scrolling is still in motion, then releases once the target is in the fixed-header focus band and scrolling is idle; if a different section stays focused long enough, lock ownership is released early so `aria-current` can converge to the true in-focus section.
- Active section detection now derives from cached document-top geometry and a monotonic scroll anchor (`scrollY + nav offset`) so section ownership changes are stable and directional.
- Added explicit midpoint hysteresis for forward/backward boundary crossings, plus two-pass candidate confirmation, to suppress near-boundary ping-pong under tiny scroll jitter.
- Kept hash-near-header anchoring so if the URL hash target is already in the focus window, that section remains authoritative.
- Kept debounced `MutationObserver` and per-section `ResizeObserver` geometry refresh to survive asynchronous layout shifts without stale section boundaries.
- Result: active-link assignment converges deterministically through long jumps, rapid repeated selections, and async layout movement, while avoiding prolonged stale lock ownership when viewport focus clearly shifts.

## Audit refinements (post-0.1.0)

- Fixed `data-validation.mjs` `updatedAt` check from `typeof` comparison to direct value comparison for correct undefined handling.
- Fixed `map.js` `enrichSparseMapData` calling undefined `emptySymbols()` instead of `makeEmptyInteriorSymbols()`, which would have caused a runtime error during sparse import reconstruction.
- Removed deprecated `block-all-mixed-content` CSP directive from both HTML pages (redundant with `upgrade-insecure-requests`).
- Added `CLAUDE.md` project guidance file for AI-assisted development.
- Expanded test coverage with `updatedAt` undefined/valid ISO timestamp tests.
- Updated `CONTRIBUTING.md` required checks to include all four test suites and `header-nav.js` syntax check.

## Declaration context flowchart

- Added a second flowchart context mode ("declaration") alongside the existing module context. When a user clicks a declaration in the interior panel, the flowchart switches to show the selected declaration as a center node, its outgoing calls in the left lane, and incoming callers in the right lane.
- All declarations are now navigable to declaration context from the interior panel, regardless of whether they have call-graph entries. Declarations with zero relationships display a centered node with an informative "No internal call relationships detected" hint, providing a consistent declaration context experience.
- Declaration call-graph data is sourced from the `called` field on each declaration entry in `modules[].declarations` from the upstream `docs/codebase_map.json` schema. During normalization, call relationships are merged into a `declarationGraph` lookup keyed by declaration name with module provenance. A precomputed `declarationReverseGraph` index maps each callee to its callers for O(1) reverse lookups.
- `declarationModuleOf` now resolves modules for all declarations via a precomputed `declarationIndex` (built during normalization) as a fallback when a declaration is not present in `declarationGraph`, providing O(1) lookups instead of linear scans and ensuring URL parameter restoration and chaining navigation work for declarations with empty `called` arrays.
- Navigable declaration nodes in the flowchart are interactive—clicking them chains into a new declaration context for that declaration's call graph. Node navigability now checks both forward (`declarationGraph`) and reverse (`declarationReverseGraph`) indices, so declarations that are only called by others (but don't call anything themselves) are also chainable.
- A breadcrumb navigation bar (semantic `<nav>` element with `aria-label="Declaration breadcrumb"`) at the top of the declaration flowchart provides a module-name return button for free bidirectional traversal between module and declaration contexts.
- Declaration context is persisted in the URL via a `decl` query parameter. Selecting a module via context search automatically returns to module context. On data load, the `decl` parameter is resolved against both the declaration graph and module metadata to determine the correct module, falling back gracefully if the declaration is no longer present.
- When a lane (calls or callers) exceeds 12 entries, declarations are sorted by module relevance (same-module declarations first, then alphabetically) before the first 10 are rendered with a "+N more" expand button, ensuring the most contextually relevant declarations are always visible. The "+N more" node is an interactive button that fully expands the lane to show all declarations. A "Return to Compact" button appears after expansion to collapse back to the truncated view. Expansion state (`declarationLanesExpanded`) is transient and resets on navigation to a new declaration or return to module context. *(Superseded: see "Dense declaration lanes" below — expanding to "show all" is gone.)*
- The interior menu highlights the currently selected declaration in declaration context with an accent-colored border and background, providing clear visual feedback about which declaration is being inspected.
- Interior menu items display a clickable name button that enters declaration context for every declaration, keeping panel interactions focused on flow exploration.
- CSS for the declaration context (breadcrumb, navigable items, active declaration highlight) is contained in `assets/css/map.css`.
- New test hooks (`declarationFlowLegendItems`, `declarationCalls`, `declarationCalledBy`, `declarationModuleOf`, `declarationKindOf`, `declarationLineOf`, `declarationLaneCollapseThreshold`, `declarationLaneVisibleLimit`, `assuranceForModule`, `relatedProofModules`, `findNearestLinkedPath`, `buildPairs`, `applyTestState`) are exported for Node-based validation of declaration context and proof-assurance logic.

## Flowchart rendering optimization

- Extracted six shared helpers (`createFlowSvg`, `createFlowLegend`, `flowLaneLabel`, `applyFlowScrollTarget`, `computeFlowLayout`, `buildFlowNodeGroup`) from the duplicated SVG setup, legend rendering, lane labeling, scroll-target, layout computation, and node construction code that was repeated across `renderFlowchart()` and `renderDeclarationFlowchart()`. This eliminates significant duplication and centralizes marker/defs creation, layer ordering, layout math, and SVG node construction into single-source functions.
- Both flowchart renderers now delegate to the shared helpers while preserving their context-specific class composition, aria-label construction, and event wiring logic.
- Eliminated redundant `nodeContentHeight()` calls for proof-pair and external-dependency nodes by pre-computing heights during layout passes and reusing cached values during rendering, avoiding double computation for each node.
- Removed dead ternary expressions `(compactNode ? 22 : 22)` in subtitle positioning where both branches produced identical values.
- Added smooth CSS transitions (`stroke`, `stroke-width`, `filter`) on `.flow-node rect` for visual feedback on hover and focus states.
- Added light-theme-aware assurance fallback colors inside the `@supports not (color-mix)` block to ensure accessible contrast on light backgrounds.
- Built a `declarationIndex` lookup during `normalizeMapData` that maps every declaration name to `{module, kind, line}`, replacing the O(n*m) linear scans in `declarationModuleOf`, `declarationKindOf`, and `declarationLineOf` with O(1) hash lookups. This eliminates redundant full-scan iterations across all modules and all kind buckets that occurred on every declaration metadata query during flowchart rendering and lane sorting.
- `buildFlowNodeGroup` now uses `role="img"` (instead of `role="note"`) for non-interactive SVG node groups, which is the semantically correct role for static graphical content within SVG.
- `createFlowSvg` now sets `aria-roledescription="flowchart"` on the SVG element, giving screen readers a more descriptive context label for the graph visualization.
- `applyFlowScrollTarget` and both flowchart renderers' fallback scroll restoration now temporarily set `scrollBehavior = "auto"` before programmatic scroll positioning, preventing `scroll-behavior: smooth` (set via CSS) from racing with synchronous `scrollLeft`/`scrollTop` assignments and causing incorrect position reads on subsequent renders.

## Accessibility and UX refinements

- Fixed `.sr-only` class mismatch: the interior menu filter label was created with `className = "sr-only"` but `map.css` only defined `.visually-hidden`. Added `.sr-only` as a selector alias alongside `.visually-hidden` so the filter label is correctly hidden visually while remaining accessible to screen readers.
- Added `.flow-node-interior-menu:empty { display: none }` so the interior menu panel hides completely before any module is selected, preventing a visible empty bordered box in the initial page state.
- Consolidated duplicate `.map-status` margin rules in the 640px media query (removed dead `margin-top: 0.55rem` immediately overridden by `margin-top: 0`).
- Cleaned up stray whitespace in `map.html` flowchart shell.
- Added `map-toolbar.test.mjs` assertions for `.sr-only` CSS definition, `:empty` interior menu behavior, empty initial container state, declaration breadcrumb `<nav>` element with `aria-label`, context-aware search label updates, and dynamic `flowchart-wrap` `aria-label` switching between module and declaration contexts.
- The context search bar displays `Module.Declaration` in dot-append format when in declaration context, with dynamic label "Context search — declaration"; in module context, it shows the module name with the label "Context search — module".
- The `flowchart-wrap` container `aria-label` updates dynamically to "Declaration call graph for [name]" in declaration context and restores to "Dependency and proof flow chart" in module context.
- The declaration flowchart now preserves scroll position on re-renders (lane expand/compact) using the same scroll save/restore logic as the module flowchart.
- The center (selected) declaration node is now keyboard-focusable (`tabindex="0"`) even though it is not interactive, allowing keyboard users to tab to the currently inspected declaration.

## Flowchart audit and optimization pass

- Merged duplicate `.control-group` CSS rules (`display: grid` at line 68 and `position: relative` at line 89) into a single declaration block.
- Removed redundant `.flowchart-svg { min-width: 0 }` rule in the 900px media query that was already set globally.
- Cleaned up stray double blank lines in `map.css`.
- Removed unused `moduleName` parameter from `declarationKindOf()` and `declarationLineOf()` — these functions only use `declarationIndex` for lookups and never referenced the parameter.
- Added self-edge guard in `drawFlowEdge()` — if source and target nodes have identical geometry, the edge is skipped to prevent degenerate bezier curves.
- Reordered `drawFlowEdge()` to parse variant options before creating the SVG path element, preventing leaked DOM nodes if option parsing fails.
- Added 200ms cache for `minimumFlowWidth()` to avoid repeated `window.innerWidth` reads during the same render cycle.
- Added CSS `contain: layout style` on `.flowchart-wrap` for browser rendering performance optimization.
- Added `cursor: pointer` on `.interior-menu-item-navigable` to indicate interactive declaration items.
- Added `role="list"` and `role="listitem"` on flow legend for screen reader accessibility, and `aria-hidden="true"` on legend color swatches.
- Added `DocumentFragment` batch insertion for interior menu item lists to reduce DOM thrashing during panel renders.
- Expanded `map-toolbar.test.mjs` with structural assertions for CSS containment, cursor interactivity, legend ARIA roles, self-edge guard, cleaned function signatures, and DocumentFragment usage.

## Interior menu item layout and responsiveness refinements

- Changed `.interior-menu-item` from pill-shaped (`border-radius: 999px`) to a practical rounded rectangle (`border-radius: 0.5rem`) to prevent text wrapping issues with long declaration names on narrow viewports.
- Added `display: flex` and `align-items: center` to `.interior-menu-item` base rule so the `::after` kind label consistently right-aligns via `margin-left: auto` across all viewport sizes.
- Added hover state (`.interior-menu-item:hover`) with kind-color-tinted border and background for visual feedback.
- Added CSS transition (`border-color`, `background`) on `.interior-menu-item` for smooth hover/focus effects.
- Added `min-height: 1.6rem` on desktop items and `min-height: 2.2rem` at the 640px mobile breakpoint for accessible touch targets.
- Added `focus-visible` outlines on `.interior-menu-item-btn` for keyboard navigation accessibility.
- Added `min-width: 0` and `overflow-wrap: anywhere` on `.interior-menu-item-btn` to prevent flex child overflow with long declaration names.
- Added `flex-wrap: nowrap` on `.interior-menu-item-navigable` to keep declaration chips stable on one line.
- Changed `.interior-menu-item::after` kind label to use `margin-left: auto` with `flex-shrink: 0` and `white-space: nowrap` for right-alignment within the flex container.
- Added a scoped `.card .interior-menu-items .interior-menu-item` padding override to neutralize the shared `.card ul li` left-biased padding, restoring symmetric chip insets and stable `::after` right-label positioning.
- Increased `.interior-menu-items` max-height from 12rem to 14rem on desktop for larger declaration lists, and added `scrollbar-width: thin` and `overscroll-behavior: contain` for scroll behavior improvement.
- Removed legacy `.interior-menu-item-src` UI so declaration chips now expose only declaration-context navigation in the interior panel.
- Fixed `.interior-menu-grid` column minimum from `minmax(16rem, 1fr)` to `minmax(min(16rem, 100%), 1fr)` to prevent horizontal overflow on viewports narrower than 16rem.
- Added mobile breakpoint (640px) styles for breadcrumb navigation: larger font, increased min-height touch target on the module return button.
- Added landscape phone breakpoint (900px × 560px) styles for interior menu items with reduced padding and lower max-height to maximize chart visibility in constrained viewports.

## Interior menu DOM management refactoring

- Refactored `repaintList()` in `renderFlowNodeInteriorMenu()` to eliminate the fragile `list.replaceWith(empty)` pattern that could leave the `<ul>` reference orphaned. The empty note and list attachment are now managed by dedicated `showEmptyNote()` and `ensureListAttached()` helpers that cleanly swap between the empty placeholder `<p>` and the declaration list `<ul>` within the column.
- Retained href guards for fallback source anchors in non-navigable rows so empty href values still degrade safely to plain text spans.

## Test coverage expansion

- Added structural assertions in `map-toolbar.test.mjs` for: interior menu item flex layout, hover state, CSS transition, kind label `white-space: nowrap` and `margin-left: auto`, button focus-visible outlines, items list `scrollbar-width: thin`, grid `min()` overflow prevention, navigable item `flex-wrap: nowrap`, span fallback for empty hrefs, a guard that legacy src-link elements are no longer rendered, declaration search function existence and test hook exports (`declarationSearchMatch`, `declarationSearchMatches`, `buildDeclarationSearchIndex`, `searchDeclarationsInModule`), `declarationSearchList` state tracking, and edge layer `aria-hidden` accessibility.

## Dot-append declaration search

The module search bar now supports dot-appended declaration queries (e.g., `SeLe4n.Kernel.API.apiInvariantBundle`) via two complementary strategies:

1. **Module-prefix strategy** (`declarationSearchMatch` / `searchDeclarationsInModule`): Progressively tries shorter dot-separated prefixes as exact module candidates, then matches the remaining suffix against declarations in the matched module's interior symbols and declaration index.

2. **Global declaration index strategy** (`buildDeclarationSearchIndex` / `declarationSearchMatches`): When no exact module prefix matches, searches across all declarations using a pre-built `declarationSearchList` indexed from `state.declarationIndex`. This enables cross-module declaration discovery when the user's query doesn't perfectly align with module boundaries.

Both strategies rank results by: exact match (2000) > qualified prefix (1800) > name prefix (1600) > name exact on suffix (1600) > qualified substring (1200) > suffix prefix (1400) > suffix substring (1000). The `declarationSearchMatches()` (plural) function returns multiple ranked results for dropdown suggestions, while `declarationSearchMatch()` (singular) returns the single best match for immediate selection.

Declaration suggestions appear with distinct italic styling and a left border accent in the dropdown, and carry `data-declaration` attributes for proper selection handling via keyboard and mouse.

## Search scoring optimizations

The `moduleSearchMatches()` scoring cascade was optimized with short-circuit evaluation: once a high-confidence match category is found (exact > prefix > substring), lower categories are skipped entirely. Token-based matching is now only attempted when no direct string match is found, reducing unnecessary work during interactive typing. The label-wrap cache eviction was hardened with explicit `done` checks for robustness across JavaScript engine implementations. The interior menu items list now uses `scrollbar-gutter: stable` for consistent layout regardless of scrollbar visibility.

## Generalized context search and DOM caching optimization

The module search bar was generalized into a unified **context search** bar that searches both modules and internal declarations using a dot-append approach:

- **HTML label** changed from "Current module context" to "Context search" with a placeholder reading "Module or Module.declaration".
- **Dynamic labeling**: the label updates to "Context search — module" or "Context search — declaration" depending on the active flowchart context.
- **Dot-append format**: when a declaration is active, the search bar displays `Module.Declaration` instead of the previous `Module › Declaration` separator, aligning with the dot-append search format users type to find declarations.
- **Flowchart sync**: selecting a declaration from the context search bar, interior menu, or flowchart node click all sync the search bar value and switch the flowchart to declaration context.
- **Reset behavior**: the Reset button now returns from declaration context to module context before applying filter resets.

### DOM element caching

Frequently queried DOM elements were previously re-fetched via `document.getElementById()` on every render cycle. A `DOM` namespace object now caches nine key elements (`flowchartWrap`, `moduleSearch`, `moduleSearchOptions`, `moduleSearchFeedback`, `moduleSearchLabel`, `flowNodeInteriorMenu`, `mapStatus`, `mainContent`, `moduleResults`) once during boot via `cacheDomElements()`. All render functions, status updates, and search handlers use the cached references with fallback to live queries for resilience.

### Label wrap cache batch eviction

The `LABEL_WRAP_CACHE` previously evicted a single entry when at capacity. This was changed to batch eviction of 120 entries (10% of the 1200 limit) per cycle, amortizing the cost of cache maintenance across render frames.

### Test coverage expansion (context search)

- Added `map-runtime.test.mjs` tests: context search dot-append format verification, `selectDeclaration` search bar sync, DOM caching initialization check, batch eviction pattern verification, and reset-to-module-context behavior.
- Added `map-toolbar.test.mjs` assertions: "Context search" label in HTML, "Module or Module.declaration" placeholder, `cacheDomElements` function existence, `DOM.flowchartWrap` and `DOM.moduleSearch` caching, `selectDeclaration` picker sync pattern, `LABEL_WRAP_CACHE_EVICT_BATCH` constant, and `searchDeclSuggestions` cleanup on dropdown close.

## Interior menu color coding and assurance level refinements

### Interior kind color coding standardization

- Standardized `color-mix` saturation percentages across interior-kind-select (62%) and interior-menu-item (62% border, 17% background) for visual consistency; the select option background now uses `var(--surface-2)` instead of `var(--surface)` to match item chip backgrounds.
- Increased interior-kind-select inset box-shadow opacity from 30% to 38% for a more visible kind-color tint on the dropdown border.
- Added smooth CSS transition (`border-color`, `box-shadow`) on `.interior-kind-select` for polished dropdown state changes.
- Replaced the redundant double `box-shadow` on `.interior-menu-item-active` (which used a solid 1px ring) with a single 2px color-mixed ring at 28% opacity, matching the `.detail-pill.is-active` pattern for consistent active-state treatment across the UI.
- Added explicit CSS transition on `.interior-menu-item-active` for smooth activation/deactivation visual feedback.
- Removed the redundant `constants` entry from `INTERIOR_KIND_COLOR_MAP` since `normalizeDeclarationKind()` already normalizes "constants" to "constant" before color lookup.
- Updated `interiorKindColor()` to fall back through `normalizeDeclarationKind()` when a kind is not directly in the color map, ensuring plural forms like "constants" resolve correctly without requiring duplicate map entries.

### Module assurance level upgrade

- Upgraded assurance level computation to include `theoremDensity` on every assurance result, providing quantitative theorem coverage information alongside the qualitative level label.
- Enhanced detail text to be dynamically descriptive: linked pairs now report the exact theorem count ("5 theorems") or note "structural only" when the link has zero theorems; partial pairs report their combined theorem count; local modules report their individual theorem count.
- Linked pair scoring now uses a `densityBonus` formula (`pairTheorems * 2`) instead of adding raw theorem counts, making high-theorem-density pairs score proportionally higher than vacuously-linked zero-theorem pairs.
- Partial pair scoring now includes combined theorem count for meaningful ranking.
- Introduced `ASSURANCE_COLORS` constant as a single source of truth for all four assurance level colors (`linked: #22b573`, `partial: #c47adb`, `local: #5ba8d4`, `none: #8e8e9a`), referenced by the flow legend.
- Replaced the single "Node tint = assurance level" legend entry with four individual assurance level entries ("Linked proof", "Partial proof", "Local theorems", "No proof evidence") with their respective colors for immediate visual reference.
- Updated assurance CSS to use `--assurance-tint` CSS custom properties on each `.flow-node.assurance-*` rule, providing a named reference point for the tint color.
- Graduated assurance tint intensity by level: linked (18%), partial (18%), local (15%), none (12%), reflecting the confidence hierarchy where stronger assurance levels have more prominent visual tinting.
- Added `fill` to the `.flow-node rect` CSS transition list for smooth assurance tint changes when navigating between modules.

### Test coverage expansion (assurance and color coding)

- Added `interiorKindColor` and `normalizeDeclarationKind` to map test hooks for direct validation.
- Added `assuranceColors` test hook exposing `ASSURANCE_COLORS` for legend and color consistency verification.
- New test: `interiorKindColor returns correct colors for known kinds and fallback for unknown` — verifies color resolution for known kinds, plural normalization fallback ("constants" → "constant"), and gray fallback for unknown kinds.
- New test: `normalizeDeclarationKind normalizes plurals and trims whitespace` — verifies plural-to-singular, case normalization, whitespace trimming, and empty/null handling.
- New test: `assuranceForModule includes theoremDensity and descriptive detail text` — verifies linked pairs with theorems report density and descriptive detail, linked pairs with zero theorems report "structural only", and local modules report their theorem count.
- New test: `ASSURANCE_COLORS constant maps all four assurance levels` — verifies all four levels have valid hex color values.
- Updated `flowLegendItems` test to verify the expanded 10-entry legend with individual assurance level colors.

## Comprehensive audit and optimization pass (0.2.0)

### Bug fixes

- **Theorem double-counting**: Fixed `theoremCountFromCodebaseMap` in both `lean-analysis.mjs` and `site.js` to track already-counted module names. When both `modules[]` and `moduleMeta` contained entries for the same module, theorems were counted twice. Now modules counted from `modules[]` are skipped in the `moduleMeta` pass.
- **URLSearchParams fallback**: `syncUrlState()` in `map.js` now guards against browsers lacking `URLSearchParams` support, consistent with the existing fallback in `readUrlState()`.
- **Data fetch race condition**: `refreshLiveData()` in `site.js` now sequences bundled and live data fetches (bundled completes first, then live) instead of running them concurrently. This prevents the slower bundled fetch from overwriting newer live data that resolved first.

### Performance optimizations

- **Search input debounce**: Added 90ms debounce to the map search input handler to prevent O(n) module and declaration scans from firing on every keystroke during rapid typing.
- **Reduced-motion caching**: `header-nav.js` now caches the `prefers-reduced-motion` media query result at initialization and updates it via a `change` listener, eliminating repeated `matchMedia` evaluations on every scroll-triggered navigation.
- **Resize handler batching**: `site.js` now wraps the `syncScrollOffset` resize handler in `requestAnimationFrame` to prevent layout thrashing during drag-resize.

### Accessibility improvements

- **SVG role semantics**: Changed flowchart SVG `role` from `"img"` to `"group"` so screen readers can discover interactive child nodes (flow nodes with `tabindex="0"` and `role="button"`) instead of treating the entire SVG as a single opaque image.
- **Interior kind select labels**: Added `aria-label="Filter [group] by kind"` to dynamically created interior kind `<select>` elements so screen readers announce the purpose of each filter dropdown.
- **Breadcrumb separator**: Added `aria-hidden="true"` to the declaration breadcrumb separator character (`›`) to prevent screen readers from announcing it as punctuation.
- **Section tracking semantics**: In-page section tracking sets `aria-current="location"` (the ARIA token for "current location within the page") in both `header-nav.js` and `site.js`, while links to a different page — the Code Map and Simulator entries on their own pages, and `refreshCurrentPageAria` matches without a hash — carry `aria-current="page"`. The interim `aria-current="true"` token has been retired. CSS styles both tokens (`.nav-links a[aria-current="page"], .nav-links a[aria-current="location"]`), and the Tier 4 probe samples the `"location"` token for section links.

### Test coverage expansion

- Added `isLikelyModuleToken` standalone test (valid paths, invalid paths, null/empty).
- Added `theoremCount` edge cases (zero theorems, empty source, null input).
- Added `theoremCountFromCodebaseMap` deduplication test (overlapping `modules[]` and `moduleMeta`).
- Added `theoremCountFromCodebaseMap` null/undefined/string input test.
- Added `extractImportTokens` empty source test.
- Added `validateSiteDataObject` null/non-object root rejection test.
- Added `validateMapDataObject` null/non-object root rejection test.
- Added `validateSiteDataObject` wrong types on numeric fields test.
- Added `validateMapDataObject` duplicate modules detection test.
- Added `assuranceForModule` partial assurance level test (invariant exists but does not import operations).

## Comprehensive audit and refinement pass (0.3.0)

### Data pipeline fixes

- **Stale `site-data.json` version**: The bundled `data/site-data.json` had `version: "0.1.0"` while the website was at 0.2.0. Corrected to `0.3.0` with the version bump.
- **`sync-site-data.mjs` missing fields**: The sync script did not write `admitted`, `sourceRepo`, or `sourceRef` fields. Added `admitted` defaulting to 0 if absent, and `sourceRepo`/`sourceRef` sourced from the script's `REPO`/`REF` constants.
- **CI workflow theorem undercounting**: The GitHub Actions workflow (`sync-sele4n-data.yml`) only matched `^theorem ` at line start, missing attributed theorems (`@[simp] theorem`), private/protected theorems, and all lemma declarations. Updated the grep pattern to match the same regex used by `lean-analysis.mjs` for consistency.

### Version bump to 0.3.0

All version references across the project were updated:
- `data/site-data.json`, `index.html` JSON-LD schema, `CLAUDE.md`, `README.md`, `CONTRIBUTING.md`
- Documentation baselines in `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.md`, `docs/TESTING.md`

### Bug fixes

- **Scroll behavior restoration**: Fixed three instances in `map.js` where `wrap.style.scrollBehavior` was saved and restored after instant-positioning scroll writes. If scroll-behavior was set via CSS (not inline), the restore wrote an empty string to inline style which did not revert to the CSS value. Changed to `wrap.style.removeProperty("scroll-behavior")` to correctly fall back to the stylesheet rule.
- **Version fallback mismatch**: All `data-live="version"` fallback spans in `index.html` showed `0.1.0` instead of the current version. Users with JS disabled or slow connections saw the wrong version. Updated to `0.3.0`.
- **JSON parse error context**: `validate-data.mjs` now catches `JSON.parse` errors and reports which file has malformed JSON, rather than throwing an unhandled exception.

### SEO and social sharing

- **Map page Open Graph tags**: Added `og:title`, `og:description`, `og:type`, `og:url`, `twitter:card`, `twitter:title`, and `twitter:description` meta tags to `map.html`. Previously the map page had no social sharing metadata, resulting in blank previews on social platforms.

### Documentation accuracy

- Updated `CLAUDE.md` large file line counts to match actual values (map.js ~4,295, site.js ~754, header-nav.js ~738, style.css ~1,824, map.css ~718).

## Comprehensive audit and optimization pass (post-0.3.0)

### Lean analysis fixes

- **Noncomputable theorem counting**: The `theoremCount` regex in `lean-analysis.mjs` did not match `noncomputable theorem` or `noncomputable lemma` declarations. This caused theorem counts to be undercounted when modules used the `noncomputable` modifier. Added `(?:noncomputable\s+)?` to the theorem counting regex to match the same pattern already used in `extractInteriorCodeItems`.

### WebGL background optimization

- **GPU shader memory leak**: `createProgram()` in `background-pattern.js` did not delete vertex/fragment shader objects after linking. In WebGL, shader objects should be deleted after program linking because the program holds the compiled code. Added `gl.deleteShader(vs)` and `gl.deleteShader(fs)` after linking, and proper cleanup of the surviving shader when one fails to compile.
- **Animation frame cancellation**: The `requestAnimationFrame` return value was never stored, making it impossible to cancel the animation loop when the page became hidden or the WebGL context was lost. Added `rafId` tracking with proper `cancelAnimationFrame` calls on context loss and visibility change.
- **Page visibility detection**: Added `visibilitychange` listener that pauses the animation loop when the tab is hidden and resumes when visible. This prevents unnecessary GPU/CPU usage when the page is not visible, improving battery life on mobile devices.
- **User animation control path**: Added an explicit navigation toggle (`#bg-animation-toggle`) that persists paused/running state in `localStorage` (`sele4n-bg-animation-paused-v1`) and synchronizes runtime state through a custom `sele4n:bg-animation-toggle` event + `storage` listener. This enables immediate battery-saving animation suspension on mobile without sacrificing visual fidelity for users who keep animation enabled.

### Test coverage expansion

- Added `theoremCount supports noncomputable theorem declarations` test verifying the regex handles `noncomputable theorem`, attributed noncomputable theorems, and noncomputable lemmas correctly.
- Added `theoremCountFromCodebaseMap returns zero for module with empty declarations array` edge case test.
- Added `parseCurrentStateMetrics returns empty metrics for non-numeric value cells` robustness test for markdown rows containing only text (no numbers).
- Added `extractImportTokens handles comment-only continuation lines` test verifying that import parsing correctly skips comment-only continuation lines and resumes parsing subsequent continuation imports.
- Added `validateMapDataObject rejects non-string entries in modules array` test covering mixed-type entries (numbers, null) in the modules array.

### Documentation accuracy

- Updated `CLAUDE.md` large file line counts to match actual values (map.js ~4,760, background-pattern.js ~806, map.css ~756).

## Mobile flow-node overflow fix

Flow-node content could overflow its SVG rect boundary on mobile devices due to a mismatch between the character width estimate used for text wrapping and the actual rendered glyph advance at mobile font sizes.

### Root cause

The `wrapLabelLines()` function used a fixed 6.4px per-character estimate (matching 11.5px monospace), but the CSS scales `.flow-node text` to 12px at ≤640px and 12.5px at ≤420px. At these larger sizes, actual glyph advance is ~7.0px, causing wrapped lines to exceed node width.

### Fixes applied

1. **Viewport-aware character width**: `wrapLabelLines()` now uses 7.0px per character on compact viewports (≤900px) instead of the fixed 6.4px, producing more conservative line breaks that stay within node boundaries.
2. **SVG clipPath clipping**: `buildFlowNodeGroup()` now creates a `<clipPath>` element matching the node rect (including rounded corners) and wraps all text and assurance indicators in a clipped `<g>` group. Any text that still marginally exceeds the boundary is cleanly clipped rather than visually overflowing.
3. **Wider minimum flow canvas**: The `minimumFlowWidth()` thresholds were raised from 680/780/900px to 720/820/920px at the ≤420/≤640/≤900 breakpoints, giving side lanes more room for content.
4. **Increased minimum side lane width**: The minimum side lane width on compact viewports was raised from 180px to 200px, ensuring assurance-indicator nodes have enough text area (200px - 36px inset = 164px usable) for readable wrapped content.
5. **CSS overflow clipping**: Added `overflow: hidden` on `.flow-node` and `min-width: 0` on `.interior-menu-column` to prevent grid blowout on narrow viewports.
6. **Clip ID management**: The `flowClipIdCounter` is reset to 0 at the start of each flowchart render cycle to prevent unbounded ID growth across re-renders.

## Future growth recommendations

1. Split `assets/js/map.js` into module-scoped files:
   - data adapters
   - graph layout
   - UI rendering
   - keyboard/navigation bindings
2. Introduce CI jobs for:
   - HTML/CSS linting
   - headless smoke checks for `index.html` + `map.html`
3. Add visual diff tests for map page breakpoints (desktop/tablet/mobile).
4. Add JSON schema validation for `data/map-data.json` and `data/site-data.json`.

## Upstream seLe4n architecture evolution (reflected in website)

The upstream seLe4n codebase has undergone significant architectural changes now reflected in the website content:

> **Historical snapshot (0.2x).** The module and theorem counts in this
> section were written by hand when each change landed and are kept as
> history, not as current figures: by kernel 0.36.41 the Architecture layer
> is 41 files and 1,270 theorems (not 31 / 1,019), `SyscallArgDecode` holds
> 65 theorems (not 59), IPC 69 files and 3,625 theorems (not 52 / 1,659) and
> Capability 14 files and 315 theorems (not 12 / 244, with Authority 31 and
> Defs 57). The current per-subsystem figures are `subsystems` in
> `data/site-data.json`, projected by `scripts/sync-upstream.mjs` from the
> canonical artifact and stamped onto the page; read them there.

### Robin Hood hash map subsystem (retired)

seLe4n 0.37.198 deletes the Robin Hood hash table library
(`SeLe4n/Kernel/RobinHood/`, `SeLe4n/Model/TableToList.lean`). No kernel
state used it by then: the object store is an array indexed by object id,
VSpace mappings live in the translation tables (walked and written in place),
the ASID pools are word arrays, and the capability derivation tree is linked
through the slots, as in seL4's mapping database. The site carries no Robin
Hood layer, card or figure.

### Architecture layer expansion (31 files, 1,019 theorems)

- **RegisterDecode** (`RegisterDecode.lean`): 24 roundtrip proofs for register encode/decode (CapPtr, OperationId, MsgInfo, MessageRegisters).
- **SyscallArgDecode** (`SyscallArgDecode.lean`): 59 determinism proofs for verified syscall argument parsing across all syscall types.
- **TlbModel** (`TlbModel.lean`): 38 TLB consistency proofs including flush-after-modify theorems.
- **VSpaceInvariant** (`VSpaceInvariant.lean`): 20 VSpace invariant proofs separated from operations.

### Deep modularization

Subsystems have been decomposed into focused sub-modules:

- **IPC**: 52 files, 1,659 theorems — EndpointQueue/{Core, Transport, WithCaps}, Operations/{CapTransfer, Donation, Endpoint, NotificationBind, SchedulerLemmas}, Invariant/{Structural, EndpointPreservation, NotificationPreservation, CallReplyRecv, Defs, PerCore}, and an 18-module CrossCore/ suite for SMP cross-core IPC.
- **Capability**: 12 files, 244 theorems — Invariant/{Authority(24), Defs(62), PerCore(12)} and a six-module Preservation/ tree.
- **InformationFlow**: 14 files — Enforcement/{Soundness, Wrappers}, Invariant/{Composition, Helpers, Operations}.
- **Scheduler**: 46 files — Operations/{Core, Preservation, Selection} plus deep invariant, liveness, and per-core SMP trees.
- **Service**: 7 files — Invariant/{Acyclicity, Policy}.

### Object model split

`Model/Object.lean` split into `Object/Types.lean` (type definitions) and `Object/Structures.lean` (structural operations).

### In-Lean testing framework

New testing modules: `Testing/InvariantChecks.lean`, `Testing/MainTraceHarness.lean`, `Testing/RuntimeContractFixtures.lean`, `Testing/StateBuilder.lean`.

## Rust syscall wrapper layer

The upstream seLe4n repository includes a `rust/` workspace (its version tracks the kernel's `lakefile.toml` — 0.37.32 at the current snapshot — Rust 2021 edition, GPL-3.0-or-later) providing safe, `no_std` user-space bindings for every kernel operation (46 at 0.37.32: the constructors of `OperationId`, each selected by the invoked capability's type and invocation label and reached through one of seL4-MCS's eleven syscalls; every one wrapped in `sele4n-sys`; the sync fails if a `OperationId` constructor has no wrapper — `assertOperationWrapperCoverage`). The page states the count from `data/site-data.json#syscalls`, never by hand. The website documents these crates in the architecture diagram, feature grid, comparison table, project structure tree, getting started guide, and roadmap.

The crate descriptions below were written at 0.2x (30 syscalls, a 55-variant `KernelError`, eight `sele4n-sys` modules) and are kept as history; at 0.36.41 `OperationId` had 41 variants and `KernelError` 59; at 0.37.19 `OperationId` has 47 (numbered 0–47: `lifecycleRetype`, ID 8, is retired and its number is not reused), `KernelError` 61 (60 mirroring Lean plus a Rust-only sentinel), and `sele4n-sys` adds `audit.rs`, `declassify.rs` and `irq.rs` plus `sched_context_consumed`/`sched_context_yield_to`, `cspace_revoke`, `mint_reply_cap`, `untyped_retype`/`untyped_reset`, `page_table_map`/`unmap`, `tcb_set_space`, `tcb_set_fault_handler` and the notification bind/unbind wrappers.

### Crate architecture

The workspace contains four crates. Three form a layered user-space dependency chain:

1. **`sele4n-types`** — Zero-dependency foundation. 16 `#[repr(transparent)]` newtype identifiers mirroring `SeLe4n/Prelude.lean` (ObjId, ThreadId, CPtr, Slot, ASID, VAddr, PAddr, etc.), a 55-variant `KernelError` enum matching the Lean kernel model, bitmask-based `AccessRights` (Read/Write/Grant/GrantReply/Retype), and a 30-variant `OperationId` enum with `#[repr(u64)]` discriminants. Enforces `#![deny(unsafe_code)]`.

2. **`sele4n-abi`** — ARM64 register ABI layer. `MessageInfo` bitfield encoding/decoding, syscall request/response marshalling via `encode`/`decode` modules, IPC buffer overflow handling for messages exceeding the 4-register inline limit (x2–x5), and `TypeTag`/`PagePerms` enums. Contains exactly **one** `unsafe` operation: the inline `svc #0` instruction in `trap.rs` (the scanner counts two `unsafe fn` and two blocks, one per target `cfg`, around that single operation). Non-AArch64 targets get a mock trap returning `InvalidSyscallNumber` for host-based testing.

3. **`sele4n-sys`** — Safe high-level wrappers. Organized into eight modules:
   - `ipc.rs` — `endpoint_send`, `endpoint_receive`, `endpoint_call`, `endpoint_reply`, `notification_signal`, `notification_wait`
   - `cspace.rs` — `cspace_mint`, `cspace_copy`, `cspace_move`, `cspace_delete`
   - `lifecycle.rs` — `lifecycle_retype` with convenience wrappers (`retype_tcb`, `retype_endpoint`, etc.)
   - `vspace.rs` — `vspace_map` (with W^X pre-check), `vspace_unmap`, plus `vspace_map_read_only`/`read_write`/`read_execute` helpers
   - `service.rs` — `service_register`, `service_revoke`, `service_query`
   - `sched_context.rs` — `sched_context_configure`, `sched_context_bind`, `sched_context_unbind`
   - `tcb.rs` — `tcb_suspend`, `tcb_resume`, `tcb_set_priority`, `tcb_set_mcp`, `tcb_set_ipc_buffer`, `tcb_set_affinity`
   - `cap.rs` — Phantom-typed `Cap<Obj, Rts>` with sealed marker traits, compile-time rights tracking, and safe `restrict()` (the insecure `downgrade()` was removed)

   Zero `unsafe` code — all unsafe is isolated in `sele4n-abi`.

4. **`sele4n-hal`** — Kernel-side, bare-metal Raspberry Pi 5 (BCM2712, Cortex-A76) hardware abstraction layer, deliberately outside the user-space chain (zero runtime dependencies; only a test-only dev-dependency on `sele4n-types` to cross-check its hand-mirrored `OperationId`): GIC-400 interrupt controller, ARM Generic Timer, ARMv8 MMU configuration, TLB maintenance and cross-core shootdown, per-CPU state, PSCI-based SMP bring-up, ticket/RW locks, PL011 UART, typed SVC dispatch, and the FFI bridge exporting into the Lean kernel (`ffi.rs`).

### Website integration

- Architecture diagram: new "Rust User-Space Wrappers" layer at the top of the diagram (above the Lean kernel API surface) with `.arch-rust` CSS styling, reflecting that these crates represent the user-space side of the syscall boundary
- Architecture cards: detailed Rust crate description card
- Comparison table: "User-space bindings" row contrasting C headers vs safe Rust wrappers
- Features grid: "Safe Rust Syscall Wrappers" feature card
- Project structure tree: `rust/` directory with three crate entries
- Getting Started: Step 5 with upstream's two Rust lanes, `./scripts/test_rust.sh` (host) and `./scripts/test_aarch64_cross_build.sh` (the HAL's real target); it showed `cargo build && cargo test` until the host lane was found not to see the HAL's `aarch64`-only code
- Roadmap: completed "Rust Syscall Wrappers" milestone entry
- Meta tags: updated descriptions across both pages to mention Rust

## Comprehensive audit and optimization pass (0.27.0)

Started from a reported defect — the `.arch-stat` annotations in the Core
Subsystems and Foundations layers rendered as mangled fragments — which turned
out to be one instance of a repeating pattern. The pass generalized from there.

### Architecture diagram grid rebuild

The layer block grids sized themselves with `flex: 1 1 auto` plus percentage
`max-width` caps. Core Subsystems and Foundations added per-layer caps as
`.arch-core .arch-blocks .arch-block` / `.arch-model .arch-blocks .arch-block`
(three classes). The responsive reset inside `@media (max-width: 48rem)` was
written as `.arch-blocks .arch-block` (two classes), and media queries add no
specificity, so the desktop quarter-width cap survived into the tablet and phone
layouts. Blocks were pinned to 25% of the container inside half-width and
full-width grid cells: labels broke mid-word ("Schedule/r", "FrozenSt/ate",
"Concurre/ncy") and stat text collapsed into three cramped lines. Every other
layer, which had no per-layer cap, rendered correctly — which is why the defect
read as specific to those two layers.

Replaced with a single grid mechanism:

- `.arch-blocks` is `grid-template-columns: repeat(var(--arch-cols), minmax(0, 1fr))`.
- Layers declare their own `--arch-cols`; the responsive overrides re-declare it
  on `.arch-blocks` itself, so the element consuming the value always carries the
  winning declaration and the specificity trap cannot recur.
- Track counts divide each layer's block count evenly (rust 3, core 9, hw 6 over
  3 tracks; security 4, platform 4 over 4 tracks). This also removed the orphaned
  single-block row that Core Subsystems rendered on desktop, where 9 blocks over
  4 tracks left "Concurrency" alone on a third row.
- Foundations carries 7 blocks, so its last block spans the spare track; the
  1-track layout resets the span, which would otherwise add an implicit column.
- Blocks became column flex containers that centre their content, so a block with
  no `.arch-stat` no longer pins its label to the top of a row stretched by a
  taller sibling (visible in Information Flow, Foundations, Platform Bindings).
- `overflow-wrap: break-word` now applies at every width, not only below 48rem.

Verified with headless Chromium at 1440, 1024, 769, 768, 481, 480, 390, and
360px: no block clips or overflows its box at any width.

### Remaining specificity traps

An automated sweep — walk the CSSOM at four viewports, match every rule against
the live DOM, and flag any in-media rule outranked for a shared property by a
non-media rule matching the same elements — found four more instances:

- **Mobile nav CTA**: `.nav-links a.nav-cta` kept its desktop pill padding inside
  `@media (max-width: 48rem)`, producing a 29.8px touch target in a menu where
  every sibling row was 44.2px. All ten rows now measure 44.2px.
- **Map declaration chips**: the `@media (max-width: 640px)` and landscape rules
  used `.interior-menu-item` (0,1,0) against a base of
  `.card .interior-menu-items .interior-menu-item` (0,3,0), so chips kept desktop
  insets on phones. The `.card` prefix was unnecessary — two classes already
  outrank `.card ul li` (0,1,2) — so dropping it lets the responsive rules win on
  source order.
- **Sticky map toolbar**: the `@supports not (backdrop-filter)` opaque fallback
  was declared before the light-theme refinements and lost to them at equal
  weight, so browsers without backdrop-filter fell back to a 90% translucent bar
  with no blur in light theme. Moved to the end of `map.css` with a note that it
  must stay last.
- **Print**: `a` and `code` lost to roughly twenty component rules, so links
  printed in accent blue and `.btn-primary` printed light-on-white — invisible
  once browsers drop the background fill. Marked `!important`, the canonical use
  for a print reset, and added explicit button normalization. All 320 links on
  index.html now compute to `#222` under print media.

`CLAUDE.md` gained a "CSS override weight" convention section so the pattern is
documented rather than rediscovered.

### Payload reduction

- **`assets/images/favicon.png` 93.6 KB -> 27.3 KB** (-71%). It was the
  second-largest asset on every page: the nav logo `<img>`, `rel="icon"`,
  `rel="apple-touch-icon"`, and `og:image` all point at it. Palette-encoded;
  measured against the original composited over white, mean channel delta is
  0.75/255 with 92.7% of subpixels within 2/255 — no visible change at the 40px
  and 16-32px sizes it renders at.
- **Hero logo ~2.9 MB -> ~30 KB, self-hosted** (later pass). Both hero `<img>`s
  pulled upstream's 1024px PNGs (1.4-1.5 MB each) from
  `raw.githubusercontent.com/main`, and a `display: none` image is still
  fetched, so every first visit paid for both; the dark one was preloaded
  too. They now load `assets/images/logo{,-dark}-{640,1024}.webp` by
  `srcset` (the footer the 128px files), at `width`/`height` 640x640 — the
  old 320x128 contradicted the 1:1 source and shifted the layout on load. The
  preload, the preconnect and that host in `img-src` are gone, so the landing
  page's CSP names no origin but its own.
- **`data/map-data.json` 3,092 KB -> 1,646 KB** (255 KB -> 153 KB gzipped), which
  was 83% of map.html's transfer. `sync-upstream.mjs` writes it compact so
  refreshes stay minified (it now carries the declaration call graph too — see
  "Bundling the declaration call graph" below). `site-data.json` and `execution-traces.json` stay
  indented — they are small and people read them.

### Accessibility

- map.html's document outline jumped h1 -> h4 at the declaration-menu column
  headings, the only other headings on the page. They are now h2, with the CSS
  selectors updated; computed size, weight, colour, and margin are unchanged.
- The mobile nav CTA touch-target fix above.

### Audit findings with no action needed

Recorded so the next pass does not re-derive them:

- **No dead CSS.** Every class in all three stylesheets is referenced from HTML
  or JS. The apparent orphans are constructed at runtime (`"assurance-" + level`)
  or driven by values in `execution-traces.json` (`data-op`, `data-kind`).
- **No console errors, duplicate IDs, dead internal anchors, unlabeled controls,
  unhardened `target="_blank"` links, or horizontal overflow** on any of the four
  pages.
- `content-visibility: auto` on sections means `getComputedStyle` returns stale
  values for offscreen subtrees. Any future style audit must force layout (or
  disable the property via CSSOM insertion — CSP blocks `addStyleTag`) before
  trusting computed styles below the fold.

### Footer

Removed the X/Twitter link from the Resources list.

## Animated background removal (0.27.0)

The fixed-position WebGL layer behind all three pages rendered a large, moving,
high-contrast fractal at full opacity. It competed with body copy for attention
and made text harder to read, which is the opposite of what a background should
do — so it was removed outright rather than tuned down.

What stays: `--bg-pattern`, the soft two-radial-gradient wash that sat *under*
the canvas. It carries the page's colour depth without any moving parts, and now
paints directly on a single fixed `#bg-wash` div (previously `#bg-canvas-wrap` >
`#bg-canvas-mover` > `canvas`, a three-element nest that existed only to host and
position the canvas).

Removed:

- `assets/js/background-pattern.js` (884 lines: shader setup, RAF loop, noise
  field, pointer/scroll reactivity, visibility handling).
- The `#bg-animation-toggle` pause/resume control from the nav on all three
  pages, and its `setupBackgroundAnimationToggle()` implementation duplicated
  across `site.js`, `map.js`, and `run.js` — roughly 5 KB of near-identical
  code, plus the `sele4n-bg-animation-paused-v1` localStorage key, the
  `sele4n:bg-animation-toggle` custom event, and the `data-bg-animation` root
  attribute that coordinated them.
- `.math-bg-layer` and `.bg-animation-toggle` styles, including the
  `prefers-reduced-motion` transition guard and the `prefers-reduced-data` rule
  that hid the canvas — both existed solely to tame the animation.
- `nav.pause_bg` / `nav.resume_bg` from all six locale bundles.

The control was itself an accommodation for the animation being distracting; with
the animation gone there is nothing to pause, so the accessibility and
data-saver guards it needed disappear with it.

Transfer per page drops by roughly 40 KB (the shader script), on top of the
0.27.0 payload work: index.html 527 -> 358 KB, map.html 3,707 -> 2,094 KB,
run.html 575 -> 406 KB against the 0.26.0 baseline.

`THIRD_PARTY_NOTICES.md` previously covered an Ashima Arts / Stefan Gustavson
simplex-noise GLSL implementation vendored inside the shader. That code is no
longer distributed, so the notice was moved to a "Removed" section retained for
the audit trail, and the repository now bundles no third-party code.

## Print palette neutralization (0.27.0)

Follow-up to the print fixes above, from a review finding on the 0.27.0 pull
request. Forcing link text to `#222` was only half the job: the print block
patched individual components but never touched the palette tokens, so printing
from the **dark** theme kept dark surfaces under the newly-dark text. Measured
with `Background graphics` enabled, `.arch-block` printed #222 on #192338
(1.01:1) and `.tier-script` #222 on #080c15 (1.23:1) — effectively invisible.
With backgrounds disabled the same gap showed up in the other direction:
`.comparison-table td` and `.api-table td` printed dark-theme greys on white.

Fixed at the token level instead of per selector — `@media print` now redefines
`--bg`, `--bg-alt`, `--surface`, `--surface-2`, `--border`, `--text`,
`--text-muted`, `--text-bright`, and `--heading`, so every consumer inherits a
print-safe value including ones added later. The screen accents (`--accent`,
`--green`, `--yellow`, `--red`, `--purple`) sat at 2.1-2.7:1 on white and carry
section labels, card headings, and badges, so they are darkened rather than
flattened to black, preserving the colour coding. `.tier-badge` and
`.step-number` join the buttons in the light-text-on-coloured-fill reset.

A scan of every leaf text node under print emulation now reports zero elements
below 4.5:1 against white, in both themes; filled links measure 14.6-15.9:1.

## Mobile hero stats and drop-down menu layout (0.27.0)

Two reported mobile defects, both from a box-model assumption rather than a
specificity conflict.

### Drop-down menu rows never left the inline formatting context

`.nav-links a` carries no `display` declaration, so the anchors stayed **inline**
inside the `@media (max-width: 48rem)` panel. On an inline box `width`,
`min-height`, and vertical padding contribute nothing to layout: the mobile rule
set all three and none of them took effect. Measured at 390px before the fix,
ten rows occupied 305px of flow — 30.5px each — while each anchor *painted* a
44px box, so all nine consecutive pairs overlapped. The `.nav-cta` pill, being
the only row with a filled background, made it obvious by covering the "Get
Started" row above it. The tap target was the text width (48px for "About"), not
the row.

The 0.27.0 specificity sweep recorded this rule as fixed ("All ten rows now
measure 44.2px"). That number is `getBoundingClientRect().height` on an inline
box — the union of its painted fragments, which *does* include vertical padding.
It is not the row's contribution to flow, so the padding fix it was meant to
confirm had never landed. When auditing a row height, measure the gap between
consecutive rows, not one element's own rect.

`display: flex` on the mobile rule gives the padding and `min-height` somewhere
to go. Rows now measure 49px of flow with zero overlapping pairs, and each
anchor fills its `li` (358px at a 390px viewport) so the whole row is the target.
`white-space: normal` joins it: the base rule sets `nowrap` for the horizontal
desktop bar, which silently disabled the `overflow-wrap: anywhere` the mobile
block already declared, and the longest localized entry ("Карта кодової бази")
needs to be free to wrap. The CTA's `text-align: center` became
`justify-content: center`, the flex-context equivalent.

Verified on `index.html`, `map.html`, and `run.html` in `en` and `uk`: 0
overlaps, 49px minimum row height, full-width rows, and the 547px panel fits a
390x844 viewport without scrolling.

### Hero stats sat flush left, and orphaned a stat between breakpoints

Below 30rem `.hero-stats` switched to `flex-direction: column`. `justify-content:
center` from the base rule then governed the *block* axis, and the unset
`align-items` left each `.stat` stretched to full width with its row content
packed at `flex-start` — so the block hugged the container's left padding inside
an otherwise centred hero. The value column's fixed `min-width: 5rem` was also
narrower than "255,085", so that row's label started 3px right of the other
three (label lefts 108/111/108/108).

Between 30rem and ~37rem the four flex items needed roughly 570px of content
width against the 448-548px available, so the fourth stat wrapped alone onto a
second row at every width from 481 to 580px.

Rebuilt as one grid, following the `--arch-cols` convention:

- `.hero-stats` is `repeat(var(--stat-cols), minmax(0, max-content))`, declared
  `4` on the base rule and re-declared `2` on the element itself under 48rem.
  The 0 track minimum lets long localized labels ("Teoremas Demostrados",
  "Припущень (admitted)") wrap inside their track instead of pushing the row past
  the container — the widest locale would otherwise have orphaned a stat at
  769px, the one width the old flex layout had left to chance.
- Under 30rem `.stat` becomes `display: contents`, promoting the value and the
  label to grid items so all four rows share the same two columns. The seam is
  sized to the widest *live* value, which a per-row `min-width` cannot be: the
  numbers are refreshed at runtime from `site-data.json`.

Verified across `en`/`es`/`uk`/`ja` at 390, 500, 800, and 1280px: no page or
container overflow at any combination, the stat block centres on the container
axis to within 0px, label lefts are identical across all four rows (175px at
390px, was 108/111/108/108), and the layout resolves to 4 rows / 2x2 / one row
at 390 / 500 / 800px. Desktop rendering is unchanged.

## Desktop nav single-line budget (0.27.0)

### The budget is fixed, not proportional to the window

`.nav-inner` is `auto minmax(0, 1fr) auto` and `.nav-links` is `justify-self:
center`, so the menu is sized to its content and clamped to the middle track.
That track grows with the window only until `.container`'s max-width caps it:

| viewport | 1024px | 1100px | 1152px | 1280px and above |
|----------|--------|--------|--------|------------------|
| track    | 804px  | 880px  | 932px  | 932px            |

**932px is the ceiling.** A locale whose ten menu items exceed it wraps to two
lines at *every* desktop width, including 2560px — widening the window cannot
help. English occupies 816px, so it is single-line from 1035px up and has 116px
of headroom against the cap.

Measured before this pass, three locales overshot: `es` at 943px and `uk` at
989px were both past the ceiling and wrapped everywhere, and `fr` at 902px only
unwrapped above 1120px. The widest single item in any locale was Ukrainian
`Карта кодової бази` at 139px — nearly triple English `About` at 53px.

### Shortened where the label, not the layout, was the problem

Menu labels are independent of the section headings they scroll to in every
locale (English `Features` links to a section titled "Key Innovations"), so
compacting them costs no consistency. Nine `nav.*` values changed:

| locale | key | was | now | saved |
|--------|-----|-----|-----|-------|
| es | `features` | Características | Funciones | 29px |
| es | `code_map` | Mapa del Código | Mapa | 71px |
| es | `get_started` | Comenzar | Empezar | 9px |
| es | `comparison` | Comparación | Comparativa | 4px |
| fr | `features` | Fonctionnalités | Fonctions | 34px |
| fr | `code_map` | Carte du code | Carte | 54px |
| uk | `features` | Можливості | Функції | 30px |
| uk | `code_map` | Карта кодової бази | Карта коду | 53px |
| uk | `get_started` | Початок роботи | Початок | 49px |

Ukrainian `Верифікація` and `Про проєкт` were deliberately kept: both are the
precise terms, and trimming either was the only way to reach English's exact
footprint. Ukrainian therefore lands at 857px — inside the 932px ceiling with
75px to spare, single-line from 1077px — rather than at parity.

Result, single-line from: `zh-CN` 799px, `ja` 995px, `fr` 1033px, `en` 1035px,
`es` 1049px, `uk` 1077px. Every locale is now single-line at every common
desktop width, where `es` and `uk` previously wrapped at all of them. `en`,
`ja`, and `zh-CN` are untouched.

### `nav.*` keys are width-constrained and must not be reused elsewhere

`run.html`'s compact footer rendered its Code Map link from `nav.code_map`, the
same key as the header menu. That is DRY, and it is exactly why shortening the
menu label silently rewrote the footer too: the footer has no width pressure,
and "Mapa" / "Carte" read worse there than "Mapa del Código" / "Carte du code".

Split into a `footer.code_map` key carrying the descriptive label, leaving
`nav.code_map` free to be as terse as the menu track demands. Ukrainian is
identical in both (`Карта коду`) because that change was a translation
improvement rather than a space compromise. `nav.github` stays shared by both
surfaces: "GitHub" is a proper noun, identical in all six locales, and immune to
the width pressure that makes the other keys diverge.

Treat any `nav.*` value as a layout-constrained string. If a second surface
needs the same words, give it its own key.


## Landing-page statistics have one source (0.28.0)

Every figure on `index.html` — proven theorems, lines of Lean 4, Lean modules,
admitted proofs, version, toolchain — is projected from one artifact:
`docs/codebase_map.json` in the seLe4n repository. The kernel's
`scripts/generate_codebase_map.py` emits it, and the kernel's own README
"Current state" table is rendered from the same `readme_sync` block. Reading the
artifact is what keeps the site and the kernel from contradicting each other.

### What went wrong

The site published `8,472` theorems, `495,973` lines and `287` modules while the
artifact said `11,000`, `330,569` and `311`. Three independent faults stacked:

1. **The projection was written against a schema that does not exist.** It read
   `readme_sync.lean_version`, `readme_sync.build_jobs`, `stats.*` and a
   top-level `files[]`. The artifact has never carried any of them; the real
   keys are `lean_toolchain`, `production_files`, `production_loc`,
   `proved_theorem_lemma_decls` and `summary.module_count`. Every miss fell
   through to a fallback. Its unit tests passed because their fixtures were
   built in the same invented shape.

2. **The fallbacks were fabrications, not degradations.** `lines` came from
   `GET /languages`, dividing Lean bytes by an empirical constant of 38.
   `modules` came from a git-tree scan of `SeLe4n/Kernel/**` — a third
   definition, 249, alongside the snapshot's 287 and the artifact's 311.
   `buildJobs` was `modules × 2`, and "574 parallel build jobs" appeared twice
   in the page's copy; upstream publishes no build-job count anywhere.
   `admitted: 0` was a literal in the source.

3. **Nothing asserted provenance.** `validate-data.mjs` checked that every field
   had the right type, and it did. A snapshot assembled entirely from README
   prose and byte estimates validated cleanly, so the drift was invisible in CI.
   The fix commit that repaired the projection hand-edited
   `metricsSource: docs/codebase_map.json` into the snapshot without re-running
   the sync, and the wrong numbers shipped under a label claiming otherwise.

A fourth fault was latent: each `locales/*.json` bakes the metric literals into
its translated HTML, because `data-i18n-html` replaces an element's innerHTML
wholesale. Those copies said `546` build jobs while `index.html` said `574`.

### The invariants now

- **The browser derives nothing.** `assets/js/site.js` fetches
  `data/site-data.json` and renders it. The five GitHub endpoints, the README
  parse, the byte estimate and the 30-day `localStorage` cache are gone; the
  legacy cache key is purged on load so returning visitors stop carrying a
  stored snapshot of the heuristics. `index.html` sets `connect-src 'self'`,
  which makes this a rule the browser enforces rather than a convention.
- **Substitution stays inside the artifact.** A metric may fall back to another
  key of the same artifact; it may never fall back to a source outside it. When
  a required key is missing, `canonicalMetricsIssues()` aborts the sync and
  names the statistic it feeds, so an upstream schema change is a red build.
- **Scope is production Lean.** `proved_theorem_lemma_decls` is production-only
  by construction upstream, so modules (`production_files`) and lines
  (`production_loc`) are taken production-only too. The three headline figures
  describe one corpus. `metricsScope: "production"` records the decision in the
  data. Since 0.30.0 the corpus also leaves out the in-tree testing framework
  (§"Scope: the in-tree testing framework is not production" below), which is
  why the figures sit below the kernel README's and the landing page says so.
- **Provenance is checkable.** The snapshot carries `metricsSource`,
  `metricsScope`, `sourceRepo`, `sourceRef`, `schemaVersion` and `sourceDigest`,
  and `validate-data.mjs` pins the first four to exact values. `commitSha` and
  `updatedAt` come from the artifact's own `repository.head` — the commit the
  statistics were *measured* at, not the tip of `main`.
- **Every literal copy is stamped from the snapshot.**
  `apply-static-values.mjs` rewrites `index.html` and all six locale bundles,
  and `static-values.test.mjs` fails if the committed tree drifts. Counts are
  comma-grouped identically on both sides so hydration does not visibly rewrite
  a figure.
- **The version is the one figure taken from outside the artifact**, because
  the artifact has none: `readme_sync.version` mirrors `lakefile.toml`, as do
  the README badge and `rust/Cargo.toml`. Reading the mirror published a mirror
  of a mirror, so `readProjectVersion()` reads the declaration from the same
  pinned checkout and `canonicalCrossChecks` reports any disagreement.
- **Four figures are counted off the digest-verified sources**, which the
  artifact's inventory cannot answer on its own: `operations` (constructors of
  `inductive OperationId`; the key was `syscalls` through website 0.39.4, and
  the type `SyscallId` through kernel 0.38.23), `externs` (`@[extern …]` declarations), and the two
  enforcement-boundary sizes, read from the `.length = N` statements the kernel
  proves by `rfl` (`provedLength()`). Reading the theorem rather than a
  sentence about it is what upstream's own docstring asks for. (A fifth,
  `frozenSyscalls`, went with the frozen stack in kernel 0.37.197.)
- **A table that enumerates a counted surface is held to the count.** The API
  Surface rows are hand-written (each names its implementing file), so
  `static-values.test.mjs` requires them to list every number in
  `site-data.json#syscallNumbers` exactly once. They stopped at ID 34 under a
  lead that said "All 41". The list is `OperationId.toNat` of each constructor,
  read from the same source as the count (`syscallSurfaceNumbers`); the test
  expected the range `0 … syscalls-1` until 0.37.19 retired `lifecycleRetype`
  (ID 8) without renumbering, leaving 47 syscalls numbered 0–47; 0.37.32 retired `tcbSetFaultHandler` (ID 34) the same way, leaving 46.
  Since 0.37.33 (WS-SX SX7) `OperationId.toNat` is internal: x7 carries one of
  seL4-MCS's eleven syscalls and x1's invocation label selects the operation.
  The rows now carry `(label N)` and the test holds them to
  `site-data.json#invocationLabels` (`OperationId.label?`, read by
  `syscallInvocationLabels`), with one `<code data-op>` entry per operation, so
  the count and the label list are both checked.
- **The footer and the sitemap are stamped as well.** The no-JS footer read
  "Commit main · Updated live from repository" on a page whose CSP forbids
  contacting the repository; `apply-static-values.mjs` now writes the
  snapshot's `commitSha` and its date (as `site.js` renders it in English), and
  the `lastmod` of `/` and `/map.html` in `sitemap.xml` from `generatedAt`.
- **`niSteps` is a coverage check, not a count.** The security card says every
  kernel step has its own non-interference proof, so `nonInterferenceCoverage()`
  pairs each constructor of `NonInterferenceStep` with a
  `nonInterference_perCore_<step>` theorem and the sync refuses to publish a
  figure when a step has none — the claim and the number cannot drift apart.
- **The architecture diagram's own figures are projected too.** `subsystems`
  holds `{key: {modules, theorems}}` per layer, over the same corpus as the
  headline counts, addressed as `data-live="subsystem.<key>.modules"`. Ten of
  the twelve hand-written labels had gone stale by 0.31.0. `validate-data.mjs`
  reconciles each layer against the code map's graph, so the two pages cannot
  describe different kernels.
- **Deep-link line anchors are stamped, not maintained.** `sourceAnchors` maps
  `path → label → line` for every anchored blob link the page carries; sixteen
  of thirty-seven pointed at unrelated code by 0.31.0. The sync discovers the
  links by reading the committed page, so adding one needs no pipeline change,
  and a label it cannot resolve is reported rather than repointed — a
  declaration that moved file is an editorial decision. The href names the
  commit the line was resolved at (`sourceAnchorRef`) rather than `main`,
  because the unpinned sync walks back from `main`'s head when that commit has
  no readable codebase map yet (0.39.3), and a line resolved there is not a
  line on the branch tip.
- **A coverage claim is gated on coverage.** The page says the Rust wrappers
  cover all the syscalls; `syscalls` counts Lean constructors and cannot see
  `sele4n-sys`, so `assertOperationWrapperCoverage()` checks the correspondence
  and fails the sync when a syscall has no wrapper. The figure stays
  canonical-or-absent — the Rust inventory gates publication, it derives
  nothing.
- **`admitted` is derived, not asserted.** It counts `axiom` declarations plus
  declarations whose `called` list reaches `sorry`/`sorryAx`, and returns
  `undefined` rather than a published `0` when the artifact carries no
  declaration inventory — an absent inventory is not evidence of zero.

### Consequences accepted

The page no longer states a build-job count; the Tier 1 and quick-start copy
cite the canonical Lean-module count instead, in all six locales. Statistics are
now as fresh as the last CI sync, which runs weekly and on every upstream
release via `repository_dispatch` — in exchange, a visitor no longer downloads
574 KB of canonical map to read six integers, and no render path can produce a
figure the kernel never asserted.


## One pipeline, one revision (0.29.0)

`scripts/sync-upstream.mjs` replaced `sync-site-data.mjs`, `sync-map-data.mjs`
and `sync-trace-data.mjs`. One shallow clone of seLe4n produces all three
bundled snapshots.

### What went wrong

Three scripts fetched upstream independently, and they drifted apart on both
axes.

**Different revisions.** `site-data.json` was generated at one commit and
`map-data.json` at another. Nothing detected it; `validateCrossFile` only warned
when their `generatedAt` timestamps were more than fourteen days apart.

**Different methods.** Both derived module and theorem counts, by different
rules over different corpora. The map enumerated `SeLe4n/**/*.lean` and counted
theorems with a line regex; the landing page read the canonical artifact. So the
two pages quoted different figures for the same kernel — 287 modules and 9,698
theorems on `map.html`, 311 and 11,000 on `index.html`.

### The shape now

```
git clone --depth 1 seLe4n@main
  └─ docs/codebase_map.json  ─┬─→ data/site-data.json          (landing page)
     Lean sources            ─┤   data/map-data.json           (code map)
     docs/execution-traces.json ─→ data/execution-traces.json  (simulator)
```

- **The checkout is verified before anything is written.**
  `source_sync.source_digest` is recomputed over the checkout and must match,
  so nothing is ever built from a blend of two revisions. Through 0.39.2 the
  artifact was committed at one commit after being generated at another, and
  on a mismatch the sync fetched the commit the artifact named and
  re-verified there. Since 0.39.3 the map comes from the kernel CI's artifact
  at exactly the checkout's commit (or from the tree, on commits that still
  carry it) and a mismatch fails; see *The codebase map comes from the kernel
  CI (0.39.3)*.
- **Reproducing that digest needs Python's path ordering.** `PurePath` compares
  the parts tuple, so `SeLe4n/Kernel/API.lean` precedes `SeLe4n/Kernel.lean`; a
  flat string compare reverses them because `.` is 0x2E and `/` is 0x2F. Every
  digest mismatched plausibly until this was right, which is a good argument for
  checking a reproduction against known-good data before trusting it.
- **The map graphs the corpus the page counts.** `map-data.json` takes its
  module list and declarations from the artifact's production modules, so both
  snapshots describe the same 311 modules and 10,937 theorems.
- **Each source is used for what it is authoritative about.** The artifact says
  which lines are declarations — its parser tracks nested block-comment depth
  and strips string literals. The Lean sources supply the import graph, which
  the artifact does not record, and the full identifiers behind its truncated
  names.
- **Coherence is enforced, not assumed.** Both snapshots record the same
  `commitSha` and `sourceDigest`, and `validateCrossFile` now fails the build —
  rather than warning — when those, the metrics source, or the module and
  theorem totals disagree.
- **The live refresh is scoped the same way.** `map.js` re-fetches the canonical
  artifact for freshness, and the artifact inventories production *and* test
  modules. Applying it verbatim replaced the 311-module bundle with a
  381-module map — and cached it — so a networked visit to `map.html`
  disagreed with `index.html` while an offline one did not.
  `normalizeCanonicalPayload` now applies the same production scope the
  pipeline does, before it scores candidate payloads.
- **The trace snapshot joins the same revision.** `execution-traces.json` records
  the checkout's commit as `sourceRef`, and `validate-traces.mjs` fails when it
  is not map-data's `commitSha` — see "The Simulator is grounded and
  bundle-only".

### The Simulator is grounded and bundle-only (trace schema v2, then v3)

The Simulator's scenarios are hand-written: the kernel exports no traces yet.
The 0.33.6 fixture had nonetheless been presented as kernel behaviour, and by
kernel 0.36.41 it had rotted with nothing to notice — fifteen cited functions
were off the executed syscall path, one was retired, `cspaceCopy` was said to
need write (it needs grant) and `reply` grantReply (it needs write), a
`declassifyStore` syscall did not exist, declassification was drawn as editing
the flow policy (it appends an audit entry), and the services scenario had no
reachable kernel path.

Schema v2 makes the claims checkable instead of better-worded:

- **Every name is a reference, and the sync grounds it.** Properties,
  invariants, step sources and path stages name declarations as
  `{ name, module }`. `trace-anchors.mjs` resolves each in the pinned checkout
  and stamps `path` and `line`, and checks every syscall, required right and
  `KernelError` against the kernel's own definitions; an unresolved name fails
  the sync. `validate-traces.mjs` cross-checks each stamped line against the
  code map's declarations at the same commit.
- **The page cites proofs, and labels tests as tests.** Each invariant names
  its predicate and preservation theorems; the harness's executable check is
  shown as "test harness, not a proof". Each security property names the
  theorems that state it and, where the theorem is narrower than the slogan,
  says so in a caveat.
- **A refusal is shown as what the type says it is.** A transition is
  `σ → Except ε (α × σ)`, so an error carries no state; a refused step may carry
  event ops only, and the validator and the browser both reject one that would
  change state.
- **Bundle-only.** `run.html` fetches `data/execution-traces.json` and nothing
  else (`connect-src 'self'`): its v1 `localStorage` cache and
  `raw.githubusercontent.com` live refresh are gone. A refreshed document would
  be grounded at a different revision from the links and the narrative written
  against the bundle, and none exists upstream anyway. Source links are built
  only from the stamped fields, through a whitelist (40-hex commit, `.lean`
  path, positive line), so a malformed document cannot place an arbitrary URL.

Schema v3 (the 0.36.121 resync) goes from *names* to *decisions*:

- **One engine.** The fold had been written twice — once in `run.js`, once in
  `trace-analysis.mjs` — with a test keeping them equal. `assets/js/trace-engine.js`
  is now the only copy: plain ES5 with no DOM, loaded by the page before
  `run.js` and evaluated by the Node validator with `new Function`.
- **The trace records effects; the validator recomputes decisions.** A step now
  carries the registers the kernel decodes (x0 CPtr, x1 `MessageInfo`, x2–x5,
  x7), and the state carries the structures the decisions read (per-core run
  queues with their buckets, CNodes with guard/radix geometry and slots,
  scheduling contexts, security labels). So the validator can check, rather
  than believe, that the caller was current, where x0 resolves, whether the
  right was held, whether the flow was allowed, which thread the scheduler
  picks, and that a derived capability attenuates; grounding adds x7 against
  `OperationId.toNat`. Sixteen executable invariant mirrors run over every state.
- **Scenes draw the kernel's structures, not a story about them.** Six scenes —
  kernel path, IPC, scheduler, CSpace, memory, information flow — each a lens on
  the same folded state, all drawn at 1:1 and probed in a browser
  (`scripts/run-smoke.mjs`) for text past the edge on every step.
- **The sandbox uses the same mirrors.** Its eight perturbations are judged by
  `checkState`, the function the validator runs, not by a second set of checks.

Schema v4 (website 0.34.0, kernel 0.37.19) goes from *decisions* to *mechanism*,
and closes the gap v3 left between a resolved name and a relevant one:

- **Three files, one direction.** `trace-engine.js` decides, `run-scenes.js`
  draws, `run.js` controls. The scenes were split out of the controller so that
  "the scenes decide nothing" is a property a test can hold: every decision a
  scene draws is a call into the engine.
- **Whole entries are recomputed.** A timer tick, a reschedule, a yield and an
  interrupt take no argument, so the engine writes the step
  (`timerTickOps`, `rescheduleOps`, `yieldOps`, `interruptOps`) and the
  validator compares op for op. The MCS refill algebra is transcribed from
  `SchedContext/Budget.lean`; a budget charge and a refill release are ops that
  name only their subject, so a trace cannot record a wrong number.
- **The type gate, and gates held to their arm.** `operationTargetAccepted` is a
  stage of its own, before any right. Whether an arm runs a flow gate at all is
  the engine's to say (`flowGated`); v3 let a step record a check its arm never
  makes, and one did (a signal to a queued waiter asked about the waiter too).
- **A theorem is cited for the transitions it is about.** v3 listed
  preservation theorems per invariant and invariants per step, and nothing
  related the two: `timerTick_preserves_…` resolved to a line and was cited for
  every step, while the dispatched path runs `timerTickOnCore`. Each
  `preservedBy` entry now names its `subject`, the transitions it `covers` and
  the bundle it proves the predicate `within`, and `checkProofCoverage` holds
  each claim to the bundled call graph of the same commit. Where the kernel has
  no per-core theorem for a predicate at this revision, the entry says so
  (`scope`) and the page shows "holds", not "preserved".
- **What cannot be transcribed is left out and named.** Scheduling-context
  donation, priority inheritance, bound-notification delivery and a yield on a
  bound context are not modelled; the scenarios avoid them and the spec lists
  them (`SIMULATOR_SPEC.md` §4.10).

The design is specified in `docs/SIMULATOR_SPEC.md`; the kernel-side contract
in `docs/UPSTREAM_TRACE_EXPORT.md`.

### Two upstream defects this surfaced

**`readme_sync.proved_theorem_lemma_decls` over-counts.** The artifact states
its theorem total twice by two methods. The declaration inventory is built with
nested `/- -/` depth tracking and string stripping; the `readme_sync` figure is
a bare per-line regex over raw lines that also accepts only `private` among the
declaration modifiers. Reconciled against the sources at the artifact's own
commit:

```
10,937  comment-aware production theorem/lemma declarations
  + 78  prose lines inside doc comments, where a sentence wraps onto a line
        beginning "theorem is retained for backward compatibility…"
  - 15  real declarations the regex misses (protected/noncomputable, multi-line
        attributes)
= 11,000  readme_sync.proved_theorem_lemma_decls
```

All 78 sit inside block comments or docstrings. The site publishes the
inventory: it is the accurate figure, it comes from the same artifact, and it is
the only one the code map can also produce. `canonicalCrossChecks()` reports the
divergence on every sync so it stays visible until upstream fixes the generator.

**Declaration names are truncated.** `_extract_names` splits the head at the
first `:` and tokenises with a class that excludes `?`, so
`ofErrorLabel?_zero` and `ofErrorLabel?_none_of_lt_base` are both recorded as
`ofErrorLabel` — 229 of 10,937 production theorems (2.1%), and 145 collisions
that would have hidden one of each pair from the interior explorer. Since the
digest has already proved the checkout is the artifact's corpus, the pipeline
reads each identifier back from its own source line, adopting the result only
when it *extends* the recorded name.

*Later (schema 2.0.0):* the generator reads Lean by tokens and records every
name whole, with its `full_name`, so the read-back is gone. See "The artifact
reads Lean by tokens" below.

### `Main` versus `main`

`Main.lean` is the kernel entry module and part of the canonical production
corpus, but `map.js` filtered module names case-insensitively against the git
refs `main`/`master`/`trunk`/`refs`/`heads` and also required a dot. Both rules
rejected `Main`, so the map graphed 310 modules while the page said 311. The
guard is now case-sensitive — capitalisation is exactly what separates the Lean
module from the branch it lives on — and a dotless name is accepted when it
reads like a module. The branch-ref pseudo-modules are still filtered.

## Bundling the declaration call graph (0.29.0)

`data/map-data.json` now carries `moduleMeta[].symbols.callGraph` — each
declaration mapped to the identifiers it references. 14,405 entries, 119,506
edges.

The runtime already read that field in three places (`normalizeMapData`, the
incremental refresh path, and the `localStorage` round-trip); the bundled
snapshot simply never populated it. So the declaration-context flowchart — the
map's outgoing-calls and incoming-callers view — was empty until a live GitHub
fetch of the 574 KB canonical map completed, and empty for good with no network.
Deep-linking to a declaration offline rendered one node and "This theorem has no
detected internal call relationships."

### Why inline, and not something cleverer

The graph adds 2.60 MB raw / 262 KB gzipped. Three encodings were measured on
the real corpus before choosing:

| encoding | added raw | added gzip | parse |
|---|---|---|---|
| inline `callGraph` (the shape the runtime reads) | 2.60 MB | 262 KB | 32 ms |
| global string table + integer rows | 1.09 MB | 239 KB | 23 ms |
| interned call targets only | 1.31 MB | 252 KB | 28 ms |

Interning more than halves the raw file, and it does cut parse time, but it
saves only **23 KB gzipped** — gzip already captures the repetition, because the
graph is 119,506 references to about 10,000 distinct names. Dropping the derived
`symbols.theorems`/`functions` arrays (which the runtime reconstructs from
`byKind` when absent) saves another 21 KB on the same principle.

Neither buys enough to justify inventing a format, writing a decoder in
`map.js`, and keeping writer and reader in sync — particularly when the plain
shape is one the runtime already consumes and no code has to change. The
measurement is recorded here so the next person does not re-derive it, or worse,
assume interning would help and ship the decoder.

Set against what it replaces, the trade is favourable: 262 KB gzipped bundled,
versus a 574 KB gzipped live fetch that only arrived after page load and not at
all offline.

### Derived copies are no longer shipped

The snapshot used to carry three things the runtime can derive and in every
case did derive: `symbols.theorems` and `symbols.functions` (exact, ordered
copies of `byKind.theorem`+`lemma` and `byKind.def`+`abbrev`+`opaque`+`instance`),
`importsTo` (the runtime rebuilds reverse edges from `importsFrom`), and an
empty `byKind` array for each of ~40 interior kinds a module does not declare
(12,198 of them). `symbolsFromDeclarations` no longer emits them, and
`validate-data.mjs` rejects each so they cannot come back. At 96f442d the
bundle went from 6,759,050 to 5,458,509 bytes raw and from 679 KB to 632 KB
gzipped (level 6), with the remaining content byte-for-byte equivalent.

### The call graph moved to its own file

After the derived copies went, the call graph was two thirds of the bundle, and
only the declaration view reads it. `splitCallGraph()` now writes it to
`data/map-callgraph.json` with the snapshot's provenance, and the runtime
fetches it on the first declaration view (at boot, beside the snapshot, for a
`decl=` deep link). At 96f442d: `map-data.json` 1,801,920 bytes raw / 274 KB
gzipped, `map-callgraph.json` 3,667,073 / 379 KB. A module-view visit now
downloads 274 KB instead of 679 KB; a declaration visit downloads 653 KB in two
requests. The "inline, not interned" measurement above still holds for the
graph's own encoding.

### Two details the data forced

- **The graph is keyed by the recovered names.** Call-graph keys and symbol-list
  names come out of the same pass over the same declaration, and
  `validate-data.mjs` asserts every key appears in its module's `byKind` lists.
  The runtime resolves a declaration through `byKind` (`declarationIndex`) and
  its calls through `callGraph` (`declarationGraph`), so a name in only one is a
  lookup that silently dies.
- **Name collisions collapse, and that is correct here.** The artifact records
  short names, so `refl` in three namespaces of one file is three declarations
  under one key — 177 such collisions. Later wins. `map.js` keys its merged
  graph by bare name globally and collapses them the same way, and its own live
  path assigns last-wins too, so bundled and live agree. Qualifying the names is
  not available: the `called` targets are recorded unqualified as well, and
  every lookup would miss.
  *Later:* collisions **across** modules no longer collapse. A deep link to
  `leaves` in `BarrierComposition` showed `TlbCacheComposition`'s declaration
  with the first one's line and both modules' callers, because the forward
  graph kept the last module, the index the first, and the reverse graph
  merged them. The runtime now indexes declarations per module
  (`declarationsByModule`), records each caller's module beside it in the
  reverse graph, and resolves a bare call target from the calling module (own
  declaration, then a direct import, then the first declarer). Collisions
  inside one module still collapse, as the data records them.
  *Later (schema 2.0.0):* neither collapses. `called` names full names, so
  the sync places every target exactly and the listed names are unique per
  module — see "The artifact reads Lean by tokens".

## Production scope narrowed to the kernel (0.30.0)

### Scope: the in-tree testing framework is not production

The artifact's production definition is every module outside `tests/`, which
includes `SeLe4n/Testing/` — eight modules of harness, fixtures, invariant
checks and state builders that ship in the library tree. Asked directly, the
project owner chose to exclude them from production for the map and the landing
page together, accepting the change to the published figures:

| | before | after |
|---|---|---|
| modules | 311 | 303 |
| theorems | 10,937 | 10,929 |
| lines | 330,569 | 325,346 |

`lines` needed care. The artifact records `production_loc` for its own scope
and nothing per module, and the rule is that a metric never comes from outside
the artifact. The subtraction is anchored to the canonical figure: the eight
files' physical lines are measured on the digest-verified sources — the corpus
the artifact describes — and subtracted from `production_loc`. That is sound
only if the artifact's count uses the same method, so `canonicalCrossChecks`
recomputes `production_loc` over the artifact's own files with the same
counter and reports if it ever stops matching (today it matches exactly:
330,569). Without a line counter, `siteMetricsFromCodebaseMap` omits `lines`
and the sync refuses to publish, rather than quoting the wider scope.

The artifact's self-consistency notes keep reading the artifact against its
own scope (`production_files` 311, the 11,000 regex tally against 10,937), so
the narrowing shows up as a documented subtraction rather than as a
disagreement. `validate-data.mjs` rejects any map module under `tests/` or
`SeLe4n/Testing/`.

The kernel's own README table is rendered from the same artifact at its wider
scope, so the two sites quote different totals for the same commit. Rather than
leave a reader to reconcile them, `index.html` carried one sentence under the
hero stats (`hero.scope_note`, in every locale) saying the framework is
excluded. It was taken out of the hero in September 2026, and its unused
locale keys and style went with the 0.36.121 audit.

### Reproducible regeneration

`SELE4N_REF=<40-hex commit> node scripts/sync-upstream.mjs` pins the checkout
to that revision instead of the tip of `main` (a shallow clone, then a fetch of
the commit by SHA). The snapshots still record `sourceRef: main`; `commitSha`
names the exact revision. It exists so a data change can be regenerated and
reviewed against one known upstream commit; the scheduled sync keeps using
`main`.

A pinned run regenerates at the requested revision or not at all: that
commit's codebase map, from its tree or its CI artifact, or a failure. A run
that settled on another revision would silently produce a snapshot of it
while its log said `(SELE4N_REF)`, which a reviewer of the pin would take at
face value. (Through 0.39.2 the unpinned sync recovered from a digest
mismatch by checking out the artifact's generation commit; 0.39.3 removed
that recovery.)

The `lines` subtraction has the same discipline. `productionLocReproduction`
checks that a physical count over the artifact's own production files
reproduces `production_loc`; when it does not, the two figures come from
different methods, `siteMetricsFromCodebaseMap` withholds `lines`, and the
sync refuses to publish with a message naming both numbers. The first
re-landing only warned and published the mixed figure.

## Rust crate inventory in the map snapshot (0.30.0)

The canonical artifact inventories Lean and nothing else, so the code map's
view of the production Rust crates — the user-space syscall wrappers and the
bare-metal HAL — is projected by `scripts/lib/rust-analysis.mjs` from the same
pinned checkout and bundled as `map-data.json#rust`. It is descriptive: crates
in workspace order, each with its manifest facts, per-file item lists and
counts. It feeds no landing-page statistic; the landing page stays
canonical-or-absent. `validate-data.mjs` reconciles every crate total with its
per-file lists and rejects a crate file the snapshot's `files[]` does not list.
`docs/DEVELOPER_GUIDE.md` (§`data/map-data.json`) quotes its measured size.

### What the counts mean

An audit of the first version of this scanner found that its headline
numbers did not mean what the page said they meant. Each rule below records
the correction.

- **`unsafe` sites are counted at any depth and split by test code.** The
  first scanner counted `unsafe fn` and `unsafe impl` at file scope only —
  a method inside an `impl` was never seen — while counting `unsafe { … }`
  blocks everywhere, test modules included, so the HAL's "118 sites" was
  neither a production nor a total figure. `scanRustSource` now recognises
  `unsafe fn` headers wherever they sit (free functions, methods, trait
  items; anchored at the line start so a function-pointer type is not a
  site), `unsafe impl` blocks and `unsafe { … }` blocks, and attributes each
  to `unsafe` or `testUnsafe` by the innermost enclosing item. On the HAL at
  `dcbd1dd` that is 9 functions, 3 impls and 87 blocks in production code,
  and 0, 4 and 20 in test code.
  The seventh round found the one shape the per-line regexes could not see:
  an `unsafe` keyword ending a line with its block, `fn` or `impl` on the
  next. The scanner keeps that token pending across blank lines and counts
  the construct that follows.
- **Test code is decided by the `cfg` predicate.** The first scanner flagged
  any attribute containing the word `test`, so `#[cfg(any(feature =
  "hw_target", test))]` hid a hardware-build constant behind the test
  toggle, and `#[cfg(not(test))]` would have filed the production side of a
  split as test code. `cfgIsTestOnly` parses the predicate: `test` and
  `all(test, …)` are test-only; `any(test, …)` and `not(…)` are not.
  `#[test]` functions, everything inside a marked module or block, and every
  line of an integration-test file are test code; items in it carry
  `test: true`. One three-valued evaluator (`evaluateCfg`) answers both
  questions the scanner asks of a predicate — is it test-only, does it hold
  in every production build — so the two cannot drift apart.
- **Target-scoped dependency tables are kept apart.** The HAL declares `loom`
  under `[target.'cfg(loom)'.dependencies]`, which no ordinary build
  resolves; the first scanner folded it into `dependencies` and the card
  called it an external runtime dependency. `parseCargoManifest` now returns
  such tables as `targetDependencies: [{ cfg, table, names }]`, and
  `externalDependencies` covers unconditional tables only.
- **`deniesUnsafe` is read from the crate root.** A `#![deny(unsafe_code)]`
  in a `src/bin/*.rs` target speaks for that binary, which is its own crate,
  not for the library; the library root (`[lib] path`, else `src/lib.rs`)
  or, for a package without one, its first binary root sets the flag, and
  `cargoTargets` finds those roots the way Cargo does: `src/main.rs`, the
  `[[bin]]` paths, then the conventional `src/bin/<name>.rs` and
  `src/bin/<name>/main.rs` targets unless `autobins = false`. The sixth
  review round found both halves of that: `src/bin/` matched every nested
  file as a root, and a conventional binary never entered the root set, so
  its lint went unread. The lint is parsed, not matched as one spelling:
  `crateDeniesUnsafe` reads the crate's inner attributes in order and splits
  their argument lists, so `#![deny( unsafe_code )]`, `#![deny(dead_code,
  unsafe_code)]`, a multi-line list, `#![forbid(unsafe_code)]` and a
  `cfg_attr` whose predicate holds in every production build all set the
  flag; `warn` does not, a `cfg_attr` conditional on a feature or a target
  is not the crate's policy, and a later `#![allow(unsafe_code)]` lifts an
  earlier deny.
  The seventh round completed the target model: `autobins = false` turns
  `src/main.rs` off as well as `src/bin/`, as Cargo does, `autolib = false`
  turns `src/lib.rs` off, and declared `[[test]]`, `[[bench]]` and
  `[[example]]` paths outside the conventional directories are test roots
  rather than production modules.
- **Dependencies resolve by package identity.** The first inventory compared
  a dependency's table key with the workspace's directory names, so a member
  whose directory is not its `[package].name`, or a renamed dependency
  (`alias = { package = "sele4n-types", path = … }`), would have been an
  external crate. `buildRustInventory` reads every member manifest first and
  classifies an entry as internal only when its `path` — its own, or the one
  it inherits through `[workspace.dependencies]` — resolves to a member's
  directory, which is the one way Cargo resolves a dependency to a member; a
  registry dependency that shares a member's name (`util = "1"`) stays
  external, which the sixth round found the name-based fallback getting
  wrong. Every list carries package identities.
  An `optional = true` entry is compiled only when a feature enables it, so
  it is no unconditional edge: it is listed under `optionalDependencies` with
  its enabling features and the strip draws nothing for it.
- **Attributes bind by one rule at every depth.** Four review rounds found
  the same class of defect in four places: attributes were bound at item
  scope by one flag and below it by another, dropped at `=`, discarded with
  the rest of an inline `#[cfg(test)] mod tests {` line, and read only as
  `#[test]`. Each gap filed `unsafe` sites under production. The scanner now
  has one rule: an outer attribute binds to the next construct at any depth
  — item, associated method, `use`, statement — and the body that construct
  opens is a test region when the attribute is test-only; the `{` that
  opens the body, the `;` that ends the construct, the `,` that ends a
  field, a variant or a match arm, or the `}` that closes the enclosing
  body releases the binding; an `=` completes the header only, and a `;`,
  `,` or `=` inside `(…)`, `[…]` or `<…>` ends nothing. The fifth review
  round found the comma case: a `#[cfg(test)]` field's binding survived its
  struct and marked the next item. `#[test]`, `#[<path>::test]` and a
  test-only `cfg` mark tests;
  `#![cfg(test)]` at the top of a file or an inline module makes the whole
  scope test code.
- **Module files follow rustc's rule in full.** `mod x;` resolves under the
  directory the declaring file owns, one level deeper per enclosing inline
  module (`mod outer { mod x; }` is `outer/x.rs`), or to the file a
  `#[path = "…"]` names; an inline `mod x { … }` names no file, so a
  same-named file elsewhere inherits nothing from it. A crate root —
  `src/lib.rs`, `src/main.rs`, a `src/bin/<name>.rs` or `src/bin/<name>/main.rs`
  binary, or a root the manifest declares with `[lib] path` or `[[bin]]
  path` — owns the directory it sits in, as a `mod.rs` does; any other file,
  a directory-style binary's nested module included, owns a directory of
  its own name. The roots come from the manifest first, so a binary at
  `tool/runner.rs` is a root rather than a module and its lint speaks for
  the package. Test and export status travel down that resolution, export
  status through the inline modules' own visibility as well.
  A test crate root (`tests/<name>.rs`, `tests/<name>/main.rs`, a declared
  `[[test]]` path) resolves `mod common;` beside itself, so the shared
  `tests/common/mod.rs` idiom is a module of the test crates.
- **The scanner's boundaries are designed.** Seven review rounds moved the
  scanner from a line-shaped heuristic to a model of rustc's item, attribute
  and module rules and of Cargo's target, member and dependency rules. What
  remains outside it is deliberate: `pub use` re-exports are not followed,
  `include!`d files are not spliced, macro-generated items are invisible, one
  declaration is read per line, and `unsafe trait` declarations are not
  counted as sites. Each of these would change published figures if crossed,
  so each is a decision for the maintainers rather than a patch.
- **Manifests are read structurally.** The first reader matched Cargo.toml
  line shapes and dropped whatever it did not recognise: a
  `[dependencies.foo]` sub-table, a dotted `foo.path = "…"`, a one-line
  `members = ["a", "b"]`. `parseToml` now reads the TOML subset Cargo uses
  into an object and `parseCargoManifest` takes its facts from that,
  resolving `{ workspace = true }` entries through the root manifest's
  `[workspace.dependencies]`. Packages are discovered at any depth under the
  root and ordered by `[workspace] members` with globs expanded, then the
  packages the workspace does not list; the first inventory looked one
  directory deep and silently published nothing for a nested member.
  A non-virtual workspace — `rust/Cargo.toml` carrying `[package]` as well as
  `[workspace]` — has its root package as a member too, first in order,
  owning the files no nested package does; the first discovery discarded the
  root manifest outright.
  `[workspace] exclude` is honoured: an excluded package is no workspace
  crate even when a member glob matches it, and its files stay workspace
  files.
- **`items` counts declarations.** `impl` blocks have no name or visibility
  of their own, so they are listed in a file's items but not counted;
  `sele4n-types` drops from 87 "items" to 30 declarations. `publicItems`
  counts items declared `pub` whose enclosing inline modules are all `pub`,
  which is what a reader of the crate can reach; the first scanner ignored
  every item inside an inline module.
  Export status is reachability: it starts at the target roots and travels
  only through `pub mod` declarations, so a file nothing declares is
  unreachable and its `pub` items are not public API — until the seventh
  round such a file started as exported.

- **An out-of-line test module is test code throughout.** `#[cfg(test)] mod
  tests;` marks only the declaration; the file it names, `src/tests.rs`, is
  an ordinary module by path. `buildRustInventory` resolves such declarations
  the way rustc does (`childModuleFiles`), closes the set under the modules
  those files declare, and rescans them as test code, so their helpers,
  impls and `unsafe` sites are counted apart from production.
- **`const _: () = assert!(…)` is anonymous.** `_` is not a name; the
  assertion is neither listed nor counted. The first snapshot carried 37
  items named `_`, 33 of them counted as production declarations. A raw
  identifier (`fn r#match`) keeps its prefix, which is the name as written;
  the first scanner captured `r`.
- **Public means reachable.** A `pub` item in a file reached through a
  private `mod detail;` is not public API; `buildRustInventory` now carries
  export status down the module tree the same way it carries test status,
  and `scanRustSource` takes it as `options.exported`. A `#[macro_export]`
  macro is published at the crate root whatever module it sits in, so it
  counts as public without a `pub`; the HAL's four exported macros read as
  private before.
- **A test-only attribute on an associated item counts.** `#[cfg(test)]` on
  a method inside an `impl` or `trait` never reached the item scanner, so an
  `unsafe fn` or `unsafe { … }` it guarded went to the production counters.
  The scanner now notes test-only attributes at any depth and opens a test
  region at the body they guard.

The scanner remains a line scanner, not a parser: it reads one item header
per line after comments and strings are blanked, skips bodies by brace depth,
and reports items inside inline `mod` blocks with their module path.

## Code map workspace redesign (0.30.0)

The first 0.30.0 landed and was reverted within an hour: the chart rendered
wrong on desktop, and a sentence described a default view the previous release
never had. The redesign is re-landed here with the audit's findings folded in,
and each decision below records what it corrects.

### Default view

The workspace opens on `SeLe4n.Kernel.API` whenever the URL carries no
`module=`. It is the kernel's unified public API — the module's own docstring
calls it "the public entry-point surface for the seLe4n kernel model" — and the
block the landing page's architecture diagram links to, so it is the right
first thing to see; the earlier copy called it "the syscall surface", which is
`SeLe4n.Kernel.SyscallDispatchEntry`'s job. `DEFAULT_MODULE` is declared once;
`defaultModuleName()` falls back to the first module only when the snapshot
lacks the API module.

What the previous release did is worth recording accurately, because the first
0.30.0 got it wrong: it opened on `Main`, the first module after
`normalizeMapData` sorted the inventory by name. Its live tree rebuild then
dropped `Main.lean` — `isLeanModulePath` admitted only `SeLe4n/**` — so the
selection became invalid and `renderContextChooser` fell back to the first
entry of the score-sorted list, `…IPC.Invariant.Structural.EndpointQueueMembership`.
The docs had described that second state as "the default". The tree path now
keeps `Main.lean`; the score heuristic stays out of the default.

### Subsystem-grouped lanes

A lane over the detail budget groups its modules by parent namespace
(`moduleSubsystem`, capped at three segments) and renders one node per group;
clicking a group opens its members in place on a guide rail, keeping the scroll
position. The "+N more" cut survives only in expanded flow mode.

### The chart is never drawn below 1:1

`minimumFlowWidth()` used to return a fixed 1180 for every viewport over
900px, and `.flowchart-svg { width: 100% }` scaled the SVG to fit its column.
That was harmless while the chart spanned the container, and fatal once the
declaration sidebar took 360px of the row: the column was 738–1071px at
1200–1536px, and the chart rendered at 0.58–0.86 with 11px labels painting at
7–9px. Measured on the reverted build:

| Viewport | Chart column | Scale |
|---|---|---|
| 1200 | 738 | 0.578 |
| 1280 | 815 | 0.644 |
| 1366 | 901 | 0.716 |
| 1440 | 975 | 0.779 |
| 1536 | 1071 | 0.860 |
| 1920 | 1199 | 0.969 |

Two rules replace that. The SVG is `width: auto; min-width: 100%` at every
width, so it is never drawn below 1:1 and a layout wider than its frame scrolls
inside `.flowchart-wrap` (the behaviour phones already had). And the desktop
minimum is 900 — the narrowest width at which three lanes stay readable — so
the layout is `max(900, column width)` and the column decides above that. The
two-column breakpoint moved from 75rem to **90rem** (1440px), the narrowest
viewport that leaves the chart a ~900px column beside a 22.5rem sidebar; below
it the sidebar stacks under the chart, as it did below 75rem before. The
pinned sidebar's list height is `calc(100vh − nav − 20rem)` so the sidebar
fits a 720px-tall screen. `scripts/map-smoke.mjs` asserts the rendered SVG
width equals its `width` attribute at 1200, 1280, 1366, 1440, 1536 and 1920,
the sidebar placement on both sides of 90rem, and the pinned sidebar at
1440×720; CI runs it on every push.

### The map cache is bundle-first in practice

`localStorage` allows about 5M UTF-16 units per origin. The serialized map
snapshot is past that, so `setCache()`'s write threw and was swallowed on
every visit, and the schema-4 hydration and retention paths ran only in unit
tests. `setCache()` now returns `false` above `CACHE_MAX_CHARS` (4 MiB of
UTF-16 units) without attempting the write. The cache code stays — it is
correct for smaller snapshots — but the documentation and the design no longer
lean on it: every visit renders the bundled snapshot and then refreshes live.
(Superseded: the cache and the live refresh were both removed later — see
"The code map renders its bundle and nothing else".)

### Plural forms and digit grouping

`t(key, { count })` resolves plural families (`key_one` / `key_few` /
`key_many` / `key_other`, chosen by `Intl.PluralRules`) and groups numeric
values by the active locale; `formatCount()` in `map.js` does the same for the
stats strip. The parity test compares plural forms as families, since Ukrainian
needs four and Japanese one. This replaces strings such as "1 modules" and a
comma hard-coded into every locale.

## Rust crate cards and repository inventory (0.30.0)

The two sections below the workspace render `map-data.json#rust` and the
repository tree. They are the part of the first 0.30.0 that changed most on
re-landing, because most of what the audit found sat here.

### Page structure

`map.html` is three sections in a fixed order — the Lean module workspace,
the Rust production crates, the repository inventory — and
`map-toolbar.test.mjs` asserts the order. The hero above them is one compact
block with a one-line stats strip and jump links to the three sections. The
hero lead no longer calls the crates "user-space" (the HAL is bare-metal,
and the landing page's own diagram says "3 user-space crates") or "beside"
the workspace (they are below it); the inventory lead no longer says "the
production code opens by default" when only the production *groups* do and
every subgroup inside is closed.

### Rust crate cards

Each card reads the scanner's corrected counters. The `unsafe` cell's headline
is the number of sites in production code; a detail line names the non-zero
counters, the item-level `#[allow(unsafe_code)]` exception under a crate-level
deny (`sele4n-abi`), and "+N in test code" from `testUnsafe`. The reverted
build showed one figure per crate that mixed file-scope functions with
test-module blocks; a reader quoting "118 unsafe sites" for the HAL would
have quoted neither its production nor its total count. It now reads 99
sites in production code and 24 more in test code. The crate-level lint stays
a separate fact on the facts line, which also states target-scoped tables
under their cfg ("under cfg(loom): loom") and dev-dependencies as test-only,
so the HAL's "no runtime crate dependencies" no longer sits next to "external
loom".

Content sets a card's height. The grid used the default `align-items:
stretch`, so the HAL's 33-file card set a 3,000px row at 1440 and 1920 and
three quarters of a 3,400px section was blank, with the inventory beginning
4,700–6,300px down the page. `.rust-crate-grid` is now `align-items: start`
and `.rust-crate-files` is bounded like `.rust-item-list` (26rem, scrolling
inside the card). The dependency strip SVG is centred when it is narrower than
its figure and scrolls inside `.rust-dependency-scroll` when it is wider, on
phones as before. The probe asserts no card is taller than 1,400px.

### Repository inventory and retention

`classifyRepositoryPath()` files each of the 866 paths into six groups; the
production groups (Lean by subsystem with module buttons, Rust linking to the
cards plus each crate's support files — manifest, linker script, assembly —
that no card lists) open by default and carry a badge, the rest are closed and
muted. Lists render on first open. Two live-refresh paths would otherwise empty
the section: a canonical refresh arrives with `files[]` reduced to Lean module
paths, and no refresh ever carries a Rust inventory. `retainInventory()` keeps
the previous tree and crates in those cases and records the commit each was
taken at, and the section says so when it differs from the module graph's
commit. The artifact names its own revision as `repository.head.commit_sha`
and has no top-level `commitSha`, so a live canonical refresh once cleared
`state.commitSha` and the note went blank in exactly the mixed-snapshot case
it exists for; `normalizeCanonicalPayload` now adopts the artifact's revision,
and the note states the inventory's own revisions even when the graph's is
unknown.

The Tests group and the scanner's `test` role describe one scope. The first
inventory filed every path under `rust/` as production Rust, so the crates'
integration tests appeared under "Production Rust" while the Tests group
omitted them, although the crate cards listed the same files as test code.
`classifyRepositoryPath()` now takes the snapshot's crate list and groups a
file by the crate whose directory owns it, filing that crate's `tests/`,
`benches/` and `examples/` under Tests as `rustFileRole()` does — so a nested
member groups correctly too — with the conventional `rust/<crate>/` path as
the fallback; the Lean groups follow `isProductionModule`.
`map-runtime.test.mjs` checks both against every file of the bundled
snapshot, with and without the crate list.

Both sections are rebuilt from scratch by `renderInventory()` on every live
refresh and locale switch, and on a networked visit the refresh lands a few
seconds after first paint — exactly when a reader has started opening things.
The reverted build closed whatever they had opened. Every `<details>` now
carries a stable `data-open-key`, `captureInventoryOpenState()` records the
states before the rebuild and `restoreInventoryOpenState()` re-applies them
after; setting `open` fires `toggle`, so the lazily rendered lists come back
as well. The probe dispatches `sele4n:locale-changed` with a group, a subgroup
and a crate file open and asserts they stay open.

The first locale load is a different event from a locale switch: `i18n.js`
translates the static DOM and runs its ready callbacks, but dispatches no
`sele4n:locale-changed`. A non-English locale that arrived after the bundled
snapshot had painted therefore left every generated label — crate cards,
inventory, count labels — in its English fallback. `t()` now records that a
lookup fell back before the locale was ready, `setupLocaleReady()` registers
on `sele4nI18n.onReady()` before anything paints, and the callback repaints
the sections once, only when that record is set; when the locale was ready
first the callback runs at once and nothing repaints. The probe holds the
locale JSON back until after the snapshot has painted and asserts the crate
facts end up in Spanish.

### Rust test items behind a toggle

The owner asked for Rust test code to be viewable rather than only counted.
Test items are bundled with `test: true` and each card with test code carries
a "Show N test items" toggle. The headline counts describe the production
surface; the toggle re-renders that card alone, re-opens the files the reader
had open, lists the flagged items with a `test` tag and adds the test sites to
each file's `unsafe` tag; `validate-data.mjs` reconciles the flagged items
with the per-file and per-crate `testItems` counts. The block's measured size
is quoted once, in `docs/DEVELOPER_GUIDE.md`; the reverted build's documents
quoted three different figures and one of them described a design that had
already changed.

### Count labels

"1 modules", "1 files" and "2 fn · 1 blocks · 0 impl allowed by exception"
were all on the reverted page. Every count label is now a plural family
resolved by `t(key, { count })` — `count_files_one` / `count_files_other`,
four forms in Ukrainian, one in Japanese and Chinese — with `pluralEn()` as
the English fallback, and zero counters are not listed. The i18n parity test
compares plural forms as families.

### Two defects the browser pass found

- A declaration click made right after a search was swallowed. The search
  field's `change` fires on blur — on the mousedown of that click — and ran
  `choose()` → `selectModule()` on the already-selected module, which
  unconditionally repainted the declaration list, so the button under the
  pointer was replaced before mouseup. Re-selecting the current module now
  repaints the sidebar only when it shows another module.
- The same blur path re-resolved the declaration already shown and re-rendered
  and re-scrolled the chart for nothing; `selectDeclaration()` now returns
  early for the declaration it is already on.

Both were pre-existing; the headless probe (`scripts/map-smoke.mjs`) that
found them is checked in and runs in CI so the sequence stays covered.

## One workspace, two languages, one boundary (0.31.0)

0.30.0 answered "what is in this repository" with three sections: the Lean
module workspace, a card per Rust crate, and an inventory of all 866 files. It
answered it well and it answered the wrong question. A reader arriving at a
verified microkernel's code map wants to know how the proofs and the machine
code meet, and three parallel catalogues cannot say that — the Lean half and
the Rust half sat on the same page without a single edge between them.

0.31.0 removes the crate cards and the inventory and puts the Rust codebase
*into* the workspace, behind a scope toggle, with the boundary between the two
languages drawn as directed edges.

### The scope toggle

Three readings — `lean`, `both` (the default), `rust` — chosen by a radiogroup
in the toolbar and carried in the URL as `scope=`. `both` is the default
because the page's subject is now the unified production map, and because for
any given Lean module the combined reading is a strict superset of the Lean
one: 280 of the 303 modules have no counterpart on the other side and render
identically. Existing `?module=` links keep working and gain context rather
than losing it.

Switching scope keeps the selected node when it survives the switch and falls
back to that scope's own default when it does not, so narrowing from a Rust
node to `lean` lands on `SeLe4n.Kernel.API` rather than on nothing.
`DEFAULT_MODULE` is untouched: every scope that carries Lean still opens there.

### A Rust node is a source file

The alternative was a node per crate, which gives a four-node graph and a
sidebar that would have to flatten 814 items with no structure. A node per
production source file gives 63 nodes, a real module tree, and a declaration
sidebar that is the direct analogue of the Lean one — the file's items with
their kind, visibility and line.

Addresses are the Rust module path (`sele4n-abi::args::cspace`), with a crate's
library root as the bare crate name. A target that is its own crate root — a
binary, the build script — takes that target as a path segment
(`sele4n-hal::bin::rw_lock_oracle`) and the node says which kind of target it
is, so the segment is never read as a module of the library. Test targets are
not nodes at all: production code is the map's subject, exactly as the Lean
scope leaves out `tests/` and `SeLe4n/Testing/`.

A leaf module declares nothing, which would leave its right lane empty and the
crate unbrowsable from it. It shows its siblings instead — the modules its own
parent declares alongside it — with the edges drawn from that parent, because
that is who declares them. Drawing them from the centre would have asserted a
relation that does not exist.

### The boundary is derived, and its direction is not a guess

The first design was symmetric: match declarations that share a name and draw
an undirected "correspondence" lane. The data turned out to carry more than
that. `SeLe4n.Platform.FFI` declares 73 `opaque` declarations, and 68 of them
match a `pub fn ffi_*` in `sele4n-hal::ffi` once case convention is normalised
away. An `opaque` Lean declaration has **no Lean body** — its implementation is
necessarily elsewhere. That is not a correspondence; it is a call, and its
direction is legible from the Lean side's own kind.

So the model reads the relation off the Lean declaration:

| Rust | Lean | relation | direction |
|------|------|----------|-----------|
| `pub fn` | `opaque`, `axiom` | `implements` | Lean → Rust; the kernel calls down into the HAL |
| `pub fn` | `def`, `abbrev` | `invokes` (user-space crate) | Rust → Lean; the wrapper calls up |
| `pub fn` | `def`, `abbrev` | `mirrors` (the HAL) | neither; spec and machine code either side of the seam |
| type / constant | any | `shares` | neither; the data that crosses |

Only `implements` is certain from the data alone. The other three are labelled
as what they are and never as a call — `mirrors` in particular is a *name*
shared one hop either side of the FFI seam (`sele4n-hal::cpu::idle_wait` and
`Runtime.idleWait`), not evidence that one calls the other.

The chart honours that distinction in two places it did not at first. Each
relation gets its own band, colour and legend row: `mirrors` was folded into
`shared` and so came out labelled "definitions shared across the boundary",
which says the two sides hold one definition when in fact they hold two
implementations of one contract. And an arrowhead is a claim about direction,
so `BRIDGE_UNDIRECTED` names the two relations that make none and
`drawFlowEdge()` omits `marker-end` for them — a shared `ThreadId` drawn with
an arrow reads as a call that does not happen.

Distinguishing `invokes` from `mirrors` needs one fact the scan cannot supply:
which side of the kernel a crate sits on. `RUST_CRATE_STRATUM` states it for
the four crates, restating what their own manifests say of themselves ("Safe
high-level syscall wrappers", "ARM64 Hardware Abstraction Layer"). It is
declared as editorial, it only ever decides how a matched *function* is
labelled, and a crate it does not name is "shared" — no direction rather than a
guessed one. The alternative, inferring the stratum from the crate description
by regex, would have been a heuristic dressed as a derivation.

Two narrowings keep the match honest. The Rust side contributes only `pub`
production items of a nameable kind: `impl` blocks and `mod` declarations are
named after other things, and a private helper sharing a name with a Lean
declaration is not a mirror by contract. Without the `pub` filter the seam also
picked up `fn main` in the HAL's build script against `Main.main` — a
coincidence, and the kind of thing a denylist would have had to paper over.

The result on the bundled snapshot is 194 links over 48 module pairs. Both
readings index the same edge objects, so the Lean view and the Rust view of one
edge cannot drift apart. An edge names the declarations behind it rather than
counting them, because the names are the evidence a reader needs to check the
claim.

### What the removed sections took with them, and what they did not

The crate cards' counters survive as node summaries — `rustUnsafeSummary()` and
`rustUnsafeDetail()` are unchanged, so the crate lint and the counted sites
stay apart, and production and test sites stay apart. The target-scoped
dependency tables keep their cfg. What is gone is the file inventory: 866 paths
grouped six ways, with `classifyRepositoryPath()`, `buildRepositoryInventory()`
and `crateSupportFiles()` deleted along with it. `retainInventory()` stays,
because the Rust inventory must still survive a live refresh that carries none.
(It went with the live refresh itself; see "The code map renders its bundle
and nothing else".)

The sidebar's listing count and the snapshot's `productionItems` are two
different quantities — an `impl` block is listed but never counted — so they
live in different places: the node summary quotes the snapshot's figure, the
sidebar's stays inside the sidebar.

### Chart chrome, localised

Adding a localised boundary band next to hard-coded English lane labels would
have shipped a chart in two languages. Every visible label in all three charts
— lane labels, "+38 more imports", "Return to Compact mode", both legends — now
goes through `t()`, looked up once and used for both the node's measurement and
its painting, because a translated label measured at its English width wraps
wrongly. Node tooltips and the SVG `aria-label` summaries are still English;
that is a pre-existing surface, called out here rather than half-converted.

### What the browser pass found

- The Rust sidebar opened on an empty Types tab, because the remembered group
  defaulted to a real group key and a crate root declares only modules. The
  remembered Rust group now starts unset, so the first non-empty group opens.
- The `pub` chip on sidebar items measured 8px wide and its text spilled out of
  it. Read as a flex line squeezing the chip, and answered with `white-space:
  nowrap`; the 8px was something else, and the chip stayed broken. See "The
  card's prose bullet stops at the card's own list" below.
- The scope buttons were 36px tall on a phone against the 2.6rem every other
  control on that toolbar gets. A `min-height` on the strip does not reach a
  stretched child; it belongs on the button, which is the tap target.

## The card's prose bullet stops at the card's own list (0.32.0)

Every public Rust declaration in the code map's sidebar showed its `pub` chip as
a green sliver under the row's left border, the word itself spilling out of it
and across the name. The chip was never a chip: `style.css` gives a card's list
items a bullet —

```css
.card ul li::before { content: ""; position: absolute; left: 0; top: 0.7rem;
                      width: 6px; height: 6px; border-radius: 50%; }
```

— and the workspace is one `<article class="card">`, so that rule reached the
sidebar's `<ul>`. `map.css` re-generated the same pseudo-element with `content:
"pub"` and its own colour, padding and radius, at a weight that won every
property it named. It named no geometry. The chip kept `position: absolute; left:
0; top: 0.7rem; width: 6px; height: 6px` from the bullet: a 6px box, out of
flow, at the row's bottom-left corner, with three letters of 9px text overflowing
it. 0.31.0 read the 8.3px computed width as a flex line squeezing the chip and
answered with `white-space: nowrap`; an out-of-flow box is not a flex item, so
that changed nothing.

The fix is at the base rule, not the override. Prose bullets now apply to a
card's own list — `.card > ul > li` — and stop at the first nested widget that
happens to be a list. Every bullet list on the landing page is a direct child of
its card, so all five pages render identically (verified by full-page screenshot
comparison, dark and light, 1440px and 390px); the two list widgets inside
`map.html`'s card stop inheriting prose. The chip declares no box at all now: it
is an ordinary flex item, measured from its own text.

The same leak was quietly rewriting the module search listbox, which had been
undoing it one property at a time and losing the ones it never named:
`.module-search-option`'s `padding: 0.4rem 0.5rem` lost to the bullet rule's
`0.25rem 0 0.25rem 1.25rem`, `.module-search-option-decl`'s 2px accent border sat
behind a dot at `left: 0`, and `.card ul`'s `margin-top: 0.75rem` beat the
listbox's own `margin: 0`, dropping the popup 12px below the field it belongs to.
All three were corrected by the same scoping change.

Two probe assertions came out of it, because neither symptom was visible to the
checks already there:

- `map-smoke.mjs` measures the chip through `getComputedStyle(li, '::before')`
  — in flow, at least as wide as two of its own glyphs and as tall as one, with
  the name starting clear of it. The existing "nothing is clipped" reading
  compares `scrollHeight` against `clientHeight`, and generated content in an
  absolutely positioned box contributes to neither: it stayed green for a whole
  release while the chip was broken.
- It also reads the search listbox while it is open: rows carry no marker and
  keep their own inset rather than a prose indent.

Both fail against the pre-fix stylesheet, which is the only evidence that they
test anything.

### The stylesheet's own record, brought up to date

Four comments in `map.css` described a page that has not existed since 0.31.0,
and one described the rule it sat above incorrectly. Comments are the only
record of why a declaration is there, so a wrong one is worse than none:

- The file header listed a four-part layout — hero, "Lean module workspace",
  Rust crate cards, repository inventory. Two of those sections are gone and
  the workspace serves both languages; it now says so.
- The `content-visibility` override's rationale turned on a click path through
  the removed inventory. The mechanism it guards against is real and unchanged
  (a skipped section reports its placeholder height, so a scroll across it
  lands short and jumps when it renders), and measurement at 1440×900 and
  390×844 confirms the optimisation buys nothing on a two-section page, so the
  rule stays with the reason it actually has.
- `.map-stats-row` was laid out as "stats on the left, jump links on the
  right": `justify-content: space-between`, a gap and `flex-wrap` across two
  children. The links went with the sections, so those four declarations had
  been describing a layout with one child in it.
- `.flowchart-svg` carried two stacked comments, the first claiming
  `min-width: 0` against a rule that sets `min-width: 100%`, and attributing
  the chart's width to the viewBox. `createFlowSvg()` sets `width`/`height`
  attributes alongside a viewBox of the same numbers; the merged comment says
  that.
- The screen-reader utility was declared twice, identically, in `style.css`
  (`.visually-hidden`) and `map.css` (both spellings). `style.css` now carries
  both spellings and `map.css` carries neither — one definition for every page.

Verified as a no-op: every rendered pixel of `map.html` is unchanged at 1600,
1440, 1180 and 390px, in both themes and all three scopes, and so are
`index.html`, `run.html` and `404.html` (screenshot comparison run through a
pixel diff, since PNG encoding alone is not byte-stable between runs). The
browser parses one rule and 38 declarations fewer from `map.css` and exactly as
many from `style.css` — the removed duplicate and the four inert declarations,
and nothing else lost to a typo.

## The code map renders its bundle and nothing else

`map.html` boots on one same-origin request: `data/map-data.json`, normalized
and rendered. Through 0.32.0 it then refreshed live — on boot (forced, past
the cooldown), on every `focus`, `visibilitychange` and `online`, and on a
90-second poll — and every one of those refreshes did harm:

- It downloaded the upstream `docs/codebase_map.json` (10.2 MB raw, 722 KB
  gzip) with a cache-busting query, so the HTTP cache never helped.
- The bundle's `commitSha` (the checkout) never equals the artifact's
  `repository.head.commit_sha` (the commit that generated it), so the
  "already synced" check always failed and the artifact was applied: Import
  Edges 1,139 → 0, Linked Pairs 1 → 0, and source links moved to the older
  commit.
- The artifact carries no import edges, so `enrichSparseMapData` then fetched
  every Lean file (345 requests) from `main` HEAD — another revision again —
  and regex-derived the imports, swallowing each failure. Offline, or with the
  CSP blocking GitHub, the status line instead reported "Refresh failed;
  showing cached data" in the error style over a perfectly good bundle, after
  also trying the commits and tree APIs.
- The `localStorage` snapshot cache never fit the quota; persisting it cost a
  ~150 ms `JSON.stringify` per refresh that was then discarded.

That was a second data pipeline, which "One pipeline, one revision" forbids,
and the weekly `sync-sele4n-data.yml` workflow already keeps the bundle
current through the real one. So the canonical fetch, the tree/blob/compare
rebuilds, the polling and its triggers, the cooldown metadata, the cache, and
the retained-inventory provenance (which existed only because a refresh could
leave the Rust half a commit behind) are gone. Both halves now always share
`state.commitSha`, and `nodeSourceRef()` links at it.

Guards: `connect-src 'self'` on `map.html`, pinned with `index.html`'s by
`csp-html.test.mjs`; `map-runtime.test.mjs` asserts `map.js` names no GitHub
API host, calls `fetch()` once (in `safeFetch`, `mode: "same-origin"`) and only
with named `data/*.json` endpoints; `map-smoke.mjs` fails on any request that
leaves the origin. The status line names the snapshot's commit
(`map.status_snapshot_commit`) or says the snapshot did not load
(`map.status_load_failed`), and is repainted when a late locale lands.
`purgeLegacyStorage()` removes the two retired storage keys from returning
visitors.

## Dense declaration lanes

A hub declaration has more neighbours than a chart can hold. `SystemState`
is called by 10,374 declarations in 221 modules (`st` by 9,728, `ThreadId`
by 5,683), and the declaration view's "+N more → expand to show all"
control drew every one of them: 10,413 nodes, 160,823 DOM elements and an
SVG 974,159px tall, built in one 3.4 s task. Every caller lookup also
re-resolved the whole reverse list, once per lane node, for the node's own
`←N` count.

A lane is now a bounded tree (`buildDeclarationLane`):

- up to `DECL_LANE_FLAT_LIMIT` (12) matches, every declaration, flat;
- up to `DECL_LANE_GROUP_LIMIT` (12) modules, one group per module;
- otherwise one group per subsystem (`moduleSubsystem`), each opening onto
  its modules; the selected declaration's own module is hoisted out in front.

A group opens in place onto a page of `DECL_LANE_PAGE` (20) members and a
"+N more · show the next 20" control. Nothing draws more than
`DECL_LANE_NODE_BUDGET` (150) nodes in one lane; past it the lane ends in a
note saying how many declarations it did not draw and how to reach them
(close a group, or filter). The filter in the breadcrumb narrows both lanes
by declaration or module name before the tree is built, so every group count
describes what matched, and the lane labels carry `matched / total`. The
filter input is one element kept across redraws, so the caret survives the
debounced re-render; Escape clears it.

A grouped lane draws one spine (`drawLaneSpine`) instead of a curve per
top-level entry: once a group is open the remaining entries sit thousands of
pixels below, and a curve to each crossed every node stacked in between. The
arrowheads keep their meaning — onto each callee, onto the selected node
from the callers. The selected node is centred on its lanes only while they
are short; it stays within the first screen of a tall lane.

`declarationCallerRefs` is memoized per index identity (the reverse graph,
the module indexes and the import map), so a new snapshot or call-graph load
starts it afresh, and it returns copies so no caller can corrupt it.

Measured at 1440px: the closed `SystemState` view draws 27 nodes in a 1,315px
chart; opening the largest subsystem, its largest module and every page there
is stops at 161 nodes with no task over ~110 ms. `map-runtime.test.mjs` pins
the tree's shape, paging, budget accounting and filter; `map-smoke.mjs`
drives the real page through the same steps and reads the budget from
`map.js` rather than restating it.

## The artifact reads Lean by tokens

seLe4n's `scripts/generate_codebase_map.py` read declarations with per-line
regexes and recorded each call as a bare identifier. Measured against Lean's
own environment (every production constant's `declRangeExt` and
`getUsedConstantsAsSet`, dumped from the compiled `.olean`s), it filed 1,075
of 19,408 production declarations under a wrong name, listed 478 `namespace`,
`section` and `variable` commands as declarations, and 22% of its call edges
were not references: a short name matched every declaration of that name in
every namespace, a bound variable matched a declaration sharing its name, and
`x?` matched `x`. The map inherited all of it, and its import heuristic for
placing a bare target could only guess among the wrong candidates.

Schema 2.0.0 (seLe4n `scripts/lean_declarations.py`) lexes Lean, tracks
`namespace`/`section`/`open`/`mutual` scopes and resolves each reference the
way Lean does: innermost namespace first, then the opens, `_root_`, private
names only in their own module, everything else through the import closure.
Each declaration carries `name` (as written, relative to its namespace) and
`full_name`; `called` lists full names, plus `sorryAx` for a `sorry`; a
private declaration carries `private: true`. Against the same environment:
19,309 of 19,408 declarations under their exact full name (95 anonymous
instances left unnamed, 4 macro-generated), call-edge precision 77.8% → 99.0%,
true edges found 122,585 → 134,842.

What the site does with it:

- **`canonicalMetricsIssues` refuses a 1.x artifact.** Its `called` means
  something else, and reading it as full names would drop every edge.
- **Listed names are unique per module.** `siteDeclarationNames()` keeps the
  bare name for the outermost of a colliding group and widens the rest by
  namespace segments of their `full_name`. The 1.x data collapsed 289
  production declarations onto shared keys, losing their calls.
- **Targets are placed by the sync, not guessed by the runtime.**
  `declarationIndexFromModules()` maps each full name to its module and listed
  name (a private one to the caller's own), and `encodeCallTarget()` writes it
  bare when the name alone places it, else `Module#name`. The runtime's
  `callTargetRef()` reads that back; the reverse graph records the named
  module beside each caller (`declarationReverseTargets`). `validateCrossFile`
  fails on a target that lands on no listed declaration, or on a bare one two
  other modules list.
- **The resolveDeclarationName read-back is gone**: no name is truncated any
  more.

On the bundle: 19,046 listed declarations (was 19,509, of which 471 were
scope commands), 134,919 call edges (was 161,737), 1,983 of them qualified.
`SystemState` has 10,712 callers in 223 modules. The call graph is 360 KB
gzipped (was 379 KB).

## One copy of each thing (the 0.36.121 audit)

The resync came with an audit for dead and redundant code. What it removed,
and why each piece could go:

- **Three theme controllers.** `site.js`, `map.js` and `run.js` each bound
  `#theme-toggle`, listened for OS theme changes and kept the `theme-color`
  meta in step, beside `theme-init.js`, which already applied the theme before
  first paint. `theme-init.js` now owns all of it on every page.
- **Two navigation fallbacks that never ran.** `site.js` and `map.js` each
  carried ~240 lines re-implementing `header-nav.js` for the case where it had
  not loaded. Every page loads it first, so the fallback was dead weight that
  still had to be kept in step with the real controller.
- **Runtime link hardening.** Three copies of a function patched
  `rel="noopener noreferrer"` onto `target="_blank"` links after load, which
  covered only what had rendered by then and hid an unhardened link from
  review. `csp-html.test.mjs` now requires the attribute in the markup and in
  every locale bundle.
- **Unreferenced code and strings.** Two functions and five variables nothing
  read (among them three `DocumentFragment`s a comment still described as the
  batching strategy), the `.hero-scope-note` style and its locale key after
  the note left the hero, and six other locale keys no page asks for — in all
  six languages.

Tightened at the same time:

- `img-src` is `'self'` on every page; nothing draws a `data:` image, and
  `csp-html.test.mjs` pins it alongside `connect-src`.
- Locale HTML refuses a protocol-relative `href` (`//host`, `/\host`): an
  external origin that looked like a same-origin path. `isSafeHref` is tested
  directly.
- `sync-upstream.mjs` refuses an artifact whose `repository.head.commit_sha` is
  not a 40-hex SHA before passing it to `git fetch`, where a value starting
  with `-` would have been read as an option.
- The weekly sync runs the simulator probe too, since it rewrites the traces.

## The third audit (0.35.0)

Two audits had been over the site; this one measured before it changed
anything and went where the first two had not: the browser's enforcement of
the policy, the workflows, first paint, and the simulator rebuilt for schema
v4.

### One HTML sink, enforced by the browser

- **`default-src 'none'`**, with every resource type the pages use named
  (`script-src`, `style-src`, `img-src`, `connect-src` `'self'`), and
  `base-uri 'none'`. Under `default-src 'self'` a type nobody had considered
  (a font, a frame, a worker, a manifest) was allowed by inheritance.
- **Trusted Types.** Every page sends `require-trusted-types-for 'script'` and
  `trusted-types sele4n-i18n` (`'none'` on `404.html`, which loads no i18n).
  The locale sanitizer's `<template>` parse is the one place a string becomes
  markup; `map.js` had eight `innerHTML = ""` clears, now `textContent`, and
  `site.js` no longer rewrites the JSON-LD block (it is stamped offline like
  every other figure).
- **The sanitizer adopts what it inspected.** It used to walk a template,
  serialize the survivors and assign the string to the target: a second parse,
  in another context, of text the first parse had approved. No payload was
  found that survives the allowlist and changes meaning on the way, but that
  second parse is the precondition of every mutation-XSS, and removing it
  removes the class. Allowed names count only in the HTML namespace.
  `isSafeHref` also refuses any href containing a control character or
  whitespace, since the URL parser strips tabs and newlines before it reads a
  scheme (`java\tscript:`, `/\t/host`).
- **What a meta tag cannot do.** `frame-ancestors`, `X-Content-Type-Options`
  and `Permissions-Policy` are response headers; in `<meta http-equiv>` the
  browser ignores them, and GitHub Pages sends no custom headers. The tags
  stay as a statement of intent for a host that can send them. Nothing on the
  site is state-changing or authenticated, so framing has nothing to hijack.

### The pipeline

- Both workflows check out with `persist-credentials: false`. The sync job's
  token is supplied to the one `git push`, through `http.extraheader`, after
  `check.sh` and all three probes have passed; before, it sat in `.git/config`
  while a fresh upstream clone was read and a browser ran. Test-time installs
  pass `--ignore-scripts`; each workflow has a concurrency group and each job a
  timeout. `workflows.test.mjs` pins all of it.
- Every path the sync reads out of the checkout goes through
  `checkoutRelativePath()` (no absolute path, no `..`, no backslash, no NUL)
  and `inCheckout()`, and the clone sets `core.symlinks=false`, so a path in
  the artifact or a link in the tree cannot lead a read outside it.
  `isSafeGitRef()` guards `SELE4N_REF`.

### Nothing moves when the data lands

The code map's stats strip and the simulator's header were sized by text that
arrives after first paint. Cumulative layout shift, before and after: map
0.414 → 0.002 (1440px) and 0.150 → 0 (390px); simulator 0.086 → 0 and
0.331 → 0. The strip is a fixed grid; the simulator's containers reserve their
height while `:empty`. A translated locale still shifts by up to 0.07 when its
strings replace the English ones; closing that would mean hiding the page
until the locale loads, which trades a small shift for a blank screen.

### Hub declarations

`SystemState`'s 18,880 callers were re-sorted on every interaction and the
call graph was indexed in one task. With the ordering memoized and the index
built in slices (see `docs/CODEBASE_MAP.md`), opening a caller module went
from 179 ms to 76 ms on a desktop and 767 ms to 257 ms at 4× CPU throttle, and
the longest task of a `SystemState` deep link from 163 ms to 95 ms. Growing the
snapshot by 40% costs 12–13%; nothing in the path is quadratic.

### Contrast and forced colours

Contrast is fixed at the token: light theme's muted text, accent, green and
yellow were between 3.7 and 4.4 to 1 on the surfaces they are drawn on, and
dark theme's text on the accent fill was 2.7. De-emphasis by `opacity` is gone
from text (a dimmed card read 2.5 to 1 in light theme); a quieter state is a
muted ink and a dashed border. `theme-contrast.test.mjs` computes the pairs.
Each stylesheet ends in a `forced-colors: active` block that restores, with
system colours, the states the palette override erases (current step, selected
tab and row, a failing invariant).


## The simulator follows seL4's ABI (0.36.0)

The weekly sync had published nothing since seLe4n 0.37.19: the kernel's seL4
ABI work (WS-SX) moved names the trace cites and decisions the engine mirrors,
and the sync refuses to write traces it cannot ground. Rather than pin the site
to an old revision, which would split the landing page and the code map from
the simulator, the engine was brought up to the kernel at `80f1eb0` (0.37.32)
and every snapshot regenerated from that one checkout.

- **Capability addressing.** The guard left the CNode for the capability that
  names it, and a thread holds its CSpace as a root capability (`cspaceRoot`).
  `resolveAddressBits` walks all 64 bits and returns seL4's four lookup faults;
  `resolveCapSlot` answers a failed walk as `failedLookup` and `resolveCap`
  an empty slot as `invalidCapability`, after the extra capabilities. The
  validator refuses the old CNode geometry fields by name.
- **Extra capabilities.** `lookupExtraCaps` resolves the addresses an
  invocation names before it decodes, for every syscall except the three that
  receive on their capability. Mint, copy, retype, `irqControlGet`,
  `irqHandlerSetNotification`, Page_Map, the declassifications and the service
  calls read their objects from there, and the validator recomputes each:
  `lookupSlotForCNodeOp` for a mint's or copy's slots (a badged capability is
  never rebadged), `retypeDestination` for a retype's window of up to 26
  slots, `lookupTargetSlot` for an issued interrupt handler, and Page_Map's
  rights and attributes words with W^X refused at the decode.
- **Scheduling contexts.** They lost their priority, deadline and domain, as in
  seL4-MCS; `refillMax` bounds the refills (`scRefillLimit`). The EDF scenario
  became "Budgets and refills" and its ticks were regenerated from the engine.
- **The surface.** `tcbSetFaultHandler` (ID 34) is retired, leaving 46
  syscalls, and the audit-trail, service-registry and scheduling-control
  capability kinds join the type gate.

Two scenario steps went: a guard mismatch is now a capability fault, which
changes the caller's state and so cannot be shown as a refusal, and a
retype-window preservation claim was narrowed to reference only, because no
theorem yet states that the live window preserves `untypedMemoryInvariant`.
The path scene draws a guard wider than eight bits as one block that names its
width and value, so a 60-bit root guard does not push the slot bits off the
stage.

The landing page was re-read against the kernel at the same commit: the status
and roadmap now name WS-RB, WS-UC, WS-SX and WS-CB; the API lead no longer
describes the retired unchecked entry; the `KernelError` counts, the boot
board and an invariant bundle's name were corrected; the object-model card had
lost its list of object types in three locales and has it back; and the audit
trail and refusal ledger, which have no seL4 counterpart, have a card of their
own and a comparison row beside W^X and capability addressing.

## The operation is the label's, not x7's (0.37.0)

Upstream merged eighty releases of WS-SX between 0.37.33 and 0.37.113 (`be56795`),
and the weekly sync stopped: the trace fixture restated an ABI the kernel no
longer had. The engine and the fixture were brought up to that commit and every
snapshot regenerated from it (schema v5).

- **x7 names a syscall.** A step records its `trap` (one of seL4-MCS's eleven,
  `Syscall.number` 1–11, held negated in x7) and its `id`, the operation. The
  validator recomputes the operation from the trap, the type of the capability
  x0 resolves to and the label (`E.selectOperation`, mirroring
  `Syscall.selectOperation`): on an endpoint, a notification or a reply
  capability the type decides and the label is message data; elsewhere the
  label does (`OperationId.label?`). `checkEngineTables` compares the engine's
  `SEL4_SYSCALLS` and `INVOCATION_LABEL` with the kernel's, entry for entry.
- **The reply capability is in x6** on the receives that may reply
  (`receiveReplyAddr?`); a Wait names none. The two server receives moved their
  reply object there.
- **Rights where seL4 checks them.** `operationRequiredRight` became
  `Option AccessRight`; the retype, Page_Map, Page_Unmap and the
  scheduling-context bind check none, and their steps have no rights stage.
- **No untyped reset.** `untypedReset` is gone from the kernel and from the op
  vocabulary: a carve through a childless capability starts at 0
  (`retypeFreeIndex`). The untyped scenario's last step is now that retype. A
  retype reads six words and the child's id is drawn from the untyped's range
  (`drawObjIds`); the preservation theorem is `UntypedStage`'s.
- **Page_Unmap is invoked on the frame** and reads no word; the validator holds
  its unmaps to the frame's own mappings.
- **Equal-label gates.** The endpoint arms, the notification wait and bind, and
  the label gates in front of the scheduling-context bind and the ASID-pool
  assign admit only equal labels (`twoWayLabelGate`). The information-flow
  scenario was rewritten around it: a public thread can no longer send to a
  secret endpoint, but it can still signal a secret notification, which is
  one-way. The scene judges a two-way arm by both directions.
- **A type refusal again.** With the interrupt acknowledgement now selected by
  the notification capability's type (a Call on a notification signals), the
  bundle had no type-gate refusal left; `capability-gate` gained one, a Wait on
  a CNode capability, which also makes its summary ("four syscalls, three
  refused") true for the first time.

On the landing page the API table carries invocation labels and the three new
operations (`AsidControlMakePool`, `AsidPoolAssign`, `SchedContextUnbindObject`)
and drops `UntypedReset`; the status, roadmap, Rust and structure text name
seL4-MCS's syscall set, ASID pools and the 55-variant `KernelError` mirror.

## A definition behind its modifiers (0.38.0)

The weekly sync failed every week from 23 November to 21 December 2026, and the
site stayed at seLe4n 0.37.113 while the kernel reached 0.37.174. Two things
stopped it, both in the trace grounding:

- The kernel now writes a specification that a fast form replaces as
  `noncomputable def` (WS-SX: the compiled kernel never falls back to a
  specification). `definitionBody` and `matchArmTable` in `trace-anchors.mjs`
  accepted only an attribute before `def`, so `dispatchWithCapChecked` and
  `dispatchCapabilityOnlyChecked` read as missing and `checkEngineTables`
  refused the traces. Both readers now share `DEF_PREFIX`: one attribute block,
  then any of Lean's declaration modifiers.
- `revokeFirstChildLoop` was retired: a revocation is the delete loop run from
  the revoke head, entered through `cspaceRevokePerformAt`. The two steps that
  cite the revoke loop cite that function; the engine's revoke order (first
  child until none) is unchanged.

The same sync dropped the deleted `CapType.cnodeSlot` arm from the
`checkEngineTables` test fixture (the engine never mirrored it), and the
landing page's object-store sentence now says what the kernel has: an array
indexed by `ObjId`, slot *i* holding object *i*, not a Robin Hood table.

## A reply carries no badge (0.38.2)

Resync to seLe4n 0.37.177 (`b0d3c8f`). Two kernel changes reached the site:

- A capability became an exact eight-word form, and `AccessRightSet`,
  `Capability` and `IpcMessage` moved from `SeLe4n/Model/Object/Types.lean` to
  `SeLe4n/Model/Object/Capability.lean`. The sync reported the three landing-page
  deep links it could no longer place rather than guessing; their paths were
  repointed by hand and the next sync stamped the lines.
- A reply now delivers no badge, as seL4's `doReplyTransfer` hands
  `doIPCTransfer` badge 0; the reply arms build `badge := none` where they used
  to carry the reply capability's. The bundled call/reply scenario already
  delivered its reply without one, but nothing checked it: the message badge
  was the one IPC effect the validator believed. `deliveredBadge` in the engine
  now says what the invoker's own message carries (the endpoint capability's
  badge on a send or call, none on a reply or a replyRecv's reply half), and
  `checkArmEffects` holds every such `message` op to it.


## Links into a directory the kernel is about to delete (0.38.2)

seLe4n is removing its kernel service registry (Adam's decision, 23 December
2026), and the PR that does it deletes `SeLe4n/Kernel/Service/` whole. The
kernel's `scripts/website_link_manifest.txt` lists two of those paths, so the
site must stop pointing at them on `main` before that PR can merge.

Every link into `SeLe4n/Kernel/Service/` now names the snapshot's commit
(`b0d3c8f`) instead of `main`, the same rule an anchored link already follows.
The links keep resolving after the deletion, and they still describe the
kernel the page describes. When the removal merges, the next sync takes the
registry off the page entirely: the feature card, the comparison row, the
architecture block and card, the API table's three service operations, the
source tree entry and the `service` entry of `SITE_SUBSYSTEMS`, with the
simulator's `FLOW_GATED` dropping the three service operations.

## The Robin Hood library is gone (0.38.3)

seLe4n 0.37.198 deletes its Robin Hood hash table library. The landing page
loses the architecture diagram's Robin Hood block, the Robin Hood architecture
card, the Robin Hood feature card and the source-tree entry; the comparison
row and the "O(1) Everywhere" card now say what the kernel uses (flat arrays
indexed by id, the translation tables, links through the TCBs and slots), and
the four `robin-hood*` entries leave `SITE_SUBSYSTEMS`.

The bundled snapshot stays at `b0d3c8f`: a full resync at the deleting
commit also needs the frozen-phase, service-registry and scheduler changes
that landed upstream alongside it (`frozenOpCoverage_count` no longer
exists, so the sync stops on `frozenSyscalls`), and that is a separate
change. The Robin Hood subsystem figures and the `RobinHood/Core.lean`
anchor were dropped from `data/site-data.json` with the spans that read them.

## The kernel's size on the landing page (0.39.0)

The landing page's headline line count is production Lean: about 690,000
lines of specification, invariants and proofs, none of which is in the image
the board boots. Readers took it for the kernel's size. The page now states the
kernel's own size, from `site-data.json#kernel`, in the hero and in a section
of its own beside the proof corpus:

- **Image size** is `flat_bytes` of the kernel CI's `kernel-image-report.json`
  (artifact `rpi5-kernel-image`, job "Lean aarch64 Archive") at exactly the
  snapshot's commit, from a `push` or `workflow_dispatch` run whose image job
  passed. `kernelImageFacts` holds the report's totals to its section map.
  No such run, no publish: another revision's image is never quoted.
- **Lines** are the code the image is built from: the production code lines of
  the crates the `sele4n-kernel` binary links (`kernelCrates`), the assembly
  under them, and, once the report lists the Lean declarations the compiled
  kernel reaches (`lean_compiled_source.declarations`), the non-blank,
  non-comment lines of those declarations' source ranges. Declarations the
  report marks `inlined` (no reached IR declaration folds to them) are an
  upper bound, stated beside the firm count and never added to it. Until then the
  compiled-Lean row and the combined figure read as "native" and say the Lean
  count is pending (`data-live-when` / `data-live-unless`), rather than an
  estimate standing in for it.
- The Rust scanner gained `codeLines` / `testCodeLines`, attributed to test or
  production by the same rules as the `unsafe` counters.
- Fetching the artifact needs a token: GitHub serves artifacts only to an
  authenticated caller. The sync workflow passes `github.token` to the sync
  step; the script deletes it from its environment before spawning anything
  and sends it only to api.github.com, never to the storage host the download
  redirects to.

The same release resyncs to seLe4n 0.37.198: `frozenSyscalls` and the
frozen-ops, radix-tree and service entries of `SITE_SUBSYSTEMS` are gone with
the code they counted, the simulator follows the new scheduler (the head of the
highest queue, unfunded heads parked, no deadlines), and the landing page's
retired FrozenState, RadixTree, service-registry and EDF text is rewritten.

### Wait rings (seLe4n 0.37.199)

The same release syncs to seLe4n 0.37.201, past WS-WQ WQ2.1: an endpoint's two
intrusive queues became one priority-ordered ring and a side bit, as in
seL4-MCS, and notifications had already moved to the same ring in 0.37.192.
The simulator's enqueue ops now insert by priority (first come within a
priority) instead of appending, the IPC scene draws the one ring, and the
catalogue's `dualQueue`, `queueNoDup` and `notificationWaiters` entries, whose
predicates the kernel deleted, become `waitRings` (`waitRingsConsistent`) and
`notificationQueue` (`notificationQueueWellFormed`). The landing page's
"dual-queue" text describes the ring.

## The code map's header counts what it says (0.39.1)

The header read "8 Ops/Inv Pairs, 1 Linked Pair" for a kernel with five
Operations/Invariant pairs, all linked. Pairs were read off hub file names
(`X.Operations`, `X.Invariant`) and linked only when one hub imported the
other directly, but upstream's hubs are import-only re-exports over module
trees, so every hub carried 0 theorems, only Lifecycle's hubs imported each
other, and lone halves (Architecture, InformationFlow) and a module nested
inside a half (`InformationFlow.Invariant.Operations`) counted as pairs. A
half is now the module tree under its first `Operations`/`Invariant` segment
(`proofSide()`), a pair needs both halves, and it is linked when any import
path joins them, either way. The two cards became one, `Linked Ops/Inv pairs`
reading `5 / 5`, and the freed slot shows `Definitions` beside `Theorems`.
The `linked=1` filter and the `linked` assurance follow the same model, so they
now cover every module of a linked pair rather than two hub files.

`Boundary Links` counted 262 name matches, 46 of them false: Rust functions
matched Lean theorems named after the operation, types matched lowercase
accessors, and the Lean runtime crate's `push`/`apply`/`mk` matched unrelated
kernel definitions. Theorems no longer take part, a type pairs only with a
type and a value with a value, and `sele4n-lean-runtime` contributes nothing
(see `CODEBASE_MAP.md`, *Matching*). The figure is now 216.

## Private call targets and the slimmed kernel image (0.39.2)

seLe4n's `docs/codebase_map.json` moved to schema 2.1.0, which writes a call
to a private declaration as Lean names it, `_private.<Module>.0.<full name>`.
`placeTarget` looked every target up by plain full name, so each of those
edges placed nowhere and was dropped without a word: 11,477 of 323,137 call
edges at seLe4n e395289, and the sync still passed. `parsePrivateName()` now
splits the name and places the target on exactly that module's private
declaration; a name it cannot place is still dropped, as before, rather than
guessed onto a public declaration of the same full name.

The data is regenerated at seLe4n 0.37.217 (e395289), the merge of the
kernel's image-slimming change, through the sync workflow with the image
report from push run 52192718227. The image is 3.87 MiB (was 4.21), compiled
Lean 10,874 lines over 1,446 declarations (was 11,708 over 1,560), and the
kernel's code 50,090 lines in all (was 50,892).

## The codebase map comes from the kernel CI (0.39.3)

seLe4n is stopping committing `docs/codebase_map.json`: the file is 26 MB,
every kernel PR rewrote it, and it had grown to 53% of the kernel
repository's history. The kernel CI now generates it on each push to `main`
and uploads it as the artifact `codebase-map` from its Tier 0 job
(`test-hygiene`), after Tier 0 has passed, on `push` and
`workflow_dispatch` runs only.

- **One reader for both CI artifacts.** `fetchCiArtifactEntry()` in
  `sync-upstream.mjs` is the run → job → artifact → zip → entry path the
  image report already took, now shared: a completed push or dispatch run
  at exactly the commit (`ciRunCandidates`), the producing job passed
  (`ciJobSucceeded`), an unexpired artifact (`liveArtifact`), and one plain
  entry read with `unzip -p` (`artifactEntry`). The choices are pure
  functions in `scripts/lib/kernel-ci.mjs`, tested on fixtures. The token
  goes to api.github.com only, as before. The map's caps are 64 MiB for the
  archive and 256 MiB for the JSON.
- **The map is held to the checkout, with no recovery.** An artifact map must
  name the checkout's commit (`repository.head.commit_sha`, the run's
  `head_sha`) and its `source_digest` must equal the digest the sync computes
  over the sources it parses (`codebaseMapProvenanceIssues`). A mismatch
  fails the sync and names both commits. The generation-commit recovery is
  gone: committing the map at one commit after generating it at another was
  the only reason it existed.
- **Older commits read the map from their tree.** Every commit from before
  the kernel's change carries `docs/codebase_map.json`, and while a commit
  does, the sync reads it there and skips the download
  (`codebaseMapSource`), so `SELE4N_REF` keeps working for history. A
  committed file cannot name the commit that contains it, so a tree map is
  held to its digest alone. Later commits have no such file and only the
  artifact applies. The site never generates the map: that would run the
  kernel's Python against a checkout the sync treats as hostile input.
- **A snapshot is a commit with both artifacts.** The map and the image
  report must both be readable at exactly the commit (`snapshotAt()`, the same
  test at the tip and in the walk; the pure choice is `firstSnapshotCommit()`
  in `kernel-ci.mjs`), and the report found there is the one the kernel block
  quotes. Asking about the map alone let the walk stop on a commit whose run
  was cancelled after Tier 0 — map present, image report absent — and the sync
  then failed while an older commit had both.
- **Unpinned, an older revision is said out loud.** `main`'s runs cancel one
  another, and the head's run may still be going or may have failed a job.
  The sync then walks back along `main`'s first-parent history, at most 20
  commits, to the newest commit that has both, warns naming it and what each
  commit it passed over lacked ("map", "image report" or both), and records it
  as `commitSha`. A pinned run takes no walk and fails naming the half its
  commit lacks.

A real pinned run at seLe4n ffc9c96 (the bundled revision, which still carries
the in-tree map) reproduced every snapshot byte for byte apart from
`generatedAt` (the kernel block was skipped locally, where the artifact host is
unreachable).
