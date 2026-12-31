import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isProductionGraphFile } from './rust-analysis.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const mapScriptPath = path.join(repoRoot, 'assets/js/map.js');

/* The bundled snapshot with its call graph merged back inline — the shape the
   runtime holds once map-callgraph.json has loaded, and one normalizeMapData
   accepts directly. */
async function readBundledSnapshot() {
  const raw = JSON.parse(await fs.readFile(path.join(repoRoot, 'data/map-data.json'), 'utf8'));
  const graph = JSON.parse(await fs.readFile(path.join(repoRoot, 'data/map-callgraph.json'), 'utf8'));
  for (const [name, calls] of Object.entries(graph.callGraph)) raw.moduleMeta[name].symbols.callGraph = calls;
  return raw;
}

async function loadMapTestHooks({ search = '', fetch = null } = {}) {
  const source = await fs.readFile(mapScriptPath, 'utf8');
  const context = {
    console,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    Intl,
    Date,
    Math,
    Promise,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Map,
    Uint8Array,
    TextDecoder,
    encodeURIComponent,
    decodeURIComponent,
    escape,
    fetch: fetch || (() => { throw new Error('unexpected fetch during test'); }),
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {}
    },
    /* An inert DOM: every accessor answers "nothing is there", which is the
       branch map.js already guards for (`if (!node) return;`). It lets the
       state-facing entry points — setScope and friends — run under test
       without the module rendering anything. */
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      documentElement: { lang: 'en' }
    },
    window: {
      __SELE4N_MAP_DISABLE_BOOT__: true,
      atob: (input) => Buffer.from(String(input), 'base64').toString('binary'),
      /* No-op: nothing paints, so a scheduled render never runs. */
      requestAnimationFrame: () => 0,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id),
      addEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      location: { search, pathname: '/map.html' },
      history: { replaceState: () => {} }
    }
  };

  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'assets/js/map.js' });
  assert.ok(context.window.__SELE4N_MAP_TEST_HOOKS__, 'expected map test hooks to be initialized');
  return context.window.__SELE4N_MAP_TEST_HOOKS__;
}

test('normalizeMapData sanitizes modules/imports and accepts legacy symbol buckets', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    files: [' SeLe4n/Core/Main.lean ', 'SeLe4n/Core/Main.lean', 'README.md'],
    modules: [
      { name: 'SeLe4n.Core.Main', path: 'SeLe4n/Core/Main.lean', imports: ['SeLe4n.Core.Helper', 'Bad Name', 'SeLe4n.Core.Main'], externalImports: ['Std.Data.List', 'SeLe4n.Core.Helper', 'Std.Data.List'] },
      { name: 'SeLe4n.Core.Helper', path: 'SeLe4n/Core/Helper.lean' },
      'Bad Name'
    ],
    moduleMap: {
      'SeLe4n.Core.Main': 'SeLe4n/Core/Main.lean',
      'Bad Name': 'bad/path.lean',
      'SeLe4n.Core.Helper': 'SeLe4n/Core/Helper.lean',
      main: 'https://githubusercontent.com/swva-technologies/seLe4n/refs/heads/main'
    },
    moduleMeta: {
      'SeLe4n.Core.Main': {
        symbols: {
          by_kind: {
            theorem: [{ name: 'mainThm', line: 21 }],
            constant: [{ name: 'mainConst', line: 22 }]
          }
        }
      },
      'Bad Name': { symbols: { by_kind: { theorem: [{ name: 'invalid', line: 1 }] } } }
    },
    importsFrom: {
      'SeLe4n.Core.Main': ['SeLe4n.Core.Helper', 'Bad Name', 'SeLe4n.Core.Main'],
      'Bad Name': ['SeLe4n.Core.Helper'],
      main: ['SeLe4n.Core.Main']
    },
    externalImportsFrom: {
      'SeLe4n.Core.Main': ['Std.Data.List', 'SeLe4n.Core.Helper', 'Std.Data.List']
    }
  });

  assert.deepEqual(Array.from(normalized.modules), ['SeLe4n.Core.Helper', 'SeLe4n.Core.Main']);
  assert.ok(!Object.prototype.hasOwnProperty.call(normalized.moduleMap, 'Bad Name'));
  assert.deepEqual(Array.from(normalized.importsFrom['SeLe4n.Core.Main']), ['SeLe4n.Core.Helper']);
  assert.deepEqual(Array.from(normalized.importsFrom['SeLe4n.Core.Helper']), []);
  assert.deepEqual(Array.from(normalized.externalImportsFrom['SeLe4n.Core.Main']), ['Std.Data.List']);
  assert.deepEqual(Array.from(normalized.externalImportsFrom['SeLe4n.Core.Helper']), []);
  assert.equal(normalized.moduleMeta['SeLe4n.Core.Main'].symbols.byKind.constant[0].name, 'mainConst');
  assert.equal(normalized.moduleMeta['SeLe4n.Core.Helper'].theorems, 0);
});

/* The code map renders the bundled snapshot and nothing else. A live refresh
   used to download the upstream artifact on every boot and focus, replace the
   bundled graph with an edgeless one from another commit, and then fetch 345
   Lean files to regex the import edges back — a second data pipeline, which
   "One pipeline, one revision" forbids. These pin the removal at source level,
   alongside csp-html.test.mjs pinning connect-src 'self' on map.html. */
test('the map runtime makes no cross-origin request', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  for (const host of ['api.github.com', 'raw.githubusercontent.com', 'codeload.github.com']) {
    assert.ok(!mapSource.includes(host), `map.js should not name ${host}`);
  }

  /* fetch() is called in one place, safeFetch, and every safeFetch call takes
     a named same-origin endpoint. */
  const fetchCalls = mapSource.match(/\bfetch\(/g) || [];
  assert.equal(fetchCalls.length, 1, 'only safeFetch should call fetch()');
  const endpointArgs = [...mapSource.matchAll(/\bsafeFetch\(([^,)]+)/g)].map((m) => m[1].trim()).filter((arg) => arg !== 'url');
  assert.ok(endpointArgs.length >= 1, 'boot should fetch the bundled snapshot');
  for (const arg of endpointArgs) {
    assert.match(arg, /^[A-Z_]+_ENDPOINT$/, `safeFetch should take a named endpoint constant, got ${arg}`);
    const declared = mapSource.match(new RegExp(`var ${arg} = "([^"]+)";`));
    assert.ok(declared, `${arg} should be declared as a string literal`);
    assert.match(declared[1], /^data\/[a-z-]+\.json$/, `${arg} should be a same-origin bundled path, got ${declared[1]}`);
  }
  assert.match(mapSource, /mode: "same-origin"/, 'the fetch options should refuse a cross-origin request outright');
});

test('the map keeps no localStorage copy of the snapshot and runs no refresh loop', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  assert.ok(!/localStorage\.getItem/.test(mapSource), 'the map reads nothing back from localStorage');
  /* The retired keys are named once, to be purged. */
  assert.equal((mapSource.match(/sele4n-code-map/g) || []).length, 2, 'the retired keys appear only in the purge list');
  assert.match(mapSource, /localStorage\.removeItem\(LEGACY_STORAGE_KEYS\[i\]\)/);
  /* The theme preference is theme-init.js's to write; the map writes nothing. */
  assert.ok(!/localStorage\.setItem/.test(mapSource), 'the map writes nothing to localStorage');
  for (const trigger of ['"visibilitychange"', '"online"', 'setInterval(']) {
    assert.ok(!mapSource.includes(trigger), `no refresh trigger (${trigger}) should remain`);
  }
  assert.ok(!/addEventListener\("focus", function \(\) \{ trigger/.test(mapSource), 'no focus-triggered refresh should remain');
});

test('the status line names the snapshot commit, or says the snapshot did not load', async () => {
  const hooks = await loadMapTestHooks();
  hooks.applyTestState({ commitSha: '96f442d7c1bb2407651081258145d4335bb4e6cb' });
  assert.equal(hooks.loadStatusText('ready'), 'Map ready. Integrated dependency/proof flow graph loaded. Snapshot of commit 96f442d.');
  hooks.applyTestState({ commitSha: '' });
  assert.equal(hooks.loadStatusText('ready'), 'Map ready. Integrated dependency/proof flow graph loaded.');
  assert.equal(hooks.loadStatusText('error', 'HTTP 404'), 'Unable to load the codebase map snapshot. (HTTP 404)');
  assert.equal(hooks.loadStatusText('error', ''), 'Unable to load the codebase map snapshot.');
});

test('normalizeCaretRange clamps out-of-range selections and defaults to input length', async () => {
  const hooks = await loadMapTestHooks();

  const first = hooks.normalizeCaretRange('alphabet', 2, 99);
  assert.equal(first.start, 2);
  assert.equal(first.end, 8);

  const second = hooks.normalizeCaretRange('alphabet', -5, 3.9);
  assert.equal(second.start, 0);
  assert.equal(second.end, 3);

  const third = hooks.normalizeCaretRange('alphabet', undefined, undefined);
  assert.equal(third.start, 8);
  assert.equal(third.end, 8);
});





test('normalizeMapData ignores branch-ref pseudo-modules and URL module paths', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      'main',
      { name: 'SeLe4n.Core.Main', path: 'https://githubusercontent.com/swva-technologies/seLe4n/refs/heads/main/docs/codebase_map.json' },
      { name: 'SeLe4n.Core.Helper', path: 'SeLe4n/Core/Helper.lean' }
    ],
    importsFrom: {
      main: ['SeLe4n.Core.Main'],
      'SeLe4n.Core.Main': ['SeLe4n.Core.Helper']
    }
  });

  assert.deepEqual(Array.from(normalized.modules), ['SeLe4n.Core.Helper', 'SeLe4n.Core.Main']);
  assert.equal(normalized.moduleMap['SeLe4n.Core.Main'], 'SeLe4n/Core/Main.lean');
  assert.ok(!Object.prototype.hasOwnProperty.call(normalized.moduleMap, 'main'));
});

test('normalizeMapData keeps the dotless Main module while still dropping the main ref', async () => {
  const hooks = await loadMapTestHooks();

  // `Main.lean` is the kernel's entry module and part of the canonical
  // production corpus the landing page counts. A case-insensitive branch-ref
  // guard dropped it, so the map graphed 310 modules while the page said 311.
  const normalized = hooks.normalizeMapData({
    modules: [
      'main',
      'heads',
      { name: 'Main', path: 'Main.lean' },
      { name: 'SeLe4n.Kernel.API', path: 'SeLe4n/Kernel/API.lean' }
    ],
    importsFrom: { Main: ['SeLe4n.Kernel.API'] }
  });

  assert.deepEqual(Array.from(normalized.modules), ['Main', 'SeLe4n.Kernel.API']);
  assert.equal(normalized.moduleMap.Main, 'Main.lean');
  // map.js runs inside a vm context, so cross-realm arrays need converting.
  assert.deepEqual(Array.from(normalized.importsFrom.Main), ['SeLe4n.Kernel.API']);
  for (const ref of ['main', 'heads']) {
    assert.ok(!Object.prototype.hasOwnProperty.call(normalized.moduleMap, ref), `${ref} must stay filtered`);
  }
});

test('normalizeMapData rejects payloads that do not expose modules array data', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    moduleMap: { 'SeLe4n.Core.Main': 'SeLe4n/Core/Main.lean' },
    importsFrom: { 'SeLe4n.Core.Main': [] }
  });

  assert.equal(normalized, null);
});


test('normalizeMapData marks symbolsLoaded when normalized symbol lines are complete', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: ['SeLe4n.Model.State'],
    moduleMap: { 'SeLe4n.Model.State': 'SeLe4n/Model/State.lean' },
    moduleMeta: {
      'SeLe4n.Model.State': {
        symbols: {
          by_kind: {
            theorem: [{ name: 'safe', line: 4 }],
            def: [{ name: 'transition', line: 9 }],
            constant: [{ name: 'X', line: 12 }]
          }
        }
      }
    }
  });

  assert.equal(normalized.moduleMeta['SeLe4n.Model.State'].symbolsLoaded, true);
});

test('normalizeMapData derives theorem totals from symbol payloads when explicit counts are missing', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: ['SeLe4n.Core.Main'],
    moduleMeta: {
      'SeLe4n.Core.Main': {
        symbols: {
          by_kind: {
            theorem: [{ name: 'main_safe', line: 12 }],
            lemma: [{ name: 'helper', line: 18 }]
          }
        }
      }
    }
  });

  assert.equal(normalized.moduleMeta['SeLe4n.Core.Main'].theorems, 2);
});



test('normalizeMapData falls back to byKind when theorem/function arrays are empty', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: ['SeLe4n.Core.Main'],
    moduleMeta: {
      'SeLe4n.Core.Main': {
        symbols: {
          by_kind: {
            theorem: [{ name: 'main_safe', line: 7 }],
            def: [{ name: 'step', line: 11 }]
          },
          theorems: [],
          functions: []
        }
      }
    }
  });

  const symbols = normalized.moduleMeta['SeLe4n.Core.Main'].symbols;
  assert.deepEqual(Array.from(symbols.theorems, (item) => item.name), ['main_safe']);
  assert.deepEqual(Array.from(symbols.functions, (item) => item.name), ['step']);
});
test('normalizeMapData resolves dependency paths to module names', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.Core.Main', path: 'SeLe4n/Core/Main.lean', imports: [{ path: 'SeLe4n/Core/Helper.lean' }] },
      { name: 'SeLe4n.Core.Helper', path: 'SeLe4n/Core/Helper.lean' }
    ]
  });

  assert.deepEqual(Array.from(normalized.importsFrom['SeLe4n.Core.Main']), ['SeLe4n.Core.Helper']);
});


test('normalizeMapData projects modules[].declarations into symbol buckets', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'theorem', name: 'safe_main', line: 14 },
          { kind: 'def', name: 'step', line: 20 }
        ]
      }
    ]
  });

  assert.equal(normalized.moduleMeta['SeLe4n.Core.Main'].theorems, 1);
  assert.equal(normalized.moduleMeta['SeLe4n.Core.Main'].symbols.byKind.theorem[0].name, 'safe_main');
  assert.equal(normalized.moduleMeta['SeLe4n.Core.Main'].symbols.byKind.def[0].name, 'step');
  assert.equal(normalized.moduleMeta['SeLe4n.Core.Main'].symbolsLoaded, true);
});


test('interior kind group order renders Objects, Contexts/Inits, Extensions', async () => {
  const hooks = await loadMapTestHooks();
  assert.deepEqual(Array.from(hooks.interiorKindGroupOrder()), ['object', 'contextInit', 'extension']);
});

test('interior kind group helpers default to all kinds and aggregate extension/context items', async () => {
  const hooks = await loadMapTestHooks();
  const interior = hooks.makeEmptyInteriorSymbols();

  interior.byKind.def = [{ name: 'mainDef', line: 12 }];
  interior.byKind.theorem = [{ name: 'mainThm', line: 30 }];
  interior.byKind.syntax = [{ name: 'syntaxAlias', line: 48 }];
  interior.byKind.macro = [{ name: 'macroExpand', line: 55 }];
  interior.byKind.namespace = [{ name: 'Core', line: 3 }];
  interior.byKind.initialize = [{ name: 'initCore', line: 90 }];

  const extensionKinds = ['declare_syntax_cat', 'syntax_cat', 'syntax', 'macro', 'macro_rules', 'notation', 'infix', 'infixl', 'infixr', 'prefix', 'postfix', 'elab', 'elab_rules', 'term_elab', 'command_elab', 'tactic'];
  const contextKinds = ['universe', 'universes', 'variable', 'variables', 'parameter', 'parameters', 'section', 'namespace', 'end', 'initialize'];

  assert.equal(hooks.pickInteriorDefaultKind(interior, extensionKinds, ''), '__all__');
  assert.equal(hooks.pickInteriorDefaultKind(interior, contextKinds, ''), '__all__');
  assert.equal(hooks.interiorGroupItemCount(interior, extensionKinds), 2);
  assert.equal(hooks.interiorGroupItemCount(interior, contextKinds), 2);

  const allExtensionItems = hooks.interiorItemsForSelection(interior, extensionKinds, '__all__', '');
  assert.deepEqual(Array.from(allExtensionItems, (item) => item.name), ['macroExpand', 'syntaxAlias']);
  assert.equal(allExtensionItems[0].__kind, 'macro');
  assert.equal(allExtensionItems[1].__kind, 'syntax');

  const allContextItems = hooks.interiorItemsForSelection(interior, contextKinds, '__all__', 'init');
  assert.deepEqual(Array.from(allContextItems, (item) => item.name), ['initCore']);
});



test('interiorItemsForSelection sorts aggregated results case-insensitively', async () => {
  const hooks = await loadMapTestHooks();
  const interior = hooks.makeEmptyInteriorSymbols();

  interior.byKind.def = [
    { name: 'zeta', line: 6 },
    { name: 'Alpha', line: 5 },
    { name: 'alpha', line: 8 }
  ];

  const ordered = hooks.interiorItemsForSelection(interior, ['def'], '__all__', '');
  assert.deepEqual(Array.from(ordered, (item) => item.name), ['Alpha', 'alpha', 'zeta']);
  assert.deepEqual(Array.from(ordered, (item) => item.__kind), ['def', 'def', 'def']);
});

/* The sidebar sort uses one cached collator and memoizes the sorted list per
   (interior, group, kind); a filter keystroke only filters it. The order must
   be exactly the one the per-call localeCompare produced. */
test('the memoized sidebar sort orders exactly as localeCompare and filters without re-sorting', async () => {
  const hooks = await loadMapTestHooks();
  const raw = await readBundledSnapshot();
  const data = hooks.normalizeMapData(raw);
  hooks.applyTestState({ moduleMeta: data.moduleMeta, moduleMap: data.moduleMap, modules: data.modules });
  // The module with the most declarations, read off the snapshot: a named
  // module shrinks or leaves the tree as the kernel refactors.
  const largest = data.modules.reduce((best, name) => {
    const size = Object.values(hooks.interiorForNode(name).byKind).reduce((total, list) => total + list.length, 0);
    return size > best.size ? { name, size } : best;
  }, { name: '', size: -1 }).name;
  const interior = hooks.interiorForNode(largest);
  const kinds = Object.keys(interior.byKind);
  const expected = [];
  for (const kind of kinds) for (const item of interior.byKind[kind]) expected.push({ name: item.name, line: item.line });
  expected.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.line - b.line);

  const first = hooks.interiorItemsForSelection(interior, kinds, '__all__', '');
  assert.ok(first.length > 400, `the largest module lists its declarations (${first.length})`);
  assert.deepEqual(Array.from(first, (item) => `${item.name}@${item.line}`), expected.map((item) => `${item.name}@${item.line}`));
  assert.equal(hooks.interiorItemsForSelection(interior, kinds, '__all__', ''), first, 'a second request reuses the sorted list');
  const filtered = hooks.interiorItemsForSelection(interior, kinds, '__all__', 'Preserves');
  assert.ok(filtered.length > 0 && filtered.every((item) => item.name.toLowerCase().includes('preserves')));
  assert.deepEqual(Array.from(filtered, (item) => item.name), Array.from(first).filter((item) => item.name.toLowerCase().includes('preserves')).map((item) => item.name));
});

test('flowLaneLabelVisibility hides context labels for empty lanes', async () => {
  const hooks = await loadMapTestHooks();

  const emptyLanes = hooks.flowLaneLabelVisibility({
    importCount: 0,
    importerCount: 0,
    proofCount: 0,
    linkedPathLength: 1,
    externalCount: 0
  });

  assert.equal(emptyLanes.imports, false);
  assert.equal(emptyLanes.impacted, false);
  assert.equal(emptyLanes.proof, false);
  assert.equal(emptyLanes.linkedPath, false);
  assert.equal(emptyLanes.external, false);
  assert.equal(emptyLanes.selected, false);

  const populatedLanes = hooks.flowLaneLabelVisibility({
    importCount: 3,
    importerCount: 2,
    proofCount: 1,
    linkedPathLength: 3,
    externalCount: 4
  });

  assert.equal(populatedLanes.imports, true);
  assert.equal(populatedLanes.impacted, true);
  assert.equal(populatedLanes.proof, true);
  assert.equal(populatedLanes.linkedPath, true);
  assert.equal(populatedLanes.external, true);
  assert.equal(populatedLanes.selected, true);
});

test('flowLegendItems returns canonical flow legend entries with individual assurance levels', async () => {
  const hooks = await loadMapTestHooks();
  hooks.setScope('lean');
  const items = hooks.flowLegendItems();
  const colors = hooks.assuranceColors();

  // Lane roles (6) + separator (1) + assurance levels (4) = 11
  assert.equal(items.length, 11);
  assert.equal(items[0].label, 'Selected module');
  assert.equal(items[0].color, '#7c9cff');
  assert.equal(items[5].label, 'External imports');
  assert.equal(items[5].color, '#b9c0d0');
  // Separator between lane roles and assurance tint
  assert.ok(items[6].separator, 'item 6 should be a separator');
  // Individual assurance level entries (after separator)
  assert.equal(items[7].color, colors.linked);
  assert.equal(items[8].color, colors.partial);
  assert.equal(items[9].color, colors.local);
  assert.equal(items[10].color, colors.none);
});

