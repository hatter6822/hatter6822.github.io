import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KERNEL_BINARY_TARGET,
  assemblyCodeLines,
  compiledLeanLines,
  kernelCrates,
  kernelImageFacts,
  kernelRustLines,
  leanModulePath
} from './kernel-size.mjs';

/* The shape `scripts/kernel_image_report.py` writes, self-consistent. */
function report(overrides = {}) {
  return {
    entry: 0x80000,
    flat_bytes: 4096 + 1024 + 64,
    loaded_section_bytes: 4096 + 1024,
    padding_bytes: 64,
    text_bytes: 4096,
    noload_bytes: 8192,
    reserved_extent_end: 0x4000000,
    placed_end: 0x1000000,
    sections: [
      { name: '.text', start: 0, end: 4096, size: 4096, kind: 'text' },
      { name: '.rodata', start: 4096, end: 5120, size: 1024, kind: 'loaded data' },
      { name: '.bss', start: 8192, end: 16384, size: 8192, kind: 'NOLOAD' }
    ],
    ...overrides
  };
}

test('kernelImageFacts quotes a consistent report', () => {
  const { issues, facts } = kernelImageFacts(report());
  assert.deepEqual(issues, []);
  assert.deepEqual(facts, { imageBytes: 5184, textBytes: 4096, dataBytes: 1024, noloadBytes: 8192 });
});

test('kernelImageFacts refuses a report whose totals contradict each other or its sections', () => {
  assert.match(kernelImageFacts(report({ padding_bytes: 0 })).issues.join('\n'), /padding_bytes 0 is not flat_bytes less/);
  assert.match(kernelImageFacts(report({ text_bytes: 2048 })).issues.join('\n'), /text sections sum to 4096, not text_bytes 2048/);
  assert.match(kernelImageFacts(report({ noload_bytes: 1 })).issues.join('\n'), /NOLOAD sections sum to 8192/);
  const relabelled = report();
  relabelled.sections[1].kind = 'NOLOAD';
  assert.match(kernelImageFacts(relabelled).issues.join('\n'), /loaded sections sum to 4096/);
  assert.match(kernelImageFacts(report({ flat_bytes: '5184' })).issues.join('\n'), /flat_bytes must be a non-negative integer/);
  assert.match(kernelImageFacts(report({ sections: [] })).issues.join('\n'), /sections must be a non-empty list/);
  assert.match(kernelImageFacts([]).issues.join('\n'), /not a JSON object/);
  const unknown = report();
  unknown.sections[0].kind = 'code';
  assert.match(kernelImageFacts(unknown).issues.join('\n'), /kind of text, loaded data or NOLOAD/);
});

test('leanModulePath maps a module name to its file and refuses anything else', () => {
  assert.equal(leanModulePath('SeLe4n.Kernel.API'), 'SeLe4n/Kernel/API.lean');
  for (const bad of ['', '../etc', 'SeLe4n/Kernel', 'SeLe4n..X', '.SeLe4n', null]) assert.equal(leanModulePath(bad), undefined, String(bad));
});

