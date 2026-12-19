/* global chrome, document */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { center, connectPanel, extension, launchBrowser, mouse, tileCenter, until } from './panel.mjs';

const store = process.argv.includes('--store');
const out = store ? 'assets/store' : 'assets/screenshots';
const screenshots = new Map();
const native = process.platform === 'win32' && !process.argv.includes('--headless');

function powershell(script, ...args) {
  execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', script, ...args,
  ], { windowsHide: true, stdio: 'inherit' });
}

if (native && !process.argv.includes('--on-desktop')) {
  powershell('tests/screenshot-desktop.ps1', process.execPath, ...(store ? ['-Store'] : []));
  process.exit(0);
}

const width = store ? 1280 : 1440;
const height = store ? 800 : 840;
const panelWidth = 730;
const files = new Map([
  ['/albums', ['text/html; charset=utf-8', await readFile('tests/fixtures/gallery.html')]],
  ['/mountains.svg', ['image/svg+xml', await readFile('tests/fixtures/mountains.svg')]],
  ['/font.woff2', ['font/woff2', await readFile('node_modules/@fontsource-variable/open-sans/files/open-sans-latin-wght-normal.woff2')]],
]);
for (const file of await readdir('tests/fixtures/photos')) {
  if (file.endsWith('.jpg')) {
    files.set('/' + file, ['image/jpeg', await readFile('tests/fixtures/photos/' + file)]);
  }
}
const server = createServer((req, res) => {
  const file = files.get(req.url);
  if (file) {
    res.writeHead(200, { 'Content-Type': file[0], 'Content-Length': file[1].length }).end(file[1]);
  } else {
    res.writeHead(404).end();
  }
});

async function capture(context) {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const id = await worker.evaluate(() => chrome.runtime.id);
  const cdp = await context.browser().newBrowserCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
  const page = context.pages()[0];
  if (!native) {
    await page.setViewportSize({ width: width - panelWidth, height });
  }
  await page.goto('http://localhost/albums');
  await page.evaluate(() => document.fonts.ready);
  const total = await page.locator('img').count();
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id);
  const targets = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const { targetId } = targets.targetInfos.find(t => t.url === page.url());
  await cdp.send('Extensions.triggerAction', { id, targetId });
  const panel = await connectPanel(cdp, 'chrome-extension://' + id + '/panel.html?tabId=' + tabId);
  if (!native) {
    await panel.size(panelWidth, height);
  }
  // Include the 320 px photos in the sample albums.
  await until(() => panel.inspect('!!document.querySelector("#ignore-small:enabled:checked")'),
    'default size filter');
  // Fit all five columns of the sample albums at 128 px.
  await panel.click('#smaller');
  await panel.toggleOptions('#ignore-small');
  await panel.count(0, total);
  await until(() => panel.inspect(`getComputedStyle(document.querySelector('#loading')).display === 'none' &&
    document.querySelectorAll('.tile').length === ${total} &&
    document.querySelectorAll('.post').length === 2 &&
    [...document.images].every(img => img.complete && img.naturalWidth > 0)`), 'album previews');
  await panel.inspect('document.fonts.ready.then(() => true)');
  assert.equal(await panel.inspect('document.querySelector(".tiles").children.length'), 5);

  async function snapshot(name) {
    const path = resolve(out, name + '.png');
    screenshots.set(name, path);
    await until(() => panel.inspect('!document.getAnimations().length'), 'panel animations');
    if (native) {
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
      const browser = processInfo.find(p => p.type === 'browser');
      powershell('tests/capture-window.ps1', browser.id, width, height, path);
      return;
    }

    // Headless Chromium exposes the tab and native panel as separate surfaces.
    const tab = await page.screenshot();
    const { data } = await panel.send('Page.captureScreenshot');
    const canvas = await context.newPage();
    await canvas.setViewportSize({ width, height });
    await canvas.setContent(`<body style="margin:0;display:flex">
      <img src="data:image/png;base64,${tab.toString('base64')}">
      <img src="data:image/png;base64,${data}">`);
    await canvas.screenshot({ path });
    await canvas.close();
  }

  // Window focus can change during a native capture, cancelling an in-progress drag.
  await panel.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const start = await tileCenter(panel, 0);
  const end = await tileCenter(panel, 8);
  start.x -= 38;
  start.y -= 35;
  end.x += 36;
  end.y += 32;
  await mouse(panel, 'mousePressed', start);
  await mouse(panel, 'mouseMoved', end);
  await until(async () => (await panel.summary()) === '8 selected · 0 saved · 0 failed', 'drag preview');
  await snapshot(store ? '01-select' : 'default-drag');
  assert.equal(await panel.summary(), '8 selected · 0 saved · 0 failed');
  await panel.escape();
  await mouse(panel, 'mouseReleased', end);
  await panel.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await panel.count(0, total);

  async function click(selector, index = 0) {
    const point = await center(panel, selector, index);
    await mouse(panel, 'mousePressed', point);
    await mouse(panel, 'mouseReleased', point);
  }

  await click('#options');
  await click('#advanced-mode');
  await click('#close-options');
  await click('.post input', 1);
  await click('.tile', 0);
  await click('.tile', 1);
  await panel.count(7, total);
  assert.ok(await panel.inspect(`document.querySelector('.post input:checked') &&
    !!document.querySelector('.post input:indeterminate')`));

  if (!store) {
    async function panelScreenshot(name) {
      await until(() => panel.inspect('!document.getAnimations().length'), 'panel animations');
      const { data } = await panel.send('Page.captureScreenshot');
      await writeFile(out + '/' + name + '.png', Buffer.from(data, 'base64'));
    }

    await panelScreenshot('batch-mode');
    await click('#options');
    assert.ok(await panel.inspect(`document.querySelector('#options-menu:popover-open') &&
      document.querySelector('#ignore-gifs:checked') &&
      document.querySelector('#advanced-mode:checked') &&
      !document.querySelector('#options-menu input:checked:not(#advanced-mode, #ignore-gifs)')`));
    await panelScreenshot('settings');
    return;
  }

  await page.click('#albums');
  assert.ok(await panel.inspect(`[...document.querySelectorAll('.tile')].at(-1).getBoundingClientRect().bottom <=
    document.querySelector('#download').getBoundingClientRect().top`), 'Download button clears the last row');
  await snapshot('02-review');
  await page.click('#alpine .caption');
  await page.click('#alpine img:nth-child(2)');
  await click('#options');
  await panel.click('#sequential');
  await panel.click('#handle-folder');
  assert.ok(await panel.inspect(`document.querySelector('#options-menu:popover-open') &&
    document.querySelector('#sequential').checked && document.querySelector('#handle-folder').checked`));
  await snapshot('03-settings');

  await panel.click('#close-options');
  await page.click('#albums');
  await page.click('#coast .caption');
  await click('#download');
  await until(() => panel.inspect(`document.querySelectorAll('.saved').length === 7 &&
    !document.querySelector('dialog[open]')`), 'seven completed downloads', 20000);
  await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  assert.equal(await panel.summary(), '0 selected · 7 saved · 0 failed');
  assert.equal((await readdir(join(downloads, 'Ridgeline'))).length, 7);
  await snapshot('04-saved');
}

