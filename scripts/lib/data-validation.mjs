import { SITE_SUBSYSTEMS, subsystemNamespaces } from './canonical-map.mjs';
import { kernelBlockErrors } from './kernel-size.mjs';

function isObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function isIsoDateString(value) {
  if (typeof value !== 'string' || !value) return false;
  const ts = Date.parse(value);
  if (Number.isNaN(ts)) return false;
  return /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/.test(value);
}

/**
 * Validate one module's declaration call graph.
 *
 * Beyond the shape, this asserts that every caller key is a declaration the
 * same module's `byKind` lists carry. The runtime looks a declaration up in one
 * and then the other — `declarationIndex` comes from `byKind`, `declarationGraph`
 * from `callGraph` — so a name that appears in only one silently yields a node
 * with no calls or a call lane with no navigable target. Both projections are
 * built from the same declaration in the same pass, which is what makes this
 * checkable rather than merely hoped for.
 */
function validateCallGraph(moduleName, byKind, graph) {
  const errors = [];
  const where = `map-callgraph.json: callGraph.${moduleName}`;

  if (!isObject(graph)) return [`${where} must be an object`];

  const declared = new Set();
  if (isObject(byKind)) {
    for (const entries of Object.values(byKind)) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        const name = typeof entry === 'string' ? entry : entry?.name;
        if (typeof name === 'string' && name) declared.add(name);
      }
    }
  }

  for (const [caller, calls] of Object.entries(graph)) {
    if (!Array.isArray(calls) || !calls.length) {
      errors.push(`${where}.${caller} must be a non-empty array`);
      continue;
    }
    if (calls.some((target) => typeof target !== 'string' || !target.trim())) {
      errors.push(`${where}.${caller} must contain non-empty declaration names`);
    }
    if (!declared.has(caller)) {
      errors.push(`${where}.${caller} is not a declaration in map-data.json's symbol lists for ${moduleName}`);
    }
  }

  return errors;
}

