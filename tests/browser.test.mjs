/* global chrome, document, history, indexedDB */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { center, clickAt, launchBrowser, mouse, openPanel, tileCenter, until } from './panel.mjs';

const fuchsia400 = 'oklch(0.74 0.238 322.16)';

function filenameTime(name) {
  const match = name.match(/ (\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d{3})\./);
  assert.ok(match, name);
  const [year, month, day, hour, minute, second, milliseconds] = match.slice(1).map(Number);
  return new Date(2000 + year, month - 1, day, hour, minute, second, milliseconds).getTime();
}

async function selectFeed(panel, total) {
  await panel.count(0, total);
  await panel.click('#all');
  await panel.count(total, total);
}

async function rescan(panel) {
  await panel.click('#options');
  assert.ok(await panel.inspect(`(() => {
    const button = document.querySelector('#options-menu:popover-open #rescan');
    if (!button?.checkVisibility()) return false;
    button.click();
    return !document.querySelector('#options-menu:popover-open') && document.querySelector('#loading').checkVisibility();
  })()`), 'Rescan Page closes Settings and starts loading the gallery');
}

async function checkStickyPost(panel) {
  const scroll = (top) => panel.inspect(`(async () => {
    const grid = document.querySelector('#viewport');
    grid.scrollTop = ${top};
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const sticky = document.querySelector('#sticky-post');
    return {
      title: sticky.checkVisibility() ? sticky.innerText : '',
      first: document.querySelector('.tile').getBoundingClientRect().top - grid.getBoundingClientRect().top,
      height: grid.scrollHeight,
    };
  })()`);
  const start = await scroll(0);
  assert.equal(start.title, '');
  assert.equal(start.first, 53, 'the first row clears the toolbar by one image gap');
  assert.deepEqual(await scroll(start.first - 1), { ...start, first: 1 }, 'one pixel of the heading remains');
  assert.deepEqual(await scroll(start.first), { ...start, first: 0, title: 'Mountain escapes' });
  assert.ok(await panel.inspect(`(() => {
    const post = document.querySelector('#sticky-post label');
    const box = post.getBoundingClientRect();
    const tools = document.querySelector('.actions').getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(document.querySelector('.gallery-controls')).columnGap);
    return box.top === tools.top && box.right + gap <= tools.left &&
      getComputedStyle(post).border === '1px solid rgba(255, 255, 255, 0.13)' &&
      document.elementFromPoint((box.right + tools.left) / 2, box.top + 10).closest('#rows') !== null;
  })()`), 'the sticky selector leaves the gallery accessible between the two toolbars');

  await panel.toggleOptions('#advanced-mode');
  assert.equal(await panel.inspect('document.querySelector("#sticky-post").innerText'), 'Mountain escapes');
  assert.ok(await panel.inspect(`(() => {
    const post = document.querySelector('#sticky-post label');
    const input = post.querySelector('input');
    return input.disabled && !input.checkVisibility() && getComputedStyle(post).cursor === 'default';
  })()`), 'the pinned title is read-only outside Batch Mode');
  await panel.click('#sticky-post .title');
  await panel.count(0, 50);
  const onDemand = await scroll(0);
  assert.equal(onDemand.title, '');
  assert.deepEqual(await scroll(onDemand.first - 1), { ...onDemand, first: 1 });
  assert.deepEqual(await scroll(onDemand.first), { ...onDemand, first: 0, title: 'Mountain escapes' });
  await panel.toggleOptions('#advanced-mode');
  assert.ok(await panel.inspect('document.querySelector("#sticky-post input").checkVisibility()'));

  await clickTile(panel, 0);
  await panel.count(1, 50);
  assert.ok(await panel.inspect('document.querySelector("#sticky-post input").indeterminate'));
  for (const [control, count] of [['.title', 0], ['input', 10]]) {
    await clickAt(panel, '#sticky-post ' + control);
    await panel.count(count, 50);
    assert.equal(await panel.inspect('document.querySelector("#viewport").scrollTop'), start.first);
  }
  assert.deepEqual(await scroll(start.first - 1), { ...start, first: 1 });
  assert.ok(await panel.inspect('document.querySelector(".post input").checked'));
  await panel.click('.post input');
  await panel.count(0, 50);

  const second = await panel.inspect('document.querySelectorAll(".post")[1].offsetTop');
  assert.equal((await scroll(second - 20)).title, '', 'the next heading is unobstructed');
  assert.equal((await scroll(second + 33)).title, '');
  assert.equal((await scroll(second + 34)).title, 'Stone and sunlight');

  // Each fixture post has ten photos. The fourth has a title wider than the panel.
  const postHeight = second + 34 - start.first;
  assert.match((await scroll(start.first + 3 * postHeight)).title, /^A very long post title/);
  const titleFits = (selector) => panel.inspect(`(() => {
    const label = document.querySelector('${selector} label');
    const title = label.querySelector('.title');
    const gap = parseFloat(getComputedStyle(document.querySelector('.gallery-controls')).columnGap);
    const left = document.querySelector('.actions').getBoundingClientRect().left;
    return title.title === title.textContent && title.scrollWidth > title.clientWidth &&
      getComputedStyle(title).textOverflow === 'ellipsis' &&
      Math.abs(label.getBoundingClientRect().right + gap - left) < 1;
  })()`);
  assert.ok(await titleFits('#sticky-post'), 'a long title uses all the space up to the gap');
  await panel.size(318);
  await until(() => panel.inspect('document.querySelector(".tiles").children.length === 1'), 'one column');
  assert.ok(await titleFits('#sticky-post'), 'the sticky heading fits after narrowing the panel');
  await panel.toggleOptions('#advanced-mode');
  assert.ok(await titleFits('#sticky-post'), 'the pinned title uses the extra space when Batch Mode is off');
  await panel.toggleOptions('#advanced-mode');
  await scroll(0);
  assert.ok(await titleFits('.post'), 'the original heading also clears the toolbar');
  await panel.size(720);
  await until(() => panel.inspect('document.querySelector(".tiles").children.length === 4'), 'four columns');
  assert.deepEqual(await scroll(0), start);
}

async function checkDialogLayout(panel, selector) {
  const originalSize = await panel.inspect('[innerWidth, innerHeight]');
  for (const width of [516, 360, 280]) {
    await panel.size(width);
    const layout = await panel.inspect(`(() => {
      const dialog = document.querySelector('${selector}:modal');
      const buttons = [...dialog.querySelectorAll('form button')];
      return {
        width: dialog.offsetWidth,
        fits: dialog.scrollWidth <= dialog.clientWidth &&
          buttons.every(button => button.scrollWidth <= button.clientWidth),
        rows: buttons.map(button => button.offsetTop),
        order: buttons.sort((a, b) => a.offsetTop - b.offsetTop || a.offsetLeft - b.offsetLeft)
          .map(button => button.value),
      };
    })()`);
    assert.equal(layout.width, Math.min(480, width - 24), selector + ' width at ' + width);
    assert.ok(layout.fits, selector + ' fits at ' + width);
    const actions = width === 280 ? layout.rows.slice(0, 2) : layout.rows;
    assert.ok(actions.every(top => top === actions[0]), selector + ' actions stay side by side at ' + width);
    if (selector === '#confirm-on-demand') {
      assert.deepEqual(layout.order, width === 280
        ? ['discard', 'download', 'cancel'] : ['cancel', 'discard', 'download']);
    }
  }
  await panel.size(...originalSize);
}

async function duplicatePrompt(panel, multiple) {
  await until(() => panel.inspect('document.querySelector("#confirm-duplicates").matches(":modal")'),
    'duplicate download confirmation');
  assert.equal(await panel.inspect('document.activeElement.id'), 'skip-duplicates');
  assert.equal(await panel.inspect('document.activeElement.textContent'), multiple ? 'Skip duplicates' : 'Cancel');
  const message = await panel.inspect('document.querySelector("#duplicate-message").textContent');
  assert.ok(!message.includes('http'));
  if (multiple) {
    assert.match(message, /saved or downloading/);
  }
}

async function downloadAgain(panel, multiple = false) {
  await duplicatePrompt(panel, multiple);
  await panel.click('#confirm-duplicates [value=continue]');
}

const shift = 8;
const ctrl = 2;

const clickTile = (panel, index, modifiers) => clickAt(panel, '.tile', index, modifiers);

async function dragTiles(panel, from, to, modifiers, beforeRelease) {
  const start = await tileCenter(panel, from);
  const end = await tileCenter(panel, to);
  await mouse(panel, 'mousePressed', start, modifiers);
  await mouse(panel, 'mouseMoved', end, modifiers);
  await beforeRelease?.();
  await mouse(panel, 'mouseReleased', end, modifiers);
  assert.ok(await panel.inspect('!document.querySelector(".selection-box")'));
}

async function checkMultiSelection(panel) {
  const pressed = () => panel.inspect(`[...document.querySelectorAll(".tile")]
    .flatMap((tile, index) => tile.ariaPressed === "true" ? [index] : [])`);

  await dragTiles(panel, 0, 5, 0, async () => {
    await until(() => panel.inspect('document.querySelector(".selection-box")?.offsetHeight > 100'), 'box preview');
    assert.deepEqual(await pressed(), [0, 1, 4, 5]);
    assert.equal(await panel.summary(), '4 selected · 0 saved · 0 failed');
    await panel.count(50, 50);
    await panel.screenshot('selection-box');
  });
  await panel.count(4, 50);
  assert.deepEqual(await pressed(), [0, 1, 4, 5]);
  await dragTiles(panel, 5, 0, ctrl);
  await panel.count(0, 50);
  assert.ok(await panel.inspect('document.querySelector("#auto-select").checked'));
  await clickTile(panel, 12);
  await clickTile(panel, 8, shift);
  assert.deepEqual(await pressed(), [8, 9, 10, 11, 12]);
  await clickTile(panel, 9);
  await clickTile(panel, 11, shift);
  assert.deepEqual(await pressed(), [8, 12]);
  await dragTiles(panel, 1, 0, shift);
  assert.deepEqual(await pressed(), [0, 1, 8, 12]);
  await dragTiles(panel, 0, 6, 0, async () => {
    await until(async () => (await panel.summary()).startsWith('6 selected'), 'temporary selection count');
    await panel.escape();
  });
  assert.deepEqual(await pressed(), [0, 1, 8, 12]);
  assert.equal(await panel.summary(), '4 selected · 0 saved · 0 failed');

  const start = await tileCenter(panel, 0);
  const bottom = await panel.inspect('document.querySelector("main").getBoundingClientRect().bottom');
  const end = { x: start.x, y: bottom - 2 };
  await mouse(panel, 'mousePressed', { x: 3, y: start.y });
  await mouse(panel, 'mouseMoved', end);
  await until(async () => Number.parseInt(await panel.summary(), 10) >= 11, 'box edge scrolling');
  await mouse(panel, 'mouseReleased', end);
  assert.ok(await panel.inspect('Number(document.querySelector("#rows").dataset.selected) >= 11'));
  await panel.inspect('document.querySelector("main").scrollTop=0');
  await until(() => panel.inspect('document.body.innerText.includes("Mountain escapes")'), 'first rows after drag');
  assert.deepEqual((await pressed()).slice(0, 4), [0, 4, 8, 10]);
  await panel.click('#all');
  await panel.count(50, 50);
}

async function checkThumbnailSize(panel) {
  const sizes = () => panel.inspect('Array.from(document.querySelectorAll(".tile"), el => el.offsetWidth)');
  const columns = () => panel.inspect('document.querySelector(".tiles").children.length');
  const initial = await columns();
  await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await tileCenter(panel, 0) });
  assert.deepEqual([...new Set(await sizes())], [160]);
  await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await panel.click('#larger');
  assert.deepEqual([...new Set(await sizes())], [192]);
  assert.equal(await columns(), Math.max(1, initial - 1));
  await panel.click('#smaller');
  await panel.click('#smaller');
  assert.deepEqual([...new Set(await sizes())], [128]);
  assert.ok(await columns() > initial);
  await panel.click('#larger');
  assert.equal(await columns(), initial);
}

async function wheel(panel, deltaY, modifiers = 0) {
  await panel.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', ...await center(panel, '#viewport'), deltaX: 0, deltaY, modifiers,
  });
}

async function tabToNextPhoto(panel, index) {
  await panel.inspect(`document.querySelectorAll(".open-photo")[${index}].focus()`);
  for (const type of ['keyDown', 'keyUp']) {
    await panel.send('Input.dispatchKeyEvent', { type, code: 'Tab', key: 'Tab', windowsVirtualKeyCode: 9 });
  }
}

async function resetZoom(panel) {
  for (const type of ['keyDown', 'keyUp']) {
    await panel.send('Input.dispatchKeyEvent', {
      type, code: 'Digit0', key: '0', windowsVirtualKeyCode: 48, modifiers: ctrl,
    });
  }
}

async function checkView(panel, size) {
  // On open or reopen the rows can arrive before Chrome's first resize applies the saved zoom.
  await until(() => panel.inspect(`document.querySelector('.tile')?.offsetWidth === ${size}`),
    `thumbnail size of ${size} px`);
  assert.ok(await panel.inspect(`!document.querySelector('header, footer, #fullscreen') &&
    document.querySelector('#viewport').getBoundingClientRect().height === innerHeight`));
}

async function checkPinnedProgress(panel, label) {
  assert.deepEqual(await panel.inspect(`(() => {
    const bar = document.querySelector('#loading');
    const box = bar.getBoundingClientRect();
    const grid = document.querySelector('#viewport').getBoundingClientRect();
    return [bar.checkVisibility(), bar.ariaLabel, box.top, box.left, box.right === innerWidth,
      box.height, grid.top, grid.height === innerHeight];
  })()`), [true, label, 0, 0, true, 3, 0, true]);
}

async function checkScrollShortcuts(panel) {
  const size = () => panel.inspect('document.querySelector(".tile").offsetWidth');
  const left = () => panel.inspect('document.querySelector("#viewport").scrollLeft');

  await wheel(panel, -100, ctrl);
  await until(async () => await size() === 192, 'Ctrl + scroll up enlarges thumbnails');
  await wheel(panel, 100, ctrl);
  await until(async () => await size() === 160, 'Ctrl + scroll down shrinks thumbnails');

  // Narrow the panel around an enlarged image so Chrome has room to scroll horizontally.
  const width = await panel.inspect('innerWidth');
  for (let i = 0; i < 7; i++) {
    await panel.click('#larger');
  }
  await panel.size(318);
  const settings = await center(panel, '#options');
  await wheel(panel, 100, shift);
  await until(async () => await left() > 0, 'Shift + scroll down moves right');
  assert.deepEqual(await center(panel, '#options'), settings);
  await wheel(panel, -100, shift);
  await until(async () => await left() === 0, 'Shift + scroll up moves left');
  assert.equal(await size(), 384);
  assert.equal(await panel.inspect('document.querySelector("#viewport").scrollTop'), 0);

  await resetZoom(panel);
  assert.equal(await size(), 160, 'Ctrl + 0 restores 100%');
  await panel.size(width);
}

async function checkScrollSync(panel, enabled) {
  assert.deepEqual(await panel.inspect(`(() => {
    const button = document.querySelector('#scroll-sync');
    if (!button.checkVisibility()) return null;
    return {
      pressed: button.ariaPressed, title: button.title,
      on: button.querySelector('.sync-on').checkVisibility(),
      off: button.querySelector('.sync-off').checkVisibility(),
    };
  })()`), enabled === null ? null : {
    pressed: String(enabled), title: enabled ? 'Disable scroll sync' : 'Enable scroll sync',
    on: enabled, off: !enabled,
  });
}

async function waitForCenteredPhoto(panel, index) {
  await until(() => panel.inspect(`(() => {
    const rect = document.querySelector('.tile[aria-label="Image ${index + 1}"]')?.getBoundingClientRect();
    const view = document.querySelector('#viewport').getBoundingClientRect();
    return rect && Math.abs(rect.top + rect.height / 2 - view.top - view.height / 2) <= 1;
  })()`), 'gallery follows Twitter to image ' + (index + 1));
}

async function checkXPostCarousel(panel, page) {
  const home = 'https://x.com/home';
  const photo = (post, slide) => `<a href="/author/status/${post}/photo/${slide}">
    <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/post${post}-${slide}?format=jpg&amp;name=360x360"></div>
  </a>`;
  await page.route(home, route => route.fulfill({
    contentType: 'text/html',
    body: `<main><article data-testid="tweet">
      <a href="/author/status/710"><time datetime="2026-05-10T12:00:00Z"></time></a>
      <button data-testid="like"></button><nav role="navigation">
        <div data-testid="ScrollSnap-SwipeableList"><div data-testid="ScrollSnap-List" role="tablist">
          ${[1, 2, 3, 4].map(i => photo(710, i)).join('')}
        </div></div>
      </nav></article><article data-testid="tweet">${photo(711, 1)}</article></main>`,
  }));
  await page.goto(home);
  await panel.count(0, 5);

  await page.evaluate(() => {
    const button = document.querySelector('button');
    button.onclick = () => {
      document.body.dataset.liked = 'clicked';
    };
    button.dataset.testid = 'unlike';
  });
  await until(() => panel.inspect(`document.querySelectorAll('.liked').length === 4 &&
    document.querySelectorAll('.post-date').length === 4 &&
    document.querySelector('.post-date').dateTime === '2026-05-10T12:00:00.000Z'`),
    'native X likes and post date apply to all photos in the post');
  await page.evaluate(() => {
    document.querySelector('button').dataset.testid = 'like';
  });
  await until(() => panel.inspect('!document.querySelector(".liked")'), 'native X unlike removes hearts');
  assert.equal(await page.getAttribute('body', 'data-liked'), null);

  // X can change the route before replacing any articles. The clicked post
  // belongs on the new page, while the other feed posts must stay behind.
  for (const [id, count] of [[710, 4], [711, 1]]) {
    await page.evaluate(id => history.pushState({}, '', '/author/status/' + id + '?s=20'), id);
    await panel.count(0, count);
    assert.deepEqual(await panel.inspect('Array.from(document.images, image => new URL(image.src).pathname)'),
      Array.from({ length: count }, (_, i) => '/media/post' + id + '-' + (i + 1)));
    await page.evaluate(() => history.back());
    await panel.count(0, 5);
  }

  await page.evaluate(() => {
    document.querySelector('a[href$="/710/photo/3"]').onclick = event => {
      event.preventDefault();
      history.pushState({}, '', event.currentTarget.href);
    };
  });
  await panel.click('.open-photo[data-number="3"]');
  await until(() => page.url().endsWith('/710/photo/3'), 'Open on X finds the third carousel photo');
  await until(() => panel.inspect('!!document.querySelector(".close-photo")'), 'active carousel photo');
  await panel.click('.close-photo');
  await until(() => page.url() === home, 'return to the original X feed');
  await panel.count(0, 5);
}

async function checkSyncedPhotoViewer(panel, page) {
  const viewport = 'document.querySelector("#viewport")';
  const galleryTop = () => panel.inspect(`${viewport}.scrollTop`);
  const sourceTop = () => page.evaluate(() => document.scrollingElement.scrollTop);
  const feedTop = await sourceTop();
  const before = await galleryTop();
  const open = async () => {
    await panel.click('.open-photo[data-number="22"]');
    await until(() => panel.inspect('!!document.querySelector(".close-photo")'), 'open photo with scroll sync');
    await page.locator('[role="dialog"]').waitFor({ state: 'attached' });
    await checkScrollSync(panel, true);
  };
  const closed = () => until(() => panel.inspect('!document.querySelector(".close-photo")'),
    'close the active photo');

  // The first viewer locks the document. Later views allow scrolling the feed behind the photo.
  await page.evaluate(() => {
    history.scrollRestoration = 'manual';
    const link = document.querySelectorAll('article a')[21];
    let lock = true;
    link.onclick = () => {
      history.pushState({}, '', link.href);
      const dialog = document.createElement('div');
      dialog.role = 'dialog';
      dialog.style.cssText = 'position:fixed; inset:0; overflow:auto';
      dialog.innerHTML = '<div style="height:200vh">Photo</div>';
      globalThis.setTimeout(() => {
        document.body.append(dialog);
        if (lock) {
          document.scrollingElement.scrollTop = 0;
          lock = false;
        }
      }, 80);
      globalThis.addEventListener('popstate', () => globalThis.setTimeout(() => dialog.remove(), 80),
        { once: true });
    };
  });
  await panel.inspect(`window.viewerMoved = false;
    ${viewport}.addEventListener('scroll', () => { window.viewerMoved = true; }, { once: true })`);
  await open();
  assert.equal(await sourceTop(), 0);
  assert.equal(await galleryTop(), before, 'opening a viewer keeps the gallery in place');
  await panel.click('.close-photo');
  await closed();
  // The document can return to its original position after the dialog is gone.
  await delay(150);
  await page.evaluate(top => {
    document.scrollingElement.scrollTop = top;
  }, feedTop);
  await delay(200);
  assert.equal(await panel.inspect('window.viewerMoved'), false, 'restoring the same feed never moves the gallery');

  await page.evaluate(() => {
    history.scrollRestoration = 'auto';
  });
  await open();
  await panel.inspect(`${viewport}.scrollTop = 310`);
  await until(async () => await sourceTop() > feedTop, 'the gallery scrolls the feed behind the photo');
  await delay(400);
  const synced = await sourceTop();
  assert.equal(await galleryTop(), 310, 'the background scroll does not echo back into the gallery');
  assert.equal(await page.locator('[role="dialog"]').evaluate(dialog => dialog.scrollTop), 0);
  assert.ok(page.url().endsWith('/621/photo/1'), 'scrolling keeps the same photo open');
  await panel.click('.close-photo');
  await closed();
  assert.equal(await galleryTop(), 310, 'closing keeps the latest gallery position');
  assert.equal(await sourceTop(), synced, 'closing preserves the synced feed position');

  await open();
  const reopened = await sourceTop();
  await panel.click('#scroll-sync');
  await panel.inspect(`${viewport}.scrollTop = 340`);
  await delay(200);
  assert.equal(await sourceTop(), reopened, 'turning off sync leaves the feed in place');
  await panel.click('#scroll-sync');
  await page.locator('[role="dialog"]').evaluate(dialog => {
    dialog.scrollTop = 150;
  });
  await delay(150);
  assert.equal(await galleryTop(), 340, 'scrolling inside the dialog leaves the gallery in place');
  await page.locator('article img').nth(26).evaluate(image => image.scrollIntoView({ block: 'center' }));
  const moved = await sourceTop();
  assert.notEqual(moved, reopened);
  await waitForCenteredPhoto(panel, 26);
  assert.ok(page.url().endsWith('/621/photo/1'), 'the gallery follows X while the viewer is still open');
  await page.evaluate(() => history.back());
  await closed();
  await waitForCenteredPhoto(panel, 26);
  assert.equal(await sourceTop(), moved, 'the gallery follows a background scroll without moving X again');
}

