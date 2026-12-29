#!/usr/bin/env node
/**
 * The website's data pipeline. One acquisition, one revision, three snapshots.
 *
 *   git clone --depth 1 seLe4n@main          kernel CI, run at that commit
 *     ├─ Lean sources ──── digest ──────┐  ├─ codebase-map: codebase_map.json
 *     │                                 └──┤   (or docs/codebase_map.json in
 *     │                                    │    the tree, on older commits)
 *     │                                    └─ rpi5-kernel-image: image report
 *     ├─ codebase map ─┬─→ data/site-data.json      (landing page)
 *     ├─ Lean sources ─┤   data/map-data.json       (code map)
 *     ├─ rust/ ────────┘     ├─ #rust: crate inventory
 *     │                      └─ data/map-callgraph.json (declaration view)
 *     └─ docs/execution-traces.json ─→ data/execution-traces.json (simulator)
 *
 * There used to be three scripts, each fetching upstream independently. They
 * drifted: site-data was generated at one commit and map-data at another, and
 * the two re-derived the same quantities by different methods, so the landing
 * page and the code map quoted different module and theorem counts for the same
 * kernel. Everything now comes from one checkout at one revision, and the
 * snapshots record the same `commitSha` and `sourceDigest` so
 * `validate-data.mjs` can prove it.
 *
 * The canonical artifact is the source of truth for every published statistic.
 * The kernel CI generates it on each push to `main` (Tier 0 job `test-hygiene`,
 * artifact `codebase-map`); commits from before the kernel stopped committing
 * `docs/codebase_map.json` carry it in their tree instead, and there it is read
 * from the tree. Either way it is held to the checkout: its
 * `repository.head.commit_sha` must be the checkout's commit, and its
 * `source_sync.source_digest` must equal the digest the sync computes itself
 * over the Lean sources it parses. The Lean sources supply exactly one thing
 * the artifact does not record — import edges. The sync never generates the
 * map: that would run kernel code against a checkout it treats as hostile.
 *
 * The Rust workspace is outside the artifact's scope entirely (its digest covers
 * Lean sources only), so the code map's crate inventory is read from the same
 * pinned checkout by `lib/rust-analysis.mjs` and bundled as `map-data.json#rust`.
 * It is descriptive — files, items, visibility, `unsafe` usage, manifests — and
 * feeds no landing-page statistic.
 *
 * Reproducible regeneration: `SELE4N_REF=<40-hex commit>` pins the checkout to
 * that revision instead of the tip of `main`, so a data change can be
 * regenerated and reviewed against one known upstream commit. The snapshot
 * still records `sourceRef: main`; `commitSha` names the exact revision. A
 * pinned run regenerates at the requested revision or not at all: that
 * commit's map, from its tree or its CI artifact, or a failure. Unpinned, the
 * sync takes `main`'s head when its map is readable, and otherwise walks back
 * (at most WALK_BACK_COMMITS) to the newest commit whose map is, warns, and
 * describes that commit.
 *
 * Network shape: one shallow clone (deepened only for a walk back), then a few
 * REST calls to api.github.com and up to two artifact downloads from the
 * kernel's CI at the commit the snapshot describes: the codebase map (unless
 * the tree carries it) and the kernel image's size report. GitHub serves
 * artifacts only to an authenticated caller, so this step needs a token
 * (`GH_TOKEN` or `GITHUB_TOKEN`); any token that can read a public repository
 * will do. It is read once at start, removed from the environment so no child
 * process (git, unzip) inherits it, and sent only in the Authorization header
 * of requests to api.github.com — never to the storage host an artifact
 * download redirects to.
 */
import { writeFile, readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assemblyCodeLines,
  compiledLeanLines,
  withKernelTotals,
  kernelCrates,
  kernelImageFacts,
  kernelRustLines
} from './lib/kernel-size.mjs';
import {
  KERNEL_CI_WORKFLOW,
  KERNEL_IMAGE_ARTIFACT,
  KERNEL_IMAGE_JOB,
  KERNEL_IMAGE_REPORT,
  KERNEL_MAP_ARTIFACT,
  KERNEL_MAP_FILE,
  KERNEL_MAP_JOB,
  artifactEntry,
  ciJobSucceeded,
  ciRunCandidates,
  codebaseMapProvenanceIssues,
  codebaseMapSource,
  liveArtifact
} from './lib/kernel-ci.mjs';
import {
  canonicalCrossChecks,
  canonicalMetricsIssues,
  productionLocReproduction,
  canonicalSourceDigest,
  canonicalSourcePaths,
  checkoutRelativePath,
  isSafeGitRef,
  declarationIndexFromModules,
  externBridgeSize,
  syscallSurfaceSize,
  nonInterferenceCoverage,
  productionModules,
  siteMetricsFromCodebaseMap,
  subsystemMetricsFromCodebaseMap,
  splitCallGraph,
  symbolsFromDeclarations,
  theoremDeclarationCount
} from './lib/canonical-map.mjs';
import { collectSourceAnchors, resolveSourceAnchors } from './lib/source-anchors.mjs';
import { extractImportTokens, inductiveConstructors } from './lib/lean-analysis.mjs';
import { buildRustInventory, stripRustCommentsAndStrings } from './lib/rust-analysis.mjs';
import { validateTraceDataObject, scenarioStates, checkProofCoverage, engine as traceEngine } from './lib/trace-analysis.mjs';
import { groundTrace } from './lib/trace-anchors.mjs';

