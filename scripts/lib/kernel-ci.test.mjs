import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KERNEL_IMAGE_JOB,
  KERNEL_MAP_JOB,
  KERNEL_MAP_ARTIFACT,
  KERNEL_MAP_FILE,
  artifactEntry,
  ciJobSucceeded,
  ciRunCandidates,
  SNAPSHOT_IMAGE,
  SNAPSHOT_MAP,
  codebaseMapProvenanceIssues,
  codebaseMapSource,
  describeSkipped,
  firstSnapshotCommit,
  liveArtifact,
  missingHalves
} from './kernel-ci.mjs';

const sha = 'a'.repeat(40);
const run = (id, extra = {}) => ({ id, head_sha: sha, status: 'completed', conclusion: 'success', event: 'push', ...extra });

test('ciRunCandidates keeps completed push and dispatch runs at the commit, newest first', () => {
  const runs = [
    run(1),
    run(5, { event: 'workflow_dispatch' }),
    run(9, { event: 'pull_request' }),
    run(7, { conclusion: 'failure' }),
    run(8, { status: 'in_progress', conclusion: null }),
    run(6, { head_sha: 'b'.repeat(40) })
  ];
  assert.deepEqual(ciRunCandidates(runs, sha).map((r) => r.id), [7, 5, 1],
    'a pull_request run built a merge commit, not this one; a failed run is still asked about its job');
  assert.deepEqual(ciRunCandidates(undefined, sha), []);
});

test('ciJobSucceeded asks the job that made the artifact, not the artifact or the run', () => {
  for (const name of [KERNEL_IMAGE_JOB, KERNEL_MAP_JOB]) {
    const job = (extra = {}) => ({ name, status: 'completed', conclusion: 'success', ...extra });
    const other = name === KERNEL_MAP_JOB ? KERNEL_IMAGE_JOB : KERNEL_MAP_JOB;
    assert.equal(ciJobSucceeded([{ name: other, status: 'completed', conclusion: 'failure' }, job()], name), true,
      'another job failing says nothing about this one');
    assert.equal(ciJobSucceeded([job({ conclusion: 'failure' })], name), false, 'a failed job: its artifact is not taken');
    assert.equal(ciJobSucceeded([job({ status: 'in_progress', conclusion: null })], name), false);
    assert.equal(ciJobSucceeded([job(), job()], name), false, 'two jobs of that name: which one made the artifact is unknown');
    assert.equal(ciJobSucceeded([], name), false);
  }
  assert.equal(ciJobSucceeded([{ name: KERNEL_MAP_JOB, status: 'completed', conclusion: 'success' }], KERNEL_IMAGE_JOB), false,
    'a passing Tier 0 job is no evidence for the image');
});

test('liveArtifact skips an expired artifact and one of another name', () => {
  const artifact = (id, extra = {}) => ({ id, name: KERNEL_MAP_ARTIFACT, expired: false, size_in_bytes: 1, ...extra });
  assert.equal(liveArtifact([artifact(1, { expired: true })], KERNEL_MAP_ARTIFACT), undefined, 'expired: listed, but serves nothing');
  assert.equal(liveArtifact([artifact(1, { expired: true }), artifact(2)], KERNEL_MAP_ARTIFACT).id, 2);
  assert.equal(liveArtifact([artifact(3, { name: 'rpi5-kernel-image' })], KERNEL_MAP_ARTIFACT), undefined);
  assert.equal(liveArtifact([artifact('4')], KERNEL_MAP_ARTIFACT), undefined, 'an id that is not an integer never reaches a URL');
  assert.equal(liveArtifact(undefined, KERNEL_MAP_ARTIFACT), undefined);
});

