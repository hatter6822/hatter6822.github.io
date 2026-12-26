/**
 * The size of the kernel itself, as opposed to the proof corpus around it.
 *
 * The landing page's headline line count is production Lean: every
 * specification, invariant and proof in the tree. Almost none of it is in the
 * image the board boots — a theorem compiles to nothing — so quoting that
 * figure as "the kernel" overstates it by two orders of magnitude. This module
 * projects the figures that describe what ships:
 *
 *   - the image: `kernel8.img`'s size and the text inside it, from the report
 *     the kernel's CI writes beside the image (`scripts/kernel_image_report.py`,
 *     artifact `rpi5-kernel-image`). The report reads the size off the file and
 *     refuses to publish one that is not the image's loaded extent; this side
 *     re-checks that the numbers it carries agree with each other and with its
 *     own section map before quoting any of them.
 *   - the compiled Lean: the line ranges of the declarations the image's roots
 *     reach in compiled IR, when the report carries them
 *     (`lean_compiled_source`). Counted here over the digest-verified sources,
 *     comments and blank lines excluded, overlapping ranges counted once.
 *   - the Rust and assembly linked into the image: the crates the kernel
 *     binary target is built from — its own package's library and every
 *     unconditional workspace dependency of it, transitively — read from the
 *     code map's crate inventory, test code excluded (`codeLines`).
 *
 * Nothing here fetches; `sync-upstream.mjs` hands in what it read.
 */
import { stripLeanComments } from './lean-analysis.mjs';
import { isProductionGraphFile } from './rust-analysis.mjs';

/* The Cargo target that is the kernel image (`[[bin]] name` in sele4n-hal). */
export const KERNEL_BINARY_TARGET = 'sele4n-kernel';

const isCount = (n) => Number.isInteger(n) && n >= 0;

/**
 * The image figures of a `kernel-image-report.json`, or a list of reasons it
 * cannot be quoted. Every total must agree with the section map it sits
 * beside: a report whose numbers contradict each other is not a measurement.
 */
export function kernelImageFacts(report) {
  const issues = [];
  if (!report || typeof report !== 'object' || Array.isArray(report)) return { issues: ['the report is not a JSON object'] };
  for (const key of ['flat_bytes', 'loaded_section_bytes', 'padding_bytes', 'text_bytes', 'noload_bytes']) {
    if (!isCount(report[key])) issues.push(`${key} must be a non-negative integer`);
  }
  if (!Array.isArray(report.sections) || report.sections.length === 0) issues.push('sections must be a non-empty list');
  if (issues.length) return { issues };

  if (report.flat_bytes === 0) issues.push('flat_bytes is 0: there is no image');
  if (report.padding_bytes !== report.flat_bytes - report.loaded_section_bytes) {
    issues.push(`padding_bytes ${report.padding_bytes} is not flat_bytes less loaded_section_bytes (${report.flat_bytes - report.loaded_section_bytes})`);
  }
  if (report.text_bytes > report.loaded_section_bytes) issues.push('text_bytes exceeds loaded_section_bytes');

  const sum = { text: 0, 'loaded data': 0, NOLOAD: 0 };
  report.sections.forEach((section, index) => {
    if (!section || !isCount(section.size) || !(section.kind in sum)) {
      issues.push(`sections[${index}] must carry an integer size and a kind of text, loaded data or NOLOAD`);
      return;
    }
    sum[section.kind] += section.size;
  });
  if (issues.length) return { issues };
  if (sum.text !== report.text_bytes) issues.push(`the text sections sum to ${sum.text}, not text_bytes ${report.text_bytes}`);
  if (sum.text + sum['loaded data'] !== report.loaded_section_bytes) {
    issues.push(`the loaded sections sum to ${sum.text + sum['loaded data']}, not loaded_section_bytes ${report.loaded_section_bytes}`);
  }
  if (sum.NOLOAD !== report.noload_bytes) issues.push(`the NOLOAD sections sum to ${sum.NOLOAD}, not noload_bytes ${report.noload_bytes}`);
  if (issues.length) return { issues };

  return {
    issues: [],
    facts: {
      imageBytes: report.flat_bytes,
      textBytes: report.text_bytes,
      dataBytes: sum['loaded data'],
      noloadBytes: report.noload_bytes
    }
  };
}

