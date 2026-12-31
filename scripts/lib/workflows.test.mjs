/**
 * Static guard for .github/workflows.
 *
 * The sync workflow pushes to the publishing branch on a schedule, so what it
 * may run, and with which credentials, is part of the site's security
 * posture. These are the properties a review would look for, held as tests so
 * a later edit cannot drop one unnoticed. The files are read as text: there
 * is no YAML parser in the repository and none is worth adding for this.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const DIR = new URL('../../.github/workflows/', import.meta.url);
const files = (await readdir(DIR)).filter((name) => /\.ya?ml$/.test(name));
const workflows = await Promise.all(files.map(async (name) => [name, await readFile(new URL(name, DIR), 'utf8')]));

/** The text of every `run:` block, comments included. */
function runBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const head = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i]);
    if (!head) continue;
    const indent = head[1].length + (lines[i].trimStart().startsWith('- ') ? 2 : 0);
    const body = [head[2]];
    while (i + 1 < lines.length && (lines[i + 1].trim() === '' || lines[i + 1].search(/\S/) > indent)) {
      i += 1;
      body.push(lines[i]);
    }
    blocks.push(body.join('\n'));
  }
  return blocks;
}

test('there are workflows to check', () => {
  assert.ok(workflows.length >= 2, `found ${files.join(', ')}`);
});

for (const [name, text] of workflows) {
  test(`${name}: every action is pinned to a full commit`, () => {
    const uses = [...text.matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm)].map((m) => m[1]);
    assert.ok(uses.length > 0);
    for (const ref of uses) assert.match(ref, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${ref} must name a 40-hex commit`);
  });

  test(`${name}: least privilege is declared, and write access only on the job that pushes`, () => {
    assert.match(text, /^permissions:\s*(\{\}|\n {2}contents: read\n)/m, 'a top-level permissions block, empty or read-only');
    const grants = [...text.matchAll(/^\s+([a-z-]+):\s*write\s*$/gm)].map((m) => m[1]);
    if (name === 'sync-sele4n-data.yml') assert.deepEqual(grants, ['contents']);
    else assert.deepEqual(grants, []);
    assert.doesNotMatch(text, /pull_request_target|workflow_run/, 'no trigger that runs untrusted code with repository credentials');
  });

  test(`${name}: no expression is spliced into a shell script`, () => {
    // ${{ … }} inside run: is substituted before the shell parses the script,
    // so anything an outsider can influence becomes code. Values reach a
    // script through env: instead.
    for (const block of runBlocks(text)) assert.doesNotMatch(block, /\$\{\{/, block.slice(0, 120));
  });

  test(`${name}: the checkout leaves no credential behind, and installs run no package scripts`, () => {
    const checkouts = text.match(/uses:\s*actions\/checkout@[^\n]*\n(?:\s+with:\n(?:\s+[\w-]+:.*\n)+)?/g) || [];
    assert.ok(checkouts.length > 0);
    for (const step of checkouts) assert.match(step, /persist-credentials:\s*false/, 'checkout must set persist-credentials: false');
    for (const line of text.split('\n').filter((l) => /\bnpm (install|ci|i)\b/.test(l) && !l.trim().startsWith('#'))) {
      assert.match(line, /--ignore-scripts/, line.trim());
      assert.match(line, /@\d+\.\d+\.\d+\b/, `${line.trim()} must pin an exact version`);
    }
  });

  test(`${name}: no workflow skips the kernel image report`, () => {
    // The development escape publishes a snapshot without the kernel's size;
    // validate-data.mjs refuses it, and no workflow may ask for it.
    assert.doesNotMatch(text, /SELE4N_KERNEL_IMAGE/);
  });

  test(`${name}: no workflow steers the sync's choice of revision or map`, () => {
    // The scheduled sync reads main's head, and the codebase map from that
    // commit's tree or its CI artifact; no variable the workflow sets may
    // pin another revision or route around the artifact.
    assert.doesNotMatch(text, /\bSELE4N_[A-Z0-9_]+/);
  });

  test(`${name}: runs are bounded and serialized`, () => {
    assert.match(text, /^concurrency:\n {2}group:/m);
    assert.match(text, /^\s+timeout-minutes:\s*\d+/m);
  });
}

