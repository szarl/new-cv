// Publishes committed blog changes by pushing HEAD to master. Vercel is git-linked, so the push
// triggers the production deployment of karol-rutkowski.com; there is no separate deploy step.
//
// This is the one narrow path the biweekly blog routine may use to push without a prompt
// (.claude/settings.json asks before any plain `git push`). It refuses unless:
//   - the working tree is clean (everything committed),
//   - HEAD is strictly ahead of origin/master (fast-forward, never --force),
//   - every file changed vs. origin/master is under src/content/blog/,
//   - `npm test` (astro build + build-output tests) passes.
// If master moved meanwhile: git pull --rebase origin master, rerun the checks, rerun this script.
//
// Usage: node scripts/blog/publish-blog.mjs [--dry-run]

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dryRun = process.argv.includes('--dry-run');
const BRANCH = 'master';
const ALLOWED = [/^src\/content\/blog\/[^/]+\.md$/];

function run(cmd, args, opts = {}) {
	const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts });
	return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
function die(msg) {
	console.error(`REFUSED: ${msg}`);
	process.exit(1);
}

if (run('git', ['fetch', '-q', 'origin', BRANCH]).code !== 0) die(`git fetch origin ${BRANCH} failed`);

const dirty = run('git', ['status', '--porcelain']).out;
if (dirty) die(`uncommitted changes — commit them first:\n${dirty}`);

if (run('git', ['merge-base', '--is-ancestor', `origin/${BRANCH}`, 'HEAD']).code !== 0) {
	die(`HEAD is not on top of origin/${BRANCH} — run: git pull --rebase origin ${BRANCH}, re-check, retry`);
}
const ahead = Number(run('git', ['rev-list', '--count', `origin/${BRANCH}..HEAD`]).out);
if (!ahead) die(`nothing to publish (HEAD == origin/${BRANCH})`);

const changed = run('git', ['diff', '--name-only', `origin/${BRANCH}...HEAD`]).out.split('\n').filter(Boolean);
const outside = changed.filter((f) => !ALLOWED.some((re) => re.test(f)));
if (outside.length) die(`changes outside src/content/blog — publish these through a PR instead:\n${outside.join('\n')}`);

console.log('running npm test (build + tests)…');
// npm is a .cmd on Windows, which spawnSync only runs through a shell.
const test = spawnSync('npm test', { cwd: root, stdio: 'inherit', shell: true });
if (test.status !== 0) die('npm test failed — fix the post, commit, retry');

console.log(`\n${ahead} commit(s), ${changed.length} file(s):\n${changed.join('\n')}`);
if (dryRun) {
	console.log('\n--dry-run: not pushing');
	process.exit(0);
}

// Authenticate through the GitHub CLI (`gh auth login` once on this machine): the stored git
// credentials on this machine are not valid for HTTPS pushes. Applies to this one command only.
const viaGh = run('gh', ['auth', 'status']).code === 0 ? ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'] : [];
const push = run('git', [...viaGh, 'push', 'origin', `HEAD:${BRANCH}`]);
if (push.code !== 0) die(`git push failed:\n${push.err}`);
console.log(`\npushed to ${BRANCH} — Vercel deploys it. Verify with: node scripts/blog/check-blog-post.mjs <slug> --live`);
