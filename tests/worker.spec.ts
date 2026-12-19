import { expect, it, vi } from 'vitest';
import { fingerprint } from '../src/worker/batch';
import { openStores } from '../src/worker/store';
import { TabQueues } from '../src/worker/tabs';
import { sessionStorageMock } from './session';

it('suggests a filename exactly once on success, no match, failure and foreign downloads', async () => {
  const addListener = vi.fn();
  const ignored = { addListener: vi.fn() };
  vi.stubGlobal('chrome', {
    storage: { session: sessionStorageMock() },
    tabs: { onRemoved: ignored },
    action: { onClicked: ignored },
    runtime: { id: 'snap-scrape', onMessage: ignored, onInstalled: ignored },
    downloads: { onDeterminingFilename: { addListener }, onChanged: ignored, onErased: ignored },
  });
  try {
    const filename = vi.spyOn(TabQueues.prototype, 'filename')
      .mockResolvedValueOnce('Author/Handle 261216133003123.png')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Cannot name this download'));
    await import('../src/worker/index');
    expect(addListener).toHaveBeenCalledOnce();
    const listener = addListener.mock.calls[0][0];
    const item = { id: 37, url: 'https://photos.test/a.jpg', mime: 'image/png', byExtensionId: 'snap-scrape' };
    const saved = vi.fn();
    const missing = vi.fn();
    const failed = vi.fn();
    const other = vi.fn();
    expect(listener(item, saved)).toBe(true);
    expect(listener(item, missing)).toBe(true);
    expect(listener(item, failed)).toBe(true);
    expect(listener({ ...item, byExtensionId: 'other' }, other)).toBeUndefined();
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(filename).toHaveBeenCalledTimes(3);
    expect(saved).toHaveBeenCalledExactlyOnceWith({
      filename: 'Author/Handle 261216133003123.png', conflictAction: 'uniquify',
    });
    expect(missing).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(failed).toHaveBeenCalledExactlyOnceWith();
    expect(other).toHaveBeenCalledExactlyOnceWith();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('recovers identical unnamed starts by their assigned filenames, never by search order', async () => {
  vi.resetModules();
  const session = sessionStorageMock();
  const stores = openStores(session);
  const url = 'https://photos.test/shared.jpg';
  const stamp = await fingerprint(url);
  const source = { adapter: 'generic', handle: 'Author', url, feed: 'f', session: 's', revision: 'r' };
  for (const tabId of [5, 6]) {
    const store = stores.forTab(tabId);
    const batch = await store.create({ tabId, source, documentId: 'doc' + tabId }, ['shared'], 'parallel');
    Object.assign(batch.entries[0], {
      state: 'starting', stem: 'Author ' + tabId, fingerprint: stamp, attemptedAt: Date.now(),
    });
    await store.save(batch, batch.entries);
  }
  const files = [42, 41].map((id) => ({
    id, url, byExtensionId: 'snap-scrape', state: 'in_progress', filename: '', mime: 'image/jpeg',
  }));
  const search = vi.fn(async ({ id }) => structuredClone(files.filter((file) => !id || id === file.id)));
  const changed = vi.fn();
  const determining = vi.fn();
  const sendMessage = vi.fn(async () => true);
  const ignored = { addListener: vi.fn() };
  vi.stubGlobal('chrome', {
    storage: { session },
    tabs: { onRemoved: ignored, sendMessage },
    action: { onClicked: ignored },
    runtime: { id: 'snap-scrape', onMessage: ignored, onInstalled: ignored, sendMessage: async () => undefined },
    downloads: {
      search,
      onDeterminingFilename: { addListener: determining },
      onChanged: { addListener: changed },
      onErased: ignored,
    },
  });
  try {
    await import('../src/worker/index');
    await vi.waitFor(() => expect(search).toHaveBeenCalledWith({ id: 42 }));
    changed.mock.calls[0][0]({ id: 42, state: { current: 'in_progress' } });
    for (const file of files) {
      const suggest = vi.fn();
      expect(determining.mock.calls[0][0](file, suggest)).toBe(true);
      await vi.waitFor(() => expect(suggest).toHaveBeenCalledExactlyOnceWith(undefined));
      file.filename = '/Downloads/Author ' + (file.id === 42 ? 6 : 5) + '.jpg';
      changed.mock.calls[0][0]({ id: file.id, filename: { current: file.filename } });
    }
    await vi.waitFor(async () => {
      for (const tabId of [5, 6]) {
        expect((await stores.forTab(tabId).load())!.entries[0]).toMatchObject({
          state: 'transferring', downloadId: tabId === 5 ? 41 : 42,
        });
        expect(sendMessage).toHaveBeenCalledWith(
          tabId,
          expect.objectContaining({ type: 'result', session: 's', key: 'shared', result: 'downloading' }),
          { documentId: 'doc' + tabId },
        );
      }
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
