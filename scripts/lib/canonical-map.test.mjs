/**
 * Tests for the contract with seLe4n's canonical codebase map.
 *
 * The projection these cover was once written against a schema that does not
 * exist (`lean_version`, `build_jobs`, `stats.*`, a top-level `files[]`), and
 * its tests passed because their fixtures were built in the same invented
 * shape. Keep every fixture here shaped like the real artifact: if upstream
 * renames a key, the failure belongs in this file, not on the website.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  SITE_SUBSYSTEMS,
  admittedCountFromCodebaseMap,
  artifactProductionModules,
  canonicalCrossChecks,
  canonicalMetricsIssues,
  canonicalSourceDigest,
  canonicalSourcePaths,
  checkoutRelativePath,
  isSafeGitRef,
  compareCanonicalPaths,
  crossCoreNonInterferenceCount,
  declarationIndexFromModules,
  parsePrivateName,
  enforcementBoundarySize,
  excludedFrameworkModules,
  isArtifactProductionModule,
  isProductionModule,
  nonInterferenceCoverage,
  productionLocReproduction,
  productionModules,
  siteDeclarationNames,
  siteMetricsFromCodebaseMap,
  subsystemMetricsFromCodebaseMap,
  subsystemNamespaces,
  symbolsFromDeclarations,
  splitCallGraph,
  syscallInvocationLabels,
  theoremDeclarationCount,
} from './canonical-map.mjs';

/**
 * The symbol maps are null-prototype objects — their keys are arbitrary Lean
 * identifiers, and a declaration named `toString` or `constructor` must not
 * collide with Object.prototype. deepEqual compares prototypes, so spread
 * before asserting.
 */
const plain = (value) => ({ ...value });

/** A faithful miniature of docs/codebase_map.json at schema_version 2.0.0. */
function canonicalMap(overrides = {}) {
  return {
    schema_version: '2.0.0',
    repository: {
      name: 'swva-technologies/seLe4n',
      head: {
        branch: 'main',
        commit_sha: 'bb61196fad5baa8e189ade361570f7547b0cfaa6',
        committed_at_utc: '2026-09-05T15:04:11+00:00'
      }
    },
    source_sync: {
      scope: ['SeLe4n/**/*.lean', 'Main.lean', 'tests/**/*.lean'],
      digest_algorithm: 'sha256',
      source_digest: 'b'.repeat(64)
    },
    summary: { module_count: 3, declaration_count: 5 },
    readme_sync: {
      version: '0.34.56',
      lean_toolchain: 'v4.28.0',
      production_files: 2,
      production_loc: 330569,
      test_files: 1,
      test_loc: 68907,
      proved_theorem_lemma_decls: 11000
    },
    modules: [
      {
        module: 'SeLe4n.Kernel.API',
        path: 'SeLe4n/Kernel/API.lean',
        declaration_count: 2,
        declarations: [
          { kind: 'theorem', name: 'apiInvariantBundle_default', full_name: 'SeLe4n.Kernel.apiInvariantBundle_default',
            line: 155, called: ['SeLe4n.Kernel.dispatch'] },
          { kind: 'def', name: 'dispatch', full_name: 'SeLe4n.Kernel.dispatch', line: 200, called: [] }
        ]
      },
      {
        module: 'Main',
        path: 'Main.lean',
        declaration_count: 1,
        declarations: [{ kind: 'def', name: 'main', full_name: 'main', line: 10, called: [] }]
      },
      {
        module: 'Tests.Smoke',
        path: 'tests/Smoke.lean',
        declaration_count: 1,
        declarations: [{ kind: 'theorem', name: 'smoke', full_name: 'Tests.smoke', line: 5, called: [] }]
      }
    ],
    ...overrides
  };
}

test('siteMetricsFromCodebaseMap projects the production corpus', () => {
  assert.deepEqual(siteMetricsFromCodebaseMap(canonicalMap()), {
    version: '0.34.56',
    // lean_toolchain carries the toolchain tag; the page renders a bare version.
    leanVersion: '4.28.0',
    lines: 330569,
    // Production only: the tests/ theorem is not counted.
    theorems: 1,
    modules: 2,
    admitted: 0
  });
});