const RUST_ITEM_KINDS = new Set(['fn', 'struct', 'enum', 'union', 'trait', 'type', 'const', 'static', 'mod', 'impl', 'macro']);
const RUST_FILE_ROLES = new Set(['lib', 'bin', 'build', 'test', 'module']);
const RUST_DEPENDENCY_TABLES = new Set(['dependencies', 'dev-dependencies', 'build-dependencies']);
const UNSAFE_COUNTERS = ['fns', 'impls', 'blocks'];

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function isUnsafeCounts(value) {
  return isObject(value) && UNSAFE_COUNTERS.every((key) => isNonNegativeInteger(value[key]));
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

/**
 * Validate the bundled Rust crate inventory (`map-data.json#rust`).
 *
 * The block is optional — a snapshot produced before the inventory existed, or
 * a live canonical refresh, carries none — but when present it must be
 * internally consistent and must describe files the snapshot's own `files`
 * inventory lists. The runtime renders the crates from this block alone, so a
 * crate pointing at a path outside the tree would render a link to nothing.
 *
 * The counts the cards show are reconciled here against the per-file lists:
 * `items` is the number of counted-kind (not `impl`) items outside test code,
 * `testItems` the number flagged `test: true`, and `unsafe` / `testUnsafe`
 * are the per-file sums, counter by counter.
 */
function validateRustInventory(rust, files) {
  const errors = [];
  const where = 'map-data.json: rust';
  if (!isObject(rust)) return [`${where} must be an object`];
  if (!Array.isArray(rust.crates)) return [`${where}.crates must be an array`];
  if (!Array.isArray(rust.members)) errors.push(`${where}.members must be an array`);
  if (rust.workspaceManifest !== undefined && typeof rust.workspaceManifest !== 'string') {
    errors.push(`${where}.workspaceManifest must be a string`);
  }

  const knownFiles = new Set(Array.isArray(files) ? files : []);
  const seenNames = new Set();
  const crateNames = new Set(rust.crates.map((crate) => crate?.name).filter((name) => typeof name === 'string'));

  rust.crates.forEach((crate, index) => {
    const label = `${where}.crates[${index}]`;
    if (!isObject(crate)) { errors.push(`${label} must be an object`); return; }
    if (typeof crate.name !== 'string' || !crate.name.trim()) { errors.push(`${label}.name must be a non-empty string`); return; }
    if (seenNames.has(crate.name)) errors.push(`${label}: duplicate crate ${crate.name}`);
    seenNames.add(crate.name);

    if (typeof crate.path !== 'string' || !crate.path.trim()) errors.push(`${label}.path must be a non-empty string`);
    if (typeof crate.manifest !== 'string' || !crate.manifest.trim()) errors.push(`${label}.manifest must be a non-empty string`);
    else if (knownFiles.size && !knownFiles.has(crate.manifest)) errors.push(`${label}.manifest ${crate.manifest} is not in files[]`);

    for (const key of ['sourceFiles', 'lines', 'codeLines', 'testCodeLines', 'items', 'publicItems', 'testItems']) {
      if (!isNonNegativeInteger(crate[key])) errors.push(`${label}.${key} must be a non-negative integer`);
    }
    if (typeof crate.deniesUnsafe !== 'boolean') errors.push(`${label}.deniesUnsafe must be a boolean`);
    for (const key of ['unsafe', 'testUnsafe']) {
      if (!isUnsafeCounts(crate[key])) errors.push(`${label}.${key} must carry integer fns/impls/blocks counts`);
    }
    for (const key of ['dependencies', 'internalDependencies', 'externalDependencies', 'devDependencies', 'buildDependencies', 'features']) {
      if (!isStringArray(crate[key])) errors.push(`${label}.${key} must be an array of strings`);
    }
    if (!Array.isArray(crate.targetDependencies)) {
      errors.push(`${label}.targetDependencies must be an array`);
    } else {
      crate.targetDependencies.forEach((entry, entryIndex) => {
        const entryLabel = `${label}.targetDependencies[${entryIndex}]`;
        if (!isObject(entry) || typeof entry.cfg !== 'string' || !entry.cfg.trim()) errors.push(`${entryLabel}.cfg must be a non-empty string`);
        if (!isObject(entry) || !RUST_DEPENDENCY_TABLES.has(entry.table)) errors.push(`${entryLabel}.table must name a dependency table`);
        if (!isObject(entry) || !isStringArray(entry.names)) errors.push(`${entryLabel}.names must be an array of strings`);
      });
    }
    if (!Array.isArray(crate.optionalDependencies)) {
      errors.push(`${label}.optionalDependencies must be an array`);
    } else {
      crate.optionalDependencies.forEach((entry, entryIndex) => {
        const entryLabel = `${label}.optionalDependencies[${entryIndex}]`;
        if (!entry || typeof entry.package !== 'string' || !entry.package.trim()) errors.push(`${entryLabel}.package must be a non-empty string`);
        if (!entry || typeof entry.internal !== 'boolean') errors.push(`${entryLabel}.internal must be a boolean`);
        if (!entry || !isStringArray(entry.features)) errors.push(`${entryLabel}.features must be an array of strings`);
      });
    }
    if (Array.isArray(crate.internalDependencies)) {
      for (const dep of crate.internalDependencies) {
        if (!crateNames.has(dep)) errors.push(`${label}.internalDependencies names unknown crate ${dep}`);
      }
    }

    if (!Array.isArray(crate.files)) { errors.push(`${label}.files must be an array`); return; }
    if (isNonNegativeInteger(crate.sourceFiles) && crate.sourceFiles !== crate.files.length) {
      errors.push(`${label}.sourceFiles says ${crate.sourceFiles} but files[] has ${crate.files.length}`);
    }

    let itemTotal = 0;
    let publicTotal = 0;
    let testTotal = 0;
    let lineTotal = 0;
    let codeLineTotal = 0;
    let testCodeLineTotal = 0;
    const unsafeTotal = { fns: 0, impls: 0, blocks: 0 };
    const testUnsafeTotal = { fns: 0, impls: 0, blocks: 0 };
    crate.files.forEach((file, fileIndex) => {
      const fileLabel = `${label}.files[${fileIndex}]`;
      if (!isObject(file)) { errors.push(`${fileLabel} must be an object`); return; }
      if (typeof file.path !== 'string' || !file.path.trim()) { errors.push(`${fileLabel}.path must be a non-empty string`); return; }
      if (knownFiles.size && !knownFiles.has(file.path)) errors.push(`${fileLabel}.path ${file.path} is not in files[]`);
      if (typeof crate.path === 'string' && !file.path.startsWith(`${crate.path}/`)) {
        errors.push(`${fileLabel}.path ${file.path} lies outside crate ${crate.path}`);
      }
      if (typeof file.relativePath !== 'string') errors.push(`${fileLabel}.relativePath must be a string`);
      if (typeof file.modulePath !== 'string') errors.push(`${fileLabel}.modulePath must be a string`);
      if (file.reachable !== undefined && typeof file.reachable !== 'boolean') {
        errors.push(`${fileLabel}.reachable must be a boolean when present`);
      }
      if (file.target !== undefined && (typeof file.target !== 'string' || !file.target.trim())) {
        errors.push(`${fileLabel}.target must be a non-empty string when present`);
      }
      if (file.testOnly !== undefined && typeof file.testOnly !== 'boolean') {
        errors.push(`${fileLabel}.testOnly must be a boolean when present`);
      }
      if (file.targetName !== undefined && (typeof file.targetName !== 'string' || !file.targetName.trim())) {
        errors.push(`${fileLabel}.targetName must be a non-empty string when present`);
      }
      if (!RUST_FILE_ROLES.has(file.role)) errors.push(`${fileLabel}.role ${JSON.stringify(file.role)} is not a known role`);
      /* `testOnly` is wider than the role, never narrower: it is reached
         through a test-only declaration, and every test target is. A test
         target the snapshot calls production would put test code on a map
         whose subject is production code. */
      if (file.role === 'test' && file.testOnly === false) {
        errors.push(`${fileLabel} is a test target but testOnly is false`);
      }
      /* Only a root has a target name; a module is addressed by its module
         path, and naming one would put a Cargo target in the address of
         something Cargo does not build. */
      if (file.targetName !== undefined && file.role === 'module') {
        errors.push(`${fileLabel}.targetName is set on a module, which is no Cargo target`);
      }
      for (const key of ['lines', 'codeLines', 'testCodeLines', 'productionItems', 'publicItems', 'testItems']) {
        if (!isNonNegativeInteger(file[key])) errors.push(`${fileLabel}.${key} must be a non-negative integer`);
      }
      for (const key of ['unsafe', 'testUnsafe']) {
        if (!isUnsafeCounts(file[key])) errors.push(`${fileLabel}.${key} must carry integer fns/impls/blocks counts`);
      }
      if (!Array.isArray(file.items)) { errors.push(`${fileLabel}.items must be an array`); return; }
      let flagged = 0;
      let counted = 0;
      file.items.forEach((item, itemIndex) => {
        const itemLabel = `${fileLabel}.items[${itemIndex}]`;
        if (!isObject(item)) { errors.push(`${itemLabel} must be an object`); return; }
        if (!RUST_ITEM_KINDS.has(item.kind)) errors.push(`${itemLabel}.kind ${JSON.stringify(item.kind)} is not a known item kind`);
        if (typeof item.name !== 'string' || !item.name.trim()) errors.push(`${itemLabel}.name must be a non-empty string`);
        if (!Number.isInteger(item.line) || item.line < 1) errors.push(`${itemLabel}.line must be a positive integer`);
        if (typeof item.visibility !== 'string' || !/^(?:private|pub|pub\([^)]+\))$/.test(item.visibility)) {
          errors.push(`${itemLabel}.visibility ${JSON.stringify(item.visibility)} is not a visibility`);
        }
        if (item.test !== undefined && item.test !== true) errors.push(`${itemLabel}.test must be true when present`);
        // `exported` is reachability, not syntax: an item can only be exported
        // if it is also syntactically `pub`, so a flag on a private item means
        // the scanner and the snapshot disagree about what is public API — and
        // the boundary index trusts this flag to decide what crosses the seam.
        if (item.exported !== undefined && typeof item.exported !== 'boolean') {
          errors.push(`${itemLabel}.exported must be a boolean when present`);
        }
        if (item.exported === true && !/^pub\b/.test(String(item.visibility ?? ''))) {
          errors.push(`${itemLabel} is marked exported but its visibility is ${JSON.stringify(item.visibility)}`);
        }
        if (item.test === true) flagged += 1;
        else if (item.kind !== 'impl') counted += 1;
      });
      // The counts the cards show must agree with the listed items: test
      // items with the flags, production items with the counted kinds.
      if (isNonNegativeInteger(file.testItems) && file.testItems !== flagged) {
        errors.push(`${fileLabel}.testItems says ${file.testItems} but ${flagged} item(s) are flagged test`);
      }
      if (isNonNegativeInteger(file.productionItems) && file.productionItems !== counted) {
        errors.push(`${fileLabel}.productionItems says ${file.productionItems} but ${counted} counted item(s) are outside test code`);
      }
      if (isNonNegativeInteger(file.publicItems) && isNonNegativeInteger(file.productionItems) && file.publicItems > file.productionItems) {
        errors.push(`${fileLabel}.publicItems says ${file.publicItems} but only ${file.productionItems} production item(s) exist`);
      }
      itemTotal += isNonNegativeInteger(file.productionItems) ? file.productionItems : 0;
      publicTotal += isNonNegativeInteger(file.publicItems) ? file.publicItems : 0;
      testTotal += isNonNegativeInteger(file.testItems) ? file.testItems : 0;
      lineTotal += isNonNegativeInteger(file.lines) ? file.lines : 0;
      codeLineTotal += isNonNegativeInteger(file.codeLines) ? file.codeLines : 0;
      testCodeLineTotal += isNonNegativeInteger(file.testCodeLines) ? file.testCodeLines : 0;
      // A code line is a physical line; the two counters split the lines that
      // carry code between production and test, so they cannot exceed it.
      if (isNonNegativeInteger(file.lines) && isNonNegativeInteger(file.codeLines) && isNonNegativeInteger(file.testCodeLines)
        && file.codeLines + file.testCodeLines > file.lines) {
        errors.push(`${fileLabel} counts ${file.codeLines + file.testCodeLines} code line(s) in ${file.lines} physical line(s)`);
      }
      if (isUnsafeCounts(file.unsafe)) for (const key of UNSAFE_COUNTERS) unsafeTotal[key] += file.unsafe[key];
      if (isUnsafeCounts(file.testUnsafe)) for (const key of UNSAFE_COUNTERS) testUnsafeTotal[key] += file.testUnsafe[key];
    });

    if (isNonNegativeInteger(crate.items) && crate.items !== itemTotal) errors.push(`${label}.items says ${crate.items} but files sum to ${itemTotal}`);
    if (isNonNegativeInteger(crate.publicItems) && crate.publicItems !== publicTotal) errors.push(`${label}.publicItems says ${crate.publicItems} but files sum to ${publicTotal}`);
    if (isNonNegativeInteger(crate.testItems) && crate.testItems !== testTotal) errors.push(`${label}.testItems says ${crate.testItems} but files sum to ${testTotal}`);
    if (isNonNegativeInteger(crate.lines) && crate.lines !== lineTotal) errors.push(`${label}.lines says ${crate.lines} but files sum to ${lineTotal}`);
    if (isNonNegativeInteger(crate.codeLines) && crate.codeLines !== codeLineTotal) errors.push(`${label}.codeLines says ${crate.codeLines} but files sum to ${codeLineTotal}`);
    if (isNonNegativeInteger(crate.testCodeLines) && crate.testCodeLines !== testCodeLineTotal) errors.push(`${label}.testCodeLines says ${crate.testCodeLines} but files sum to ${testCodeLineTotal}`);
    if (isUnsafeCounts(crate.unsafe)) {
      for (const key of UNSAFE_COUNTERS) {
        if (crate.unsafe[key] !== unsafeTotal[key]) errors.push(`${label}.unsafe.${key} says ${crate.unsafe[key]} but files sum to ${unsafeTotal[key]}`);
      }
    }
    if (isUnsafeCounts(crate.testUnsafe)) {
      for (const key of UNSAFE_COUNTERS) {
        if (crate.testUnsafe[key] !== testUnsafeTotal[key]) errors.push(`${label}.testUnsafe.${key} says ${crate.testUnsafe[key]} but files sum to ${testUnsafeTotal[key]}`);
      }
    }
  });

  return errors;
}

