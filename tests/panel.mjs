import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

export const extension = resolve(process.env.SNAP_EXTENSION_PATH || 'dist');

export function launchBrowser(profile = '', downloadsPath, { headless = true, args = [] } = {}) {
  return chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless,
    downloadsPath,
    viewport: headless ? { width: 1400, height: 960 } : null,
    ignoreDefaultArgs: headless ? [] : ['--enable-automation'],
    args: [
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
      '--enable-unsafe-extension-debugging',
      ...args,
    ],
  });
}

export async function until(check, description, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) {
      return value;
    }
    await delay(60);
  }
  assert.fail('Timed out waiting for ' + description);
}

// Remember the first target for each page, before two tabs can share a URL.
const actionTargets = new WeakMap();

export async function openPanel(cdp, id, page, tabId) {
  if (!actionTargets.has(page)) {
    const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const target = targetInfos.find((info) => info.url === page.url());
    assert.ok(target, 'source tab for the extension action');
    actionTargets.set(page, target.targetId);
  }
  await cdp.send('Extensions.triggerAction', { id, targetId: actionTargets.get(page) });
  const panel = await connectPanel(cdp, `chrome-extension://${id}/panel.html?tabId=${tabId}`);
  await until(() => panel.inspect('!!document.querySelector("#rows")'), 'panel load');
  return panel;
}

// The native panel is a separate browser target. It is not a tab in Playwright.
async function connectPanel(cdp, url) {
  const { targetId } = await until(
    async () =>
      (await cdp.send('Target.getTargets')).targetInfos.find((info) => info.url === url),
    'native side panel',
  );
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId });
  let id = 0;

  function listen(callback) {
    const receive = (event) => {
      if (event.sessionId === sessionId) {
        callback(JSON.parse(event.message));
      }
    };
    cdp.on('Target.receivedMessageFromTarget', receive);
    return () => cdp.off('Target.receivedMessageFromTarget', receive);
  }

  function send(method, params) {
    const command = { id: ++id, method, params };
    return new Promise((resolve, reject) => {
      const stop = listen((message) => {
        if (message.id === command.id) {
          stop();
          if (message.error) {
            reject(new Error(message.error.message));
          } else {
            resolve(message.result);
          }
        }
      });
      cdp
        .send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify(command) })
        .catch((error) => {
          stop();
          reject(error);
        });
    });
  }

  async function inspect(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
    return result.value;
  }

  async function size(width, height = 900, deviceScaleFactor = 1) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile: false,
    });
    await delay(100);
  }

  const click = (selector) => inspect(`document.querySelector('${selector}').click()`);
  const summary = async () =>
    (await inspect('document.querySelector("#summary").textContent')).replace(/\s+/g, ' ').trim();

  async function toggleOptions(...selectors) {
    await click('#options');
    for (const selector of selectors) {
      await click(selector);
    }
    await click('#close-options');
  }

  async function escape() {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', {
        type,
        code: 'Escape',
        key: 'Escape',
        windowsVirtualKeyCode: 27,
      });
    }
  }

  const count = (selected, total) =>
    until(
      () => inspect(`!!document.querySelector('#rows[data-selected="${selected}"][data-total="${total}"]')`),
      `gallery with ${selected} selected and ${total} total`,
    );

  async function screenshot(name) {
    if (process.env.SNAP_SCREENSHOTS) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      await mkdir('tmp', { recursive: true });
      await writeFile('tmp/' + name + '.png', Buffer.from(data, 'base64'));
    }
  }

  return { inspect, click, count, summary, listen, send, size, screenshot, toggleOptions, escape };
}

export function center(panel, selector, index = 0) {
  return panel.inspect(`(() => {
    const { x, y, width, height } = [...document.querySelectorAll('${selector}')].at(${index}).getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
}

export const tileCenter = (panel, index) => center(panel, '.tile', index);

export async function clickAt(panel, selector, index = 0, modifiers = 0) {
  const point = await center(panel, selector, index);
  await mouse(panel, 'mousePressed', point, modifiers);
  await mouse(panel, 'mouseReleased', point, modifiers);
}

export function mouse(panel, type, point, modifiers = 0) {
  return panel.send('Input.dispatchMouseEvent', {
    type, ...point, modifiers, buttons: type === 'mouseReleased' ? 0 : 1, button: 'left', clickCount: 1,
  });
}