test('artifactEntry takes the one named file in an artifact listing and refuses pattern characters', () => {
  const name = 'kernel-image-report.json';
  const listing = 'rust/target/sele4n-kernel\n.lake/build/rpi5-image/kernel8.img\n.lake/build/rpi5-image/kernel-image-report.json\n';
  assert.deepEqual(artifactEntry(listing, name), { entry: '.lake/build/rpi5-image/kernel-image-report.json' });
  assert.deepEqual(artifactEntry(`${KERNEL_MAP_FILE}\n`, KERNEL_MAP_FILE), { entry: KERNEL_MAP_FILE });
  assert.match(artifactEntry('kernel8.img\n', name).issue, /holds 0 file/);
  assert.match(artifactEntry(`a/${name}\nb/${name}\n`, name).issue, /holds 2 file/);
  assert.match(artifactEntry(`[x]/${name}\n`, name).issue, /not a plain path/);
  assert.match(artifactEntry(`-o/${name}\n`, name).issue, /not a plain path/);
  assert.match(artifactEntry(`a/../${name}\n`, name).issue, /not a plain path/);
  assert.equal(artifactEntry(`not-${name}\n`, name).issue, `the artifact holds 0 file(s) named ${name}, not one`);
});

test('codebaseMapSource prefers the in-tree map while a commit still carries one', () => {
  assert.equal(codebaseMapSource(['lakefile.toml', 'docs/codebase_map.json'], 'docs/codebase_map.json'), 'tree');
  assert.equal(codebaseMapSource(['lakefile.toml', 'docs/other.json'], 'docs/codebase_map.json'), 'artifact');
  assert.equal(codebaseMapSource(undefined, 'docs/codebase_map.json'), 'artifact');
});

test('codebaseMapProvenanceIssues refuses a map of another commit or of other sources, naming both commits', () => {
  const digest = 'd'.repeat(64);
  const map = (commit, sourceDigest) => ({ repository: { head: { commit_sha: commit } }, source_sync: { source_digest: sourceDigest } });
  assert.deepEqual(codebaseMapProvenanceIssues(map(sha, digest), sha, digest, 'the map'), []);
  const other = 'b'.repeat(40);
  const [commitIssue] = codebaseMapProvenanceIssues(map(other, digest), sha, digest, 'the map');
  assert.ok(commitIssue.includes(other) && commitIssue.includes(sha), commitIssue);
  const digestIssues = codebaseMapProvenanceIssues(map(sha, 'e'.repeat(64)), sha, digest, 'the map');
  assert.equal(digestIssues.length, 1);
  assert.match(digestIssues[0], /source_digest/);
  assert.equal(codebaseMapProvenanceIssues(map(other, 'e'.repeat(64)), sha, digest, 'the map').length, 2);
  assert.match(codebaseMapProvenanceIssues({}, sha, digest, 'the map')[0], /an unnamed commit/);
  const digestNamesBoth = codebaseMapProvenanceIssues(map(other, 'e'.repeat(64)), sha, digest, 'the map', 'tree');
  assert.equal(digestNamesBoth.length, 1);
  assert.ok(digestNamesBoth[0].includes(other) && digestNamesBoth[0].includes(sha), digestNamesBoth[0]);
});

test('a map read from the tree is held to its digest, not to the commit it names', () => {
  // A committed file cannot name the commit that contains it: the map names
  // the revision it was generated at, and its digest is the proof.
  const digest = 'd'.repeat(64);
  const parent = 'b'.repeat(40);
  const map = (sourceDigest) => ({ repository: { head: { commit_sha: parent } }, source_sync: { source_digest: sourceDigest } });
  assert.deepEqual(codebaseMapProvenanceIssues(map(digest), sha, digest, 'docs/codebase_map.json', 'tree'), []);
  assert.equal(codebaseMapProvenanceIssues(map('e'.repeat(64)), sha, digest, 'docs/codebase_map.json', 'tree').length, 1,
    'other sources: refused, with no recovery to the commit it names');
  assert.equal(codebaseMapProvenanceIssues(map(digest), sha, digest, 'codebase-map of run 1').length, 1,
    'the artifact of a run at this commit must name this commit');
});

/* main's first-parent history, newest first, and what the CI left at each
   commit: `{ map, image }`. */
const commit = (c) => c.repeat(40);
const asker = (table) => {
  const asked = [];
  const has = async (sha) => { asked.push(sha); return table[sha] ?? { map: false, image: false }; };
  return { has, asked };
};

