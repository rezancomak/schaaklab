// Builds the Windows app and its setup from web/ (run scripts/build-web.mjs first, or `npm run dist`):
//   dist/Schaaklab-win32-x64/          the app as it is installed
//   dist/Schaaklab-Setup-<version>.exe  the setup to send to people
// Runs on Linux as well: @electron/packager writes the .exe icon and version info with resedit (no Wine),
// and the setup is made with makensis (NSIS 3, e.g. `apt-get install nsis`).
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const out = path.join(root, 'dist');
const icon = path.join(root, 'build', 'icon.ico');
const KEEP = new Set(['main.js', 'preload.js', 'package.json', 'web', 'build']);

await fs.access(path.join(root, 'web', 'index.html')).catch(() => {
  throw new Error('web/ is missing: run `node scripts/build-web.mjs` first.');
});
await fs.rm(out, { recursive: true, force: true });

const [appDir] = await packager({
  dir: root,
  out,
  platform: 'win32',
  arch: 'x64',
  name: pkg.productName,
  executableName: pkg.productName,
  appVersion: pkg.version,
  buildVersion: pkg.version,
  electronVersion: pkg.devDependencies.electron,
  icon,
  asar: true,
  prune: true,
  overwrite: true,
  quiet: true,
  appCopyright: 'Schaaklab, GPL-3.0-or-later',
  win32metadata: {
    CompanyName: 'Schaaklab',
    FileDescription: 'Schaaklab',
    ProductName: 'Schaaklab',
    InternalName: 'Schaaklab',
    OriginalFilename: 'Schaaklab.exe',
  },
  extraResource: [path.join(root, 'licenses')],
  // Only the app itself goes in: main.js, preload.js, package.json, web/ and the window icon.
  ignore: (p) => {
    if (!p) return false;
    const top = p.split('/')[1];
    if (!KEEP.has(top)) return true;
    return top === 'build' && p !== '/build' && p !== '/build/icon.png';
  },
});

// The app is in English: Chromium's other interface languages are not needed (about 40 MB).
const locales = path.join(appDir, 'locales');
for (const f of await fs.readdir(locales)) if (f !== 'en-US.pak') await fs.rm(path.join(locales, f));

const setup = path.join(out, `Schaaklab-Setup-${pkg.version}.exe`);
execFileSync('makensis', [
  '-V2',
  `-DVERSION=${pkg.version}`,
  `-DSRC=${appDir}`,
  `-DICON=${icon}`,
  `-DOUTFILE=${setup}`,
  path.join(root, 'installer', 'schaaklab.nsi'),
], { stdio: 'inherit' });

const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
const { size } = await fs.stat(setup);
console.log(`${path.relative(root, appDir)}/ built`);
console.log(`${path.relative(root, setup)}: ${mb(size)}`);
