# Codebase Map: End-to-End Guide

> Documentation baseline: website release **0.39.5**.

## Purpose
The map page provides a single operational and proof-aware architecture view of the `seLe4n` codebase. It combines:
- import dependency flow,
- theorem/proof pairing context,
- module metadata,
- and source-level symbol interior links.

## Page structure (0.31.0)

`map.html` is **one section** — the production module workspace — and
`map-toolbar.test.mjs` asserts that it is the only one. The Rust crate card
grid and the repository file inventory that stood beside it through 0.30.0 are
gone; the Rust half of the codebase is navigated in the workspace itself.

The workspace toolbar carries a **scope toggle**: a three-option radiogroup
choosing which languages the workspace is read in.

| scope | nodes | boundary |
|-------|-------|----------|
| `lean` | Lean production modules | not drawn |
| `both` *(default)* | both languages | drawn |
| `rust` | Rust production source files | not drawn |

The scope rides the URL as `scope=` (omitted at the default), so a reading is
linkable, and `DEFAULT_SCOPE` in `map.js` is the one place that names the
default — the static markup marks the same option active so the toggle does not
flash on boot, and `map-toolbar.test.mjs` checks the two agree. Switching scope
keeps the selected node when it survives the switch and falls back to that
scope's own default when it does not. The section heading's badge names the
active scope (`production · Lean 4 + Rust`).