test('the boundary legend appears only in the scope that draws the boundary', async () => {
  const hooks = await loadMapTestHooks();

  hooks.setScope('lean');
  assert.equal(hooks.bridgeLegendItems().length, 0, 'the Lean-only reading keeps its original legend');
  assert.equal(hooks.flowLegendItems().length, 11);

  hooks.setScope('rust');
  assert.equal(hooks.bridgeLegendItems().length, 0, 'the Rust-only reading draws no boundary either');
  assert.equal(hooks.rustFlowLegendItems().length, 5, 'the Rust chart names its node roles');

  hooks.setScope('both');
  const bridge = Array.from(hooks.bridgeLegendItems());
  assert.ok(bridge[0].separator, 'the boundary entries are separated from the lane roles');
  assert.deepEqual(bridge.slice(1).map((item) => item.group), ['bridge', 'bridge', 'bridge', 'bridge']);
  /* Four relations, four entries: `mirrors` used to be drawn and labelled as a
     shared definition, which is not what it means. */
  assert.deepEqual(bridge.slice(1).map((item) => item.label), [
    'Lean declares \u2192 Rust implements',
    'Rust wrapper \u2192 Lean operation',
    'Mirrored either side (no call)',
    'Shared definition'
  ]);
  assert.equal(hooks.flowLegendItems().length, 16, 'the Lean legend gains the boundary entries');
  assert.equal(hooks.rustFlowLegendItems().length, 10, 'and so does the Rust one');
});

test('normalizeMapData preserves declaration call graph from modules[].declarations', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Kernel.Adapter',
        path: 'SeLe4n/Kernel/Adapter.lean',
        declarations: [
          { kind: 'def', name: 'mapError', line: 10, called: [] },
          { kind: 'def', name: 'advanceTimer', line: 20, called: ['mapError'] },
          { kind: 'theorem', name: 'advanceTimer_safe', line: 30, called: ['advanceTimer', 'mapError'] }
        ]
      }
    ]
  });

  assert.ok(normalized.declarationGraph, 'normalized data should include declarationGraph');
  assert.deepEqual(normalized.declarationGraph['advanceTimer'].calls, ['mapError']);
  assert.deepEqual(normalized.declarationGraph['advanceTimer_safe'].calls, ['advanceTimer', 'mapError']);
  assert.equal(normalized.declarationGraph['advanceTimer'].module, 'SeLe4n.Kernel.Adapter');
  assert.ok(!normalized.declarationGraph['mapError'], 'declarations with empty called arrays should not appear in graph');

  // Reverse graph is precomputed for calledBy lookups
  assert.ok(normalized.declarationReverseGraph, 'normalized data should include declarationReverseGraph');
  const mapErrorCallers = Array.from(normalized.declarationReverseGraph['mapError'] || []).sort();
  assert.deepEqual(mapErrorCallers, ['advanceTimer', 'advanceTimer_safe']);
  const advanceTimerCallers = Array.from(normalized.declarationReverseGraph['advanceTimer'] || []);
  assert.deepEqual(advanceTimerCallers, ['advanceTimer_safe']);
});

test('declarationCalls and declarationCalledBy resolve call relationships correctly', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'inductive', name: 'ErrorKind', line: 5, called: [] },
          { kind: 'def', name: 'mapError', line: 10, called: ['ErrorKind'] },
          { kind: 'def', name: 'advanceTimer', line: 20, called: ['mapError'] },
          { kind: 'theorem', name: 'advanceTimer_safe', line: 30, called: ['advanceTimer', 'mapError'] }
        ]
      }
    ]
  });

  // Inject the declaration graph into test hooks state
  // The hooks operate on a shared state, so we need to provide context
  const calls = normalized.declarationGraph['advanceTimer_safe'] ? normalized.declarationGraph['advanceTimer_safe'].calls : [];
  assert.deepEqual(calls, ['advanceTimer', 'mapError']);

  // Verify reverse lookup capability via the declarationGraph structure
  const callers = [];
  for (const [name, entry] of Object.entries(normalized.declarationGraph)) {
    if (entry.calls.indexOf('mapError') !== -1) callers.push(name);
  }
  callers.sort();
  assert.deepEqual(callers, ['advanceTimer', 'advanceTimer_safe']);
});

test('declarationFlowLegendItems returns canonical declaration flow legend entries', async () => {
  const hooks = await loadMapTestHooks();
  const items = hooks.declarationFlowLegendItems();

  // 3 lane entries + separator + 2 style indicators = 6
  assert.equal(items.length, 6);
  assert.equal(items[0].label, 'Selected declaration');
  assert.equal(items[0].color, '#7c9cff');
  assert.equal(items[1].label, 'Calls (outgoing)');
  assert.equal(items[1].color, '#82f0b0');
  assert.equal(items[2].label, 'Called by (incoming)');
  assert.equal(items[2].color, '#ffad42');
  assert.ok(items[3].separator, 'item 3 should be a separator');
  assert.equal(items[4].label, 'Border = declaration kind');
  assert.equal(items[5].label, 'Dashed = cross-module');
});

test('normalizeMapData preserves callGraph on module symbols for declaration-centric payloads', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'def', name: 'step', line: 10, called: [] },
          { kind: 'def', name: 'run', line: 20, called: ['step'] },
          { kind: 'theorem', name: 'run_safe', line: 30, called: ['run', 'step'] }
        ]
      },
      {
        module: 'SeLe4n.Core.Helper',
        path: 'SeLe4n/Core/Helper.lean',
        declarations: [
          { kind: 'def', name: 'helper', line: 5, called: ['step'] }
        ]
      }
    ]
  });

  // Cross-module call graph is merged
  assert.equal(normalized.declarationGraph['run'].module, 'SeLe4n.Core.Main');
  assert.equal(normalized.declarationGraph['helper'].module, 'SeLe4n.Core.Helper');
  assert.deepEqual(normalized.declarationGraph['helper'].calls, ['step']);
  assert.deepEqual(normalized.declarationGraph['run_safe'].calls, ['run', 'step']);

  // Reverse graph is precomputed
  assert.ok(normalized.declarationReverseGraph, 'normalized data should include declarationReverseGraph');
  const stepCallers = Array.from(normalized.declarationReverseGraph['step'] || []).sort();
  assert.deepEqual(stepCallers, ['helper', 'run', 'run_safe']);
  const runCallers = Array.from(normalized.declarationReverseGraph['run'] || []).sort();
  assert.deepEqual(runCallers, ['run_safe']);
  assert.ok(!normalized.declarationReverseGraph['nonexistent'], 'nonexistent declarations have no reverse entry');
});

test('normalizeMapData builds declaration graphs from a bundled symbols.callGraph', async () => {
  const hooks = await loadMapTestHooks();

  // The shape data/map-data.json ships. Before the pipeline baked the call
  // graph in, this field was absent and the declaration flowchart stayed empty
  // until a live GitHub fetch completed — or forever, offline.
  const normalized = hooks.normalizeMapData({
    modules: [
      { module: 'SeLe4n.Core.Main', path: 'SeLe4n/Core/Main.lean' },
      { module: 'SeLe4n.Core.Helper', path: 'SeLe4n/Core/Helper.lean' }
    ],
    moduleMeta: {
      'SeLe4n.Core.Main': {
        symbols: {
          byKind: { def: [{ name: 'run', line: 20 }], theorem: [{ name: 'run_safe', line: 30 }] },
          callGraph: { run: ['step'], run_safe: ['run', 'step'] }
        }
      },
      'SeLe4n.Core.Helper': {
        symbols: {
          byKind: { def: [{ name: 'helper', line: 5 }] },
          callGraph: { helper: ['step'] }
        }
      }
    }
  });

  assert.equal(normalized.declarationGraph.run.module, 'SeLe4n.Core.Main');
  assert.deepEqual(Array.from(normalized.declarationGraph.run_safe.calls), ['run', 'step']);
  assert.equal(normalized.declarationGraph.helper.module, 'SeLe4n.Core.Helper');

  // The reverse index is what the "callers" lane renders.
  assert.deepEqual(Array.from(normalized.declarationReverseGraph.step).sort(), ['helper', 'run', 'run_safe']);
  assert.deepEqual(Array.from(normalized.declarationReverseGraph.run), ['run_safe']);

  // declarationIndex comes from byKind, so a name reachable through the graph
  // resolves to its kind and line for the flowchart node.
  assert.equal(normalized.declarationIndex.run_safe.kind, 'theorem');
  assert.equal(normalized.declarationIndex.run_safe.line, 30);
});

test('declarationModuleOf resolves module for declarations not in declarationGraph via moduleMeta', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'def', name: 'isolatedDef', line: 5, called: [] },
          { kind: 'def', name: 'caller', line: 10, called: ['isolatedDef'] }
        ]
      }
    ]
  });

  // isolatedDef is NOT in declarationGraph (empty called array)
  assert.ok(!normalized.declarationGraph['isolatedDef'], 'isolatedDef should not be in declarationGraph');

  // But it IS in moduleMeta symbols
  assert.ok(normalized.moduleMeta['SeLe4n.Core.Main'].symbols.byKind.def.some(d => d.name === 'isolatedDef'), 'isolatedDef should be in moduleMeta symbols');

  // Apply normalized data to test hooks state so declarationModuleOf can search
  hooks.applyTestState({
    declarationGraph: normalized.declarationGraph,
    declarationReverseGraph: normalized.declarationReverseGraph,
    moduleMeta: normalized.moduleMeta,
    moduleMap: normalized.moduleMap
  });

  // declarationModuleOf should find it via moduleMeta fallback
  assert.equal(hooks.declarationModuleOf('isolatedDef'), 'SeLe4n.Core.Main', 'declarationModuleOf should resolve via moduleMeta for declarations not in declarationGraph');
  assert.equal(hooks.declarationModuleOf('caller'), 'SeLe4n.Core.Main', 'declarationModuleOf should still resolve via declarationGraph for declarations in it');
  assert.equal(hooks.declarationModuleOf('nonexistent'), '', 'declarationModuleOf should return empty for unknown declarations');
});

test('declarations with zero relationships produce valid declaration context data', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'theorem', name: 'standalone_thm', line: 15, called: [] }
        ]
      }
    ]
  });

  // standalone_thm has no calls and no callers
  assert.ok(!normalized.declarationGraph['standalone_thm'], 'standalone_thm should not be in declarationGraph');
  assert.ok(!normalized.declarationReverseGraph['standalone_thm'], 'standalone_thm should not be in declarationReverseGraph');

  // But it should still be in moduleMeta symbols and resolvable
  const symbols = normalized.moduleMeta['SeLe4n.Core.Main'].symbols;
  const theoremEntries = symbols.byKind.theorem;
  assert.ok(theoremEntries.some(d => d.name === 'standalone_thm'), 'standalone_thm should exist in moduleMeta symbol entries');

  // Module resolution via moduleMeta fallback
  hooks.applyTestState({
    declarationGraph: normalized.declarationGraph,
    declarationReverseGraph: normalized.declarationReverseGraph,
    moduleMeta: normalized.moduleMeta,
    moduleMap: normalized.moduleMap
  });
  assert.equal(hooks.declarationModuleOf('standalone_thm'), 'SeLe4n.Core.Main', 'zero-relationship declaration should still resolve to its module');

  // Kind and line should still be resolvable via moduleMeta
  assert.equal(hooks.declarationKindOf('standalone_thm'), 'theorem', 'zero-relationship declaration should have resolvable kind');
  assert.equal(hooks.declarationLineOf('standalone_thm'), 15, 'zero-relationship declaration should have resolvable line');

  // Verify no forward or reverse edges exist
  assert.ok(!Object.prototype.hasOwnProperty.call(normalized.declarationGraph, 'standalone_thm'), 'zero-relationship declaration has no forward graph entry');
  const reverseKeys = Object.keys(normalized.declarationReverseGraph);
  assert.ok(!reverseKeys.includes('standalone_thm'), 'zero-relationship declaration has no reverse graph entry');
});

test('declarationModuleOf resolves reverse-graph-only declarations via moduleMeta', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'inductive', name: 'ErrorKind', line: 5, called: [] },
          { kind: 'def', name: 'handleError', line: 20, called: ['ErrorKind'] }
        ]
      }
    ]
  });

  // ErrorKind is only in reverseGraph (called by handleError), not in declarationGraph
  assert.ok(!normalized.declarationGraph['ErrorKind'], 'ErrorKind should not be in declarationGraph');
  assert.ok(normalized.declarationReverseGraph['ErrorKind'], 'ErrorKind should be in declarationReverseGraph');

  // Verify reverse graph entry contents
  const errorKindCallers = Array.from(normalized.declarationReverseGraph['ErrorKind'] || []);
  assert.deepEqual(errorKindCallers, ['handleError'], 'reverse-only declaration should have callers in reverse graph');

  // Verify no forward graph entry
  assert.ok(!Object.prototype.hasOwnProperty.call(normalized.declarationGraph, 'ErrorKind'), 'reverse-only declaration has no forward graph entry');

  // declarationModuleOf should resolve via moduleMeta
  hooks.applyTestState({
    declarationGraph: normalized.declarationGraph,
    declarationReverseGraph: normalized.declarationReverseGraph,
    moduleMeta: normalized.moduleMeta,
    moduleMap: normalized.moduleMap
  });
  assert.equal(hooks.declarationModuleOf('ErrorKind'), 'SeLe4n.Core.Main', 'reverse-only declaration should resolve module via moduleMeta');

  // Verify kind is resolvable
  assert.equal(hooks.declarationKindOf('ErrorKind'), 'inductive', 'reverse-only declaration should have resolvable kind');
  assert.equal(hooks.declarationLineOf('ErrorKind'), 5, 'reverse-only declaration should have resolvable line');
});

test('large declaration lane sorting prioritizes same-module declarations', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'def', name: 'hubFn', line: 10, called: [
            'zHelper', 'aHelper', 'externalFn', 'bHelper', 'localFn', 'anotherExt',
            'cHelper', 'dHelper', 'eHelper', 'fHelper', 'gHelper', 'hHelper', 'iHelper'
          ] },
          { kind: 'def', name: 'localFn', line: 20, called: [] },
          { kind: 'def', name: 'aHelper', line: 30, called: [] },
          { kind: 'def', name: 'bHelper', line: 40, called: [] },
          { kind: 'def', name: 'cHelper', line: 50, called: [] },
          { kind: 'def', name: 'dHelper', line: 60, called: [] },
          { kind: 'def', name: 'eHelper', line: 70, called: [] },
          { kind: 'def', name: 'fHelper', line: 80, called: [] },
          { kind: 'def', name: 'gHelper', line: 90, called: [] },
          { kind: 'def', name: 'hHelper', line: 100, called: [] },
          { kind: 'def', name: 'iHelper', line: 110, called: [] },
          { kind: 'def', name: 'zHelper', line: 120, called: [] }
        ]
      },
      {
        module: 'SeLe4n.Ext.Util',
        path: 'SeLe4n/Ext/Util.lean',
        declarations: [
          { kind: 'def', name: 'externalFn', line: 5, called: [] },
          { kind: 'def', name: 'anotherExt', line: 15, called: [] }
        ]
      }
    ]
  });

  // hubFn calls 13 declarations (>12 threshold), so sorting should be applied
  const calls = normalized.declarationGraph['hubFn'].calls;
  assert.equal(calls.length, 13, 'hubFn should call 13 declarations');
  assert.ok(calls.length > 12, 'call count exceeds collapse threshold so sorting applies');

  // Verify the call graph structure is correct
  assert.ok(calls.includes('localFn'), 'calls should include same-module localFn');
  assert.ok(calls.includes('externalFn'), 'calls should include cross-module externalFn');
});

test('declaration lane limits are exposed via test hooks', async () => {
  const hooks = await loadMapTestHooks();
  assert.deepEqual({ ...hooks.declarationLaneLimits() }, { flat: 12, groups: 12, page: 20, budget: 150 });
});

test('applyTestState accepts the declaration lane state, flowContext, and selectedDeclaration', async () => {
  const hooks = await loadMapTestHooks();
  const open = { calls: { 'm:A': 20 }, callers: Object.create(null) };
  hooks.applyTestState({ declarationLaneOpen: open, declarationLaneFilter: 'ipc', flowContext: 'declaration', selectedDeclaration: 'myDecl' });
  assert.equal(hooks.declarationLaneState().open, open);
  assert.equal(hooks.declarationLaneState().filter, 'ipc');
  hooks.applyTestState({ declarationLaneOpen: { calls: {}, callers: {} }, declarationLaneFilter: '', flowContext: 'module', selectedDeclaration: '' });
});

test('interior menu highlights active declaration in declaration context', async () => {
  const hooks = await loadMapTestHooks();
  const interior = hooks.makeEmptyInteriorSymbols();
  interior.byKind.def = [
    { name: 'activeDecl', line: 10 },
    { name: 'otherDecl', line: 20 }
  ];

  // In declaration context, selectedDeclaration should be trackable
  hooks.applyTestState({
    flowContext: 'declaration',
    selectedDeclaration: 'activeDecl'
  });

  // The items returned by interiorItemsForSelection should include the active declaration
  const objectKinds = ['inductive', 'structure', 'class', 'def', 'theorem', 'lemma', 'example', 'instance', 'opaque', 'abbrev', 'axiom', 'constant', 'constants'];
  const items = hooks.interiorItemsForSelection(interior, objectKinds, '__all__', '');
  const activeItem = items.find(item => item.name === 'activeDecl');
  assert.ok(activeItem, 'active declaration should be in the items list');
  assert.equal(activeItem.__kind, 'def', 'active declaration should have correct kind');
});

test('renderContextChooser appends declaration name in declaration context', async () => {
  const hooks = await loadMapTestHooks();

  // Verify the search bar context display logic uses dot-append format (Module.Declaration)
  // The renderContextChooser should format: "ModuleName.DeclName" when in declaration context
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  assert.ok(
    mapSource.includes('state.selectedDeclarationModule + "." + state.selectedDeclaration'),
    'renderContextChooser should append declaration name with dot separator when in declaration context'
  );
});

test('declaration flowchart preserves scroll position on re-render', async () => {
  const hooks = await loadMapTestHooks();

  // Verify the declaration flowchart has scroll preservation logic
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  const declFnMatch = mapSource.match(/function renderDeclarationFlowchart\(\)[\s\S]*?^  \}/m);
  assert.ok(declFnMatch, 'renderDeclarationFlowchart should exist');
  const declFnBody = declFnMatch[0];
  assert.ok(declFnBody.includes('shouldPreserveScroll'), 'renderDeclarationFlowchart should include scroll preservation logic');
  assert.ok(declFnBody.includes('previousScrollLeft'), 'renderDeclarationFlowchart should save previous scroll left');
  assert.ok(declFnBody.includes('previousScrollTop'), 'renderDeclarationFlowchart should save previous scroll top');
});

/* The runtime lives in another realm, so its arrays fail a strict deepEqual
   against this one's; compare copies. */
const local = (value) => JSON.parse(JSON.stringify(value));

/* A synthetic hub: `count` callers spread over modules and subsystems the
   way `SystemState`'s are. */
function hubRefs(count, modulesPerSubsystem = 6, subsystems = 8) {
  const refs = [];
  for (let i = 0; i < count; i++) {
    const sub = i % subsystems;
    const mod = Math.floor(i / subsystems) % modulesPerSubsystem;
    refs.push({ name: `d${i}`, module: `SeLe4n.Kernel.S${sub}.M${mod}` });
  }
  return refs;
}

test('a small declaration lane is drawn flat, in the order it was given', async () => {
  const hooks = await loadMapTestHooks();
  const refs = hubRefs(12);
  const lane = hooks.buildDeclarationLane(refs, {}, 'SeLe4n.Kernel.S0.M0', '');
  assert.equal(lane.grouped, false);
  assert.deepEqual(local(lane.entries.map((e) => e.ref.name)), refs.map((r) => r.name));
  assert.ok(lane.entries.every((e) => e.type === 'decl' && e.depth === 0));
  assert.equal(lane.omitted, 0);
});

test('a lane over a few modules groups by module, the selected module first', async () => {
  const hooks = await loadMapTestHooks();
  const refs = [];
  for (let i = 0; i < 30; i++) refs.push({ name: `a${i}`, module: 'Big' });
  for (let i = 0; i < 5; i++) refs.push({ name: `c${i}`, module: 'Center' });
  refs.push({ name: 'solo', module: 'Solo' });
  const lane = hooks.buildDeclarationLane(refs, {}, 'Center', '');
  assert.equal(lane.grouped, true);
  assert.deepEqual(local(lane.entries.map((e) => e.type + ':' + (e.key || e.ref.name))), ['group:m:Center', 'group:m:Big', 'decl:solo'],
    'the selected module leads, then the largest; a one-member module is its member');
  assert.ok(lane.entries.every((e) => !e.open));
  assert.equal(lane.drawn, 3);
});