test('siteMetricsFromCodebaseMap invents no metric the artifact does not carry', () => {
  const metrics = siteMetricsFromCodebaseMap(canonicalMap());
  // buildJobs was published for months as modules x 2. Nothing upstream states
  // a build-job count, so nothing here may produce one.
  assert.equal('buildJobs' in metrics, false);
  assert.deepEqual(
    Object.keys(metrics).sort(),
    ['admitted', 'leanVersion', 'lines', 'modules', 'theorems', 'version']
  );
});

test('siteMetricsFromCodebaseMap counts the inventory, not readme_sync', () => {
  // readme_sync.proved_theorem_lemma_decls is a bare per-line regex with no
  // comment handling: on the real artifact it counts 78 prose lines inside doc
  // comments and misses 15 protected/noncomputable declarations. The
  // comment-aware inventory is what ships.
  const map = canonicalMap();
  assert.equal(map.readme_sync.proved_theorem_lemma_decls, 11000);
  assert.equal(siteMetricsFromCodebaseMap(map).theorems, 1);
});

test('siteMetricsFromCodebaseMap omits metrics the artifact does not supply', () => {
  assert.deepEqual(siteMetricsFromCodebaseMap({ readme_sync: {} }), {});
  assert.deepEqual(siteMetricsFromCodebaseMap(null), {});
  assert.deepEqual(siteMetricsFromCodebaseMap('nonsense'), {});
});

/** The base fixture plus the in-tree testing framework module. */
function mapWithFramework() {
  const map = canonicalMap();
  map.modules.splice(2, 0, {
    module: 'SeLe4n.Testing.Helpers',
    path: 'SeLe4n/Testing/Helpers.lean',
    declaration_count: 2,
    declarations: [
      { kind: 'theorem', name: 'helper_sound', line: 3, called: [] },
      { kind: 'def', name: 'mkState', line: 8, called: [] }
    ]
  });
  map.summary.module_count = 4;
  map.readme_sync.production_files = 3;
  map.readme_sync.production_loc = 1000;
  return map;
}

/** Physical line counts for the fixture's files, the way the sync script supplies them. */
const FIXTURE_LINES = { 'SeLe4n/Kernel/API.lean': 700, 'SeLe4n/Testing/Helpers.lean': 120, 'Main.lean': 180, 'tests/Smoke.lean': 40 };
const lineCount = (path) => FIXTURE_LINES[path];

test('the site scope is the artifact scope minus the in-tree testing framework', () => {
  const map = mapWithFramework();
  assert.equal(isArtifactProductionModule({ path: 'SeLe4n/Testing/Helpers.lean' }), true, 'production by the artifact\'s definition');
  assert.equal(isProductionModule({ path: 'SeLe4n/Testing/Helpers.lean' }), false, 'test code by the site\'s');
  assert.deepEqual(artifactProductionModules(map).map((m) => m.module), ['SeLe4n.Kernel.API', 'Main', 'SeLe4n.Testing.Helpers']);
  assert.deepEqual(productionModules(map).map((m) => m.module), ['SeLe4n.Kernel.API', 'Main']);
  assert.deepEqual(excludedFrameworkModules(map).map((m) => m.module), ['SeLe4n.Testing.Helpers']);
  assert.deepEqual(excludedFrameworkModules(canonicalMap()), []);
});

test('siteMetricsFromCodebaseMap subtracts the framework files from production_loc', () => {
  const map = mapWithFramework();
  const metrics = siteMetricsFromCodebaseMap(map, { lineCount });
  assert.equal(metrics.modules, 2, 'the framework module is not published');
  assert.equal(metrics.theorems, 1, 'nor is its theorem');
  assert.equal(metrics.lines, 880, 'production_loc 1000 minus the 120-line framework file');

  const withoutSources = siteMetricsFromCodebaseMap(map);
  assert.equal('lines' in withoutSources, false, 'no line counter: lines is omitted, never published over the wrong scope');
  assert.equal(withoutSources.modules, 2);

  const unreadable = siteMetricsFromCodebaseMap(map, { lineCount: () => undefined });
  assert.equal('lines' in unreadable, false, 'an unreadable framework file omits lines too');

  // The subtraction mixes two methods unless the physical count reproduces
  // production_loc over the artifact's own files; then lines is withheld.
  map.readme_sync.production_loc = 999;
  const mixed = siteMetricsFromCodebaseMap(map, { lineCount });
  assert.equal('lines' in mixed, false, 'production_loc 999 against 1000 counted lines: lines is withheld, not 999 - 120');
  assert.deepEqual(productionLocReproduction(map, lineCount), { checked: true, matches: false, counted: 1000, stated: 999 });
  map.readme_sync.production_loc = 1000;
  assert.deepEqual(productionLocReproduction(map, lineCount), { checked: true, matches: true, counted: 1000, stated: 1000 });
  assert.equal(productionLocReproduction(map, null).checked, false, 'no counter, no check');
  assert.equal(productionLocReproduction(map, () => undefined).checked, false, 'an unreadable file leaves the check open');

  // With nothing to exclude, production_loc is published as is and needs no sources.
  assert.equal(siteMetricsFromCodebaseMap(canonicalMap()).lines, 330569);
});