test('compiledLeanLines counts each code line of the reached ranges once, comments and blanks excluded', () => {
  const sources = {
    'SeLe4n/A.lean': [
      '/-- doc -/',          // 1
      'def f (n : Nat) :=',  // 2
      '  -- note',           // 3
      '',                    // 4
      '  n + 1',             // 5
      'def g := f 2',        // 6
      'theorem t : g = 3 := rfl' // 7
    ].join('\n'),
    'SeLe4n/B.lean': 'def h := 0\n'
  };
  const read = (path) => sources[path];
  const result = compiledLeanLines({
    declarations: [
      { name: 'f', module: 'SeLe4n.A', start_line: 1, end_line: 5, inlined: false },
      { name: 'g', module: 'SeLe4n.A', start_line: 5, end_line: 6, inlined: false },
      { name: 'h', module: 'SeLe4n.B', start_line: 1, end_line: 1, inlined: false }
    ]
  }, read);
  assert.deepEqual(result, { issues: [], lines: 4, declarations: 3, modules: 2, inlinedLines: 0, inlinedDeclarations: 0 }, 'lines 2, 5, 6 of A and 1 of B; the shared line 5 once');

  // An inlined declaration adds only the lines no firm one covers, and never
  // to the firm count, whichever order the report lists them in.
  const split = compiledLeanLines({
    inlined_declarations: 1,
    declarations: [
      { name: 'g', module: 'SeLe4n.A', start_line: 5, end_line: 7, inlined: true },
      { name: 'f', module: 'SeLe4n.A', start_line: 1, end_line: 5, inlined: false }
    ]
  }, read);
  assert.deepEqual(split, { issues: [], lines: 2, declarations: 1, modules: 1, inlinedLines: 2, inlinedDeclarations: 1 }, 'firm 2 and 5; inlined 6 and 7');
  assert.match(compiledLeanLines({ inlined_declarations: 2, declarations: [{ name: 'h', module: 'SeLe4n.B', start_line: 1, end_line: 1, inlined: true }] }, read).issues.join('\n'), /says 2 but 1 entries are inlined/);
  assert.match(compiledLeanLines({ declarations: [{ name: 'h', module: 'SeLe4n.B', start_line: 1, end_line: 1 }] }, read).issues.join('\n'), /inlined must be true or false/);

  assert.match(compiledLeanLines({ declarations: [{ name: 'x', module: 'SeLe4n.C', start_line: 1, end_line: 1, inlined: false }] }, read).issues.join('\n'), /SeLe4n\/C.lean is not in the checkout/);
  assert.match(compiledLeanLines({ declarations: [{ name: 'h', module: 'SeLe4n.B', start_line: 1, end_line: 9, inlined: false }] }, read).issues.join('\n'), /past the file's/);
  assert.match(compiledLeanLines({ declarations: [{ name: 'h', module: 'SeLe4n.B', start_line: 2, end_line: 1 }] }, read).issues.join('\n'), /start_line ≤ end_line/);
  assert.match(compiledLeanLines({}, read).issues.join('\n'), /declarations must be a list/);
});

/* A workspace shaped like the kernel's: the binary's package, a runtime it
   depends on, and crates the image does not link. */
function workspace() {
  const file = (relativePath, role, codeLines, extra = {}) => ({ path: `rust/x/${relativePath}`, relativePath, role, codeLines, testCodeLines: 0, reachable: true, testOnly: false, ...extra });
  return {
    crates: [
      { name: 'types', internalDependencies: [], files: [file('src/lib.rs', 'lib', 50)] },
      { name: 'runtime', internalDependencies: [], files: [file('src/lib.rs', 'lib', 30), file('src/heap.rs', 'module', 20, { target: 'src/lib.rs' })] },
      {
        name: 'hal',
        internalDependencies: ['runtime'],
        devDependencies: ['types'],
        files: [
          file('build.rs', 'build', 400),
          file('src/lib.rs', 'lib', 100),
          file('src/uart.rs', 'module', 60, { target: 'src/lib.rs' }),
          file('src/tests.rs', 'module', 0, { target: 'src/lib.rs', testOnly: true, testCodeLines: 90 }),
          file('src/bin/kernel.rs', 'bin', 10, { targetName: KERNEL_BINARY_TARGET }),
          file('src/bin/oracle.rs', 'bin', 70, { targetName: 'oracle' }),
          file('src/stale.rs', 'module', 25, { target: 'src/lib.rs', reachable: false }),
          file('tests/gate.rs', 'test', 0)
        ]
      }
    ]
  };
}

test('kernelCrates follows the binary\'s package and its unconditional workspace dependencies only', () => {
  const found = kernelCrates(workspace());
  assert.deepEqual(found.crates.map((crate) => crate.name), ['hal', 'runtime'], 'a dev-dependency is not linked');
  assert.equal(kernelCrates(workspace(), 'missing'), undefined);
});

test('kernelRustLines counts the library and the kernel binary, not other binaries, the build script, stale files or tests', () => {
  assert.deepEqual(kernelRustLines(workspace()), {
    lines: 100 + 60 + 10 + 30 + 20,
    crates: [{ name: 'hal', lines: 170 }, { name: 'runtime', lines: 50 }]
  });
  assert.equal(kernelRustLines({ crates: [] }), undefined);
});

test('assemblyCodeLines drops comments and blank lines and keeps preprocessor lines', () => {
  const text = [
    '/* header',
    ' * still the header */',
    '#include "asm.h"',
    '',
    '    .global _start   // entry',
    '_start: /* inline */ mov x0, #0',
    '    // a whole-line comment',
    '    b .'
  ].join('\n');
  assert.equal(assemblyCodeLines(text), 4);
});

test('imageRunCandidates keeps completed push and dispatch runs at the commit, newest first', async () => {
  const { imageRunCandidates } = await import('./kernel-size.mjs');
  const sha = 'a'.repeat(40);
  const run = (id, extra = {}) => ({ id, head_sha: sha, status: 'completed', conclusion: 'success', event: 'push', ...extra });
  const runs = [
    run(1),
    run(5, { event: 'workflow_dispatch' }),
    run(9, { event: 'pull_request' }),
    run(7, { conclusion: 'failure' }),
    run(8, { status: 'in_progress', conclusion: null }),
    run(6, { head_sha: 'b'.repeat(40) })
  ];
  assert.deepEqual(imageRunCandidates(runs, sha).map((r) => r.id), [7, 5, 1],
    'a pull_request run built a merge commit, not this one; a failed run is still asked about its image job');
  assert.deepEqual(imageRunCandidates(undefined, sha), []);
});

test('reportEntry takes the one report in an artifact listing and refuses pattern characters', async () => {
  const { reportEntry } = await import('./kernel-size.mjs');
  const name = 'kernel-image-report.json';
  const listing = 'rust/target/sele4n-kernel\n.lake/build/rpi5-image/kernel8.img\n.lake/build/rpi5-image/kernel-image-report.json\n';
  assert.deepEqual(reportEntry(listing, name), { entry: '.lake/build/rpi5-image/kernel-image-report.json' });
  assert.match(reportEntry('kernel8.img\n', name).issue, /holds 0 file/);
  assert.match(reportEntry(`a/${name}\nb/${name}\n`, name).issue, /holds 2 file/);
  assert.match(reportEntry(`[x]/${name}\n`, name).issue, /not a plain path/);
  assert.match(reportEntry(`-o/${name}\n`, name).issue, /not a plain path/);
  assert.match(reportEntry(`a/../${name}\n`, name).issue, /not a plain path/);
  assert.equal(reportEntry(`not-${name}\n`, name).issue, `the artifact holds 0 file(s) named ${name}, not one`);
});

test('imageJobSucceeded asks the image job, not the artifact or the run', async () => {
  const { imageJobSucceeded, KERNEL_IMAGE_JOB } = await import('./kernel-size.mjs');
  const job = (extra = {}) => ({ name: KERNEL_IMAGE_JOB, status: 'completed', conclusion: 'success', ...extra });
  assert.equal(imageJobSucceeded([{ name: 'Tiered Tests / Hygiene (Tier 0)', status: 'completed', conclusion: 'failure' }, job()]), true);
  assert.equal(imageJobSucceeded([job({ conclusion: 'failure' })]), false, 'the artifact of a failed image job is uploaded anyway');
  assert.equal(imageJobSucceeded([job({ status: 'in_progress', conclusion: null })]), false);
  assert.equal(imageJobSucceeded([job(), job()]), false, 'two jobs of that name: which one built the artifact is unknown');
  assert.equal(imageJobSucceeded([]), false);
});
