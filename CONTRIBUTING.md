# Contributing Guide

Thanks for improving the seLe4n website.

> Current release target: **0.39.3**

## Repository principles

- Keep pages static and fast to render.
- Preserve local-first data behavior (`data/*.json` is baseline).
- Maintain strict security headers and safe external link behavior.
- Prefer incremental, test-backed changes.

## Project structure

- `index.html`: landing page
- `map.html`: interactive codebase map
- `run.html`: Simulator (step through scenarios: what the kernel does, how it checks, and why it is safe)
- `assets/css/`: CSS bundles
- `assets/js/`: browser runtime logic
- `scripts/`: snapshot sync and validation tooling
- `docs/`: architecture and operational documentation

## Required checks before committing

Run all checks from repository root with one command — the same script CI and
the data-sync workflow run, so the three cannot drift apart:

```bash
./scripts/check.sh
```

It discovers every `scripts/lib/*.test.mjs` and `assets/js/*.js` by glob, so
today that is:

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
node scripts/validate-data.mjs
node scripts/validate-traces.mjs
node --check assets/js/map.js
node --check assets/js/run.js
node --check assets/js/run-scenes.js
node --check assets/js/trace-engine.js
node --check assets/js/header-nav.js
node --check assets/js/site.js
node --check assets/js/i18n.js
node --check assets/js/theme-init.js
```

## Front-end change checklist

If you changed UI behavior or layout:

1. Verify desktop rendering in `index.html`, `map.html`, and `run.html`.
2. Verify mobile rendering at ~390px width, **and at each breakpoint boundary**
   (1024/768/480px, both sides). Media queries add no specificity, so a
   responsive rule written with fewer classes than the base rule it overrides
   silently loses and the desktop value leaks into the mobile layout — the most
   common source of layout defects in this repo. See the "CSS override weight"
   section in `CLAUDE.md` before adding a rule inside `@media` or `@supports`.
3. Confirm keyboard navigation still works on map page (`j`/`k`, Enter, Escape, detail pills, Arrow keys across the declaration tabs).
4. Confirm declaration context switching works (click declaration → flowchart shows calls/callers → breadcrumb navigation returns to module).
5. On `map.html` with no URL state: the workspace opens on `SeLe4n.Kernel.API` in the **Lean + Rust** scope, over-budget lanes are grouped by subsystem and open in place, the flow chart is drawn at full size (its rendered width equals its `width` attribute) at 1280, 1366, 1440 and 1920px, and the declaration sidebar sits beside the chart from 1440px and below it under that. Switching the scope toggle to Rust must render the Rust module chart at the same 1:1 guarantee with its own four-tab sidebar, each public declaration carrying its `pub` chip beside the name rather than over it; in the combined scope a module with a counterpart (`SeLe4n.Platform.FFI`) must grow the boundary band, and clicking a boundary node must cross into the other language. `node scripts/map-smoke.mjs` checks all of this in headless Chromium (see `docs/TESTING.md`); CI runs it on every push.
6. On the Simulator (`run.html`): confirm transport controls (play/step/scrub, `Space`/`←`/`→`), scenario switching, the scene tabs (arrow keys, `Home`/`End`), the inspector (kernel path with its refusing stage, why it's safe, state changes, source links at the grounded commit), the security guarantees band, the kernel invariants disclosure, and the sandbox's perturbations all work; confirm every scene is drawn at 1:1, `prefers-reduced-motion` disables animation, and the page requests nothing but its bundled `data/execution-traces.json`. `node scripts/run-smoke.mjs` walks every scene of every step in headless Chromium (see `docs/TESTING.md`); CI runs it on every push.
7. Confirm no security regressions (CSP/referrer/permissions-policy meta tags remain intact).

## Data/sync change checklist

If you changed scripts or map data flow:

1. Run the sync pipeline if needed:
   - `node scripts/sync-upstream.mjs` (one clone → all four `data/*.json` snapshots, including the `rust` crate inventory inside `map-data.json` and the declaration call graph in `map-callgraph.json`; `SELE4N_REF=<commit>` pins the checkout; the codebase map comes from the kernel CI's `codebase-map` artifact at that commit, or from its tree on older commits, so the sync needs `GH_TOKEN`)
   - `node scripts/apply-static-values.mjs` (stamps index.html **and** every `locales/*.json` bundle)
2. Run validation script.
3. Ensure generated JSON is committed when intentionally updated — `index.html`,
   `data/`, and `locales/` move together.
4. Document behavior changes in `docs/`.

Published statistics are projected from the kernel's canonical
`docs/codebase_map.json` and from nothing else. If a figure is missing from that
artifact, the sync must fail rather than substitute an estimate — a README
parse, a byte-count heuristic, or an arithmetic guess. See the scope and
substitution rules in `scripts/lib/canonical-map.mjs`.

Two exceptions are deliberate and both read the same pinned checkout rather
than a second source: the version comes from `lakefile.toml`, where the project
declares it (`readme_sync.version` is a copy), and a handful of figures the
artifact's inventory cannot answer — the syscall surface, the FFI bridge, the
enforcement-boundary sizes, the non-interference step coverage — are counted
off the digest-verified Lean sources.

A table that enumerates something the snapshot counts is held to the count:
the API Surface table must list each of the `syscalls` operations once (a
`<code data-op>` entry) and each invocation label in
`site-data.json#invocationLabels` once (`static-values.test.mjs`), because it
once stopped at ID 34 under a lead that said "All 41". Operations carry labels,
not numbers, since the kernel adopted seL4-MCS's syscall set (WS-SX SX7).

**No figure and no line number is written by hand.** That includes the
architecture diagram's per-layer counts (`subsystems`) and the `#L` anchors on
every deep link into the kernel tree (`sourceAnchors`); both are stamped by
`apply-static-values.mjs`, and `static-values.test.mjs` fails on a page span
the snapshot cannot fill or a link the sync did not resolve. If you add a deep
link to the page, re-run the sync and it will be resolved; if you add a layer
to the diagram, add it to `SITE_SUBSYSTEMS` first.

Keep it one pipeline. The landing page and the code map describe the same
production corpus at the same revision, and `validate-data.mjs` enforces it: do
not add a second script that fetches upstream on its own.

## Documentation best practices

- Prefer task-oriented docs over long narrative prose.
- Keep command examples copy/paste-ready.
- Cross-link docs from `README.md` when adding new guides.
- Keep `docs/DEVELOPER_GUIDE.md` in sync when adding/renaming top-level runtime or script files so new contributors can still navigate the codebase quickly.