function isValidSymbolEntry(entry) {
  if (typeof entry === 'string') return entry.trim().length > 0;
  if (!isObject(entry)) return false;
  if (typeof entry.name !== 'string' || !entry.name.trim()) return false;
  if (entry.line !== undefined && (!Number.isInteger(entry.line) || entry.line < 0)) return false;
  return true;
}

/**
 * Provenance the snapshot must carry, and the exact value each must hold.
 *
 * These are the fields that make "this came from the canonical artifact" a
 * checkable claim rather than a comment. The landing page once shipped figures
 * derived from a README table and a bytes-per-line estimate while the schema
 * validated perfectly, because nothing asserted where the numbers came from.
 */
const REQUIRED_PROVENANCE = Object.freeze({
  sourceRepo: 'swva-technologies/seLe4n',
  sourceRef: 'main',
  metricsSource: 'docs/codebase_map.json',
  // Production Lean only: theorems, lines and modules describe one corpus.
  metricsScope: 'production'
});

export function validateSiteDataObject(data) {
  const errors = [];
  if (!isObject(data)) return ['site-data.json: root must be an object'];

  const requiredString = [
    'version', 'leanVersion', 'lines', 'commitSha', 'generatedAt',
    'schemaVersion', 'sourceDigest'
  ];
  const requiredNumber = ['modules', 'theorems', 'operations', 'externs', 'scripts', 'docs', 'admitted',
    'niSteps', 'niCrossCore', 'enforcementOps', 'enforcementOpsPerCore'];

  for (const key of requiredString) {
    if (typeof data[key] !== 'string') errors.push(`site-data.json: expected string at ${key}`);
  }

  for (const [key, expected] of Object.entries(REQUIRED_PROVENANCE)) {
    if (data[key] !== expected) {
      errors.push(`site-data.json: ${key} must be ${JSON.stringify(expected)}, got ${JSON.stringify(data[key])}`);
    }
  }

  // `lines` is the one metric published pre-grouped, so the no-JS fallback and
  // the hydrated value render identically. Anything else means it was written
  // by something other than the sync script.
  if (typeof data.lines === 'string' && !/^\d{1,3}(?:,\d{3})*$/.test(data.lines)) {
    errors.push(`site-data.json: lines must be a comma-grouped integer, got ${JSON.stringify(data.lines)}`);
  }

  // The commit the statistics were measured at, from the artifact's own
  // repository.head — not whatever happened to be at the tip of the branch.
  if (typeof data.commitSha === 'string' && !/^[0-9a-f]{7,40}$/.test(data.commitSha)) {
    errors.push(`site-data.json: commitSha must be a hexadecimal commit id, got ${JSON.stringify(data.commitSha)}`);
  }

  if (typeof data.sourceDigest === 'string' && !/^[0-9a-f]{64}$/.test(data.sourceDigest)) {
    errors.push('site-data.json: sourceDigest must be the artifact\'s sha256 source digest');
  }
  // `OperationId.label?` of every labelled operation, ascending: what the API
  // table's labels are held to (WS-SX SX7). Positive, none repeated, no more
  // labels than operations (the IPC operations and the yield take none).
  const labels = data.invocationLabels;
  if (!Array.isArray(labels) || labels.length === 0 || labels.some((n) => !Number.isInteger(n) || n <= 0)) {
    errors.push('site-data.json: invocationLabels must be a non-empty array of positive integers');
  } else {
    if (labels.length > data.operations) {
      errors.push(`site-data.json: invocationLabels lists ${labels.length} label(s) for ${data.operations} operation(s)`);
    }
    if (labels.some((n, i) => i > 0 && n <= labels[i - 1])) {
      errors.push('site-data.json: invocationLabels must be strictly ascending');
    }
  }
  for (const key of requiredNumber) {
    if (typeof data[key] !== 'number' || Number.isNaN(data[key])) {
      errors.push(`site-data.json: expected number at ${key}`);
    } else if (!Number.isInteger(data[key])) {
      errors.push(`site-data.json: expected integer at ${key}, got ${data[key]}`);
    } else if (data[key] < 0) {
      errors.push(`site-data.json: ${key} must be non-negative`);
    }
  }

  if (typeof data.generatedAt === 'string' && !isIsoDateString(data.generatedAt)) {
    errors.push('site-data.json: generatedAt must be an ISO-8601 UTC timestamp');
  }

  if (data.updatedAt !== undefined && data.updatedAt !== '' && !isIsoDateString(data.updatedAt)) {
    errors.push('site-data.json: updatedAt must be empty or an ISO-8601 UTC timestamp');
  }

  errors.push(...subsystemErrors(data.subsystems));
  errors.push(...sourceAnchorErrors(data.sourceAnchors));
  errors.push(...kernelBlockErrors(data.kernel));

  // The revision the anchor lines were resolved against, written into every
  // anchored href. A branch name here would put a line number on a moving
  // target, which is the failure the anchors exist to prevent.
  if (data.sourceAnchorRef !== undefined && !/^[0-9a-f]{7,40}$/.test(String(data.sourceAnchorRef))) {
    errors.push('site-data.json: sourceAnchorRef must be a commit id, not a branch name');
  }

  return errors;
}