test('firstSnapshotCommit takes the head when it has both halves, asking nothing further', async () => {
  const history = [commit('1'), commit('2')];
  const { has, asked } = asker({ [commit('1')]: { map: true, image: true }, [commit('2')]: { map: true, image: true } });
  assert.deepEqual(await firstSnapshotCommit(history, has), { commitSha: commit('1'), skipped: [] });
  assert.deepEqual(asked, [commit('1')]);
});

test('a head with the map and no image report (a run cancelled after Tier 0) is passed over for the next commit with both', async () => {
  const history = [commit('1'), commit('2'), commit('3')];
  const { has } = asker({
    [commit('1')]: { map: true, image: false },
    [commit('2')]: { map: true, image: true },
    [commit('3')]: { map: true, image: true }
  });
  const found = await firstSnapshotCommit(history, has);
  assert.equal(found.commitSha, commit('2'), 'the map alone does not make a snapshot: its image would be another revision\'s');
  assert.deepEqual(found.skipped, [{ commitSha: commit('1'), missing: [SNAPSHOT_IMAGE] }]);
  assert.equal(describeSkipped(found.skipped), '1111111 (image report)');
});

test('a commit with the image report and no map is passed over too', async () => {
  const history = [commit('1'), commit('2')];
  const { has } = asker({ [commit('1')]: { map: false, image: true }, [commit('2')]: { map: true, image: true } });
  const found = await firstSnapshotCommit(history, has);
  assert.equal(found.commitSha, commit('2'));
  assert.deepEqual(found.skipped, [{ commitSha: commit('1'), missing: [SNAPSHOT_MAP] }]);
});

test('no commit within reach has both: nothing is taken, and the newest commit says which half it lacked', async () => {
  const history = Array.from({ length: 20 }, (_, i) => String(i).padStart(2, '0').repeat(20));
  const table = Object.fromEntries(history.map((sha, i) => [sha, i === 0 ? { map: true, image: false } : { map: false, image: i % 2 === 0 }]));
  const { has, asked } = asker(table);
  const found = await firstSnapshotCommit(history, has);
  assert.equal(found.commitSha, undefined);
  assert.equal(asked.length, 20, 'every commit within reach is asked, once');
  assert.deepEqual(found.skipped[0], { commitSha: history[0], missing: [SNAPSHOT_IMAGE] });
  assert.deepEqual(found.skipped[1].missing, [SNAPSHOT_MAP, SNAPSHOT_IMAGE]);
  assert.match(describeSkipped(found.skipped), /^0000000 \(image report\), 0101010 \(map and image report\), /);
  assert.deepEqual(await firstSnapshotCommit([], has), { commitSha: undefined, skipped: [] });
});

test('a pinned commit with the map and no image report is refused, naming the image report', async () => {
  // A pinned sync asks about its one commit and takes no walk.
  const { has, asked } = asker({ [commit('p')]: { map: true, image: false }, [commit('q')]: { map: true, image: true } });
  const found = await firstSnapshotCommit([commit('p')], has);
  assert.equal(found.commitSha, undefined);
  assert.deepEqual(found.skipped, [{ commitSha: commit('p'), missing: [SNAPSHOT_IMAGE] }]);
  assert.deepEqual(asked, [commit('p')]);
});

test('with SELE4N_KERNEL_IMAGE=skip a commit with only the map is taken; the map is never optional', async () => {
  const { has } = asker({ [commit('1')]: { map: false, image: true }, [commit('2')]: { map: true, image: false } });
  const found = await firstSnapshotCommit([commit('1'), commit('2')], has, { requireImage: false });
  assert.equal(found.commitSha, commit('2'));
  assert.deepEqual(found.skipped, [{ commitSha: commit('1'), missing: [SNAPSHOT_MAP] }]);
  assert.deepEqual(missingHalves({ map: true, image: false }, { requireImage: false }), []);
  assert.deepEqual(missingHalves(undefined), [SNAPSHOT_MAP, SNAPSHOT_IMAGE], 'an unanswered commit has neither');
});
