# seLe4n Website

Static site for **seLe4n**, including a marketing homepage and an interactive architecture/codebase map. Covers the Lean 4 kernel model, Rust syscall wrappers, and hardware platform bindings.

## Current website release

- Website version: `0.39.5`
- Lean toolchain target: `4.28.0`

## Repository layout

- `index.html`: main marketing page
- `map.html`: interactive codebase map
- `run.html`: Simulator — step through scenarios: what the kernel does, how it checks, and why it is safe
- `404.html`: not-found page served by GitHub Pages
- `robots.txt` / `sitemap.xml`: crawler policy and page inventory
- `assets/css/`: shared and page-specific styles
- `assets/js/`: runtime scripts (theme, site, map, run, background)
- `data/`: bundled snapshots consumed at runtime
- `scripts/`: sync, validation, and parser utilities
- `docs/`: architecture and map implementation documentation

## Local development workflow

### 1) Refresh bundled data snapshots

```bash
node scripts/sync-upstream.mjs
node scripts/apply-static-values.mjs
```

`sync-upstream.mjs` is the whole data pipeline: one shallow clone of seLe4n at
one revision produces all four bundled snapshots.

```
git clone --depth 1 seLe4n@main
  └─ codebase map            ─┬─→ data/site-data.json          (landing page)
     Lean sources            ─┤   data/map-data.json           (code map)
     rust/ workspace         ─┘     ├─ #rust: crate inventory
                                    └─ data/map-callgraph.json (declaration view)
     docs/execution-traces.json ─→ data/execution-traces.json  (simulator; the bundled
                                   fixture until upstream ships one — validated and
                                   grounded in this checkout either way)
```

The codebase map is the kernel CI's `codebase-map` artifact from a push or
dispatch run at exactly the checkout's commit whose Tier 0 job passed (commits
that still carry `docs/codebase_map.json` in their tree are read from the tree
instead). It must name that commit and its `source_digest` must match the Lean
sources the sync digests itself, or the sync fails; the site never runs the
kernel's generator. A commit is taken only when the kernel CI's image report
can be read at it as well. Unpinned, when `main`'s head lacks either (a run
cancelled after Tier 0 leaves the map and no image report), the sync walks
back at most 20 commits to the newest one with both and warns, naming what each
commit it passed over lacked.

Every published statistic is projected from the canonical
codebase map (`docs/codebase_map.json` in the kernel) — the artifact from which
seLe4n's own README table is generated — and the sync fails rather than publishing a partial projection when
an expected key is missing. The published scope is production Lean: the
artifact's production set (everything outside `tests/`) minus the in-tree
testing framework under `SeLe4n/Testing/`, whose eight modules are framework
code rather than kernel. Modules and theorems are counted over that inventory;
lines are the artifact's `production_loc` minus the framework files, measured on
the digest-verified sources. The kernel's own README table is rendered from the
same artifact at its wider scope, so the landing page says under its hero stats
that the framework is excluded. The Lean sources supply exactly one thing the
artifact does not record, the import graph, and the artifact's
`source_sync.source_digest` is verified over those sources first, so the
snapshots cannot blend two revisions. The site and map snapshots record the same
`commitSha` and `sourceDigest`; `validate-data.mjs` fails if they disagree.

