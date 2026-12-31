/**
 * What the sync takes from the kernel's CI, and how it chooses it.
 *
 * Two files come from there: the codebase map (artifact `codebase-map`,
 * written by the Tier 0 hygiene job) and the kernel image's size report
 * (artifact `rpi5-kernel-image`, written by the image job). Both are read from
 * a run at exactly the commit the snapshot describes, through one path in
 * `sync-upstream.mjs` (`fetchCiArtifactEntry`); the choices it makes on the
 * way — which runs, whether the job passed, which artifact, which entry — are
 * these pure functions, so each can be tested on fixtures. So is the choice of
 * the commit itself (`firstSnapshotCommit`): one where both can be read.
 */

export const KERNEL_CI_WORKFLOW = 'lean_action_ci.yml';

/* The CI job that builds the image, checks it (`check_kernel_image.py`),
   writes its report and boots it. */
export const KERNEL_IMAGE_JOB = 'Lean aarch64 Archive';
export const KERNEL_IMAGE_ARTIFACT = 'rpi5-kernel-image';
export const KERNEL_IMAGE_REPORT = 'kernel-image-report.json';

/* The Tier 0 job (`test-hygiene`; the API names a job by its display name),
   which generates the codebase map, checks it and uploads it on push and
   dispatch runs once Tier 0 has passed. */
export const KERNEL_MAP_JOB = 'Tiered Tests / Hygiene (Tier 0)';
export const KERNEL_MAP_ARTIFACT = 'codebase-map';
export const KERNEL_MAP_FILE = 'codebase_map.json';

/* Runs whose checkout is the commit they name. A `pull_request` run builds
   the merge of its head into the base (`refs/pull/N/merge`), so what it
   produced is not `head_sha`'s and is never taken. */
const COMMIT_RUN_EVENTS = new Set(['push', 'workflow_dispatch']);

/**
 * The CI runs that may carry an artifact of `commitSha`, newest first:
 * completed, at exactly that commit, from an event that checks that commit
 * out. The run's own conclusion is not the question — one lane can fail on a
 * commit whose map or image is sound — so the job that produced the artifact
 * is asked separately (`ciJobSucceeded`).
 */
export function ciRunCandidates(runs, commitSha) {
  return (Array.isArray(runs) ? runs : [])
    .filter((run) => run && run.head_sha === commitSha && run.status === 'completed'
      && COMMIT_RUN_EVENTS.has(run.event) && Number.isInteger(run.id))
    .sort((a, b) => b.id - a.id);
}

/**
 * Did the run's job `jobName` pass? An artifact can be uploaded by a job that
 * failed (the image's is uploaded `if: always()`), so an artifact alone is no
 * evidence: what it holds was checked only if the job that made it succeeded.
 * Two jobs of one name leave unknown which made the artifact, and are refused.
 */
export function ciJobSucceeded(jobs, jobName) {
  const matching = (Array.isArray(jobs) ? jobs : []).filter((job) => job && job.name === jobName);
  return matching.length === 1 && matching[0].status === 'completed' && matching[0].conclusion === 'success';
}

/**
 * The run's artifact named `name` that can still be downloaded, or undefined.
 * Artifacts expire (90 days); an expired one is listed but serves nothing.
 */
export function liveArtifact(artifacts, name) {
  return (Array.isArray(artifacts) ? artifacts : [])
    .find((entry) => entry && entry.name === name && entry.expired === false && Number.isInteger(entry.id));
}

/**
 * The one entry of an artifact's listing (`unzip -Z1`) that is the file
 * wanted, by its file name. Refused unless exactly one matches and its path
 * is plain (it becomes an `unzip` argument, where `[`, `*` and `?` are
 * patterns, and a leading `-` an option).
 */
export function artifactEntry(listing, name) {
  const matches = String(listing ?? '').split('\n').map((line) => line.trim())
    .filter((entry) => entry === name || entry.endsWith(`/${name}`));
  if (matches.length !== 1) return { issue: `the artifact holds ${matches.length} file(s) named ${name}, not one` };
  if (!/^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/.test(matches[0]) || matches[0].split('/').includes('..')) {
    return { issue: `the artifact names its file ${JSON.stringify(matches[0])}, which is not a plain path` };
  }
  return { entry: matches[0] };
}

