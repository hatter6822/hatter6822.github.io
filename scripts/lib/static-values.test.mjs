/**
 * Regression tests for the static fallback rewriter.
 *
 * The sync workflow previously duplicated this substitution logic as sed
 * one-liners in YAML, where it drifted from the .mjs pipeline unnoticed.
 * These tests pin the mapping so index.html's no-JS fallbacks, JSON-LD,
 * <time> stamp, and every locale's translated HTML all track
 * data/site-data.json exactly.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { applyStaticValues, applyLocaleStaticValues, applySitemapValues, KERNEL_LIVE_KEYS, kernelLiveValues } from './static-values.mjs';
import { collectSourceAnchors, labelIdentifier } from './source-anchors.mjs';

const SAMPLE = [
  '<script type="application/ld+json">{"version": "0.0.1"}</script>',
  '<span data-live="theorems">1</span>',
  '<span data-live="lines">2</span>',
  '<span data-live="modules">3</span>',
  '<span data-live="scripts">4</span>',
  '<span data-live="docs">5</span>',
  '<span data-live="admitted">0</span>',
  '<span data-live="version">0.0.1</span> and <strong data-live="version">0.0.1</strong>',
  '<span data-live="lean-version">4.0.0</span>',
  '<span data-live="commit-sha">main</span>',
  '<time data-live="updated-at" datetime="2020-01-01T00:00:00Z">live from repository</time>'
].join('\n');

const DATA = {
  version: '0.33.6',
  leanVersion: '4.28.0',
  theorems: 8472,
  lines: '255,085',
  modules: 273,
  scripts: 61,
  docs: 245,
  admitted: 0,
  updatedAt: '2026-08-13T12:24:09Z'
};

test('rewrites every mapped data-live fallback', () => {
  const out = applyStaticValues(SAMPLE, DATA);
  assert.match(out, /data-live="theorems">8,472</);
  assert.match(out, /data-live="lines">255,085</);
  assert.match(out, /data-live="modules">273</);
  assert.match(out, /data-live="scripts">61</);
  assert.match(out, /data-live="docs">245</);
  assert.match(out, /data-live="lean-version">4.28.0</);
});

test('stamps the admitted-proof count, which is no longer a constant', () => {
  // admitted is derived from the artifact (axiom declarations plus anything
  // reaching sorry). Unstamped, a no-JS view would keep claiming zero on the
  // day the kernel reports otherwise.
  const out = applyStaticValues('<span data-live="admitted">0</span>', { admitted: 3 });
  assert.match(out, /data-live="admitted">3</);
});

test('renders counts exactly as assets/js/site.js renders them', () => {
  // site.js groups numeric metrics on hydration. If the stamped literal is not
  // grouped identically the figure visibly rewrites itself on load.
  const out = applyStaticValues('<span data-live="theorems">x</span>', { theorems: 11000 });
  assert.match(out, /data-live="theorems">11,000</);
  // `lines` is published pre-grouped as a string and must pass through.
  assert.match(
    applyStaticValues('<span data-live="lines">x</span>', { lines: '330,569' }),
    /data-live="lines">330,569</
  );
});

test('rewrites every version site: spans, JSON-LD, and time datetime', () => {
  const out = applyStaticValues(SAMPLE, DATA);
  assert.equal((out.match(/data-live="version">0\.33\.6</g) || []).length, 2);
  assert.match(out, /"version": "0\.33\.6"/);
  assert.match(out, /datetime="2026-08-13T12:24:09Z"/);
});

test('leaves unmapped fallbacks and missing keys untouched', () => {
  const out = applyStaticValues(SAMPLE, { theorems: 9000 });
  assert.match(out, /data-live="theorems">9,000</);
  assert.match(out, /data-live="commit-sha">main</); // key absent → untouched
  assert.match(out, /data-live="modules">3</); // key absent → untouched
  assert.match(out, /"version": "0\.0\.1"/);
});

test('is idempotent', () => {
  const once = applyStaticValues(SAMPLE, DATA);
  assert.equal(applyStaticValues(once, DATA), once);
});

test('values containing $ survive replacement verbatim', () => {
  const out = applyStaticValues('<span data-live="lines">1</span>', { lines: "1$'2" });
  assert.match(out, /data-live="lines">1\$'2</);
});

test('applies cleanly to the real index.html and hits every mapped span', async () => {
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const data = JSON.parse(await readFile(new URL('../../data/site-data.json', import.meta.url), 'utf8'));
  const out = applyStaticValues(html, data);
  for (const key of ['version', 'lean-version', 'theorems', 'modules', 'scripts', 'docs', 'lines', 'admitted']) {
    const spans = out.match(new RegExp(`data-live="${key}">([^<]*)<`, 'g')) || [];
    assert.ok(spans.length > 0, `index.html has no data-live="${key}" span`);
  }
  // Committed tree must already be in sync — a diff here means someone
  // edited site-data.json without re-running scripts/apply-static-values.mjs.
  assert.equal(out, html, 'index.html static fallbacks are out of sync with data/site-data.json — run: node scripts/apply-static-values.mjs');
});

test('rewrites metric literals baked into escaped locale JSON', () => {
  // data-i18n-html swaps an element's innerHTML wholesale, so each locale
  // carries its own copy of the spans — and once carried "546 build jobs"
  // while index.html said 574.
  const locale = '{"a":"All <span data-live=\\"theorems\\">1</span> of <span data-live=\\"modules\\">2</span>"}';
  const out = applyLocaleStaticValues(locale, { theorems: 11000, modules: 311 });
  assert.equal(JSON.parse(out).a, 'All <span data-live="theorems">11,000</span> of <span data-live="modules">311</span>');
});

test('locale rewriting leaves translator-authored text alone', () => {
  // Deliberately narrower than applyStaticValues: no JSON-LD or <time> rules.
  const locale = '{"version":"keep me","when":"datetime=\\"2020-01-01T00:00:00Z\\""}';
  assert.equal(applyLocaleStaticValues(locale, { version: '9.9.9', updatedAt: '2026-01-01T00:00:00Z' }), locale);
});

test('every locale bundle is in sync with data/site-data.json', async () => {
  const root = new URL('../../', import.meta.url);
  const data = JSON.parse(await readFile(new URL('data/site-data.json', root), 'utf8'));
  const dir = new URL('locales/', root);

  for (const name of (await readdir(dir)).filter((f) => f.endsWith('.json'))) {
    const json = await readFile(new URL(name, dir), 'utf8');
    assert.equal(
      applyLocaleStaticValues(json, data), json,
      `locales/${name} metric literals are out of sync with data/site-data.json — run: node scripts/apply-static-values.mjs`
    );
  }
});

test('stamps per-subsystem figures on both surfaces', () => {
  // The architecture diagram's "N files &middot; N thms" labels. Ten of the
  // twelve had gone stale by 0.31.0 because they were typed into the markup.
  const data = { subsystems: { ipc: { modules: 66, theorems: 2758 } } };
  const markup = '<span data-live="subsystem.ipc.modules">0</span>/<span data-live="subsystem.ipc.theorems">0</span>';

  assert.equal(applyStaticValues(markup, data), '<span data-live="subsystem.ipc.modules">66</span>/<span data-live="subsystem.ipc.theorems">2,758</span>');
  assert.match(applyLocaleStaticValues(JSON.stringify({ t: markup }), data), /subsystem\.ipc\.theorems\\">2,758</);
});

test('a subsystem key is matched literally, not as a pattern', () => {
  // `.` is a regexp metacharacter; unescaped, `subsystem.ipc.modules` would
  // also match `subsystemXipcYmodules` and, worse, another subsystem's span.
  const out = applyStaticValues(
    '<span data-live="subsystemXipcYmodules">0</span>',
    { subsystems: { ipc: { modules: 66 } } }
  );
  assert.match(out, /subsystemXipcYmodules">0</);
});

test('stamps the security card figures the kernel proves', () => {
  const data = { niSteps: 35, niCrossCore: 35, enforcementOps: 44, enforcementOpsPerCore: 59 };
  const markup = [
    '<span data-live="ni-steps">0</span>',
    '<span data-live="ni-cross-core">0</span>',
    '<span data-live="enforcement-ops">0</span>',
    '<span data-live="enforcement-ops-per-core">0</span>'
  ].join('\n');

  const out = applyStaticValues(markup, data);
  assert.match(out, /data-live="ni-steps">35</);
  assert.match(out, /data-live="ni-cross-core">35</);
  assert.match(out, /data-live="enforcement-ops">44</);
  assert.match(out, /data-live="enforcement-ops-per-core">59</);
});

test('stamps line anchors on both surfaces', () => {
  const data = { sourceAnchors: { 'SeLe4n/Kernel/API.lean': { apiInvariantBundle: 150 } } };
  const link = '<a href="https://github.com/swva-technologies/seLe4n/blob/main/SeLe4n/Kernel/API.lean#L130" class="code-link"><code>apiInvariantBundle</code></a>';

  assert.match(applyStaticValues(link, data), /API\.lean#L150"/);
  assert.match(applyLocaleStaticValues(JSON.stringify({ t: link }), data), /API\.lean#L150\\"/);
});

test('every subsystem the snapshot carries has a span on the real page', async () => {
  // The inverse of the validator's check: it rejects a snapshot key the page
  // does not name, this rejects a page span the snapshot cannot fill. Between
  // them, no diagram label goes back to being hand-written.
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const data = JSON.parse(await readFile(new URL('../../data/site-data.json', import.meta.url), 'utf8'));

  for (const key of html.match(/data-live="subsystem\.[^"]+"/g) || []) {
    const [, name, field] = /subsystem\.(.+)\.(modules|theorems)"$/.exec(key);
    assert.ok(Number.isInteger(data.subsystems?.[name]?.[field]),
      `index.html paints ${key} but data/site-data.json has no subsystems.${name}.${field}`);
  }
});

const KERNEL = {
  imageRunId: 77, imageMiB: 4.34, imageBytes: 4551648, textMiB: 4.27, codeLines: 39177,
  rustLines: 38802, asmLines: 375, asmFiles: 4,
  rustCrates: [{ name: 'sele4n-hal', lines: 35491 }, { name: 'sele4n-lean-runtime', lines: 3311 }]
};

test('stamps the kernel figures, each crate\'s share and the CI run on both surfaces', () => {
  const markup = '<b data-live="kernel.image-mib">0</b> <b data-live="kernel.image-bytes">0</b> <b data-live="kernel.crate.sele4n-hal.lines">0</b>';
  assert.equal(applyStaticValues(markup, { kernel: KERNEL }),
    '<b data-live="kernel.image-mib">4.34</b> <b data-live="kernel.image-bytes">4,551,648</b> <b data-live="kernel.crate.sele4n-hal.lines">35,491</b>');
  assert.match(applyLocaleStaticValues(JSON.stringify({ t: markup }), { kernel: KERNEL }), /kernel\.image-bytes\\">4,551,648</);
  const link = '<a href="https://github.com/swva-technologies/seLe4n/actions/runs/0" data-live-href="kernel.image-run">x</a>';
  assert.match(applyStaticValues(link, { kernel: KERNEL }), /actions\/runs\/77" data-live-href/);
});

test('shows exactly one of the compiled-Lean wording and its stand-in, and stays idempotent', () => {
  const markup = '<p data-live-when="kernel.lean-lines">a</p><p data-live-unless="kernel.lean-lines">b</p>';
  const without = applyStaticValues(markup, { kernel: KERNEL });
  assert.equal(without, '<p data-live-when="kernel.lean-lines" hidden>a</p><p data-live-unless="kernel.lean-lines">b</p>');
  assert.equal(applyStaticValues(without, { kernel: KERNEL }), without);
  const withLean = applyStaticValues(without, { kernel: { ...KERNEL, leanLines: 40000 } });
  assert.equal(withLean, '<p data-live-when="kernel.lean-lines">a</p><p data-live-unless="kernel.lean-lines" hidden>b</p>');
  // Only kernel keys are addressable: anything else is left as written.
  assert.equal(applyStaticValues('<p data-live-when="theorems">x</p>', { kernel: KERNEL }), '<p data-live-when="theorems">x</p>');
});

test('site.js hydrates the same kernel keys static-values stamps', async () => {
  const site = await readFile(new URL('../../assets/js/site.js', import.meta.url), 'utf8');
  const block = /var KERNEL_LIVE_KEYS = \{([^}]*)\}/.exec(site);
  assert.ok(block, 'site.js declares KERNEL_LIVE_KEYS');
  const parsed = Object.fromEntries([...block[1].matchAll(/(\w+): "([^"]+)"/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(parsed, { ...KERNEL_LIVE_KEYS });
});

test('every kernel span on the real page is one the snapshot can fill, and every kernel crate has one', async () => {
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const data = JSON.parse(await readFile(new URL('../../data/site-data.json', import.meta.url), 'utf8'));
  const known = new Set(kernelLiveValues(data.kernel).map(([key]) => key));
  for (const [, key] of html.matchAll(/data-live(?:-when|-unless)?="(kernel\.[^"]+)"/g)) {
    assert.ok(known.has(key), `index.html names ${key}, which no kernel field maps to`);
  }
  for (const crate of data.kernel.rustCrates) {
    assert.ok(html.includes(`data-live="kernel.crate.${crate.name}.lines"`), `the snapshot links ${crate.name} into the image, and the page does not say so`);
  }
  assert.match(html, new RegExp(`actions/runs/${data.kernel.imageRunId}" data-live-href="kernel\\.image-run"`), 'the CI run link names the snapshot\'s run');
});

test('every line anchor on the real page is one the snapshot resolved', async () => {
  // A link whose label the sync could not place keeps a hand-written line
  // number; this names it rather than letting it rot unnoticed.
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const data = JSON.parse(await readFile(new URL('../../data/site-data.json', import.meta.url), 'utf8'));

  const unresolved = collectSourceAnchors(html)
    .filter(({ path, label }) => labelIdentifier(label) && !Number.isInteger(data.sourceAnchors?.[path]?.[label]))
    .map(({ path, label }) => `${path}#${label}`);

  assert.deepEqual(unresolved, [],
    'these deep links carry a hand-written line number — re-run scripts/sync-upstream.mjs, or fix the path if the declaration moved file');
});

test('every anchored deep link on the real page names the resolved revision', async () => {
  // A line number against a branch is a line number on a moving target: the
  // unpinned sync walks back from `main`'s head when that commit has no
  // readable codebase map yet, and a line resolved there is not a line on `main`.
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const data = JSON.parse(await readFile(new URL('../../data/site-data.json', import.meta.url), 'utf8'));

  const refs = new Set(
    [...html.matchAll(/\/blob\/([^/"]+)\/[^"#]+#L\d+/g)].map((match) => match[1])
  );

  assert.ok(refs.size > 0, 'index.html carries anchored deep links');
  assert.deepEqual([...refs], [data.sourceAnchorRef],
    'anchored links all name data/site-data.json#sourceAnchorRef');
});

test('the API Surface table lists every operation the snapshot counts, once each', async () => {
  // The table stopped at ID 34 while the lead above it said "All 41":
  // `operations` is counted from `OperationId`, the rows were typed by hand. The
  // rows are still hand-written (each names its implementing file), so this
  // holds them to the surface: one row entry per `OperationId` constructor, and
  // every invocation label the snapshot records (`OperationId.label?`), once
  // each. Through 0.37.33 the rows carried `OperationId.toNat` as "(ID n)";
  // WS-SX SX7 made x1's label the selector and the number internal.
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const data = JSON.parse(await readFile(new URL('../../data/site-data.json', import.meta.url), 'utf8'));

  const table = /<table class="data-table api-table">([^]*?)<\/table>/.exec(html);
  assert.ok(table, 'index.html has the API Surface table');
  const entries = [...table[1].matchAll(/<code data-op>([A-Za-z]+)<\/code>/g)].map((match) => match[1]);
  assert.equal(new Set(entries).size, entries.length, 'no operation is listed twice');
  assert.equal(entries.length, data.operations, 'one entry per operation the snapshot counts');
  const labels = [...table[1].matchAll(/\(label (\d+)\)/g)].map((match) => Number(match[1]));
  assert.deepEqual([...labels].sort((a, b) => a - b), data.invocationLabels,
    'the API table must list every invocation label exactly once (data/site-data.json#invocationLabels)');
  assert.doesNotMatch(table[1], /\(ID \d+\)/, 'operations are no longer numbered on the wire');
});

test('stamps the commit and the visible date of the footer', () => {
  // The no-JS footer read "Commit main · Updated live from repository" on a
  // page whose CSP forbids contacting the repository.
  const out = applyStaticValues(
    'Commit <span data-live="commit-sha">main</span> &middot; Updated <time data-live="updated-at" datetime="x">live from repository</time>',
    { commitSha: '96f442d', updatedAt: '2026-09-29T21:28:36.000Z' }
  );
  assert.match(out, /data-live="commit-sha">96f442d</);
  assert.match(out, /datetime="2026-09-29T21:28:36.000Z">Sep 29, 2026</);
});

test('stamps the sitemap lastmod of the snapshot-rendered pages only', () => {
  const xml = [
    '<url><loc>https://sele4n.org/</loc><lastmod>2020-01-01</lastmod></url>',
    '<url><loc>https://sele4n.org/map.html</loc>\n    <lastmod>2020-01-01</lastmod></url>',
    '<url><loc>https://sele4n.org/run.html</loc><lastmod>2020-01-01</lastmod></url>'
  ].join('\n');
  const out = applySitemapValues(xml, { generatedAt: '2026-10-05T02:24:32.670Z' });
  assert.equal((out.match(/2026-10-05/g) || []).length, 2);
  assert.match(out, /run\.html<\/loc><lastmod>2020-01-01</);
  assert.equal(applySitemapValues(out, { generatedAt: '2026-10-05T02:24:32.670Z' }), out);
});

test('the committed sitemap is in sync with data/site-data.json', async () => {
  const root = new URL('../../', import.meta.url);
  const xml = await readFile(new URL('sitemap.xml', root), 'utf8');
  const data = JSON.parse(await readFile(new URL('data/site-data.json', root), 'utf8'));
  assert.equal(applySitemapValues(xml, data), xml,
    'sitemap.xml lastmod is out of sync with data/site-data.json — run: node scripts/apply-static-values.mjs');
});