The hero above it is one compact block: title, lead, the load status (naming the snapshot's commit), the snapshot
timestamp and a one-line stats strip (`Lean modules`, `Definitions`,
`Theorems`, `Import edges`, `Linked Ops/Inv pairs`, `Rust crates`,
`Rust modules`, `Boundary links`). `Definitions` counts the declarations that
define something code runs with (`DEFINITION_KINDS`: types, functions,
instances, opaque constants), so it reads beside `Theorems` as code against
proof. `Linked Ops/Inv pairs` reads `linked / pairs`; see *Proof pairs* below. Every count is grouped by the active locale
(`formatCount()`), and every count label is a plural family resolved by
`t(key, { count })`. The jump-link row is gone with the sections it pointed at,
and so is the `Files` stat, whose subject was the inventory.

The strip's geometry does not depend on its contents. It is a grid of
`--stat-cols` equal columns (four, two below 64rem), each card a label track
and a right-aligned figure, and the status line reserves two lines. As a
wrapping flex row sized by its text it re-flowed when the snapshot replaced
the placeholders, moving the whole workspace: a cumulative layout shift of
0.414 at 1440px, now 0.002. `map-smoke.mjs` holds first paint to 0.02.

### Default view

With no `module=` in the URL the workspace opens on **`SeLe4n.Kernel.API`**,
the kernel's unified public API — the entry-point surface the subsystems
compose into. `DEFAULT_MODULE` is declared once in `assets/js/map.js`;
`defaultModuleName()` returns it when the snapshot carries it and the first
module in inventory order otherwise. Reset returns to the same view.

The previous release opened on `Main`: it sorted modules by name and selected
the first. Its live tree rebuild then dropped `Main.lean` (the path filter only
admitted `SeLe4n/**`), the selection became invalid, and the chooser fell back
to the first entry of the score-sorted list,
`SeLe4n.Kernel.IPC.Invariant.Structural.EndpointQueueMembership` — so a networked
visitor saw one module for a few seconds and another afterwards. The live
tree rebuild has since been removed with the rest of the live refresh: the page
renders the bundled snapshot alone.

### Subsystem-grouped lanes

`SeLe4n.Kernel.API` imports 46 modules; a lane budget of eight used to show
eight of them and a "+38 more imports" node. Over budget, a lane now groups its
modules by `moduleSubsystem()` — the parent namespace capped at three segments,
so `SeLe4n.Kernel.IPC.Invariant.Defs` files under `SeLe4n.Kernel.IPC` and
`SeLe4n.Kernel.API` under `SeLe4n.Kernel` — and renders one node per group
(largest first; singletons stay plain module nodes). Clicking a group opens it
in place: its members render indented below it on a dotted guide rail and the
scroll position is kept. Group state is transient and resets on module change.
Expanded flow mode (`fullflow=1`) still lists every module flat.

### Chart width

The flow chart is laid out at `max(minimumFlowWidth(), column width)`, where
the minimum is 900 from 900px up (and scales with the viewport on phones), and
`.flowchart-svg` is `width: auto; min-width: 100%`, so the SVG is never drawn
below 1:1: a layout wider than its column scrolls sideways inside
`.flowchart-wrap`. The first 0.30.0 kept a fixed 1180px minimum and
`width: 100%`, which scaled the chart to 0.58–0.86 beside the sidebar at every
desktop width; `scripts/map-smoke.mjs` now asserts the rendered width equals
the `width` attribute at six desktop widths.

### Declaration sidebar

The interior declaration explorer is a sidebar beside the chart on viewports of
90rem (1440px) and up — the narrowest width that leaves the chart a ~900px
column — sticky, so a click in it always shows its effect on the chart, with a
viewport-bound list height so it fits a 720px-tall screen while pinned. Below
90rem it stacks under the chart. It shows the module name with a source link
and a one-line summary (declarations, theorems, fan-in/out, assurance), the
filter box, three tabs (`Objects`, `Contexts/Inits`, `Extensions`, each with
its count) and, for the active tab, the kind selector and the declaration list.
The active tab is remembered across module changes; the first non-empty group
opens by default. Tabs are a `role="tablist"` with Arrow/Home/End roving focus.

## Where the bundled snapshot comes from

`data/map-data.json` is built by `scripts/sync-upstream.mjs`, the site's single
data pipeline, from one verified checkout of seLe4n and the codebase map the
kernel CI published for exactly that commit (artifact `codebase-map` from the
Tier 0 job; commits that still carry `docs/codebase_map.json` are read from
their tree). The map must name the checkout's commit and its `source_digest`
must cover the checkout's Lean sources, or the sync fails. The commit is one
where the kernel CI's image report (`rpi5-kernel-image`) can be read too: a
commit with the map and no image report — a run on `main` cancelled after
Tier 0 — is passed over, and an unpinned sync walks back at most 20
first-parent commits to the newest one with both, naming what each commit it
passed over lacked (`firstSnapshotCommit` in `scripts/lib/kernel-ci.mjs`). It graphs exactly the
production corpus the landing page counts — the canonical
`docs/codebase_map.json` production module list minus the in-tree testing
framework under `SeLe4n/Testing/` (see `docs/ARCHITECTURE.md` §"Scope: the
in-tree testing framework is not production") — and takes its declarations
from that artifact rather than re-parsing them, because the artifact's parser
tracks nested block-comment depth and strips string literals. Only the import
edges are read from the Lean sources, because only the import edges are missing
from the artifact.

The declaration call graph ships beside it in `data/map-callgraph.json`, from
the same run. Only the declaration view reads it and it is about two thirds of
the combined size, so the runtime fetches it the first time a declaration is
shown, or at boot (in parallel with the snapshot) when the URL carries `decl=`.
It is refused unless it names the snapshot's commit; while it loads, or if it
fails, the declaration view says so instead of claiming the declaration has no
calls.

Each call target is resolved upstream: the artifact (schema 2.x) records it by
full name, resolved the way Lean resolves names. The sync places it on the
module and listed name the map shows and writes it bare when that name alone
places it (the caller's own module, or the one module that lists it), else as
`Module#name`. The runtime never guesses between same-named declarations.

`site-data.json`, `map-data.json` and `map-callgraph.json` record the same
`commitSha` and `sourceDigest`; `validate-data.mjs` fails when they disagree,
when the first two disagree on module or theorem totals, when the call graph is
missing entirely, when a call-graph caller is not a declaration of its
module in `map-data.json`, or when a call target lands on no listed
declaration or on several. See
`docs/ARCHITECTURE.md` §"One pipeline, one revision".

The steps below describe the **runtime** in `assets/js/map.js`, which renders
the bundled snapshot and nothing else (`connect-src 'self'`).

## End-to-end pipeline

1. **Bootstrap**
   - Reads URL state (module/layer/detail/toggles).
   - Sets up theme/nav/filter/keyboard handlers.

2. **Bundled load**
   - Fetches `data/map-data.json` (same origin, through the HTTP cache) and nothing else. There is no `localStorage` copy and no refresh loop; the weekly sync workflow keeps the bundle current through `scripts/sync-upstream.mjs`.
   - On failure the status line says the snapshot could not be loaded (`map.status_load_failed`); on success it names the snapshot's commit (`map.status_ready_integrated` + `map.status_snapshot_commit`).
   - Until 0.32.0 the page also refreshed live on boot, focus, visibility and reconnect: it downloaded the 10 MB upstream artifact, which carries no import edges, replaced the bundled graph with it (Import Edges 1,139 → 0, from an older commit), and then fetched every Lean file to regex the edges back with failures swallowed. That was a second data pipeline and has been removed.

3. **Graph derivation**
   - Normalizes imports against the module inventory and rebuilds reverse import edges (`importsTo`) for consistency.
   - Computes module degree, pair linkage, and assurance labels with theorem-density tracking. Each assurance result includes `theoremDensity` for quantitative coverage information alongside the qualitative level. Linked pairs with zero theorems are distinguished as "structural only" links. The flow legend displays all four assurance levels individually (linked, partial, local, none) with their respective colors from the `ASSURANCE_COLORS` constant.

4.1 **Modules-array normalization (runtime)**
   - Map hydration now uses `modules[]` as the canonical source of graph nodes. If `modules[]` is missing or empty, hydration fails fast instead of inferring modules from top-level maps.
   - Module entries can be either strings or structured objects (`name/module/id`, `path/file/modulePath`, plus optional `imports`, `externalImports`, and `meta`).
   - Legacy top-level maps (`moduleMap`, `importsFrom`, `externalImportsFrom`, `moduleMeta`) are read only as per-module fallbacks for modules already declared in `modules[]`; they can never create additional nodes.
   - Branch-ref metadata keys (for example `main` URL strings) are therefore excluded from module inventories, flow-chart nodes, and map stats. Runtime filtering now rejects pseudo-module names like `main` and URL/non-`.lean` module paths.
   - Symbol normalization still accepts legacy buckets (`symbols.by_kind`) and declaration aliases (`constant`/`constants`), and `symbolsLoaded` is computed from normalized symbol entries.
  - Runtime normalization also supports declaration-centric payloads (`modules[].declarations`) by projecting declaration entries into interior symbol buckets, preserving per-declaration `called` relationships into a merged declaration call graph with a precomputed reverse index for O(1) caller lookups, and deriving theorem totals when explicit counts are missing.

5. **Rendering lifecycle**
   - Updates stat cards and status text.
   - Renders a compact in-panel control toolbar (context search with search-key hint and reset in a density-compact form).
   - Builds flow chart with an integrated upper-right legend, three-kind dropdown interior menu (Object, Context/Init, Extension), compact filter controls, and traversal trail.
   - Interior declaration normalization now reuses a per-module cache keyed by symbol payload identity, avoiding repeated symbol-list normalization during dense flowchart rerenders while preserving deterministic output.

## Interaction model

- **Context search:** the unified context search bar accepts both module names and dot-appended declaration queries (e.g., `SeLe4n.Kernel.API.apiInvariantBundle`). The label updates dynamically ("Context search — module" / "Context search — declaration") to indicate the current context. Selecting a declaration via the search bar automatically syncs the flowchart to declaration context.
- **Dot-append declaration search:** type `Module.Name.declarationName` in the context search bar to navigate directly to a declaration within a module. The search progressively tries shorter module prefixes, then matches the remaining suffix against declarations in that module. Typing only refreshes the suggestions (debounced); nothing is selected or rendered until the pick is committed by change, Enter, blur or a clicked suggestion, and an exactly typed module leads the list so Enter takes it. Enter pressed before the debounce resolves the field's current value, never a stale highlight. Partial/prefix matches appear as suggestions with distinct italic styling and a left border accent. Declaration suggestions are also selectable via keyboard (Arrow keys + Enter) and mouse click.
- **Scope toggle:** the three options are a radiogroup, so the active one is the only tab stop and the arrow keys move the choice rather than just the focus; Home/End jump to the first and last. The toggle is offered even when a scope would be empty, and says why by disabling the option rather than hiding it.
- **Keyboard walk:** `j` and `k` outside input controls.
- **Detail levels:** compact/balanced/expanded (Arrow keys cycle; Home/End jump to first/last preset).
- **Toolbar layout:** the context search toolbar is placed before the interior declaration panel and only includes context search and reset in a compact density-tagged shell.

- **Integrated flow legend corner:** legend semantics are rendered directly in the flowchart’s upper-right corner so color keys travel with every chart interaction/screenshot while keeping the chart body focused on graph topology.

- **Declaration context:** clicking any declaration item in the interior panel switches the flowchart to declaration context, showing the selected declaration as a center node with outgoing calls (left lane) and incoming callers (right lane). Declarations with zero relationships display a centered node with an informative empty-state hint. Each callee/caller node is color-coded by declaration kind. Navigable declarations (those with forward or reverse call-graph entries) can be clicked to chain into further declaration contexts. A breadcrumb trail (semantic `<nav>` element with `aria-label`) at the top of the flowchart provides a module-name link to return to the module-level flowchart. The module-search bar updates contextually: in declaration context it displays `ModuleName › DeclarationName` and the label changes to "Current declaration context"; selecting a module via search returns to module context. Declaration context is persisted in the URL via a `decl` parameter. The `flowchart-wrap` container `aria-label` updates dynamically to reflect the current context. The context search bar syncs to `Module.Declaration` dot-append format when a declaration is selected (from any entry point: interior menu, search bar, or node click). Caller lookups use a precomputed reverse graph index for O(1) performance. A lane of more than 12 matches is a bounded tree rather than a list (see **Dense declaration lanes** below). Lane state is transient and resets when navigating to a new declaration or returning to module context. Scroll position is preserved across declaration flowchart re-renders (opening a group, drawing the next page, filtering). The interior menu highlights the currently selected declaration with an accent-colored visual indicator.

- **Interior declaration explorer:** the flow chart context now exposes all interior Lean declaration kinds via three dropdowns:
  - Objects (`inductive`, `structure`, `class`, `def`, `theorem`, `lemma`, `example`, `instance`, `opaque`, `abbrev`, `axiom`, `constant`, `constants`)
  - Contexts/Inits (`universe`, `universes`, `variable`, `variables`, `parameter`, `parameters`, `section`, `namespace`, `end`, `initialize`)
  - Extensions (`declare_syntax_cat`, `syntax_cat`, `syntax`, `macro`, `macro_rules`, `notation`, `infix`, `infixl`, `infixr`, `prefix`, `postfix`, `elab`, `elab_rules`, `term_elab`, `command_elab`, `tactic`)
  - Each dropdown now defaults to `All (N)` so Object, Context/Init, and Extension scrollboxes are populated with the full declaration inventory on first render.
  - Interior selector options and declaration list chips are color-coded by declaration kind so the selector acts as a visual key for the panel.
  - Declaration lists are sorted case-insensitively by name (with line-number tiebreakers), including aggregated `All` views.
  - Users can still switch to individual kinds, and each dropdown remembers that selected kind while filtering so analysts can refine queries without losing active context.
  - The interior declaration search box now preserves focus and caret position during live filtering rerenders, preventing one-character input stalls while users type longer symbol queries.
  - The interior declaration panel no longer renders a dedicated header row; declaration filtering controls now anchor the panel start directly.
  - Re-selecting an already active module now forces an interior-panel repaint, preventing stale scrollbox content during rapid graph interactions.
  - All declarations display a clickable name that enters declaration context, providing uniform navigation regardless of call-graph presence.

### Dense declaration lanes

Hub declarations have thousands of neighbours (`SystemState`: 18,880 callers
in 457 modules at seLe4n 0.37.19), so a declaration lane is built by `buildDeclarationLane`:

- **≤ 12 matches** — every declaration, flat, in call order.
- **≤ 12 modules** — one group per module, the selected declaration's module
  first, then largest first. A module with one match is drawn as that match.
- **otherwise** — one group per subsystem (`moduleSubsystem`), each opening
  onto its modules, with the selected declaration's own module hoisted in
  front.
- **Paging** — an opened group draws `DECL_LANE_PAGE` (20) members and a
  "+N more · show the next 20" control.
- **Budget** — no lane draws more than `DECL_LANE_NODE_BUDGET` (150) nodes;
  past it the lane ends in a note naming how many it did not draw.
- **Filter** — the breadcrumb's filter narrows both lanes by declaration or
  module name (case-insensitive substring of `Module.name`) before the tree
  is built; the lane labels then read `matched / total`. Escape clears it.
- **Edges** — a grouped lane shares one spine (`drawLaneSpine`); opened
  members hang off their group on a guide line; a flat lane keeps one curve
  per neighbour.

Caller lookups are memoized per index identity, so a lane node's `←N` count
costs one pass per declaration per snapshot. The lane's ordering is memoized
beside it (`declarationCallerRefsSorted`, keyed in the same memo): sorting
18,880 references by module relevance used to run on every open, page and
filter keystroke, with the relevance recomputed inside the comparator; it now
runs once per declaration, over keys computed once per module.

The call graph's indexes are built in slices. `map-callgraph.json` describes
about 61,000 edges, and indexing them in one task held the main thread for
several hundred milliseconds on a phone. `buildCallGraphIndexesInSlices()`
indexes module by module into fresh objects, yields every `CALL_GRAPH_SLICE_MS`
(32 ms; one pass when the tab is hidden, where timers are throttled), and
`commitCallGraph()` swaps the finished indexes in at once — the page never
reads a half-built index, and replacing the objects is what invalidates the
caller memo. A payload is checked (`callGraphPayloadProblem`) before any of it
is indexed, and a module's graph is read with an own-property test, so a
module named like an `Object.prototype` member resolves to nothing.

## Rust scope

`buildRustGraph()` projects `state.rust` into a node graph once per data load.
One node per production source file, addressed by the Rust module path that
reaches it:

| file | node |
|------|------|
| `rust/sele4n-abi/src/lib.rs` | `sele4n-abi` |
| `rust/sele4n-abi/src/args/cspace.rs` | `sele4n-abi::args::cspace` |
| `rust/sele4n-hal/build.rs` | `sele4n-hal::build` |
| `rust/sele4n-hal/src/bin/rw_lock_oracle.rs` | `sele4n-hal::bin::rw_lock_oracle` |

A target that is its own crate root — a binary, the build script — carries that
target as a path segment so the address is unambiguous, and the node's own
subtitle and tooltip say which kind of target it is, so the segment is never
mistaken for a module of the library. The segment is the name **Cargo** builds
the target under: the inventory records a declared target's manifest `name`
(`[[bin]] name = "runner", path = "tool/entry.rs"` builds `runner`), so a
nonconventional path is never addressed as `bin::tool_entry`, a target the
manifest does not have. If a crate ever declared a module named
after one of its targets, the collision is broken by falling back to the file
path rather than dropping a file.

A module's address is likewise the path it is *declared* under, walked out from
each target root through `mod` declarations, not the one read off its pathname.
The two agree across the whole current workspace and part only where
`#[path = "…"]` redirects a declaration: `#[path = "impl/foo.rs"] mod renamed;`
compiles as `renamed`, and an `impl::foo` node would name a module the crate
does not have.

**Neither test code nor uncompiled files are nodes**: production
code is the map's subject, exactly as the Lean scope leaves out `tests/` and
`SeLe4n/Testing/`. Three conditions decide it, and the file's `role` — read off
its pathname — answers only the first: not a test target, not `testOnly` (the
common `#[cfg(test)] mod tests;` makes `src/tests.rs` and everything it
declares test code while its pathname still says `module`), and not
`reachable: false` (a file no Cargo target reaches compiles into nothing).
`isProductionGraphFile` in `rust-analysis.mjs` is the one place they live;
`map-runtime.test.mjs` holds the runtime to it over the bundled snapshot and
`map-smoke.mjs` sizes its expectations from it. The crate root's summary still
names the crate's test surface, so nothing is hidden.

A module hangs off the module that declares it, up to its target root, and the
child edges are the inverse of those parent edges. The chart's lanes are:

- **left** — the module path that reaches this file, root first, so the column
  reads downwards the way the path does;
- **right** — the modules this file declares; for a leaf, which declares none,
  the modules its *parent* declares alongside it, with the edges drawn from
  that parent because that is who declares them;
- **below** — the crate's dependency context: workspace crates, external
  (unconditional) dependencies, target-scoped tables under their cfg ("under
  cfg(loom)"), dev-dependencies as test-only, build dependencies as build-time,
  and optional dependencies with the features that enable them. A dependency
  that names a workspace member is navigable whichever table it came from — the
  HAL reaches `sele4n-types` only as a dev-dependency, and that edge is still
  worth following.

Node summaries carry the counts the crate cards used to. A file's summary reads
"80 items · 75 pub · 2,390 lines · 2 unsafe sites · 74 tests"; a crate root's
adds the crate: "33 files · 814 items · 99 unsafe sites (9 fn · 3 impls · 87
blocks · +24 in test code)". `rustUnsafeSummary()` keeps the crate-level
`#![deny(unsafe_code)]` lint and the counted sites apart, and the production
sites and the test sites apart — never one total that mixes the two — so
`sele4n-abi`'s three exception sites under its lint stay visible.

The declaration sidebar serves both languages through one renderer:
`interiorForNode()` hands it the same shape either way. For a Rust node the
tabs are **Types** (`struct`, `enum`, `union`, `trait`, `type`), **Functions**
(`fn`, `const`, `static`), **Impls/Mods** (`impl`, `mod`, `macro_rules!`) and
**Tests**, the last holding every test item under a `test:` kind prefix so no
second control is needed. Public items carry a `pub` chip — generated content at
the head of the row, in flow and measured from its own text, so it needs the
card's prose bullet (`.card > ul > li::before`) to keep out of this list, which
is why that rule is scoped to a card's own children. Rust items have no
call graph in the snapshot, so an item resolves to its source line rather than
to a declaration view. The open tab is remembered per language, and starts
unset for Rust so a crate root — which declares only modules — does not open on
an empty Types tab.

The sidebar's own listing count and the snapshot's `productionItems` are two
different quantities: an `impl` block is listed but never counted as a
declaration. They live in different places on purpose — the node summary quotes
the snapshot's figure, the sidebar's stays inside the sidebar.

## Lean ↔ Rust boundary

### Proof pairs

A subsystem's half of an Operations/Invariant pair is a **module tree**, not
one file (`proofSide()`): `SeLe4n.Kernel.IPC.Invariant` is an import-only hub
over the modules under `SeLe4n.Kernel.IPC.Invariant.*`, and its theorems live
in those. The first `Operations` or `Invariant` segment of a name decides
which half it is in, so `…InformationFlow.Invariant.Operations` belongs to
InformationFlow's invariant half. A pair needs both halves; a lone half
(Architecture's and InformationFlow's invariants) is no pair. A pair is
**linked** when an import path joins its halves in either direction — the
invariant modules import the transitions, or the preservation proofs filed
under Operations import the invariants. Its theorem counts are summed over
both trees, and every module of a linked pair takes the `linked` assurance.

Through 0.39.0 the map read pairs off the hub file names alone and asked
whether one hub imported the other directly: every hub carried 0 theorems,
lone halves and the nested InformationFlow name counted as pairs, and only
Lifecycle's hubs imported each other — "8 Ops/Inv pairs, 1 linked" for a
kernel with five pairs, all linked. The sync no longer ships `kind`/`base` in
`moduleMeta` (it was the hub-only reading, and the runtime preferred it over
its own); `validate-data.mjs` rejects them.

### Matching

`buildBridgeIndex()` matches the two halves declaration by declaration.
`toBridgeKey()` normalises a name to snake case, so `ffiGicAcknowledge` and
`ffi_gic_acknowledge` are one key, as are `ThreadId`/`thread_id` and
`MAX_LABEL`/`maxLabel`. The Rust side contributes `pub` production items of a
nameable kind (`impl` blocks and `mod` declarations are named after other
things and never match); the Lean side contributes declarations that define
something code runs with — not scopes (a `namespace ThreadId` is not a second
declaration of `ThreadId`) and not proofs: with theorems in the match,
`fn cspace_mint` paired with 26 lemmas named after the operation and
`struct Tcb` with `theorem tcb`. A type pairs only with a type and a value only
with a value (`bridgeKindsAgree()`); Lean says which a `def`, `abbrev` or
`opaque` is by Lean's naming convention (types UpperCamelCase, terms
lowerCamelCase), which stopped `struct ObjId` matching the accessor
`def objId`. `sele4n-lean-runtime` contributes nothing: it implements Lean's
own primitives (`string::push` is `String.push`), reached through `lean_*` C
symbols rather than a kernel declaration's name, and its `push`, `apply` and
`mk` had paired with unrelated kernel definitions. At 0.37.198 these rules
take the boundary from 262 links to 216.

`bridgeRelation()` then reads the pair's meaning off the **Lean declaration's
own kind**:

| Rust | Lean | relation | meaning |
|------|------|----------|---------|
| `pub fn` | `opaque`, `axiom` | `implements` | Lean declares it with no Lean body; Rust defines it. The kernel calls **down**. |
| `pub fn` | `def`, `abbrev` | `invokes` | in a user-space crate: Lean implements it, the wrapper names the same operation. Rust calls **up**. |
| `pub fn` | `def`, `abbrev` | `mirrors` | in the HAL: specification and machine code either side of the seam, not a call. |
| type / constant | any | `shares` | the data that crosses the boundary. |

The Rust side of a match must be **exported**, not merely `pub`: a `pub` item
inside a private module is crate-private, and matching on syntax published
boundary links for `sele4n-hal`'s `error_code::VM_FAULT` and `USER_EXCEPTION`.
The scanner records reachability per item (`exported`), the same rule
`publicItems` counts by.

Each relation draws its own band, in its own colour, with its own legend row.
`implements` and `invokes` are calls and carry an arrowhead; `mirrors` and
`shares` are not and do not (`BRIDGE_UNDIRECTED`). Both were wrong in the first
build: `mirrors` fell into the shared band and was relabelled as a shared
definition, and every boundary edge was drawn with an arrow.

Only `implements` is a certainty read straight from the data. The crate's
stratum — `RUST_CRATE_STRATUM`, four entries restating what the crates' own
manifests say of themselves — is the one editorial fact the model needs, and it
only ever decides how a matched *function* is labelled, never whether a pair
exists. A crate the table does not name is "shared": it gets no direction
rather than a guessed one.

On the bundled snapshot this resolves to 194 links over 48 module pairs. The
largest is `SeLe4n.Platform.FFI` ↔ `sele4n-hal::ffi`: 68 `opaque` declarations
the HAL defines, which is the foreign-function seam itself. `sele4n-sys`'s
wrappers reach the kernel operations they name (`cspace_mint` ↔
`SeLe4n.Kernel.Capability.Operations.cspaceMint`), and `sele4n-types` shares
the ABI vocabulary with `SeLe4n.Prelude`.

In the `both` scope a selected node grows a **boundary band** under its own
context — three rows at most, one per direction — and the same band appears
mirrored on the other side, because both readings index the same edge objects
and so cannot disagree. An edge names the declarations behind it ("cspaceCopy,
cspaceMint, cspaceMove +1 more") rather than counting them, because the names
are the evidence; its tooltip lists the pairs. Clicking one crosses into the
other language. The legend gains three entries in this scope and loses them
again in the single-language ones.

External imports — tokens the production Lean graph does not contain — read
"external dependency" for Lean/Std libraries, "in-repo · library root" for the
`SeLe4n` root that `Main` imports, and "in-repo · outside production scope"
for the `SeLe4n.Testing.*` framework.

## Chart chrome and localisation

Every label a reader sees in a chart — lane labels, budget-node affordances
("+38 more imports", "Return to Compact mode"), the boundary band's row
headings, both legends — is painted with `t()` at render time and falls back to
English only until a locale lands. Each label is looked up once and used for
both the node's measurement and its painting: a translated label measured at
its English width wraps wrongly. The first locale load dispatches no
`sele4n:locale-changed` event, so `setupLocaleReady()` repaints once from
`sele4nI18n.onReady()` when any lookup fell back before the locale arrived, and
not otherwise; `scripts/map-smoke.mjs` holds the locale JSON back to prove it.

Node tooltips and the SVG's `aria-label` summary remain English across all
three charts. That is a pre-existing surface this release did not change.

## Accessibility and mobile

- Skip link and landmark regions are present.
- Flow chart container is keyboard focusable and labeled; `aria-label` updates dynamically between module and declaration contexts.
- Declaration breadcrumb uses semantic `<nav>` element with `aria-label="Declaration breadcrumb"`.
- Context search label updates dynamically ("Context search — module" vs "Context search — declaration").
- Center declaration node is keyboard-focusable for tab navigation.
- Interior menu filter label uses `.sr-only` (aliased with `.visually-hidden`) for screen-reader accessibility.
- Interior menu panel hides via `:empty` pseudo-class before a module is selected, preventing a visible empty box.
- On small screens, touch targets are enlarged and a usage hint is shown.
- Chart scrolling uses touch-optimized overflow behavior.
- Flow-node text wrapping uses viewport-aware character width estimates (7.0px on mobile vs 6.4px on desktop) to prevent content overflow when CSS scales SVG text to 12–12.5px.
- Flow-node groups use SVG `<clipPath>` clipping to ensure text never visually overflows node boundaries even with variable font rendering across devices.

## Flowchart rendering architecture

### Interior menu item layout

Interior menu items use flex layout with the kind label (`::after` pseudo-element) right-aligned via `margin-left: auto`. Items have hover states with kind-color tinting, CSS transitions for smooth feedback, and `focus-visible` outlines on buttons and source links for keyboard accessibility. The grid column minimum uses `min(16rem, 100%)` to prevent overflow on narrow viewports. Interior menu items list uses `scrollbar-gutter: stable` for consistent layout regardless of scrollbar visibility. Mobile breakpoints increase touch target sizes (`min-height: 2.2rem`) and breadcrumb button targets. Landscape phone breakpoints compact item padding and reduce list max-height to maximize chart visibility. The `repaintList()` function uses stable DOM management via `showEmptyNote()`/`ensureListAttached()` helpers rather than `replaceWith()` to prevent orphaned DOM references. Source links are only rendered when `symbolSourceHref()` returns a valid href; items without a resolvable path render a plain `<span>` instead of an empty anchor.

## Flowchart rendering architecture

Both the module-context and declaration-context flowchart renderers share six extracted helpers to eliminate duplication:

- `createFlowSvg()` — SVG element creation with marker defs and layer ordering.
- `createFlowLegend()` — Legend chip rendering with swatch colors.
- `flowLaneLabel()` — SVG lane label placement.
- `applyFlowScrollTarget()` — Scroll-to-target centering after navigation; temporarily disables smooth scrolling for instant programmatic positioning.
- `computeFlowLayout()` — Three-lane layout geometry computation.
- `buildFlowNodeGroup()` — SVG node construction (rect, title wrapping, subtitle, keyboard/click handlers) using `role="img"` for non-interactive node elements and `role="button"` for interactive ones. All text and assurance indicators are rendered inside a `<clipPath>`-clipped `<g>` group matching the node rect to prevent content overflow on mobile viewports where font scaling can cause text to exceed node boundaries.

Each renderer delegates to the shared helpers for setup, then applies its own context-specific class composition, aria-label construction, and event wiring via `buildFlowNodeGroup`. Node heights for proof-pair and external-dependency sections are pre-computed during layout passes to avoid redundant recalculation. The SVG element carries `aria-roledescription="flowchart"` for screen reader context. Declaration metadata lookups (`declarationModuleOf`, `declarationKindOf`, `declarationLineOf`) use a precomputed `declarationIndex` for O(1) performance instead of scanning all module symbol buckets. The flowchart container uses CSS `contain: layout style` for browser rendering optimization. `drawFlowEdge` includes a self-edge guard to prevent degenerate bezier curves. `minimumFlowWidth` caches results for 200ms to avoid redundant `window.innerWidth` reads during a render cycle. Flow legend uses `role="list"`/`role="listitem"` semantics with `aria-hidden` swatches for screen reader accessibility. Interior menu items use `DocumentFragment` for batch DOM insertion.

### Search scoring optimizations

Module search scoring uses a short-circuit cascade: once a high-confidence match category is found (exact > prefix > substring), lower-priority categories are skipped entirely. Token-based matching is only attempted when no direct string match is found. The label-wrap cache uses spec-guaranteed `Map` insertion-order iteration for FIFO eviction with batch eviction (120 entries per cycle) to amortize eviction cost and prevent single-entry churn on cache-full renders. Frequently queried DOM elements (flowchart-wrap, module-search, search options, feedback, label, interior menu, status, main-content, module-results) are cached once at boot in a `DOM` namespace object to avoid repeated `getElementById` calls during render cycles.

### Declaration search (dot-append)

The declaration search system enables searching for declarations using module-qualified dot notation (e.g., `SeLe4n.Kernel.API.apiInvariantBundle`). It operates through two complementary strategies:

1. **Module-prefix strategy** (`declarationSearchMatch` / `searchDeclarationsInModule`): Progressively tries shorter dot-separated prefixes as exact module candidates, then matches the remaining suffix against declarations in the matched module's interior symbols and declaration index.

2. **Global declaration index strategy** (`buildDeclarationSearchIndex` / `declarationSearchMatches`): When no exact module prefix matches, searches across all declarations using a pre-built `declarationSearchList` indexed from `state.declarationIndex`. This enables cross-module declaration discovery when the user's query doesn't perfectly align with module boundaries.

Both strategies rank results by: exact match (2000) > qualified prefix (1800) > name prefix (1600) > name exact on suffix (1600) > qualified substring (1200) > suffix prefix (1400) > suffix substring (1000). The `declarationSearchMatches()` (plural) function returns multiple ranked results for dropdown suggestions, while `declarationSearchMatch()` (singular) returns the single best match for immediate selection.

Declaration search suggestions are rendered with distinct styling (italic text, left accent border) and carry `data-declaration` attributes for proper selection handling via keyboard and mouse. Multiple declaration suggestions can appear simultaneously in the dropdown when the query contains dots.

## Upstream module structure (reflected in map data)

> **Historical snapshot.** The counts in this section were typed in at the
> 303-module snapshot and are kept as history. At kernel 0.36.41 the corpus is
> 345 modules, IPC 69 files, Architecture 41
> and Capability 315 theorems. Read current figures from `data/site-data.json`
> (`modules`, `subsystems`) — the pipeline projects them and the landing page
> stamps them; this page does not restate them.

The published production corpus comprised 303 modules across 4 layers (the
eight `SeLe4n.Testing.*` framework modules are outside it):

| Layer | Module count | Description |
|-------|-------------|-------------|
| kernel | 268 | Core kernel subsystems |
| platform | 17 | Simulator and RPi5 bindings |
| model | 14 | Object types, structures, state |
| other | 4 | Root modules (`Main`, `SeLe4n.Kernel`, `SeLe4n.Model`, `SeLe4n.Platform`) |

Key structural features visible in the map:

- **Deep IPC modularization**: 52 files covering EndpointQueue/{Core, Transport, WithCaps}, Operations/{CapTransfer, Donation, Endpoint, NotificationBind, SchedulerLemmas}, Invariant/{Structural, EndpointPreservation, NotificationPreservation, CallReplyRecv, Defs, PerCore}, and an 18-module CrossCore/ suite.
- **Architecture expansion**: 31 files including RegisterDecode, SyscallArgDecode, TlbModel, VSpaceInvariant alongside the existing VSpace/VSpaceBackend/Adapter triad.
- **Capability invariant decomposition**: Authority, Defs, PerCore, and a six-module Preservation/ tree with 203 total theorems.

## Troubleshooting checklist

1. Run `node scripts/sync-upstream.mjs` and commit refreshed snapshots (`data/`, `index.html`, `locales/` move together).
2. Validate snapshots with `node scripts/validate-data.mjs`.
3. Run parser and runtime-map regression tests with `node scripts/lib/lean-analysis.test.mjs`, `node scripts/lib/canonical-map.test.mjs`, and `node scripts/lib/map-runtime.test.mjs`.
4. Verify `map.html` references `assets/css/map.css` and `assets/js/map.js`.
5. Validate reverse import-edge integrity with `node scripts/validate-data.mjs` (now includes graph symmetry checks).