/** `SeLe4n.Kernel.API` → `SeLe4n/Kernel/API.lean`; `undefined` for anything not shaped like a module name. */
export function leanModulePath(module) {
  const name = String(module ?? '');
  if (!/^[A-Z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*$/.test(name)) return undefined;
  return `${name.split('.').join('/')}.lean`;
}

/**
 * Lines of compiled Lean: the union, per module, of the reached declarations'
 * line ranges, counting a line only when it carries code once comments are
 * stripped. `readSource(path)` returns the file's text or `undefined`.
 *
 * The report marks a declaration `inlined` when no reached IR declaration
 * folds to it: the compiler copied its body into reached code, and the
 * optimiser may have dropped that copy. So the two are counted apart. `lines`
 * covers the declarations the image calls by name, the firm figure;
 * `inlinedLines` is what the inlined ones add on top of those lines, an upper
 * bound, never folded into the firm one.
 *
 * Returns `{ issues, lines, declarations, modules, inlinedLines,
 * inlinedDeclarations }`. A declaration whose module has no file, or whose
 * range is not inside it, is an issue: a count that silently skipped it would
 * be smaller than what ships. So is an entry without its `inlined` flag, and
 * a section whose `inlined_declarations` total disagrees with its entries.
 */
export function compiledLeanLines(section, readSource) {
  const issues = [];
  if (!section || typeof section !== 'object' || !Array.isArray(section.declarations)) {
    return { issues: ['lean_compiled_source.declarations must be a list'] };
  }
  const ranges = new Map();
  let inlinedDeclarations = 0;
  section.declarations.forEach((decl, index) => {
    const label = `lean_compiled_source.declarations[${index}]`;
    const path = leanModulePath(decl && decl.module);
    if (!path) { issues.push(`${label}.module is not a module name`); return; }
    if (!Number.isInteger(decl.start_line) || !Number.isInteger(decl.end_line) || decl.start_line < 1 || decl.end_line < decl.start_line) {
      issues.push(`${label} must carry 1 ≤ start_line ≤ end_line`);
      return;
    }
    if (typeof decl.inlined !== 'boolean') { issues.push(`${label}.inlined must be true or false`); return; }
    if (decl.inlined) inlinedDeclarations += 1;
    if (!ranges.has(path)) ranges.set(path, []);
    ranges.get(path).push([decl.start_line, decl.end_line, decl.name, decl.inlined]);
  });
  if (section.inlined_declarations !== undefined && section.inlined_declarations !== inlinedDeclarations) {
    issues.push(`lean_compiled_source.inlined_declarations says ${section.inlined_declarations} but ${inlinedDeclarations} entries are inlined`);
  }
  if (issues.length) return { issues };

  let lines = 0;
  let inlinedLines = 0;
  for (const [path, list] of ranges) {
    const text = readSource(path);
    if (typeof text !== 'string') { issues.push(`${path} is not in the checkout`); continue; }
    const code = stripLeanComments(text).split('\n');
    // 0 = not counted, 1 = counted firm, 2 = counted as inlined only.
    const counted = new Uint8Array(code.length + 1);
    const ordered = [...list].sort((a, b) => Number(a[3]) - Number(b[3])); // firm ranges first
    for (const [start, end, name, inlined] of ordered) {
      if (end > code.length) { issues.push(`${name} ends at ${path}:${end}, past the file's ${code.length} lines`); continue; }
      for (let line = start; line <= end; line += 1) {
        if (counted[line] || !code[line - 1].trim()) continue;
        counted[line] = inlined ? 2 : 1;
        if (inlined) inlinedLines += 1; else lines += 1;
      }
    }
  }
  if (issues.length) return { issues };
  return {
    issues: [],
    lines,
    declarations: section.declarations.length - inlinedDeclarations,
    modules: ranges.size,
    inlinedLines,
    inlinedDeclarations
  };
}

/**
 * The crates the kernel binary is built from: the package that declares the
 * binary target, then every unconditional workspace dependency, transitively,
 * in discovery order. Dev, build, optional and target-scoped dependencies are
 * no part of the image. Returns `undefined` when no crate declares the target.
 */
export function kernelCrates(rust, target = KERNEL_BINARY_TARGET) {
  const crates = Array.isArray(rust && rust.crates) ? rust.crates : [];
  const home = crates.find((crate) => (crate.files || []).some((file) => file.role === 'bin' && file.targetName === target));
  if (!home) return undefined;
  const byName = new Map(crates.map((crate) => [crate.name, crate]));
  const order = [home];
  for (let i = 0; i < order.length; i += 1) {
    for (const dep of order[i].internalDependencies || []) {
      const crate = byName.get(dep);
      if (crate && !order.includes(crate)) order.push(crate);
    }
  }
  return { home, crates: order };
}

/**
 * Rust code lines linked into the kernel binary: in its own package, the
 * binary's root and modules and the library's; in each dependency, the
 * library. Other binaries, the build script and test code are left out.
 */
export function kernelRustLines(rust, target = KERNEL_BINARY_TARGET) {
  const found = kernelCrates(rust, target);
  if (!found) return undefined;
  const binRoot = found.home.files.find((file) => file.role === 'bin' && file.targetName === target).relativePath;
  let lines = 0;
  const perCrate = [];
  for (const crate of found.crates) {
    const libRoot = (crate.files.find((file) => file.role === 'lib') || {}).relativePath;
    const roots = new Set([libRoot, ...(crate === found.home ? [binRoot] : [])].filter(Boolean));
    let crateLines = 0;
    for (const file of crate.files) {
      if (!isProductionGraphFile(file)) continue;
      const root = file.role === 'module' ? file.target : file.relativePath;
      if (!roots.has(root)) continue;
      crateLines += file.codeLines;
    }
    perCrate.push({ name: crate.name, lines: crateLines });
    lines += crateLines;
  }
  return { lines, crates: perCrate };
}

/**
 * Code lines of a GNU assembler source for AArch64 (`.S`, run through the C
 * preprocessor first): `/* … *\/` and `//` comments removed, blank lines
 * dropped. Preprocessor lines (`#include`, `#define`) are code.
 */
export function assemblyCodeLines(text) {
  const source = String(text ?? '').replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ''));
  let lines = 0;
  for (const line of source.split('\n')) if (line.replace(/\/\/.*$/, '').trim()) lines += 1;
  return lines;
}