test('canonicalCrossChecks reads the artifact against its own scope and checks the line method', () => {
  const map = mapWithFramework();
  map.readme_sync.proved_theorem_lemma_decls = 2;
  assert.deepEqual(canonicalCrossChecks(map, { lineCount }), [], 'production_files 3 and 2 theorems match the artifact scope; 700 + 120 + 180 reproduces production_loc');

  map.readme_sync.proved_theorem_lemma_decls = 3;
  const theoremNote = canonicalCrossChecks(map, { lineCount });
  assert.equal(theoremNote.length, 1);
  assert.match(theoremNote[0], /says 3; the comment-aware declaration inventory has 2 \(difference 1\) — publishing the inventory \(1 over the site scope\)/);
  map.readme_sync.proved_theorem_lemma_decls = 2;

  map.readme_sync.production_loc = 999;
  const notes = canonicalCrossChecks(map, { lineCount });
  assert.equal(notes.length, 1);
  assert.match(notes[0], /production_loc says 999; the sources at this revision count 1000 physical lines over the same files — lines is withheld/);

  assert.deepEqual(canonicalCrossChecks(map), [], 'without a line counter the line method is not checked');
});

test('productionModules excludes the tests/ corpus', () => {
  assert.deepEqual(productionModules(canonicalMap()).map((m) => m.module), ['SeLe4n.Kernel.API', 'Main']);
  assert.equal(isProductionModule({ path: 'tests/Smoke.lean' }), false);
  assert.equal(isProductionModule({ path: 'SeLe4n/Kernel/API.lean' }), true);
  assert.deepEqual(productionModules(null), []);
});

test('canonicalMetricsIssues accepts a well-formed artifact', () => {
  assert.deepEqual(canonicalMetricsIssues(canonicalMap()), []);
});

test('canonicalMetricsIssues names every missing key and what it feeds', () => {
  for (const path of [
    'schema_version',
    'repository.head.commit_sha',
    'source_sync.source_digest',
    'readme_sync.version',
    'readme_sync.lean_toolchain',
    'readme_sync.production_loc',
    'readme_sync.production_files',
    'summary.module_count'
  ]) {
    const map = canonicalMap();
    const segments = path.split('.');
    let node = map;
    for (const segment of segments.slice(0, -1)) node = node[segment];
    delete node[segments[segments.length - 1]];

    const issues = canonicalMetricsIssues(map);
    assert.equal(issues.length, 1, `expected exactly one issue for a missing ${path}`);
    assert.match(issues[0], new RegExp(`missing ${path.replace(/\./g, '\\.')} \\(feeds `));
  }
});

test('canonicalMetricsIssues rejects an artifact with no usable inventory', () => {
  assert.deepEqual(canonicalMetricsIssues(canonicalMap({ modules: [] })), [
    'docs/codebase_map.json: no production modules in modules[]'
  ]);
  assert.deepEqual(
    canonicalMetricsIssues(canonicalMap({ modules: [{ module: 'A', path: 'SeLe4n/A.lean' }] })),
    ['docs/codebase_map.json: 1 production module(s) carry no declaration inventory: A']
  );
  assert.deepEqual(canonicalMetricsIssues(null), ['docs/codebase_map.json: expected a JSON object']);
});

test('canonicalMetricsIssues rejects a partial declaration inventory', () => {
  // One module keeping its declarations is not enough. A module without the
  // array contributes zero theorems and zero admitted proofs, both snapshots
  // inherit the same undercount, and cross-file validation still passes — so a
  // truncated artifact would publish a plausible wrong total.
  const map = canonicalMap();
  delete map.modules[1].declarations;

  const issues = canonicalMetricsIssues(map);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /1 production module\(s\) carry no declaration inventory: Main/);

  // A module with an empty array is a real, inventoried module — 20 such
  // import-only files exist upstream — and must stay valid.
  map.modules[1].declarations = [];
  assert.deepEqual(canonicalMetricsIssues(map), []);
});

