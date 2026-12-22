import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { outputs } from './build.mjs';

const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));

const pkg = JSON.parse(await readFile('package.json', 'utf8'));

const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, pkg.version, 'Update the manifest and package versions together');
assert.equal(lock.version, pkg.version, 'Update the version in package-lock.json');
assert.equal(
  lock.packages[''].version,
  pkg.version,
  'Update the root package in package-lock.json',
);
assert.ok(manifest.description.trim() && manifest.description.length <= 132);
assert.ok(manifest.icons[128]);

const files = {};

const paths = new Set([
  ...outputs,
  'manifest.json',
  'panel.html',
  'privacy.html',
  'LICENSE.txt',
  'Open-Sans-LICENSE.txt',
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
]);

for (const path of [...paths].sort()) {
  assert.match(path, /^(?:[\w-]+\/)*[\w-]+\.(?:json|html|css|js|txt|woff2|png)$/);
  files[path] = await readFile(join('dist', path));
}

for (const path of [
  manifest.background.service_worker,
  'content.js',
  'panel.js',
  'privacy.css',
  'styles.css',
]) {
  assert.ok(files[path]?.length, `Missing extension file: ${path}`);
}

function checkPng(file, width, height, channels) {

  assert.equal(file.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(file.readUInt32BE(16), width);
  assert.equal(file.readUInt32BE(20), height);
  assert.equal(file[24], 8);
  assert.equal(file[25], channels);
}

for (const [size, path] of Object.entries(manifest.icons)) {
  checkPng(files[path], Number(size), Number(size), 6);
}

assert.deepEqual(files[manifest.icons[128]], await readFile('assets/store/icon-128.png'));

for (const name of ['01-select', '02-review', '03-settings', '04-saved']) {
  checkPng(await readFile(`assets/store/${name}.png`), 1280, 800, 2);
}

checkPng(await readFile('assets/store/small-440x280.png'), 440, 280, 2);

checkPng(await readFile('assets/store/marquee-1400x560.png'), 1400, 560, 2);

// Fixed timestamps and sorted paths make identical builds reproducible.
const zip = zipSync(files, { level: 9, mtime: new Date(2000, 0, 1) });

const unpacked = unzipSync(zip);

assert.deepEqual(Object.keys(unpacked), Object.keys(files));

for (const [path, data] of Object.entries(unpacked)) {
  assert.ok(files[path].equals(data), `ZIP verification failed for ${path}`);
}

if (process.argv.includes('--test')) {
  const temp = await mkdtemp(join(tmpdir(), 'snap-scrape-release-'));

  try {

    for (const [path, data] of Object.entries(unpacked)) {
      const file = join(temp, path);

      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, data);
    }

    execFileSync(process.execPath, ['--test', 'tests/browser.test.mjs'], {
      env: { ...process.env, SNAP_EXTENSION_PATH: temp },
      stdio: 'inherit',
    });

  } finally {

    await rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

// Produce a standalone, hostable copy from the very same policy as the panel.
const css = files['privacy.css'].toString().replaceAll(/@font-face\{[^}]*\}/g, '');

const policy = files['privacy.html']
  .toString()
  .replace(/<link rel="stylesheet" href="privacy\.css"\s*\/?>/, () => `<style>${css}</style>`)
  .replaceAll(
    /icons\/icon\d+\.png/g,
    (path) => 'data:image/png;base64,' + files[path].toString('base64'),
  );

assert.ok(policy.includes('Limited Use'), 'Missing privacy policy text');
assert.ok(
  policy.includes('<style>') && !policy.includes('privacy.css'),
  'Privacy CSS was not inlined',
);
assert.ok(!css.includes('url('), 'Standalone privacy policy depends on external assets');

const archive = `release/${pkg.name}-${manifest.version}.zip`;

const digest = createHash('sha256').update(zip).digest('hex');

await mkdir('release', { recursive: true });

await writeFile('release/privacy.html', policy);

await writeFile(archive, zip);

console.log(`${archive} (${paths.size} files, ${zip.length} bytes)\nSHA-256 ${digest}`);