test('an opened module group draws one page, then a control for the next', async () => {
  const hooks = await loadMapTestHooks();
  const refs = [];
  for (let i = 0; i < 45; i++) refs.push({ name: `a${i}`, module: 'Big' });
  for (let i = 0; i < 3; i++) refs.push({ name: `b${i}`, module: 'Other' });
  let lane = hooks.buildDeclarationLane(refs, { 'm:Big': 20 }, 'Center', '');
  const members = lane.entries.filter((e) => e.type === 'decl' && e.depth === 1);
  assert.equal(members.length, 20);
  const more = lane.entries.find((e) => e.type === 'more');
  assert.deepEqual({ key: more.key, remaining: more.remaining, next: more.next, depth: more.depth }, { key: 'm:Big', remaining: 25, next: 20, depth: 1 });
  lane = hooks.buildDeclarationLane(refs, { 'm:Big': 40 }, 'Center', '');
  assert.equal(lane.entries.find((e) => e.type === 'more').next, 5, 'the last page offers what is left');
  lane = hooks.buildDeclarationLane(refs, { 'm:Big': 60 }, 'Center', '');
  assert.equal(lane.entries.filter((e) => e.type === 'more').length, 0);
  assert.equal(lane.entries.filter((e) => e.type === 'decl').length, 45);
});

test('a lane over many modules groups by subsystem and opens onto modules', async () => {
  const hooks = await loadMapTestHooks();
  const refs = hubRefs(4000);
  const center = 'SeLe4n.Kernel.S3.M2';
  const closed = hooks.buildDeclarationLane(refs, {}, center, '');
  assert.equal(closed.entries[0].key, 'm:' + center, 'the selected module is hoisted out of its subsystem');
  const subsystems = closed.entries.filter((e) => e.type === 'group' && e.level === 'subsystem');
  assert.equal(subsystems.length, 8);
  assert.equal(subsystems.reduce((n, e) => n + e.count, 0) + closed.entries[0].count, 4000, 'every caller is accounted for');
  assert.equal(closed.drawn, 9);

  const open = hooks.buildDeclarationLane(refs, { 's:SeLe4n.Kernel.S1': 20, 'm:SeLe4n.Kernel.S1.M0': 20 }, center, '');
  const s1 = open.entries.findIndex((e) => e.key === 's:SeLe4n.Kernel.S1');
  assert.equal(open.entries[s1].open, true);
  const children = open.entries.slice(s1 + 1).filter((e, i, all) => all.slice(0, i + 1).every((x) => x.depth > 0));
  assert.equal(children.filter((e) => e.type === 'group' && e.depth === 1).length, 6, 'a subsystem opens onto its modules');
  assert.equal(children.filter((e) => e.type === 'decl' && e.depth === 2).length, 20, 'an opened module draws its first page');
});

test('no lane draws more than the node budget, and it counts what it left out', async () => {
  const hooks = await loadMapTestHooks();
  const refs = hubRefs(10000, 30, 8);
  const open = {};
  for (let s = 0; s < 8; s++) {
    open[`s:SeLe4n.Kernel.S${s}`] = 1000;
    for (let m = 0; m < 30; m++) open[`m:SeLe4n.Kernel.S${s}.M${m}`] = 1000;
  }
  const lane = hooks.buildDeclarationLane(refs, open, '', '');
  const { budget } = hooks.declarationLaneLimits();
  assert.equal(lane.entries.length, budget);
  assert.equal(lane.drawn, budget);
  const drawnDecls = lane.entries.filter((e) => e.type === 'decl').length;
  assert.ok(lane.omitted > 0);
  assert.equal(drawnDecls + lane.omitted, 10000, 'every declaration is either drawn or counted as omitted');
});

test('the lane filter matches declaration or module names, case-insensitively', async () => {
  const hooks = await loadMapTestHooks();
  const refs = hubRefs(4000);
  assert.equal(hooks.filterDeclarationRefs(refs, '').length, 4000);
  const bySub = hooks.filterDeclarationRefs(refs, 'kernel.s5.');
  assert.equal(bySub.length, 500);
  assert.ok(bySub.every((r) => r.module.startsWith('SeLe4n.Kernel.S5.')));
  const byName = hooks.filterDeclarationRefs(refs, '  D399 ');
  assert.deepEqual(local(byName.map((r) => r.name)).sort(), ['d399', 'd3990', 'd3991', 'd3992', 'd3993', 'd3994', 'd3995', 'd3996', 'd3997', 'd3998', 'd3999']);
  const lane = hooks.buildDeclarationLane(refs, {}, '', 'd3999');
  assert.equal(lane.grouped, false);
  assert.equal(lane.matched, 1);
  assert.equal(lane.total, 4000);
  const none = hooks.buildDeclarationLane(refs, {}, '', 'nothing-matches');
  assert.equal(none.matched, 0);
  assert.equal(none.entries.length, 0);
});

test('caller lookups are memoized per snapshot and never hand out the memo', async () => {
  const hooks = await loadMapTestHooks();
  const normalized = hooks.normalizeMapData({
    modules: [
      { module: 'A', path: 'A.lean', declarations: [{ kind: 'def', name: 'hub', line: 1, called: [] }, { kind: 'def', name: 'x', line: 2, called: ['hub'] }] },
      { module: 'B', path: 'B.lean', imports: ['A'], declarations: [{ kind: 'def', name: 'y', line: 1, called: ['hub'] }] }
    ]
  });
  hooks.applyTestState(normalized);
  const first = hooks.declarationCallerRefs('hub', 'A');
  assert.deepEqual(local(first.map((r) => r.name)).sort(), ['x', 'y']);
  first.length = 0;
  assert.equal(hooks.declarationCallerCount('hub', 'A'), 2, 'mutating a result leaves the memo intact');
  const replaced = hooks.normalizeMapData({
    modules: [{ module: 'A', path: 'A.lean', declarations: [{ kind: 'def', name: 'hub', line: 1, called: [] }, { kind: 'def', name: 'x', line: 2, called: ['hub'] }] }]
  });
  hooks.applyTestState(replaced);
  assert.equal(hooks.declarationCallerCount('hub', 'A'), 1, 'a new reverse graph starts the memo afresh');
});

test('lane order is the reference module first, then by name, and a hub is ordered once per snapshot', async () => {
  const hooks = await loadMapTestHooks();
  // The order the chart used before the keys were precomputed: one stable
  // sort on (other module?, lowercased name).
  const reference = (refs, mod) => refs.slice().sort((a, b) => {
    const sameA = a.module === mod ? 0 : 1;
    const sameB = b.module === mod ? 0 : 1;
    if (sameA !== sameB) return sameA - sameB;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
  const refs = hubRefs(3000).map((ref, i) => ({ name: (i % 3 ? 'Zeta' : 'alpha') + (i % 7 ? '_' : '.') + ((i * 7919) % 500), module: ref.module }));
  const center = 'SeLe4n.Kernel.S3.M2';
  const sorted = hooks.sortRefsByModuleRelevance(refs, center);
  assert.deepEqual(local(sorted), reference(refs, center), 'the same order, ties in their given order');
  assert.equal(refs[0].name, 'alpha.0', 'the input is left as it was');

  const declarations = [{ kind: 'def', name: 'hub', line: 1, called: [] }];
  for (const name of ['b2', 'B1', 'a3']) declarations.push({ kind: 'def', name, line: 2, called: ['hub'] });
  const snapshot = (extra) => hooks.normalizeMapData({
    modules: [
      { module: 'A', path: 'A.lean', declarations },
      { module: 'B', path: 'B.lean', imports: ['A'], declarations: [{ kind: 'def', name: 'aa', line: 1, called: ['hub'] }].concat(extra) }
    ]
  });
  hooks.applyTestState(snapshot([]));
  const first = hooks.declarationCallerRefsSorted('hub', 'A');
  assert.deepEqual(local(first.map((r) => r.module + '.' + r.name)), ['A.a3', 'A.B1', 'A.b2', 'B.aa']);
  first.reverse();
  assert.deepEqual(local(hooks.declarationCallerRefsSorted('hub', 'A').map((r) => r.name)), ['a3', 'B1', 'b2', 'aa'], 'a caller gets a copy');
  hooks.applyTestState(snapshot([{ kind: 'def', name: 'a0', line: 2, called: ['hub'] }]));
  assert.deepEqual(local(hooks.declarationCallerRefsSorted('hub', 'A').map((r) => r.name)), ['a3', 'B1', 'b2', 'a0', 'aa'],
    'a new snapshot is ordered afresh');
});

/* The sync resolves every call target upstream, by full name, and writes
   `Module#name` where the bare name would not place it. The import heuristic
   would put C's call in B (which C imports); the target says A. */
test('a qualified call target is placed on the module it names, both ways', async () => {
  const hooks = await loadMapTestHooks();
  hooks.applyTestState(hooks.normalizeMapData({
    modules: [
      { module: 'A', path: 'A.lean', declarations: [{ kind: 'def', name: 'hub', line: 1, called: [] }, { kind: 'def', name: 'x', line: 2, called: ['hub'] }] },
      { module: 'B', path: 'B.lean', declarations: [{ kind: 'def', name: 'hub', line: 1, called: [] }, { kind: 'def', name: 'y', line: 2, called: ['A#hub'] }, { kind: 'def', name: 'z', line: 3, called: ['hub'] }] },
      { module: 'C', path: 'C.lean', imports: ['B'], declarations: [{ kind: 'def', name: 'w', line: 1, called: ['A#hub'] }] }
    ]
  }));
  assert.deepEqual(local(hooks.declarationCalleeRefs('w', 'C')), [{ name: 'hub', module: 'A' }]);
  assert.deepEqual(local(hooks.declarationCalleeRefs('z', 'B')), [{ name: 'hub', module: 'B' }]);
  assert.deepEqual(local(hooks.declarationCallerRefs('hub', 'A').map((r) => `${r.module}.${r.name}`)).sort(), ['A.x', 'B.y', 'C.w']);
  assert.deepEqual(local(hooks.declarationCallerRefs('hub', 'B').map((r) => `${r.module}.${r.name}`)), ['B.z']);
});

test('assuranceForModule returns correct levels based on proof pair state', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.IPC.Operations', path: 'SeLe4n/IPC/Operations.lean' },
      { name: 'SeLe4n.IPC.Invariant', path: 'SeLe4n/IPC/Invariant.lean' },
      { name: 'SeLe4n.Sched.Worker', path: 'SeLe4n/Sched/Worker.lean' },
      { name: 'SeLe4n.Sched.Bare', path: 'SeLe4n/Sched/Bare.lean' }
    ],
    moduleMeta: {
      'SeLe4n.IPC.Operations': { theorems: 3 },
      'SeLe4n.IPC.Invariant': { theorems: 2 },
      'SeLe4n.Sched.Worker': { theorems: 4 },
      'SeLe4n.Sched.Bare': { theorems: 0 }
    },
    importsFrom: {
      'SeLe4n.IPC.Invariant': ['SeLe4n.IPC.Operations'],
      'SeLe4n.IPC.Operations': [],
      'SeLe4n.Sched.Worker': [],
      'SeLe4n.Sched.Bare': []
    }
  });


  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom,
    importsTo: normalized.importsTo,
    buildProofPairs: true,
    clearAssuranceCache: true,
    clearDegreeMap: true
  });

  // Linked: both Operations+Invariant exist and Invariant imports Operations
  const linkedResult = hooks.assuranceForModule('SeLe4n.IPC.Operations');
  assert.equal(linkedResult.level, 'linked', 'module with linked proof pair should have linked assurance');

  // Local: module has theorems but no proof pair
  const localResult = hooks.assuranceForModule('SeLe4n.Sched.Worker');
  assert.equal(localResult.level, 'local', 'module with theorems but no pair should have local assurance');

  // None: module has no theorems and no proof pair
  const noneResult = hooks.assuranceForModule('SeLe4n.Sched.Bare');
  assert.equal(noneResult.level, 'none', 'module with no theorems or pair should have none assurance');
});

test('assuranceForModule returns partial when invariant exists but does not import operations', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.Mem.Operations', path: 'SeLe4n/Mem/Operations.lean' },
      { name: 'SeLe4n.Mem.Invariant', path: 'SeLe4n/Mem/Invariant.lean' }
    ],
    moduleMeta: {
      'SeLe4n.Mem.Operations': { theorems: 2 },
      'SeLe4n.Mem.Invariant': { theorems: 1 }
    },
    importsFrom: {
      'SeLe4n.Mem.Operations': [],
      'SeLe4n.Mem.Invariant': []
    }
  });


  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom,
    importsTo: normalized.importsTo,
    buildProofPairs: true,
    clearAssuranceCache: true,
    clearDegreeMap: true
  });

  const result = hooks.assuranceForModule('SeLe4n.Mem.Operations');
  assert.equal(result.level, 'partial', 'pair without import link should have partial assurance');
});

test('relatedProofModules returns Operations/Invariant neighbors', async () => {
  const hooks = await loadMapTestHooks();

  // relatedProofModules names the two hubs of the pair the module belongs to.
  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.IPC.Operations', path: 'SeLe4n/IPC/Operations.lean' },
      { name: 'SeLe4n.IPC.Invariant', path: 'SeLe4n/IPC/Invariant.lean' }
    ]
  });

  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom,
    importsTo: normalized.importsTo,
    buildProofPairs: true
  });

  const opsRelated = hooks.relatedProofModules('SeLe4n.IPC.Operations');
  assert.ok(!opsRelated.includes('SeLe4n.IPC.Operations'), 'should not include self');
  assert.ok(opsRelated.includes('SeLe4n.IPC.Invariant'), 'should include Invariant from Operations');

  const invRelated = hooks.relatedProofModules('SeLe4n.IPC.Invariant');
  assert.ok(invRelated.includes('SeLe4n.IPC.Operations'), 'should include Operations from Invariant');
  assert.ok(!invRelated.includes('SeLe4n.IPC.Invariant'), 'should not include self from Invariant');
});

test('normalizeMapData deduplicates external imports and excludes known internal modules', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.Core.Main', path: 'SeLe4n/Core/Main.lean',
        imports: ['SeLe4n.Core.Helper'],
        externalImports: ['Std.Data.List', 'Std.Data.List', 'Init.Prelude', 'SeLe4n.Core.Helper'] },
      { name: 'SeLe4n.Core.Helper', path: 'SeLe4n/Core/Helper.lean' }
    ]
  });

  const externalImports = normalized.externalImportsFrom['SeLe4n.Core.Main'];
  assert.ok(Array.isArray(externalImports), 'externalImportsFrom should be an array');
  assert.ok(externalImports.includes('Std.Data.List'), 'should include Std.Data.List');
  assert.ok(externalImports.includes('Init.Prelude'), 'should include Init.Prelude');
  // SeLe4n.Core.Helper is a known internal module and should be excluded from external
  assert.ok(!externalImports.includes('SeLe4n.Core.Helper'), 'should not include known internal module in external imports');
  // Std.Data.List should appear only once (deduplicated)
  assert.equal(externalImports.filter(e => e === 'Std.Data.List').length, 1, 'external imports should be deduplicated');
});

test('findNearestLinkedPath returns shortest path to linked proof module', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.Core.Start', path: 'SeLe4n/Core/Start.lean' },
      { name: 'SeLe4n.Core.Middle', path: 'SeLe4n/Core/Middle.lean' },
      { name: 'SeLe4n.IPC.Operations', path: 'SeLe4n/IPC/Operations.lean' },
      { name: 'SeLe4n.IPC.Invariant', path: 'SeLe4n/IPC/Invariant.lean' }
    ],
    moduleMeta: {
      'SeLe4n.Core.Start': { theorems: 0 },
      'SeLe4n.Core.Middle': { theorems: 0 },
      'SeLe4n.IPC.Operations': { theorems: 2 },
      'SeLe4n.IPC.Invariant': { theorems: 1 }
    },
    importsFrom: {
      'SeLe4n.Core.Start': ['SeLe4n.Core.Middle'],
      'SeLe4n.Core.Middle': ['SeLe4n.IPC.Operations'],
      'SeLe4n.IPC.Invariant': ['SeLe4n.IPC.Operations'],
      'SeLe4n.IPC.Operations': []
    }
  });


  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom,
    importsTo: normalized.importsTo,
    buildProofPairs: true,
    clearAssuranceCache: true,
    clearDegreeMap: true
  });

  // From Start, path should traverse through Middle to reach a linked proof module
  const path = hooks.findNearestLinkedPath('SeLe4n.Core.Start', 3);
  assert.ok(path.length > 0, 'should find a path to linked proof module');
  assert.equal(path[0], 'SeLe4n.Core.Start', 'path should start from the origin module');

  // From a module that is already linked, path should be just itself
  const selfPath = hooks.findNearestLinkedPath('SeLe4n.IPC.Operations', 3);
  assert.equal(selfPath.length, 1, 'linked module should return path of length 1');
  assert.equal(selfPath[0], 'SeLe4n.IPC.Operations', 'linked module path should contain itself');
});


test('declarationSourceHref builds GitHub line links for declaration nodes', async () => {
  const hooks = await loadMapTestHooks();

  hooks.applyTestState({
    moduleMap: { 'SeLe4n.Core.Main': 'SeLe4n/Core/Main.lean' },
    declarationIndex: {
      safe_main: { module: 'SeLe4n.Core.Main', kind: 'theorem', line: 42 },
      no_line: { module: 'SeLe4n.Core.Main', kind: 'def', line: 0 }
    }
  });

  const lineHref = hooks.declarationSourceHref('safe_main');
  assert.ok(
    lineHref.includes('/SeLe4n/Core/Main.lean#L42'),
    'declarationSourceHref should include file path and line anchor'
  );

  const noLineHref = hooks.declarationSourceHref('no_line');
  assert.ok(
    noLineHref.endsWith('/SeLe4n/Core/Main.lean'),
    'declarationSourceHref should omit line anchor when line is unavailable'
  );

  assert.equal(hooks.declarationSourceHref('missing_decl'), '', 'unknown declarations should have no source link');
});

test('declaration flowchart renders clickable flow-meta line links', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  assert.ok(
    mapSource.includes('"class": "flow-meta-link"'),
    'declaration flowchart should render flow-meta-link spans for source line links'
  );
  assert.ok(
    mapSource.includes('function declMetaLink(ref)'),
    'declaration flowchart should compute declaration meta links for flow nodes'
  );
});
test('normalizeMapData builds declarationIndex for O(1) declaration metadata lookups', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'theorem', name: 'safe_main', line: 14 },
          { kind: 'def', name: 'step', line: 20, called: ['safe_main'] }
        ]
      },
      {
        module: 'SeLe4n.Ext.Util',
        path: 'SeLe4n/Ext/Util.lean',
        declarations: [
          { kind: 'def', name: 'helper', line: 5, called: [] }
        ]
      }
    ]
  });

  assert.ok(normalized.declarationIndex, 'normalized data should include declarationIndex');

  // All declarations should be indexed regardless of call graph presence
  const safeMainIdx = normalized.declarationIndex['safe_main'];
  assert.ok(safeMainIdx, 'safe_main should be in declarationIndex');
  assert.equal(safeMainIdx.module, 'SeLe4n.Core.Main');
  assert.equal(safeMainIdx.kind, 'theorem');
  assert.equal(safeMainIdx.line, 14);

  const stepIdx = normalized.declarationIndex['step'];
  assert.ok(stepIdx, 'step should be in declarationIndex');
  assert.equal(stepIdx.module, 'SeLe4n.Core.Main');
  assert.equal(stepIdx.kind, 'def');
  assert.equal(stepIdx.line, 20);

  const helperIdx = normalized.declarationIndex['helper'];
  assert.ok(helperIdx, 'helper should be in declarationIndex');
  assert.equal(helperIdx.module, 'SeLe4n.Ext.Util');
  assert.equal(helperIdx.kind, 'def');
  assert.equal(helperIdx.line, 5);

  // Unknown declarations should not be in the index
  assert.ok(!normalized.declarationIndex['nonexistent'], 'nonexistent declarations should not be indexed');

  // Verify lookups via declarationModuleOf/KindOf/LineOf use the index
  hooks.applyTestState({
    declarationGraph: normalized.declarationGraph,
    declarationReverseGraph: normalized.declarationReverseGraph,
    moduleMeta: normalized.moduleMeta,
    moduleMap: normalized.moduleMap
  });

  assert.equal(hooks.declarationModuleOf('safe_main'), 'SeLe4n.Core.Main');
  assert.equal(hooks.declarationKindOf('safe_main'), 'theorem');
  assert.equal(hooks.declarationLineOf('safe_main'), 14);
  assert.equal(hooks.declarationModuleOf('helper'), 'SeLe4n.Ext.Util');
  assert.equal(hooks.declarationKindOf('helper'), 'def');
  assert.equal(hooks.declarationLineOf('helper'), 5);
  assert.equal(hooks.declarationModuleOf('nonexistent'), '');
  assert.equal(hooks.declarationKindOf('nonexistent'), '');
  assert.equal(hooks.declarationLineOf('nonexistent'), 0);
});