/**
 * The architecture diagram's per-layer figures.
 *
 * Every layer named in `SITE_SUBSYSTEMS` must be present: the page paints one
 * span per layer, and a key the snapshot drops leaves whatever literal was
 * last stamped there, which is the silent staleness this replaced.
 */
function subsystemErrors(subsystems) {
  const errors = [];
  if (!isObject(subsystems)) return ['site-data.json: subsystems must be an object'];

  for (const { key } of SITE_SUBSYSTEMS) {
    const entry = subsystems[key];
    if (!isObject(entry)) {
      errors.push(`site-data.json: subsystems.${key} is missing — the architecture diagram paints a span for it`);
      continue;
    }
    for (const field of ['modules', 'theorems']) {
      if (!Number.isInteger(entry[field]) || entry[field] < 0) {
        errors.push(`site-data.json: subsystems.${key}.${field} must be a non-negative integer`);
      }
    }
  }

  for (const key of Object.keys(subsystems)) {
    if (!SITE_SUBSYSTEMS.some((subsystem) => subsystem.key === key)) {
      errors.push(`site-data.json: subsystems.${key} is not a subsystem the page names — add it to SITE_SUBSYSTEMS or drop it`);
    }
  }

  return errors;
}

/**
 * Resolved line anchors: `path → label → line`.
 *
 * A line of 0 or a non-integer would be stamped into a link as `#L0`, so the
 * shape is checked rather than trusted. Which links exist is the page's
 * business, not this file's — the sync discovers them by reading the page.
 */