async function checkFeedScroll(panel, page) {
  await panel.size(600, 1200);
  // One source scroll event per gesture, even when loading the first posts.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const timeline = 'https://twitter.com/home';
  await page.route(timeline, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><style>article { height: 240px }</style><main style="min-height:12000px"></main>',
  }));
  await page.goto(timeline);
  const viewport = 'document.querySelector("#viewport")';
  const sourceTop = () => page.evaluate(() => document.scrollingElement.scrollTop);
  await until(() => panel.inspect('document.querySelector("#scroll-sync").checkVisibility()'),
    'scroll sync on a supported timeline');
  await checkScrollSync(panel, true);
  await panel.click('#scroll-sync');
  await checkScrollSync(panel, false);
  assert.ok(await panel.inspect('document.querySelector("#message").textContent.includes("Scroll the page")'));
  await wheel(panel, 100);
  await delay(200);
  assert.equal(await sourceTop(), 0, 'an empty gallery leaves X alone with sync off');

  await clickAt(panel, '#scroll-sync');
  await checkScrollSync(panel, true);
  assert.ok(await panel.inspect('document.querySelector("#message").textContent.includes("Scroll down here")'));
  await page.evaluate(() => {
    const append = (start, length) => {
      const photos = Array.from({ length }, (_, i) =>
        `<article><div data-testid="User-Name"><span>@TrailPhotos</span></div>
        <a href="/i/status/${start + i}/photo/1">
          <img width="128" height="128" src="https://pbs.twimg.com/media/extra${start + i}?format=jpg&amp;name=240x240">
        </a></article>`);
      document.querySelector('main').insertAdjacentHTML('beforeend', photos.join(''));
    };
    document.addEventListener('scroll', () => {
      append(600, 1);
      document.addEventListener('scroll', () => append(601, 32), { once: true });
    }, { once: true });
    document.addEventListener('scroll', function loadMore() {
      if (document.scrollingElement.scrollTop > 8000) {
        document.removeEventListener('scroll', loadMore);
        append(633, 16);
      }
    });
  });

  await panel.inspect(`${viewport}.focus()`);
  for (const type of ['keyDown', 'keyUp']) {
    await panel.send('Input.dispatchKeyEvent', {
      type, code: 'PageDown', key: 'PageDown', windowsVirtualKeyCode: 34,
    });
  }
  await panel.count(0, 1);
  assert.equal(await panel.inspect(`document.querySelector('.tile').getBoundingClientRect().top -
    document.querySelector('.actions').getBoundingClientRect().bottom`), 8, 'a single X photo clears the toolbar');
  const first = await sourceTop();
  assert.ok(first > 0 && first < page.viewportSize().height, 'Page Down advances an empty timeline with overlap');
  await delay(400);
  assert.ok(await panel.inspect(`${viewport}.scrollHeight === ${viewport}.clientHeight`));
  await wheel(panel, -100);
  await wheel(panel, 100, shift);
  await wheel(panel, 100, ctrl);
  await wheel(panel, -100, ctrl);
  await until(() => panel.inspect('document.querySelector(".tile").offsetWidth === 160'), 'zoom reset');
  assert.equal(await sourceTop(), first, 'upward scrolling, panning and zooming leave X alone');

  await wheel(panel, 100);
  await panel.count(0, 33);
  const second = await sourceTop();
  assert.ok(second > first, 'the wheel advances X when the gallery fits');
  await delay(400);
  assert.equal(await sourceTop(), second, 'new photos do not trigger more scrolling');
  await wheel(panel, 100);
  await until(() => panel.inspect(`${viewport}.scrollTop >= 99`), 'scrolling within the loaded photos');
  await until(async () => await sourceTop() > second, 'the feed follows the bottom of the gallery');
  const third = await sourceTop();
  await wheel(panel, -50);
  await until(async () => await sourceTop() < third, 'scrolling back up also moves X');

  await panel.inspect(`${viewport}.scrollTop = ${viewport}.scrollHeight`);
  await until(async () => await sourceTop() > third, 'scrolling to the last rows');
  const bottom = await sourceTop();
  await wheel(panel, 100);
  await until(async () => await sourceTop() > bottom, 'continued scrolling at the bottom advances X');

  await panel.inspect(`${viewport}.scrollTop = 0`);
  await until(async () => await sourceTop() === 0, 'scrolling up reveals the first post');
  await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await tileCenter(panel, 12) });
  await until(async () => await sourceTop() > 0, 'hover overrides the leading edge');
  await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await tileCenter(panel, 0) });
  await until(async () => await sourceTop() === 0, 'hover reveals the first post');
  await tabToNextPhoto(panel, 15);
  await until(() => page.locator('article img').nth(16).evaluate((image) => {
    const rect = image.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= globalThis.innerHeight;
  }), 'Tab reveals the focused post');
  await delay(150);
  assert.equal(await panel.inspect(`${viewport}.scrollTop`), 0);
  await panel.count(0, 33);
  await page.emulateMedia({ reducedMotion: null });

  // Centering a gallery row from X must not send a new edge scroll back to X.
  await panel.click('.tile');
  await panel.count(1, 33);
  const centerPost = async (index) => {
    await page.locator('article img').nth(index).evaluate((image) => image.scrollIntoView({ block: 'center' }));
    const top = await sourceTop();
    await waitForCenteredPhoto(panel, index);
    await delay(150);
    assert.equal(await sourceTop(), top, 'gallery scroll events do not move the source again');
  };
  await centerPost(21);
  await centerPost(13);
  await page.evaluate(() => {
    document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight;
  });
  await panel.count(1, 49);
  await until(() => panel.inspect(`${viewport}.scrollTop + ${viewport}.clientHeight >= ${viewport}.scrollHeight - 1`),
    'gallery catches up when Twitter mounts new photos after scrolling');
  const end = await sourceTop();
  await panel.size(600, 1450);
  assert.equal(await sourceTop(), end, 'clamping the gallery in a taller panel leaves Twitter in place');
  await panel.size(750, 1200);
  assert.equal(await sourceTop(), end, 'fitting more columns leaves Twitter in place');
  await panel.size(600, 1200);
  await page.evaluate(() => {
    document.scrollingElement.scrollTop = 0;
  });
  await until(() => panel.inspect(`${viewport}.scrollTop === 0 && document.querySelector('.tile')?.ariaPressed === 'true'`),
    'scrolling Twitter back to the first selected thumbnail');
  await panel.click('#scroll-sync');
  await checkScrollSync(panel, false);
  await page.evaluate(() => {
    document.scrollingElement.scrollTop = 5000;
  });
  await delay(200);
  assert.equal(await panel.inspect(`${viewport}.scrollTop`), 0, 'the gallery stops following the feed');
  await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await tileCenter(panel, 1) });
  await delay(200);
  assert.equal(await sourceTop(), 5000, 'hover no longer reveals the post');
  await tabToNextPhoto(panel, 0);
  await delay(200);
  assert.equal(await sourceTop(), 5000, 'keyboard focus leaves the feed alone');
  await panel.inspect(`${viewport}.scrollTop = 150`);
  await delay(200);
  assert.equal(await sourceTop(), 5000, 'the feed stops following the gallery');
  await page.locator('article img').nth(21).evaluate(image => image.scrollIntoView({ block: 'center' }));
  await panel.click('#scroll-sync');
  await checkSyncedPhotoViewer(panel, page);
  await centerPost(13);

  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
    '<div role="dialog"><a href="/i/flow/login">Sign in</a></div>'));
  await until(() => panel.inspect('!document.querySelector("#scroll-sync").checkVisibility()'),
    'hide scroll sync while a sign-in prompt blocks the feed');
  await page.evaluate(() => document.querySelector('[role="dialog"]').remove());
  await until(() => panel.inspect('document.querySelector("#scroll-sync").checkVisibility()'),
    'offer scroll sync again after the prompt closes');
  await checkScrollSync(panel, true);
  await panel.count(1, 49);
  assert.equal(page.url(), timeline);
}

async function checkGalleryReversal(panel, page) {
  // Isolate the target change from animation timing at each zoom level.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const viewport = 'document.querySelector("#viewport")';
  const sourceTop = () => page.evaluate(() => document.scrollingElement.scrollTop);
  await panel.inspect(`${viewport}.scrollTop = 1300`);
  await until(async () => await sourceTop() > 0, 'scrolling to the middle of the Media grid');
  const start = await sourceTop();
  const point = await panel.inspect(`(() => {
    const view = ${viewport}.getBoundingClientRect();
    const rect = [...document.querySelectorAll('.tile')].map(tile => tile.getBoundingClientRect())
      .find(rect => rect.left < 160 && rect.top > view.top + 160);
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`);
  const turn = (deltaY) => panel.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', ...point, deltaX: 0, deltaY, modifiers: 0,
  });
  await turn(-2);
  await until(async () => await sourceTop() < start, 'a small reversal moves X up');
  const reversed = await sourceTop();
  assert.ok(start - reversed < 64, 'reversing by two pixels should not skip a row on X');
  await turn(2);
  await until(async () => Math.abs(await sourceTop() - start) <= 1, 'reversing again retraces the same posts');
  await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x + 1, y: point.y });
  await delay(200);
  assert.equal(await sourceTop(), start, 'pointer jitter after scrolling does not trigger a hover');
  assert.equal(await panel.inspect(`${viewport}.scrollTop`), 1300);

  await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x + 20, y: point.y });
  await until(async () => await sourceTop() < reversed, 'deliberate hover still reveals the photo');
  const hovered = await sourceTop();
  await turn(-2);
  await until(async () => await sourceTop() < hovered, 'scrolling resumes at the hovered photo');
  assert.ok(hovered - await sourceTop() < 64);

  await page.evaluate(() => {
    document.scrollingElement.scrollTop = 5000;
  });
  await until(() => panel.inspect(`Math.abs(${viewport}.scrollTop - 1298) > 20`), 'direct scrolling on X moves the gallery');
  await turn(-2);
  await until(async () => await sourceTop() < 5000, 'scrolling resumes at the current position on X');
  assert.ok(5000 - await sourceTop() < 64);
  await panel.inspect(`${viewport}.scrollTop = 0`);
  await until(async () => await sourceTop() === 0, 'the gallery still reaches the first photo');
  await page.emulateMedia({ reducedMotion: null });
}

async function checkXPhotosGrid(panel, page) {
  const url = 'https://x.com/albums/media?filter=photo';
  const unknown = 'https://pbs.twimg.com/media/album801-1?format=jpg&name=orig';
  await page.route(unknown, route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="422" height="456"/>',
  }));
  await page.route(url, route => route.fulfill({
    contentType: 'text/html',
    body: '<main style="min-height:200vh"></main>',
  }));
  await panel.size(600, 1200);
  await page.goto(url);
  await panel.count(0, 0);
  await page.evaluate(() => {
    document.body.dataset.clicks = '0';
    document.addEventListener('click', () => {
      document.body.dataset.clicks = '1';
    });
    const entities = {};
    const store = { getState: () => ({ entities: { tweets: { entities } } }) };
    const provider = { memoizedProps: { store } };
    const row = (ids) => {
      const cell = document.createElement('div');
      cell.dataset.testid = 'cellInnerDiv';
      for (const id of ids) {
        const sizes = [[1200, 900], [422, 456], [500, 500], [850, 499]];
        const media = [1, 2, 3, 4].map(i => ({
          type: 'photo', media_url_https: 'https://pbs.twimg.com/media/album' + id + '-' + i + '.jpg',
          original_info: id === 801 && i === 1 ? undefined : { width: sizes[i - 1][0], height: sizes[i - 1][1] },
        }));
        entities[id] = { id_str: String(id), extended_entities: { media } };
        const tile = document.createElement('li');
        tile.innerHTML = `<a role="link" href="/albums/status/${id}/photo/1">
          <img src="https://pbs.twimg.com/media/album${id}-1?format=jpg&amp;name=120x120">
          <svg aria-hidden="true"></svg></a>`;
        tile.firstChild.__reactFiber$fixture = { memoizedProps: { tweetId: String(id) }, return: provider };
        cell.append(tile);
      }
      document.querySelector('main').append(cell);
    };
    row([801, 802, 803]);
    document.addEventListener('scroll', () => row([804, 805]), { once: true });
  });
  await panel.count(0, 12);
  await page.evaluate(() => globalThis.scrollTo(0, 200));
  await panel.count(0, 20);
  assert.deepEqual(
    await panel.inspect('Array.from(document.images, image => new URL(image.src).pathname)'),
    [801, 802, 803, 804, 805].flatMap(id => [1, 2, 3, 4].map(n => `/media/album${id}-${n}`)),
  );
  await panel.toggleOptions('#ignore-small');
  await panel.count(0, 10);
  assert.deepEqual(
    await panel.inspect('Array.from(document.images, image => new URL(image.src).pathname)'),
    [801, 802, 803, 804, 805].flatMap(id => [1, 3].map(n => `/media/album${id}-${n}`)),
  );

  // With no size in the post, the actual original settles the filter when resolved.
  await panel.click('.tile');
  await panel.count(1, 10);
  await panel.click('#download');
  await panel.count(0, 9);
  await until(() => panel.inspect('!document.querySelector("dialog[open]")'), 'small original skipped');
  await rescan(panel);
  await panel.count(0, 9);
  await panel.toggleOptions('#ignore-small');
  await panel.count(1, 20);
  assert.match(await panel.inspect('document.querySelector(".tile:has(.skipped)").title'), /422 × 456/);
  await page.unroute(unknown);
  assert.equal(await page.getAttribute('body', 'data-clicks'), '0');
  assert.equal(page.url(), url);
}