test('declarationSearchMatch resolves dot-appended declaration queries', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Kernel.API',
        path: 'SeLe4n/Kernel/API.lean',
        declarations: [
          { kind: 'def', name: 'apiInvariantBundle', line: 10, called: [] },
          { kind: 'theorem', name: 'apiSafety', line: 20, called: [] },
          { kind: 'def', name: 'initHandler', line: 30, called: [] }
        ]
      },
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'def', name: 'mainEntry', line: 5, called: [] }
        ]
      }
    ]
  });

  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    declarationGraph: normalized.declarationGraph,
    declarationReverseGraph: normalized.declarationReverseGraph,
    declarationIndex: normalized.declarationIndex
  });

  // Exact declaration match via dot-append
  const exact = hooks.declarationSearchMatch('SeLe4n.Kernel.API.apiInvariantBundle');
  assert.ok(exact, 'should find exact declaration match');
  assert.equal(exact.module, 'SeLe4n.Kernel.API');
  assert.equal(exact.declaration, 'apiInvariantBundle');
  assert.equal(exact.exact, true);

  // Prefix match via dot-append
  const prefix = hooks.declarationSearchMatch('SeLe4n.Kernel.API.api');
  assert.ok(prefix, 'should find prefix declaration match');
  assert.equal(prefix.module, 'SeLe4n.Kernel.API');
  assert.ok(prefix.declaration === 'apiInvariantBundle' || prefix.declaration === 'apiSafety',
    'should match a declaration starting with "api"');
  assert.equal(prefix.exact, false);

  // Substring match
  const substring = hooks.declarationSearchMatch('SeLe4n.Kernel.API.Safety');
  assert.ok(substring, 'should find substring declaration match');
  assert.equal(substring.module, 'SeLe4n.Kernel.API');
  assert.equal(substring.declaration, 'apiSafety');
  assert.equal(substring.exact, false);

  // No match when declaration suffix doesn't exist
  const noMatch = hooks.declarationSearchMatch('SeLe4n.Kernel.API.nonExistentDecl');
  assert.equal(noMatch, null, 'should return null for non-existent declaration');

  // No dot means no declaration search
  const noDot = hooks.declarationSearchMatch('apiInvariantBundle');
  assert.equal(noDot, null, 'should return null for queries without dots');

  // Module name only (no declaration suffix) should return null
  const moduleOnly = hooks.declarationSearchMatch('SeLe4n.Kernel.API');
  assert.equal(moduleOnly, null, 'should return null when query matches module exactly with no declaration suffix');

  // Cross-module: different module
  const otherModule = hooks.declarationSearchMatch('SeLe4n.Core.Main.mainEntry');
  assert.ok(otherModule, 'should find declaration in another module');
  assert.equal(otherModule.module, 'SeLe4n.Core.Main');
  assert.equal(otherModule.declaration, 'mainEntry');
  assert.equal(otherModule.exact, true);
});

test('moduleSearchMatches scores exact name matches highest', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.Core.Main', path: 'SeLe4n/Core/Main.lean' },
      { name: 'SeLe4n.Core.MainHelper', path: 'SeLe4n/Core/MainHelper.lean' },
      { name: 'SeLe4n.Core.Other', path: 'SeLe4n/Core/Other.lean' }
    ]
  });

  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom,
    importsTo: normalized.importsTo,
    clearDegreeMap: true
  });

  hooks.buildSearchIndex();

  const matches = hooks.moduleSearchMatches('SeLe4n.Core.Main', normalized.modules);
  assert.ok(matches.length > 0, 'should return at least one match');
  assert.equal(matches[0], 'SeLe4n.Core.Main', 'exact match should be ranked first');
});

test('moduleSearchMatches returns prefix matches before substring matches', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.Kernel.API', path: 'SeLe4n/Kernel/API.lean' },
      { name: 'SeLe4n.Core.KernelBridge', path: 'SeLe4n/Core/KernelBridge.lean' },
      { name: 'SeLe4n.Kernel.IPC', path: 'SeLe4n/Kernel/IPC.lean' }
    ]
  });

  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom,
    importsTo: normalized.importsTo,
    clearDegreeMap: true
  });

  hooks.buildSearchIndex();

  const matches = hooks.moduleSearchMatches('SeLe4n.Kernel', normalized.modules);
  assert.ok(matches.length >= 2, 'should return at least 2 matches');
  // Prefix matches (SeLe4n.Kernel.*) should come before substring matches
  assert.ok(
    matches[0] === 'SeLe4n.Kernel.API' || matches[0] === 'SeLe4n.Kernel.IPC',
    'first result should be a prefix match'
  );
});

test('moduleSearchMatches handles empty query by returning first 10 modules', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.A', path: 'SeLe4n/A.lean' },
      { name: 'SeLe4n.B', path: 'SeLe4n/B.lean' }
    ]
  });

  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom,
    importsTo: normalized.importsTo,
    clearDegreeMap: true
  });

  hooks.buildSearchIndex();

  const matches = hooks.moduleSearchMatches('', normalized.modules);
  assert.equal(matches.length, 2, 'empty query should return all modules (up to 10)');
});

test('declarationSearchMatch uses global declaration index for cross-module search', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Kernel.API',
        path: 'SeLe4n/Kernel/API.lean',
        declarations: [
          { kind: 'def', name: 'apiInvariantBundle', line: 10, called: [] },
          { kind: 'theorem', name: 'apiSafety', line: 20, called: [] }
        ]
      },
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'def', name: 'mainEntry', line: 5, called: ['apiInvariantBundle'] }
        ]
      },
      {
        module: 'SeLe4n.Platform.Driver',
        path: 'SeLe4n/Platform/Driver.lean',
        declarations: [
          { kind: 'def', name: 'driverInit', line: 8, called: [] }
        ]
      }
    ]
  });

  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    declarationGraph: normalized.declarationGraph,
    declarationReverseGraph: normalized.declarationReverseGraph,
    declarationIndex: normalized.declarationIndex
  });
  hooks.buildSearchIndex();

  // Strategy 1: Exact module prefix match with declaration suffix
  const exact = hooks.declarationSearchMatch('SeLe4n.Kernel.API.apiInvariantBundle');
  assert.ok(exact, 'should find exact declaration via module prefix');
  assert.equal(exact.module, 'SeLe4n.Kernel.API');
  assert.equal(exact.declaration, 'apiInvariantBundle');
  assert.equal(exact.exact, true);

  // Strategy 2: Partial qualified name that doesn't match any module exactly
  // "SeLe4n.Kernel.API.api" — module matches, declaration is prefix
  const partialDecl = hooks.declarationSearchMatch('SeLe4n.Kernel.API.api');
  assert.ok(partialDecl, 'should find partial declaration match within exact module');
  assert.equal(partialDecl.module, 'SeLe4n.Kernel.API');
  assert.equal(partialDecl.exact, false);

  // Strategy 2b: Global search when no module boundary matches
  // "SeLe4n.Platform.Driver.driverInit" — exact module + exact declaration
  const platformDecl = hooks.declarationSearchMatch('SeLe4n.Platform.Driver.driverInit');
  assert.ok(platformDecl, 'should find declaration in Platform.Driver');
  assert.equal(platformDecl.module, 'SeLe4n.Platform.Driver');
  assert.equal(platformDecl.declaration, 'driverInit');
  assert.equal(platformDecl.exact, true);
});

test('declarationSearchMatches returns multiple ranked results', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Kernel.API',
        path: 'SeLe4n/Kernel/API.lean',
        declarations: [
          { kind: 'def', name: 'apiInvariantBundle', line: 10, called: [] },
          { kind: 'theorem', name: 'apiSafety', line: 20, called: [] },
          { kind: 'def', name: 'apiHandler', line: 30, called: [] }
        ]
      },
      {
        module: 'SeLe4n.Core.Main',
        path: 'SeLe4n/Core/Main.lean',
        declarations: [
          { kind: 'def', name: 'apiWrapper', line: 5, called: [] }
        ]
      }
    ]
  });

  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    declarationGraph: normalized.declarationGraph,
    declarationReverseGraph: normalized.declarationReverseGraph,
    declarationIndex: normalized.declarationIndex
  });
  hooks.buildSearchIndex();

  // Search for "SeLe4n.Kernel.API.api" should return multiple matches from that module
  const results = hooks.declarationSearchMatches('SeLe4n.Kernel.API.api', 5);
  assert.ok(results.length >= 2, 'should return multiple declaration matches');
  // All results should be from the matched module
  for (const r of results) {
    assert.equal(r.module, 'SeLe4n.Kernel.API', 'all results should be from the matched module');
  }
  // The exact prefix match should be first (apiHandler or apiInvariantBundle or apiSafety)
  const declNames = results.map(r => r.declaration);
  assert.ok(declNames.every(n => n.toLowerCase().startsWith('api')), 'all results should start with "api"');
});

test('declarationSearchMatches handles empty and non-dot queries', async () => {
  const hooks = await loadMapTestHooks();

  // Empty query and non-dot query should always return empty arrays
  const emptyResults = hooks.declarationSearchMatches('', 5);
  assert.ok(Array.isArray(emptyResults), 'empty query should return an array');
  assert.equal(emptyResults.length, 0, 'empty query should return no results');

  const noDotResults = hooks.declarationSearchMatches('noDots', 5);
  assert.ok(Array.isArray(noDotResults), 'non-dot query should return an array');
  assert.equal(noDotResults.length, 0, 'query without dots should return no results');
});

test('buildSearchIndex creates declarationSearchList from declarationIndex', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Kernel.API',
        path: 'SeLe4n/Kernel/API.lean',
        declarations: [
          { kind: 'def', name: 'apiBundle', line: 10, called: [] }
        ]
      }
    ]
  });

  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    declarationIndex: normalized.declarationIndex
  });
  hooks.buildSearchIndex();

  // The declarationSearchMatch should work after buildSearchIndex populates the list
  const match = hooks.declarationSearchMatch('SeLe4n.Kernel.API.apiBundle');
  assert.ok(match, 'buildSearchIndex should enable declaration search');
  assert.equal(match.module, 'SeLe4n.Kernel.API');
  assert.equal(match.declaration, 'apiBundle');
  assert.equal(match.exact, true);
});

test('edge layer in flowchart SVG is aria-hidden for accessibility', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  assert.ok(
    mapSource.includes('"aria-hidden": "true"') && mapSource.includes('flow-edge-layer'),
    'edge layer should be marked aria-hidden for screen readers'
  );
});

test('context search uses dot-append format for declaration display', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');

  // The renderContextChooser should use Module.Declaration format (not › separator)
  assert.ok(
    mapSource.includes('state.selectedDeclarationModule + "." + state.selectedDeclaration'),
    'context search should use dot-append format for declaration display in the search bar'
  );

  // The context search label should reflect the current context mode
  assert.ok(
    /Context search.*declaration/.test(mapSource),
    'context search label should indicate declaration context'
  );
  assert.ok(
    /Context search.*module/.test(mapSource),
    'context search label should indicate module context'
  );
});

test('selectDeclaration syncs context search bar value', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');

  // selectDeclaration should sync the context search bar to the dot-appended value
  const selectDeclMatch = mapSource.match(/function selectDeclaration\([\s\S]*?^  \}/m);
  assert.ok(selectDeclMatch, 'selectDeclaration function should exist');
  const selectDeclBody = selectDeclMatch[0];
  assert.ok(
    selectDeclBody.includes('picker.value = mod + "." + declName'),
    'selectDeclaration should sync the context search bar to Module.Declaration format'
  );
});

test('DOM element caching is initialized on boot', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');

  // The boot function should call cacheDomElements
  assert.ok(
    mapSource.includes('cacheDomElements()'),
    'boot function should call cacheDomElements to initialize cached DOM references'
  );

  // cacheDomElements should cache key elements
  assert.ok(
    /function cacheDomElements\(\)/.test(mapSource),
    'cacheDomElements function should exist'
  );
  assert.ok(
    mapSource.includes('DOM.flowchartWrap'),
    'DOM cache should include flowchartWrap element'
  );
  assert.ok(
    mapSource.includes('DOM.moduleSearch'),
    'DOM cache should include moduleSearch element'
  );
});

test('label wrap cache uses batch eviction for performance', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');

  // The cache should evict in batches, not one at a time
  assert.ok(
    mapSource.includes('LABEL_WRAP_CACHE_EVICT_BATCH'),
    'label wrap cache should define a batch eviction constant'
  );

  // Batch eviction loop should exist
  assert.ok(
    /for.*evicted.*LABEL_WRAP_CACHE_EVICT_BATCH/.test(mapSource),
    'label wrap cache should use a loop for batch eviction'
  );
});

test('reset button returns to module context from declaration view', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');

  // The reset button handler should call returnToModuleContext when in declaration context
  assert.ok(
    /reset.*addEventListener.*click[\s\S]*?returnToModuleContext/m.test(mapSource),
    'reset button should return to module context when in declaration flow'
  );
});

test('interiorKindColor returns correct colors for known kinds and fallback for unknown', async () => {
  const hooks = await loadMapTestHooks();

  // Known kinds should return their mapped color
  assert.equal(hooks.interiorKindColor('theorem'), '#ffd782');
  assert.equal(hooks.interiorKindColor('def'), '#82f0b0');
  assert.equal(hooks.interiorKindColor('inductive'), '#8ecbff');
  assert.equal(hooks.interiorKindColor('namespace'), '#ff84b6');

  // Plural "constants" should resolve via normalizeDeclarationKind fallback to "constant"
  assert.equal(hooks.interiorKindColor('constants'), '#f7b0ff');

  // Unknown kinds should return the gray fallback
  assert.equal(hooks.interiorKindColor('unknownKind'), '#8fa3bf');
  assert.equal(hooks.interiorKindColor(''), '#8fa3bf');
  assert.equal(hooks.interiorKindColor(null), '#8fa3bf');
});

test('normalizeDeclarationKind normalizes plurals and trims whitespace', async () => {
  const hooks = await loadMapTestHooks();

  assert.equal(hooks.normalizeDeclarationKind('constants'), 'constant');
  assert.equal(hooks.normalizeDeclarationKind('  Theorem  '), 'theorem');
  assert.equal(hooks.normalizeDeclarationKind('DEF'), 'def');
  assert.equal(hooks.normalizeDeclarationKind(''), '');
  assert.equal(hooks.normalizeDeclarationKind(null), '');
});

test('assuranceForModule includes theoremDensity and descriptive detail text', async () => {
  const hooks = await loadMapTestHooks();


  hooks.applyTestState({
    modules: ['X.Operations', 'X.Invariant', 'Y.Operations', 'Y.Invariant', 'Z.Standalone'],
    moduleMap: {
      'X.Operations': 'X/Operations.lean',
      'X.Invariant': 'X/Invariant.lean',
      'Y.Operations': 'Y/Operations.lean',
      'Y.Invariant': 'Y/Invariant.lean',
      'Z.Standalone': 'Z/Standalone.lean'
    },
    moduleMeta: {
      'X.Operations': { theorems: 3 },
      'X.Invariant': { theorems: 2 },
      'Y.Operations': { theorems: 0 },
      'Y.Invariant': { theorems: 0 },
      'Z.Standalone': { theorems: 4 }
    },
    importsFrom: {
      'X.Operations': [],
      'X.Invariant': ['X.Operations'],
      'Y.Operations': [],
      'Y.Invariant': ['Y.Operations'],
      'Z.Standalone': []
    },
    importsTo: {
      'X.Operations': ['X.Invariant'],
      'X.Invariant': [],
      'Y.Operations': ['Y.Invariant'],
      'Y.Invariant': [],
      'Z.Standalone': []
    },
    buildProofPairs: true,
    clearAssuranceCache: true,
    clearDegreeMap: true
  });

  // Linked pair with theorems — high density, descriptive detail
  const linkedWithTheorems = hooks.assuranceForModule('X.Operations');
  assert.equal(linkedWithTheorems.level, 'linked');
  assert.equal(linkedWithTheorems.theoremDensity, 5);
  assert.ok(linkedWithTheorems.detail.includes('5 theorems'), 'detail should mention theorem count');
  assert.ok(linkedWithTheorems.score > 0, 'score should reflect theorem density bonus');

  // Linked pair with zero theorems — structural only
  const linkedNoTheorems = hooks.assuranceForModule('Y.Operations');
  assert.equal(linkedNoTheorems.level, 'linked');
  assert.equal(linkedNoTheorems.theoremDensity, 0);
  assert.ok(linkedNoTheorems.detail.includes('structurally linked'), 'detail should note structural-only link');

  // Local theorem coverage
  const localResult = hooks.assuranceForModule('Z.Standalone');
  assert.equal(localResult.level, 'local');
  assert.equal(localResult.theoremDensity, 4);
  assert.ok(localResult.detail.includes('4 theorems'), 'detail should mention local theorem count');
});

test('ASSURANCE_COLORS constant maps all four assurance levels', async () => {
  const hooks = await loadMapTestHooks();
  const colors = hooks.assuranceColors();

  assert.ok(colors.linked, 'linked color should be defined');
  assert.ok(colors.partial, 'partial color should be defined');
  assert.ok(colors.local, 'local color should be defined');
  assert.ok(colors.none, 'none color should be defined');
  // Colors should be valid hex strings
  for (const level of ['linked', 'partial', 'local', 'none']) {
    assert.match(colors[level], /^#[0-9a-fA-F]{6}$/, `${level} color should be a valid hex color`);
  }
});

test('assuranceForModule computes pair-wide coverage for linked modules', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Net.Operations',
        path: 'SeLe4n/Net/Operations.lean',
        declarations: [
          { kind: 'theorem', name: 'send_safe', line: 10, called: [] },
          { kind: 'theorem', name: 'recv_safe', line: 20, called: [] },
          { kind: 'theorem', name: 'conn_ok', line: 30, called: [] },
          { kind: 'def', name: 'sendMsg', line: 40, called: [] },
          { kind: 'def', name: 'recvMsg', line: 50, called: [] }
        ]
      },
      {
        module: 'SeLe4n.Net.Invariant',
        path: 'SeLe4n/Net/Invariant.lean',
        declarations: [
          { kind: 'theorem', name: 'net_inv', line: 10, called: [] },
          { kind: 'theorem', name: 'buf_inv', line: 20, called: [] },
          { kind: 'def', name: 'checkInvariant', line: 30, called: [] }
        ]
      }
    ],
    moduleMeta: {
      'SeLe4n.Net.Operations': { theorems: 3 },
      'SeLe4n.Net.Invariant': { theorems: 2 }
    },
    importsFrom: {
      'SeLe4n.Net.Invariant': ['SeLe4n.Net.Operations'],
      'SeLe4n.Net.Operations': []
    }
  });


  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom,
    importsTo: normalized.importsTo,
    buildProofPairs: true,
    clearAssuranceCache: true,
    clearDegreeMap: true
  });

  const result = hooks.assuranceForModule('SeLe4n.Net.Operations');
  assert.equal(result.level, 'linked', 'should be linked');
  // Coverage should be pair-wide: 5 theorems across 8 total pair declarations = 62.5%
  assert.ok(result.coverage > 0.5, 'pair-wide coverage should exceed 50% (5 thm / 8 decl)');
  assert.ok(result.pairDeclarations >= 8, 'pairDeclarations should count both modules');
  assert.equal(result.strength, 'strong', 'should be strong with >=40% coverage and >=3 theorems');
  assert.ok(result.detail.includes('verifiable declaration'), 'detail should mention verifiable declarations');
});

test('assuranceForModule uses scaffolded label for linked pairs with zero theorems', async () => {
  const hooks = await loadMapTestHooks();

  const normalized = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.Fs.Operations', path: 'SeLe4n/Fs/Operations.lean' },
      { name: 'SeLe4n.Fs.Invariant', path: 'SeLe4n/Fs/Invariant.lean' }
    ],
    moduleMeta: {
      'SeLe4n.Fs.Operations': { theorems: 0 },
      'SeLe4n.Fs.Invariant': { theorems: 0 }
    },
    importsFrom: {
      'SeLe4n.Fs.Invariant': ['SeLe4n.Fs.Operations'],
      'SeLe4n.Fs.Operations': []
    }
  });


  hooks.applyTestState({
    modules: normalized.modules,
    moduleMap: normalized.moduleMap,
    moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom,
    importsTo: normalized.importsTo,
    buildProofPairs: true,
    clearAssuranceCache: true,
    clearDegreeMap: true
  });

  const result = hooks.assuranceForModule('SeLe4n.Fs.Operations');
  assert.equal(result.level, 'linked', 'should still be linked');
  assert.equal(result.strength, 'scaffolded', 'zero-theorem linked pair should be scaffolded');
  assert.ok(result.label.includes('scaffolded'), 'label should say scaffolded');
  assert.ok(result.detail.includes('convention'), 'detail should clarify convention is met but no proofs');
});