test('admittedCountFromCodebaseMap counts axioms and sorry-reaching declarations', () => {
  const map = canonicalMap();
  map.modules[0].declarations.push({ kind: 'axiom', name: 'assumed', line: 30, called: [] });
  map.modules[0].declarations.push({ kind: 'theorem', name: 'todo', line: 40, called: ['sorryAx'] });
  map.modules[1].declarations.push({ kind: 'theorem', name: 'todo2', line: 11, called: ['sorry'] });
  assert.equal(admittedCountFromCodebaseMap(map), 3);
});

test('admittedCountFromCodebaseMap reports zero only when it inspected declarations', () => {
  assert.equal(admittedCountFromCodebaseMap(canonicalMap()), 0);
  // No inventory is not evidence of zero — the caller must not publish one.
  assert.equal(admittedCountFromCodebaseMap({ modules: [{ module: 'A', path: 'SeLe4n/A.lean' }] }), undefined);
  assert.equal(admittedCountFromCodebaseMap({ modules: [] }), undefined);
  assert.equal(admittedCountFromCodebaseMap(null), undefined);
});

test('theoremDeclarationCount counts theorem and lemma kinds only', () => {
  assert.equal(theoremDeclarationCount([
    { kind: 'theorem' }, { kind: 'lemma' }, { kind: 'def' }, { kind: 'example' }
  ]), 2);
  assert.equal(theoremDeclarationCount(undefined), 0);
});

test('compareCanonicalPaths orders by component, as Python PurePath does', () => {
  // Load-bearing for the digest: a flat string compare puts "SeLe4n/Kernel.lean"
  // first ('.' is 0x2E, '/' is 0x2F); PurePath compares the parts tuple, so the
  // directory wins. Get this wrong and every digest mismatches plausibly.
  assert.ok(compareCanonicalPaths('SeLe4n/Kernel/API.lean', 'SeLe4n/Kernel.lean') < 0);
  assert.ok('SeLe4n/Kernel.lean' < 'SeLe4n/Kernel/API.lean', 'the flat compare disagrees, which is the point');
  assert.ok(compareCanonicalPaths('SeLe4n/A.lean', 'SeLe4n/B.lean') < 0);
  assert.equal(compareCanonicalPaths('SeLe4n/A.lean', 'SeLe4n/A.lean'), 0);
});

test('canonicalSourcePaths mirrors the generator scope and ordering', () => {
  assert.deepEqual(canonicalSourcePaths([
    'tests/Smoke.lean',
    'README.md',
    'SeLe4n/Kernel.lean',
    'SeLe4n.lean',
    'Main.lean',
    'SeLe4n/Kernel/API.lean',
    'rust/src/lib.rs'
  ]), [
    // SeLe4n/** first, component-ordered; then Main.lean; then tests/**.
    // Top-level SeLe4n.lean is outside the generator's scope.
    'SeLe4n/Kernel/API.lean',
    'SeLe4n/Kernel.lean',
    'Main.lean',
    'tests/Smoke.lean'
  ]);
});

test('canonicalSourceDigest hashes path and bytes with NUL separators', () => {
  const files = { 'SeLe4n/A.lean': Buffer.from('theorem a := rfl\n') };
  const digest = canonicalSourceDigest(createHash('sha256'), ['SeLe4n/A.lean'], (p) => files[p]);

  const expected = createHash('sha256');
  expected.update(Buffer.from('SeLe4n/A.lean', 'utf8'));
  expected.update(Buffer.from([0]));
  expected.update(files['SeLe4n/A.lean']);
  expected.update(Buffer.from([0]));

  assert.equal(digest, expected.digest('hex'));
});