/* Runs whose checkout is the commit they name. A `pull_request` run builds
   the merge of its head into the base (`refs/pull/N/merge`), so its image is
   not the image of `head_sha` and is never taken. */
const IMAGE_RUN_EVENTS = new Set(['push', 'workflow_dispatch']);

/* The CI job that builds the image, checks it (`check_kernel_image.py`),
   writes its report and boots it. */
export const KERNEL_IMAGE_JOB = 'Lean aarch64 Archive';

/**
 * The CI runs that may carry the image of `commitSha`, newest first:
 * completed, at exactly that commit, from an event that checks that commit
 * out. The run's own conclusion is not the question — a hygiene lane can fail
 * on a commit whose image is sound — so the image job is asked separately
 * (`imageJobSucceeded`).
 */
export function imageRunCandidates(runs, commitSha) {
  return (Array.isArray(runs) ? runs : [])
    .filter((run) => run && run.head_sha === commitSha && run.status === 'completed'
      && IMAGE_RUN_EVENTS.has(run.event) && Number.isInteger(run.id))
    .sort((a, b) => b.id - a.id);
}

/**
 * Did the run's image job pass? Its artifact is uploaded even when the job
 * fails (`if: always()`), so an artifact alone is no evidence: the image was
 * checked, measured and booted only if the job that built it succeeded.
 */
export function imageJobSucceeded(jobs) {
  const matching = (Array.isArray(jobs) ? jobs : []).filter((job) => job && job.name === KERNEL_IMAGE_JOB);
  return matching.length === 1 && matching[0].status === 'completed' && matching[0].conclusion === 'success';
}