Four figures the artifact does not carry are counted off those digest-verified
sources instead: the syscall surface (`inductive OperationId`'s constructors), the
FFI bridge (`@[extern …]` declarations), and the two enforcement-boundary
tables, whose sizes the kernel proves by `rfl` — the site reads the theorem
rather than a sentence about it. A fifth, `niSteps`, is published only while
every constructor of `NonInterferenceStep` still has its own per-core
non-interference proof, because that correspondence is what the page claims; a
step without one fails the sync and is named.

Two further things are projected rather than written by hand. `subsystems`
carries the architecture diagram's per-layer module and theorem counts, over
the same corpus as the headline figures, addressed in the markup as
`data-live="subsystem.<key>.modules"`. `sourceAnchors` records the line each
deep link's declaration sits on, so a `…/Policy.lean#L281` anchor tracks the
kernel instead of rotting — the sync reads the page to learn which links exist,
so adding one is enough. A label it cannot place is reported, never guessed.

The same checkout's `rust/` workspace is scanned by `scripts/lib/rust-analysis.mjs`
into `map-data.json#rust`: the four production crates with their manifest
facts, per-file item lists, and `unsafe` sites counted at any depth and split
between production and test code. It is descriptive and feeds no landing-page
statistic.

`apply-static-values.mjs` then stamps those values into `index.html` (the
`data-live` spans, JSON-LD version, the footer's commit and date) and into every
`locales/*.json` bundle, whose translated HTML carries its own copy of the same
spans, and stamps the `lastmod` of the snapshot-rendered pages in
`sitemap.xml`. The weekly `sync-sele4n-data.yml` workflow runs this same
pipeline, then `./scripts/check.sh` and the three browser probes, before it pushes.
It uses the git protocol only, so no `GITHUB_TOKEN` and no REST rate limit.

### 2) Validate snapshots

```bash
node scripts/validate-data.mjs
node scripts/validate-traces.mjs
```

### 3) Run parser regression tests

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

`./scripts/check.sh` runs steps 2 and 3 plus `node --check` on every
`assets/js/*.js` in one go, discovering tests by glob; CI and the sync
workflow both call it.

## Runtime data strategy

The site is intentionally local-first: pages render bundled snapshots from
`data/*.json` and never re-derive a published figure in the browser.

The landing page is the strict case. Its statistics come from
`data/site-data.json` alone, and `index.html` ships with those same values
already stamped into the markup, so a failed fetch degrades to the correct
numbers rather than to a guess at them. `connect-src` is `'self'`, which makes
that a rule the browser enforces.

That page once refreshed its figures from five GitHub endpoints and rebuilt them
client-side — a README table parse, a `GET /languages` bytes-per-line estimate,
a tree scan counting only `SeLe4n/Kernel`, a build-job count invented as
`modules × 2`. Each was a second opinion the kernel never gave, and whenever one
won a race or the canonical fetch failed, the page published a number no
upstream source asserts and cached it for thirty days. The projection now
happens once, offline, in `scripts/sync-upstream.mjs`, where it is reviewed,
tested and validated in CI.

`map.html` follows the same rule: it renders `data/map-data.json` and nothing
else, with `connect-src 'self'`. It used to refresh from GitHub on every visit
and focus — downloading the 10 MB upstream artifact, which carries no import
edges, replacing the bundled graph with it, then fetching every Lean file to
regex the edges back — a second pipeline that left networked visitors with an
edgeless graph from an older commit. The weekly sync workflow keeps the bundle
current instead. `run.html` is bundle-only too: it fetches
`data/execution-traces.json` and nothing else, because every source link it
draws points at the commit that snapshot was grounded at.

## Code map layout (0.31.0)

`map.html` is **one section**: the production module workspace. A scope toggle
in its toolbar chooses which languages the workspace is read in — **Lean**,
**Lean + Rust** (the default) or **Rust** — and rides the URL as `scope=`, so a
reading is linkable. Before 0.31.0 the page carried two further sections, a
Rust crate card grid and a repository file inventory; both are gone, and the
Rust half of the codebase is now navigated in the workspace itself.

**Lean scope.** The chart opens on `SeLe4n.Kernel.API` — the kernel's unified
public API, the entry-point surface the subsystems compose into — whenever the
URL carries no `module=`. It shows the selected module's imports, dependents,
proof pair, nearest linked-proof path and external imports; a lane with more
modules than the detail budget is grouped by subsystem
(`SeLe4n.Kernel.IPC`, `SeLe4n.Kernel.Architecture`, …) and each group opens in
place. The chart is always drawn at full size and scrolls inside its frame when
it is wider than its column. The declaration sidebar lists the module's
interior declarations in three tabs (Objects, Contexts/Inits, Extensions); from
1440px it sits beside the chart and follows the scroll, below that it stacks
under the chart.

**Rust scope.** One node per production Rust source file, addressed by the Rust
module path that reaches it (`sele4n-abi::args::cspace`); a crate's library
root is the bare crate name, and a target that is its own crate root — a
binary, the build script — carries that target as a path segment and says so on
the node. The lanes are the module path that reaches the file, the modules it
declares (or, for a leaf, the modules its parent declares alongside it), and
its crate's dependency context — a target-scoped table such as `loom` under
`cfg(loom)` stated under its cfg, dev-dependencies as test-only. Node summaries
carry the counts the crate cards used to: production items, public items,
lines, `unsafe` sites in production code with the test sites named apart, and
the crate-level `#![deny(unsafe_code)]` lint as a separate fact, so
`sele4n-abi`'s three exception sites under its lint stay visible. The
declaration sidebar lists the file's items in four tabs (Types, Functions,
Impls/Mods, Tests), each linked to its source line. Test targets are not nodes:
production code is the map's subject, as it is on the Lean side.

**Lean + Rust scope.** Both languages in one workspace, with the boundary
between them drawn. See *Lean ↔ Rust boundary* below.

`node scripts/map-smoke.mjs` checks all of this in headless Chromium against a
local static server (`python3 -m http.server 4173`); it needs `playwright-core`
on `NODE_PATH` or installed next to the repository. `.github/workflows/ci.yml`
runs it, and every unit test and validator, on each push and pull request.

## Lean ↔ Rust boundary (0.31.0)

The two halves of the codebase meet at named declarations, and the snapshot
already carries enough to say where and in which direction. Two declarations
are the same declaration across the boundary when their names agree once case
convention is normalised away — `ffiGicAcknowledge` and `ffi_gic_acknowledge`,
`ThreadId` and `ThreadId`, `MAX_LABEL` and `maxLabel` — with the Rust side
restricted to `pub` production items of a nameable kind.

What such a pair *means* follows from the Lean side's own kind:

| pair | relation | direction |
|------|----------|-----------|
| Lean `opaque`/`axiom` + Rust `pub fn` | **implements** | Lean declares it with no Lean body, Rust defines it — the kernel calls **down** into the HAL |
| Lean `def` + Rust `pub fn` in a user-space crate | **invokes** | Lean implements it, the syscall wrapper names the same operation — Rust calls **up** into the kernel |
| Lean `def` + Rust `pub fn` in the HAL | **mirrors** | specification and machine code either side of the seam, not a call |
| a type or constant on both sides | **shares** | the data that crosses the boundary |

Only the first is a certainty read straight from the data; the other three are
labelled as what they are and never as a call. The crate's stratum — which side
of the kernel it sits on — is the one editorial fact the model needs, and it
only ever decides how a matched *function* is labelled, never whether a pair
exists. A crate the table does not name is "shared": it gets no direction
rather than a guessed one.

On the bundled snapshot this resolves to **194 declaration-level links over 48
module pairs**, the largest being `SeLe4n.Platform.FFI` ↔ `sele4n-hal::ffi`
(68 `opaque` declarations the HAL defines). In the combined scope a selected
node grows a boundary band under its own context, with an arrow per direction
and the matched declarations named on each edge rather than counted; clicking
one crosses into the other language.

## Code map declaration context and interior explorer

The map flowchart renders its legend in the chart’s upper-right corner so semantic meaning stays attached to the graph during interaction and screenshots while preserving workspace for core flow nodes. Both module-context and declaration-context flowcharts share six extracted helpers (`createFlowSvg`, `createFlowLegend`, `flowLaneLabel`, `applyFlowScrollTarget`, `computeFlowLayout`, `buildFlowNodeGroup`) to eliminate duplication. Node heights are pre-computed during layout passes to avoid redundant recalculation. Flow nodes have smooth CSS transitions on hover and focus for polished visual feedback.

The code map interior panel supports declaration-first navigation:

- Parses theorem-style declarations (`theorem`, `lemma`)
- Parses function-style declarations (`def`, `abbrev`, `opaque`, `instance`)
- Populates all interior declaration groupings used by the UI (`Objects`, `Contexts/Inits`, `Extensions`)
- Defaults each interior kind selector to `All (N)` so Object/Context-Init/Extension scrollboxes open with complete group coverage
- Color-codes interior kind selector options and declaration chips by declaration kind with standardized `color-mix` saturation, smooth CSS transitions, and robust plural-kind fallback resolution so the selector doubles as a visual key for list entries
- Sorts interior declaration results case-insensitively (including `All`) for stable alphabetical scanning
- Keeps the interior declaration filter input focused while typing, preserving caret position across panel rerenders so multi-character filters can be entered reliably
- Includes declaration line metadata for line-accurate blob anchors
- Normalizes legacy symbol payload variants (`byKind`/`by_kind`, `constant`/`constants`) so flow-chart selection updates the interior declaration panels reliably
- Supports declaration-centric canonical payloads (`modules[].declarations`) and derives theorem totals/import graphs when explicit aggregates are omitted
- Preserves declaration-level `called` relationships from upstream `docs/codebase_map.json` into a merged call graph with precomputed reverse index and `declarationIndex` for O(1) caller and metadata lookups
- Clicking any declaration in the interior panel switches the flowchart to declaration context, showing outgoing calls and incoming callers with kind-colored nodes and chaining navigation; declarations with zero relationships display a centered node with an informative empty-state hint; lanes with more than 12 entries become a bounded tree (grouped by module or subsystem, opened a page at a time, capped at 150 nodes per lane) with a filter, so hub declarations with thousands of callers stay fast; the currently selected declaration is highlighted in the interior menu
- Breadcrumb navigation (semantic `<nav>` with `aria-label`) allows free bidirectional traversal between module and declaration contexts, with URL persistence via `decl` parameter and robust module resolution on data load; the generalized context search bar displays `Module.Declaration` in dot-append format with dynamic label updates ("Context search — module" / "Context search — declaration") per context; `flowchart-wrap` `aria-label` updates dynamically per context; declaration flowchart preserves scroll position across re-renders; the Reset button returns from declaration context to module context
- The unified context search bar supports both module and declaration search using a dot-append approach (e.g., `SeLe4n.Kernel.API.apiInvariantBundle` resolves to `SeLe4n.Kernel.API`'s internal `apiInvariantBundle` declaration) via two complementary strategies: (1) progressive module-prefix resolution with declaration suffix matching, and (2) global cross-module search via a pre-built `declarationSearchList` index when no exact module prefix matches; when a declaration is selected via the context search, the flowchart automatically syncs to declaration context; results are ranked by exact/prefix/substring scoring and multiple suggestions appear as styled dropdown entries selectable via keyboard or mouse
- Derives theorem totals from declaration/symbol payloads in `docs/codebase_map.json`, using top-level aggregates only as a last-resort fallback; deduplicates modules appearing in both `modules[]` and `moduleMeta` to prevent double-counting. The landing page does not use this scan — it publishes the artifact's own `readme_sync.proved_theorem_lemma_decls`, which upstream computes over production files only

## Simulator (kernel in action)

`run.html` shows **what the kernel does, how it checks, and why it is safe**. You
step through a scenario, and for every step the page shows the state change, the
checked syscall path that allowed or refused it (entry → decode → lookup → type →
rights, then the arm's own argument decode and flow gate, then the operation, with the
refusing stage and the `KernelError` it returned), and the
security properties and invariants the step relies on — each linked to the Lean
declaration that states or proves it.

It offers seven switchable **scenes**, each drawn from the kernel's own structures and
each readable as the state the step found or the state it left:
**Kernel path** (the registers the kernel decodes with x1 split bit by bit, the
capability pointer walked through guard and radix bits to its slot, every gate in the
order the kernel runs it, and for a tick, a reschedule or an interrupt that entry's own
mechanism), **IPC** (endpoint send and receive queues, notification words, reply
objects, the message and any capability a rendezvous moved, and each thread's state
transition), **Scheduler** (the kernel clock, per-core priority buckets with eligibility
and the next pick, release queues, and scheduling contexts with their head and pending
refills), **CSpace** (CNode slots and the derivation tree, with what a delete or revoke
removed), **Memory** (untyped regions to scale with aligned carves and each untyped
capability's free index, and address spaces with W^X and TLB state), **Information
flow** (the label lattice with every flow the policy admits,
each flow check recomputed from the labels, and the declassification audit log — a
declassification is an audited release, never an edit to the policy). Beside the stage, an inspector explains
the step; below it, a **security guarantees** band (eleven properties, each with its
statement, scope caveat and theorems, the step's own highlighted) and a **kernel
invariants** catalogue (seventeen invariants, each with its predicate, the preservation
theorems that cover the current transition and — labelled as a test, not a proof — the harness's runtime check). An
opt-in, clearly-labeled **sandbox** offers eight perturbations of the state (a thread
queued twice, W+X mapping, a stale TLB entry, an overspent budget, overlapping objects,
…) and shows which invariant each one breaks — illustrating exactly what the Lean proofs
forbid.

The twelve scenarios in `data/execution-traces.json` (trace schema v5) are written by
hand: the kernel does not export traces yet, so they illustrate behaviour rather than
replay a run, and the page says so. What is the kernel's own is every name they cite.
`scripts/sync-upstream.mjs` resolves each function, theorem and predicate in the pinned
seLe4n checkout and stamps its file and line, checks every operation, seL4 syscall, invocation label, required right and
`KernelError` against the kernel's definitions, and refuses to write the snapshot if
anything is missing; `scripts/validate-traces.mjs` cross-checks every stamped line
against the code map's snapshot of the same commit. The validator also recomputes what
the kernel decides — which thread the scheduler picks, where a capability pointer
resolves, whether the capability is of the syscall's type and carries its right, whether
a flow is allowed, what a timer tick charges and releases, where a retype carves, what
an interrupt signals — with the same engine the page runs
(`assets/js/trace-engine.js`), and rejects a step that disagrees. Each preservation
theorem is cited only for the transitions it is about, and that claim is checked
against the kernel's call graph at the same commit. A refused step changes nothing,
because a kernel transition that returns an error returns no state — the validator
enforces that too. `node scripts/run-smoke.mjs` walks every scene of every step in
headless Chromium (each drawn at 1:1, nothing past its edge, keyboard tabs, the sandbox,
a phone, Spanish) and CI runs it on every push. The full design — schema, scenes,
pipeline, and roadmap — is in [docs/SIMULATOR_SPEC.md](docs/SIMULATOR_SPEC.md).

## Documentation index

- [Architecture audit and growth plan](docs/ARCHITECTURE.md)
- [Codebase map end-to-end guide](docs/CODEBASE_MAP.md)
- [Simulator design + trace schema](docs/SIMULATOR_SPEC.md)
- [Upstream trace export (kernel-side bridge)](docs/UPSTREAM_TRACE_EXPORT.md)
- [Testing and validation matrix](docs/TESTING.md)
- [Developer guide (file-by-file orientation)](docs/DEVELOPER_GUIDE.md)
- [Contributing guide](CONTRIBUTING.md)
- [AI development guidance](CLAUDE.md)

## Third-party notices

This repository currently bundles no third-party code.
See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the record of previously included code and its license text.

## License

This project is licensed under the GNU General Public License v3.0 (GPL-3.0). See [LICENSE](LICENSE) for details.