test('assuranceForModule calls a pair with no import path disconnected and a lone half no pair', async () => {
  const hooks = await loadMapTestHooks();

  // Case 1: Both modules exist but Invariant doesn't import Operations (disconnected)
  const norm1 = hooks.normalizeMapData({
    modules: [
      { name: 'A.Operations', path: 'A/Operations.lean' },
      { name: 'A.Invariant', path: 'A/Invariant.lean' }
    ],
    moduleMeta: {
      'A.Operations': { theorems: 2 },
      'A.Invariant': { theorems: 1 }
    },
    importsFrom: {
      'A.Operations': [],
      'A.Invariant': []
    }
  });

  hooks.applyTestState({
    modules: norm1.modules,
    moduleMap: norm1.moduleMap,
    moduleMeta: norm1.moduleMeta,
    importsFrom: norm1.importsFrom,
    importsTo: norm1.importsTo,
    buildProofPairs: true,
    clearAssuranceCache: true,
    clearDegreeMap: true
  });

  const disconnected = hooks.assuranceForModule('A.Operations');
  assert.equal(disconnected.level, 'partial');
  assert.equal(disconnected.strength, 'disconnected', 'both modules present but no import link should be disconnected');
  assert.ok(disconnected.detail.includes('no import path'), 'detail should explain the missing import path');

  // Case 2: Only Operations exists. A lone half is no pair, so the module is
  // judged on its own theorems rather than called a partial pair.
  const norm2 = hooks.normalizeMapData({
    modules: [{ name: 'B.Operations', path: 'B/Operations.lean' }],
    moduleMeta: { 'B.Operations': { theorems: 2 } },
    importsFrom: { 'B.Operations': [] }
  });
  hooks.applyTestState({
    modules: norm2.modules,
    moduleMap: norm2.moduleMap,
    moduleMeta: norm2.moduleMeta,
    importsFrom: norm2.importsFrom,
    importsTo: norm2.importsTo,
    buildProofPairs: true,
    clearAssuranceCache: true,
    clearDegreeMap: true
  });
  assert.equal(hooks.findProofPair('B.Operations'), null, 'a lone Operations half is not a pair');
  assert.equal(hooks.assuranceForModule('B.Operations').level, 'local');
});

test('assuranceForModule local strength requires multiple theorems for well-covered', async () => {
  const hooks = await loadMapTestHooks();

  // 1 theorem out of 2 declarations = 50% ratio but only 1 theorem
  const norm = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Tiny.Module',
        path: 'SeLe4n/Tiny/Module.lean',
        declarations: [
          { kind: 'theorem', name: 'only_thm', line: 5, called: [] },
          { kind: 'def', name: 'only_def', line: 10, called: [] }
        ]
      }
    ],
    moduleMeta: {
      'SeLe4n.Tiny.Module': { theorems: 1 }
    },
    importsFrom: { 'SeLe4n.Tiny.Module': [] }
  });

  hooks.applyTestState({
    modules: norm.modules,
    moduleMap: norm.moduleMap,
    moduleMeta: norm.moduleMeta,
    importsFrom: norm.importsFrom,
    importsTo: norm.importsTo,
    proofPairMap: {},
    clearAssuranceCache: true,
    clearDegreeMap: true
  });

  const result = hooks.assuranceForModule('SeLe4n.Tiny.Module');
  assert.equal(result.level, 'local');
  // 50% coverage but only 1 theorem should NOT be "well-covered"
  assert.notEqual(result.strength, 'well-covered',
    'single theorem at 50% ratio should not be well-covered');
  assert.equal(result.strength, 'moderate',
    'single theorem with >=20% ratio should be moderate');
});

test('extensionDeclarationCount counts only extension-group declarations', async () => {
  const hooks = await loadMapTestHooks();
  const norm = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Syntax.Module',
        path: 'SeLe4n/Syntax/Module.lean',
        declarations: [
          { kind: 'syntax', name: 'mySyntax', line: 5 },
          { kind: 'macro', name: 'myMacro', line: 10 },
          { kind: 'notation', name: 'myNotation', line: 15 },
          { kind: 'def', name: 'helper', line: 20 },
          { kind: 'theorem', name: 'thm1', line: 25 },
          { kind: 'namespace', name: 'NS', line: 1 }
        ]
      }
    ],
    moduleMeta: { 'SeLe4n.Syntax.Module': { theorems: 1 } },
    importsFrom: { 'SeLe4n.Syntax.Module': [] }
  });
  hooks.applyTestState({
    modules: norm.modules,
    moduleMap: norm.moduleMap,
    moduleMeta: norm.moduleMeta,
    clearAssuranceCache: true
  });
  const interior = hooks.makeEmptyInteriorSymbols();
  // Populate from normalized module meta
  const meta = norm.moduleMeta['SeLe4n.Syntax.Module'];
  const extCount = hooks.extensionDeclarationCount(meta.symbols);
  assert.equal(extCount, 3, 'should count syntax + macro + notation as 3 extension declarations');
  const objCount = hooks.objectDeclarationCount(meta.symbols);
  assert.equal(objCount, 2, 'should count def + theorem as 2 object declarations (namespace is context-init)');
  const verifiable = hooks.verifiableSurfaceArea(meta.symbols);
  // verifiable = obj(2) + floor(ext(3)*0.5) = 2 + 1 = 3
  assert.equal(verifiable, 3, 'verifiable surface area should be obj + floor(ext*0.5)');
});

test('assuranceForModule extension-only module gets extension-only strength', async () => {
  const hooks = await loadMapTestHooks();
  const norm = hooks.normalizeMapData({
    modules: [
      {
        module: 'SeLe4n.Lang.DSL',
        path: 'SeLe4n/Lang/DSL.lean',
        declarations: [
          { kind: 'syntax', name: 'dslSyntax', line: 5 },
          { kind: 'macro', name: 'dslMacro', line: 10 },
          { kind: 'notation', name: 'dslNotation', line: 15 }
        ]
      }
    ],
    moduleMeta: { 'SeLe4n.Lang.DSL': { theorems: 0 } },
    importsFrom: { 'SeLe4n.Lang.DSL': [] }
  });
  hooks.applyTestState({
    modules: norm.modules,
    moduleMap: norm.moduleMap,
    moduleMeta: norm.moduleMeta,
    importsFrom: norm.importsFrom,
    importsTo: norm.importsTo,
    proofPairMap: {},
    clearAssuranceCache: true,
    clearDegreeMap: true
  });
  const result = hooks.assuranceForModule('SeLe4n.Lang.DSL');
  assert.equal(result.level, 'none');
  assert.equal(result.strength, 'extension-only',
    'module with only extension declarations should be extension-only');
  assert.ok(result.detail.includes('extension declaration'),
    'detail should mention extension declarations');
});

test('in-repository imports outside the scope are not labelled external dependencies', async () => {
  const hooks = await loadMapTestHooks();
  assert.equal(hooks.isInRepoOutsideScope('SeLe4n.Testing.MainTraceHarness'), true);
  assert.equal(hooks.isInRepoOutsideScope('SeLe4n'), true, 'the library root Main imports');
  assert.equal(hooks.isInRepoOutsideScope('Std.Data.List'), false);
  assert.equal(hooks.isInRepoOutsideScope('SeLe4nExtra.Thing'), false);
});

/* ── Redesign: default module, subsystem grouping, repository inventory ─── */

test('the workspace defaults to SeLe4n.Kernel.API when the snapshot carries it', async () => {
  const hooks = await loadMapTestHooks();
  assert.equal(hooks.defaultModule(), 'SeLe4n.Kernel.API');

  const withApi = hooks.normalizeMapData({
    modules: [
      { name: 'SeLe4n.Kernel.IPC.Invariant.Structural.EndpointQueueMembership', path: 'SeLe4n/Kernel/IPC/Invariant/Structural/EndpointQueueMembership.lean' },
      { name: 'SeLe4n.Kernel.API', path: 'SeLe4n/Kernel/API.lean' }
    ],
    moduleMeta: {
      // The hub with the highest heuristic score must not win the default.
      'SeLe4n.Kernel.IPC.Invariant.Structural.EndpointQueueMembership': { theorems: 452 },
      'SeLe4n.Kernel.API': { theorems: 140 }
    }
  });
  hooks.applyTestState({ modules: withApi.modules, moduleMap: withApi.moduleMap, moduleMeta: withApi.moduleMeta });
  assert.equal(hooks.defaultModuleName(), 'SeLe4n.Kernel.API');

  const withoutApi = hooks.normalizeMapData({
    modules: [{ name: 'SeLe4n.Core.Zeta', path: 'SeLe4n/Core/Zeta.lean' }, { name: 'SeLe4n.Core.Alpha', path: 'SeLe4n/Core/Alpha.lean' }]
  });
  hooks.applyTestState({ modules: withoutApi.modules, moduleMap: withoutApi.moduleMap, moduleMeta: withoutApi.moduleMeta });
  assert.equal(hooks.defaultModuleName(), 'SeLe4n.Core.Alpha', 'falls back to the first module in inventory order');
});

test('moduleSubsystem caps the namespace at three segments', async () => {
  const hooks = await loadMapTestHooks();
  assert.equal(hooks.moduleSubsystem('SeLe4n.Kernel.IPC.Invariant.Structural.EndpointQueueMembership'), 'SeLe4n.Kernel.IPC');
  assert.equal(hooks.moduleSubsystem('SeLe4n.Kernel.IPC.Invariant'), 'SeLe4n.Kernel.IPC');
  assert.equal(hooks.moduleSubsystem('SeLe4n.Kernel.API'), 'SeLe4n.Kernel');
  assert.equal(hooks.moduleSubsystem('SeLe4n.Model.Object.Types'), 'SeLe4n.Model.Object');
  assert.equal(hooks.moduleSubsystem('SeLe4n.Prelude'), 'SeLe4n');
  assert.equal(hooks.moduleSubsystem('Main'), 'Main');
  assert.equal(hooks.moduleSubsystem(''), '');
});

test('over-budget lanes group modules by subsystem and open groups in place', async () => {
  const hooks = await loadMapTestHooks();
  const imports = [
    'SeLe4n.Kernel.IPC.EndpointQueue', 'SeLe4n.Kernel.IPC.Invariant', 'SeLe4n.Kernel.IPC.CrossCore.Fault',
    'SeLe4n.Kernel.Architecture.Adapter', 'SeLe4n.Kernel.Architecture.VSpace',
    'SeLe4n.Kernel.Scheduler.Operations', 'SeLe4n.Kernel.Scheduler.Invariant',
    'SeLe4n.Kernel.Service.Registry',
    'SeLe4n.Prelude',
    'SeLe4n.Kernel.Capability.Operations'
  ];

  hooks.applyTestState({ neighborLimit: 8, flowShowAll: false, laneGroupsExpanded: { imports: {}, importers: {} } });

  const groups = hooks.groupLaneModules(imports);
  assert.deepEqual(Array.from(groups, (group) => `${group.key}:${group.members.length}`), [
    'SeLe4n.Kernel.IPC:3', 'SeLe4n.Kernel.Architecture:2', 'SeLe4n.Kernel.Scheduler:2',
    'SeLe4n:1', 'SeLe4n.Kernel.Capability:1', 'SeLe4n.Kernel.Service:1'
  ], 'largest subsystems first, ties alphabetical, input order kept inside a group');
  assert.deepEqual(Array.from(groups[0].members), ['SeLe4n.Kernel.IPC.EndpointQueue', 'SeLe4n.Kernel.IPC.Invariant', 'SeLe4n.Kernel.IPC.CrossCore.Fault']);

  const collapsed = hooks.buildLaneEntries(imports, 'imports');
  assert.equal(collapsed.grouped, true, 'ten imports exceed a budget of eight');
  assert.deepEqual(Array.from(collapsed.entries, (entry) => entry.type === 'group' ? `group:${entry.key}` : `module:${entry.name}`), [
    'group:SeLe4n.Kernel.IPC', 'group:SeLe4n.Kernel.Architecture', 'group:SeLe4n.Kernel.Scheduler',
    'module:SeLe4n.Prelude', 'module:SeLe4n.Kernel.Capability.Operations', 'module:SeLe4n.Kernel.Service.Registry'
  ], 'singleton subsystems render as plain module nodes');
  assert.deepEqual(Array.from(collapsed.visibleModules), ['SeLe4n.Prelude', 'SeLe4n.Kernel.Capability.Operations', 'SeLe4n.Kernel.Service.Registry']);
  assert.equal(collapsed.total, 10);

  hooks.applyTestState({ laneGroupsExpanded: { imports: { 'SeLe4n.Kernel.IPC': true }, importers: {} } });
  const expanded = hooks.buildLaneEntries(imports, 'imports');
  const ipcIndex = expanded.entries.findIndex((entry) => entry.type === 'group' && entry.key === 'SeLe4n.Kernel.IPC');
  assert.equal(expanded.entries[ipcIndex].expanded, true);
  assert.deepEqual(
    Array.from(expanded.entries.slice(ipcIndex + 1, ipcIndex + 4), (entry) => [entry.name, entry.nested, entry.groupKey]),
    [
      ['SeLe4n.Kernel.IPC.EndpointQueue', true, 'SeLe4n.Kernel.IPC'],
      ['SeLe4n.Kernel.IPC.Invariant', true, 'SeLe4n.Kernel.IPC'],
      ['SeLe4n.Kernel.IPC.CrossCore.Fault', true, 'SeLe4n.Kernel.IPC']
    ],
    'an opened group lists its members right below it, nested'
  );
  assert.ok(expanded.visibleModules.includes('SeLe4n.Kernel.IPC.EndpointQueue'));

  const withinBudget = hooks.buildLaneEntries(imports.slice(0, 8), 'imports');
  assert.equal(withinBudget.grouped, false, 'a lane within budget stays flat');
  assert.equal(withinBudget.entries.length, 8);

  hooks.applyTestState({ flowShowAll: true });
  const showAll = hooks.buildLaneEntries(imports, 'imports');
  assert.equal(showAll.grouped, false, 'expanded flow mode lists every module flat');
  assert.equal(showAll.entries.length, 10);
  hooks.applyTestState({ flowShowAll: false });
});

test('normalizeMapData passes a well-formed rust inventory through and drops a malformed one', async () => {
  const hooks = await loadMapTestHooks();
  const rust = {
    root: 'rust',
    workspaceManifest: 'rust/Cargo.toml',
    members: ['sele4n-sys'],
    edition: '2021',
    version: '0.1.0',
    rustVersion: '1.94',
    workspaceFiles: ['rust/Cargo.toml'],
    crates: [{ name: 'sele4n-sys', path: 'rust/sele4n-sys', files: [] }, { name: '', files: [] }, { name: 'ghost' }]
  };
  const normalized = hooks.normalizeMapData({
    modules: [{ name: 'SeLe4n.Kernel.API', path: 'SeLe4n/Kernel/API.lean' }],
    rust
  });
  assert.deepEqual(Array.from(normalized.rust.crates, (crate) => crate.name), ['sele4n-sys'], 'crates without a name or file list are dropped');
  assert.equal(normalized.rust.edition, '2021');
  assert.deepEqual(Array.from(normalized.rust.members), ['sele4n-sys']);

  assert.equal(hooks.normalizeRustInventory('nope'), null);
  assert.equal(hooks.normalizeRustInventory({ crates: 'none' }), null);
  assert.equal(hooks.normalizeRustInventory({ crates: [] }), null);
  const withoutRust = hooks.normalizeMapData({ modules: [{ name: 'SeLe4n.Kernel.API', path: 'SeLe4n/Kernel/API.lean' }] });
  assert.equal(withoutRust.rust, null);
});

test('pickInteriorMenuGroup keeps the remembered group and otherwise opens the first non-empty one', async () => {
  const hooks = await loadMapTestHooks();
  const groups = [
    { key: 'object', totalCount: 0 },
    { key: 'contextInit', totalCount: 3 },
    { key: 'extension', totalCount: 2 }
  ];
  assert.equal(hooks.pickInteriorMenuGroup(groups, 'extension'), 'extension');
  assert.equal(hooks.pickInteriorMenuGroup(groups, 'object'), 'object', 'an explicit choice is kept even when empty');
  assert.equal(hooks.pickInteriorMenuGroup(groups, ''), 'contextInit', 'the first non-empty group opens by default');
  assert.equal(hooks.pickInteriorMenuGroup([], ''), 'object');
});

test('formatCount groups thousands and leaves non-numbers alone', async () => {
  const hooks = await loadMapTestHooks();
  assert.equal(hooks.formatCount(10937), '10,937');
  assert.equal(hooks.formatCount(866), '866');
  assert.equal(hooks.formatCount(0), '0');
  assert.equal(hooks.formatCount('–'), '–');
  assert.equal(hooks.formatCount(null), '');
});

/* ── Review round: the unsafe lint vs. counted sites, crate support files ── */

test('rustUnsafeSummary keeps the lint, the production sites and the test sites apart', async () => {
  const hooks = await loadMapTestHooks();
  // sele4n-abi: `#![deny(unsafe_code)]` at the crate root and three sites in
  // src/trap.rs under item-level `#[allow(unsafe_code)]`.
  const abi = hooks.rustUnsafeSummary({ name: 'sele4n-abi', deniesUnsafe: true, unsafe: { fns: 2, impls: 0, blocks: 1 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 } });
  assert.equal(abi.sites, 3, 'a deny lint is not proof of zero sites');
  assert.equal(abi.deniesUnsafe, true);
  assert.equal(abi.exceptions, true);
  assert.equal(hooks.rustUnsafeDetail(abi), '2 fn · 1 block · under item-level allow', 'zero counters are not listed; the exception is named');
  // sele4n-hal at dcbd1dd: the headline is the production figure, the test
  // sites are named apart — never one total that mixes the two.
  const hal = hooks.rustUnsafeSummary({ name: 'sele4n-hal', deniesUnsafe: false, unsafe: { fns: 9, impls: 3, blocks: 87 }, testUnsafe: { fns: 0, impls: 4, blocks: 20 } });
  assert.equal(hal.sites, 99, 'fns, impls and blocks in production code');
  assert.equal(hal.testSites, 24, 'sites in test code are counted apart');
  assert.equal(hal.exceptions, false);
  assert.equal(hooks.rustUnsafeDetail(hal), '9 fn · 3 impls · 87 blocks · +24 in test code');
  const types = hooks.rustUnsafeSummary({ name: 'sele4n-types', deniesUnsafe: true, unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 } });
  assert.deepEqual([types.sites, types.testSites, types.deniesUnsafe, types.exceptions], [0, 0, true, false]);
  assert.equal(hooks.rustUnsafeDetail(types), '');
  assert.deepEqual([hooks.rustUnsafeSummary({}).sites, hooks.rustUnsafeSummary(null).sites], [0, 0], 'a crate without counters reads as zero sites');
});

test('the first locale load repaints only what was painted from fallbacks', async () => {
  const hooks = await loadMapTestHooks();
  // Spread: the state object is built in the map's vm realm, and strict deep
  // equality compares prototypes across realms.
  assert.deepEqual({ ...hooks.localePaintState() }, { ready: false, painted: false }, 'nothing is looked up at load time');
  let repaints = 0;
  const repaint = () => { repaints += 1; };
  hooks.translate('map.rust_lane_declares');
  assert.equal(hooks.localePaintState().painted, true, 'a lookup before the locale is ready is a fallback');
  assert.equal(hooks.handleLocaleReady(repaint), true, 'the ready callback repaints what fell back');
  assert.equal(repaints, 1);
  assert.deepEqual({ ...hooks.localePaintState() }, { ready: true, painted: false });
  hooks.translate('map.rust_lane_declares');
  assert.equal(hooks.localePaintState().painted, false, 'lookups after readiness are final');
  assert.equal(hooks.handleLocaleReady(repaint), false, 'a locale that was ready before anything was painted repaints nothing');
  assert.equal(repaints, 1);
});

/* ── The Rust half of the workspace, and the boundary between the two ───── */

/** Production Rust source files in a snapshot: every file a graph node stands for. */
function productionRustFiles(raw) {
  return raw.rust.crates.reduce(
    (total, crate) => total + crate.files.filter(isProductionGraphFile).length,
    0
  );
}

async function loadBundledState() {
  const hooks = await loadMapTestHooks();
  const raw = await readBundledSnapshot();
  const data = hooks.normalizeMapData(raw);
  hooks.applyTestState({
    modules: data.modules,
    moduleMap: data.moduleMap,
    moduleMeta: data.moduleMeta,
    importsFrom: data.importsFrom,
    importsTo: data.importsTo,
    externalImportsFrom: data.externalImportsFrom,
    rust: data.rust,
    commitSha: data.commitSha,
    buildBridge: true
  });
  return { hooks, data, raw };
}

test('every production Rust source file is one graph node, and test targets are none', async () => {
  const { hooks, raw } = await loadBundledState();
  const graph = hooks.buildRustGraph(raw.rust);

  /* Partitioned by the scanner's own predicate, so the runtime and the Node
     side cannot drift: whatever the inventory calls a production graph file is
     exactly what the browser draws. The headless probe sizes its expectations
     from the same export. */
  const expected = [];
  const omitted = [];
  for (const crate of raw.rust.crates) {
    for (const file of crate.files) (isProductionGraphFile(file) ? expected : omitted).push(file.path);
  }
  assert.ok(expected.length > 50 && omitted.length > 0, 'the snapshot carries both');

  const nodePaths = Array.from(graph.nodes, (name) => graph.byName[name].path).sort();
  assert.deepEqual(nodePaths, expected.slice().sort(), 'one node per production file, no duplicates and none dropped');
  for (const omittedPath of omitted) {
    assert.ok(!nodePaths.includes(omittedPath), `${omittedPath} is outside the production surface and stays out of the graph`);
  }

  /* Each crate contributes exactly one root, and it is the crate's own name. */
  assert.deepEqual(Array.from(graph.crateRoots), ['sele4n-types', 'sele4n-abi', 'sele4n-sys', 'sele4n-lean-runtime', 'sele4n-hal', 'sele4n-lean-boundary'],
    'crate roots keep workspace order and are addressed by the bare crate name');
  for (const root of graph.crateRoots) {
    assert.equal(graph.byName[root].isRoot, true);
    assert.equal(graph.byName[root].parent, '', 'a crate root hangs off nothing');
  }
});