test('siteDeclarationNames lists the declared name and widens only collisions', () => {
  // `name` is relative to the namespace; a module that declares one name
  // twice keeps the bare name for the outermost declaration and widens the
  // nested one, which is what the bare name means in Lean.
  assert.deepEqual(siteDeclarationNames([
    { kind: 'def', name: 'ipcInvariant', full_name: 'SeLe4n.Kernel.ipcInvariant', line: 868 },
    { kind: 'theorem', name: 'ipcInvariant', full_name: 'SeLe4n.Kernel.ipcInvariantFull.ipcInvariant', line: 6223 },
    { kind: 'theorem', name: 'ipcInvariant', full_name: 'SeLe4n.Kernel.ipcInvariantCore.ipcInvariant', line: 6329 },
    { kind: 'theorem', name: 'ObjectStore.get?_zero', full_name: 'SeLe4n.ObjectStore.get?_zero', line: 9 }
  ]), ['ipcInvariant', 'ipcInvariantFull.ipcInvariant', 'ipcInvariantCore.ipcInvariant', 'ObjectStore.get?_zero']);

  // Two at the same depth are both widened; an anonymous one is `<kind@Lline>`.
  assert.deepEqual(siteDeclarationNames([
    { kind: 'theorem', name: 'refl', full_name: 'A.Left.refl', line: 1 },
    { kind: 'theorem', name: 'refl', full_name: 'A.Right.refl', line: 2 },
    { kind: 'example', name: '', full_name: null, line: 3 }
  ]), ['Left.refl', 'Right.refl', '<example@L3>']);
});

/** A two-module inventory: `leaves` is declared in both, `helper` is private in both. */
function callFixture() {
  return [
    {
      module: 'M.Barrier',
      declarations: [
        { kind: 'def', name: 'leaves', full_name: 'M.leaves', line: 1, called: [] },
        { kind: 'def', name: 'helper', full_name: 'M.helper', line: 2, called: [], private: true },
        { kind: 'theorem', name: 'uses', full_name: 'M.uses', line: 3,
          called: ['M.leaves', 'M.helper', 'M.Tlb.leaves', 'M.only', 'sorryAx', 'SeLe4n.Testing.x', 'M.uses'] }
      ]
    },
    {
      module: 'M.Tlb',
      declarations: [
        { kind: 'def', name: 'Tlb.leaves', full_name: 'M.Tlb.leaves', line: 1, called: [] },
        { kind: 'def', name: 'leaves', full_name: 'M.TlbLeaves.leaves', line: 2, called: [] },
        { kind: 'def', name: 'helper', full_name: 'M.helper', line: 3, called: [], private: true },
        { kind: 'def', name: 'only', full_name: 'M.only', line: 4, called: ['M.helper', 'M.leaves'] }
      ]
    }
  ];
}

test('symbolsFromDeclarations places every call target exactly', () => {
  const modules = callFixture();
  const index = declarationIndexFromModules(modules);
  const barrier = symbolsFromDeclarations(modules[0].declarations, 'M.Barrier', index);
  const tlb = symbolsFromDeclarations(modules[1].declarations, 'M.Tlb', index);

  // Own module bare; a name one module lists bare; a name two modules list
  // qualified. A private full name resolves to the caller's own declarer.
  // Targets outside the inventory and self-references are dropped.
  assert.deepEqual(plain(barrier.callGraph), { uses: ['leaves', 'helper', 'Tlb.leaves', 'only'] });
  assert.deepEqual(plain(tlb.callGraph), { only: ['helper', 'M.Barrier#leaves'] });
  assert.deepEqual(barrier.byKind.def.map((d) => d.name), ['leaves', 'helper']);
  assert.deepEqual(Object.keys(barrier.byKind).sort(), ['def', 'theorem']);
  assert.deepEqual(Object.keys(barrier).sort(), ['byKind', 'callGraph']);
});

test('a schema 2.1 private target names its declaring module, and lands there', () => {
  // Lean writes a private declaration as `_private.<Module>.0.<full name>`.
  // Both modules declare a private `M.helper`; the name says which one.
  const modules = callFixture();
  modules[0].declarations[2].called = ['_private.M.Tlb.0.M.helper', '_private.M.Barrier.0.M.helper', '_private.M.Gone.0.M.helper'];
  const index = declarationIndexFromModules(modules);
  const barrier = symbolsFromDeclarations(modules[0].declarations, 'M.Barrier', index);
  assert.deepEqual(plain(barrier.callGraph), { uses: ['M.Tlb#helper', 'helper'] });
  assert.deepEqual(parsePrivateName('_private.SeLe4n.Kernel.API.0.SeLe4n.Kernel.f'), { module: 'SeLe4n.Kernel.API', fullName: 'SeLe4n.Kernel.f' });
  assert.equal(parsePrivateName('SeLe4n.Kernel.f'), null);
});