function sourceAnchorErrors(anchors) {
  const errors = [];
  if (anchors === undefined) return errors;
  if (!isObject(anchors)) return ['site-data.json: sourceAnchors must be an object'];

  for (const [path, labels] of Object.entries(anchors)) {
    if (!isObject(labels)) {
      errors.push(`site-data.json: sourceAnchors[${JSON.stringify(path)}] must map labels to line numbers`);
      continue;
    }
    for (const [label, line] of Object.entries(labels)) {
      if (!Number.isInteger(line) || line < 1) {
        errors.push(`site-data.json: sourceAnchors[${JSON.stringify(path)}][${JSON.stringify(label)}] must be a 1-based line number`);
      }
    }
  }

  return errors;
}

export function validateMapDataObject(data) {
  const errors = [];
  if (!isObject(data)) return ['map-data.json: root must be an object'];

  if (!Array.isArray(data.files)) errors.push('map-data.json: files must be an array');
  if (!Array.isArray(data.modules)) errors.push('map-data.json: modules must be an array');
  if (!isObject(data.moduleMap)) errors.push('map-data.json: moduleMap must be an object');
  if (!isObject(data.moduleMeta)) errors.push('map-data.json: moduleMeta must be an object');
  // Derived indexes are not shipped: the runtime rebuilds the reverse import
  // edges from importsFrom, and these two keys were 63 KB of the bundle.
  if (data.importsTo !== undefined) errors.push('map-data.json: importsTo is derived by the runtime and must not be shipped');
  if (!isObject(data.importsFrom)) errors.push('map-data.json: importsFrom must be an object');
  if (!isObject(data.externalImportsFrom)) errors.push('map-data.json: externalImportsFrom must be an object');
  if (typeof data.commitSha !== 'string') errors.push('map-data.json: commitSha must be a string');
  if (typeof data.generatedAt !== 'string') errors.push('map-data.json: generatedAt must be a string');

  // Provenance, so validateCrossFile can prove both snapshots came from one
  // pipeline run rather than from two scripts that happened to agree.
  if (data.metricsSource !== REQUIRED_PROVENANCE.metricsSource) {
    errors.push(`map-data.json: metricsSource must be ${JSON.stringify(REQUIRED_PROVENANCE.metricsSource)}, got ${JSON.stringify(data.metricsSource)}`);
  }
  if (typeof data.sourceDigest !== 'string' || !/^[0-9a-f]{64}$/.test(data.sourceDigest)) {
    errors.push('map-data.json: sourceDigest must be the canonical artifact\'s sha256 source digest');
  }

  if (typeof data.generatedAt === 'string' && data.generatedAt && !isIsoDateString(data.generatedAt)) {
    errors.push('map-data.json: generatedAt must be empty or an ISO-8601 UTC timestamp');
  }

  if (!Array.isArray(data.modules)) return errors;

  const modulesSet = new Set();
  for (const moduleName of data.modules) {
    if (typeof moduleName !== 'string' || !moduleName.trim()) {
      errors.push('map-data.json: modules must contain non-empty strings');
      continue;
    }
    if (modulesSet.has(moduleName)) errors.push(`map-data.json: duplicate module ${moduleName}`);
    modulesSet.add(moduleName);
  }

  if (isObject(data.moduleMap)) {
    for (const moduleName of data.modules) {
      if (!(moduleName in data.moduleMap)) {
        errors.push(`map-data.json: moduleMap missing entry for ${moduleName}`);
        continue;
      }
      // The map graphs exactly the published production scope: nothing under
      // tests/, and nothing from the in-tree testing framework.
      const path = String(data.moduleMap[moduleName] ?? '');
      if (path.startsWith('tests/') || path.startsWith('SeLe4n/Testing/')) {
        errors.push(`map-data.json: module ${moduleName} (${path}) lies outside the production scope`);
      }
    }
  }

  if (isObject(data.importsFrom)) {
    for (const [moduleName, deps] of Object.entries(data.importsFrom)) {
      if (!modulesSet.has(moduleName)) errors.push(`map-data.json: importsFrom has unknown module ${moduleName}`);
      if (!Array.isArray(deps)) {
        errors.push(`map-data.json: importsFrom.${moduleName} must be an array`);
        continue;
      }

      for (const dep of deps) {
        if (!modulesSet.has(dep)) errors.push(`map-data.json: importsFrom.${moduleName} references unknown module ${dep}`);
      }
    }
  }

  if (isObject(data.moduleMeta)) {
    for (const moduleName of data.modules) {
      const meta = data.moduleMeta[moduleName];
      if (!isObject(meta)) {
        errors.push(`map-data.json: moduleMeta missing object for ${moduleName}`);
        continue;
      }

      // A module's half of an Operations/Invariant pair is a fact about its
      // name, which the runtime reads off the name (`proofSide` in map.js).
      // A shipped copy was the sync's own reading — hub files only — and the
      // runtime preferred it over its own, so the two could not be told apart.
      for (const key of ['kind', 'base']) {
        if (meta[key] !== undefined) {
          errors.push(`map-data.json: moduleMeta.${moduleName}.${key} is derived from the module name and must not be shipped`);
        }
      }

      if (!isObject(meta.symbols)) continue;

      // The theorem and function shortcuts were exact copies of byKind lists
      // the runtime derives them from; shipping them again doubles ~1 MB.
      for (const kind of ['theorems', 'functions']) {
        if (meta.symbols[kind] !== undefined) {
          errors.push(`map-data.json: moduleMeta.${moduleName}.symbols.${kind} duplicates byKind and must not be shipped`);
        }
      }

      if (meta.symbols.byKind !== undefined) {
        if (!isObject(meta.symbols.byKind)) {
          errors.push(`map-data.json: moduleMeta.${moduleName}.symbols.byKind must be an object`);
        } else {
          for (const [kind, entries] of Object.entries(meta.symbols.byKind)) {
            if (!Array.isArray(entries)) {
              errors.push(`map-data.json: moduleMeta.${moduleName}.symbols.byKind.${kind} must be an array`);
              continue;
            }
            if (!entries.length) {
              errors.push(`map-data.json: moduleMeta.${moduleName}.symbols.byKind.${kind} is empty; omit kinds a module does not declare`);
              continue;
            }
            for (const entry of entries) {
              if (!isValidSymbolEntry(entry)) {
                errors.push(`map-data.json: invalid symbol entry in moduleMeta.${moduleName}.symbols.byKind.${kind}`);
                break;
              }
            }
          }
        }
      }

      // The call graph lives in map-callgraph.json, which the declaration
      // view loads on first use; a copy here would be downloaded twice.
      if (meta.symbols.callGraph !== undefined) {
        errors.push(`map-data.json: moduleMeta.${moduleName}.symbols.callGraph belongs in map-callgraph.json`);
      }
    }
  }

  if (isObject(data.moduleMeta)) {
    for (const key of Object.keys(data.moduleMeta)) {
      if (!modulesSet.has(key)) {
        errors.push(`map-data.json: moduleMeta contains orphaned entry ${key} not in modules array`);
      }
    }
  }


  if (data.rust !== undefined) errors.push(...validateRustInventory(data.rust, data.files));
  return errors;
}