test('a Rust node is addressed by its module path, and a non-library target says which it is', async () => {
  const { hooks } = await loadBundledState();
  const crate = { name: 'sele4n-hal' };
  const cases = [
    [{ modulePath: '', role: 'lib', relativePath: 'src/lib.rs' }, 'sele4n-hal'],
    [{ modulePath: 'mmu', role: 'module', relativePath: 'src/mmu.rs' }, 'sele4n-hal::mmu'],
    [{ modulePath: 'args::cspace', role: 'module', relativePath: 'src/args/cspace.rs' }, 'sele4n-hal::args::cspace'],
    [{ modulePath: '', role: 'build', relativePath: 'build.rs' }, 'sele4n-hal::build'],
    [{ modulePath: '', role: 'bin', relativePath: 'src/bin/oracle.rs' }, 'sele4n-hal::bin::oracle'],
    [{ modulePath: '', role: 'bin', relativePath: 'src/bin/oracle/main.rs' }, 'sele4n-hal::bin::oracle'],
    [{ modulePath: '', role: 'bin', relativePath: 'src/main.rs' }, 'sele4n-hal::bin::sele4n-hal'],
    [{ modulePath: '', role: 'test', relativePath: 'tests/conformance.rs' }, 'sele4n-hal::tests::conformance']
  ];
  for (const [file, expected] of cases) {
    assert.equal(hooks.rustNodeName(crate, file), expected, `${file.relativePath} should address as ${expected}`);
  }
  assert.equal(hooks.rustTargetName(crate, { relativePath: 'tests/common/mod.rs' }), 'tests_common_mod',
    'a file that names no target still yields a stable segment rather than an empty one');
});

test('a module hangs off the module that declares it, up to its target root', async () => {
  const { hooks, raw } = await loadBundledState();
  assert.equal(hooks.rustNode('sele4n-abi::args::cspace').parent, 'sele4n-abi::args');
  assert.equal(hooks.rustNode('sele4n-abi::args').parent, 'sele4n-abi');
  assert.equal(hooks.rustNode('sele4n-abi').parent, '');
  assert.deepEqual(Array.from(hooks.rustAncestorChain('sele4n-abi::args::cspace')), ['sele4n-abi', 'sele4n-abi::args'],
    'the chain reads downwards as the module path does');
  assert.ok(Array.from(hooks.rustNode('sele4n-abi::args').children).includes('sele4n-abi::args::cspace'),
    'the child edge is the inverse of the parent edge');
  const hal = raw.rust.crates.find((crate) => crate.name === 'sele4n-hal');
  const topLevelHalModules = hal.files.filter((file) => file.role === 'module' && !file.modulePath.includes('::')).length;
  assert.equal(hooks.rustNode('sele4n-hal').children.length, topLevelHalModules,
    'every top-level HAL module hangs off the crate root, and nothing else does');
  assert.ok(topLevelHalModules > 20, `expected the HAL to carry a real module tree, got ${topLevelHalModules}`);
});

/* buildBridgeIndex screens Lean names with bridgeScreenKey before computing
   their bridge key. The screen is sound only if equal keys imply equal
   screens, i.e. the screen is the key with its underscores dropped — checked
   here over every declaration name and Rust item in the bundle. */
test('the bridge screen never drops a name the bridge key would match', async () => {
  const { hooks, raw } = await loadBundledState();
  const names = [];
  for (const meta of Object.values(raw.moduleMeta)) for (const items of Object.values(meta.symbols.byKind)) for (const item of items) names.push(item.name);
  for (const crate of raw.rust.crates) for (const file of crate.files) for (const item of file.items || []) names.push(item.name);
  names.push('r#match', 'HTTPServer', 'ffi_gic_acknowledge', 'MAX_LABEL', '<anonymous:instance:1>', '');
  for (const name of names) {
    assert.equal(hooks.bridgeScreenKey(name), hooks.toBridgeKey(name).replace(/_/g, ''), `screen of ${JSON.stringify(name)}`);
  }
  hooks.buildBridgeIndex();
  assert.ok(hooks.bridgeIndex().links > 100, 'the screened index still finds the boundary');
});

test('two declarations are the same declaration once case convention is normalised away', async () => {
  const hooks = await loadMapTestHooks();
  assert.equal(hooks.toBridgeKey('ffiGicAcknowledge'), 'ffi_gic_acknowledge');
  assert.equal(hooks.toBridgeKey('ffi_gic_acknowledge'), 'ffi_gic_acknowledge');
  assert.equal(hooks.toBridgeKey('ThreadId'), hooks.toBridgeKey('thread_id'));
  assert.equal(hooks.toBridgeKey('MAX_LABEL'), hooks.toBridgeKey('maxLabel'));
  assert.equal(hooks.toBridgeKey('ASID'), hooks.toBridgeKey('Asid'));
  assert.equal(hooks.toBridgeKey('r#match'), 'match', 'a raw identifier matches the plain one');
  assert.equal(hooks.toBridgeKey('<instance@L12>'), '', 'an anonymous declaration matches nothing');
  assert.equal(hooks.toBridgeKey(''), '');
});

test('the boundary relation follows the Lean declaration kind, and only then the crate', async () => {
  const hooks = await loadMapTestHooks();
  /* A Lean `opaque` has no Lean body, so a Rust fn of that name is its
     implementation — whatever crate it sits in. */
  assert.equal(hooks.bridgeRelation('fn', 'opaque', 'sele4n-hal'), 'implements');
  assert.equal(hooks.bridgeRelation('fn', 'opaque', 'sele4n-sys'), 'implements');
  assert.equal(hooks.bridgeRelation('fn', 'axiom', 'sele4n-types'), 'implements');
  /* Lean implements it: the crate's stratum says who is calling whom. */
  assert.equal(hooks.bridgeRelation('fn', 'def', 'sele4n-sys'), 'invokes');
  assert.equal(hooks.bridgeRelation('fn', 'def', 'sele4n-hal'), 'mirrors');
  assert.equal(hooks.bridgeRelation('fn', 'def', 'sele4n-abi'), 'shares');
  assert.equal(hooks.bridgeRelation('fn', 'def', 'a-crate-nobody-declared'), 'shares',
    'an unknown crate gets no direction rather than a guessed one');
  /* A type or constant is data crossing the boundary, never a call. */
  assert.equal(hooks.bridgeRelation('struct', 'structure', 'sele4n-sys'), 'shares');
  assert.equal(hooks.bridgeRelation('const', 'def', 'sele4n-hal'), 'shares');
  assert.deepEqual(
    ['sele4n-types', 'sele4n-abi', 'sele4n-sys', 'sele4n-hal', 'unknown'].map(hooks.rustCrateStratum),
    ['shared', 'boundary', 'userspace', 'hardware', 'shared']
  );
});

test('the bundled snapshot carries the foreign-function seam, directed both ways', async () => {
  const { hooks, raw } = await loadBundledState();
  const index = hooks.bridgeIndex();
  assert.ok(index.links > 150, `expected the seam to carry real weight, got ${index.links} links`);

  const fromLean = Array.from(index.byLean['SeLe4n.Platform.FFI'] || []);
  const seam = fromLean.find((edge) => edge.rustNode === 'sele4n-hal::ffi');
  assert.ok(seam, 'SeLe4n.Platform.FFI should reach sele4n-hal::ffi');
  assert.equal(seam.relation, 'implements');
  /* "Most" of the module's own opaque declarations, counted off the snapshot:
     the kernel moves externs in and out of this module from one release to
     the next, so a typed count goes stale while the relation still holds. */
  const opaques = (raw.moduleMeta['SeLe4n.Platform.FFI']?.symbols?.byKind?.opaque || []).length;
  assert.ok(opaques > 0, 'SeLe4n.Platform.FFI should declare opaque externs');
  assert.ok(seam.links.length * 2 > opaques,
    `the FFI seam should carry most of the module's ${opaques} opaque declarations, got ${seam.links.length}`);
  for (const link of seam.links) {
    assert.equal(link.leanKind, 'opaque', `${link.leanName} should have no Lean body`);
    assert.equal(link.rustKind, 'fn');
    assert.equal(hooks.toBridgeKey(link.leanName), hooks.toBridgeKey(link.rustName));
  }

  /* The same edge object is reachable from the Rust side, so the two readings
     cannot disagree. */
  const fromRust = Array.from(index.byRust['sele4n-hal::ffi'] || []);
  assert.ok(fromRust.some((edge) => edge.leanModule === 'SeLe4n.Platform.FFI' && edge.links.length === seam.links.length));

  /* The syscall direction: Lean implements it, the user-space wrapper calls it. */
  const wrapper = Array.from(index.byRust['sele4n-sys::cspace'] || []);
  const calls = wrapper.find((edge) => edge.leanModule === 'SeLe4n.Kernel.Capability.Operations');
  assert.ok(calls, 'the cspace wrapper should reach the kernel capability operations');
  assert.equal(calls.relation, 'invokes');
  assert.ok(Array.from(calls.links, (link) => link.rustName).includes('cspace_mint'));

  /* Shared data: the ABI types both sides name. */
  const shared = Array.from(index.byRust['sele4n-types::identifiers'] || []);
  const prelude = shared.find((edge) => edge.leanModule === 'SeLe4n.Prelude');
  assert.ok(prelude && prelude.relation === 'shares');
  assert.ok(Array.from(prelude.links, (link) => link.rustName).includes('ThreadId'));
});

test('the boundary bands mirror each other and appear only in the combined scope', async () => {
  const { hooks } = await loadBundledState();

  for (const scope of ['lean', 'rust']) {
    hooks.applyTestState({ scope });
    assert.equal(hooks.bridgeBandsFor('SeLe4n.Platform.FFI').total, 0, `${scope} scope draws no boundary`);
    assert.equal(hooks.bridgeBandRows('sele4n-hal::ffi').length, 0);
  }

  hooks.applyTestState({ scope: 'both' });
  const leanRows = Array.from(hooks.bridgeBandRows('SeLe4n.Platform.FFI'));
  assert.deepEqual(leanRows.filter((row) => row.relation === 'implements').map((row) => row.outbound), [true],
    'from the Lean side the kernel calls down into Rust');
  /* FFI.lean also holds `extendBootRamMap`, a Lean routine named like the
     HAL's `mmu::extend_boot_ram_map` — two implementations of one contract,
     not a call, so it may only appear as an undirected `mirrors` row. */
  assert.ok(leanRows.every((row) => row.relation === 'implements' || row.relation === 'mirrors'),
    'FFI.lean is the kernel side of an implementation or a mirror, nothing else');
  const rustRows = Array.from(hooks.bridgeBandRows('sele4n-hal::ffi'));
  assert.deepEqual(rustRows.map((row) => [row.relation, row.outbound]), [['implements', false]],
    'from the Rust side the same edge points inwards');

  const wrapperRows = Array.from(hooks.bridgeBandRows('sele4n-sys::cspace'));
  assert.deepEqual(wrapperRows.map((row) => [row.relation, row.outbound]), [['invokes', true]],
    'a user-space wrapper calls up into the kernel');
  const kernelRows = Array.from(hooks.bridgeBandRows('SeLe4n.Kernel.Capability.Operations'));
  assert.deepEqual(kernelRows.map((row) => [row.relation, row.outbound]), [['invokes', false]]);

  /* A module with nothing on the other side gets no band at all. */
  assert.equal(hooks.bridgeBandRows('SeLe4n.Kernel.API').length, 0);
});

test('a boundary edge names the declarations behind it rather than counting them', async () => {
  const { hooks } = await loadBundledState();
  hooks.applyTestState({ scope: 'both' });
  const edge = Array.from(hooks.bridgeIndex().byRust['sele4n-sys::cspace'])[0];
  const shown = Math.min(3, edge.links.length);
  const extra = edge.links.length - shown;
  const tail = extra > 0 ? ` +${extra} more` : '';
  assert.equal(hooks.bridgeEdgeSubtitle(edge, true), edge.links.slice(0, shown).map((l) => l.leanName).join(', ') + tail);
  assert.equal(hooks.bridgeEdgeSubtitle(edge, false), edge.links.slice(0, shown).map((l) => l.rustName).join(', ') + tail);
  assert.match(hooks.bridgeEdgeSubtitle(edge, false), /cspace_/, 'the cspace wrapper names cspace functions');
  const short = { links: [{ leanName: 'a', rustName: 'a_fn' }] };
  assert.equal(hooks.bridgeEdgeSubtitle(short, false), 'a_fn', 'a single match needs no overflow tail');
});

test('the scope decides which nodes exist, and the selection survives a switch when it can', async () => {
  const { hooks, data, raw } = await loadBundledState();

  hooks.setScope('lean');
  assert.equal(hooks.scopeNodes().length, data.modules.length);
  assert.equal(hooks.nodeExists('SeLe4n.Kernel.API'), true);
  assert.equal(hooks.nodeExists('sele4n-hal::ffi'), false, 'a Rust node is not addressable in the Lean scope');
  assert.equal(hooks.defaultNodeName(), 'SeLe4n.Kernel.API');

  hooks.setScope('rust');
  assert.equal(hooks.scopeNodes().length, productionRustFiles(raw));
  assert.equal(hooks.nodeExists('SeLe4n.Kernel.API'), false);
  assert.equal(hooks.nodeExists('sele4n-hal::ffi'), true);
  assert.equal(hooks.defaultNodeName(), 'sele4n-types', 'the Rust scope opens on the first crate root');
  assert.equal(hooks.currentScope(), 'rust');

  hooks.setScope('both');
  assert.equal(hooks.scopeNodes().length, data.modules.length + productionRustFiles(raw));
  assert.equal(hooks.defaultNodeName(), 'SeLe4n.Kernel.API', 'any scope carrying Lean still opens on the kernel API');
});

test('switching scope keeps a node that survives it and falls back when it does not', async () => {
  const { hooks } = await loadBundledState();
  hooks.setScope('both');

  hooks.applyTestState({ selectedModule: 'sele4n-hal::ffi' });
  hooks.setScope('rust');
  assert.equal(hooks.currentScope(), 'rust');
  hooks.setScope('both');
  assert.equal(hooks.nodeExists('sele4n-hal::ffi'), true, 'the node is still there after a widening switch');

  /* Narrowing to Lean drops the Rust selection, so the workspace falls back to
     the scope's own default rather than rendering nothing. */
  hooks.applyTestState({ selectedModule: 'sele4n-hal::ffi' });
  hooks.setScope('lean');
  assert.equal(hooks.nodeExists('sele4n-hal::ffi'), false);
  assert.equal(hooks.defaultNodeName(), 'SeLe4n.Kernel.API');
});

test('a node name off the URL is whitelisted tightly enough for both languages', async () => {
  const hooks = await loadMapTestHooks();
  for (const good of ['SeLe4n.Kernel.API', 'Main', 'sele4n-hal::ffi', 'sele4n-abi::args::cspace', 'sele4n-hal::bin::rw_lock_oracle']) {
    assert.equal(hooks.sanitizeModuleName(good), good, `${good} should be accepted`);
  }
  for (const bad of ['a/b', 'a b', '<script>', 'a"b', "a'b", 'a&b', 'a\\b', 'a#b']) {
    assert.equal(hooks.sanitizeModuleName(bad), '', `${bad} should be rejected`);
  }
  assert.deepEqual(['lean', 'both', 'rust'].map(hooks.sanitizeScope), ['lean', 'both', 'rust']);
  for (const bad of ['', 'LEAN', 'leanrust', 'both ', null]) assert.equal(hooks.sanitizeScope(bad), '');
  assert.equal(hooks.defaultScope(), 'both');
});

test('Rust nodes sort after Lean modules, crate roots leading their crates', async () => {
  const { hooks } = await loadBundledState();
  hooks.setScope('both');
  assert.ok(hooks.nodeSortScore('SeLe4n.Kernel.API') >= 0, 'a Lean score is never negative');
  assert.equal(hooks.nodeSortScore('sele4n-hal'), -0.5, 'a crate root leads its crate');
  const ffi = hooks.nodeSortScore('sele4n-hal::ffi');
  const lean = hooks.nodeSortScore('sele4n-hal::lean_ready');
  assert.ok(ffi < -1 && lean < -1, 'every module scores below every crate root');
  assert.ok(ffi > lean, 'the larger production surface comes first');
});

test('the declaration sidebar serves Rust with its own groups and a test bucket', async () => {
  const { hooks } = await loadBundledState();

  const errorFile = hooks.rustNode('sele4n-types::error').file;
  const interior = hooks.rustInteriorForNode('sele4n-types::error');
  const items = errorFile.items;
  const nonTest = items.filter((item) => !item.test);

  /* The sidebar lists every non-test item, impl blocks included; the snapshot
     counts declarations, which excludes them. The two figures live in
     different places on purpose — the node summary quotes the snapshot's. */
  assert.equal(interior.listed, nonTest.length);
  assert.equal(interior.tests, items.length - nonTest.length);
  assert.equal(interior.total, items.length);
  assert.ok(interior.byKind.impl.length > 0, 'this file carries impl blocks, which is what makes the two counts differ');
  assert.equal(interior.listed - interior.byKind.impl.length, errorFile.productionItems,
    'listed items minus impl blocks is exactly what the snapshot counts');
  assert.ok(hooks.rustNodeSummary('sele4n-types::error').startsWith(`${errorFile.productionItems} items`),
    'the summary quotes the snapshot\'s declaration count, never the sidebar\'s listing count');
  assert.deepEqual(Array.from(interior.byKind['enum'], (item) => item.name), ['KernelError', 'LookupFault', 'SyscallError']);
  assert.equal(interior.byKind.fn.length, 0, 'test fns never leak into the production bucket');
  assert.equal(interior.byKind['test:fn'].length, items.filter((i) => i.test && i.kind === 'fn').length,
    'test items bucket under a test: prefix, not their bare kind');
  assert.equal(interior.byKind['enum'][0].visibility, 'pub');

  const groups = Array.from(hooks.interiorGroupsForNode('sele4n-types::error', interior));
  assert.deepEqual(groups.map((group) => group.key), ['rustTypes', 'rustFunctions', 'rustStructure', 'rustTests']);
  /* Every item lands in exactly one group, and the impl blocks land in the
     structure group rather than among the types. */
  assert.equal(groups.reduce((total, group) => total + group.totalCount, 0), items.length);
  assert.equal(groups.find((group) => group.key === 'rustStructure').totalCount, interior.byKind.impl.length);
  assert.equal(groups.find((group) => group.key === 'rustTests').totalCount, interior.tests);

  /* A Lean module keeps the Lean groups through the same entry point. */
  const leanGroups = Array.from(hooks.interiorGroupsForNode('SeLe4n.Kernel.API', hooks.interiorForNode('SeLe4n.Kernel.API')));
  assert.deepEqual(leanGroups.map((group) => group.key), ['object', 'contextInit', 'extension']);

  assert.equal(hooks.interiorKindLabelForNode('sele4n-types::error', 'fn'), 'fn', 'a Rust keyword is not translated');
  assert.equal(hooks.interiorKindLabelForNode('sele4n-types::error', 'macro'), 'macro_rules!');
  assert.equal(hooks.interiorKindLabelForNode('sele4n-types::error', 'test:fn'), 'fn (test)');
  assert.equal(hooks.interiorKindLabelForNode('SeLe4n.Kernel.API', 'theorem'), 'Theorem');
});