test('the sync workflow gates its push on the checks and the three probes', () => {
  const text = workflows.find(([name]) => name === 'sync-sele4n-data.yml')[1];
  const at = (needle) => {
    const index = text.indexOf(needle);
    assert.notEqual(index, -1, `${needle} is missing`);
    return index;
  };
  const push = at('push origin');
  for (const gate of ['./scripts/check.sh', 'scripts/index-smoke.mjs', 'scripts/map-smoke.mjs', 'scripts/run-smoke.mjs']) {
    assert.ok(at(gate) < push, `${gate} must run before the push`);
  }
  assert.equal((text.match(/\bgit\b[^\n]*\bpush\b|^\s*push origin/gm) || []).length, 1, 'one push');
  assert.doesNotMatch(text, /--force|-f\b.*push|push.*\s-f\b/, 'never a forced push');
  // The token is named by two steps: the one that pushes, and the sync, which
  // reads the kernel image's report from the kernel CI's artifacts (GitHub
  // serves them only to an authenticated caller). No step names a secret.
  assert.doesNotMatch(text, /secrets\./);
  const steps = text.split(/\n(?=\s+- (?:name|uses):)/).filter((step) => /github\.token/.test(step));
  assert.equal(steps.length, 2, steps.map((step) => step.trim().split('\n')[0]).join(' | '));
  assert.ok(steps.some((step) => /push origin/.test(step)), 'the push step');
  assert.ok(steps.some((step) => /\n\s+run: node scripts\/sync-upstream\.mjs(?:\n|$)/.test(step)), 'the sync step, which runs the sync script alone');
  for (const step of steps) assert.match(step, /env:\n\s+GH_TOKEN: \$\{\{ github\.token \}\}/, 'handed over through env, never spliced into a script');
});

test('the sync script has no switch that skips the codebase map download', async () => {
  const sync = await readFile(new URL('../sync-upstream.mjs', import.meta.url), 'utf8');
  // The environment it reads: the pin, the image escape (refused by
  // validation), and the token. Nothing else, so nothing can stand in for
  // the map the kernel CI published at the snapshot's commit.
  const knobs = new Set([...sync.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((match) => match[1]));
  assert.deepEqual([...knobs].sort(), ['GH_TOKEN', 'GITHUB_TOKEN', 'SELE4N_KERNEL_IMAGE', 'SELE4N_REF']);
  assert.doesNotMatch(sync, /process\.env\[/, 'no computed environment lookups');
  // The map comes through the shared artifact reader, the image's path, and
  // both are read as one spec each, the same spec the snapshot test asks.
  assert.match(sync, /const KERNEL_MAP_SPEC = Object\.freeze\(\{\n\s+job: KERNEL_MAP_JOB, artifact: KERNEL_MAP_ARTIFACT,/);
  assert.match(sync, /const KERNEL_IMAGE_SPEC = Object\.freeze\(\{\n\s+job: KERNEL_IMAGE_JOB, artifact: KERNEL_IMAGE_ARTIFACT,/);
  assert.match(sync, /fetchCiArtifactEntry\(\{ commitSha: head\.commitSha, \.\.\.KERNEL_MAP_SPEC \}\)/);
  assert.match(sync, /findCiArtifact\(\{ commitSha, \.\.\.KERNEL_MAP_SPEC \}\)/);
  assert.match(sync, /findCiArtifact\(\{ commitSha, \.\.\.KERNEL_IMAGE_SPEC \}\)/);
});

test('the sync script keeps the token it is handed away from what it spawns and from the download host', async () => {
  const sync = await readFile(new URL('../sync-upstream.mjs', import.meta.url), 'utf8');
  // Taken out of the environment at load, before the clone.
  const removal = sync.indexOf('delete process.env.GH_TOKEN');
  assert.ok(removal > 0 && removal < sync.indexOf("execFileSync('git'"), 'removed before anything is spawned');
  assert.match(sync, /delete process\.env\.GITHUB_TOKEN/);
  // Sent only to the API, with redirects not followed: the artifact
  // download answers with a redirect to a storage host.
  assert.equal((sync.match(/Authorization: `Bearer \$\{GITHUB_TOKEN\}`/g) || []).length, 1, 'one place sends it');
  assert.match(sync, /fetch\(`\$\{GITHUB_API\}\$\{path\}`, \{\n\s+redirect: 'manual'/);
});