/**
 * Validate data/map-callgraph.json on its own: provenance and shape. Whether
 * its callers are declarations of the snapshot is a cross-file question
 * (validateCrossFile), because the symbol lists live in map-data.json.
 */
export function validateCallGraphDataObject(data) {
  const errors = [];
  if (!isObject(data)) return ['map-callgraph.json: root must be an object'];
  if (typeof data.commitSha !== 'string' || !/^[0-9a-f]{7,40}$/.test(data.commitSha)) {
    errors.push('map-callgraph.json: commitSha must be a hexadecimal commit id');
  }
  if (data.metricsSource !== REQUIRED_PROVENANCE.metricsSource) {
    errors.push(`map-callgraph.json: metricsSource must be ${JSON.stringify(REQUIRED_PROVENANCE.metricsSource)}, got ${JSON.stringify(data.metricsSource)}`);
  }
  if (typeof data.sourceDigest !== 'string' || !/^[0-9a-f]{64}$/.test(data.sourceDigest)) {
    errors.push('map-callgraph.json: sourceDigest must be the canonical artifact\'s sha256 source digest');
  }
  if (typeof data.generatedAt !== 'string' || (data.generatedAt && !isIsoDateString(data.generatedAt))) {
    errors.push('map-callgraph.json: generatedAt must be empty or an ISO-8601 UTC timestamp');
  }
  if (!isObject(data.callGraph)) {
    errors.push('map-callgraph.json: callGraph must be an object');
    return errors;
  }
  // The declaration flowchart is driven entirely by this graph. Without it
  // the map still renders modules and imports, so a regression that emptied
  // it would be invisible until someone opened a declaration.
  if (!Object.keys(data.callGraph).length) {
    errors.push('map-callgraph.json: callGraph is empty — the declaration call graph is missing');
  }
  return errors;
}