async function checkDenseMediaScroll(panel, page) {
  const url = 'https://x.com/dense/media?filter=photo';
  const photos = Array.from({ length: 144 }, (_, i) =>
    `<a data-testid="mediaGridItem" href="/dense/status/${900 + i}/photo/1">
      <img width="278" height="278" src="https://pbs.twimg.com/media/dense${i}?format=jpg&amp;name=240x240">
    </a>`);
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><style>
      body { margin: 0 } main { display: grid; grid-template-columns: repeat(3, 278px); gap: 2px }
      img { display: block }
    </style><main>${photos.join('')}</main>`,
  }));
  await panel.size(750, 900);
  await page.goto(url);
  await panel.count(0, photos.length);
  await checkScrollSync(panel, true);
  const viewport = 'document.querySelector("#viewport")';
  const visible = (index) => page.locator('main img').nth(index).evaluate((image) => {
    const rect = image.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= globalThis.innerHeight;
  });
  for (const size of [160, 128, 96, 64]) {
    if (size !== 160) {
      await panel.click('#smaller');
    }
    assert.equal(await panel.inspect('document.querySelector(".tile").offsetWidth'), size);
    await checkThumbnailCorner(panel, '.open-photo', 'bottom right', size === 64 ? 6 : 8);
    if (size === 64) {
      await checkFileSize(panel, '.tile', '1.5 MB', 6);
    }
    // Align an interior row with the lower edge, then reverse before reaching the end.
    const last = await panel.inspect(`(() => {
      const view = ${viewport};
      const row = [...view.querySelectorAll('.tiles')].find(row => row.offsetTop > view.clientHeight);
      view.scrollTop = row.offsetTop + row.offsetHeight - view.clientHeight;
      return Number(row.lastElementChild.querySelector('.open-photo').dataset.number) - 1;
    })()`);
    await until(() => visible(last), 'X reveals the lower right photo at ' + size + ' px');
    await panel.inspect(`${viewport}.scrollTop = 0`);
    await until(() => visible(0), 'X reveals the upper left photo at ' + size + ' px');
    await panel.inspect(`${viewport}.scrollTop = ${viewport}.scrollHeight`);
    await until(() => visible(photos.length - 1), 'X catches up to the last photo at ' + size + ' px');
    await panel.inspect(`${viewport}.scrollTop = 0`);
    await until(() => visible(0), 'X returns to the first photo at ' + size + ' px');
    if (size === 160 || size === 128) {
      await checkGalleryReversal(panel, page);
    }
  }
  await panel.size(1200, 900);
  assert.ok(await panel.inspect(`${viewport}.scrollHeight === ${viewport}.clientHeight`));
  await wheel(panel, 100);
  await until(() => visible(photos.length - 1), 'one wheel gesture catches up when all thumbnails fit');
  await panel.count(0, photos.length);
  await resetZoom(panel);
  assert.equal(await panel.inspect('document.querySelector(".tile").offsetWidth'), 160);

  // Two large thumbnails per row can fit inside a single screen of the three-column X grid.
  await panel.size(1100, 917);
  for (let i = 0; i < 7; i++) {
    await panel.click('#larger');
  }
  const centerImage = index => page.locator('main img').nth(index).evaluate(image =>
    image.scrollIntoView({ block: 'center' }));
  await centerImage(21);
  await waitForCenteredPhoto(panel, 21);
  await page.locator('main a').nth(21).evaluate(link => {
    link.onclick = () => {
      history.pushState({}, '', link.href);
      const dialog = document.createElement('div');
      dialog.role = 'dialog';
      dialog.style.cssText = 'position:fixed; inset:0';
      document.body.append(dialog);
      globalThis.addEventListener('popstate', () => dialog.remove(), { once: true });
    };
  });
  await panel.click('.open-photo[data-number="22"]');
  await until(() => panel.inspect('!!document.querySelector(".close-photo")'), 'open from Media');
  const start = await page.evaluate(() => document.scrollingElement.scrollTop);
  await panel.inspect(`${viewport}.scrollTop += 384`);
  await until(() => page.evaluate(top => document.scrollingElement.scrollTop > top, start),
    'a single gallery row scrolls the X grid behind the photo');
  await centerImage(27);
  await waitForCenteredPhoto(panel, 27);
  assert.ok(page.url().endsWith('/921/photo/1'));
  await page.evaluate(() => history.back());
  await until(() => page.url() === url, 'return from the photo to Media');
  await delay(150);
  await waitForCenteredPhoto(panel, 27);
  await resetZoom(panel);
  await page.unroute(url);
}

async function checkThumbnailCorner(panel, selector, corner, inset = 8) {
  const [vertical, horizontal] = corner.split(' ');
  const offsets = await panel.inspect(`(() => {
    const icon = document.querySelector('${selector}');
    const tile = icon.closest('.tile, .photo').getBoundingClientRect();
    const rect = icon.getBoundingClientRect();
    return [Math.abs(tile.${horizontal} - rect.${horizontal}), Math.abs(tile.${vertical} - rect.${vertical})];
  })()`);
  assert.deepEqual(offsets, [inset, inset], selector + ' sits at the ' + corner);
}

async function checkThumbnailTints(panel) {
  assert.ok(await panel.inspect(`[...document.querySelectorAll('.tile')].every(tile => {
    const overlay = getComputedStyle(tile, '::after');
    const expected = tile.querySelector('.failed') ? 'rgba(239, 68, 68, 0.25)'
      : tile.querySelector('.saved') ? 'oklch(0.74 0.238 322.16 / 0.18)' : 'rgba(0, 0, 0, 0)';
    return overlay.backgroundColor === expected && overlay.pointerEvents === 'none';
  })`), 'failed thumbnails are red, saved thumbnails are fuchsia and tints let clicks through');
}

async function checkFileSize(panel, selector, expected, inset = 8) {
  await until(() => panel.inspect(`document.querySelector('${selector} .file-size')?.textContent === '${expected}'`),
    'file size ' + expected + ' on ' + selector);
  assert.ok(await panel.inspect(`(() => {
    const tile = document.querySelector('${selector}');
    const label = tile.querySelector('.file-size');
    const style = getComputedStyle(label);
    const bounds = tile.getBoundingClientRect();
    const rect = label.closest('.metadata').getBoundingClientRect();
    const status = tile.querySelector('.result');
    return label.checkVisibility() && tile.ariaDescription.includes(label.textContent) &&
      rect.left - bounds.left === ${inset} && rect.top - bounds.top === ${inset} &&
      (!status || rect.right < status.getBoundingClientRect().left) &&
      style.color === 'rgb(255, 255, 255)' && style.webkitTextStrokeColor === 'rgb(0, 0, 0)' &&
      style.textShadow !== 'none' && style.pointerEvents === 'none' &&
      (bounds.width >= 320 ? parseFloat(style.fontSize) > 12 : parseFloat(style.fontSize) <= 12);
  })()`), 'the outlined white size fits at top left and lets clicks through');
}

async function checkFailureToast(panel, message) {
  await until(() => panel.inspect(`!document.querySelector('dialog[open]') &&
    document.querySelector('#toast').checkVisibility()`), 'visible download failure toast');
  assert.equal(await panel.inspect('document.querySelector("#toast").innerText'), message);
}

async function checkSavedBadge(panel, inset) {
  await checkThumbnailCorner(panel, '.saved', 'top right', inset);
  assert.ok(await panel.inspect(`(() => {
    const badge = document.querySelector('.saved');
    const check = badge.querySelector('svg');
    const tile = badge.closest('.tile').getBoundingClientRect();
    const rect = badge.getBoundingClientRect();
    return badge.ariaLabel === 'Saved' && badge.querySelector('span').checkVisibility() === (tile.width >= 144) &&
      check.checkVisibility() && check.querySelector('use').getAttribute('href') === '#saved' &&
      getComputedStyle(badge).color === 'rgb(255, 255, 255)' &&
      getComputedStyle(badge).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      getComputedStyle(badge).webkitTextStrokeColor === 'rgb(0, 0, 0)' &&
      getComputedStyle(check).stroke === 'rgb(255, 255, 255)' &&
      getComputedStyle(check).fill === 'none' &&
      rect.left > tile.left && rect.bottom < tile.top + tile.height / 2 &&
      badge.scrollWidth <= badge.clientWidth;
  })()`), 'the white checkmark and Saved label fit above the thumbnail center');
  await checkThumbnailTints(panel);
}

async function checkDownloadingBadge(panel, compact = false) {
  await until(() => panel.inspect('!!document.querySelector(".tile:disabled .downloading")'), 'download badge');
  await checkThumbnailCorner(panel, '.downloading', 'top right', compact ? 6 : 8);
  assert.ok(await panel.inspect(`(() => {
    const badge = document.querySelector('.downloading');
    const tile = badge.closest('.tile');
    const bounds = tile.getBoundingClientRect();
    const rect = badge.getBoundingClientRect();
    const spinner = badge.querySelector('svg');
    return tile.disabled && tile.ariaPressed === 'true' && tile.ariaBusy === 'true' &&
      tile.ariaDescription === 'Downloading…' && badge.ariaLabel === 'Downloading…' &&
      getComputedStyle(tile).opacity === '1' &&
      getComputedStyle(tile, '::after').borderColor === '${fuchsia400}' &&
      getComputedStyle(spinner).color === '${fuchsia400}' &&
      spinner.querySelector('use').getAttribute('href') === '#downloading' &&
      getComputedStyle(spinner).animationName === (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'none' : 'spin') &&
      badge.querySelector('span').checkVisibility() === (${!compact} && !tile.querySelector('.metadata:not(:empty)')) &&
      rect.left > bounds.left && rect.bottom < bounds.top + bounds.height / 2;
  })()`), 'the locked tile shows an accessible progress badge inside its selection border');
}

async function checkPhotoViewer(panel, page, grid) {
  // The grid has one link per post. Model both push and replace slide changes.
  await page.evaluate(() => {
    for (const id of [501, 502]) {
      const link = document.querySelector(`a[href*="/${id}/"]`);
      link.onclick = () => {
        if (document.querySelector('[role="dialog"]')) {
          document.body.dataset.overlap = 'true';
        }
        history.pushState({}, '', link.href);
        const dialog = document.createElement('div');
        dialog.role = 'dialog';
        let slide = 1;
        for (const [direction, change] of [['Right', 1], ['Left', -1]]) {
          const arrow = document.createElement('button');
          arrow.dataset.testid = 'Carousel-Nav' + direction;
          arrow.onclick = () => {
            slide += change;
            const url = `/author/status/${id}/photo/${slide}`;
            if (slide === 2) {
              history.pushState({}, '', url);
            } else {
              history.replaceState({}, '', url);
            }
          };
          dialog.append(arrow);
        }
        document.body.append(dialog);
        globalThis.addEventListener('popstate', () => globalThis.setTimeout(() => dialog.remove(), 120),
          { once: true });
      };
    }
  });
  // The gallery mounts rows on the next frame after scrolling.
  await panel.size(320, 800);
  await panel.inspect(`new Promise(resolve => {
    const viewport = document.querySelector('#viewport');
    viewport.addEventListener('scroll', () => requestAnimationFrame(() => resolve(true)), { once: true });
    viewport.scrollTop = 130;
  })`);
  const selection = () => panel.inspect(`Array.from(document.querySelectorAll('.tile[aria-pressed="true"]'),
    tile => tile.dataset.key)`);
  const before = await selection();
  await checkThumbnailCorner(panel, '.open-photo', 'bottom right');
  const point = await center(panel, '.open-photo', 2);
  await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await until(() => panel.inspect(`(() => {
    const button = document.querySelector('.open-photo[data-number="3"]');
    const heart = button.closest('.photo').querySelector('.liked');
    return button.title === 'Open on X' && getComputedStyle(button).opacity === '1' &&
      heart?.checkVisibility() && button.getBoundingClientRect().width === heart.getBoundingClientRect().width;
  })()`), 'hover reveals Open on X while the heart stays visible');
  assert.equal(await page.getAttribute('body', 'data-clicks'), '0');
  assert.equal(page.url(), grid);
  await mouse(panel, 'mousePressed', point);
  await mouse(panel, 'mouseReleased', point);
  const active = (n, post = 501, slide = n) => until(async () => page.url().endsWith(`/${post}/photo/${slide}`) &&
      await panel.inspect(`document.querySelector('.close-photo')?.ariaLabel === 'Close image ${n} on X'`),
    'active X photo ' + n);
  await active(3);
  await checkThumbnailCorner(panel, '.close-photo', 'bottom right');
  await checkScrollSync(panel, false);
  await page.evaluate(() => {
    document.querySelector('[role="dialog"]').insertAdjacentHTML('beforeend',
      '<article><button data-testid="unlike"></button></article><button id="native-like" data-testid="like"></button>');
  });
  await until(() => panel.inspect('!document.querySelector(".liked")'), 'the photo action overrides a reply');
  await page.evaluate(() => {
    document.querySelector('#native-like').dataset.testid = 'unlike';
  });
  await until(() => panel.inspect('document.querySelectorAll(".liked").length === 3'),
    'a Like in the native viewer updates every slide');
  assert.equal(await page.getAttribute('body', 'data-clicks'), '3', 'one link and two arrows');
  await panel.count(7, 9);
  assert.deepEqual(await selection(), before);
  await panel.click('.open-photo[data-number="2"]');
  await active(2);
  assert.equal(await page.getAttribute('body', 'data-clicks'), '4', 'same post uses the carousel');
  await panel.click('.open-photo[data-number="5"]');
  await active(5, 502, 2);
  assert.equal(await page.getAttribute('body', 'data-clicks'), '6', 'new post opens on the requested slide');
  await panel.inspect(`
    document.querySelector('.open-photo[data-number="1"]').click();
    document.querySelector('.open-photo[data-number="3"]').click();
  `);
  await active(3);
  assert.equal(await page.getAttribute('body', 'data-overlap'), null, 'the old viewer closed before opening another');
  assert.equal(await page.locator('[role="dialog"]').count(), 1);
  assert.equal(await panel.inspect('document.querySelectorAll(".close-photo").length'), 1);
  assert.equal(await panel.inspect('document.querySelector("#toast").textContent'), '');
  await panel.inspect('document.querySelector(".close-photo").click(); document.querySelector(".close-photo").click()');
  await until(async () => page.url() === grid && await panel.inspect('!document.querySelector(".close-photo")'),
    'closing the photo returns to the original grid');
  await checkScrollSync(panel, false);
  await panel.count(7, 9);
  assert.deepEqual(await selection(), before);
  assert.equal(await panel.inspect('document.querySelector("#viewport").scrollTop'), 130);
  await until(async () => await page.locator('[role="dialog"]').count() === 0, 'the final overlay is gone');
  // If opening overwrote the feed, Back would navigate to an unrelated page.
  await page.evaluate(() => {
    const link = document.querySelector('a[href*="/501/"]');
    link.onclick = () => history.replaceState({}, '', link.href);
  });
  await panel.click('.open-photo');
  await active(1);
  await panel.click('.close-photo');
  await until(() => panel.inspect('document.querySelector("#toast").innerText.includes("close button on X")'),
    'manual close prompt when the feed entry is gone');
  assert.ok(page.url().endsWith('/501/photo/1'));
  await page.evaluate((url) => history.replaceState({}, '', url), grid);
  await until(() => panel.inspect('!document.querySelector(".close-photo")'), 'manual close');
  await panel.size(320);
}

function posts(from, end) {
  return Array.from({ length: end - from }, (_, index) => {
    const post = from + index;
    const title =
      [
        'Mountain escapes',
        'Stone and sunlight',
        'Coastal mornings',
        'A very long post title '.repeat(15),
      ][post] ?? 'Journey ' + post;
    const images = Array.from({ length: 10 }, (_, number) => {
      const i = post * 10 + number;
      return `<a href="/original/${i}.jpg"><img alt="Photo" data-media-id="${i}" data-src="/thumb/${i}.svg"></a>`;
    });
    return `<article id="p${post}"><h2>${title}</h2>${images.join('')}</article>`;
  }).join('');
}

async function fixtures() {
  const file = /** @type {Buffer} */ (await readFile('src/icons/icon128.png'));
  const firstThumbnail = Promise.withResolvers();
  const active = new Map();
  const hits = [];
  const sizeChecks = [];
  let peak = 0;

  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  async function respond(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const index = Number.parseInt(url.pathname.split('/').pop(), 10);
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'HEAD') {
      sizeChecks.push(url.pathname);
      if (url.pathname.startsWith('/file/')) {
        res.writeHead(405).end();
        return;
      }
    }
    if (url.pathname === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(
        `<title>Gallery</title><meta name="author" content="@UserHandle"><main>${posts(0, 5)}</main>`,
      );
    } else if (url.pathname.startsWith('/thumb/')) {
      if (index === 0) {
        await firstThumbnail.promise;
      }
      const dims = index % 2 ? 'width="180" height="120"' : 'width="120" height="180"';
      res.setHeader('Content-Type', 'image/svg+xml');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${dims} viewBox="0 0 180 120" preserveAspectRatio="xMidYMid slice">
      <rect width="180" height="120" fill="hsl(${200 + index * 11} 70% 52%)"/><circle cx="89" cy="46" r="20" fill="#fcd89a"/>
      <path d="M0 90 58 30 120 87 150 49 180 90V120H0Z" fill="#32556d"/>
      <path d="M0 60 100 106 180 70V120H0Z" fill="#19404b"/></svg>`;
      res.setHeader('Content-Length', Buffer.byteLength(svg));
      res.end(svg);
    } else if (url.pathname.startsWith('/gif/')) {
      res.setHeader('Content-Type', 'image/gif');
      res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'));
    } else if (url.pathname.startsWith('/size/')) {
      const [width, height] = url.pathname.split('/').pop().split('.')[0].split('x');
      res.setHeader('Content-Type', 'image/svg+xml');
      res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`);
    } else if (url.pathname.startsWith('/file/')) {
      // Deliberately disagree with .jpg to verify MIME-based filename correction.
      // The on-demand retry has no advertised length, even during the transfer.
      if (index !== 64) {
        res.setHeader('Content-Length', file.byteLength);
      }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      if (req.headers['sec-fetch-dest'] === 'image') {
        res.end(file);
      } else {
        hits.push(index);
        const transfer = active.has(index) ? Symbol(String(index)) : index;
        active.set(transfer, () => res.end(file.subarray(64)));
        peak = Math.max(peak, active.size);
        res.on('close', () => active.delete(transfer));
        res.write(file.subarray(0, 64));
      }
    } else {
      res.writeHead(404);
      res.end();
    }
  }

  // Spread held transfers across origins so a single HTTP/1.1 connection pool
  // doesn't limit the number of simultaneous requests that reach the fixture.
  const servers = Array.from({ length: 3 }, () => createServer(respond));
  const urls = await Promise.all(servers.map(async (server) => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    return 'http://127.0.0.1:' + address.port + '/';
  }));
  return {
    servers,
    urls,
    url: urls[0],
    firstThumbnail,
    active,
    hits,
    sizeChecks,
    file,
    peak: () => peak,
    reset: () => {
      peak = 0;
      hits.length = 0;
    },
  };
}

test(
  'native action, selection, virtualization, real Chrome transfers, close, reopen and cancel',
  { timeout: 90000 },
  async (t) => {
    const f = await fixtures();
    const root = await mkdtemp(join(tmpdir(), 'snap-scrape-browser-'));
    const output = join(root, 'downloads');
    const profile = join(root, 'profile');
    await mkdir(join(profile, 'Default'), { recursive: true });
    await mkdir(output);
    await writeFile(
      join(profile, 'Default', 'Preferences'),
      JSON.stringify({
        download: { default_directory: output, prompt_for_download: false },
      }),
    );
    let context = await launchBrowser(profile, output);
    t.after(async () => {
      for (const server of f.servers) {
        server.closeAllConnections();
        server.close();
      }
      await context.close();
      if (basename(root).startsWith('snap-scrape-browser-')) {
        await rm(root, { recursive: true, force: true, maxRetries: 5 });
      }
    });
    let worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const id = await worker.evaluate(() => chrome.runtime.id);
    const cdp = await context.browser().newBrowserCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
    const page = context.pages()[0];
    await page.goto(f.url);
    const activeTabId = () =>
      worker.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id);
    const panels = () =>
      worker.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }));
    const tabId = await activeTabId();
    const open = (source = page, sourceId = tabId) => openPanel(cdp, id, source, sourceId);
    assert.equal((await panels()).length, 0);
    let panel = await open();
    const options = (panel) => panel.inspect(
      '[...document.querySelectorAll("#options-menu input:not(#advanced-mode)")].map(control => control.checked)',
    );
    const defaultOptions = [false, false, false, true, true, false];
    const withSmallImages = [false, false, false, false, true, false];
    const checkSettingsSync = (current, enabled) => until(() => current.inspect(`(() => {
      const button = document.querySelector('#sync-settings');
      const style = getComputedStyle(button);
      return !button.disabled && button.ariaLabel === 'Sync settings' && button.ariaPressed === '${enabled}' &&
        button.title === '${enabled ? 'Stop syncing settings for new tabs' : 'Sync settings for new tabs'}' &&
        button.querySelector('.sync-on').checkVisibility() === ${enabled} &&
        button.querySelector('.sync-off').checkVisibility() === ${!enabled} &&
        style.color === '${enabled ? fuchsia400 : 'rgb(188, 188, 197)'}' &&
        style.backgroundColor === '${enabled ? 'oklch(0.293 0.136 325.661)' : 'rgba(0, 0, 0, 0)'}';
    })()`), 'Sync settings toggle ' + (enabled ? 'on' : 'off'));
    const toggleSettingsSync = async (current, enabled) => {
      await current.click('#sync-settings');
      await checkSettingsSync(current, enabled);
    };
    const defaultsForNewTabs = () => worker.evaluate(async () =>
      (await chrome.storage.session.get('panelDefaults')).panelDefaults);
    await until(() => panel.inspect('!!document.querySelector("#advanced-mode:enabled")'), 'initial scan');
    await checkScrollSync(panel, null);
    await checkSettingsSync(panel, true);
    assert.deepEqual(await options(panel), defaultOptions);
    assert.equal(await panel.inspect('document.querySelector("#size-description").textContent'),
      'Skip images under 500 px wide or tall.');
    // The gallery and transfer fixtures deliberately use tiny SVG and PNG files.
    await panel.toggleOptions('#ignore-small');
    await panel.count(0, 50);
    assert.deepEqual(
      await panel.inspect(`[...document.querySelectorAll('.actions button')]
        .filter(button => button.checkVisibility()).map(button => button.id)`),
      ['smaller', 'larger', 'sync-settings', 'options', 'close'],
    );
    assert.equal(await panel.summary(), '0 selected · 0 saved · 0 failed');
    assert.equal(await panel.inspect(`document.querySelectorAll('a[href="privacy.html"]').length`), 1);
    assert.equal(await panel.inspect('document.querySelector("#options-menu #privacy").href'),
      `chrome-extension://${id}/privacy.html`);
    assert.ok(await panel.inspect('!document.querySelector("dialog[open]")'), 'the toolbar opens the gallery directly');
    assert.ok(await panel.inspect(`document.querySelector('#options-menu input').id === 'advanced-mode' &&
      document.querySelector('#advanced-mode').labels[0].textContent.trim().startsWith('Batch Mode')`));
    assert.ok(await panel.inspect('document.querySelector("#advanced-mode:enabled:not(:checked)") !== null'));
    assert.ok(await panel.inspect(`['#all', '#none', '.post input', '#download'].every(selector => {
      const el = document.querySelector(selector);
      return el.disabled && !el.checkVisibility();
    })`));
    await panel.click('.post .title');
    await panel.count(0, 50);
    assert.deepEqual(await options(panel), withSmallImages);
    assert.ok(await panel.inspect('document.querySelector("#auto-select").disabled && document.querySelector("#sequential").disabled'));
    assert.ok(await panel.inspect('!document.querySelector("#retry").checkVisibility()'));
    assert.ok(await panel.inspect('!document.querySelector("#failures, .post small")'));
    assert.ok(await panel.inspect(`!document.querySelector('.actions .divider') &&
      document.querySelector('#options[aria-label=Settings][title=Settings] svg path').getAttribute('d').split('M').length === 4`));
    assert.equal(await panel.inspect('document.querySelector("#options").textContent.trim()'), '');
    assert.ok(await panel.inspect(`document.querySelector(
      '.actions #close[aria-label="Close panel"][title="Close panel"] svg'
    )?.checkVisibility()`), 'the Close panel icon has a matching accessible name and tooltip');
    const manifestVersion = await worker.evaluate(() => chrome.runtime.getManifest().version);
    assert.equal(await panel.inspect('document.querySelector("#options-menu #version").textContent'), 'v' + manifestVersion);
    assert.ok(await panel.inspect(`['#rescan', '#version', '#privacy', '#advanced-mode'].every(id =>
      !document.querySelector(id).checkVisibility())`), 'menu details stay hidden until Settings opens');
    assert.equal(await panel.inspect('document.querySelectorAll(".tools button:is(#all,#none)").length'), 2);
    assert.equal((await panels()).length, 1);
    await panel.size(900);
    const galleryControlsFit = () => panel.inspect(`(() => {
      const grid = document.querySelector('#viewport').getBoundingClientRect();
      const pill = document.querySelector('.actions');
      const box = pill.getBoundingClientRect();
      const style = getComputedStyle(pill);
      const ids = ['smaller', 'larger', 'sync-settings', 'options', 'close'];
      if (document.querySelector('#advanced-mode').checked) {
        ids.splice(2, 0, 'all', 'none');
        const checkbox = document.querySelector('.post input');
        if (checkbox && checkbox.getBoundingClientRect().right > box.left) return false;
      }
      if (document.querySelector('#scroll-sync').checkVisibility()) {
        ids.splice(ids.indexOf('sync-settings'), 0, 'scroll-sync');
      }
      const controls = ids.map(id => pill.querySelector('#' + id).getBoundingClientRect());
      const settings = getComputedStyle(pill.querySelector('#options svg'));
      const close = getComputedStyle(pill.querySelector('#close svg'));
      return style.backgroundColor === 'rgba(0, 0, 0, 0.85)' && style.opacity === '1' &&
        box.height === 40 && settings.width === (innerWidth <= 340 ? '20px' : '22px') &&
        settings.height === settings.width &&
        settings.color === '${fuchsia400}' && close.color === settings.color &&
        close.strokeWidth === settings.strokeWidth &&
        getComputedStyle(pill.querySelector('#sync-settings svg')).strokeWidth === settings.strokeWidth &&
        style.border === '1px solid rgba(255, 255, 255, 0.13)' && parseFloat(style.borderRadius) >= box.height / 2 &&
        box.top - grid.top === 5 && box.left >= grid.left && box.right < grid.right &&
        box.right > grid.left + grid.width / 2 &&
        controls.every((button, i) => button.height === 32 && button.width > 0 && button.left >= box.left &&
          button.right <= box.right && (!i || controls[i - 1].right <= button.left) &&
          Math.abs(button.top + button.height / 2 - box.top - box.height / 2) < 1);
    })()`);
    const countsHidden = (current) => current.inspect(`(() => {
      const summary = document.querySelector('#summary[role="status"]');
      return summary.offsetWidth === 0 && summary.offsetHeight === 0 &&
        getComputedStyle(summary.querySelector('p')).clipPath === 'inset(50%)';
    })()`);
    const statusFits = (current) => current.inspect(`(() => {
      const controls = ['#failed-count', '#retry', '#download'].map(id => document.querySelector(id))
        .filter(el => el.checkVisibility());
      const boxes = controls.map(el => el.getBoundingClientRect());
      return boxes.length > 0 && innerHeight - boxes.at(-1).bottom === 10 &&
        controls.filter(el => el.matches('button')).every(button => {
          const icon = button.querySelector('svg[aria-hidden="true"]');
          return icon?.checkVisibility() && icon.getBoundingClientRect().width > 0 &&
            getComputedStyle(icon).stroke === getComputedStyle(button).color &&
            button.scrollWidth <= button.clientWidth;
        }) &&
        boxes.every((box, i) => box.width > 0 && box.left >= 0 && box.right <= innerWidth &&
          boxes.slice(0, i).every(prev => prev.right <= box.left || prev.bottom <= box.top));
    })()`);
    const settingsFit = () => panel.inspect(`(() => {
      const menu = document.querySelector('#options-menu');
      const box = menu.getBoundingClientRect();
      const header = menu.querySelector('.heading').getBoundingClientRect();
      const rescan = menu.querySelector('#rescan').getBoundingClientRect();
      const mode = menu.querySelector('#advanced-mode').getBoundingClientRect();
      const gap = box.top - document.querySelector('.actions').getBoundingClientRect().bottom;
      const version = menu.querySelector('#version').getBoundingClientRect();
      const privacy = menu.querySelector('#privacy');
      const link = privacy.getBoundingClientRect();
      return menu.matches(':popover-open') && menu.scrollWidth <= menu.clientWidth &&
        box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && gap > 0 && gap < 20 &&
        rescan.top >= header.bottom && rescan.bottom <= mode.top &&
        rescan.left === menu.querySelector('#options-title').getBoundingClientRect().left && rescan.right === mode.right &&
        privacy.innerText.trim() === 'Private by Design' && version.left > box.left &&
        version.right < link.left && link.right < box.right && link.bottom <= box.bottom &&
        menu.querySelector('#advanced-mode').checkVisibility();
    })()`);
    const downloadOverGrid = (current) => current.inspect(`(() => {
      const grid = document.querySelector('#viewport').getBoundingClientRect();
      const button = document.querySelector('#download');
      const box = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      const background = button.matches(':hover:enabled')
        ? style.backgroundColor.startsWith('color(srgb ') : style.backgroundColor === '${fuchsia400}';
      return button.checkVisibility() &&
        button.innerText.trim() === 'Download' && button.scrollWidth <= button.clientWidth &&
        style.fontSize === '15px' && style.fontWeight === '600' && box.height === 42 &&
        background && style.color === 'rgb(0, 0, 0)' &&
        style.borderWidth === '0px' && style.borderRadius === '8px' &&
        grid.right - box.right > 0 && grid.right - box.right <= 34 &&
        box.top > grid.bottom - grid.height / 2 && grid.bottom - box.bottom === 10;
    })()`);
    await checkView(panel, 160);
    assert.ok(await countsHidden(panel), 'the status takes no space in the gallery');
    assert.ok(await galleryControlsFit(), 'the floating toolbar includes Sync settings, Settings and Close panel');
    assert.ok(await panel.inspect(`(async () => {
      const font = await document.fonts.load('600 15px "Open Sans"', 'Download');
      return font.length > 0 && font.every(face => face.status === 'loaded') &&
        getComputedStyle(document.querySelector('#download')).fontFamily.startsWith('"Open Sans", ui-sans-serif');
    })()`), 'the bundled Open Sans font loads under its standard family name');
    assert.ok(await panel.inspect(`[...document.querySelectorAll('button')].every(button => {
      const style = getComputedStyle(button);
      return style.fontSize === '15px' && style.fontWeight === '600';
    })`), 'all panel buttons use the same font size and weight');
    assert.ok(await panel.inspect(`(() => {
      const sameStyle = (reference, selectors) => {
        const expected = getComputedStyle(document.querySelector(reference));
        return selectors.every(selector => {
          const actual = getComputedStyle(document.querySelector(selector));
          return ['backgroundColor', 'color', 'border', 'borderRadius', 'minHeight'].every(
            key => actual[key] === expected[key]);
        });
      };
      return sameStyle('#download', ['#retry', '#rescan', '#download-selected', '[value=discard]', '[value=continue]']) &&
        sameStyle('#skip-duplicates', ['#cancel', '#confirm-on-demand [value=cancel]']);
    })()`), 'gallery, menu and dialog actions match Download and Skip duplicates');
    assert.ok(await panel.inspect(`(() => {
      const view = document.querySelector('#viewport');
      return getComputedStyle(view, '::-webkit-scrollbar-button').display === 'none' &&
        getComputedStyle(view, '::-webkit-scrollbar-track').backgroundColor === 'rgba(0, 0, 0, 0)' &&
        ['::before', '::after'].every(edge => {
          const shadow = getComputedStyle(document.body, edge);
          return shadow.boxShadow !== 'none' && shadow.position === 'fixed' && shadow.pointerEvents === 'none';
        });
    })()`), 'transparent scrollbar and non-interactive edge shadows');
    await until(
      () => panel.inspect('document.querySelector(".tiles").children.length===5'),
      'five columns in a wide panel',
    );
    assert.ok(await panel.inspect('document.querySelector("#loading").checkVisibility()'));
    assert.equal(await panel.inspect('document.querySelector("main").ariaBusy'), 'true');
    await panel.screenshot('loading-wide');
    await checkPinnedProgress(panel, 'Loading images');
    await panel.inspect('document.querySelector("#viewport").scrollTop = 120');
    await checkPinnedProgress(panel, 'Loading images');
    f.firstThumbnail.resolve();
    await until(
      () => panel.inspect('!document.querySelector("#loading").checkVisibility()'),
      'thumbnails loaded',
    );
    assert.equal(await panel.inspect('document.querySelector("#viewport").scrollTop'), 120);
    await panel.inspect('document.querySelector("#viewport").scrollTop = 0');
    await panel.size(720);
    await until(
      () => panel.inspect('document.querySelector(".tiles").children.length===4'),
      'wide layout',
      3500,
    );
    assert.equal(await panel.inspect('document.querySelector(".tiles").children.length'), 4);
    assert.equal(await panel.inspect('document.querySelector(".tile").offsetWidth'), 160);
    await until(() => panel.inspect('!!document.querySelector(".tile .file-size")'), 'original file size before download');
    assert.match(await panel.inspect('document.querySelector(".tile .file-size").textContent'), /^\d+ B$/);
    assert.equal(
      await panel.inspect('getComputedStyle(document.querySelector(".tile img")).objectFit'),
      'contain',
    );
    await panel.screenshot('gallery');
    await until(async () => (await defaultsForNewTabs())?.['ignore-small'] === false,
      'the first preference change syncs without clicking the toolbar toggle');
    await toggleSettingsSync(panel, false);
    assert.equal(await defaultsForNewTabs(), false, 'turning sync off clears the shared preferences');
    await panel.click('#smaller');
    await checkView(panel, 128);
    await panel.inspect(`document.querySelector('#sync-settings').click();
      document.querySelector('#ignore-gifs').click();`);
    await checkSettingsSync(panel, true);
    await until(async () => (await defaultsForNewTabs())['ignore-gifs'] === false,
      'a change immediately after enabling settings sync is included');
    assert.equal((await defaultsForNewTabs()).zoom, 128, 'enabling settings sync copies current settings');
    await panel.toggleOptions('#ignore-gifs');
    await resetZoom(panel);
    await checkView(panel, 160);
    await until(async () => (await defaultsForNewTabs()).zoom === 160, 'automatic zoom update');
    await panel.inspect(`document.querySelector('#sync-settings').click();
      document.querySelector('#ignore-gifs').click();`);
    await checkSettingsSync(panel, false);
    await panel.toggleOptions('#ignore-gifs');
    assert.equal(await defaultsForNewTabs(), false, 'changes during opt-out stay local');
    assert.deepEqual(await options(panel), withSmallImages, 'turning off settings sync preserves the current tab');
    await panel.click('#options');
    assert.equal(await panel.inspect('document.querySelector("#options-title").innerText'), 'Settings');
    assert.equal(await panel.inspect('document.querySelector("#options-menu > #rescan").innerText'), 'Rescan Page');
    assert.ok(await settingsFit(), 'Settings shows Batch Mode, the extension version and privacy link');
    await panel.screenshot('settings-default');
    await panel.click('#advanced-mode');
    assert.ok(await settingsFit(), 'the menu stays anchored as the toolbar gains selection controls');
    await panel.click('#close-options');
    await panel.count(0, 50);
    assert.ok(await panel.inspect(`['#all', '#none', '.post input', '#download'].every(selector =>
      document.querySelector(selector).checkVisibility())`));
    assert.deepEqual(await options(panel), withSmallImages);
    assert.ok(await panel.inspect('!document.querySelector("#auto-select").disabled && !document.querySelector("#sequential").disabled'));
    assert.ok(await galleryControlsFit(), 'Batch Mode adds selection controls after zoom');
    assert.ok(await panel.inspect(`['Select All', 'Deselect All'].every((name, index) => {
      const button = document.querySelectorAll('.tools button')[index];
      return button.ariaLabel === name && button.title === name &&
        !button.textContent.trim() && button.querySelector('svg').checkVisibility();
    })`), 'gallery selection icons have accessible names and tooltips');
    await panel.screenshot('advanced-mode');
    await checkStickyPost(panel);
    await selectFeed(panel, 50);
    assert.equal(await panel.summary(), '50 selected · 0 saved · 0 failed');
    assert.ok(await countsHidden(panel), 'the selection count stays hidden in Batch Mode');
    assert.ok(await panel.inspect('!document.querySelector("#auto-select").checked'));
    await panel.toggleOptions('#auto-select');
    await checkThumbnailSize(panel);
    await checkScrollShortcuts(panel);
    const tileState = () => panel.inspect(`(() => {
      const tile = document.querySelector('button.tile');
      const image = tile.querySelector('img');
      return [tile.ariaPressed, getComputedStyle(tile, '::after').border,
        image.width, image.height, getComputedStyle(image).opacity];
    })()`);
    assert.equal(await panel.inspect('document.querySelectorAll(".tile input").length'), 0);
    for (const [size, border] of [[300, '2px'], [301, '3px']]) {
      await panel.inspect(`document.querySelector(".tile").style.setProperty("--thumb", "${size}px")`);
      assert.deepEqual(await tileState(), ['true', `${border} solid ${fuchsia400}`, size, size, '1']);
    }
    await panel.inspect('document.querySelector(".tile").style.removeProperty("--thumb")');
    assert.deepEqual(await tileState(), ['true', `2px solid ${fuchsia400}`, 160, 160, '1']);
    await checkMultiSelection(panel);
    const selectionWrites = await panel.inspect(`(() => {
      const observer = new MutationObserver(() => {});
      observer.observe(document.querySelector('#rows'), { subtree: true, attributeFilter: ['aria-pressed'] });
      document.querySelector('.tile img').click();
      const writes = observer.takeRecords().length;
      observer.disconnect();
      return writes;
    })()`);
    assert.equal(selectionWrites, 1, 'only the changed thumbnail should update');
    await panel.count(49, 50);
    const toolbarBorder = await panel.inspect('getComputedStyle(document.querySelector(".actions")).border');
    assert.deepEqual(await tileState(), ['false', toolbarBorder, 160, 160, '1']);
    assert.ok(await panel.inspect('document.querySelector(".post input").indeterminate'));
    await panel.click('.post:nth-child(5) .title');
    await panel.count(39, 50);
    await panel.click('.post:nth-child(5) input');
    await panel.count(49, 50);
    await panel.click('.post .title');
    await panel.count(40, 50);
    await panel.click('#all');
    await panel.count(50, 50);
    await panel.click('#none');
    await panel.count(0, 50);
    assert.ok(await panel.inspect('document.querySelector("#auto-select").checked'));
    assert.equal(await panel.inspect('document.querySelector("#toast").textContent'), '');
    await panel.click('#all');
    await panel.count(50, 50);
    await panel.inspect('document.querySelector(".tile").focus()');
    for (const type of ['keyDown', 'keyUp']) {
      await panel.send('Input.dispatchKeyEvent', {
        type,
        code: 'Space',
        key: ' ',
        windowsVirtualKeyCode: 32,
      });
    }
    await panel.count(49, 50);
    await panel.size(400);
    assert.ok(await downloadOverGrid(panel), 'Download overlays the lower-right corner of the grid');
    await panel.size(318);
    await until(
      () => panel.inspect('document.querySelector(".tiles").children.length===1'),
      'narrow layout',
      3500,
    );
    await panel.screenshot('narrow');
    await checkView(panel, 160);
    assert.ok(await galleryControlsFit(), 'gallery controls fit in one pill at 318 px');
    assert.ok(await statusFits(panel), 'Download fits at 318 px');
    assert.ok(await downloadOverGrid(panel), 'Download stays over the grid at 318 px');
    await checkThumbnailSize(panel);
    await panel.click('#options');
    assert.ok(await panel.inspect('document.querySelector("#options-menu").matches(":popover-open")'));
    assert.deepEqual(await options(panel), [true, false, false, false, true, false]);
    assert.ok(await settingsFit(), 'Settings fits below the toolbar at 318 px');
    await panel.screenshot('settings');
    await panel.escape();
    assert.ok(await panel.inspect('!document.querySelector("#options-menu").matches(":popover-open")'));
    await panel.click('#options');
    assert.match(await panel.inspect('document.querySelector("#privacy").ariaLabel'), /^Private by Design, privacy policy\b/);
    assert.ok(await panel.inspect('document.querySelector("#privacy svg").checkVisibility()'));
    const privacyLink = await center(panel, '#privacy');
    await mouse(panel, 'mousePressed', privacyLink);
    const [policyTab] = await Promise.all([
      context.waitForEvent('page', { timeout: 5000 }),
      mouse(panel, 'mouseReleased', privacyLink),
    ]);
    await policyTab.waitForURL(`chrome-extension://${id}/privacy.html`);
    const policy = await readFile('PRIVACY.md', 'utf8');
    assert.match(policy, /Limited Use requirements/);
    const normalize = text => text.trim().replace(/\s+/g, ' ');
    assert.equal(
      normalize(await policyTab.locator('main').innerText()),
      normalize(policy.replace(/^#{1,2} /gm, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')),
    );
    const repository = policyTab.getByRole('link', { name: 'Snap Scrape repository', exact: true });
    assert.equal(await repository.evaluate(link => globalThis.getComputedStyle(link).color), fuchsia400);
    assert.equal(await repository.getAttribute('href'), 'https://github.com/ricardosaracino/snap-scrape-chrome-extension');
    assert.equal(await repository.getAttribute('target'), '_blank');
    await policyTab.setViewportSize({ width: 318, height: 600 });
    assert.ok(await policyTab.evaluate(() => document.documentElement.scrollWidth <= 318));
    await policyTab.close();
    await until(async () => (await activeTabId()) === tabId, 'return to the gallery tab');
    await panel.count(49, 50);
    if (await panel.inspect('document.querySelector("#options-menu").matches(":popover-open")')) {
      await panel.escape();
    }
    assert.ok(await panel.inspect('document.body.scrollWidth <= innerWidth'));
    assert.equal(await panel.inspect('document.querySelector(".tiles").children.length'), 1);
    await panel.inspect('document.querySelector("main").scrollTop=400');
    await panel.click('#options');
    assert.ok(await settingsFit(), 'the menu is anchored to the toolbar after scrolling');
    await panel.click('#close-options');
    await checkView(panel, 160);
    assert.equal(await panel.inspect('document.querySelector("main").scrollTop'), 400);
    assert.ok(await galleryControlsFit());
    assert.ok(await downloadOverGrid(panel));
    assert.ok(await statusFits(panel));
    await panel.count(49, 50);
    await panel.size(280, 420);
    await panel.click('#options');
    assert.ok(await panel.inspect(`(() => {
      const menu = document.querySelector('#options-menu');
      return menu.scrollHeight > menu.clientHeight &&
        getComputedStyle(menu, '::-webkit-scrollbar-button').display === 'none' &&
        getComputedStyle(menu, '::-webkit-scrollbar-track').backgroundColor === 'rgba(0, 0, 0, 0)';
    })()`), 'short panels use the same arrowless scrollbar in Settings');
    await panel.inspect('document.querySelector("#privacy").scrollIntoView({ block: "end" })');
    assert.ok(await settingsFit(), 'the version and privacy link are reachable in a short panel');
    await panel.escape();
    await panel.click('#options');
    assert.ok(await panel.inspect(`(() => {
      const menu = document.querySelector('#options-menu').getBoundingClientRect();
      const rescan = document.querySelector('#rescan').getBoundingClientRect();
      const mode = document.querySelector('#advanced-mode').getBoundingClientRect();
      return document.querySelector('#options-menu').scrollTop === 0 &&
        rescan.top > menu.top && rescan.bottom < mode.top &&
        mode.top > menu.top && mode.bottom < menu.bottom;
    })()`), 'reopening Settings brings Rescan Page and Batch Mode back into view');
    await panel.escape();
    await panel.size(318);
    assert.equal(await panel.inspect('document.querySelector("main").scrollTop'), 400);
    t.diagnostic('Settings opened over the full-height gallery while preserving the selection and scroll position.');
    await page.evaluate(() => {
      const post = document.querySelector('article');
      const clone = document.importNode(post, true);
      clone.querySelector('img').dataset.src = '/missing.svg';
      post.replaceWith(clone);
    });
    await delay(300);
    await rescan(panel);
    await rescan(panel);
    await until(
      () => panel.inspect('!document.querySelector("#loading").checkVisibility()'),
      'rescan finished despite a missing thumbnail',
    );
    assert.equal(await panel.inspect('document.querySelector("main").ariaBusy'), 'false');
    await panel.count(49, 50);
    assert.equal(await panel.inspect('document.querySelector("main").scrollTop'), 400);
    assert.equal(f.hits.length, 0);

    await panel.size(720);
    await panel.inspect('document.querySelector("main").scrollTop=0');
    // The page loads the images in place, including the previously broken thumbnail.
    await page.evaluate((urls) => {
      [...document.querySelectorAll('article img')].slice(0, 14).forEach((image, i) => {
        image.removeAttribute('data-src');
        image.src = urls[i % urls.length] + 'file/' + i + '.jpg';
      });
    }, f.urls);
    await until(
      () => panel.inspect('document.querySelector(".tile img")?.src.endsWith("/file/0.jpg")'),
      'displayed image instead of the link target',
    );
    await panel.count(49, 50);
    await panel.toggleOptions('#auto-select');
    await panel.count(49, 50);
    await panel.click('#all');
    await panel.count(50, 50);
    assert.ok(await panel.inspect('!document.querySelector("#auto-select").checked'));
    await panel.click('#none');
    assert.ok(await panel.inspect('!document.querySelector("#auto-select").checked'));
    assert.equal(await panel.inspect('document.querySelector("#download").disabled'), true);
    await panel.inspect(
      '[...document.querySelectorAll(".tile")].slice(0,13).forEach(el=>el.click())',
    );
    await panel.count(13, 50);
    assert.ok(await panel.inspect('!document.querySelector("#keep-date-order")'));
    assert.ok(await panel.inspect('document.querySelector("#bottom-up").matches(":enabled:not(:checked)")'));
    const downloadPoint = await center(panel, '#download');
    await mouse(panel, 'mouseMoved', downloadPoint);
    await until(() => downloadOverGrid(panel), 'Download brightens on hover and keeps its black label');
    await mouse(panel, 'mousePressed', downloadPoint);
    await mouse(panel, 'mouseReleased', downloadPoint);
    await until(() => f.active.size === 12, 'twelve outstanding transfers');
    await until(() => panel.inspect('document.querySelectorAll(".tile:disabled .downloading").length === 12'),
      'only dispatched files have download indicators');
    assert.ok(await panel.inspect('document.querySelector("#loading").checkVisibility()'));
    assert.deepEqual([...f.active.keys()].sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i));
    await page.evaluate(
      (html) => document.querySelector('main').insertAdjacentHTML('beforeend', html),
      posts(5, 6),
    );
    await panel.count(13, 60);
    assert.equal(await panel.inspect('document.querySelector("#progress").max'), 13);
    assert.equal(await panel.inspect('document.querySelector("#statistics").textContent'), '13 files · 0 saved · 0 failed');
    assert.ok(await panel.inspect('!document.querySelector("#finished")'));
    assert.ok(await panel.inspect('document.activeElement.id==="cancel"'));
    await checkDialogLayout(panel, '#download-progress');
    await panel.screenshot('progress');
    f.active.get(3)();
    await until(() => f.active.has(12), 'the thirteenth transfer while eleven earlier files are still open');
    assert.equal(f.peak(), 12);
    assert.deepEqual(f.hits.slice().sort((a, b) => a - b), Array.from({ length: 13 }, (_, i) => i));
    await panel.count(12, 60);
    await worker.evaluate((tabId) => chrome.sidePanel.close({ tabId }), tabId);
    await until(async () => !(await panels()).length, 'panel close');
    const lifecycle = await context.newCDPSession(page);
    let version;
    lifecycle.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      version = versions.find((entry) => entry.scriptURL === worker.url()) ?? version;
    });
    await lifecycle.send('ServiceWorker.enable');
    const running = await until(
      () => version?.runningStatus === 'running' && version,
      'worker registration',
    );
    // Seed a prior save for the X grid fixture without downloading anything from X.
    const savedPhoto = createHash('sha256')
      .update('https://pbs.twimg.com/media/second?format=png&name=orig').digest('hex');
    await worker.evaluate(async (hash) => {
      const key = 'saved:' + hash.slice(0, 2);
      const records = await chrome.storage.session.get(key);
      await chrome.storage.session.set({ [key]: [hash, ...(records[key] ?? [])] });
    }, savedPhoto);
    await lifecycle.send('ServiceWorker.stopWorker', { versionId: running.versionId });
    await until(() => version.runningStatus === 'stopped', 'suspended worker');
    panel = await open();
    // Restore the viewport so all thirteen result icons are mounted after reopening.
    await panel.size(720);
    await until(() => version.runningStatus === 'running', 'worker restart');
    worker = context.serviceWorkers().find((entry) => entry.url() === worker.url());
    await panel.count(12, 60);
    assert.equal(await panel.summary(), '12 selected · 1 saved · 0 failed');
    assert.ok(await panel.inspect('document.querySelector(".post input").indeterminate'));
    assert.ok(await panel.inspect('!document.querySelector("#auto-select").checked'));
    assert.ok(await panel.inspect('!document.querySelector("#sequential").checked'));
    assert.ok(await panel.inspect('!document.querySelector("#bottom-up").checked'));
    await until(() => panel.inspect('document.querySelector("dialog").open'), 'restored dialog');
    await until(() => panel.inspect('document.querySelectorAll(".tile:disabled .downloading").length === 12'),
      'reopening the panel restores the active download indicators');
    assert.equal(await panel.inspect('document.querySelector("#progress").value'), 1);
    assert.equal(await panel.inspect('document.querySelector("#statistics").textContent'), '13 files · 1 saved · 0 failed');
    assert.equal(f.hits.length, 13);
    t.diagnostic(
      'Restored one completion and twelve active IDs across panel close and worker restart.',
    );
    for (const release of f.active.values()) {
      release();
    }
    await until(
      () => panel.inspect('!document.querySelector("dialog").open'),
      'confirmation from Chrome',
    );
    await until(
      () => panel.inspect('document.querySelectorAll(".saved").length===13'),
      'thirteen Saved badges',
    );
    await checkFileSize(panel, '.tile:has(.saved)', '1.8 KB');
    await panel.count(0, 60);
    assert.equal(await panel.summary(), '0 selected · 13 saved · 0 failed');
    await until(() => panel.inspect('document.activeElement.id === "options"'),
      'focus returns to Settings when Download is disabled');
    assert.ok(await panel.inspect(`document.querySelector('#download').disabled &&
      !document.querySelector('.tile[aria-pressed=true], .post input:checked, .post input:indeterminate')`));
    const saved = await worker.evaluate(() => chrome.downloads.search({}));
    assert.equal(saved.length, 13);
    for (const item of saved) {
      assert.equal(item.state, 'complete');
    }
    const names = (await readdir(output)).sort();
    assert.equal(names.length, 13);
    for (const name of names) {
      assert.match(name, /^UserHandle \d{15}\.png$/);
      const download = saved.find(({ filename }) => basename(filename) === name);
      assert.ok(download);
      assert.ok(Math.abs(filenameTime(name) - Date.parse(download.startTime)) < 1000);
      assert.deepEqual(await readFile(join(output, name)), f.file);
    }
    t.diagnostic(
      'Parallel peak 12. All thirteen PNG files had unique dispatch timestamps and the expected bytes.',
    );

    f.reset();
    await panel.inspect('document.querySelectorAll(".tile")[13].click()');
    await panel.count(1, 60);
    await panel.click('#download');
    await until(() => f.active.has(13), 'new selection after a completed batch');
    assert.deepEqual(f.hits, [13]);
    assert.equal(await panel.inspect('document.querySelector("#progress").max'), 1);
    assert.equal(await panel.inspect('document.querySelector("#statistics").textContent'), '1 file · 0 saved · 0 failed');
    assert.ok(await panel.inspect('!document.querySelector("#confirm-duplicates").open'));
    await worker.evaluate((tabId) => chrome.sidePanel.close({ tabId }), tabId);
    await until(async () => !(await panels()).length, 'panel closed during the next batch');
    f.active.get(13)();
    await until(() => worker.evaluate(async (id) =>
      !(await chrome.storage.session.getKeys()).includes('queue:' + id), tabId), 'second batch completed');
    panel = await open();
    await panel.size(720);
    await panel.count(0, 60);
    await checkSettingsSync(panel, false);
    assert.equal(await panel.summary(), '0 selected · 14 saved · 0 failed');
    t.diagnostic('The next batch counted only the new selection and kept all previous Saved badges.');

    assert.deepEqual(await tileState(), ['false', toolbarBorder, 160, 160, '1']);
    f.reset();
    const selectSaved = () => panel.inspect(
      '[...document.querySelectorAll(".tile")].slice(0,5).forEach(el=>el.click())',
    );
    await selectSaved();
    await panel.count(5, 60);
    assert.deepEqual(await tileState(), ['true', `2px solid ${fuchsia400}`, 160, 160, '1']);
    await panel.toggleOptions('#sequential', '#bottom-up');
    await panel.click('#download');
    await duplicatePrompt(panel, true);
    assert.equal(await panel.inspect('chrome.runtime.sendMessage({type:"progress"}).then(p => p.active)'), 0);
    await checkDialogLayout(panel, '#confirm-duplicates');
    await panel.screenshot('confirm-duplicates');
    assert.deepEqual(f.hits, []);
    // Escape should only dismiss the top prompt, leaving the batch to finish.
    await panel.escape();
    await until(() => panel.inspect('!document.querySelector("dialog[open]")'), 'skipping every duplicate');
    assert.equal(await panel.inspect('document.querySelector("#progress").value'), 5);
    await panel.count(0, 60);
    assert.ok(await panel.inspect('document.querySelector("#download").disabled'));
    assert.deepEqual(f.hits, []);
    assert.equal(await panel.summary(), '0 selected · 14 saved · 0 failed');
    assert.deepEqual(await tileState(), ['false', toolbarBorder, 160, 160, '1']);
    t.diagnostic('Skipping duplicates cleared their selections and kept the original saved badges.');
    await selectSaved();
    await panel.count(5, 60);
    // search() can show a filename before its onChanged event wakes the worker.
    // Let that event arrive before stopping the worker to test the completion wakeup.
    const naming = panel.inspect(`new Promise(resolve => {
      function onFilename({ id, filename }) {
        if (filename?.current) {
          chrome.downloads.onChanged.removeListener(onFilename);
          resolve(id);
        }
      }
      chrome.downloads.onChanged.addListener(onFilename);
      document.querySelector('#download').click();
    })`);
    await downloadAgain(panel, true);
    const firstId = await naming;
    assert.deepEqual(f.hits, [4]);
    assert.equal(await panel.inspect('document.querySelector("#progress").value'), 0);
    const orderKey = `queue:${tabId}`;
    const { [orderKey]: sequentialQueue } = await worker.evaluate((key) => chrome.storage.session.get(key), orderKey);
    assert.deepEqual(sequentialQueue.keys.map((key) => JSON.parse(key)[1]), ['4', '3', '2', '1', '0']);
    assert.equal(sequentialQueue.target.source.url, '');
    assert.equal(sequentialQueue.target.source.feed, '');
    const persistentData = () => worker.evaluate(async () => ({
      local: await chrome.storage.local.getKeys(),
      sync: await chrome.storage.sync.getKeys(),
      databases: await indexedDB.databases(),
    }));
    assert.deepEqual(await persistentData(), { local: [], sync: [], databases: [] });
    assert.equal(await panel.inspect('localStorage.length'), 0);
    await lifecycle.send('ServiceWorker.stopWorker', { versionId: running.versionId });
    await until(() => version.runningStatus === 'stopped', 'worker asleep during the first save');
    f.active.get(4)();
    await until(() => f.active.has(3), 'next sequential transfer');
    await until(() => version.runningStatus === 'running', 'completion woke the worker');
    worker = context.serviceWorkers().find((entry) => entry.url() === worker.url());
    const [firstFile] = await worker.evaluate((id) => chrome.downloads.search({ id }), firstId);
    assert.equal(firstFile.state, 'complete');
    assert.deepEqual(await readFile(firstFile.filename), f.file);
    assert.equal(await panel.inspect('document.querySelector("#progress").value'), 1);
    t.diagnostic('Chrome completion woke the worker and advanced the saved sequential queue once.');
    await panel.click('#dismiss');
    await until(
      () => panel.inspect('document.querySelector("#progress-title").textContent==="Cancelled"'),
      'cancelled summary',
    );
    assert.ok(await panel.inspect('document.querySelector("#cancel").matches(":enabled")'));
    await until(() => panel.inspect('!document.querySelector("dialog").open'), 'cancel');
    await until(() => f.active.size === 0, 'no open transfers');
    assert.equal(f.peak(), 1);
    assert.deepEqual(f.hits, [4, 3]);
    assert.deepEqual(await worker.evaluate((key) => chrome.storage.session.get(key), orderKey), {});
    assert.equal((await readdir(output)).filter((name) => name.endsWith('.png')).length, 15);
    await panel.count(4, 60);
    await panel.inspect('document.querySelectorAll(".tile")[4].click()');
    await panel.count(5, 60);
    await lifecycle.send('ServiceWorker.stopWorker', { versionId: running.versionId });
    await until(() => version.runningStatus === 'stopped', 'suspended worker after cancellation');
    assert.equal(await panel.inspect('chrome.runtime.sendMessage({type:"progress"})'), null);
    await until(() => version.runningStatus === 'running', 'restart after cancellation');
    worker = context.serviceWorkers().find((entry) => entry.url() === worker.url());
    await delay(2200);
    assert.deepEqual(f.hits, [4, 3]);
    assert.ok(await panel.inspect('!document.querySelector("dialog").open'));
    for (const method of ['Cancel', 'Escape', 'close']) {
      f.reset();
      const parallel = method === 'Escape';
      if (parallel) {
        await panel.toggleOptions('#sequential');
      }
      await panel.click('#download');
      await downloadAgain(panel, true);
      await until(() => f.active.size === (parallel ? 5 : 1), 'active transfers before ' + method);
      if (method === 'Escape') {
        await panel.escape();
      } else if (method === 'Cancel') {
        await panel.click('#cancel');
      } else {
        await panel.inspect('document.querySelector("dialog").close()');
      }
      await until(() => f.active.size === 0, 'no active transfers after ' + method);
      await until(
        () => panel.inspect('!document.querySelector("dialog").open && !document.querySelector("#download").disabled'),
        'idle after ' + method,
      );
      assert.ok(await panel.inspect('!document.querySelector(".tile:disabled, .downloading")'));
      assert.deepEqual(f.hits.slice().sort(), parallel ? [0, 1, 2, 3, 4] : [4]);
      if (parallel) {
        await panel.toggleOptions('#sequential');
      }
    }
    t.diagnostic(
      'Dismiss, Cancel, Escape and close stopped active and pending transfers, including across a restart.',
    );

    await panel.toggleOptions('#auto-select');
    await panel.count(5, 60);
    await panel.click('#none');
    await panel.count(0, 60);
    await page.evaluate(
      (html) => document.querySelector('main').insertAdjacentHTML('beforeend', html),
      posts(6, 7),
    );
    await panel.count(10, 70);
    await panel.toggleOptions('#auto-select');
    await panel.count(10, 70);
    await page.evaluate(
      (html) => document.querySelector('main').insertAdjacentHTML('beforeend', html),
      posts(7, 500),
    );
    await panel.count(10, 5000);
    await panel.click('#all');
    await panel.count(5000, 5000);
    assert.ok((await panel.summary()).startsWith('5,000 selected · '));
    await panel.size(320);
    await until(
      () => panel.inspect('document.querySelector(".tiles").children.length===1'),
      'narrow layout with 5000 images',
    );
    await clickTile(panel, 0);
    await panel.count(4999, 5000);
    const beforeScroll = await center(panel, '#download');
    const selectionPoint = await center(panel, '#all');
    const settingsPoint = await center(panel, '#options');
    // At one column the last post's heading is outside the rendered rows.
    const lastPhoto = () => panel.inspect(
      'document.querySelector(".tiles:last-child .tile:last-child")?.ariaLabel === "Journey 499, image 10"',
    );
    await panel.inspect('document.querySelector("main").scrollTop=10000000');
    await until(lastPhoto, 'virtualized last post');
    await until(() => panel.inspect('!!document.querySelector(".tiles:last-child .tile:last-child .file-size")'),
      'file size after scrolling through 5,000 images');
    assert.ok(!f.sizeChecks.includes('/thumb/2500.svg'), 'size checks skip unmounted rows');
    assert.equal(await panel.inspect('document.querySelector("#sticky-post").innerText'), 'Journey 499');
    assert.ok(await panel.inspect('document.querySelector("#sticky-post input").checked'));
    assert.deepEqual(await center(panel, '#download'), beforeScroll, 'Download stays in place while scrolling');
    assert.deepEqual(await center(panel, '#all'), selectionPoint, 'Select All stays in place while scrolling');
    assert.deepEqual(await center(panel, '#options'), settingsPoint, 'Settings stays in place while scrolling');
    assert.equal(await panel.inspect(`Math.round(document.querySelector('.download-controls').getBoundingClientRect().top -
      document.querySelector('.tiles:last-child').getBoundingClientRect().bottom)`), 8, 'one gap below the last row');
    assert.ok(await panel.inspect('document.images.length<60'));
    await clickTile(panel, -1, shift);
    await panel.count(0, 5000);
    assert.ok(await panel.inspect('!document.querySelector("#sticky-post input").checked'));
    await rescan(panel);
    await until(() => panel.inspect('!document.querySelector("#all").disabled'), '5,000 image rescan');
    await panel.count(0, 5000);
    assert.ok(await panel.inspect('!document.querySelector("#auto-select").checked'));
    assert.ok(await lastPhoto());
    await page.evaluate(() => history.pushState({}, '', '/next'));
    await panel.count(0, 0);
    // Reconnecting before the page replaces its markup must not select the previous feed.
    await rescan(panel);
    await until(() => panel.inspect('!document.querySelector("#all").disabled'), 'new feed rescan');
    await panel.count(0, 0);
    assert.ok(await panel.inspect('!document.querySelector("#auto-select").checked'));
    await panel.toggleOptions('#auto-select');
    await page.evaluate(() => {
      document.querySelector('main').innerHTML =
        `<article><h2>Another route</h2><img alt="Mountain" src="${document.location.origin}/thumb/1.svg"></article>`;
    });
    await panel.count(1, 1);
    assert.equal(await panel.summary(), '1 selected · 0 saved · 0 failed');
    assert.equal(
      await panel.inspect('document.querySelector(".title").textContent'),
      'Another route',
    );

    const logs = [];
    let galleryDetails;
    context.on('console', (message) => {
      if (message.text().startsWith('[Snap Scrape]')) {
        logs.push(message.text());
        if (message.text().includes('patreon image 1 of 1 ready')) {
          galleryDetails = message.args()[1].jsonValue();
        }
      }
    });
    await page.evaluate(() => {
      document.querySelector('main').innerHTML =
        '<article><h2>Bad link</h2><img data-media-id="recoverable" alt="Missing" data-src="/missing.jpg?token=private"></article>';
    });
    await panel.count(2, 2);
    // Bottom up puts the bad link first. The other selection must remain untouched.
    await panel.inspect(`
      document.querySelector('dialog').addEventListener('beforetoggle', ({newState}) => {
        if (newState === 'open') window.openedAt = performance.now();
        else window.duration = performance.now() - window.openedAt;
      });
    `);
    await panel.click('#download');
    await until(() => panel.inspect('document.querySelectorAll(".tile .failed").length === 1'), 'failed image');
    assert.ok(await panel.inspect('!!document.querySelector(".tile:enabled .failed")'));
    await checkThumbnailCorner(panel, '.failed', 'top right');
    assert.ok(await panel.inspect('!document.querySelector(".tile:has(.failed) .file-size")'));
    await checkThumbnailTints(panel);
    await panel.count(2, 2);
    assert.equal(
      await panel.inspect('document.querySelector(".failed").closest(".tile").title'),
      'Image request rejected',
    );
    await until(() => logs.some((line) => line.includes('Image request rejected')), 'warning');
    assert.ok(logs.every((line) => !line.includes('private')));
    await until(
      () => panel.inspect('!document.querySelector("dialog").open'),
      'failed batch close',
    );
    const duration = await panel.inspect('window.duration');
    await checkFailureToast(panel, 'Download failed.');
    assert.ok(duration >= 1000, `Dialog was visible for only ${duration} ms`);
    assert.equal(await panel.inspect('document.querySelector("#progress").value'), 1);
    assert.equal(await panel.inspect('document.querySelector("#progress-title").textContent'), 'Finished with errors');
    assert.equal(
      await panel.inspect('document.querySelector("#statistics").textContent'),
      '2 files · 0 saved · 1 failed',
    );
    t.diagnostic(
      `Fast batch displayed the final counts and closed after ${Math.round(duration)} ms.`,
    );

    assert.equal(await panel.summary(), '2 selected · 0 saved · 1 failed');
    assert.ok(await panel.inspect(`document.querySelector('#failed-count').checkVisibility() &&
      document.querySelector('#failed-count').innerText === '1 failed'`));
    assert.ok(await statusFits(panel), 'Retry fits beside Download');
    await panel.size(280);
    assert.ok(await statusFits(panel), 'Retry and Download fit at 280 px without covering the failure count');
    assert.ok(await panel.inspect(`document.querySelector('#failed-count').getBoundingClientRect().bottom >
      document.querySelector('#retry').getBoundingClientRect().top`), 'one failure and both buttons fit on one row');
    assert.ok(await galleryControlsFit(), 'gallery controls fit in one pill at 280 px');
    assert.ok(await downloadOverGrid(panel), 'Download stays over the grid when Retry appears');
    await panel.size(320);
    assert.ok(await panel.inspect(`(() => {
      const retry = document.querySelector('#retry');
      return retry.checkVisibility() && !retry.disabled && retry.innerText.trim() === 'Retry' &&
        retry.getBoundingClientRect().right < document.querySelector('#download').getBoundingClientRect().left &&
        retry.getBoundingClientRect().right <= innerWidth;
    })()`));
    await panel.click('.tile:has(.failed)');
    await rescan(panel);
    await until(() => panel.inspect('document.querySelector("#retry:enabled") != null'), 'retry after refresh');
    assert.equal(await panel.summary(), '1 selected · 0 saved · 1 failed');
    await checkThumbnailTints(panel);
    assert.equal(await panel.inspect('document.querySelector("#toast").textContent'), '', 'rescan stays quiet');
    const replaceSource = async (path) => {
      await page.evaluate((path) => {
        document.querySelector('[data-media-id="recoverable"]').dataset.src = path;
      }, path);
      await until(() => panel.inspect(`[...document.images].some(image => image.src.endsWith("${path}"))`),
        'updated image source');
    };
    f.reset();
    await replaceSource('/file/65.jpg');
    await panel.click('#retry');
    await until(() => f.active.has(65), 'retry failed file');
    assert.equal(await panel.inspect('document.querySelector("#progress").max'), 1);
    assert.ok(await panel.inspect('document.querySelector("#retry").disabled'));
    f.active.get(65)();
    await until(() => panel.inspect('!!document.querySelector(".saved") && !document.querySelector("dialog[open]")'),
      'retry succeeded');
    assert.deepEqual(f.hits, [65]);
    assert.equal(await panel.summary(), '1 selected · 1 saved · 0 failed');
    assert.ok(await countsHidden(panel), 'selected and saved counts stay hidden after a retry');
    assert.ok(await panel.inspect('!document.querySelector("#retry").checkVisibility()'));
    assert.ok(await panel.inspect('document.querySelector(".tile:has(.saved)").ariaPressed === "false"'));
    await checkSavedBadge(panel, 8);
    for (let i = 0; i < 3; i++) {
      await panel.click('#smaller');
    }
    assert.equal(await panel.inspect('document.querySelector(".tile").offsetWidth'), 64);
    await checkSavedBadge(panel, 6);
    await checkFileSize(panel, '.tile:has(.saved)', '1.8 KB', 6);
    await resetZoom(panel);

    await panel.click('#none');
    await panel.toggleOptions('#advanced-mode');
    await replaceSource('/missing-again.jpg');
    assert.ok(await panel.inspect('!document.querySelector(".tile:has(.saved) .file-size")'),
      'a new file in the same gallery slot drops its previous size');
    await panel.click('.tile:has(.saved)');
    await until(() => panel.inspect('document.querySelector("#retry:enabled")?.checkVisibility()'), 'on-demand failure');
    await checkFailureToast(panel, 'Download failed.');
    await checkThumbnailTints(panel);
    assert.equal(await panel.summary(), '1 selected · 0 saved · 1 failed');
    assert.ok(await panel.inspect('!document.querySelector("#download").checkVisibility()'));
    assert.ok(await statusFits(panel), 'Retry and the failure count fit in on-demand mode');
    await replaceSource('/file/64.jpg');
    await panel.click('#retry');
    await until(() => f.active.has(64), 'on-demand retry');
    assert.equal(await panel.inspect('document.querySelector("#toast").textContent'), '', 'retry clears the toast');
    assert.ok(await panel.inspect('!document.querySelector("dialog[open]")'));
    f.active.get(64)();
    await until(async () => await panel.summary() === '0 selected · 1 saved · 0 failed', 'on-demand recovery');
    await checkFileSize(panel, '.tile:has(.saved)', '1.8 KB');
    await panel.count(0, 2);
    assert.equal(await panel.inspect('document.querySelector(".tile:has(.saved)").ariaPressed'), 'false');
    await checkThumbnailTints(panel);
    assert.ok(await panel.inspect('!document.querySelector("#retry").checkVisibility()'));
    assert.ok(await countsHidden(panel), 'the failure count disappears after a successful retry');
    await panel.toggleOptions('#advanced-mode');
    await panel.count(0, 2);
    assert.equal(await panel.summary(), '0 selected · 1 saved · 0 failed');
    t.diagnostic('Retry cleared saved images and preserved unrelated selections in both download modes.');

    await page.evaluate(() => {
      history.pushState({}, '', '/failures');
      document.querySelector('main').innerHTML =
        '<article><img data-src="/missing-1.jpg"><img data-src="/missing-2.jpg"><img data-src="/missing-3.jpg"></article>';
    });
    await panel.toggleOptions('#sequential');
    await selectFeed(panel, 3);
    await panel.click('#download');
    await checkFailureToast(panel, '3 downloads failed.');
    assert.equal(await panel.inspect('document.querySelectorAll(".tile .failed").length'), 3);
    await checkThumbnailTints(panel);
    await panel.toggleOptions('#sequential');

    await page.evaluate(() => {
      history.pushState({}, '', '/sizes');
      document.querySelector('main').innerHTML = `
        <article><h2>Dimensions</h2>
          <img src="/size/499x850.jpg">
          <img srcset="/size/500x500.jpg 2x" width="50" height="50">
        </article>
        <article><h2>More dimensions</h2>
          <img data-src="/size/900x499.jpg">
          <img data-src="/size/550x700.jpg">
        </article>`;
    });
    await selectFeed(panel, 4);
    await panel.toggleOptions('#auto-select');
    assert.equal(await panel.summary(), '4 selected · 0 saved · 0 failed');
    await panel.toggleOptions('#ignore-small', '#handle-folder');
    await panel.count(2, 2);
    await rescan(panel);
    await until(() => panel.inspect('!document.querySelector("#all").disabled'), 'filtered rescan');
    await panel.count(2, 2);
    assert.deepEqual(
      await panel.inspect('Array.from(document.images, image => new URL(image.src).pathname)'),
      ['/size/500x500.jpg', '/size/550x700.jpg'],
    );
    await clickTile(panel, 0);
    await clickTile(panel, 1, shift);
    await panel.count(0, 2);
    await panel.toggleOptions('#ignore-small');
    await panel.count(2, 4);
    assert.deepEqual(
      await panel.inspect('Array.from(document.querySelectorAll(".tile"), tile => tile.ariaPressed)'),
      ['true', 'false', 'true', 'false'],
    );
    // The only selected images are hidden by the size filter.
    await panel.toggleOptions('#ignore-small');
    await panel.count(0, 2);
    await panel.toggleOptions('#advanced-mode');
    assert.ok(await panel.inspect('document.querySelector("#confirm-on-demand").matches(":modal")'));
    assert.ok(await panel.inspect('document.querySelector("#download-selected").disabled'));
    assert.equal(await panel.inspect('document.querySelector("#on-demand-message").textContent'),
      'Your filters hide all selected images. Adjust your filters to download them.');
    await panel.click('#confirm-on-demand [value=discard]');
    await until(() => panel.inspect('!document.querySelector("#advanced-mode").checked'), 'clear hidden selections');
    await panel.toggleOptions('#advanced-mode');
    await panel.toggleOptions('#ignore-small');
    await panel.count(0, 4);
    await clickTile(panel, 0);
    await panel.count(1, 4);
    await panel.toggleOptions('#advanced-mode');
    assert.equal(await panel.inspect('document.querySelector("#on-demand-message").textContent'),
      '1 image selected. Discard clears your selection without starting a download.');
    await panel.escape();
    await panel.count(1, 4);
    await panel.click('#all');
    await panel.toggleOptions('#ignore-small');
    await panel.count(2, 2);
    await panel.toggleOptions('#advanced-mode');
    assert.ok(await panel.inspect(`!document.querySelector('#download-selected').disabled &&
      document.querySelector('#on-demand-message').textContent.includes('2 of 4 selected images')`));
    await panel.escape();
    await panel.count(2, 2);
    await panel.inspect('window.oldTile = document.querySelector(".tile"); true');
    await page.evaluate(() => {
      document.querySelector('article').insertAdjacentHTML('beforeend', '<img data-src="/size/40x500.jpg">');
    });
    await until(() => panel.inspect('!window.oldTile.isConnected'), 'new lazy image');
    await panel.count(2, 2);
    const folder = join(output, 'UserHandle');
    const gaps = [];
    for (const bottomUp of [true, false]) {
      if (!bottomUp) {
        await panel.toggleOptions('#bottom-up');
        await panel.click('#all');
      }
      await panel.click('#download');
      await until(() => panel.inspect('document.querySelector("dialog").open'), 'size test start');
      if (!bottomUp) {
        await downloadAgain(panel, true);
      }
      await until(() => panel.inspect('!document.querySelector("dialog").open'), 'size test summary');
      await until(() => panel.inspect('document.querySelectorAll(".saved").length===2'), 'two full-size downloads');
      await panel.count(0, 2);
      const ordered = (await readdir(folder)).sort();
      assert.equal(ordered.length, bottomUp ? 2 : 4);
      const files = await worker.evaluate(() => chrome.downloads.search({ state: 'complete' }));
      const sizes = bottomUp ? ['550x700', '500x500'] : ['500x500', '550x700'];
      const times = [];
      let previousEnd;
      for (const [index, name] of ordered.slice(-2).entries()) {
        assert.match(name, /^UserHandle \d{15}\.svg$/);
        const download = files.find(({ filename }) => filename === join(folder, name));
        assert.equal(download?.url, f.url + 'size/' + sizes[index] + '.jpg');
        const start = Date.parse(download.startTime);
        const end = Date.parse(download.endTime);
        if (previousEnd !== undefined) {
          const gap = start - previousEnd;
          assert.ok(gap >= 0, `Sequential downloads overlapped by ${-gap} ms`);
          gaps.push(gap);
        }
        previousEnd = end;
        const timestamp = filenameTime(name);
        assert.ok(timestamp >= start - 20);
        assert.ok(timestamp <= end + 20);
        times.push(await stat(download.filename, { bigint: true }));
      }
      for (const key of ['birthtimeNs', 'mtimeNs']) {
        assert.ok(times[0][key] <= times[1][key], key);
      }
    }
    await panel.toggleOptions('#ignore-small', '#handle-folder');
    await panel.count(3, 5);
    t.diagnostic(`Sequential filenames followed both queue directions. Chrome reported gaps of ${gaps.join(' and ')} ms.`);

    // The displayed CDN resize and its signed original are separate assets.
    // Keep the original link in the page world, as in a dynamically loaded post.
    const postUrl = 'https://www.patreon.com/Fixture/posts/gallery-124';
    const cdn = 'https://c10.patreonusercontent.com/4/patreon-media/p/post/124/abc/';
    const thumb = cdn + 'eyJ3Ijo2MjB9/1.png?token-hash=preview';
    const full = cdn + 'eyJwIjoxfQ%3D%3D/1.png?token-hash=private&token-time=123';
    const large = f.url + 'size/2160x2688.jpg?token-hash=private';
    // Serve the local fixtures to the HTTPS page through Playwright. Chrome's
    // download manager still requests the selected file directly from the server.
    await page.route(f.url + 'size/**', async (route) =>
      route.fulfill({ response: await route.fetch() }),
    );
    await context.route(cdn + '**', (route) => {
      const original = route.request().url() === full;
      if (route.request().method() === 'HEAD') {
        return route.fulfill({
          headers: {
            'access-control-allow-origin': '*', 'content-type': 'image/png',
            'content-length': original ? '3670016' : '768',
          }
        });
      }
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${original ? 2160 : 620}" height="${original ? 2688 : 772}"/>`,
      });
    });
    await page.route(postUrl, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<article data-post-id="124"><h2>Gallery</h2>
          <img data-tag="gallery-image" src="${thumb}">
          <a href="${f.url}size/1080x1344.jpg">
            <img data-tag="gallery-image" src="${f.url}size/620x772.jpg"
              srcset="${f.url}size/620x772.jpg 620w, ${large} 2160w">
          </a>
          <script>document.images[0].__reactFiber$fixture = {
            return: { memoizedProps: { image: { imageUrls: { original: ${JSON.stringify(full)} } } } }
          };</script>
        </article>`,
      }),
    );
    await page.goto(postUrl);
    await selectFeed(panel, 2);
    await checkFileSize(panel, '.tile', '3.5 MB');
    // Exercise real page-world extraction and resolution without sending a fake
    // CDN signature to a remote server through the browser download manager.
    async function resolveFirstImage() {
      const resolveRequest = await panel.inspect(`(async () => {
        const port = chrome.tabs.connect(${tabId}, {name:'gallery'});
        const feed = await new Promise(resolve => port.onMessage.addListener(resolve));
        port.disconnect();
        return {
          type:'resolve', session:feed.source.session, revision:feed.source.revision,
          batch:'fixture', key:feed.groups[0].images[0].key
        };
      })()`);
      return worker.evaluate(
        ({ tabId, resolveRequest }) => chrome.tabs.sendMessage(tabId, resolveRequest),
        { tabId, resolveRequest },
      );
    }

    const resolved = await resolveFirstImage();
    assert.equal(resolved.kind, 'ready');
    assert.equal(resolved.url, full);
    assert.equal(resolved.width, 2160);
    assert.equal(resolved.height, 2688);
    assert.deepEqual(resolved.diagnostics, { previewOnly: false, candidateCount: 1 });
    await panel.click('.tile');
    await panel.count(1, 2);
    await panel.click('#download');
    await until(() => panel.inspect('!!document.querySelector(".saved")'), 'larger responsive download');
    const [largeFile] = await worker.evaluate((url) => chrome.downloads.search({ url }), large);
    assert.equal(largeFile?.state, 'complete');
    assert.match(await readFile(largeFile.filename, 'utf8'), /width="2160" height="2688"/);
    await until(() => panel.inspect('!document.querySelector("dialog").open'), 'large file summary');
    t.diagnostic('Resolved the matching signed original and saved a 2160 × 2688 file over a 1080 × 1344 link.');

    // A click counter catches even a viewer opened and closed between assertions.
    f.reset();
    const feed = 'https://www.patreon.com/cw/Fixture/posts';
    const slides = Array.from(
      { length: 100 },
      (_, i) =>
        `<button><img alt="Lake" data-media-id="m${i}" data-src="${f.url}thumb/${i}.svg"
        ${i === 0 ? `data-full-src="${f.url}file/66.jpg"` : ''}></button>`,
    ).join('');
    await page.route(f.url + '**', (route) =>
      route.fulfill({ contentType: 'image/png', body: f.file }),
    );
    await page.route('https://www.patreon.com/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<article data-post-id="101"><h2>Lake</h2>
          <div class="carousel" data-slide-count="120">${slides}</div></article>`,
      }),
    );
    await page.goto(feed);
    await page.evaluate(() => {
      document.body.dataset.clicks = '0';
      document.addEventListener(
        'click',
        () => {
          document.body.dataset.clicks = String(Number(document.body.dataset.clicks) + 1);
        },
        true,
      );
    });
    await selectFeed(panel, 100);
    await rescan(panel);
    await until(
      () => panel.inspect('!document.querySelector("#loading").checkVisibility()'),
      'Patreon refresh',
    );
    assert.equal(await page.getAttribute('body', 'data-clicks'), '0');
    await panel.toggleOptions('#sequential');
    await panel.click('#download');
    await until(
      async () => f.active.has(66) || (await panel.inspect('!!document.querySelector(".failed")')),
      'direct Patreon file',
    );
    assert.ok(f.active.has(66), logs.at(-1));
    await until(
      () =>
        panel.inspect('document.querySelector("#progress").value === 99'),
      '99 preview-only skips while the linked file downloads',
    );
    assert.equal(await panel.inspect('document.querySelector("#statistics").textContent'), '100 files · 0 saved · 0 failed');
    f.active.get(66)();
    await until(
      () =>
        panel.inspect(
          '!!document.querySelector(".saved") && !document.querySelector("dialog").open',
        ),
      'completion of 100 selected images',
    );
    await panel.count(99, 100);
    await panel.inspect('document.querySelector("main").scrollTop = 10000000');
    await until(() => panel.inspect('!!document.querySelector(".tiles:last-child .tile:last-child .skipped")'),
      'skipped result on a previously unmounted thumbnail');
    await panel.inspect('document.querySelector("main").scrollTop = 0');
    await until(() => panel.inspect('!!document.querySelector(".saved")'), 'saved result after scrolling back');
    await checkThumbnailCorner(panel, '.saved', 'top right');
    await checkThumbnailCorner(panel, '.skipped', 'top right');
    assert.equal(
      await panel.inspect('document.querySelector(".skipped").closest(".tile").title'),
      'No high-resolution file',
    );
    assert.equal(await page.getAttribute('body', 'data-clicks'), '0');
    assert.equal(page.url(), feed);
    assert.deepEqual(f.hits, [66]);
    const savedFile = (await readdir(output)).find((name) => /^Fixture \d{15}\.png$/.test(name));
    assert.ok(savedFile);
    assert.deepEqual(await readFile(join(output, savedFile)), f.file);
    t.diagnostic(
      '100 Patreon images scanned, refreshed and processed with zero source-page clicks.',
    );

    // Retry a previously skipped image once the feed supplies the gallery image itself.
    const galleryUrl = f.url + 'file/67.jpg?token-hash=private&token-time=456';
    await page.evaluate((url) => {
      const image = document.querySelector('[data-media-id="m1"]');
      image.dataset.tag = 'gallery-image';
      image.removeAttribute('data-src');
      image.src = url;
    }, galleryUrl);
    await until(
      () => panel.inspect('document.querySelectorAll(".tile img")[1].src.includes("file/67.jpg")'),
      'updated gallery src',
    );
    await panel.click('#none');
    await panel.inspect('document.querySelectorAll(".tile")[1].click()');
    await panel.count(1, 100);
    await panel.click('#download');
    await until(() => f.active.has(67), 'signed gallery transfer');
    f.active.get(67)();
    await until(
      () =>
        panel.inspect(
          'document.querySelector("dialog[open] #cancel:enabled")?.textContent==="Done"',
        ),
      'enabled Done button',
    );
    assert.equal(
      await panel.inspect('document.querySelector("#statistics").textContent'),
      '1 file · 1 saved · 0 failed',
    );
    await panel.click('#cancel');
    assert.ok(await panel.inspect('!document.querySelector("dialog").open'));
    await until(
      () => panel.inspect('!!document.querySelectorAll(".tile")[1].querySelector(".saved")'),
      'Saved badge on retry',
    );
    const [galleryFile] = await worker.evaluate(
      (url) => chrome.downloads.search({ url }),
      galleryUrl,
    );
    assert.equal(galleryFile.state, 'complete');
    assert.deepEqual(await readFile(galleryFile.filename), f.file);
    // The console must not reveal even the path of a signed image.
    assert.deepEqual(await galleryDetails, {
      candidates: 1,
      previewOnly: false,
      width: 128,
      height: 128,
    });
    assert.ok(logs.some((line) => line.includes('patreon image 1 of 1 saved')));
    assert.ok(logs.every((line) => !line.includes('private') && !line.includes('file/67.jpg')));
    assert.equal(await page.getAttribute('body', 'data-clicks'), '0');

    await panel.click('#none');
    await panel.inspect('document.querySelectorAll(".tile")[2].click()');
    await panel.click('#download');
    await until(
      () =>
        panel.inspect(
          'document.querySelector("dialog[open] #cancel")?.textContent === "Done" && document.querySelector("#progress").value === 1',
        ),
      'skipped summary',
    );
    assert.equal(await panel.inspect('document.querySelector("#statistics").textContent'), '1 file · 0 saved · 0 failed');
    await panel.escape();
    assert.ok(await panel.inspect('!document.querySelector("dialog").open'));
    t.diagnostic(
      'Signed gallery file saved intact. Done and Escape close the summary.',
    );

    // The same tab and host use the generic adapter after leaving the Posts feed.
    f.reset();
    const cover = f.url + 'file/68.jpg?token-hash=private';
    await page.evaluate(({ base, cover }) => {
      history.pushState({}, '', '/cw/Fixture');
      document.body.innerHTML = `
        <nav><img class="avatar" alt="" src="${base}thumb/1.svg"></nav>
        <main><a href="${base}file/99.jpg" data-preview-only="true">
          <picture><source media="(min-width: 1px)" srcset="${cover}">
            <img alt="" aria-hidden="true" src="${base}file/69.jpg"></picture>
        </a></main>`;
    }, { base: f.url, cover });
    await selectFeed(panel, 2);
    await until(
      () =>
        panel.inspect(`document.querySelectorAll(".tile img")[1]?.src === ${JSON.stringify(cover)}`),
      'responsive cover on the creator homepage',
    );
    await panel.click('.tile');
    await rescan(panel);
    await panel.count(1, 2);
    await until(
      () => panel.inspect('document.querySelector("#download").matches(":enabled")'),
      'reconnected to the same page after refresh',
    );
    await panel.click('#download');
    await until(() => f.active.has(68), 'generic cover download');
    f.active.get(68)();
    await until(() => panel.inspect('!!document.querySelector(".saved")'), 'saved cover');
    assert.deepEqual(f.hits, [68]);
    const [download] = await worker.evaluate((url) => chrome.downloads.search({ url }), cover);
    assert.equal(download.state, 'complete');
    assert.ok(logs.some((line) => line.includes('generic image 1 of 1 ready')));
    assert.ok(logs.every((line) => !line.includes('private')));
    t.diagnostic('The creator homepage used the displayed image, including its original query string.');

    await until(() => panel.inspect('!document.querySelector("dialog").open'), 'cover dialog closed');
    const single = 'https://www.patreon.com/Fixture/posts/a-lake-123';
    let total = 3;
    await page.route(single, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<nav><img src="${f.url}thumb/41.svg"></nav>
          <div data-tag="post-card">
            ${Array.from({ length: total }, (_, i) =>
          `<img data-tag="gallery-image" src="${f.url}thumb/${i}.svg">`,
        ).join('')}
            <div data-testid="full-post-wrapper">
              <h1 data-tag="post-title">The lake</h1>
              <a href="/Fixture"><img src="${f.url}thumb/42.svg"></a>
            </div>
          </div>
          <article data-post-id="456"><h2>Other post</h2>
            <img data-tag="gallery-image" src="${f.url}thumb/43.svg">
          </article>`,
      }),
    );
    await page.goto(single);
    await panel.count(0, 3);
    assert.equal(await panel.inspect('document.querySelector(".title").textContent'), 'The lake');
    total = 4;
    await page.reload();
    await panel.count(0, 4);
    t.diagnostic('Single-post navigation and reload refreshed automatically, excluding unrelated images.');

    // X routes without a dedicated scanner still need per-post names. Use local files
    // so the browser download manager never has to contact an external image host.
    const list = 'https://x.com/i/lists/123';
    await page.route(list, (route) => route.fulfill({
      contentType: 'text/html',
      body: `<article><div data-testid="User-Name"><span>@Hilltops</span></div>
          <img data-src="${f.url}size/900x750.jpg"></article>
        <article><div data-testid="User-Name">@Lake_View</div>
          <img data-src="${f.url}size/901x750.jpg"></article>`,
    }));
    await page.goto(list);
    await selectFeed(panel, 2);
    await checkScrollSync(panel, null);
    await panel.click('#download');
    await until(() => panel.inspect('document.querySelectorAll(".saved").length === 2 && !document.querySelector("dialog[open]")'),
      'files from two X authors');
    const listFiles = (await readdir(output)).filter((name) => /^(Hilltops|Lake_View) /.test(name)).sort();
    assert.equal(listFiles.length, 2);
    assert.match(listFiles[0], /^Hilltops \d{15}\.svg$/);
    assert.match(listFiles[1], /^Lake_View \d{15}\.svg$/);
    assert.match(await readFile(join(output, listFiles[0]), 'utf8'), /width="900"/);
    assert.match(await readFile(join(output, listFiles[1]), 'utf8'), /width="901"/);
    t.diagnostic('Chrome saved files from two X authors under their own handles.');

    const grid = 'https://x.com/author/media?filter=photo';
    await context.route('https://pbs.twimg.com/**', (route) => {
      if (route.request().method() === 'HEAD') {
        const original = new URL(route.request().url()).searchParams.get('name') === 'orig';
        return route.fulfill({
          headers: {
            'access-control-allow-origin': '*', 'content-type': 'image/jpeg',
            'content-length': original ? '1572864' : '768',
          }
        });
      }
      return route.fulfill({ contentType: 'image/png', body: f.file });
    });
    // The native panel has its own network target, separate from the page above.
    const previews = [];
    const interceptPreview = ({ method, params }) => {
      if (method !== 'Fetch.requestPaused') {
        return;
      }
      const url = new URL(params.request.url);
      const size = url.searchParams.get('name');
      previews.push(size);
      const missing = url.pathname === '/media/other' && size === 'medium';
      void panel.send('Fetch.fulfillRequest', {
        requestId: params.requestId,
        responseCode: missing ? 404 : 200,
        responseHeaders: [{ name: 'Content-Type', value: 'image/png' }],
        body: missing ? '' : f.file.toString('base64'),
      });
    };
    const previewRequests = { patterns: [{ urlPattern: 'https://pbs.twimg.com/*' }] };
    let stopPreviews = panel.listen(interceptPreview);
    await panel.send('Fetch.enable', previewRequests);
    await checkXPostCarousel(panel, page);
    t.diagnostic('X kept carousel photos in order and isolated posts opened from the same feed.');
    await checkXPhotosGrid(panel, page);
    t.diagnostic('X expanded every multi-photo tile in the initial and appended rows without opening any posts.');
    await checkFeedScroll(panel, page);
    t.diagnostic('Open on X kept scrolling in sync in both directions without moving the photo dialog.');
    assert.equal((await resolveFirstImage()).author, 'TrailPhotos', 'timeline resolution carries the post handle');

    const sourceTop = () => page.evaluate(() => document.scrollingElement.scrollTop);
    const beforeClose = await sourceTop();
    await panel.click('#close');
    await until(async () => !(await panels()).length, 'Twitter panel closed');
    stopPreviews();
    assert.equal(await sourceTop(), beforeClose, 'closing the panel leaves Twitter in place');
    await page.locator('article img').nth(29).evaluate((image) => image.scrollIntoView({ block: 'center' }));
    const beforeOpen = await sourceTop();
    assert.notEqual(beforeOpen, beforeClose);
    panel = await open();
    stopPreviews = panel.listen(interceptPreview);
    await panel.send('Fetch.enable', previewRequests);
    await panel.count(1, 49);
    await checkScrollSync(panel, true);
    await waitForCenteredPhoto(panel, 29);
    await panel.size(580, 700);
    await waitForCenteredPhoto(panel, 29);
    assert.equal(await sourceTop(), beforeOpen, 'reopening follows the current post without moving Twitter');
    t.diagnostic('Closing, reopening and resizing the panel kept Twitter at the same scroll position.');

    await checkDenseMediaScroll(panel, page);
    for (const width of [280, 311, 318, 381, 431, 320]) {
      await panel.size(width);
      assert.ok(await galleryControlsFit(), 'scroll sync fits in Batch Mode at ' + width + ' px');
    }
    t.diagnostic('Twitter and the gallery followed each other in both directions at 160, 128, 96 and 64 px.');
    previews.length = 0;
    await page.route(grid, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<main><div data-testid="cellInnerDiv">
          <li><a href="/author/status/501/photo/1">
            <img src="https://pbs.twimg.com/media/first?format=jpg&amp;name=240x240">
            <svg aria-hidden="true"></svg>
          </a></li>
          <li><a href="/author/status/502/photo/1">
            <img src="https://pbs.twimg.com/media/other?format=jpg&amp;name=240x240">
            <svg aria-hidden="true"></svg>
          </a></li>
        </div></main>`,
      }),
    );
    await page.goto(grid);
    await selectFeed(panel, 2);
    assert.equal(await panel.inspect('document.querySelectorAll(".post").length'), 0);
    assert.deepEqual(
      await panel.inspect('Array.from(document.querySelectorAll(".tiles .tile"), tile => tile.ariaLabel)'),
      ['Image 1', 'Image 2'],
    );
    await panel.toggleOptions('#auto-select');
    await panel.click('.tile');
    await panel.count(1, 2);
    // Only the page world can see these properties. No DOM mutation triggers a scan.
    await page.evaluate(() => {
      document.body.dataset.clicks = '0';
      document.addEventListener('click', () => {
        document.body.dataset.clicks = String(Number(document.body.dataset.clicks) + 1);
      });
      const media = (name, type = 'photo') => ({
        type,
        media_url_https: 'https://pbs.twimg.com/media/' + name,
      });
      document.querySelectorAll('a').forEach((link, i) => {
        const tweet = {
          rest_id: String(501 + i),
          legacy: {
            favorited: true,
            created_at: '2026-04-02T12:00:00Z',
            extended_entities: {
              media: [
                media('first.jpg'), media('video.jpg', 'video'), media('second.png'),
                media('third.jpg'), media('third.jpg'),
                { type: 'photo', media_url_https: 'https://other.example.test/media/bad.jpg' },
              ]
            }
          },
        };
        link.__reactFiber$fixture = { return: { memoizedProps: { tweet } } };
      });
    });
    await rescan(panel);
    await panel.count(3, 4);
    await until(async () => await panel.summary() === '3 selected · 1 saved · 0 failed',
      'the expanded X photo matches the saved original while preserving the selection');
    assert.deepEqual(await panel.inspect(`Array.from(document.querySelectorAll('.tile:has(.saved) img'),
      image => new URL(image.src).pathname)`), ['/media/second']);
    await checkSavedBadge(panel, 8);
    assert.deepEqual(
      await panel.inspect('Array.from(document.images, image => new URL(image.src).pathname)'),
      ['/media/first', '/media/second', '/media/third', '/media/other'],
    );

    async function checkPreviews(expected) {
      await until(
        () => panel.inspect(`document.querySelector('#loading').hidden &&
          Array.from(document.images).every(image => image.complete && image.naturalWidth)`),
        'decoded X previews',
      );
      assert.deepEqual(
        await panel.inspect(`Array.from(document.images, image =>
          new URL(image.currentSrc).searchParams.get('name'))`),
        expected,
      );
    }

    await checkPreviews(['240x240', 'small', 'small', '240x240']);
    await checkFileSize(panel, '.tile:has(.saved)', '1.5 MB');
    for (const size of [128, 96, 64]) {
      await panel.click('#smaller');
      const point = await center(panel, '.tile:has(.saved)');
      await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      assert.ok(await panel.inspect(`(() => {
        const tile = document.querySelector('.tile:has(.saved)');
        const status = tile.querySelector('.saved');
        const heart = tile.querySelector('.liked').getBoundingClientRect();
        const button = tile.nextElementSibling;
        const arrow = button.getBoundingClientRect();
        const hit = document.elementFromPoint(arrow.left - 2, arrow.top + arrow.height / 2);
        return tile.offsetWidth === ${size} && status.ariaLabel === 'Saved' &&
          status.querySelector('svg').checkVisibility() && heart.right < arrow.left &&
          arrow.width === heart.width && arrow.height === heart.height && hit.closest('button') === button &&
          tile.querySelector('.metadata').getBoundingClientRect().right < status.getBoundingClientRect().left;
      })()`), 'compact X thumbnails keep four corners separate and the arrow easy to click at ' + size + ' px');
    }
    await resetZoom(panel);
    await panel.size(800);
    for (let i = 0; i < 4; i++) {
      await panel.click('#larger');
    }
    await checkPreviews(['small', 'small', 'small', 'small']);
    await checkSavedBadge(panel, 12);
    await checkThumbnailCorner(panel, '.open-photo', 'bottom right', 12);
    await panel.size(810, 900, 2);
    for (let i = 0; i < 4; i++) {
      await panel.click('#larger');
    }
    await checkPreviews(['medium', 'medium', 'medium', '240x240']);
    await checkSavedBadge(panel, 16);
    await checkFileSize(panel, '.tile:has(.saved)', '1.5 MB', 16);
    await checkThumbnailCorner(panel, '.open-photo', 'bottom right', 16);
    await panel.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await checkThumbnailCorner(panel, '.liked', 'bottom left', 16);
    assert.ok(await panel.inspect(`(() => {
      const tile = document.querySelector('.tile:has(.saved)');
      const meta = tile.querySelector('.metadata');
      const heart = tile.querySelector('.liked');
      const heartStyle = getComputedStyle(heart);
      const savedIcon = tile.querySelector('.saved svg');
      const menuIcon = document.querySelector('#options svg').getBoundingClientRect();
      return document.querySelectorAll('.liked').length === 3 &&
        document.querySelectorAll('.post-date').length === 3 &&
        meta.querySelector('time').dateTime === '2026-04-02T12:00:00.000Z' &&
        meta.textContent.endsWith(' · 1.5 MB') &&
        getComputedStyle(tile.querySelector('.saved')).fontSize === getComputedStyle(meta).fontSize &&
        heartStyle.pointerEvents === 'none' && heartStyle.stroke === 'rgb(0, 0, 0)' &&
        heartStyle.filter !== 'none' && heartStyle.filter === getComputedStyle(savedIcon).filter &&
        heart.checkVisibility() && heartStyle.fill === 'rgb(249, 24, 128)' &&
        heart.getBoundingClientRect().width === menuIcon.width &&
        savedIcon.getBoundingClientRect().width <= menuIcon.width &&
        tile.nextElementSibling.getBoundingClientRect().width === heart.getBoundingClientRect().width &&
        getComputedStyle(tile.nextElementSibling).opacity === '0';
    })()`), 'only matching photos show a read-only pink heart with a black outline, post date and size');
    t.diagnostic('Large tiles kept the heart and Open on X the same size as the toolbar icons.');
    assert.ok(await panel.inspect(`!document.images[3].srcset &&
      document.images[3].currentSrc === document.images[3].src`));
    assert.deepEqual(new Set(previews), new Set(['240x240', 'small', 'medium']));
    await panel.count(3, 4);
    const original = await resolveFirstImage();
    assert.equal(original.kind, 'ready');
    assert.equal(original.url, 'https://pbs.twimg.com/media/first?format=jpg&name=orig');
    for (let i = 0; i < 8; i++) {
      await panel.click('#smaller');
    }
    await panel.size(400);
    t.diagnostic('X previews followed tile size and display density, recovered from a 404 and kept the original download URL.');
    assert.equal(await page.getAttribute('body', 'data-clicks'), '0');
    assert.equal(page.url(), grid);
    t.diagnostic('The panel followed X automatically and refreshed multi-photo data without opening a post.');

    // X keeps the grid mounted and fills empty carousel slots as the user navigates.
    const slide = (name) =>
      `<div data-testid="swipe-to-dismiss"><img src="https://pbs.twimg.com/media/${name}?format=jpg&amp;name=large"></div>`;
    await page.evaluate((slides) => {
      history.pushState({}, '', '/author/status/502/photo/1');
      document.body.insertAdjacentHTML(
        'beforeend',
        `<div role="dialog"><div aria-roledescription="carousel"><ul role="list">
          ${slides.map((html) => `<li role="listitem">${html}</li>`).join('')}
        </ul></div></div>`,
      );
    }, [slide('other'), slide('revealed'), '', '']);
    await selectFeed(panel, 2);
    await checkScrollSync(panel, null);
    await panel.toggleOptions('#auto-select');
    await panel.click('.tile');
    await panel.count(1, 2);

    async function moveToPhoto(number, total) {
      await panel.inspect('window.oldTile = document.querySelector(".tile"); true');
      await page.evaluate((n) => history.replaceState({}, '', '/author/status/502/photo/' + n), number);
      await until(() => panel.inspect('!window.oldTile.isConnected'), 'viewer route change');
      await panel.count(total - 1, total);
    }

    await moveToPhoto(2, 2);
    for (const [index, name] of [[2, 'next'], [3, 'last']]) {
      await page.evaluate(({ index, html }) => {
        document.querySelectorAll('[role="listitem"]')[index].innerHTML = html;
      }, { index, html: slide(name) });
      await panel.count(index, index + 1);
      assert.equal(
        await panel.inspect('new URL(Array.from(document.images).at(-1).src).pathname'),
        '/media/' + name,
      );
      await moveToPhoto(index + 1, index + 1);
    }
    await moveToPhoto(3, 4);
    assert.deepEqual(
      await panel.inspect('Array.from(document.images, image => new URL(image.src).pathname)'),
      ['/media/other', '/media/revealed', '/media/next', '/media/last'],
    );
    assert.equal(await panel.inspect('document.querySelectorAll(".post").length'), 0);
    await page.evaluate(() => {
      history.back();
      document.querySelector('[role="dialog"]').remove();
    });
    await panel.count(6, 7);
    await checkScrollSync(panel, true);
    assert.equal(await page.getAttribute('body', 'data-clicks'), '0');
    assert.equal(page.url(), grid);
    t.diagnostic('Four X photos stayed in order across slide changes and returned to Media without duplicates.');

    // A new tile can render before its component receives the rest of the photos.
    // The badge is a sibling of the link, and attaching the data does not change the DOM.
    await page.evaluate(() => {
      document.querySelector('main').insertAdjacentHTML(
        'beforeend',
        `<li data-testid="mediaGridItem"><a href="/author/status/503/photo/1">
          <img src="https://pbs.twimg.com/media/lake?format=jpg&amp;name=240x240">
        </a><svg aria-hidden="true"></svg></li>`,
      );
    });
    await panel.count(7, 8);
    await panel.click('.tile[data-key*="503"]');
    await panel.count(6, 8);
    await page.evaluate(() => {
      const link = document.querySelector('a[href*="/503/"]');
      const media = ['lake.jpg', 'sky.png'].map((name) => ({
        type: 'photo',
        media_url_https: 'https://pbs.twimg.com/media/' + name,
      }));
      const result = { rest_id: '503', legacy: { extended_entities: { media } } };
      link.__reactFiber$fixture = {
        return: { memoizedProps: { itemContent: { tweet_results: { result } } } },
      };
    });
    await panel.count(7, 9);
    assert.deepEqual(
      await panel.inspect('Array.from(document.images, image => new URL(image.src).pathname).slice(-2)'),
      ['/media/lake', '/media/sky'],
    );
    assert.equal(await page.getAttribute('body', 'data-clicks'), '0');
    assert.equal(page.url(), grid);
    t.diagnostic('The second X photo appeared automatically with the first still deselected.');
    await panel.click('#scroll-sync');
    await checkPhotoViewer(panel, page, grid);
    t.diagnostic('Open on X followed the carousel and returned to the same selection and scroll position.');
    await panel.send('Fetch.disable');
    stopPreviews();

    await panel.click('#scroll-sync');
    await checkScrollSync(panel, true);
    await wheel(panel, 100, ctrl);
    await until(() => panel.inspect('document.querySelector(".tile").offsetWidth === 128'), 'smaller previews');
    assert.equal(await defaultsForNewTabs(), false, 'changes stay local while settings sync is off');
    await toggleSettingsSync(panel, true);
    assert.ok(await panel.inspect(`(() => {
      const scrollSync = getComputedStyle(document.querySelector('#scroll-sync'));
      const syncSettings = getComputedStyle(document.querySelector('#sync-settings'));
      return scrollSync.color === syncSettings.color && scrollSync.backgroundColor === syncSettings.backgroundColor;
    })()`), 'the active settings and scroll sync toggles match');

    // Host permissions alone must never open a panel or start scanning a second tab.
    const other = await context.newPage();
    const otherUrl = 'https://www.patreon.com/Other';
    await other.route(f.url + 'file/69.jpg', (route) =>
      route.fulfill({ contentType: 'image/png', body: f.file }),
    );
    await other.route(otherUrl, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<main><img data-src="${f.url}file/69.jpg"></main>`,
      }),
    );
    await other.goto(otherUrl);
    await other.bringToFront();
    const otherId = await activeTabId();
    assert.notEqual(otherId, tabId);
    const scanned = () =>
      worker.evaluate(async (tabId) => {
        const [check] = await chrome.scripting.executeScript({
          target: { tabId },
          func: () => Boolean(globalThis.snapScrapeInstalled),
        });
        return check.result;
      }, otherId);
    await until(() => panel.inspect('document.hidden'), 'panel hidden on an untouched tab');
    assert.equal((await panels()).length, 1);
    assert.equal(await scanned(), false);

    // A background reload must reconnect to the original source, even with another tab active.
    await page.reload();
    await selectFeed(panel, 2);
    assert.equal(await scanned(), false);
    const otherPanel = await open(other, otherId);
    await otherPanel.count(0, 1);
    await checkView(otherPanel, 128);
    await checkScrollSync(otherPanel, null);
    await checkSettingsSync(otherPanel, true);
    assert.ok(await otherPanel.inspect('document.querySelector("#advanced-mode").checked'));
    await toggleSettingsSync(otherPanel, false);
    await checkSettingsSync(panel, false);
    await otherPanel.toggleOptions('#advanced-mode');
    await resetZoom(otherPanel);
    const timeline = 'https://x.com/home';
    await other.route(timeline, (route) => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
    await other.goto(timeline);
    await until(() => otherPanel.inspect('document.querySelector("#scroll-sync").checkVisibility()'),
      'inherited scroll sync on a supported page');
    await checkScrollSync(otherPanel, true);
    await otherPanel.click('#scroll-sync');
    await other.goto(otherUrl);
    await otherPanel.count(0, 1);
    await checkView(otherPanel, 160);
    assert.ok(await otherPanel.inspect('!document.querySelector("#advanced-mode").checked'));
    await otherPanel.inspect(`(() => {
      const tile = document.querySelector('.tile');
      tile.click();
      tile.click();
    })()`);
    await otherPanel.count(1, 1);
    await until(() => f.active.has(69), 'new tab downloads its first selection on demand');
    await checkPinnedProgress(otherPanel, 'Downloading images');
    await checkDownloadingBadge(otherPanel);
    await clickTile(otherPanel, 0);
    await otherPanel.count(1, 1);
    for (let i = 0; i < 3; i++) {
      await otherPanel.click('#smaller');
    }
    await checkDownloadingBadge(otherPanel, true);
    await otherPanel.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await checkDownloadingBadge(otherPanel, true);
    await otherPanel.send('Emulation.setEmulatedMedia', { features: [] });
    await resetZoom(otherPanel);
    await checkPinnedProgress(otherPanel, 'Downloading images');
    assert.ok(await otherPanel.inspect('!document.querySelector("dialog[open]")'));
    await otherPanel.toggleOptions('#ignore-small');
    await otherPanel.count(0, 0);
    f.active.get(69)();
    await until(() => otherPanel.inspect('chrome.runtime.sendMessage({type:"progress"}).then(p => p === null)'),
      'download completed while hidden by the size filter');
    await otherPanel.toggleOptions('#ignore-small');
    await until(async () => await otherPanel.summary() === '0 selected · 1 saved · 0 failed', 'default download');
    await otherPanel.count(0, 1);
    assert.equal(await otherPanel.inspect('document.querySelector(".tile:has(.saved)").ariaPressed'), 'false');
    await otherPanel.inspect('window.beforeReload = document.querySelector(".tile"); true');
    await other.reload();
    await until(() => otherPanel.inspect('!window.beforeReload.isConnected && !!document.querySelector(".tile:enabled .saved")'),
      'the saved badge returns on a fresh gallery before another click');
    await checkSavedBadge(otherPanel, 8);
    await otherPanel.count(0, 1);
    assert.equal(f.active.size, 0);
    for (const action of ['Cancel', 'Escape']) {
      await otherPanel.click('.tile');
      await duplicatePrompt(otherPanel, false);
      assert.ok(await otherPanel.inspect('!!document.querySelector(".tile .saved") && !document.querySelector(".downloading")'));
      assert.ok(await panel.inspect('!document.querySelector("#confirm-duplicates").open'));
      assert.equal(f.active.size, 0);
      if (action === 'Cancel') {
        await otherPanel.click('#skip-duplicates');
      } else {
        await otherPanel.escape();
      }
      await until(() => otherPanel.inspect('chrome.runtime.sendMessage({type:"progress"}).then(p => p === null)'),
        'declined on-demand download');
      await otherPanel.count(0, 1);
      assert.equal(await otherPanel.summary(), '0 selected · 1 saved · 0 failed');
      assert.ok(await otherPanel.inspect('!!document.querySelector(".tile:enabled .saved")'));
      assert.equal(await otherPanel.inspect('document.querySelector(".tile:has(.saved)").ariaPressed'), 'false');
      assert.equal(f.active.size, 0);
    }
    await otherPanel.toggleOptions('#advanced-mode');
    await selectFeed(otherPanel, 1);
    t.diagnostic('A new tab started empty, downloaded on click, and opened Batch Mode with no manual selections.');
    assert.equal((await panels()).length, 2);
    assert.equal(await panel.inspect(`new Promise(resolve => {
      const port = chrome.tabs.connect(${otherId}, {name:'gallery', frameId:0});
      port.onMessage.addListener(() => resolve('received another tab’s gallery'));
      port.onDisconnect.addListener(() => resolve('disconnected'));
    })`), 'disconnected');

    assert.deepEqual(await options(panel), withSmallImages);
    assert.deepEqual(await options(otherPanel), withSmallImages);
    await toggleSettingsSync(otherPanel, true);
    await checkSettingsSync(panel, true);
    await otherPanel.toggleOptions('#sequential', '#bottom-up', '#ignore-gifs', '#handle-folder');
    await otherPanel.toggleOptions('#auto-select');
    await until(async () => (await defaultsForNewTabs())['auto-select'], 'automatic selection preference');

    // Check both live broadcasts and the initial progress request of a reopened panel.
    await otherPanel.click('#download');
    await downloadAgain(otherPanel);
    await until(
      async () => f.active.has(69) || (await otherPanel.inspect('!!document.querySelector(".failed")')),
      'second tab transfer',
    );
    assert.ok(f.active.has(69), logs.at(-1));
    assert.ok(await otherPanel.inspect('document.querySelector("dialog").open'));
    await page.bringToFront();
    await until(() => panel.inspect('!document.hidden && !document.querySelector("#download").disabled'), 'independent download available');
    assert.ok(await panel.inspect('!document.querySelector("dialog").open'));
    await checkView(panel, 128);
    await worker.evaluate((tabId) => chrome.sidePanel.close({ tabId }), tabId);
    await until(async () => (await panels()).length === 1, 'first panel closed');
    panel = await open();
    await panel.count(2, 2);
    await checkView(panel, 128);
    await checkScrollSync(panel, true);
    await checkSettingsSync(panel, true);
    await resetZoom(panel);
    await panel.click('#scroll-sync');
    t.diagnostic('New panels inherited zoom and scroll sync. Reopening restored the tab’s own view.');
    assert.deepEqual(await options(panel), withSmallImages);
    assert.deepEqual(await options(otherPanel), [true, true, true, false, false, true]);
    assert.ok(await panel.inspect('!document.querySelector("#download").disabled'));
    assert.ok(await panel.inspect('!document.querySelector("dialog").open'));
    const progress = (panel) => panel.inspect('chrome.runtime.sendMessage({type:"progress"})');
    assert.equal(await progress(panel), null);
    const secondBatch = await progress(otherPanel);
    assert.equal(secondBatch.tabId, otherId);
    assert.equal(secondBatch.total, 1);

    // Even a panel that knows the other tab's batch ID cannot act as its worker.
    await otherPanel.inspect('window.originalTile = document.querySelector(".tile"); true');
    const forged = { ...secondBatch, done: true, failed: 1 };
    await panel.inspect(`chrome.runtime.sendMessage({ type:"status", tabId:${otherId}, progress:${JSON.stringify(forged)} })`);
    await panel.inspect(`chrome.runtime.sendMessage({ type:"attach", tabId:${otherId} })`);
    await otherPanel.inspect(`chrome.runtime.sendMessage({ type:"cancel", tabId:${tabId}, id:"${secondBatch.id}" })`);
    assert.deepEqual(await progress(otherPanel), secondBatch);
    assert.ok(await otherPanel.inspect('window.originalTile.isConnected && document.querySelector("dialog").open'));
    assert.equal(await otherPanel.inspect('document.querySelector("#progress-title").textContent'), 'Downloading');

    const firstUrl = 'https://www.patreon.com/First';
    await page.route(firstUrl, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<main><img data-src="${f.url}file/70.jpg"><img data-src="${f.url}file/71.jpg"></main>`,
      }),
    );
    await page.goto(firstUrl);
    await until(() => panel.inspect('document.querySelector(".tile img")?.src.endsWith("file/70.jpg")'), 'first tab fixture');
    await selectFeed(panel, 2);
    await panel.click('#download');
    await until(() => f.active.has(70) && f.active.has(71), 'first tab parallel transfers');
    assert.ok(f.active.has(69));
    const firstBatch = await progress(panel);
    assert.equal(firstBatch.tabId, tabId);
    assert.equal(firstBatch.total, 2);
    assert.notEqual(firstBatch.id, secondBatch.id);
    assert.equal(await otherPanel.inspect('document.querySelector("#progress").max'), 1);
    await until(async () => await worker.evaluate(async () =>
      (await chrome.downloads.search({ state: 'in_progress' })).filter(file => file.filename.endsWith('.png')).length === 3,
    ), 'three named transfers across two queues');

    // A delayed filename event can wake the worker before the next polling interval.
    let stopped = false;
    await lifecycle.send('ServiceWorker.disable');
    await lifecycle.send('ServiceWorker.enable');
    lifecycle.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      if (versions.some((entry) => entry.versionId === running.versionId && entry.runningStatus === 'stopped')) {
        stopped = true;
      }
    });
    await lifecycle.send('ServiceWorker.stopWorker', { versionId: running.versionId });
    await until(() => stopped, 'worker stopped with two batches');
    assert.deepEqual(await progress(otherPanel), secondBatch);
    assert.deepEqual(await progress(panel), firstBatch);
    await until(() => version.runningStatus === 'running', 'both queues restored');
    worker = context.serviceWorkers().find((entry) => entry.url() === worker.url());
    await panel.inspect(`chrome.runtime.sendMessage({type:"cancel", id:"${secondBatch.id}"})`);
    assert.deepEqual(await progress(otherPanel), secondBatch);
    await panel.click('#cancel');
    await until(() => f.active.size === 1 && f.active.has(69), 'only the first tab cancelled');
    assert.equal(await progress(panel), null);
    assert.deepEqual(await progress(otherPanel), secondBatch);
    assert.ok(await otherPanel.inspect('document.querySelector("dialog").open'));
    assert.ok(f.active.has(69));
    f.active.get(69)();
    await until(() => panel.inspect('!document.querySelector("dialog").open && !document.querySelector("#download").disabled'), 'first tab available after cancellation');
    assert.equal(await panel.inspect('document.querySelector("#statistics").textContent'), '2 files · 0 saved · 0 failed');
    await other.bringToFront();
    await until(() => otherPanel.inspect('!document.querySelector("dialog").open && !!document.querySelector(".saved")'), 'second tab delivered the file');
    assert.equal(await otherPanel.inspect('document.querySelector("#statistics").textContent'), '1 file · 1 saved · 0 failed');
    t.diagnostic('Two independent batches survived worker restart. Cancelling one left the other running.');

    await otherPanel.click('#none');
    await page.bringToFront();
    await until(() => panel.inspect('!document.hidden'), 'original panel visible');
    await panel.count(2, 2);
    await other.bringToFront();
    await until(() => otherPanel.inspect('!document.hidden'), 'second panel visible');
    await otherPanel.count(0, 1);

    await otherPanel.click('#close');
    await until(async () => (await panels()).length === 1, 'only the second panel closed');
    await other.reload();
    await page.bringToFront();
    await until(() => panel.inspect('!document.hidden'), 'original panel still open');
    await other.bringToFront();
    await until(() => panel.inspect('document.hidden'), 'original panel hidden again');
    assert.equal((await panels()).length, 1);
    assert.equal(await scanned(), false);
    const reopened = await open(other, otherId);
    await selectFeed(reopened, 1);
    assert.deepEqual(await options(reopened), [false, true, true, false, false, true]);
    await reopened.click('#download');
    await downloadAgain(reopened);
    await until(() => f.active.has(69), 'transfer before closing the source tab');
    await other.close();
    await until(() => f.active.size === 0, 'tab close stopped its transfer');
    await until(async () => worker.evaluate(async (id) =>
        !(await chrome.storage.session.getKeys()).some((key) =>
          key === 'options:' + id || key === 'queue:' + id || key.startsWith('queue:' + id + ':')),
      otherId), 'removed tab settings and order');
    await panel.count(2, 2);
    assert.deepEqual(await options(panel), withSmallImages);
    t.diagnostic('Opening, switching, reloading and closing kept both panels on their own tabs.');

    f.reset();
    const twin = await context.newPage();
    const sameUrl = 'https://www.patreon.com/Identical';
    const markup = [100, 114].map((from) => {
      const images = Array.from({ length: 14 }, (_, index) => {
        const n = from + index;
        return `<img data-media-id="${n}" data-src="${f.urls[n % 3]}file/${n}.jpg">`;
      });
      return `<article><h2>Group ${from}</h2>${images.join('')}</article>`;
    }).join('');
    for (const source of [page, twin]) {
      await source.route(sameUrl, (route) => route.fulfill({ contentType: 'text/html', body: markup }));
      for (const base of f.urls) {
        await source.route(base + 'file/**', (route) =>
          route.fulfill({ contentType: 'image/png', body: f.file }),
        );
      }
    }
    await twin.goto(sameUrl);
    await twin.bringToFront();
    const twinId = await activeTabId();
    let twinPanel = await open(twin, twinId);
    await twinPanel.size(400);
    await twinPanel.count(0, 28);
    await checkSettingsSync(twinPanel, true);
    assert.ok(await twinPanel.inspect(`document.querySelector('#advanced-mode').checked &&
      document.querySelector('#scroll-sync').ariaPressed === 'false'`), 'saved Batch Mode and disabled sync');
    assert.deepEqual(await options(twinPanel), [true, true, true, false, false, true]);
    await twinPanel.toggleOptions('#sequential');
    await selectFeed(twinPanel, 28);
    const stale = await twinPanel.inspect(`(async () => {
      const [{ documentId }] = await chrome.scripting.executeScript({ target: { tabId: ${twinId} }, func: () => true });
      const port = chrome.tabs.connect(${twinId}, { name: 'gallery', documentId });
      const feed = await new Promise(resolve => port.onMessage.addListener(resolve));
      port.disconnect();
      return {
        type: 'begin', target: { tabId: ${twinId}, documentId, source: feed.source },
        keys: [feed.groups[0].images[0].key], mode: 'sequential', options: {}
      };
    })()`);
    const begin = (current, request) => current.inspect(`chrome.runtime.sendMessage(${JSON.stringify(request)}).then(Boolean)`);
    assert.equal(await begin(panel, stale), false);
    assert.equal(await begin(twinPanel, {
      ...stale, target: {
        ...stale.target, source: { ...stale.target.source, session: 'another-session' },
      }
    }), false);
    assert.deepEqual(await options(twinPanel), [true, false, true, false, false, true]);
    await twinPanel.toggleOptions('#bottom-up');
    await twinPanel.click('.post input');
    const scrollTop = (panel) => panel.inspect('document.querySelector("#viewport").scrollTop');
    await until(() => twinPanel.inspect('document.querySelector(".tiles")?.children.length > 1'), 'second gallery layout');
    await twinPanel.inspect('document.querySelector("#viewport").scrollTop=320');
    await until(async () => await scrollTop(twinPanel) === 320, 'second gallery scroll');
    await page.goto(sameUrl);
    await page.bringToFront();
    await panel.count(0, 28);
    await panel.click('.post input');
    for (let i = 0; i < 3; i++) {
      await twin.bringToFront();
      await until(() => twinPanel.inspect('!document.hidden'), 'second identical URL');
      await twinPanel.count(14, 28);
      assert.equal(await scrollTop(twinPanel), 320);
      assert.ok(await twinPanel.inspect('document.querySelector("#auto-select").checked'));
      await page.bringToFront();
      await until(() => panel.inspect('!document.hidden'), 'first identical URL');
      await panel.count(14, 28);
      assert.equal(await scrollTop(panel), 0);
      assert.ok(await panel.inspect('!document.querySelector("#auto-select").checked'));
    }
    await panel.click('#download');
    await until(() => f.active.size === 12, 'full pool in the first tab');
    await twin.bringToFront();
    await twinPanel.click('#download');
    await until(() => twinPanel.inspect('document.querySelector("dialog").open'), 'waiting batch');
    assert.equal((await progress(twinPanel)).active, 0);
    assert.equal(f.hits.length, 12);
    await worker.evaluate((tabId) => chrome.sidePanel.close({ tabId }), twinId);
    await until(async () => (await panels()).length === 1, 'closed waiting panel');
    twinPanel = await open(twin, twinId);
    await twinPanel.size(400);
    await twinPanel.count(14, 28);
    await until(() => twinPanel.inspect('document.querySelector("dialog").open'), 'reopened waiting batch');
    await until(async () => await scrollTop(twinPanel) === 320, 'reopened scroll position');
    f.active.get(100)();
    await until(() => f.active.has(114), 'next available slot awarded to the waiting tab');
    assert.equal(f.hits.length, 13);
    assert.equal(f.peak(), 12);
    await panel.click('#cancel');
    await until(() => f.active.size === 12 && [...f.active.keys()].every((id) => id >= 114), 'second tab filled the pool');
    assert.equal(f.peak(), 12);
    await twinPanel.click('#cancel');
    await until(() => !f.active.size, 'pool drained');
    for (const current of [panel, twinPanel]) {
      await until(() => current.inspect('!document.querySelector("dialog").open'), 'batch closed');
      await current.inspect('document.querySelector("#viewport").scrollTop=0');
    }
    await until(() => panel.inspect('!!document.querySelector(".saved")'), 'first tab result');
    assert.ok(await twinPanel.inspect('!document.querySelector(".saved")'));
    t.diagnostic('Same-URL tabs retained different selections, results and scroll positions. Combined peak was 12.');

    // Request the very same image in both tabs with different folder preferences.
    f.reset();
    for (const current of [panel, twinPanel]) {
      await current.click('#none');
      await current.click('.tile');
      await current.click('#download');
      await downloadAgain(current);
    }
    await until(() => f.active.size === 2, 'two transfers of one URL');
    assert.deepEqual(f.hits, [100, 100]);
    const pair = await until(async () => {
      const active = await worker.evaluate(() => chrome.downloads.search({ state: 'in_progress' }));
      return active.length === 2 && active.every((file) => file.filename.endsWith('.png')) && active;
    }, 'both same-URL filenames');
    assert.notEqual(basename(pair[0].filename), basename(pair[1].filename));
    await panel.click('#cancel');
    await until(() => f.active.size === 1, 'only the folder transfer remains');
    for (const release of f.active.values()) release();
    await until(
      () => twinPanel.inspect('!!document.querySelector(".saved") && !document.querySelector("dialog").open'),
      'second tab result and manual download summary closing',
    );
    const [completed] = await worker.evaluate(() => chrome.downloads.search({
      state: 'complete',
      limit: 1,
      orderBy: ['-endTime']
    }));
    assert.equal(completed.url, pair[0].url);
    assert.equal(completed.filename, join(output, 'www.patreon.com', basename(completed.filename)));
    assert.ok(await panel.inspect('!document.querySelector(".saved")'));
    await twin.reload();
    await twinPanel.count(0, 28);
    assert.equal(await begin(twinPanel, stale), false);
    assert.equal(await scrollTop(twinPanel), 0);
    await until(async () => await twinPanel.summary() === '0 selected · 1 saved · 0 failed',
      'restore the completed file after reload and leave cancelled files unmarked');
    assert.ok(await twinPanel.inspect('!!document.querySelector(".tile").querySelector(".saved")'));
    await checkSavedBadge(twinPanel, 8);
    await panel.count(1, 28);
    t.diagnostic('Identical image URLs received unique names. Only the uncancelled tab saved a file.');

    f.reset();
    await twinPanel.toggleOptions('#advanced-mode');
    await twinPanel.count(0, 28);
    assert.ok(await twinPanel.inspect('!document.querySelector("dialog[open]")'));
    assert.ok(await twinPanel.inspect('!document.querySelector("#download").checkVisibility()'));
    assert.ok(await countsHidden(twinPanel));
    assert.ok(await twinPanel.inspect('document.querySelector("#download").disabled'));
    assert.ok(await twinPanel.inspect('document.querySelector("#auto-select").disabled'));
    assert.equal(f.hits.length, 0);
    await dragTiles(twinPanel, 0, 1, 0, async () => {
      await until(() => twinPanel.inspect('document.querySelectorAll(".tile[aria-pressed=true]").length === 2'),
        'on-demand selection preview');
      await twinPanel.count(0, 28);
      assert.equal(f.hits.length, 0);
    });
    await twinPanel.count(2, 28);
    await duplicatePrompt(twinPanel, true);
    assert.equal((await progress(twinPanel)).active, 0);
    assert.deepEqual(f.hits, []);
    await twinPanel.click('#skip-duplicates');
    await until(() => f.active.has(101), 'new file starts only after the duplicate decision');
    await twinPanel.count(1, 28);
    assert.ok(await twinPanel.inspect('document.querySelector(".tile").ariaPressed === "false"'));
    await checkSavedBadge(twinPanel, 8);
    assert.deepEqual(f.hits, [101]);
    await twinPanel.click('.tile');
    await downloadAgain(twinPanel);
    await twinPanel.click('.tile');
    await twinPanel.count(2, 28);
    await until(() => f.active.size === 2, 'two on-demand transfers');
    assert.ok(await twinPanel.inspect('document.querySelector("#loading").checkVisibility()'));
    assert.deepEqual(f.hits.slice().sort(), [100, 101]);
    assert.ok(await twinPanel.inspect('!document.querySelector("dialog").open'));
    await twinPanel.toggleOptions('#advanced-mode');
    await twinPanel.count(2, 28);
    await rescan(twinPanel);
    await until(() => twinPanel.inspect('!document.querySelector("#none").disabled && document.querySelectorAll(".tile:disabled .downloading").length === 2'),
      'mode change and refresh keep both images locked');
    await twinPanel.click('#all');
    await twinPanel.count(28, 28);
    await twinPanel.click('#none');
    await twinPanel.count(2, 28);
    await twinPanel.click('.post input');
    await twinPanel.count(14, 28);
    await twinPanel.click('.post input');
    await twinPanel.count(2, 28);
    await dragTiles(twinPanel, 0, 1, ctrl);
    await twinPanel.count(2, 28);
    await dragTiles(twinPanel, 2, 3, 0);
    await twinPanel.count(4, 28);
    await twinPanel.toggleOptions('#advanced-mode');
    assert.ok(await twinPanel.inspect(`document.querySelector('#confirm-on-demand').open &&
      document.querySelector('#download-selected').disabled &&
      document.querySelector('#on-demand-message').textContent.includes('current downloads')`));
    await twinPanel.escape();
    await twinPanel.click('#none');
    await twinPanel.count(2, 28);
    assert.deepEqual(f.hits.slice().sort(), [100, 101]);
    t.diagnostic('Downloading thumbnails stayed selected through clicks, drags, mode changes and bulk actions.');
    assert.ok(await downloadOverGrid(twinPanel));
    assert.ok(await statusFits(twinPanel));
    assert.ok(await twinPanel.inspect('document.querySelector("#loading").checkVisibility()'));
    // Only the five unlocked thumbnails should change.
    await twinPanel.inspect('[...document.querySelectorAll(".tile")].slice(0, 7).forEach(tile => tile.click())');
    await twinPanel.count(7, 28);
    for (const release of f.active.values()) release();
    await until(() => twinPanel.inspect('document.querySelectorAll(".saved").length === 2'),
      'on-demand results after switching back to manual downloads');
    await twinPanel.count(5, 28);
    assert.equal(await twinPanel.summary(), '5 selected · 2 saved · 0 failed');
    assert.ok(await twinPanel.inspect('!document.querySelector(".tile[aria-pressed=true] .saved")'));
    await until(() => twinPanel.inspect('!document.querySelector("#download").disabled'),
      'manual downloads available again');
    await until(() => twinPanel.inspect('!document.querySelector("#loading").checkVisibility()'),
      'download bar hidden after the last transfer');
    assert.ok(await twinPanel.inspect('!document.querySelector("dialog").open'));

    f.reset();
    await twinPanel.toggleOptions('#auto-select', '#sequential');
    const manualOptions = await options(twinPanel);
    await twinPanel.toggleOptions('#advanced-mode');
    await twinPanel.count(5, 28);
    assert.ok(await twinPanel.inspect('document.querySelector("#confirm-on-demand").matches(":modal")'));
    assert.equal(await twinPanel.inspect('document.querySelector("#on-demand-message").textContent'),
      '5 images selected. Discard clears your selection without starting a download.');
    assert.deepEqual(await twinPanel.inspect(`Array.from(document.querySelectorAll('#confirm-on-demand button'),
      button => button.textContent)`), ['Download', 'Discard', 'Cancel']);
    assert.equal(await twinPanel.inspect('document.activeElement.id'), 'on-demand-title');
    await checkDialogLayout(twinPanel, '#confirm-on-demand');
    await twinPanel.screenshot('confirm-on-demand');
    for (const action of ['Cancel', 'Escape']) {
      if (action === 'Cancel') {
        await twinPanel.click('#confirm-on-demand [value=cancel]');
      } else {
        await twinPanel.toggleOptions('#advanced-mode');
        await twinPanel.escape();
      }
      await until(() => twinPanel.inspect('!document.querySelector("dialog[open]")'), action + ' dismissed confirmation');
      await twinPanel.count(5, 28);
      assert.ok(await twinPanel.inspect('!document.querySelector("#advanced-mode:not(:checked), #download:disabled")'));
      assert.deepEqual(await options(twinPanel), manualOptions);
      assert.equal(await progress(twinPanel), null);
      assert.deepEqual(f.hits, []);
    }

    await twinPanel.toggleOptions('#advanced-mode');
    await twinPanel.click('#download-selected');
    await until(() => f.active.has(102), 'first selected photo dispatched when leaving Batch Mode');
    assert.deepEqual(f.hits, [102], 'the batch keeps the sequential download setting');
    assert.equal((await progress(twinPanel)).total, 5);
    assert.ok(await twinPanel.inspect('!document.querySelector("#advanced-mode").checked'));
    await twinPanel.click('#cancel');
    await until(async () => !f.active.size && await twinPanel.inspect('!document.querySelector("dialog[open]")'),
      'cancelled batch after changing modes');
    await twinPanel.toggleOptions('#advanced-mode');
    await twinPanel.count(5, 28);
    assert.deepEqual(await options(twinPanel), manualOptions);
    assert.equal(await progress(twinPanel), null);
    f.reset();

    await twinPanel.toggleOptions('#advanced-mode');
    // Discard also clears an image selected while the confirmation is open.
    await twin.evaluate((url) => {
      document.querySelector('article').insertAdjacentHTML('beforeend', `<img data-src="${url}file/128.jpg">`);
    }, f.url);
    await twinPanel.count(6, 29);
    assert.deepEqual(f.hits, []);
    assert.ok(await twinPanel.inspect('document.querySelector("#on-demand-message").textContent.startsWith("6 images")'));
    await twinPanel.click('#confirm-on-demand [value=discard]');
    await twinPanel.count(0, 29);
    assert.ok(await twinPanel.inspect('!document.querySelector("#advanced-mode:checked, dialog[open]")'));
    assert.ok(await twinPanel.inspect('document.querySelector("#sequential").disabled'));
    assert.equal(await twinPanel.summary(), '0 selected · 2 saved · 0 failed');
    assert.equal(await progress(twinPanel), null);
    assert.deepEqual(f.hits, []);

    await twinPanel.toggleOptions('#advanced-mode');
    await rescan(twinPanel);
    await until(() => twinPanel.inspect('!document.querySelector("#all").disabled'), 'refreshed manual selection');
    await twinPanel.count(0, 29);
    assert.ok(await twinPanel.inspect('document.querySelector("#download").disabled'));
    assert.deepEqual(await options(twinPanel), manualOptions);
    assert.equal(await progress(twinPanel), null);
    assert.deepEqual(f.hits, []);
    t.diagnostic('Cancel and Escape preserved the selection. Discard cleared it without starting a download.');

    // A transfer can finish while the next on-demand selection is still being drawn.
    await twinPanel.toggleOptions('#advanced-mode');
    await clickTile(twinPanel, 2);
    await until(() => f.active.has(102), 'on-demand transfer before dragging');
    await dragTiles(twinPanel, 2, 3, 0, async () => {
      await until(async () => await twinPanel.summary() === '2 selected · 2 saved · 0 failed', 'overlapping drag');
      f.active.get(102)();
      await until(async () => await twinPanel.summary() === '1 selected · 3 saved · 0 failed', 'save during drag');
    });
    await until(() => f.active.has(103), 'new image from overlapping drag');
    assert.deepEqual(f.hits, [102, 103]);
    await twinPanel.toggleOptions('#advanced-mode');
    await twinPanel.count(1, 29);
    await twinPanel.toggleOptions('#advanced-mode');
    assert.ok(await twinPanel.inspect('!document.querySelector("#confirm-on-demand").open'));
    await twinPanel.count(1, 29);
    f.active.get(103)();
    await until(async () => await twinPanel.summary() === '0 selected · 4 saved · 0 failed', 'drag completed');
    assert.ok(await twinPanel.inspect('!document.querySelector("dialog[open], .tile[aria-pressed=true]")'));
    await twinPanel.toggleOptions('#advanced-mode');
    await twinPanel.count(0, 29);
    t.diagnostic('Saved images cleared during an overlapping drag without downloading a second copy.');

    f.reset();
    await twinPanel.inspect(`[0, 4, 5].forEach(index => document.querySelectorAll('.tile')[index].click())`);
    await twinPanel.count(3, 29);
    await twinPanel.toggleOptions('#advanced-mode');
    await twinPanel.click('#download-selected');
    await duplicatePrompt(twinPanel, true);
    assert.deepEqual(f.hits, []);
    await twinPanel.click('#skip-duplicates');
    await until(() => f.active.has(104), 'first new photo after skipping the duplicate');
    assert.deepEqual(f.hits, [104]);
    f.active.get(104)();
    await until(() => f.active.has(105), 'second photo follows the first');
    f.active.get(105)();
    await until(async () => await twinPanel.summary() === '0 selected · 6 saved · 0 failed' &&
        await twinPanel.inspect('!document.querySelector("dialog[open], #advanced-mode:checked")'),
      'selected photos saved and Batch Mode off');
    assert.deepEqual(f.hits, [104, 105]);
    await twinPanel.toggleOptions('#advanced-mode');
    await twinPanel.count(0, 29);
    t.diagnostic('Download respected duplicate checks and sequential order before returning to click-to-save.');

    // Relaunch the same profile so persistent preferences would be visible.
    await twinPanel.toggleOptions('#bottom-up', '#handle-folder');
    await twinPanel.click('#larger');
    await checkView(twinPanel, 192);
    await until(async () => (await defaultsForNewTabs()).zoom === 192, 'automatic settings update before restart');
    const defaults = await defaultsForNewTabs();
    const [, , bottomUp, ignoreSmall, ignoreGifs, handleFolder] = await options(twinPanel);
    assert.deepEqual([defaults['bottom-up'], defaults['ignore-small'], defaults['ignore-gifs'], defaults['handle-folder'], defaults.zoom],
      [bottomUp, ignoreSmall, ignoreGifs, handleFolder, 192]);
    assert.equal(ignoreSmall, false, 'the session had opted into small images before restart');
    assert.equal(ignoreGifs, false, 'the session had opted into GIFs before restart');
    assert.ok(Object.values(defaults).some(Boolean));
    assert.deepEqual(await persistentData(), { local: [], sync: [], databases: [] });
    assert.equal(await twinPanel.inspect('localStorage.length'), 0);
    assert.ok((await worker.evaluate(() => chrome.storage.session.getKeys())).some((key) => key.startsWith('clock:')));
    assert.ok((await worker.evaluate(() => chrome.storage.session.getKeys())).some((key) => key.startsWith('saved:')));

    // Also seed the three storage locations used by older builds.
    await twinPanel.inspect('localStorage.setItem("sequential", "true")');
    await worker.evaluate(async () => {
      await chrome.storage.local.set({
        'bottom-up': true, 'ignore-small': true, 'handle-folder': true,
        sequentialQueue: { keys: ['old'] }, 'sequentialQueue:123': { keys: ['old'] },
      });
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('snap-scrape');
        request.onupgradeneeded = () => request.result.createObjectStore('clocks').put(123, 'OldAuthor');
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
        request.onerror = () => reject(request.error);
      });
    });
    assert.equal((await persistentData()).local.length, 5);
    assert.equal((await persistentData()).databases[0].name, 'snap-scrape');
    await context.close();
    context = await launchBrowser(profile, output);
    worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    assert.equal(await worker.evaluate(() => chrome.runtime.id), id);
    assert.deepEqual(await worker.evaluate(() => chrome.storage.session.getKeys()), []);
    await until(async () => {
      const data = await persistentData();
      return !data.local.length && !data.databases.length;
    }, 'cleanup of legacy preferences, queue and clocks');
    const freshPage = context.pages()[0];
    await freshPage.goto(f.url);
    const freshId = await activeTabId();
    const freshCDP = await context.browser().newBrowserCDPSession();
    const freshPanel = await openPanel(freshCDP, id, freshPage, freshId);
    await until(() => freshPanel.inspect('document.querySelector("#message")?.innerText.includes("No images at least 500 px")'),
      'default filter hides the small images after a restart');
    assert.deepEqual(await options(freshPanel), defaultOptions);
    await checkSettingsSync(freshPanel, true);
    assert.equal(await defaultsForNewTabs(), undefined);
    assert.equal(await freshPanel.inspect('document.querySelector("#scroll-sync").ariaPressed'), 'true');
    await freshPanel.toggleOptions('#ignore-small');
    await freshPanel.count(0, 50);
    await checkView(freshPanel, 160);
    assert.equal(await freshPanel.inspect('document.querySelector("#advanced-mode").checked'), false);
    assert.equal(await freshPanel.inspect('localStorage.length'), 0);
    assert.deepEqual(await persistentData(), { local: [], sync: [], databases: [] });
    t.diagnostic('Restarting Chromium with the same profile cleared all Snap Scrape settings and filename timestamps.');

    await freshCDP.send('Browser.setDownloadBehavior', { behavior: 'default' });
    await freshPage.evaluate(() => {
      history.pushState({}, '', '/gif-filter');
      document.querySelector('main').innerHTML = `
        <article><h2>GIFs</h2>
          <img data-src="/gif/sample.GIF?v=2">
          <img data-src="/gif/photo?format=gif">
        </article>`;
    });
    await until(() => freshPanel.inspect('document.querySelector("#message").innerText.includes("Ignore GIFs")'),
      'GIF-only gallery explains the filter');
    await freshPanel.count(0, 0);
    await freshPanel.toggleOptions('#ignore-gifs');
    await freshPanel.count(0, 2);
    await freshPanel.click('.tile');
    await until(async () => await freshPanel.summary() === '0 selected · 1 saved · 0 failed', 'GIF allowed on click');
    await freshPanel.toggleOptions('#advanced-mode');
    await freshPanel.click('#all');
    await freshPanel.count(2, 2);
    await freshPanel.toggleOptions('#ignore-gifs');
    await freshPanel.count(0, 0);
    await freshPage.evaluate(() => {
      document.querySelector('article').insertAdjacentHTML('beforeend',
        '<img data-src="/gif/opaque"><img data-src="/size/600x600.jpg">');
    });
    await freshPanel.count(0, 2);
    await freshPanel.click('#all');
    await freshPanel.click('#download');
    await until(() => freshPanel.inspect('!!document.querySelector(".skipped") && !!document.querySelector(".saved")'),
      'Chrome identifies an extensionless GIF and the other image still saves');
    assert.match(await freshPanel.inspect('document.querySelector(".tile:has(.skipped)").title'), /Ignore GIFs/);
    await until(() => freshPanel.inspect('!document.querySelector("dialog[open]")'), 'GIF filter batch finished');
    await freshPanel.toggleOptions('#ignore-gifs');
    await freshPanel.count(3, 4);
    assert.equal((await readdir(output)).filter(name => name.endsWith('.gif')).length, 1);
    t.diagnostic('GIF filtering covered hidden selections, mixed downloads and extensionless files.');
  },
);
