// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://x.com/albums/media?filter=photo"}

import { expect, it, vi } from 'vitest';

it.each(['scan', 'retry'])('stops the stale grid observer when the extension reloads during a %s', async (phase) => {
  vi.resetModules();
  vi.useFakeTimers();
  const sendMessage = vi.fn<(message: unknown) => Promise<unknown[]>>(() => {
    throw new Error('Extension context invalidated.');
  });
  const runtime = {
    id: 'snap-scrape', sendMessage, onMessage: {
      addListener() {
      },
    }, onConnect: {
      addListener() {
      },
    },
  };
  vi.stubGlobal('chrome', { runtime });
  vi.stubGlobal('snapScrapeInstalled', false);
  const add = (id: number) => document.body.insertAdjacentHTML('beforeend',
    `<a href="/albums/status/${id}/photo/1"><img src="https://pbs.twimg.com/media/${id}?format=jpg&amp;name=120x120"></a>`);
  try {
    document.body.replaceChildren();
    await import('../src/content');
    window.dispatchEvent(new PopStateEvent('popstate'));
    if (phase === 'retry') {
      sendMessage.mockImplementationOnce(() => Promise.resolve([]));
    }
    add(101);
    await vi.advanceTimersByTimeAsync(150);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'gridPhotos', ids: ['101'] });
    if (phase === 'retry') {
      // The 600 ms retry fires before the next navigation poll.
      await vi.advanceTimersByTimeAsync(400);
      runtime.id = '';
    }
    await vi.advanceTimersByTimeAsync(800);
    add(102);
    history.replaceState({}, '', '/albums/media?filter=photo#' + phase);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