/**
 * The one entry of an artifact's listing (`unzip -Z1`) that is the report,
 * by its file name. Refused unless exactly one matches and its path is plain
 * (it becomes an `unzip` argument, where `[`, `*` and `?` are patterns).
 */
export function reportEntry(listing, name) {
  const matches = String(listing ?? '').split('\n').map((line) => line.trim())
    .filter((entry) => entry === name || entry.endsWith(`/${name}`));
  if (matches.length !== 1) return { issue: `the artifact holds ${matches.length} file(s) named ${name}, not one` };
  if (!/^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/.test(matches[0]) || matches[0].split('/').includes('..')) {
    return { issue: `the artifact names its report ${JSON.stringify(matches[0])}, which is not a plain path` };
  }
  return { entry: matches[0] };
}

/** Bytes in MiB to two decimals: the figure the page prints beside the unit. */
export function mebibytes(bytes) {
  return Math.round((bytes / 1048576) * 100) / 100;
}

/**
 * The two figures the page shows that combine others: the image in MiB and
 * the lines of code in the image — the compiled Lean when the report names
 * it, and the Rust and assembly always. Derived in one place, and checked
 * against their parts by `kernelBlockErrors`.
 */
export function withKernelTotals(kernel) {
  return {
    ...kernel,
    imageMiB: mebibytes(kernel.imageBytes),
    textMiB: mebibytes(kernel.textBytes),
    codeLines: kernel.rustLines + kernel.asmLines + (kernel.leanLines ?? 0)
  };
}

/** Reasons a site-data `kernel` block is not one `withKernelTotals` produced from consistent parts. */
export function kernelBlockErrors(kernel) {
  const label = 'site-data.json: kernel';
  if (!kernel || typeof kernel !== 'object' || Array.isArray(kernel)) {
    return [`${label} is missing — the landing page states the kernel's size from it`];
  }
  const errors = [];
  const counts = ['imageRunId', 'imageBytes', 'textBytes', 'dataBytes', 'noloadBytes', 'rustLines', 'asmLines', 'asmFiles', 'codeLines'];
  for (const key of counts) if (!isCount(kernel[key])) errors.push(`${label}.${key} must be a non-negative integer`);
  const lean = ['leanLines', 'leanDeclarations', 'leanModules', 'leanInlinedLines', 'leanInlinedDeclarations'];
  const present = lean.filter((key) => kernel[key] !== undefined);
  if (present.length && present.length !== lean.length) errors.push(`${label} carries ${present.join(', ')} without the rest of ${lean.join(', ')}`);
  for (const key of present) if (!isCount(kernel[key])) errors.push(`${label}.${key} must be a non-negative integer`);
  if (!Array.isArray(kernel.rustCrates) || !kernel.rustCrates.length
    || kernel.rustCrates.some((crate) => !crate || typeof crate.name !== 'string' || !isCount(crate.lines))) {
    errors.push(`${label}.rustCrates must list the kernel's crates with their lines`);
  }
  if (errors.length) return errors;
  if (kernel.imageRunId === 0 || kernel.imageBytes === 0) errors.push(`${label} names no image`);
  if (kernel.textBytes + kernel.dataBytes > kernel.imageBytes) errors.push(`${label}: text and data exceed the image`);
  const crateSum = kernel.rustCrates.reduce((total, crate) => total + crate.lines, 0);
  if (crateSum !== kernel.rustLines) errors.push(`${label}.rustLines says ${kernel.rustLines} but its crates sum to ${crateSum}`);
  if (kernel.imageMiB !== mebibytes(kernel.imageBytes)) errors.push(`${label}.imageMiB must be imageBytes in MiB to two decimals (${mebibytes(kernel.imageBytes)})`);
  if (kernel.textMiB !== mebibytes(kernel.textBytes)) errors.push(`${label}.textMiB must be textBytes in MiB to two decimals (${mebibytes(kernel.textBytes)})`);
  const total = kernel.rustLines + kernel.asmLines + (kernel.leanLines ?? 0);
  if (kernel.codeLines !== total) errors.push(`${label}.codeLines says ${kernel.codeLines} but its parts sum to ${total}`);
  return errors;
}