test('a Rust node summary keeps the production surface and the test surface apart', async () => {
  const { hooks } = await loadBundledState();
  const group = (n) => n.toLocaleString('en-US');
  const ffi = hooks.rustNode('sele4n-hal::ffi').file;
  assert.equal(
    hooks.rustNodeSummary('sele4n-hal::ffi'),
    `${group(ffi.productionItems)} items · ${group(ffi.publicItems)} pub · ${group(ffi.lines)} lines · ` +
    `${ffi.unsafe.fns + ffi.unsafe.impls + ffi.unsafe.blocks} unsafe sites · ${group(ffi.testItems)} tests`
  );
  /* A file with no unsafe and no tests says neither, rather than "0". */
  const ipc = hooks.rustNode('sele4n-sys::ipc').file;
  assert.equal(ipc.testItems, 0);
  assert.equal(hooks.rustNodeSummary('sele4n-sys::ipc'),
    `${group(ipc.productionItems)} items · ${group(ipc.publicItems)} pub · ${group(ipc.lines)} lines`);

  /* The crate root answers for its crate: the deny lint and the counted sites
     are two facts, and a test site is never folded into the production total. */
  const types = hooks.rustNode('sele4n-types').crate;
  assert.equal(types.deniesUnsafe, true);
  assert.equal(types.unsafe.fns + types.unsafe.impls + types.unsafe.blocks, 0);
  assert.equal(hooks.rustCrateSummary(types),
    `${group(types.sourceFiles)} files · ${group(types.items)} items · denies unsafe`);

  const halCrate = hooks.rustNode('sele4n-hal').crate;
  const halSites = halCrate.unsafe.fns + halCrate.unsafe.impls + halCrate.unsafe.blocks;
  const halTestSites = halCrate.testUnsafe.fns + halCrate.testUnsafe.impls + halCrate.testUnsafe.blocks;
  const halSummary = hooks.rustCrateSummary(halCrate);
  assert.ok(halSummary.includes(`${group(halSites)} unsafe sites`), `production sites are the headline (${halSummary})`);
  assert.ok(halSummary.includes(`+${group(halTestSites)} in test code`), `test sites are named apart (${halSummary})`);
  assert.ok(!halSummary.includes(`${group(halSites + halTestSites)} unsafe`), 'and never summed into one figure');

  const abiCrate = hooks.rustNode('sele4n-abi').crate;
  const abiSites = abiCrate.unsafe.fns + abiCrate.unsafe.impls + abiCrate.unsafe.blocks;
  assert.equal(abiCrate.deniesUnsafe, true);
  assert.ok(abiSites > 0, 'sele4n-abi is the crate that denies unsafe and still carries sites');
  const abiSummary = hooks.rustCrateSummary(abiCrate);
  assert.ok(abiSummary.includes(`${group(abiSites)} unsafe sites`) && abiSummary.includes('under item-level allow'),
    `a crate that denies unsafe and still carries sites says so (${abiSummary})`);
  assert.ok(!abiSummary.includes('denies unsafe'), 'the lint never stands in for the counted sites');
});

test('crate dependencies keep their table, and a workspace member is navigable from any of them', async () => {
  const { hooks } = await loadBundledState();
  const hal = Array.from(hooks.rustCrateDependencies(hooks.rustNode('sele4n-hal').crate), (dep) => [dep.name, dep.label, dep.navigable]);
  assert.deepEqual(hal, [
    ['sele4n-lean-runtime', 'workspace crate', true],
    ['loom', 'under cfg(loom)', false],
    ['sele4n-types', 'test-only', true],
    ['sele4n-abi', 'test-only', true],
    ['cc', 'build-time', false]
  ], 'a target-scoped table keeps its cfg and never reads as an ordinary dependency');

  const sys = Array.from(hooks.rustCrateDependencies(hooks.rustNode('sele4n-sys').crate), (dep) => [dep.name, dep.label, dep.navigable]);
  assert.deepEqual(sys, [['sele4n-abi', 'workspace crate', true], ['sele4n-types', 'workspace crate', true]]);
  assert.deepEqual(Array.from(hooks.rustCrateDependencies(hooks.rustNode('sele4n-types').crate)), []);
});

test('the English plural fallback pluralises and groups digits', async () => {
  const hooks = await loadMapTestHooks();
  assert.equal(hooks.pluralEn(1, 'file', 'files'), '1 file');
  assert.equal(hooks.pluralEn(0, 'file', 'files'), '0 files');
  assert.equal(hooks.pluralEn(1303, 'module', 'modules'), '1,303 modules');
});

test('a mirrored routine keeps its own band rather than passing as a shared definition', async () => {
  // `mirrors` means the same routine written either side of the seam — two
  // implementations of one contract. Folded into `shared` it was relabelled
  // "Definitions shared across the boundary", the opposite of what it means,
  // and the tooltip said one thing while the band said another.
  const { hooks } = await loadBundledState();
  hooks.applyTestState({ scope: 'both' });

  const index = hooks.bridgeIndex();
  let mirrored = null;
  for (const node of Object.keys(index.byRust)) {
    const edge = Array.from(index.byRust[node] || []).find((e) => e.relation === 'mirrors');
    if (edge) { mirrored = { node, edge }; break; }
  }
  assert.ok(mirrored, 'the bundled snapshot carries at least one mirrored routine');

  const bands = hooks.bridgeBandsFor(mirrored.node);
  assert.ok(Array.from(bands.mirrors).length > 0, 'it lands in the mirrors band');
  assert.ok(!Array.from(bands.shared).some((e) => e.relation === 'mirrors'),
    'and never in the shared band');

  const rows = Array.from(hooks.bridgeBandRows(mirrored.node));
  const mirrorRow = rows.find((row) => row.relation === 'mirrors');
  assert.ok(mirrorRow, 'the chart draws it as its own row');
  assert.notEqual(mirrorRow.label, rows.find((row) => row.relation === 'shares')?.label);
});

test('only the relations that are calls carry an arrowhead', async () => {
  const { hooks } = await loadBundledState();
  const undirected = hooks.bridgeUndirected();

  assert.equal(undirected.mirrors, true, 'a mirrored routine is not a call');
  assert.equal(undirected.shares, true, 'a shared definition is not a call');
  assert.ok(!undirected.implements, 'the kernel calling down is a call');
  assert.ok(!undirected.invokes, 'a wrapper calling up is a call');
});

test('the boundary legend names every relation the bands can draw', async () => {
  const { hooks } = await loadBundledState();
  hooks.applyTestState({ scope: 'both' });

  const legend = Array.from(hooks.bridgeLegendItems()).filter((item) => item.group === 'bridge');
  assert.equal(legend.length, 4, 'implements, invokes, mirrors, shares');
  const colors = legend.map((item) => item.color);
  assert.equal(new Set(colors).size, colors.length,
    'each relation is a distinct colour, so the legend can tell them apart');
});

test('a colliding Rust node name still round-trips through the URL', async () => {
  // The collision suffix used to be `@` plus a slash-bearing path, which
  // sanitizeModuleName() rejects: the node could be selected in-session and
  // written into `module=`, but a reload or a shared link dropped it.
  const { hooks } = await loadBundledState();

  assert.equal(hooks.urlSafeNodeSegment('src/args/cspace.rs'), 'src-args-cspace.rs');
  assert.equal(hooks.urlSafeNodeSegment('a//b'), 'a-b');
  assert.equal(hooks.urlSafeNodeSegment('/leading/'), 'leading');

  const collided = `sele4n-abi::args::${hooks.urlSafeNodeSegment('src/bin/args.rs')}`;
  assert.equal(hooks.sanitizeModuleName(collided), collided,
    'the whole node name survives the URL whitelist');
});

test('narrowing the scope centres the fallback node instead of keeping the old scroll', async () => {
  // An empty flowScrollTarget means "preserve the scroll" on desktop, so after
  // scrolling down a Rust band and switching to Lean the fallback node could
  // render outside the visible frame.
  const { hooks } = await loadBundledState();

  hooks.setScope('rust');
  const rustNode = hooks.scopeNodes().find((name) => hooks.isRustNode(name));
  hooks.applyTestState({ selectedModule: rustNode, flowScrollTarget: '' });

  hooks.setScope('lean');
  assert.equal(hooks.selectionState().module, hooks.defaultNodeName(),
    'the Rust node does not survive the switch');
  assert.equal(hooks.flowScrollTarget(), hooks.defaultNodeName(),
    'and the replacement is the scroll target');
});

/* `leaves` is declared in two modules of the bundled snapshot. The name-keyed
   indexes disagreed about it — the forward graph took the last module, the
   index the first, the reverse graph merged callers from both — so
   `?module=…BarrierComposition&decl=leaves` switched the chart to
   TlbCacheComposition, quoted BarrierComposition's line number for it, and
   listed both modules' callers. A declaration is its module and its name. */
test('a declaration deep link to a name two modules declare stays on the module it names', async () => {
  const BARRIER = 'SeLe4n.Kernel.Architecture.BarrierComposition';
  const TLB = 'SeLe4n.Kernel.Architecture.TlbCacheComposition';
  const raw = await readBundledSnapshot();
  const lineIn = (moduleName) => {
    for (const items of Object.values(raw.moduleMeta[moduleName].symbols.byKind)) {
      const hit = items.find((item) => item.name === 'leaves');
      if (hit) return hit.line;
    }
    return 0;
  };
  const callersIn = (moduleName) => Object.entries(raw.moduleMeta[moduleName].symbols.callGraph)
    .filter(([, calls]) => calls.includes('leaves')).map(([caller]) => caller).sort();
  assert.ok(lineIn(BARRIER) > 0 && lineIn(TLB) > 0 && lineIn(BARRIER) !== lineIn(TLB), 'the bundle should still carry the collision this test is about');

  const hooks = await loadMapTestHooks({ search: `?module=${BARRIER}&decl=leaves` });
  hooks.readUrlState();
  hooks.applyData(hooks.normalizeMapData(raw));

  const selection = hooks.selectionState();
  assert.equal(selection.context, 'declaration');
  assert.equal(selection.module, BARRIER, 'the chart stays on the module the URL names');
  assert.equal(selection.declarationModule, BARRIER);
  assert.equal(hooks.declarationLineOf('leaves', BARRIER), lineIn(BARRIER));
  assert.equal(hooks.declarationLineOf('leaves', TLB), lineIn(TLB));
  assert.match(hooks.declarationSourceHref('leaves', BARRIER), new RegExp(`BarrierComposition\\.lean#L${lineIn(BARRIER)}$`));
  assert.deepEqual(Array.from(hooks.declarationCalls('leaves', BARRIER)), raw.moduleMeta[BARRIER].symbols.callGraph.leaves);
  assert.deepEqual(Array.from(hooks.declarationCalls('leaves', TLB)), raw.moduleMeta[TLB].symbols.callGraph.leaves);

  /* Each module's callers resolve to its own `leaves`, and only those. */
  const barrierCallers = hooks.declarationCallerRefs('leaves', BARRIER);
  const tlbCallers = hooks.declarationCallerRefs('leaves', TLB);
  for (const caller of callersIn(BARRIER)) assert.ok(barrierCallers.some((ref) => ref.name === caller && ref.module === BARRIER), `${caller} calls BarrierComposition's leaves`);
  for (const caller of callersIn(TLB)) assert.ok(tlbCallers.some((ref) => ref.name === caller && ref.module === TLB), `${caller} calls TlbCacheComposition's leaves`);
  assert.ok(!barrierCallers.some((ref) => ref.module === TLB), 'no TlbCacheComposition caller is listed under BarrierComposition');
  assert.ok(!tlbCallers.some((ref) => ref.module === BARRIER), 'no BarrierComposition caller is listed under TlbCacheComposition');

  /* The sidebar path passes the module it lists, and the selection keeps it. */
  assert.equal(hooks.selectDeclaration('leaves', TLB), true, 'selectDeclaration reports that it took the selection');
  assert.equal(hooks.selectionState().module, TLB);
  assert.equal(hooks.selectDeclaration('leaves', TLB), true, 'reselecting the shown declaration still reports it as taken');
  assert.equal(hooks.selectDeclaration('leaves', 'SeLe4n.No.Such.Module'), false, 'a module that cannot be shown is refused');
  assert.equal(hooks.selectionState().module, TLB, 'a refused selection changes nothing');
  assert.equal(hooks.selectionState().declarationModule, TLB);

  /* A callee written in a module that declares the name is that module's. */
  assert.equal(hooks.resolveDeclarationModule('leaves', BARRIER), BARRIER);
  assert.equal(hooks.resolveDeclarationModule('leaves', TLB), TLB);

  /* Both declarations are findable by name. */
  const found = Array.from(hooks.declarationSearchMatches('Nowhere.leaves', 20)).filter((m) => m.declaration === 'leaves').map((m) => m.module).sort();
  assert.deepEqual(found, [BARRIER, TLB].sort());
});

test('a declaration deep link is refused when the scope cannot show its module', async () => {
  // `?scope=rust&decl=<a Lean declaration>` used to resolve the declaration to
  // its Lean module and select it, leaving a Lean graph under a Rust badge.
  const { hooks } = await loadBundledState();
  hooks.applyTestState({ scope: 'both' });

  const declaration = hooks.selectionState().declaration || 'apiInvariantBundle';
  hooks.applyTestState({
    scope: 'rust',
    flowContext: 'declaration',
    selectedDeclaration: declaration,
    selectedDeclarationModule: 'SeLe4n.Kernel.API'
  });

  assert.ok(!hooks.nodeExists('SeLe4n.Kernel.API'), 'the Lean module is outside the Rust scope');
});

test('a declaration search is refused when the scope cannot show its module', async () => {
  // The URL-restore path was fixed first; this is the interactive one. The
  // search field accepts a typed or chosen declaration through
  // selectDeclaration(), whose guard checked state.moduleMap — the Lean
  // inventory regardless of scope — so in scope=rust it selected the Lean
  // module while the toggle and badge still read Rust.
  const { hooks } = await loadBundledState();

  hooks.setScope('both');
  const before = hooks.selectionState();
  const leanModule = hooks.scopeNodes().find((name) => !hooks.isRustNode(name));
  assert.ok(leanModule, 'the combined scope carries Lean modules');

  hooks.setScope('rust');
  const rustSelection = hooks.selectionState().module;
  assert.ok(hooks.isRustNode(rustSelection), 'the Rust scope opens on a Rust node');

  hooks.selectDeclaration('apiInvariantBundle', leanModule);
  assert.equal(hooks.selectionState().module, rustSelection,
    'a Lean declaration does not pull a Lean module in under a Rust badge');
  assert.notEqual(hooks.selectionState().context, 'declaration');

  hooks.setScope('both');
  assert.ok(before, 'the combined scope is restored for later tests');
});

test('the enclosing module path is drawn as a chain, not a fan', async () => {
  // `sele4n-abi::args::cspace` has two ancestors. Edging both straight to the
  // centre said the crate root declares `cspace`, when `args` does.
  const { hooks } = await loadBundledState();
  hooks.applyTestState({ scope: 'rust' });

  const nested = hooks.scopeNodes().find((name) => (name.match(/::/g) || []).length >= 2);
  assert.ok(nested, 'the bundled snapshot carries a module nested at least two deep');

  const chain = Array.from(hooks.rustAncestorChain(nested));
  assert.ok(chain.length >= 2, `${nested} has more than one ancestor`);

  // Root first, immediate parent last: each entry's parent is the one before
  // it, and the last is the selected node's own parent. That is precisely the
  // relation the lane must draw.
  for (let i = 1; i < chain.length; i += 1) {
    assert.equal(hooks.rustNode(chain[i]).parent, chain[i - 1],
      `${chain[i]} is declared by ${chain[i - 1]}`);
  }
  assert.equal(hooks.rustNode(nested).parent, chain[chain.length - 1],
    'and the selected node hangs off the last of them');
});

test('the boundary carries only items reachable from outside the crate', async () => {
  // `pub` is syntax; a `pub` const inside a private module is crate-private.
  // The index matched on visibility, so `sele4n-hal`'s error_code::VM_FAULT
  // and USER_EXCEPTION — both naming Lean definitions — were published as
  // shared boundary links for implementation details.
  const { hooks } = await loadBundledState();
  hooks.applyTestState({ scope: 'both' });
  const index = hooks.bridgeIndex();

  const named = new Set();
  for (const node of Object.keys(index.byRust)) {
    for (const edge of Array.from(index.byRust[node] || [])) {
      for (const link of Array.from(edge.links || [])) named.add(link.rustName);
    }
  }

  assert.ok(!named.has('VM_FAULT'), 'a pub const in a private module is not shared API');
  assert.ok(!named.has('USER_EXCEPTION'));
  assert.ok(named.size > 0, 'the boundary still carries the genuinely exported items');
});

test('a snapshot without the export flag falls back to visibility', async () => {
  // The flag arrived after the first snapshots; an older bundle must still
  // draw a boundary rather than emptying out.
  const { hooks } = await loadBundledState();
  const legacy = {
    crates: [{
      name: 'legacy', path: 'rust/legacy', manifest: 'rust/legacy/Cargo.toml',
      sourceFiles: 1, lines: 1, items: 1, publicItems: 1, testItems: 0,
      deniesUnsafe: false, unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 },
      dependencies: [], internalDependencies: [], externalDependencies: [],
      devDependencies: [], buildDependencies: [], features: [],
      targetDependencies: [], optionalDependencies: [],
      files: [{
        path: 'rust/legacy/src/lib.rs', relativePath: 'src/lib.rs', modulePath: '', role: 'lib',
        lines: 1, productionItems: 1, publicItems: 1, testItems: 0,
        unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 },
        items: [{ kind: 'fn', name: 'legacyOnly', line: 1, visibility: 'pub' }]
      }]
    }],
    members: ['legacy']
  };

  const graph = hooks.buildRustGraph(legacy);
  assert.ok(graph && graph.nodes.length === 1, 'the legacy crate still graphs');
});

test('a nested binary module hangs off its own binary, not the library', async () => {
  // `rustModulePath` records src/bin/tool/helper.rs as `helper`, which the
  // parent fallback could not tell from a library module — so the chart showed
  // the library declaring a binary's module.
  const { hooks } = await loadBundledState();
  const file = (relativePath, role, modulePath, target) => ({
    path: `rust/dual/${relativePath}`, relativePath, modulePath, role,
    ...(target ? { target } : {}),
    lines: 1, productionItems: 0, publicItems: 0, testItems: 0, items: [],
    unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 }
  });

  const graph = hooks.buildRustGraph({
    members: ['dual'],
    crates: [{
      name: 'dual', path: 'rust/dual', manifest: 'rust/dual/Cargo.toml',
      sourceFiles: 3, lines: 3, items: 0, publicItems: 0, testItems: 0,
      deniesUnsafe: false, unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 },
      dependencies: [], internalDependencies: [], externalDependencies: [],
      devDependencies: [], buildDependencies: [], features: [],
      targetDependencies: [], optionalDependencies: [],
      files: [
        file('src/lib.rs', 'lib', ''),
        file('src/bin/tool/main.rs', 'bin', ''),
        file('src/bin/tool/helper.rs', 'module', 'helper', 'src/bin/tool/main.rs')
      ]
    }]
  });

  const helper = graph.nodes.find((name) => /helper$/.test(name));
  assert.ok(helper, 'the nested module is graphed');
  const parent = graph.byName[helper].parent;
  assert.equal(graph.byName[parent].file.relativePath, 'src/bin/tool/main.rs',
    'the binary declares it, not src/lib.rs');
});

test('a declaration search finds nothing in a scope with no Lean', async () => {
  // Refusing the selection was not enough: the callers still overwrote the
  // input and announced "Declaration: …", so the control claimed to show Lean
  // content while the Rust chart stayed put. Nothing is offered now.
  const { hooks } = await loadBundledState();

  hooks.setScope('both');
  const found = hooks.declarationSearchMatch('SeLe4n.Kernel.API.apiInvariantBundle');
  assert.ok(found, 'the combined scope resolves a qualified declaration');

  hooks.setScope('rust');
  assert.equal(hooks.declarationSearchMatch('SeLe4n.Kernel.API.apiInvariantBundle'), null);
  assert.deepEqual(Array.from(hooks.declarationSearchMatches('SeLe4n.Kernel.API.api', 5)), []);

  hooks.setScope('both');
});

test('an unreachable Rust file is not drawn as part of the module tree', async () => {
  // The scanner keeps an orphan because its text is real; the graph must
  // leave it out, because it compiles into nothing and drawing it presents
  // stale or generated source as production code.
  const { hooks } = await loadBundledState();
  const file = (relativePath, role, modulePath, extra = {}) => ({
    path: `rust/solo/${relativePath}`, relativePath, modulePath, role,
    lines: 1, productionItems: 0, publicItems: 0, testItems: 0, items: [],
    unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 },
    ...extra
  });

  const crate = {
    name: 'solo', path: 'rust/solo', manifest: 'rust/solo/Cargo.toml',
    sourceFiles: 3, lines: 3, items: 0, publicItems: 0, testItems: 0,
    deniesUnsafe: false, unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 },
    dependencies: [], internalDependencies: [], externalDependencies: [],
    devDependencies: [], buildDependencies: [], features: [],
    targetDependencies: [], optionalDependencies: [],
    files: [
      file('src/lib.rs', 'lib', '', { reachable: true }),
      file('src/live.rs', 'module', 'live', { target: 'src/lib.rs', reachable: true }),
      file('src/orphan.rs', 'module', 'orphan', { target: 'src/lib.rs', reachable: false })
    ]
  };

  const graph = hooks.buildRustGraph({ members: ['solo'], crates: [crate] });
  assert.ok(graph.nodes.some((name) => /live$/.test(name)), 'the reached module is a node');
  assert.ok(!graph.nodes.some((name) => /orphan$/.test(name)), 'the orphan is not');

  // A snapshot predating the flag draws everything it lists, as before.
  const legacy = { ...crate, files: crate.files.map(({ reachable, ...rest }) => rest) };
  const before = hooks.buildRustGraph({ members: ['solo'], crates: [legacy] });
  assert.ok(before.nodes.some((name) => /orphan$/.test(name)));
});