test('symbolsFromDeclarations keeps a kind the interior UI does not group', () => {
  const symbols = symbolsFromDeclarations([{ kind: 'future_kind', name: 'x', full_name: 'x', line: 3 }], 'M');
  assert.deepEqual(symbols.byKind.future_kind, [{ name: 'x', line: 3 }]);
});

test('symbolsFromDeclarations tolerates a missing inventory', () => {
  const symbols = symbolsFromDeclarations(undefined, 'M');
  assert.deepEqual(plain(symbols.byKind), {});
  assert.deepEqual(plain(symbols.callGraph), {});
});

test('canonicalMetricsIssues refuses a 1.x artifact', () => {
  const issues = canonicalMetricsIssues({ schema_version: '1.0.0' });
  assert.ok(issues.some((issue) => /schema_version 1\.0\.0 is not 2\.x/.test(issue)), issues.join('\n'));
});

test('canonicalCrossChecks reports the artifact disagreeing with itself', () => {
  // The fixture's readme_sync theorem tally is the real artifact's 11,000 while
  // its inventory holds one production theorem — the same shape of divergence
  // that exposed the proved_theorem_lemma_decls miscount upstream.
  const theoremNotes = canonicalCrossChecks(canonicalMap());
  assert.equal(theoremNotes.length, 1);
  assert.match(theoremNotes[0], /proved_theorem_lemma_decls says 11000; the comment-aware declaration inventory has 1 \(difference 10999\) — publishing the inventory/);

  const map = canonicalMap();
  map.readme_sync.production_files = 99;
  map.summary.module_count = 42;
  const notes = canonicalCrossChecks(map);
  assert.equal(notes.length, 3);
  assert.ok(notes.some((n) => /production_files says 99; the module inventory has 2/.test(n)));
  assert.ok(notes.some((n) => /summary\.module_count says 42; modules\[\] has 3/.test(n)));
});

test('canonicalCrossChecks is silent when the artifact agrees with itself', () => {
  const map = canonicalMap();
  map.readme_sync.proved_theorem_lemma_decls = 1;
  assert.deepEqual(canonicalCrossChecks(map), []);
});

test('subsystemMetricsFromCodebaseMap counts a namespace and its descendants', () => {
  const map = {
    modules: [
      { module: 'SeLe4n.Kernel.Scheduler', path: 'SeLe4n/Kernel/Scheduler.lean',
        declarations: [{ kind: 'theorem', name: 'a' }, { kind: 'def', name: 'b' }] },
      { module: 'SeLe4n.Kernel.Scheduler.RunQueue', path: 'SeLe4n/Kernel/Scheduler/RunQueue.lean',
        declarations: [{ kind: 'lemma', name: 'c' }] },
      // A sibling whose name merely starts the same way, and test code the
      // site scope leaves out — neither belongs to the layer.
      { module: 'SeLe4n.Kernel.SchedulerX', path: 'SeLe4n/Kernel/SchedulerX.lean',
        declarations: [{ kind: 'theorem', name: 'd' }] },
      { module: 'SeLe4n.Kernel.Scheduler.Spec', path: 'tests/Scheduler/Spec.lean',
        declarations: [{ kind: 'theorem', name: 'e' }] }
    ]
  };

  const metrics = subsystemMetricsFromCodebaseMap(map);
  assert.deepEqual(metrics.scheduler, { modules: 2, theorems: 2 });
});

test('subsystemMetricsFromCodebaseMap reports a vanished namespace as zero, not as missing', () => {
  // A renamed subsystem must show up as a visible "0 files" on the page rather
  // than leaving the last stamped literal in place with nothing to flag it.
  const metrics = subsystemMetricsFromCodebaseMap({ modules: [] });
  for (const { key } of SITE_SUBSYSTEMS) {
    assert.deepEqual(metrics[key], { modules: 0, theorems: 0 }, key);
  }
});

test('nonInterferenceCoverage pairs every step with its own proof', () => {
  const map = {
    modules: [
      { module: 'M.Composition', path: 'M/Composition.lean',
        declarations: [{ kind: 'inductive', name: 'NonInterferenceStep' }] },
      { module: 'M.PerCore', path: 'M/PerCore.lean', declarations: [
        { kind: 'theorem', name: 'nonInterference_perCore_schedule' },
        // The `High` variant of a step is covered by the base-named theorem.
        { kind: 'theorem', name: 'nonInterference_perCore_endpointSend' }
      ] }
    ]
  };
  const source = [
    'inductive NonInterferenceStep where',
    '  | schedule',
    '  | endpointSendHigh'
  ].join('\n');

  assert.deepEqual(
    nonInterferenceCoverage(map, () => source),
    { steps: 2, covered: 2, missing: [] }
  );
});