/** Every module that lists each declaration name, over the snapshot's byKind lists. */
function declarationModulesByName(mapData) {
  const listedIn = new Map();
  for (const moduleName of Array.isArray(mapData.modules) ? mapData.modules : []) {
    const byKind = mapData.moduleMeta?.[moduleName]?.symbols?.byKind;
    if (!isObject(byKind)) continue;
    for (const entries of Object.values(byKind)) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        const name = typeof entry === 'string' ? entry : entry?.name;
        if (typeof name !== 'string' || !name) continue;
        if (!listedIn.has(name)) listedIn.set(name, new Set());
        listedIn.get(name).add(moduleName);
      }
    }
  }
  return listedIn;
}

/**
 * Every call target must land on exactly one listed declaration, the way the
 * runtime reads it: `Module#name` names a module that lists `name`; a bare
 * name is listed by the caller's own module or by exactly one module. The
 * sync resolves targets upstream by full name and writes them so; a bare name
 * two other modules list would be placed by the runtime's import heuristic,
 * which is the guess the full names exist to remove.
 */
function callTargetErrors(moduleName, graph, listedIn) {
  const errors = [];
  if (!isObject(graph)) return errors;
  for (const [caller, calls] of Object.entries(graph)) {
    if (!Array.isArray(calls)) continue;
    for (const target of calls) {
      if (typeof target !== 'string' || !target) continue;
      const hash = target.indexOf('#');
      const where = `map-callgraph.json: callGraph.${moduleName}.${caller} → ${target}`;
      if (hash > 0) {
        const targetModule = target.slice(0, hash);
        if (!listedIn.get(target.slice(hash + 1))?.has(targetModule)) {
          errors.push(`${where} names a declaration ${targetModule} does not list`);
        }
        continue;
      }
      const modules = listedIn.get(target);
      if (!modules) {
        errors.push(`${where} is not a declaration any module lists`);
      } else if (!modules.has(moduleName) && modules.size !== 1) {
        errors.push(`${where} is listed by ${modules.size} modules and does not say which`);
      }
    }
  }
  return errors;
}

/**
 * The call graph against the snapshot it was split from: one revision, one
 * digest, only modules the snapshot graphs, and every caller a declaration
 * that module's byKind lists carry (the runtime resolves a declaration
 * through one and its calls through the other).
 */