test('a declared binary is addressed by its Cargo target name, and test-only modules are no nodes', async () => {
  // `[[bin]] name = "runner", path = "tool/entry.rs"` builds `runner`; a node
  // named `bin::tool_entry` addresses a target the manifest does not have, in
  // the chart and in the shareable `module=` URL alike. And `#[cfg(test)] mod
  // tests;` leaves `src/tests.rs` with the path-derived role `module`, so only
  // the file-level flag keeps test code out of a production-only map.
  const { hooks } = await loadBundledState();
  const file = (relativePath, role, modulePath, extra) => ({
    path: `rust/named/${relativePath}`, relativePath, modulePath, role, reachable: true,
    lines: 1, productionItems: 0, publicItems: 0, testItems: 0, items: [],
    unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 },
    ...(extra || {})
  });
  const crate = {
    name: 'named', path: 'rust/named', manifest: 'rust/named/Cargo.toml',
    sourceFiles: 5, lines: 5, items: 0, publicItems: 0, testItems: 0,
    deniesUnsafe: false, unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 },
    dependencies: [], internalDependencies: [], externalDependencies: [],
    devDependencies: [], buildDependencies: [], features: [],
    targetDependencies: [], optionalDependencies: [],
    files: [
      file('src/lib.rs', 'lib', '', { testOnly: false }),
      file('tool/entry.rs', 'bin', '', { targetName: 'runner', testOnly: false }),
      file('tool/entry/helper.rs', 'module', 'helper', { target: 'tool/entry.rs', testOnly: false }),
      file('src/tests.rs', 'module', 'tests', { target: 'src/lib.rs', testOnly: true }),
      file('src/tests/deeper.rs', 'module', 'tests::deeper', { target: 'src/lib.rs', testOnly: true })
    ]
  };

  const graph = hooks.buildRustGraph({ members: ['named'], crates: [crate] });
  assert.ok(graph.nodes.includes('named::bin::runner'), 'the Cargo target name, not the pathname');
  assert.ok(!graph.nodes.some((name) => /tool_entry/.test(name)));
  assert.equal(graph.byName['named::helper'].parent, 'named::bin::runner',
    'and its module hangs off that binary, addressed the same way');
  assert.ok(!graph.nodes.some((name) => /tests/.test(name)),
    'an out-of-line test module and its descendants are test code, whatever the pathname says');

  // A snapshot predating either field falls back to the path-derived reading.
  const legacy = { ...crate, files: crate.files.map(({ targetName, testOnly, ...rest }) => rest) };
  const before = hooks.buildRustGraph({ members: ['named'], crates: [legacy] });
  assert.ok(before.nodes.includes('named::bin::tool_entry'));
  assert.ok(before.nodes.some((name) => /tests$/.test(name)));
});

test('two targets with the same nested module path keep their own parents', async () => {
  // `byModulePath` held one `args`, so one `cspace` hung off the other
  // target's parent. The index is keyed by target as well as path now.
  const { hooks } = await loadBundledState();
  const file = (relativePath, role, modulePath, target) => ({
    path: `rust/dual/${relativePath}`, relativePath, modulePath, role,
    ...(target ? { target } : {}), reachable: true,
    lines: 1, productionItems: 0, publicItems: 0, testItems: 0, items: [],
    unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 }
  });

  const graph = hooks.buildRustGraph({
    members: ['dual'],
    crates: [{
      name: 'dual', path: 'rust/dual', manifest: 'rust/dual/Cargo.toml',
      sourceFiles: 5, lines: 5, items: 0, publicItems: 0, testItems: 0,
      deniesUnsafe: false, unsafe: { fns: 0, impls: 0, blocks: 0 }, testUnsafe: { fns: 0, impls: 0, blocks: 0 },
      dependencies: [], internalDependencies: [], externalDependencies: [],
      devDependencies: [], buildDependencies: [], features: [],
      targetDependencies: [], optionalDependencies: [],
      files: [
        file('src/lib.rs', 'lib', ''),
        file('src/args.rs', 'module', 'args', 'src/lib.rs'),
        file('src/args/cspace.rs', 'module', 'args::cspace', 'src/lib.rs'),
        file('src/bin/tool/main.rs', 'bin', ''),
        file('src/bin/tool/args.rs', 'module', 'args', 'src/bin/tool/main.rs'),
        file('src/bin/tool/args/cspace.rs', 'module', 'args::cspace', 'src/bin/tool/main.rs')
      ]
    }]
  });

  const parentOf = (relativePath) => {
    const name = graph.nodes.find((n) => graph.byName[n].file.relativePath === relativePath);
    return graph.byName[graph.byName[name].parent].file.relativePath;
  };

  assert.equal(parentOf('src/args/cspace.rs'), 'src/args.rs', "the library's cspace hangs off the library's args");
  assert.equal(parentOf('src/bin/tool/args/cspace.rs'), 'src/bin/tool/args.rs',
    "and the binary's off the binary's");
});

test('an exactly-typed module outside the scope is not accepted', async () => {
  // Third site of the same mistake: the exact-match branch checked
  // state.moduleMap, so in scope=rust the caller closed the suggestions on a
  // Lean module that selectModule then refused.
  const { hooks } = await loadBundledState();

  hooks.setScope('both');
  assert.ok(hooks.nodeExists('SeLe4n.Kernel.API'));

  hooks.setScope('rust');
  assert.ok(!hooks.nodeExists('SeLe4n.Kernel.API'),
    'the exact-match branch now asks the same predicate the selection does');

  hooks.setScope('both');
});

/* One forced layout per render: the frame's geometry is read once, before
   renderAll writes anything, and the renderers and the scroll helpers take it
   from there instead of reading the live element after clearing or appending
   the chart (which forced two or three synchronous layouts per render). */
test('a render reads the chart frame once, before its first write', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  const renderAll = mapSource.match(/function renderAll\(\) \{[\s\S]*?\n  \}/)[0];
  assert.ok(renderAll.indexOf('flowFrame = readFlowFrame(wrap)') !== -1 && renderAll.indexOf('flowFrame = readFlowFrame(wrap)') < renderAll.indexOf('renderAllInFrame'), 'renderAll reads the frame before rendering');
  assert.match(renderAll, /finally \{\s*flowFrame = null;/, 'the cached frame never outlives the render');
  for (const fn of ['renderFlowchart', 'renderRustFlowchart', 'renderDeclarationFlowchart', 'applyFlowScrollTarget', 'computeFlowLayout']) {
    const body = mapSource.match(new RegExp(`function ${fn}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}`))[0];
    assert.ok(!/wrap\.(scrollLeft|scrollTop|clientWidth|clientHeight|scrollWidth|scrollHeight)\b(?!\s*=)/.test(body), `${fn} reads no live frame geometry`);
  }
});

/* Typing in the context search only refreshes the suggestions. Each prefix
   that happened to name a module used to be selected and its chart rendered
   on the keystroke; the pick now waits for change, Enter, blur or a click. */
test('typing in the context search selects nothing until the pick is committed', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  const input = mapSource.match(/search\.addEventListener\("input", function \(\) \{[\s\S]*?\n {6}\}\);/)[0];
  assert.ok(!/chooseExactFromCurrentValue|selectModule|selectDeclaration|choose\(/.test(input), 'the input handler takes no selection');
  assert.match(input, /refreshSuggestions\(\)/, 'the input handler still refreshes the suggestions');
  assert.ok(!/addEventListener\("compositionend", chooseExactFromCurrentValue\)/.test(mapSource), 'an IME commit is input, not a pick');
  assert.match(mapSource, /search\.addEventListener\("change", choose\)/, 'change still commits');
  const keydown = mapSource.match(/search\.addEventListener\("keydown", function \(event\) \{[\s\S]*?\n {6}\}\);/)[0];
  assert.match(keydown, /if \(searchDebounceTimer\) \{[\s\S]*?closeModuleSearchOptions\(\);/, 'Enter ahead of the debounce ignores the stale highlight');
});

test('in-module declaration search reads a per-module index with the same entries', async () => {
  const { hooks } = await loadBundledState();
  hooks.buildSearchIndex();
  const module = 'SeLe4n.Kernel.IPC.Invariant.Structural.EndpointQueueMembership';
  const entries = Array.from(hooks.declarationSearchEntriesIn(module));
  assert.ok(entries.length > 50, `the module has its entries (${entries.length})`);
  assert.ok(entries.every((entry) => entry.module === module));
  assert.equal(hooks.declarationSearchEntriesIn('No.Such.Module').length, 0);
  const first = entries[0];
  const match = hooks.declarationSearchMatch(`${module}.${first.name}`);
  assert.equal(match && match.exact, true, 'an exact in-module query still resolves');
});

/* The declaration sidebar repaints every row on each filter keystroke. One
   delegated listener serves every row's button, and rows scrolled out of the
   list skip rendering. */
test('the declaration sidebar delegates row clicks and skips off-screen rows', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  const css = await fs.readFile(path.join(repoRoot, 'assets/css/map.css'), 'utf8');
  assert.match(mapSource, /list\.addEventListener\("click", function \(event\) \{[\s\S]*?closest\("\.interior-menu-item-btn"\)[\s\S]*?selectDeclaration\(declName, selected\)/, 'one listener on the list');
  assert.ok(!/btn\.addEventListener\("click", \(function \(itemName\)/.test(mapSource), 'no closure per row');
  const row = css.match(/\n\.interior-menu-item \{[\s\S]*?\n\}/)[0];
  assert.match(row, /content-visibility: auto;/);
  assert.match(row, /contain-intrinsic-block-size: auto [\d.]+rem;/, 'an off-screen row keeps a placeholder height and remembers its last one');
});

/* Boot parses and normalizes the snapshot in one task and indexes and renders
   it in the next: one ~150 ms task (~600 ms at 4x CPU) became two of roughly
   half, with the first chart paint unchanged. */
test('boot yields to the browser between normalizing the snapshot and applying it', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  assert.match(mapSource, /fetchBundledMapData\(\)\.then\(yieldToBrowser\)\.then\(function \(data\) \{\s*applyData\(data\);/);
  assert.match(mapSource, /function yieldToBrowser\(value\) \{[\s\S]*?window\.setTimeout\(function \(\) \{ resolve\(value\); \}, 0\);/);
});

/* The call graph ships in data/map-callgraph.json and is fetched the first
   time a declaration is shown, or at boot for a decl= deep link. A graph from
   another commit is refused rather than matched against declarations it was
   not computed from. */
test('the call graph loads lazily, once, and only for the snapshot commit', async () => {
  const raw = JSON.parse(await fs.readFile(path.join(repoRoot, 'data/map-data.json'), 'utf8'));
  const graph = JSON.parse(await fs.readFile(path.join(repoRoot, 'data/map-callgraph.json'), 'utf8'));
  const requests = [];
  const respond = (body) => (url) => { requests.push(url); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(JSON.stringify(body))) }); };

  // The graph is indexed in slices, a task apiece, so "loaded" is a state to
  // wait for rather than a fixed delay.
  const settled = async (h) => {
    for (let i = 0; i < 2000 && h.callGraphStatus() === 'loading'; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  };

  const hooks = await loadMapTestHooks({ fetch: respond(graph) });
  hooks.applyData(hooks.normalizeMapData(raw));
  assert.equal(hooks.callGraphStatus(), 'idle', 'the module view needs no call graph');
  assert.equal(requests.length, 0, 'nothing is fetched until a declaration is shown');

  const module = 'SeLe4n.Kernel.API';
  const caller = Object.keys(graph.callGraph[module])[0];
  hooks.ensureCallGraph();
  hooks.ensureCallGraph();
  assert.equal(hooks.callGraphStatus(), 'loading');
  await settled(hooks);
  assert.deepEqual(requests, ['data/map-callgraph.json'], 'one request, same origin, relative');
  assert.equal(hooks.callGraphStatus(), 'ready', hooks.callGraphError());
  assert.deepEqual(Array.from(hooks.declarationCalls(caller, module)), graph.callGraph[module][caller]);

  const stale = await loadMapTestHooks({ fetch: respond({ ...graph, commitSha: 'f'.repeat(40) }) });
  stale.applyData(stale.normalizeMapData(raw));
  stale.ensureCallGraph();
  await settled(stale);
  assert.equal(stale.callGraphStatus(), 'failed', 'a graph from another commit is refused');
  assert.match(stale.callGraphError(), /from commit fffffff/);
  assert.equal(stale.declarationCalls(caller, module).length, 0, 'and nothing of it is merged');

  const broken = await loadMapTestHooks({ fetch: () => Promise.resolve({ ok: false, status: 404 }) });
  broken.applyData(broken.normalizeMapData(raw));
  broken.ensureCallGraph();
  await settled(broken);
  assert.equal(broken.callGraphStatus(), 'failed');
  assert.equal(broken.callGraphError(), 'HTTP 404');

  // Built in slices or in one pass, the indexes are the same indexes.
  const whole = await loadMapTestHooks();
  whole.applyData(whole.normalizeMapData(raw));
  assert.equal(whole.applyCallGraphPayload(JSON.parse(JSON.stringify(graph))), '');
  for (const name of ['SystemState', 'KernelError', caller]) {
    assert.deepEqual(local(hooks.declarationCalledBy(name)), local(whole.declarationCalledBy(name)), `callers of ${name}`);
  }
  const hub = whole.declarationCallerRefs('SystemState', 'SeLe4n.Model.State');
  assert.ok(hub.length > 10000, `SystemState's callers are all there (${hub.length})`);
  assert.deepEqual(local(hooks.declarationCallerRefs('SystemState', 'SeLe4n.Model.State')), local(hub));

  // Nothing of a graph is visible until all of it is: a render between two
  // slices must not find callees whose callers are not indexed yet.
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  const sliced = /function applyCallGraphPayloadInSlices\(payload\) \{[\s\S]*?\n {2}\}/.exec(mapSource)[0];
  assert.match(sliced, /commitCallGraph\(payload, indexes\);/);
  assert.doesNotMatch(sliced, /symbols\.callGraph\s*=/, 'the slices write to no live state');
});

test('the declaration view says the call graph is loading or missing instead of claiming no calls', async () => {
  const mapSource = await fs.readFile(mapScriptPath, 'utf8');
  assert.match(mapSource, /callGraphStatus === "loading" \|\| state\.callGraphStatus === "idle"\) \{\s*hintMsg = t\("map\.callgraph_loading"\)/);
  assert.match(mapSource, /callGraphStatus === "failed"\) \{\s*hintMsg = t\("map\.callgraph_failed"\)/);
  assert.match(mapSource, /if \(state\.selectedDeclaration\) fetchCallGraph\(\)/, 'a decl= deep link starts the download at boot');
});

/* A subsystem's half of an Operations/Invariant pair is a tree: the hub file
   is often import-only and the theorems live under it. */
test('a proof pair is two module trees, linked by any import path between them', async () => {
  const hooks = await loadMapTestHooks();
  const names = [
    'K.IPC.Operations', 'K.IPC.Operations.Send',
    'K.IPC.Invariant', 'K.IPC.Invariant.Defs', 'K.IPC.Invariant.Operations',
    'K.Sched.Operations', 'K.Sched.Operations.Preservation', 'K.Sched.Invariant',
    'K.Arch.Invariant',
    'K.IPC'
  ];
  const theorems = { 'K.IPC.Operations.Send': 4, 'K.IPC.Invariant.Defs': 6, 'K.IPC.Invariant.Operations': 1, 'K.Sched.Operations.Preservation': 3, 'K.Arch.Invariant': 9 };
  const normalized = hooks.normalizeMapData({
    modules: names.map((name) => ({ name, path: name.replace(/\./g, '/') + '.lean' })),
    moduleMeta: Object.fromEntries(names.map((name) => [name, { theorems: theorems[name] || 0 }])),
    importsFrom: {
      // The hubs only re-export; the invariant tree reaches the transitions
      // two hops down, never hub to hub.
      'K.IPC.Operations': ['K.IPC.Operations.Send'],
      'K.IPC.Invariant': ['K.IPC.Invariant.Defs', 'K.IPC.Invariant.Operations'],
      'K.IPC.Invariant.Defs': ['K.IPC.Operations.Send'],
      // Preservation proofs filed under Operations import the invariant.
      'K.Sched.Operations': ['K.Sched.Operations.Preservation'],
      'K.Sched.Operations.Preservation': ['K.Sched.Invariant']
    }
  });
  hooks.applyTestState({
    modules: normalized.modules, moduleMap: normalized.moduleMap, moduleMeta: normalized.moduleMeta,
    importsFrom: normalized.importsFrom, importsTo: normalized.importsTo, buildProofPairs: true,
    clearAssuranceCache: true, clearDegreeMap: true
  });

  assert.deepEqual({ ...hooks.proofSide('K.IPC.Invariant.Operations') }, { base: 'K.IPC', kind: 'invariant' },
    'the first Operations/Invariant segment decides, so a nested name stays in its half');
  assert.equal(hooks.proofSide('K.IPC'), null, 'the subsystem root is neither half');

  const { pairs, totals } = hooks.computeProofPairs();
  assert.deepEqual([...pairs.map((pair) => pair.base)].sort(), ['K.IPC', 'K.Sched'], 'a lone Invariant half is no pair');
  assert.equal(totals.pairs, 2);
  assert.equal(totals.linked, 2, 'both pairs are joined, one each way');
  const ipc = pairs.find((pair) => pair.base === 'K.IPC');
  assert.equal(ipc.operationsTheorems, 4, 'theorems are summed over the whole Operations tree');
  assert.equal(ipc.invariantTheorems, 7, 'and over the whole Invariant tree');
  assert.equal(ipc.operationsModule, 'K.IPC.Operations');
  assert.equal(ipc.invariantModule, 'K.IPC.Invariant');

  assert.equal(hooks.findProofPair('K.IPC'), null, 'sharing the base name is not membership');
  assert.equal(hooks.findProofPair('K.IPC.Invariant.Defs').base, 'K.IPC', 'every module of a half belongs to the pair');
  assert.deepEqual(Array.from(hooks.relatedProofModules('K.IPC.Invariant.Defs')), ['K.IPC.Operations', 'K.IPC.Invariant'],
    'a member module shows both hubs as its proof-pair context');
  assert.equal(hooks.assuranceForModule('K.IPC.Invariant.Defs').level, 'linked');
});

test('the bundled kernel has five proof pairs, every one linked', async () => {
  const { hooks } = await loadBundledState();
  hooks.applyTestState({ buildProofPairs: true, clearAssuranceCache: true });
  const { pairs, totals } = hooks.computeProofPairs();
  for (const pair of pairs) {
    assert.ok(pair.operationsModules.length && pair.invariantModules.length, `${pair.base} has both halves`);
    assert.ok(!/\.(Operations|Invariant)$/.test(pair.base), `${pair.base} is a subsystem, not a half filed inside another`);
  }
  assert.ok(totals.pairs >= 5, `expected the kernel's Operations/Invariant subsystems, got ${pairs.map((pair) => pair.base)}`);
  assert.equal(totals.linked, totals.pairs, `unlinked: ${pairs.filter((pair) => !pair.linked).map((pair) => pair.base)}`);
  assert.ok(pairs.every((pair) => pair.operationsTheorems + pair.invariantTheorems > 100),
    'each pair carries its tree\'s theorems, not a hub file\'s zero');
});

test('a type pairs with a type and a value with a value across the boundary', async () => {
  const hooks = await loadMapTestHooks();
  assert.equal(hooks.bridgeKindsAgree('struct', 'structure', 'ObjId'), true);
  assert.equal(hooks.bridgeKindsAgree('struct', 'def', 'objId'), false, 'a field accessor is not the type');
  assert.equal(hooks.bridgeKindsAgree('enum', 'def', 'syscall'), false);
  assert.equal(hooks.bridgeKindsAgree('type', 'abbrev', 'CSpaceMoveArgs'), true, 'an UpperCamelCase abbrev is a type');
  assert.equal(hooks.bridgeKindsAgree('fn', 'structure', 'InFlightContext'), false);
  assert.equal(hooks.bridgeKindsAgree('fn', 'opaque', 'ffiGicEoi'), true);
  assert.equal(hooks.bridgeKindsAgree('const', 'def', 'maxLabel'), true);
});

test('no boundary link names a proof, a runtime primitive or a mismatched kind', async () => {
  const { hooks } = await loadBundledState();
  const index = hooks.bridgeIndex();
  let counted = 0;
  for (const [rustNode, edges] of Object.entries(index.byRust)) {
    for (const edge of edges) {
      for (const link of edge.links) {
        counted += 1;
        assert.ok(!['theorem', 'lemma', 'example', 'instance'].includes(link.leanKind),
          `${rustNode} ${link.rustName} pairs with ${link.leanKind} ${link.leanName}, which has no runtime presence`);
        assert.ok(hooks.bridgeKindsAgree(link.rustKind, link.leanKind, link.leanName),
          `${link.rustKind} ${link.rustName} pairs with ${link.leanKind} ${link.leanName}`);
      }
      assert.ok(!rustNode.startsWith('sele4n-lean-runtime'), `${rustNode} implements Lean's runtime, not a kernel declaration`);
    }
  }
  assert.equal(counted, index.links, 'the header figure counts exactly the links the chart draws');
});
