/**
 * Static fallback synchronization for the landing page and its translations.
 *
 * Each live metric is embedded more than once: as a `data-live` span in
 * index.html (what a visitor sees before JS hydrates, or with JS disabled), in
 * the JSON-LD block that feeds search snippets, and again inside the
 * translated HTML of every locale file — `data-i18n-html` replaces an
 * element's innerHTML wholesale, so each locale carries its own copy of the
 * spans and the numbers inside them.
 *
 * Every one of those copies must mirror data/site-data.json. When they drift,
 * the wrong number is what a visitor actually reads: locale strings once said
 * "546 build jobs" while index.html said 574, and a reader who switched
 * language saw the stale figure. This module is the single place that mapping
 * lives; the sync workflow and local tooling both call it.
 *
 * The same applies to the line anchors on the page's deep links into the
 * kernel tree: see source-anchors.mjs, which resolves them, and which this
 * module applies to both surfaces alongside the metrics.
 */
import { applySourceAnchors } from './source-anchors.mjs';

/** data/site-data.json key → data-live attribute key. */
const LIVE_KEYS = Object.freeze({
  version: 'version',
  leanVersion: 'lean-version',
  theorems: 'theorems',
  modules: 'modules',
  scripts: 'scripts',
  docs: 'docs',
  lines: 'lines',
  // Counted off the verified Lean sources rather than retyped into prose. Both
  // were hand-maintained until 0.32.0 and both were wrong: the page said 30
  // syscalls against a surface of 35, and 17 `@[extern]` functions against 73.
  operations: 'operations',
  externs: 'externs',
  // The security card's two specific claims, each read from the kernel rather
  // than restated: the arity of `NonInterferenceStep` (one proof per step),
  // the cross-core theorems beside it, and the enforcement-boundary tables,
  // whose sizes the kernel proves by `rfl`. The page quoted 80, 25 and 38
  // against 35, 35 and 44.
  niSteps: 'ni-steps',
  niCrossCore: 'ni-cross-core',
  enforcementOps: 'enforcement-ops',
  enforcementOpsPerCore: 'enforcement-ops-per-core',
  // The revision every figure above was measured at. The footer shipped the
  // word "main" as its no-JS fallback, which names a moving branch on a page
  // whose statistics come from one pinned commit.
  commitSha: 'commit-sha',
  // Derived from the artifact (axiom declarations plus anything reaching
  // sorry), so it is no longer the constant it used to be. Left unstamped, a
  // no-JS view would keep claiming zero admitted proofs on the day it isn't.
  admitted: 'admitted'
});

/**
 * Per-subsystem figures, addressed as `subsystem.<key>.<field>`.
 *
 * The architecture diagram labels each layer with its module and theorem
 * counts. Those were typed into the markup until 0.32.0, and ten of the twelve
 * had gone stale — the scheduler read 46 modules against 49, information flow
 * 801 theorems against 1,680. They are projected from the canonical artifact
 * now; the `data-live` key names the subsystem so the markup still reads as
 * itself. `scripts/lib/canonical-map.mjs` owns which subsystems exist.
 */
const SUBSYSTEM_FIELDS = Object.freeze(['modules', 'theorems']);

/**
 * The kernel's own size, addressed as `kernel.<key>`: the image from the CI
 * report beside it, and the lines of code linked into it. Each crate's share
 * is `kernel.crate.<name>.lines`. The compiled Lean figures are present only
 * once the image report names the reached declarations, so the markup that
 * quotes them carries `data-live-when="kernel.lean-lines"` and the wording
 * that stands in for them `data-live-unless="kernel.lean-lines"`: exactly one
 * of the two is shown (`applyPresence`).
 */
export const KERNEL_LIVE_KEYS = Object.freeze({
  imageMiB: 'kernel.image-mib',
  imageBytes: 'kernel.image-bytes',
  textMiB: 'kernel.text-mib',
  codeLines: 'kernel.code-lines',
  rustLines: 'kernel.rust-lines',
  asmLines: 'kernel.asm-lines',
  asmFiles: 'kernel.asm-files',
  leanLines: 'kernel.lean-lines',
  leanDeclarations: 'kernel.lean-declarations',
  leanModules: 'kernel.lean-modules',
  leanInlinedLines: 'kernel.lean-inlined-lines',
  leanInlinedDeclarations: 'kernel.lean-inlined-declarations'
});

/** Where the image was measured: the kernel CI run its report came from. */
const KERNEL_RUN_URL = 'https://github.com/swva-technologies/seLe4n/actions/runs/';

/** `[liveKey, value]` for every kernel figure the snapshot carries. */
export function kernelLiveValues(kernel) {
  if (!kernel || typeof kernel !== 'object') return [];
  const keyed = Object.entries(KERNEL_LIVE_KEYS).map(([field, liveKey]) => [liveKey, kernel[field]]);
  for (const crate of Array.isArray(kernel.rustCrates) ? kernel.rustCrates : []) {
    if (crate && /^[A-Za-z0-9_-]+$/.test(String(crate.name))) keyed.push([`kernel.crate.${crate.name}.lines`, crate.lines]);
  }
  return keyed;
}

function hasValue(value) {
  return value !== undefined && value !== null && value !== '';
}