test('nonInterferenceCoverage names the steps that have no proof', () => {
  const map = {
    modules: [
      { module: 'M.Composition', path: 'M/Composition.lean',
        declarations: [{ kind: 'inductive', name: 'NonInterferenceStep' }] },
      { module: 'M.PerCore', path: 'M/PerCore.lean',
        declarations: [{ kind: 'theorem', name: 'nonInterference_perCore_schedule' }] }
    ]
  };
  const source = 'inductive NonInterferenceStep where\n  | schedule\n  | timerTick';

  const coverage = nonInterferenceCoverage(map, () => source);
  assert.deepEqual(coverage, { steps: 2, covered: 1, missing: ['timerTick'] });
});

test('enforcementBoundarySize reads the length the kernel proves', () => {
  // Upstream's own docstring says the entry count "is **not** restated here:
  // it is pinned by `enforcementBoundaryExtended_count`". So the site reads
  // the theorem rather than a sentence about it.
  const map = {
    modules: [{ module: 'M.Soundness', path: 'M/Soundness.lean',
      declarations: [{ kind: 'theorem', name: 'enforcementBoundaryExtended_count' }] }]
  };
  const source = [
    '/-- A doc comment mentioning 33 entries, which is what went stale. -/',
    'theorem enforcementBoundaryExtended_count :',
    '    enforcementBoundaryExtended.length = 44 := by rfl'
  ].join('\n');

  assert.equal(enforcementBoundarySize(map, () => source, 'enforcementBoundaryExtended_count'), 44);
});

test('enforcementBoundarySize returns undefined when no module proves it', () => {
  assert.equal(enforcementBoundarySize({ modules: [] }, () => '', 'whatever_count'), undefined);
});

test('crossCoreNonInterferenceCount counts the SMP half by its naming convention', () => {
  const map = {
    modules: [{
      module: 'SeLe4n.Kernel.InformationFlow.NonInterferenceCrossCore',
      path: 'SeLe4n/Kernel/InformationFlow/NonInterferenceCrossCore.lean',
      declarations: [
        { kind: 'theorem', name: 'schedule_crossCoreNonInterference' },
        { kind: 'theorem', name: 'wakeThread_crossCoreNonInterference_of_visible_thread' },
        { kind: 'theorem', name: 'declassificationRelativeNonInterference' },
        { kind: 'def', name: 'notATheorem_crossCoreNonInterference' }
      ]
    }]
  };
  assert.equal(crossCoreNonInterferenceCount(map), 2);
});

test('a subsystem can sum several namespaces without double-counting', () => {
  // "462 theorems across Object (218) and State (244)" was the last total the
  // page stated as a literal beside two live components — internally
  // inconsistent the moment either component moved.
  const map = {
    modules: [
      { module: 'SeLe4n.Model.Object', path: 'SeLe4n/Model/Object.lean',
        declarations: [{ kind: 'theorem', name: 'a' }] },
      { module: 'SeLe4n.Model.Object.Types', path: 'SeLe4n/Model/Object/Types.lean',
        declarations: [{ kind: 'theorem', name: 'b' }, { kind: 'lemma', name: 'c' }] },
      { module: 'SeLe4n.Model.State', path: 'SeLe4n/Model/State.lean',
        declarations: [{ kind: 'theorem', name: 'd' }] }
    ]
  };

  const metrics = subsystemMetricsFromCodebaseMap(map);
  assert.deepEqual(metrics['model-object'], { modules: 2, theorems: 3 });
  assert.deepEqual(metrics['model-state'], { modules: 1, theorems: 1 });
  assert.deepEqual(metrics['model-object-state'], { modules: 3, theorems: 4 },
    'the sum entry equals its components');
});