/**
 * Where the map of a checkout comes from. Until the kernel stopped committing
 * `docs/codebase_map.json`, every commit carried it in its tree, and a pinned
 * sync of such a commit reads it there; for every later commit the file is
 * gone and only the CI artifact applies. The site never generates the map
 * itself: that would run kernel code against a checkout the sync treats as
 * hostile input.
 */
export function codebaseMapSource(files, inTreePath) {
  return (Array.isArray(files) ? files : []).includes(inTreePath) ? 'tree' : 'artifact';
}

/**
 * Reasons a codebase map does not describe the checkout at `commitSha`, whose
 * Lean sources digest to `sourceDigest`. Its digest must cover exactly the
 * sources the sync verified itself, wherever the map came from. A map from
 * the CI artifact must also name the checkout's commit: the run generated it
 * at its `head_sha`. A map read from a commit's tree cannot — a file cannot
 * name the commit that contains it, so a committed map names the revision it
 * was generated at, before that commit existed — and for it the digest is the
 * whole proof (`source: 'tree'`). There is no recovery from either: a map of
 * other sources is not this revision's map.
 */
export function codebaseMapProvenanceIssues(codebaseMap, commitSha, sourceDigest, where, source = 'artifact') {
  const issues = [];
  const named = codebaseMap?.repository?.head?.commit_sha;
  if (source !== 'tree' && named !== commitSha) {
    issues.push(`${where} was generated at ${typeof named === 'string' && named ? named : 'an unnamed commit'}, not the checkout's ${commitSha}`);
  }
  const digest = codebaseMap?.source_sync?.source_digest;
  if (digest !== sourceDigest) {
    const at = typeof named === 'string' && named ? `, generated at ${named}` : '';
    issues.push(`${where}${at} describes Lean sources other than ${commitSha}'s (source_digest ${String(digest).slice(0, 12)}… against ${String(sourceDigest).slice(0, 12)}…)`);
  }
  return issues;
}

/* The two halves a snapshot is built from, named as the sync reports them. */
export const SNAPSHOT_MAP = 'map';
export const SNAPSHOT_IMAGE = 'image report';

/**
 * The halves `has` reports missing for one commit, in a fixed order. With
 * `requireImage` false (`SELE4N_KERNEL_IMAGE=skip`, development only) the
 * image report is not asked for, so it is never missing.
 */
export function missingHalves(has, { requireImage = true } = {}) {
  const missing = [];
  if (!has?.map) missing.push(SNAPSHOT_MAP);
  if (requireImage && !has?.image) missing.push(SNAPSHOT_IMAGE);
  return missing;
}

/**
 * The commit a snapshot describes: the first of `history` (first-parent,
 * newest first) at which both the codebase map and the image report can be
 * read, asked of `has(sha)` → `{ map, image }` (a promise or a value). The
 * kernel's CI cancels a run on `main` that a newer merge overtakes, and its
 * Tier 0 job finishes long before the image job, so a cancelled run often
 * leaves a commit with the map and no image report; such a commit is not a
 * snapshot, because the image would then have to be another revision's.
 *
 * Returns `{ commitSha, skipped }`: `commitSha` undefined when no commit of
 * `history` has both, and `skipped` naming, newest first, each commit passed
 * over and what it lacked. A pinned sync passes its one commit, so it takes no
 * walk and still learns which half is missing.
 */
export async function firstSnapshotCommit(history, has, { requireImage = true } = {}) {
  const skipped = [];
  for (const commitSha of Array.isArray(history) ? history : []) {
    const missing = missingHalves(await has(commitSha), { requireImage });
    if (!missing.length) return { commitSha, skipped };
    skipped.push({ commitSha, missing });
  }
  return { commitSha: undefined, skipped };
}

/** `abc1234 (image report), def5678 (map and image report)`. */
export function describeSkipped(skipped) {
  return (Array.isArray(skipped) ? skipped : [])
    .map(({ commitSha, missing }) => `${String(commitSha).slice(0, 7)} (${missing.join(' and ')})`)
    .join(', ');
}