const REPO = 'swva-technologies/seLe4n';
const SOURCE_REF = 'main';
const REF = process.env.SELE4N_REF || SOURCE_REF;
const PINNED_COMMIT = /^[0-9a-f]{40}$/i.test(REF) ? REF.toLowerCase() : '';
const CLONE_URL = `https://github.com/${REPO}.git`;
const METRICS_PATH = 'docs/codebase_map.json';
const MANIFEST_PATH = 'lakefile.toml';
const TRACES_PATH = 'docs/execution-traces.json';
/* The user-space crate whose wrappers the landing page says cover the whole syscall surface. */
const WRAPPER_CRATE = 'sele4n-sys';
/* The image artifact carries the ELF and the flat image beside the report;
   one far past that is not the artifact this reads. */
const KERNEL_IMAGE_MAX_BYTES = 512 * 1024 * 1024;
const KERNEL_IMAGE_REPORT_MAX_BYTES = 16 * 1024 * 1024;
/* The map is ~26 MB of JSON and compresses well; the caps leave it room to
   grow and refuse anything that is plainly not the map. */
const KERNEL_MAP_MAX_BYTES = 64 * 1024 * 1024;
const KERNEL_MAP_ENTRY_MAX_BYTES = 256 * 1024 * 1024;
/* How far an unpinned sync walks back from main's head for a commit whose map
   it can read. main's runs cancel one another (one concurrency group per
   ref), so the head's run may be cancelled, still running, or failed. */
const WALK_BACK_COMMITS = 20;
const GITHUB_API = 'https://api.github.com';
/* Read once, then taken out of the environment before anything is spawned. */
const GITHUB_TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
delete process.env.GH_TOKEN;
delete process.env.GITHUB_TOKEN;

const ROOT = new URL('../', import.meta.url);
const SITE_FILE = new URL('data/site-data.json', ROOT);
const MAP_FILE = new URL('data/map-data.json', ROOT);
const CALLGRAPH_FILE = new URL('data/map-callgraph.json', ROOT);
const TRACE_FILE = new URL('data/execution-traces.json', ROOT);
const LOCALES_DIR = new URL('locales/', ROOT);

/* Every read of the checkout goes through here; see checkoutRelativePath. */
function inCheckout(work, path) {
  return join(work, checkoutRelativePath(path));
}

