// Publishes dist/Schaaklab-Setup-<version>.exe as a GitHub release of package.json's updateRepo, which is where
// the app's updater looks (main.js: latestRelease). The release notes come from release-notes/<version>.md and get
// a "SHA-256: <hex>" line, so the app can check the download even where GitHub gives no digest for the file.
//
//   npm run dist && git push && npm run release
//
// Needs the GitHub CLI (gh), signed in with push rights on the repository, and a public repository: the app asks
// GitHub without signing in. Only GitHub's REST API is used. The release is made as a draft first and published
// once the setup is uploaded and checked, so the app never sees a release without its setup. If a run stops
// halfway, run it again: it carries on with the draft.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version, updateRepo: repo } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const die = (msg) => { console.error(msg); process.exit(1); };
if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) die('package.json has no valid "updateRepo" (owner/name).');

const tag = `v${version}`;
const name = `Schaaklab-Setup-${version}.exe`;
const file = join(root, 'dist', name);
if (!existsSync(file)) die(`${file} is missing: run "npm run dist" first.`);
const notesPath = join(root, 'release-notes', `${version}.md`);
if (!existsSync(notesPath)) die(`${notesPath} is missing: write what is new in this version first.`);
const notes = readFileSync(notesPath, 'utf8').replace(/^.*SHA-?256.*$/gim, '').trim();
if (!notes) die(`${notesPath} is empty.`);

// The tag goes on the commit that is checked out, and that commit must be on GitHub already.
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const head = git('rev-parse', 'HEAD');
if (git('status', '--porcelain', '--untracked-files=no')) die('There are uncommitted changes: commit and push them first.');
if (!git('ls-remote', '--heads', 'origin').split('\n').some((l) => l.startsWith(head))) {
  die(`Commit ${head.slice(0, 7)} is not on GitHub yet: run "git push" first.`);
}

// gh api: the parsed JSON answer, or undefined for 404 Not Found.
function api(args, input) {
  try {
    const out = execFileSync('gh', ['api', ...args], { encoding: 'utf8', input, maxBuffer: 64 << 20, stdio: ['pipe', 'pipe', 'pipe'] });
    return out.trim() ? JSON.parse(out) : null;
  } catch (err) {
    const msg = `${err.stderr || ''}${err.stdout || ''}`.trim() || err.message;
    if (/HTTP 404/.test(msg)) return undefined;
    die(`gh api ${args.filter((a) => !a.startsWith('-')).join(' ')} failed:\n${msg}`);
  }
}

const size = statSync(file).size;
const hash = createHash('sha256');
for await (const chunk of createReadStream(file)) hash.update(chunk);
const sha = hash.digest('hex');
console.log(`${name}: ${(size / 1048576).toFixed(1)} MB, SHA-256 ${sha}`);

if (api([`repos/${repo}/releases/tags/${tag}`])) die(`${tag} is already published on GitHub.`);
const dir = mkdtempSync(join(tmpdir(), 'schaaklab-release-'));
try {
  const body = join(dir, 'notes.md');
  writeFileSync(body, `${notes}\n\nSHA-256: ${sha}\n`);
  let rel = (api([`repos/${repo}/releases?per_page=100`]) || []).find((r) => r.draft && r.tag_name === tag);
  const fields = ['-f', `tag_name=${tag}`, '-f', `target_commitish=${head}`, '-f', `name=Schaaklab ${version}`, '-F', `body=@${body}`];
  rel = rel
    ? api(['-X', 'PATCH', `repos/${repo}/releases/${rel.id}`, ...fields])
    : api(['-X', 'POST', `repos/${repo}/releases`, ...fields, '-F', 'draft=true']);
  console.log(`Draft release ${tag} (${rel.id}) on commit ${head.slice(0, 7)}.`);

  for (const a of rel.assets || []) if (a.name === name) api(['-X', 'DELETE', `repos/${repo}/releases/assets/${a.id}`]);
  console.log('Uploading the setup…');
  const asset = api(['-X', 'POST', `https://uploads.github.com/repos/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`,
    '-H', 'Content-Type: application/octet-stream', '--input', file]);
  const digest = String(asset && asset.digest || '');
  if (!asset || asset.size !== size || asset.name !== name || (digest && digest !== `sha256:${sha}`)) {
    die(`The uploaded file does not match (name ${asset && asset.name}, size ${asset && asset.size}, ${digest || 'no digest'}). The release stays a draft.`);
  }

  api(['-X', 'PATCH', `repos/${repo}/releases/${rel.id}`, '-F', 'draft=false', '-f', 'make_latest=true']);
  const latest = api([`repos/${repo}/releases/latest`]);
  if (!latest || latest.tag_name !== tag) die(`Published, but GitHub's latest release is ${latest ? latest.tag_name : 'none'}.`);
  console.log(`Published: https://github.com/${repo}/releases/tag/${tag}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