function callGraphCrossFileErrors(mapData, callGraphData) {
  const errors = [];
  if (!isObject(callGraphData)) return errors;
  if (callGraphData.commitSha !== mapData.commitSha) {
    errors.push(`cross-file: map-callgraph commitSha ${String(callGraphData.commitSha).slice(0, 7)} does not match map-data ${String(mapData.commitSha).slice(0, 7)} — re-run scripts/sync-upstream.mjs`);
  }
  if (callGraphData.sourceDigest !== mapData.sourceDigest) {
    errors.push('cross-file: map-data and map-callgraph record different canonical source digests — they were not built from one checkout');
  }
  if (!isObject(callGraphData.callGraph)) return errors;
  const modules = new Set(Array.isArray(mapData.modules) ? mapData.modules : []);
  const listedIn = declarationModulesByName(mapData);
  for (const [moduleName, graph] of Object.entries(callGraphData.callGraph)) {
    if (!modules.has(moduleName)) {
      errors.push(`cross-file: map-callgraph names module ${moduleName}, which map-data does not graph`);
      continue;
    }
    const byKind = mapData.moduleMeta?.[moduleName]?.symbols?.byKind;
    errors.push(...validateCallGraph(moduleName, byKind, graph));
    errors.push(...callTargetErrors(moduleName, graph, listedIn));
  }
  return errors;
}

/**
 * Assert the bundled snapshots came out of one pipeline run.
 *
 * They used to be produced by separate scripts fetching upstream
 * independently, and they drifted: site-data was generated at one commit and
 * map-data at another, so the landing page and the code map quoted different
 * module and theorem counts for the same kernel. Both snapshots now record the
 * revision and the canonical source digest they were built from, which makes
 * "one pipeline" a property CI can check rather than a convention.
 */
export function validateCrossFile(siteData, mapData, callGraphData) {
  const errors = [];
  if (!isObject(siteData) || !isObject(mapData)) return errors;

  if (typeof siteData.commitSha === 'string' && typeof mapData.commitSha === 'string') {
    // site-data abbreviates the commit for display; map-data keeps it in full.
    if (!mapData.commitSha.startsWith(siteData.commitSha)) {
      errors.push(`cross-file: site-data commitSha ${siteData.commitSha} does not match map-data ${mapData.commitSha.slice(0, 7)} — re-run scripts/sync-upstream.mjs`);
    }
  }

  if (siteData.sourceDigest !== mapData.sourceDigest) {
    errors.push('cross-file: site-data and map-data record different canonical source digests — they were not built from one checkout');
  }

  if (siteData.metricsSource !== mapData.metricsSource) {
    errors.push('cross-file: site-data and map-data name different canonical metrics sources');
  }

  // The map graphs exactly the production corpus the landing page counts, so a
  // divergence here is the two pages disagreeing about the same kernel.
  if (Number.isInteger(siteData.modules) && Array.isArray(mapData.modules)
      && siteData.modules !== mapData.modules.length) {
    errors.push(`cross-file: site-data reports ${siteData.modules} modules but map-data graphs ${mapData.modules.length}`);
  }

  if (Number.isInteger(siteData.theorems) && isObject(mapData.moduleMeta)) {
    const mapped = Object.values(mapData.moduleMeta)
      .reduce((total, meta) => total + (isObject(meta) && Number.isInteger(meta.theorems) ? meta.theorems : 0), 0);
    if (mapped !== siteData.theorems) {
      errors.push(`cross-file: site-data reports ${siteData.theorems} theorems but map-data modules sum to ${mapped}`);
    }
  }

  errors.push(...subsystemCrossFileErrors(siteData.subsystems, mapData));
  if (callGraphData !== undefined) errors.push(...callGraphCrossFileErrors(mapData, callGraphData));

  return errors;
}

/**
 * Reconcile each architecture-diagram figure against the graphed modules.
 *
 * The same guarantee the headline counts get, one namespace at a time: the
 * landing page and the code map describe one kernel, so a layer the diagram
 * calls 24 modules is 24 modules in the graph. Both are projected from the
 * artifact in the same run, which is what makes this checkable — and a
 * mismatch means the snapshots were not built together.
 */
function subsystemCrossFileErrors(subsystems, mapData) {
  const errors = [];
  if (!isObject(subsystems) || !Array.isArray(mapData.modules) || !isObject(mapData.moduleMeta)) return errors;

  for (const subsystem of SITE_SUBSYSTEMS) {
    const { key } = subsystem;
    const namespaces = subsystemNamespaces(subsystem);
    const namespace = namespaces.join(' + ');
    const entry = subsystems[key];
    if (!isObject(entry)) continue;

    const members = mapData.modules.filter((name) => typeof name === 'string'
      && namespaces.some((ns) => name === ns || name.startsWith(`${ns}.`)));
    const theorems = members.reduce((total, name) => {
      const meta = mapData.moduleMeta[name];
      return total + (isObject(meta) && Number.isInteger(meta.theorems) ? meta.theorems : 0);
    }, 0);

    if (Number.isInteger(entry.modules) && entry.modules !== members.length) {
      errors.push(`cross-file: site-data reports ${entry.modules} modules under ${namespace} but map-data graphs ${members.length}`);
    }
    if (Number.isInteger(entry.theorems) && entry.theorems !== theorems) {
      errors.push(`cross-file: site-data reports ${entry.theorems} theorems under ${namespace} but map-data modules sum to ${theorems}`);
    }
  }

  return errors;
}