// Render the artwork at 1:1, independent of the desktop window's display scale.
async function storeArtwork() {
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    // Keep upload copies separate from the README images, icon and promotional tiles.
    const page = await browser.newPage({ viewport: { width, height } });
    assert.ok(screenshots.size >= 1 && screenshots.size <= 5);
    await mkdir('release/screenshots', { recursive: true });
    for (const [name, path] of screenshots) {
      await page.goto(pathToFileURL(path).href);
      const image = page.locator('img');
      assert.deepEqual(await image.evaluate(img => [img.naturalWidth, img.naturalHeight]), [1280, 800]);
      await page.screenshot({ path: `release/screenshots/${name}.jpg`, quality: 97 });
    }
    console.log(`Store screenshots ready in release/screenshots (${screenshots.size} JPEGs, 1280 × 800)`);

    // Leave the last PNG document before setting the icon preview's HTML.
    await page.goto('about:blank');
    await page.setViewportSize({ width: 128, height: 128 });
    const icon = await readFile('src/icons/icon96.png', 'base64');
    await page.setContent(`<!doctype html><body style="margin:16px">
      <img style="display:block" src="data:image/png;base64,${icon}"></body>`);
    const png = await page.screenshot({ omitBackground: true });
    await writeFile(out + '/icon-128.png', png);
    await writeFile('src/icons/icon128.png', png);

    await page.goto(pathToFileURL(resolve('tests/fixtures/promo.html')).href);
    assert.ok(await page.evaluate(() => [...document.images].every(img => img.naturalWidth)));
    for (const [name, width, height] of [['small', 440, 280], ['marquee', 1400, 560]]) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${out}/${name}-${width}x${height}.png` });
    }
  } finally {
    await browser.close();
  }
}

await mkdir(out, { recursive: true });
const root = await mkdtemp(join(tmpdir(), 'snap-scrape-shots-'));
const profile = join(root, 'profile');
const downloads = join(root, 'downloads');
try {
  await mkdir(join(profile, 'Default'), { recursive: true });
  await mkdir(downloads);
  // Chrome derives the ID of an unpacked extension from its absolute path.
  const id = createHash('sha256').update(extension, 'utf16le').digest('hex').slice(0, 32)
    .replace(/./g, digit => String.fromCharCode(97 + parseInt(digit, 16)));
  await writeFile(join(profile, 'Default', 'Preferences'), JSON.stringify({
    download: { default_directory: downloads, prompt_for_download: false },
    extensions: { pinned_extensions: [id] },
    side_panel: { id_to_width: { kExtension: panelWidth + 18 } },
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const context = await launchBrowser(profile, downloads, {
    headless: !native,
    args: [
      // Keep the address bar stable while letting the OS assign a free port.
      '--host-resolver-rules=MAP localhost 127.0.0.1:' + server.address().port,
      '--force-dark-mode',
      '--disable-lcd-text',
      '--disable-infobars',
      '--force-device-scale-factor=1',
      // Leave the Windows resize borders outside the captured client area.
      `--window-size=${width + 16},${height + 8}`,
    ],
  });
  try {
    await capture(context);
  } finally {
    await context.close();
  }
} finally {
  server.close();
  server.closeAllConnections();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}

if (store) {
  await storeArtwork();
}