/** A live key is interpolated into a RegExp; the dots in `subsystem.ipc.modules` are literal. */
function escapeAttribute(key) {
  return String(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeReplacement(value) {
  return String(value).replace(/\$/g, '$$$$');
}

/**
 * Render a metric exactly as assets/js/site.js renders it.
 *
 * Counts are published as numbers and grouped here; `lines` is published
 * pre-grouped as a string and passes through. The two renderings must agree
 * character for character — otherwise hydration rewrites the figure in front
 * of the reader, which is how "11000" would flicker to "11,000" on load.
 */
function renderValue(value) {
  if (typeof value !== 'number') return String(value);
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Rewrite `<span data-live="key">…</span>` bodies in any text surface.
 *
 * The attribute quotes are matched as either bare `"` (HTML) or `\"` (a string
 * value inside a JSON locale file), so one substitution serves both without
 * having to parse and re-serialize the JSON.
 */
function replaceLiveValues(text, data) {
  let out = text;

  const keyed = Object.entries(LIVE_KEYS).map(([dataKey, liveKey]) => [liveKey, data[dataKey]]);

  for (const [key, entry] of Object.entries(data?.subsystems ?? {})) {
    for (const field of SUBSYSTEM_FIELDS) keyed.push([`subsystem.${key}.${field}`, entry?.[field]]);
  }
  keyed.push(...kernelLiveValues(data?.kernel));

  for (const [liveKey, value] of keyed) {
    if (!hasValue(value)) continue;
    out = out.replace(
      new RegExp(`(data-live=(?:"|\\\\")${escapeAttribute(liveKey)}(?:"|\\\\")>)[^<]*(<)`, 'g'),
      `$1${escapeReplacement(renderValue(value))}$2`
    );
  }

  return out;
}

/**
 * Rewrite the static fallback values in an index.html string from a
 * site-data.json object. Pure string → string; missing data keys leave the
 * existing markup untouched.
 */
export function applyStaticValues(html, data) {
  if (typeof html !== 'string') throw new TypeError('html must be a string');
  if (!data || typeof data !== 'object') return html;

  let out = applySourceAnchors(replaceLiveValues(html, data), data.sourceAnchors, data.sourceAnchorRef);
  out = applyPresence(out, data);

  // The CI run the image figures were read from.
  if (Number.isInteger(data?.kernel?.imageRunId) && data.kernel.imageRunId > 0) {
    out = out.replace(
      new RegExp(`(href="${escapeAttribute(KERNEL_RUN_URL)})\\d+(" data-live-href="kernel\\.image-run")`, 'g'),
      `$1${data.kernel.imageRunId}$2`
    );
  }

  if (hasValue(data.version)) {
    out = out.replace(/("version":\s*")[^"]*(")/g, `$1${escapeReplacement(data.version)}$2`);
  }

  if (hasValue(data.updatedAt)) {
    out = out.replace(
      /(data-live="updated-at" datetime=")[^"]*(")/g,
      `$1${escapeReplacement(data.updatedAt)}$2`
    );
    // The visible date, too. The fallback used to read "live from repository"
    // on a page that never contacts the repository (`connect-src 'self'`).
    const display = renderDate(data.updatedAt);
    if (display) {
      out = out.replace(
        /(data-live="updated-at" datetime="[^"]*"[^>]*>)[^<]*(<)/g,
        `$1${escapeReplacement(display)}$2`
      );
    }
  }

  return out;
}

/**
 * Show or hide the markup that depends on whether a figure is published:
 * `data-live-when="key"` is shown only when the snapshot carries `key`,
 * `data-live-unless="key"` only when it does not. The `hidden` attribute is
 * written right after the marker, so the stamping is idempotent. Only kernel
 * keys are addressable; any other key is left as written.
 */
function applyPresence(html, data) {
  const present = new Set(kernelLiveValues(data?.kernel).filter(([, value]) => hasValue(value)).map(([key]) => key));
  return html.replace(/ data-live-(when|unless)="(kernel\.[a-z0-9.-]+)"( hidden)?/g, (match, mode, key) => {
    const show = mode === 'when' ? present.has(key) : !present.has(key);
    return ` data-live-${mode}="${key}"${show ? '' : ' hidden'}`;
  });
}

/**
 * Render a date the way assets/js/site.js renders it for an English reader:
 * `toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' })`.
 * Measured in UTC, so the stamped text does not depend on where the sync ran.
 */
export function renderDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * The pages whose content the sync regenerates: the landing page renders
 * site-data.json and the code map renders map-data.json, so both change
 * whenever the snapshot does. Their sitemap `lastmod` is the snapshot's
 * `generatedAt` day; any other URL keeps its hand-maintained date.
 */
const SITEMAP_SNAPSHOT_URLS = Object.freeze(['https://sele4n.org/', 'https://sele4n.org/map.html']);

export function applySitemapValues(xml, data) {
  if (typeof xml !== 'string') throw new TypeError('xml must be a string');
  const day = typeof data?.generatedAt === 'string' ? data.generatedAt.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return xml;
  let out = xml;
  for (const url of SITEMAP_SNAPSHOT_URLS) {
    out = out.replace(
      new RegExp(`(<loc>${escapeAttribute(url)}</loc>\\s*<lastmod>)[^<]*(</lastmod>)`, 'g'),
      `$1${day}$2`
    );
  }
  return out;
}

/**
 * Rewrite the metric literals baked into a locale JSON file's translated HTML.
 *
 * Deliberately narrower than applyStaticValues: only the `data-live` span
 * bodies and the line anchors are touched. The JSON-LD and `<time datetime>`
 * rules are index.html's alone and must not be let loose on
 * translator-authored text.
 *
 * The anchors belong on both surfaces: a locale carries its own copy of every
 * link, so a line number left unstamped here sends a reader who switched
 * language to a line the English page stopped pointing at.
 */
export function applyLocaleStaticValues(json, data) {
  if (typeof json !== 'string') throw new TypeError('json must be a string');
  if (!data || typeof data !== 'object') return json;
  return applySourceAnchors(replaceLiveValues(json, data), data.sourceAnchors, data.sourceAnchorRef);
}