test('subsystemNamespaces reads both entry shapes', () => {
  // The projection filters each module once against `.some(namespace)`, so an
  // entry whose namespaces overlap cannot double-count; this pins the reader
  // both shapes go through.
  assert.deepEqual(subsystemNamespaces({ namespaces: ['A', 'A.B'] }), ['A', 'A.B']);
  assert.deepEqual(subsystemNamespaces({ namespace: 'A' }), ['A']);
  assert.deepEqual(subsystemNamespaces({}), []);
  assert.deepEqual(subsystemNamespaces(undefined), []);
});

test('splitCallGraph moves the call graph into a payload with the snapshot provenance', () => {
  const mapData = {
    modules: ['A', 'B'],
    moduleMeta: {
      A: { symbols: { byKind: { def: [{ name: 'f', line: 1 }] }, callGraph: { f: ['g'] } } },
      B: { symbols: { byKind: { def: [{ name: 'h', line: 1 }] }, callGraph: {} } }
    },
    commitSha: 'c'.repeat(40),
    metricsSource: 'docs/codebase_map.json',
    sourceDigest: 'd'.repeat(64),
    generatedAt: '2026-10-05T00:00:00.000Z'
  };
  const graph = splitCallGraph(mapData);
  assert.deepEqual(plain(graph.callGraph), { A: { f: ['g'] } }, 'a module with no calls is left out');
  assert.equal(graph.commitSha, mapData.commitSha);
  assert.equal(graph.sourceDigest, mapData.sourceDigest);
  assert.equal(graph.metricsSource, mapData.metricsSource);
  assert.equal(graph.generatedAt, mapData.generatedAt);
  assert.ok(!('callGraph' in mapData.moduleMeta.A.symbols) && !('callGraph' in mapData.moduleMeta.B.symbols), 'the snapshot keeps no copy');
});

test('syscallInvocationLabels reads the label that selects every labelled operation', () => {
  // WS-SX SX7: x1's label selects the operation; the IPC operations and the
  // yield take none. The labels are sparse, so the count cannot describe them.
  const map = {
    modules: [{ name: 'SeLe4n.Model.Object.Types', path: 'SeLe4n/Model/Object/Types.lean',
      declarations: [{ kind: 'inductive', name: 'OperationId', line: 1 }] }]
  };
  const source = [
    'inductive OperationId where',
    '  | send',
    '  | untypedRetype',
    '  | cspaceMint',
    '  deriving Repr',
    '',
    'namespace OperationId',
    'def label? : OperationId → Option Nat',
    '  | .send => none',
    '  | .untypedRetype => some 1',
    '  | .cspaceMint => some 22',
    'end OperationId'
  ].join('\n');
  assert.deepEqual(syscallInvocationLabels(map, () => source), [1, 22]);

  // A constructor with no arm, or two operations sharing one label, is not a
  // surface anyone can list: report it instead of publishing a guess.
  assert.equal(syscallInvocationLabels(map, () => source.replace('  | .cspaceMint => some 22\n', '')), undefined);
  assert.equal(syscallInvocationLabels(map, () => source.replace('some 22', 'some 1')), undefined);
  assert.equal(syscallInvocationLabels(map, null), undefined);
});

test('checkoutRelativePath admits a git-tree path and refuses anything that could leave the checkout', () => {
  for (const ok of ['lakefile.toml', 'SeLe4n/Kernel/API.lean', 'rust/sele4n-abi/src/lib.rs', 'docs/codebase_map.json', 'a..b/c.lean']) {
    assert.equal(checkoutRelativePath(ok), ok);
  }
  for (const bad of ['', '/etc/passwd', '../x', 'a/../../x', 'a//b', './a', 'a/./b', 'a\\..\\b', 'C:/x', 'a\u0000b', 'a\nb',
    '.git/config', 'x/.git/config', 'a/', undefined, null, 7, ['a'], 'x'.repeat(2000)]) {
    assert.throws(() => checkoutRelativePath(bad), /not a path inside the checkout/, JSON.stringify(bad));
  }
});

test('isSafeGitRef refuses anything git would read as an option or a ref expression', () => {
  for (const ok of ['main', 'v0.37.19', 'release/1.0', 'e93b82bbf7c844489f0e614db3b05db355218a14']) assert.ok(isSafeGitRef(ok), ok);
  for (const bad of ['', '-b', '--upload-pack=x', 'a b', 'a..b', 'a~1', 'a^', 'a:b', 'a\nb', 'x/', 'x.lock', '@{u}', undefined, 'x'.repeat(300)]) {
    assert.ok(!isSafeGitRef(bad), JSON.stringify(bad));
  }
});
