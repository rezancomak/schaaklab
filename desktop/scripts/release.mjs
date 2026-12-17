// Publishes dist/Schaaklab-Setup-<version>.exe as a GitHub release of package.json's updateRepo, which is where
// the app's updater looks (main.js: latestRelease). The release notes come from release-notes/<version>.md and get
// a "SHA-256: <hex>" line, so the app can check the download even where GitHub gives no digest for the file.
//
//   npm run dist && npm run release
//
// Needs the GitHub CLI (gh), signed in with push rights on the repository, and a public repository: the app asks
// GitHub without signing in.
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

const name = `Schaaklab-Setup-${version}.exe`;
const file = join(root, 'dist', name);
if (!existsSync(file)) die(`${file} is missing: run "npm run dist" first.`);
const notesPath = join(root, 'release-notes', `${version}.md`);
if (!existsSync(notesPath)) die(`${notesPath} is missing: write what is new in this version first.`);
const notes = readFileSync(notesPath, 'utf8').replace(/^.*SHA-?256.*$/gim, '').trim();
if (!notes) die(`${notesPath} is empty.`);

const hash = createHash('sha256');
for await (const chunk of createReadStream(file)) hash.update(chunk);
const sha = hash.digest('hex');
console.log(`${name}: ${(statSync(file).size / 1048576).toFixed(1)} MB, SHA-256 ${sha}`);

const dir = mkdtempSync(join(tmpdir(), 'schaaklab-release-'));
try {
  writeFileSync(join(dir, 'notes.md'), `${notes}\n\nSHA-256: ${sha}\n`);
  execFileSync('gh', ['release', 'create', `v${version}`, file, '--repo', repo, '--title', `Schaaklab ${version}`,
    '--notes-file', join(dir, 'notes.md'), '--latest'], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`Published: https://github.com/${repo}/releases/tag/v${version}`);