if (!isSafeGitRef(REF)) {
  console.error(`SELE4N_REF=${JSON.stringify(REF)} is not a branch, tag or commit name`);
  process.exit(1);
}

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function formatNumber(n) {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function moduleFromPath(path) {
  return path.replace(/\.lean$/, '').replace(/\//g, '.');
}

/**
 * Physical lines the way `wc -l` counts them, plus one for an unterminated
 * last line. Reproduces the artifact's `production_loc` exactly over its own
 * files (canonicalCrossChecks says so if it ever stops), which is what makes
 * subtracting the framework files from that figure sound.
 */
function physicalLineCount(buffer) {
  if (!buffer.length) return 0;
  let count = 0;
  for (const byte of buffer) if (byte === 0x0a) count += 1;
  return buffer[buffer.length - 1] === 0x0a ? count : count + 1;
}

/**
 * The project's declared version, read from the Lean build manifest.
 *
 * This is the one published figure that does not come from the canonical
 * artifact, and it is deliberate: `lakefile.toml` is where the version is
 * *declared*, and `readme_sync.version`, the README badge and the Rust
 * workspace are all copies of it — rust/Cargo.toml says so in a comment. The
 * artifact carries no version outside its README-mirroring block, so taking it
 * from there made the site quote a mirror of a mirror. `canonicalCrossChecks`
 * reports any disagreement between the two, so a stale artifact is visible
 * rather than silent.
 */
function readProjectVersion(work) {
  const manifestPath = inCheckout(work, MANIFEST_PATH);
  if (!existsSync(manifestPath)) {
    throw new Error(`${REPO}@${REF} has no ${MANIFEST_PATH}; the published version is declared there`);
  }
  const manifest = readFileSync(manifestPath, 'utf8');
  // The package version, not a dependency's: take the first `version = "…"`
  // that appears before any `[[require]]`/`[lean_lib …]` sub-table.
  const head = manifest.split(/^\s*\[\[?(?:require|lean_lib|lean_exe)/m)[0];
  const match = /^[^\S\n]*version[^\S\n]*=[^\S\n]*"([^"]+)"/m.exec(head);
  if (!match) throw new Error(`${MANIFEST_PATH} declares no package version`);
  return match[1].trim();
}

function sourceReader(work) {
  return (path) => readFileSync(inCheckout(work, path), 'utf8');
}

/**
 * Resolve the line anchors on the page's deep links against this checkout.
 *
 * Reads the committed surfaces to learn which links exist — adding one to the
 * page is enough, nothing here needs editing — and reports anything it cannot
 * place instead of guessing. An unresolvable label means the declaration
 * changed name or left its file, which is an editorial call: see the note at
 * the top of lib/source-anchors.mjs.
 */
async function buildSourceAnchors(work) {
  const surfaces = [
    new URL('index.html', ROOT),
    ...(await readdir(LOCALES_DIR)).filter((name) => name.endsWith('.json')).sort()
      .map((name) => new URL(name, LOCALES_DIR))
  ];

  const anchors = [];
  for (const file of surfaces) anchors.push(...collectSourceAnchors(await readFile(file, 'utf8')));

  const { resolved, unresolved } = resolveSourceAnchors(anchors, (path) => {
    try { return readFileSync(inCheckout(work, path), 'utf8'); } catch { return undefined; }
  });

  for (const entry of unresolved) {
    console.warn(`   anchor      ${entry.path}#L${entry.line} (${entry.label}): ${entry.reason} — left as written`);
  }

  return resolved;
}

/**
 * The page says the Rust wrappers cover *all* the syscalls. Check it.
 *
 * `syscalls` counts constructors of Lean's `SyscallId` and knows nothing about
 * `sele4n-sys`, so on its own it would let a new Lean syscall land before its
 * wrapper and have the next sync silently upgrade the page's claim to complete
 * coverage. The prose it replaced said "27 of 30", which is the proof that
 * these two surfaces can and do lag each other.
 *
 * So the coverage is verified rather than assumed, the way `niSteps` is: every
 * constructor must be named in the wrapper crate's production sources. This is
 * a gate on publishing a figure, not a figure of its own — the landing page
 * still states nothing the Rust inventory derives, which is the rule in
 * lib/canonical-map.mjs.
 */
function assertSyscallWrapperCoverage(codebaseMap, work, rust, published) {
  const owner = productionModules(codebaseMap).find((moduleInfo) =>
    (moduleInfo.declarations || []).some((d) => d?.name === 'SyscallId' && d?.kind === 'inductive'));
  if (!owner) throw new Error('syscall wrapper coverage: no production module declares `inductive SyscallId`');

  const constructors = inductiveConstructors(readFileSync(inCheckout(work, owner.path), 'utf8'), 'SyscallId') || [];
  if (constructors.length !== published) {
    throw new Error(
      `syscall wrapper coverage: the snapshot publishes ${published} syscalls but \`SyscallId\` has ` +
      `${constructors.length} constructors`
    );
  }

  const crate = (rust?.crates || []).find((entry) => entry.name === WRAPPER_CRATE);
  if (!crate) throw new Error(`syscall wrapper coverage: ${WRAPPER_CRATE} is not in the Rust inventory`);

  // The two sides spell a syscall differently — Lean `cspaceMint`, Rust
  // `SyscallId::CSpaceMint` — so the comparison folds case and separators, the
  // same normalization the code map's boundary matcher uses. Matching the Lean
  // spelling literally is what this check got wrong first, and the gate caught
  // it: it reported 19 of 35 missing against a crate that names all 35.
  const fold = (name) => String(name).toLowerCase().replace(/[^a-z0-9]/g, '');

  // Comments and string literals are stripped first: a syscall named only in a
  // doc comment or an error message is not a wrapper, and counting it would
  // let the page keep claiming coverage the crate does not have.
  let text = '';
  for (const file of crate.files || []) {
    if (file.role === 'test') continue;
    try { text += `\n${stripRustCommentsAndStrings(readFileSync(inCheckout(work, file.path), 'utf8'))}`; }
    catch { /* listed but unreadable */ }
  }

  const wrapped = new Set(
    [...text.matchAll(/\bSyscallId::([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => fold(match[1]))
  );

  const missing = constructors.filter((name) => !wrapped.has(fold(name)));
  if (missing.length) {
    throw new Error(
      `syscall wrapper coverage: ${missing.length} of ${constructors.length} syscalls have no wrapper in ` +
      `${WRAPPER_CRATE} (${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ', …' : ''}). The landing page ` +
      `claims the wrappers cover all of them — correct the prose or wait for the wrappers.`
    );
  }
}

function lineCounter(work) {
  return (path) => {
    try {
      return physicalLineCount(readFileSync(inCheckout(work, path)));
    } catch {
      return undefined;
    }
  };
}

function classifyLayer(moduleName) {
  if (/\.Model\./.test(moduleName)) return 'model';
  if (/\.Kernel\./.test(moduleName)) return 'kernel';
  if (/\.Security\./.test(moduleName) || /\.IFC\./.test(moduleName)) return 'security';
  if (/\.Platform\./.test(moduleName) || /\.Hardware\./.test(moduleName)) return 'platform';
  return 'other';
}

// ── Acquire one verified checkout ──────────────────────────────────────────

function checkoutHead(work) {
  return {
    commitSha: git(work, ['rev-parse', 'HEAD']).trim(),
    committedAt: new Date(git(work, ['show', '-s', '--format=%cI', 'HEAD']).trim()).toISOString(),
    files: git(work, ['ls-tree', '-r', '--name-only', 'HEAD']).split('\n').filter(Boolean)
  };
}

function digestOf(work, files) {
  return canonicalSourceDigest(createHash('sha256'), canonicalSourcePaths(files), (path) =>
    readFileSync(inCheckout(work, path)));
}

/**
 * Clone the kernel and settle on the one commit the snapshot describes, with
 * that commit's codebase map.
 *
 * The map is read from the commit's tree while the commit carries one (every
 * commit before the kernel stopped committing `docs/codebase_map.json`), and
 * otherwise from the kernel CI's `codebase-map` artifact of a run at exactly
 * that commit. Either way it is held to the checkout: it names the commit,
 * and its `source_digest` covers the Lean sources the sync digests itself. A
 * mismatch fails the sync; nothing recovers to another revision.
 *
 * A pinned `SELE4N_REF` is that commit's map or a failure. Unpinned, the head
 * of `main` is taken when its map is readable; when it is not (its run is
 * still going, was cancelled, or failed Tier 0), the sync walks back along
 * main's first-parent history, at most WALK_BACK_COMMITS commits, to the
 * newest commit whose map it can read, says so, and describes that commit.
 */
async function acquire() {
  const work = await mkdtemp(join(tmpdir(), 'sele4n-sync-'));
  try {
    return await acquireInto(work);
  } catch (error) {
    // The caller's finally block only runs once acquire() has returned, so
    // without this a failed clone, a malformed artifact or a digest mismatch
    // would strand a ~64 MB checkout in the system temp directory.
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}

/* The checkout is data. Links are written out as plain files holding their
   target (core.symlinks=false), so nothing read through a checkout path can
   be a file outside it; no submodule is fetched; and no hook is installed
   from a template directory. */
const CLONE_FLAGS = ['--quiet', '--depth', '1', '--no-recurse-submodules', '--template=',
  '--config', 'core.symlinks=false', '--config', 'core.hooksPath=/dev/null'];

function checkoutCommit(work, commitSha) {
  git(work, ['checkout', '--quiet', '--detach', commitSha]);
}

async function acquireInto(work) {
  if (PINNED_COMMIT) {
    // A pinned revision: shallow-clone the default branch, then fetch the
    // commit by SHA (GitHub serves reachable commits) and check it out.
    execFileSync('git', ['clone', ...CLONE_FLAGS, CLONE_URL, work],
      { stdio: ['ignore', 'ignore', 'pipe'] });
    execFileSync('git', ['-C', work, 'fetch', '--quiet', '--depth', '1', 'origin', PINNED_COMMIT],
      { stdio: ['ignore', 'ignore', 'pipe'] });
    git(work, ['checkout', '--quiet', 'FETCH_HEAD']);
  } else {
    execFileSync('git', ['clone', ...CLONE_FLAGS, '--branch', REF, CLONE_URL, work],
      { stdio: ['ignore', 'ignore', 'pipe'] });
  }

  const tip = checkoutHead(work);
  const atTip = await codebaseMapAt(work, tip);
  if (atTip) return { work, ...atTip, walkedBack: false };
  if (PINNED_COMMIT) {
    throw new Error(
      `SELE4N_REF=${PINNED_COMMIT.slice(0, 7)} carries no ${METRICS_PATH}, and no ${KERNEL_CI_WORKFLOW} push or dispatch run at it ` +
      `has a passing "${KERNEL_MAP_JOB}" job with an unexpired ${KERNEL_MAP_ARTIFACT} artifact. A pinned sync reads that ` +
      `commit's map or none (artifacts expire after 90 days).`
    );
  }

  // Deepen to the walk's reach, then try main's first-parent history newest first.
  execFileSync('git', ['-C', work, 'fetch', '--quiet', '--depth', String(WALK_BACK_COMMITS), 'origin', tip.commitSha],
    { stdio: ['ignore', 'ignore', 'pipe'] });
  const history = git(work, ['rev-list', '--first-parent', `--max-count=${WALK_BACK_COMMITS}`, tip.commitSha])
    .split('\n').filter((line) => /^[0-9a-f]{40}$/.test(line));
  for (const commitSha of history.slice(1)) {
    checkoutCommit(work, commitSha);
    const found = await codebaseMapAt(work, checkoutHead(work));
    if (!found) continue;
    console.warn(
      `⚠️  ${REF}'s head ${tip.commitSha.slice(0, 7)} has no readable codebase map (no passing "${KERNEL_MAP_JOB}" run with ` +
      `its ${KERNEL_MAP_ARTIFACT} artifact yet); the snapshot describes ${commitSha.slice(0, 7)}, ` +
      `${history.indexOf(commitSha)} commit(s) behind it.`
    );
    return { work, ...found, walkedBack: true };
  }
  throw new Error(
    `none of the last ${history.length} commits of ${REF} (${tip.commitSha.slice(0, 7)} back) carries a readable codebase map: ` +
    `no ${METRICS_PATH} in the tree and no passing "${KERNEL_MAP_JOB}" run with an unexpired ${KERNEL_MAP_ARTIFACT} artifact. ` +
    `Wait for the kernel CI to finish on main, or pin SELE4N_REF.`
  );
}

/**
 * The verified codebase map of the checked-out commit `head`, or undefined
 * when that commit has none to read (no file in its tree, no artifact from a
 * passing run). A map that is there but does not describe the commit fails.
 */
async function codebaseMapAt(work, head) {
  let codebaseMap;
  let where;
  const source = codebaseMapSource(head.files, METRICS_PATH);
  if (source === 'tree') {
    // Commits from before the kernel stopped committing the map carry it in
    // their tree; reading it there keeps a pinned sync of history working.
    // Later commits have no such file, and only the CI artifact applies.
    where = `${METRICS_PATH} at ${head.commitSha.slice(0, 7)}`;
    codebaseMap = JSON.parse(readFileSync(inCheckout(work, METRICS_PATH), 'utf8'));
  } else {
    const found = await fetchCiArtifactEntry({
      commitSha: head.commitSha,
      job: KERNEL_MAP_JOB,
      artifact: KERNEL_MAP_ARTIFACT,
      entry: KERNEL_MAP_FILE,
      maxArchiveBytes: KERNEL_MAP_MAX_BYTES,
      maxEntryBytes: KERNEL_MAP_ENTRY_MAX_BYTES
    });
    if (!found) return undefined;
    where = `${KERNEL_MAP_ARTIFACT} of run ${found.runId}`;
    codebaseMap = JSON.parse(found.text);
  }

  const issues = canonicalMetricsIssues(codebaseMap);
  if (issues.length) throw new Error(`canonical metrics unavailable in ${where}:\n  ${issues.join('\n  ')}`);
  const sourceDigest = digestOf(work, head.files);
  const provenance = codebaseMapProvenanceIssues(codebaseMap, head.commitSha, sourceDigest, where, source);
  if (provenance.length) throw new Error(`${where} does not describe the checkout:\n  ${provenance.join('\n  ')}`);
  return { codebaseMap, head, sourceDigest, mapOrigin: where };
}

// ── Snapshot builders ──────────────────────────────────────────────────────

function buildSiteData(codebaseMap, head, sourceDigest, work, sourceAnchors) {
  const projectVersion = readProjectVersion(work);
  const metrics = siteMetricsFromCodebaseMap(codebaseMap, {
    lineCount: lineCounter(work),
    sourceText: sourceReader(work),
    projectVersion
  });
  if (metrics.lines === undefined) {
    // Either the framework files could not be counted, or the physical count
    // over the artifact's own production files no longer reproduces
    // production_loc — then the subtraction would mix two counting methods,
    // and no figure is better than a wrong one.
    const check = productionLocReproduction(codebaseMap, lineCounter(work));
    if (check.checked && !check.matches) {
      throw new Error(
        `lines could not be projected: readme_sync.production_loc says ${check.stated} but the sources count ` +
        `${check.counted} physical lines over the artifact's production files, so subtracting the framework files ` +
        `would mix two counting methods. Upstream must regenerate the artifact.`
      );
    }
    throw new Error('lines could not be projected: the framework files to subtract from readme_sync.production_loc were not readable');
  }
  // Both are counted off the verified sources and both are published as prose
  // the page states in three places. A missing one means the declaration moved
  // or the tree is unreadable; publishing the previous number instead is
  // exactly the drift this pass is undoing.
  if (metrics.syscalls === undefined) {
    throw new Error(
      'syscalls could not be counted: the artifact lists no production `inductive SyscallId`, or its source was ' +
      'unreadable. The syscall surface is published on the landing page and must not fall back to a stale figure.'
    );
  }
  // The API table lists each labelled operation under the invocation label
  // that selects it (WS-SX SX7: x7 names an seL4 syscall, x1's label the
  // operation); the labels are sparse, so the count cannot describe them.
  if (!Array.isArray(metrics.invocationLabels) || metrics.invocationLabels.length === 0 ||
      metrics.invocationLabels.length > metrics.syscalls) {
    throw new Error(
      'invocation labels could not be read: `SyscallId.label?` does not give every `SyscallId` constructor an ' +
      'arm, or gives two operations one label. The API table is checked against them.'
    );
  }
  if (metrics.externs === undefined) {
    throw new Error('externs could not be counted: a production Lean source was unreadable');
  }
  // The security card states these four as facts about the kernel, so a figure
  // that cannot be derived stops the sync rather than leaving the last one in
  // place. `niSteps` is the sharpest: it is published only while every
  // constructor of `NonInterferenceStep` actually has its own proof, because
  // that correspondence — not the total — is what the page claims.
  if (metrics.niSteps === undefined) {
    const coverage = nonInterferenceCoverage(codebaseMap, sourceReader(work));
    const missing = coverage?.missing ?? [];
    throw new Error(
      missing.length
        ? `non-interference coverage is incomplete: ${missing.length} of ${coverage.steps} NonInterferenceStep ` +
          `constructor(s) have no nonInterference_perCore_ theorem (${missing.slice(0, 5).join(', ')}` +
          `${missing.length > 5 ? ', …' : ''}). The security card claims one proof per step.`
        : 'non-interference coverage could not be derived: no production module declares `inductive NonInterferenceStep`'
    );
  }
  if (metrics.niCrossCore === undefined) {
    throw new Error('cross-core non-interference theorems could not be counted: NonInterferenceCrossCore is not in the production inventory');
  }
  for (const [key, theorem] of [['enforcementOps', 'enforcementBoundaryExtended_count'], ['enforcementOpsPerCore', 'enforcementBoundaryPerCore_count']]) {
    if (metrics[key] === undefined) {
      throw new Error(`${key} could not be read: no production module proves \`${theorem}\` with a \`.length = N\` statement`);
    }
  }
  return {
    version: metrics.version,
    leanVersion: metrics.leanVersion,
    modules: metrics.modules,
    lines: formatNumber(metrics.lines),
    theorems: metrics.theorems,
    syscalls: metrics.syscalls,
    invocationLabels: metrics.invocationLabels,
    externs: metrics.externs,
    niSteps: metrics.niSteps,
    niCrossCore: metrics.niCrossCore,
    enforcementOps: metrics.enforcementOps,
    enforcementOpsPerCore: metrics.enforcementOpsPerCore,
    scripts: head.files.filter((path) => /^scripts\/.*\.sh$/.test(path)).length,
    docs: head.files.filter((path) => /^docs\/.*\.(md|txt)$/.test(path)).length,
    admitted: metrics.admitted,
    // The architecture diagram's per-layer figures, over the same corpus and
    // the same declaration inventory as `modules` and `theorems` above. Typed
    // into the markup until 0.32.0, where ten of twelve had gone stale.
    subsystems: subsystemMetricsFromCodebaseMap(codebaseMap),
    // Where each deep link's declaration is written in this revision, so the
    // page's `#L` anchors are stamped rather than maintained by hand. The
    // revision goes with them: the unpinned sync walks back from `main`'s head
    // when that commit has no readable codebase map yet, and a line resolved
    // there is not a line on `main`.
    sourceAnchors,
    sourceAnchorRef: head.commitSha,
    commitSha: head.commitSha.slice(0, 7),
    updatedAt: head.committedAt,
    sourceRepo: REPO,
    sourceRef: SOURCE_REF,
    metricsSource: METRICS_PATH,
    // Production Lean only: the artifact's production scope minus the in-tree
    // testing framework — see the scope note in lib/canonical-map.mjs.
    metricsScope: 'production',
    schemaVersion: codebaseMap.schema_version,
    sourceDigest,
    generatedAt: new Date().toISOString()
  };
}

/**
 * Build the code map over the same production corpus the landing page counts,
 * so both pages describe one module universe.
 *
 * Declarations come from the artifact; only the import graph is parsed here,
 * because only the import graph is missing from it.
 */
function buildMapData(codebaseMap, head, sourceDigest, work) {
  const modules = productionModules(codebaseMap);
  // Call targets are full names; the index places each one on the module
  // and listed name the map shows it under.
  const declarationIndex = declarationIndexFromModules(modules);

  const moduleMap = Object.create(null);
  const moduleMeta = Object.create(null);
  const importsFrom = Object.create(null);
  const externalImportsFrom = Object.create(null);

  for (const moduleInfo of modules) moduleMap[moduleInfo.module] = moduleInfo.path;

  for (const moduleInfo of modules) {
    const name = moduleInfo.module;
    const internal = [];
    const external = [];
    const seenInternal = Object.create(null);
    const seenExternal = Object.create(null);

    let source = '';
    try {
      source = readFileSync(inCheckout(work, moduleInfo.path), 'utf8');
    } catch {
      // The digest guarantees the file is present; treat a read failure as an
      // import-less module rather than losing the node from the graph.
    }

    for (const token of extractImportTokens(source)) {
      if (moduleMap[token]) {
        if (seenInternal[token]) continue;
        seenInternal[token] = true;
        internal.push(token);
      } else {
        if (seenExternal[token]) continue;
        seenExternal[token] = true;
        external.push(token);
      }
    }

    importsFrom[name] = internal;
    externalImportsFrom[name] = external;

    moduleMeta[name] = {
      layer: classifyLayer(name),
      theorems: theoremDeclarationCount(moduleInfo.declarations),
      symbols: symbolsFromDeclarations(moduleInfo.declarations, name, declarationIndex)
    };
  }

  return {
    files: head.files,
    modules: modules.map((moduleInfo) => moduleInfo.module),
    moduleMap,
    moduleMeta,
    // No `importsTo`: the runtime rebuilds the reverse edges from importsFrom
    // in every case, so shipping them was 63 KB of a derived index.
    importsFrom,
    externalImportsFrom,
    // The production Rust crates, from the same checkout: the map renders them
    // beside the Lean modules as the other half of the production code.
    rust: buildRustInventory(head.files, (path) => readFileSync(inCheckout(work, path), 'utf8')),
    commitSha: head.commitSha,
    metricsSource: METRICS_PATH,
    sourceDigest,
    generatedAt: new Date().toISOString()
  };
}

/**
 * Adopt the upstream trace export once it exists; keep the fixture until then.
 *
 * Either way the trace is grounded in this checkout before it is written: every
 * declaration it names is resolved to a file and line here, and every syscall,
 * right and error it restates is checked against the kernel's own definitions
 * (trace-anchors.mjs). A name that no longer resolves fails the sync rather
 * than shipping a simulator that cites code the kernel no longer has.
 */
async function writeTraces(work, head, version, callGraph) {
  const path = inCheckout(work, TRACES_PATH);
  const upstream = existsSync(path);
  if (!upstream) console.warn(`⚠️  ${REPO} has no ${TRACES_PATH} yet — keeping the bundled reference fixture.`);
  const traces = JSON.parse(readFileSync(upstream ? path : TRACE_FILE, 'utf8'));
  const label = upstream ? `upstream ${TRACES_PATH}` : 'the bundled trace fixture';

  const errors = validateTraceDataObject(traces);
  if (errors.length) {
    throw new Error(`${label} failed validation; refusing to write the snapshot:\n  ${errors.join('\n  ')}`);
  }
  const issues = groundTrace(traces, {
    readSource: (file) => (existsSync(inCheckout(work, file)) ? readFileSync(inCheckout(work, file), 'utf8') : undefined),
    commitSha: head.commitSha,
    version,
    // The tables the engine decides gates from are the kernel's: compared
    // with the checkout's, entry for entry (`checkEngineTables`).
    engine: traceEngine
  });
  if (issues.length) {
    throw new Error(`${label} names kernel facts this checkout does not have:\n  ${issues.join('\n  ')}`);
  }

  // A resolved name is not a relevant one: each preservation theorem must be
  // about the transition it is cited for, by this revision's own call graph.
  const coverage = checkProofCoverage(traces, callGraph);
  if (coverage.length) {
    throw new Error(`${label} cites theorems for transitions they are not about:\n  ${coverage.join('\n  ')}`);
  }

  let steps = 0;
  for (const scenario of traces.scenarios) steps += scenarioStates(scenario).length; // fold dry-run must not throw
  await writeFile(TRACE_FILE, JSON.stringify(traces, null, 2) + '\n', 'utf8');
  console.log(`   traces      ${traces.scenarios.length} scenario(s), ${steps} step(s), source=${traces.source}, grounded at ${head.commitSha.slice(0, 7)}`);
}

// ── The kernel CI's artifacts ──────────────────────────────────────────────

/** One GET against the REST API, authenticated; the response itself, unread. */
async function githubRequest(path, options = {}) {
  if (!GITHUB_TOKEN) {
    throw new Error(
      `reading the kernel CI's artifacts (the codebase map, the image report) needs a GitHub token: GitHub serves Actions ` +
      `artifacts only to an authenticated caller. Set GH_TOKEN (any token that can read a public repository).`
    );
  }
  const response = await fetch(`${GITHUB_API}${path}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(120_000),
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      'User-Agent': 'sele4n-site-sync',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    ...options
  });
  return response;
}

async function githubJson(path) {
  const response = await githubRequest(path);
  if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
  return response.json();
}

/**
 * One file out of an artifact the kernel CI uploaded at exactly `commitSha`:
 * `{ text, runId }`, or undefined when no run qualifies. A run qualifies when
 * it is a completed push or dispatch run at that commit (`ciRunCandidates`),
 * its job `job` passed (`ciJobSucceeded`), and it still carries an unexpired
 * artifact `artifact` (`liveArtifact`); the newest such run is read. Anything
 * wrong with what a qualifying run serves — too large, a failed download, not
 * exactly one entry of that name — fails rather than falls through to an
 * older run.
 */
async function fetchCiArtifactEntry({ commitSha, job, artifact: name, entry, maxArchiveBytes, maxEntryBytes }) {
  const listing = await githubJson(
    `/repos/${REPO}/actions/workflows/${KERNEL_CI_WORKFLOW}/runs?head_sha=${commitSha}&status=completed&per_page=100`);
  for (const run of ciRunCandidates(listing.workflow_runs, commitSha)) {
    const jobs = await githubJson(`/repos/${REPO}/actions/runs/${run.id}/jobs?per_page=100`);
    if (!ciJobSucceeded(jobs.jobs, job)) continue;
    const artifacts = await githubJson(`/repos/${REPO}/actions/runs/${run.id}/artifacts?name=${name}&per_page=100`);
    const artifact = liveArtifact(artifacts.artifacts, name);
    if (!artifact) continue;
    if (!(artifact.size_in_bytes <= maxArchiveBytes)) {
      throw new Error(`${name} of run ${run.id} is ${artifact.size_in_bytes} bytes, past the ${maxArchiveBytes} this reads`);
    }
    // The API answers with a redirect to short-lived storage. The token goes
    // to api.github.com only; the storage URL carries its own signature.
    const redirect = await githubRequest(`/repos/${REPO}/actions/artifacts/${artifact.id}/zip`);
    const location = redirect.headers.get('location');
    if (redirect.status !== 302 || !location || !location.startsWith('https://')) {
      throw new Error(`the download of ${name} (run ${run.id}) answered ${redirect.status} with no https redirect`);
    }
    const download = await fetch(location, { redirect: 'error', signal: AbortSignal.timeout(300_000) });
    if (!download.ok) throw new Error(`the ${name} archive of run ${run.id} answered ${download.status}`);
    const bytes = Buffer.from(await download.arrayBuffer());
    if (bytes.length > maxArchiveBytes) throw new Error(`the ${name} archive is ${bytes.length} bytes`);

    // Unpacked by the real tool, one named entry to stdout: nothing in the
    // archive is written to disk under a name it chose.
    const dir = await mkdtemp(join(tmpdir(), 'sele4n-artifact-'));
    try {
      const zip = join(dir, 'artifact.zip');
      await writeFile(zip, bytes);
      const found = artifactEntry(execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }), entry);
      if (found.issue) throw new Error(`${name} of run ${run.id}: ${found.issue}`);
      const text = execFileSync('unzip', ['-p', zip, found.entry], { encoding: 'utf8', maxBuffer: maxEntryBytes });
      return { text, runId: run.id };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  return undefined;
}

/**
 * `kernel-image-report.json` from the kernel CI's image artifact at exactly
 * `commitSha`, with the run it came from. The snapshot describes one
 * revision, so an image built at any other commit is not its image: when no
 * successful run at that commit carries the artifact, the sync fails and
 * says so rather than quote another revision's size.
 */
async function fetchKernelImageReport(commitSha) {
  const found = await fetchCiArtifactEntry({
    commitSha,
    job: KERNEL_IMAGE_JOB,
    artifact: KERNEL_IMAGE_ARTIFACT,
    entry: KERNEL_IMAGE_REPORT,
    maxArchiveBytes: KERNEL_IMAGE_MAX_BYTES,
    maxEntryBytes: KERNEL_IMAGE_REPORT_MAX_BYTES
  });
  if (found) return { report: JSON.parse(found.text), runId: found.runId };
  throw new Error(
    `no ${KERNEL_CI_WORKFLOW} run at ${commitSha.slice(0, 7)} has a passing "${KERNEL_IMAGE_JOB}" job and its ${KERNEL_IMAGE_ARTIFACT}, ` +
    `so the kernel's image size at the snapshot's commit is unknown. That commit needs a push or workflow_dispatch run of ` +
    `the kernel's CI (a pull_request run builds a merge commit), and its artifact expires after 90 days.`
  );
}

// ── Kernel size ────────────────────────────────────────────────────────────

/**
 * The `kernel` block of site-data: the image from the CI report, the compiled
 * Lean the report names when it names any, and the Rust and assembly of the
 * crates the kernel binary is built from.
 */
async function buildKernelSize(work, head, rust) {
  if (process.env.SELE4N_KERNEL_IMAGE === 'skip') {
    // Development only, where the artifact's storage host is unreachable: the
    // snapshot is written without its kernel block, which validate-data.mjs
    // refuses, so a run like this can never be published.
    console.warn('⚠️  SELE4N_KERNEL_IMAGE=skip: the kernel block is left out; this snapshot cannot pass validation.');
    return undefined;
  }
  const { report, runId } = await fetchKernelImageReport(head.commitSha);
  // The report names the commit it was built from, and writes it only when the
  // archive's tree is that commit's. The run was chosen by its head SHA; this
  // holds the report itself to the same commit, so an artifact uploaded by a
  // run of one commit can never be quoted for another.
  if (report.commit !== head.commitSha) {
    throw new Error(`${KERNEL_IMAGE_REPORT} of run ${runId} was built from ${report.commit ?? 'an unnamed commit'}, not the snapshot's ${head.commitSha}`);
  }
  const image = kernelImageFacts(report);
  if (image.issues.length) {
    throw new Error(`${KERNEL_IMAGE_REPORT} of run ${runId} cannot be quoted:\n  ${image.issues.join('\n  ')}`);
  }

  const rustLines = kernelRustLines(rust);
  if (!rustLines) throw new Error('no crate of the Rust workspace declares the kernel binary target');
  const { crates } = kernelCrates(rust);
  const asmFiles = head.files.filter((path) => /\.[sS]$/.test(path)
    && crates.some((crate) => path.startsWith(`${crate.path}/src/`)));
  if (!asmFiles.length) throw new Error('the kernel crates carry no assembly source; the boot path is written in it');
  const asmLines = asmFiles.reduce((total, path) => total + assemblyCodeLines(readFileSync(inCheckout(work, path), 'utf8')), 0);

  const kernel = {
    imageRunId: runId,
    ...image.facts,
    rustLines: rustLines.lines,
    rustCrates: rustLines.crates,
    asmLines,
    asmFiles: asmFiles.length
  };
  if (report.lean_compiled_source !== undefined) {
    const lean = compiledLeanLines(report.lean_compiled_source, (path) =>
      (existsSync(inCheckout(work, path)) ? readFileSync(inCheckout(work, path), 'utf8') : undefined));
    if (lean.issues.length) {
      throw new Error(`${KERNEL_IMAGE_REPORT} of run ${runId} names compiled Lean this checkout does not have:\n  ${lean.issues.join('\n  ')}`);
    }
    Object.assign(kernel, {
      leanLines: lean.lines,
      leanDeclarations: lean.declarations,
      leanModules: lean.modules,
      leanInlinedLines: lean.inlinedLines,
      leanInlinedDeclarations: lean.inlinedDeclarations
    });
  }
  return withKernelTotals(kernel);
}

// ── Run ────────────────────────────────────────────────────────────────────

const { work, codebaseMap, head, sourceDigest, mapOrigin, walkedBack } = await acquire();

try {
  for (const note of canonicalCrossChecks(codebaseMap, {
    lineCount: lineCounter(work),
    sourceText: sourceReader(work),
    projectVersion: readProjectVersion(work)
  })) console.warn(`⚠️  ${note}`);

  const sourceAnchors = await buildSourceAnchors(work);
  const siteData = buildSiteData(codebaseMap, head, sourceDigest, work, sourceAnchors);
  const mapData = buildMapData(codebaseMap, head, sourceDigest, work);
  assertSyscallWrapperCoverage(codebaseMap, work, mapData.rust, siteData.syscalls);
  const kernel = await buildKernelSize(work, head, mapData.rust);
  if (kernel) siteData.kernel = kernel;
  // The call graph ships as a file of its own, loaded by the declaration view
  // on first use; it carries the snapshot's provenance so the two cannot drift.
  const callGraphData = splitCallGraph(mapData);

  await writeFile(SITE_FILE, JSON.stringify(siteData, null, 2) + '\n');
  // Written compact: this snapshot is the dominant payload on map.html, and
  // indenting it costs roughly 100 KB of gzipped transfer for a generated file
  // no one reads as text. site-data.json and execution-traces.json stay
  // indented; they are small and people do read them.
  await writeFile(MAP_FILE, JSON.stringify(mapData) + '\n');
  await writeFile(CALLGRAPH_FILE, JSON.stringify(callGraphData) + '\n');
  await writeTraces(work, head, siteData.version, callGraphData.callGraph);

  const edges = Object.values(mapData.importsFrom).reduce((total, deps) => total + deps.length, 0);
  console.log(`Synced ${REPO}@${head.commitSha.slice(0, 7)}${PINNED_COMMIT ? ' (SELE4N_REF)' : walkedBack ? ` (walked back from ${REF}'s head)` : ` (${REF})`} · map from ${mapOrigin}`);
  console.log(`   site-data   v${siteData.version} · ${formatNumber(siteData.theorems)} theorems · ${siteData.lines} lines · ${siteData.modules} modules · ${siteData.admitted} admitted`);
  console.log(`   map-data    ${mapData.modules.length} modules · ${edges} import edges · ${mapData.files.length} files`);
  const callers = Object.values(callGraphData.callGraph).reduce((total, graph) => total + Object.keys(graph).length, 0);
  console.log(`   callgraph   ${callers} declarations with calls across ${Object.keys(callGraphData.callGraph).length} modules`);
  const rustFiles = mapData.rust.crates.reduce((total, crate) => total + crate.sourceFiles, 0);
  console.log(`   rust        ${mapData.rust.crates.length} crate(s) · ${rustFiles} source files · ${mapData.rust.crates.map((crate) => crate.name).join(', ')}`);
  const k = siteData.kernel;
  if (k) console.log(`   kernel      ${formatNumber(k.imageBytes)} B image (run ${k.imageRunId}) · ${formatNumber(k.rustLines)} Rust · ${formatNumber(k.asmLines)} asm${k.leanLines === undefined ? ' · compiled Lean not in the report' : ` · ${formatNumber(k.leanLines)} compiled Lean (+${formatNumber(k.leanInlinedLines)} inlined)`}`);
  const anchorCount = Object.values(sourceAnchors).reduce((total, labels) => total + Object.keys(labels).length, 0);
  console.log(`   anchors     ${anchorCount} deep link(s) resolved across ${Object.keys(sourceAnchors).length} source file(s)`);
} finally {
  await rm(work, { recursive: true, force: true });
}
