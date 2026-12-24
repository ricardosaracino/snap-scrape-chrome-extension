import { expect, it, vi } from 'vitest';
import { type Progress, type Resolution, type ResultUpdate, type Target } from '../src/model';
import { type Batch, fingerprint, prefix } from '../src/worker/batch';
import { type Effects, Queue, type Transfer } from '../src/worker/queue';
import { openStores, type Store } from '../src/worker/store';
import { TabQueues } from '../src/worker/tabs';
import { sessionStorageMock } from './session';

const target: Target = {
  tabId: 5,
  documentId: 'document',
  source: {
    adapter: 'generic',
    handle: '@UserHandle',
    feed: 'feed',
    url: 'https://photos.test/',
    session: 'session',
    revision: 'revision',
  },
};
const ready = (key: string): Resolution => ({
  kind: 'ready',
  url: 'https://photos.test/' + key + '.jpg',
  width: 2160,
  height: 2688,
});
const wait = (fn: () => void) => vi.waitFor(fn, { interval: 5, timeout: 3000 });
const keysFor = (length: number) => Array.from({ length }, (_, i) => String(i));

function openStore(session = sessionStorageMock()) {
  return openStores(session).forTab(target.tabId);
}

// Exercise filename allocation through a real checkpoint in a separate tab.
async function nextStem(stores: ReturnType<typeof openStores>, handle: string, tabId = 99) {
  const store = stores.forTab(tabId);
  const batch = await store.create({ ...target, tabId, source: { ...target.source, handle } }, ['A'], 'sequential');
  const [entry] = batch.entries;
  entry.state = 'starting';
  const stem = await store.prepare(batch, entry);
  await store.remove();
  return stem;
}

async function answerDuplicates(queue: Queue, allow: boolean, selection = 0) {
  await wait(() => expect(queue.status()?.duplicate?.selection).toBe(selection));
  expect(await queue.decideDuplicates(queue.status()!.id, selection, allow)).toBe(true);
}

function harness(store: Store = openStore()) {
  const batches = new Map<number, Batch>();
  const batch = (tabId = target.tabId) => batches.get(tabId)!;
  const files = new Map<number, Transfer>();
  const starts: { key: string; name: string; id: number }[] = [];
  const outputs = new Map<string, ResultUpdate['result']>();
  const counts: Progress[] = [];
  let peak = 0;
  const effects: Effects = {
    resolve: async (_, entry) => ready(entry.key),
    abort: vi.fn((current) => {
      batches.set(current.target.tabId, current);
    }),
    async start(url, name) {
      const id = starts.length + 1;
      starts.push({ key: new URL(url).pathname.slice(1, -4), name, id });
      files.set(id, { id, state: 'in_progress', mime: 'image/jpeg' });
      peak = Math.max(
        peak,
        [...files.values()].filter((file) => file.state === 'in_progress').length,
      );
      return id;
    },
    search: async (id) => files.get(id),
    recover: async () => undefined,
    async cancel(id) {
      files.set(id, { id, state: 'interrupted', error: 'USER_CANCELED' });
    },
    report(current, entry, result) {
      batches.set(current.target.tabId, current);
      outputs.set(entry.key, result);
    },
    notify(progress) {
      counts.push(progress);
    },
  };
  const queue = new Queue(store, effects);

  async function finish(key: string, scheduler = queue) {
    const { id } = starts.find((entry) => entry.key === key)!;
    files.get(id)!.state = 'complete';
    await scheduler.changed(id);
  }

  return { store, queue, effects, files, outputs, starts, counts, batch, peak: () => peak, finish };
}

it('removes a closed tab without clearing other queues or settings', async () => {
  const session = sessionStorageMock();
  const stores = openStores(session);
  await session.set({ 'options:50': { sequential: true }, 'bottom-up': true });
  const first = stores.forTab(5);
  const batch = await first.create(target, ['A', 'B'], 'sequential');
  batch.entries[0].state = 'saved';
  await first.save(batch, [batch.entries[0]]);
  const other = await stores.forTab(50).create({ ...target, tabId: 50 }, ['C'], 'parallel');
  await first.remove();
  expect(await stores.tabIds()).toEqual([50]);
  expect(await openStores(session).forTab(50).load()).toEqual(other);
  expect(await session.getKeys()).toEqual(['options:50', 'bottom-up', 'queue:50']);
});

it('rejects an oversized queue before dispatch and accepts a smaller selection', async () => {
  const session = sessionStorageMock();
  const h = harness(openStore(session));
  vi.spyOn(session, 'set').mockRejectedValueOnce(new Error('Quota exceeded'));
  expect(await h.queue.begin(target, ['A', 'B'], 'sequential')).toBe(false);
  expect(h.starts).toEqual([]);
  expect(h.queue.status()).toBeNull();
  expect(await session.getKeys()).toEqual([]);
  expect(await h.queue.begin(target, ['C'], 'sequential')).toBe(true);
  await wait(() => expect(h.starts).toHaveLength(1));
  await h.finish('C');
  expect(await h.store.load()).toBeUndefined();
});

it('clears a stale checkpoint and releases active slots if session storage fills mid-batch', async () => {
  const session = sessionStorageMock();
  const h = harness(openStore(session));
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await h.queue.begin(target, keysFor(14), 'parallel');
  await wait(async () => {
    const active = (await h.store.load())!.entries.filter((entry) => entry.state === 'transferring');
    expect(active).toHaveLength(12);
  });
  const set = vi.spyOn(session, 'set').mockRejectedValue(new Error('Quota exceeded'));
  await h.finish('0');
  expect(warning).toHaveBeenCalledOnce();
  expect(h.counts.at(-1)).toMatchObject({ done: true, cancelling: true, saved: 1, active: 0 });
  expect([...h.files.values()].filter((file) => file.state === 'interrupted')).toHaveLength(11);
  expect(await openStore(session).load()).toBeUndefined();
  expect((await session.getKeys()).every((key) => key.startsWith('clock:'))).toBe(true);
  set.mockRestore();
  await h.queue.begin(target, keysFor(12), 'parallel');
  await answerDuplicates(h.queue, true);
  await wait(() => expect(h.starts).toHaveLength(24));
  await h.queue.cancel(h.queue.status()!.id);
});

it('remembers only fingerprints of saved URLs across tabs and worker restarts', async () => {
  const session = sessionStorageMock();
  const h = harness(openStore(session));
  const url = 'https://photos.test/full.jpg?token=private&image=1';
  const hash = await fingerprint(url);
  h.effects.resolve = async () => ({ kind: 'ready', width: 720, height: 600, url });
  await h.queue.begin(target, ['A'], 'parallel');
  await wait(() => expect(h.starts).toHaveLength(1));
  expect(h.store.hasDownloaded(hash)).toBe(false);
  expect(await openStores(session).savedImages([url])).toEqual([]);
  h.files.get(1)!.state = 'complete';
  await h.queue.changed(1);
  expect(h.store.hasDownloaded(hash)).toBe(true);
  const records = await session.get(await session.getKeys());
  expect(JSON.stringify(records)).toContain(hash);
  expect(JSON.stringify(records)).not.toContain('private');

  const resumed = openStores(session);
  expect(await resumed.savedImages([url + '2', url, url.split('?')[0]])).toEqual([1]);
  const second = new Queue(resumed.forTab(8), h.effects);
  const other = { ...target, tabId: 8 };
  await second.begin(other, ['different-key'], 'sequential');
  await wait(() => expect(second.status()?.duplicate).toEqual({
    selection: 0, multiple: false, inProgress: false,
  }));
  expect(h.starts).toHaveLength(1);
  expect(await second.decideDuplicates('old-batch', 0, true)).toBe(false);
  expect(await second.decideDuplicates(second.status()!.id, 1, true)).toBe(false);
  await answerDuplicates(second, false);
  await wait(() => expect(second.status()).toBeNull());
  expect(h.starts).toHaveLength(1);
  expect(h.outputs.get('different-key')).toBe('declined');
  expect(h.outputs.get('A')).toBe('saved');
  expect(h.counts.at(-1)).toMatchObject({ saved: 0, skipped: 1, failed: 0 });

  h.effects.resolve = async () => ({ kind: 'ready', width: 720, height: 600, url: url + '2' });
  await second.begin(other, ['different-key'], 'parallel');
  await wait(() => expect(h.starts).toHaveLength(2));
  await second.cancel(second.status()!.id);
  const fresh = openStore();
  await fresh.load();
  expect(fresh.hasDownloaded(hash)).toBe(false);
});

it('includes the duplicate question in the very first recoverable queue state', async () => {
  const session = sessionStorageMock();
  const checkpoint = sessionStorageMock();
  const write = session.set;
  vi.spyOn(session, 'set').mockImplementationOnce(async (records) => {
    await checkpoint.set(records);
    await write(records);
  });
  const h = harness(openStore(session));
  await h.queue.begin(target, ['new', 'saved'], 'parallel', {}, { saved: ['saved'], links: [] });
  const restored = new Queue(openStore(checkpoint), h.effects);
  await restored.restore();
  expect(restored.status()?.duplicate).toEqual({ selection: 0, multiple: true, inProgress: false });
  expect(h.starts).toHaveLength(0);
  await answerDuplicates(restored, false);
  await wait(() => expect(h.starts.map(({ key }) => key)).toEqual(['new']));
  await h.finish('new', restored);
  expect(restored.status()).toBeNull();
});

it.each(['sequential', 'parallel'] as const)('asks before starting a %s selection with a saved image last', async (mode) => {
  const h = harness();
  const resolve = vi.spyOn(h.effects, 'resolve');
  const fresh = keysFor(14);
  const keys = [...fresh, 'saved'];
  await h.queue.begin(target, keys, mode, {}, { saved: ['saved'], links: [] });
  expect(h.queue.status()).toMatchObject({
    active: 0, total: 15, duplicate: { selection: 0, multiple: true },
  });
  expect(resolve).not.toHaveBeenCalled();
  expect(h.starts).toHaveLength(0);

  const resumed = new Queue(h.store, h.effects);
  await resumed.restore();
  expect(resumed.status()).toEqual(h.queue.status());
  expect(resolve).not.toHaveBeenCalled();
  await answerDuplicates(resumed, false);
  expect(h.outputs.get('saved')).toBe('declined');
  await wait(() => expect(h.starts).toHaveLength(mode === 'parallel' ? 12 : 1));
  expect(h.starts.some(({ key }) => key === 'saved')).toBe(false);
  expect(resumed.status()).toMatchObject({ skipped: 1, duplicate: undefined });
  await resumed.cancel(resumed.status()!.id);
});

it('checks exact links across tabs before dispatch and rechecks the source after approval', async () => {
  const session = sessionStorageMock();
  const stores = openStores(session);
  const h = harness(stores.forTab(5));
  const url = 'https://photos.test/a.jpg?token=private';
  h.effects.resolve = async () => ({ kind: 'ready', width: 720, height: 600, url });
  await h.queue.begin(target, ['original'], 'parallel');
  await wait(() => expect(h.starts).toHaveLength(1));
  await h.finish('a');

  const second = new Queue(stores.forTab(8), h.effects);
  const resolve = vi.spyOn(h.effects, 'resolve').mockImplementation(async (_, entry) => ready(entry.key));
  await second.begin({ ...target, tabId: 8 }, ['copy', 'new'], 'sequential', { bottomUp: true }, {
    saved: [], links: [['copy', url], ['new', url + '2']],
  });
  expect(second.status()?.duplicate?.multiple).toBe(true);
  expect(resolve).not.toHaveBeenCalled();
  expect(h.starts).toHaveLength(1);
  expect(JSON.stringify(await session.get(await session.getKeys()))).not.toContain('private');
  await answerDuplicates(second, true);
  await wait(() => expect(h.starts[1]?.key).toBe('new'));
  await h.finish('new', second);
  await wait(() => expect(h.starts[2]?.key).toBe('copy'));
  await h.finish('copy', second);
  expect(second.status()).toBeNull();
});

it('holds a mixed drag until the user answers while an earlier click can finish', async () => {
  const h = harness();
  const options = { onDemand: true };
  await h.queue.begin(target, ['running'], 'parallel', options);
  await wait(() => expect(h.starts).toHaveLength(1));
  await h.queue.begin(target, ['new', 'old'], 'parallel', options, { saved: ['old'], links: [] });
  expect(h.queue.status()?.duplicate).toMatchObject({ selection: 1, multiple: true });
  await h.finish('running');
  expect(h.starts).toHaveLength(1);
  await answerDuplicates(h.queue, false, 1);
  await wait(() => expect(h.starts[1]?.key).toBe('new'));
  await h.finish('new');
  expect(h.outputs.get('old')).toBe('declined');
  expect(h.queue.status()).toBeNull();
});

it('keeps separate answers for two drags submitted before the first prompt closes', async () => {
  const h = harness();
  const options = { onDemand: true };
  await h.queue.begin(target, ['A', 'B'], 'parallel', options, { saved: ['B'], links: [] });
  await h.queue.begin(target, ['C', 'D'], 'parallel', options, { saved: ['D'], links: [] });
  await answerDuplicates(h.queue, false, 0);
  expect(h.queue.status()?.duplicate).toMatchObject({ selection: 1, multiple: true });
  expect(h.outputs.get('B')).toBe('declined');
  expect(h.starts).toHaveLength(0);
  await answerDuplicates(h.queue, true, 1);
  await wait(() => expect(h.starts.map(({ key }) => key).sort()).toEqual(['A', 'C', 'D']));
  await h.queue.cancel(h.queue.status()!.id);
});

it('keeps the single-image prompt for a second click when both duplicates resolve together', async () => {
  const h = harness();
  const options = { onDemand: true };
  const first = Promise.withResolvers<Resolution>();
  const second = Promise.withResolvers<Resolution>();
  h.effects.resolve = (_, entry) => (entry.key === 'A' ? first : second).promise;
  vi.spyOn(h.store, 'hasDownloaded').mockReturnValue(true);
  await h.queue.begin(target, ['A'], 'parallel', options);
  await h.queue.begin(target, ['B'], 'parallel', options);
  first.resolve(ready('A'));
  await wait(() => expect(h.queue.status()?.duplicate?.selection).toBe(0));
  second.resolve(ready('B'));
  await wait(() => expect(h.queue.status()?.active).toBe(0));
  const resumed = new Queue(h.store, h.effects);
  await resumed.restore();
  await answerDuplicates(resumed, false);
  expect(resumed.status()?.duplicate).toEqual({ selection: 1, multiple: false, inProgress: false });
  await answerDuplicates(resumed, false, 1);
  expect(resumed.status()).toBeNull();
  expect(h.starts).toHaveLength(0);
});

it('still asks about a saved image when the rest of a drag is already downloading', async () => {
  const h = harness();
  const options = { onDemand: true };
  await h.queue.begin(target, ['busy'], 'parallel', options);
  await wait(() => expect(h.starts).toHaveLength(1));
  await h.queue.begin(target, ['busy', 'old'], 'parallel', options, { saved: ['old'], links: [] });
  expect(h.queue.status()?.duplicate).toMatchObject({ selection: 1, multiple: false });
  await answerDuplicates(h.queue, false, 1);
  await h.finish('busy');
  expect(h.starts).toHaveLength(1);
  expect(h.outputs.get('old')).toBe('declined');
  expect(h.queue.status()).toBeNull();
});

it('checks active links across tabs before starting a mixed selection', async () => {
  const h = harness();
  const tabs = new TabQueues(openStores(sessionStorageMock()), h.effects);
  const first = await tabs.forTab(5);
  const second = await tabs.forTab(8);
  await first.begin(target, ['active'], 'parallel');
  await wait(() => expect(h.starts).toHaveLength(1));
  await second.begin({ ...target, tabId: 8 }, ['new', 'copy'], 'parallel', {}, {
    saved: [], links: [['copy', 'https://photos.test/active.jpg']],
  });
  expect(second.status()?.duplicate).toMatchObject({ multiple: true, inProgress: true });
  expect(h.starts).toHaveLength(1);
  await tabs.close(5);
  await answerDuplicates(second, false);
  await wait(() => expect(h.starts[1]?.key).toBe('new'));
  await h.finish('new', second);
  expect(h.outputs.get('copy')).toBe('declined');
  expect(second.status()).toBeNull();
});

it.each(['sequential', 'parallel'] as const)('asks once and skips only duplicate URLs in a %s batch', async (mode) => {
  const h = harness();
  await h.queue.begin(target, ['A', 'B'], 'parallel');
  await wait(() => expect(h.starts).toHaveLength(2));
  await h.finish('A');
  await h.finish('B');
  const resolve = vi.spyOn(h.effects, 'resolve');
  await h.queue.begin(target, ['A', 'new', 'B'], mode);
  await wait(() => expect(h.queue.status()?.duplicate?.multiple).toBe(true));
  const id = h.queue.status()!.id;
  await answerDuplicates(h.queue, false);
  expect(await h.queue.decideDuplicates(id, 0, true)).toBe(false);
  await wait(() => expect(h.starts[2]?.key).toBe('new'));
  await h.finish('new');
  await wait(() => expect(h.queue.status()).toBeNull());
  expect(resolve).toHaveBeenCalledTimes(3);
  expect(h.starts).toHaveLength(3);
  expect(h.outputs.get('A')).toBe('declined');
  expect(h.outputs.get('B')).toBe('declined');
  expect(h.outputs.get('new')).toBe('saved');
  expect(h.counts.at(-1)).toMatchObject({ saved: 1, skipped: 2, failed: 0 });
});

it('recovers a pending question and the chosen answer without granting future clicks permission', async () => {
  const session = sessionStorageMock();
  const h = harness(openStore(session));
  const options = { onDemand: true };
  await h.queue.begin(target, ['A', 'B'], 'parallel', options);
  await wait(() => expect(h.starts).toHaveLength(2));
  await h.finish('A');
  await h.finish('B');
  await h.queue.begin(target, ['A', 'B'], 'sequential');
  await wait(() => expect(h.queue.status()?.duplicate).toBeDefined());
  const restored = new Queue(openStore(session), h.effects);
  await restored.restore();
  expect(restored.status()?.duplicate).toEqual(h.queue.status()?.duplicate);
  expect(h.starts).toHaveLength(2);
  await answerDuplicates(restored, true);
  await wait(async () => expect((await h.store.load())?.entries[0].downloadId).toBe(3));
  const resumed = new Queue(openStore(session), h.effects);
  await resumed.restore();
  h.files.get(3)!.state = 'complete';
  await resumed.changed(3);
  await wait(() => expect(h.starts[3]?.key).toBe('B'));
  h.files.get(4)!.state = 'complete';
  await resumed.changed(4);
  expect(resumed.status()).toBeNull();

  await resumed.begin(target, ['A'], 'parallel', options);
  await answerDuplicates(resumed, true);
  await wait(() => expect(h.starts).toHaveLength(5));
  await resumed.begin(target, ['B'], 'parallel', options);
  await answerDuplicates(resumed, false, 1);
  h.files.get(5)!.state = 'complete';
  await resumed.changed(5);
  await wait(() => expect(resumed.status()).toBeNull());
  expect(h.starts).toHaveLength(5);
});

it('never remembers failed, cancelled or invalid downloads', async () => {
  const h = harness();
  await h.queue.begin(target, ['A', 'B', 'C'], 'parallel');
  await wait(() => expect(h.starts).toHaveLength(3));
  const id = (key: string) => h.starts.find((start) => start.key === key)!.id;
  await h.queue.changed(id('A'), { state: 'interrupted', error: 'NETWORK_FAILED' });
  await h.queue.changed(id('B'), { state: 'complete', mime: 'text/html' });
  await h.queue.cancel(h.queue.status()!.id);
  await h.queue.begin(target, ['A', 'B', 'C'], 'parallel');
  await wait(() => expect(h.starts).toHaveLength(6));
  expect(h.queue.status()?.duplicate).toBeUndefined();
  await h.queue.cancel(h.queue.status()!.id);
});

it('honors a pending decline after the other tab cancels and the worker restarts', async () => {
  const session = sessionStorageMock();
  const h = harness();
  const tabs = new TabQueues(openStores(session), h.effects);
  const first = await tabs.forTab(5);
  const second = await tabs.forTab(6);
  await first.begin(target, ['A'], 'parallel');
  await wait(() => expect(h.starts).toHaveLength(1));
  await second.begin({ ...target, tabId: 6 }, ['A'], 'parallel', { onDemand: true });
  await wait(() => expect(second.status()?.duplicate?.inProgress).toBe(true));
  const prompt = second.status()!;
  expect(prompt.active).toBe(0);
  await tabs.close(5);
  const restored = new TabQueues(openStores(session), h.effects);
  const resumed = await restored.forTab(6);
  expect(resumed.status()).toEqual(prompt);
  expect(await resumed.decideDuplicates(prompt.id, 0, false)).toBe(true);
  await wait(() => expect(resumed.status()).toBeNull());
  expect(h.starts).toHaveLength(1);
  expect(await resumed.decideDuplicates(prompt.id, 0, true)).toBe(false);
});

it('appends on-demand picks without duplicating active images and restores the enlarged queue', async () => {
  const h = harness();
  const options = { onDemand: true, bottomUp: true };
  expect(await h.queue.begin(target, ['A'], 'parallel', options)).toBe(true);
  await wait(() => expect(h.starts).toHaveLength(1));
  expect(await h.queue.begin(target, ['A', 'B', 'C'], 'parallel', options)).toBe(true);
  expect(await h.queue.begin(target, ['D'], 'parallel')).toBe(false);
  expect(await h.queue.begin({ ...target, documentId: 'other' }, ['D'], 'parallel', options)).toBe(false);
  await wait(() => expect(h.starts).toHaveLength(3));
  await wait(async () => {
    const saved = await h.store.load();
    expect(saved?.entries.map(entry => entry.key)).toEqual(['A', 'C', 'B']);
    expect(saved?.entries.every(entry => entry.state === 'transferring')).toBe(true);
  });
  const resumed = new Queue(h.store, h.effects);
  await resumed.restore();
  expect(resumed.status()).toMatchObject({ total: 3, active: 3, onDemand: true });
  for (const key of ['A', 'B', 'C']) {
    await h.finish(key, resumed);
  }
  expect(resumed.status()).toBeNull();
  expect(h.starts).toHaveLength(3);
});

it('isolates simultaneous sequential orders, progress, wake-up cancellation and tab removal', async () => {
  const session = sessionStorageMock();
  const stores = openStores(session);
  const h = harness();
  const other = { ...target, tabId: 8 };
  const tabs = new TabQueues(stores, h.effects);
  const first = await tabs.forTab(target.tabId);
  const second = await tabs.forTab(other.tabId);
  expect(await Promise.all([
    first.begin(target, ['A', 'B'], 'sequential', { bottomUp: true }),
    second.begin(other, ['C', 'D'], 'sequential'),
  ])).toEqual([true, true]);
  expect(await first.begin(target, ['E'], 'parallel')).toBe(false);
  expect(await session.get(['queue:5', 'queue:8'])).toMatchObject({
    'queue:5': { keys: ['B', 'A'] }, 'queue:8': { keys: ['C', 'D'] },
  });
  await wait(async () => {
    for (const id of [5, 8]) {
      expect((await stores.forTab(id).load())!.entries[0].state).toBe('transferring');
    }
  });
  const firstId = h.starts.find(({ key }) => key === 'B')!.id;
  const secondId = h.starts.find(({ key }) => key === 'C')!.id;
  const batch = first.status()!;
  await tabs.cancel(8, batch.id);
  expect(first.status()).toEqual(batch);
  h.files.get(firstId)!.state = 'complete';
  const resumed = new TabQueues(openStores(session), h.effects);
  await resumed.cancel(5, batch.id);
  expect((await resumed.forTab(5)).status()).toBeNull();
  expect((await resumed.forTab(8)).status()).toEqual(second.status());
  expect(h.starts).toHaveLength(2);
  expect(h.files.get(secondId)?.state).toBe('in_progress');
  expect(await stores.tabIds()).toEqual([8]);
  h.files.get(secondId)!.state = 'complete';
  await resumed.changed(secondId);
  await wait(() => expect(h.starts[2]?.key).toBe('D'));
  expect((await resumed.forTab(8)).status()).toMatchObject({ active: 1, saved: 1 });
  await resumed.close(8);
  expect(await stores.tabIds()).toEqual([]);
  expect(h.files.get(h.starts[2].id)?.state).toBe('interrupted');
  const stored = await session.getKeys();
  expect(stored.filter((name) => !name.startsWith('saved:'))).toEqual(['clock:userhandle']);
  expect(stored.filter((name) => name.startsWith('saved:'))).toHaveLength(2);
  expect(h.batch(5).entries.map((entry) => entry.state)).toEqual(['saved', 'cancelled']);
});

it('routes early filenames by Chrome ID when tabs start the same URL in opposite orders', async () => {
  const h = harness();
  const stores = openStores(sessionStorageMock());
  const tabs = new TabQueues(stores, h.effects);
  const first = await tabs.forTab(5);
  const second = await tabs.forTab(6);
  const startA = Promise.withResolvers<number>();
  const startB = Promise.withResolvers<number>();
  const start = vi.fn((_: string, name: string) => name.includes('/') ? startB.promise : startA.promise);
  h.effects.start = start;
  await first.begin(target, ['shared'], 'sequential');
  await wait(() => expect(start).toHaveBeenCalledOnce());
  await second.begin({ ...target, tabId: 6 }, ['shared'], 'parallel', { handleFolder: true });
  await answerDuplicates(second, true);
  await wait(() => expect(start).toHaveBeenCalledTimes(2));
  const url = 'https://photos.test/shared.jpg';
  const nameA = tabs.filename(32, url, 'image/png');
  const nameB = tabs.filename(31, url, 'image/webp');
  h.files.set(31, { id: 31, state: 'in_progress' });
  h.files.set(32, { id: 32, state: 'in_progress' });
  startB.resolve(31);
  expect(await nameB).toMatch(/^UserHandle\/UserHandle \d{15}\.webp$/);
  expect(await tabs.filename(31, url, 'image/webp')).toBe(await nameB);
  startA.resolve(32);
  expect(await nameA).toMatch(/^UserHandle \d{15}\.png$/);
  await tabs.cancel(5, first.status()!.id);
  expect(h.files.get(32)!.state).toBe('interrupted');
  expect(h.files.get(31)!.state).toBe('in_progress');
  await tabs.changed(31, { state: 'complete', mime: 'image/webp' });
  expect(second.status()).toBeNull();
  expect(h.batch(6).entries[0]).toMatchObject({ state: 'saved', downloadId: 31 });
});

it('routes early completion and erasure by ID when two tabs resolve the same file', async () => {
  const stores = openStores(sessionStorageMock());
  const h = harness();
  const tabs = new TabQueues(stores, h.effects);
  const first = await tabs.forTab(5);
  const other = await tabs.forTab(6);
  const a = Promise.withResolvers<number>();
  const b = Promise.withResolvers<number>();
  const start = vi.fn((_: string, name: string) => name.includes('/') ? b.promise : a.promise);
  h.effects.start = start;
  await first.begin(target, ['same'], 'parallel');
  await wait(() => expect(start).toHaveBeenCalledOnce());
  await other.begin({ ...target, tabId: 6 }, ['same'], 'parallel', { handleFolder: true });
  await answerDuplicates(other, true);
  await wait(() => expect(start).toHaveBeenCalledTimes(2));
  // Chrome's initial search snapshot can still show the earlier state.
  h.files.set(90, { id: 90, state: 'in_progress' });
  await tabs.changed(90, { state: 'complete', mime: 'image/png' });
  b.resolve(91);
  h.files.set(91, { id: 91, state: 'in_progress' });
  await wait(async () => expect((await stores.forTab(6).load())?.entries[0].downloadId).toBe(91));
  h.files.delete(91);
  await tabs.changed(91);
  expect(other.status()).toBeNull();
  expect(first.status()).toMatchObject({ active: 1, saved: 0, failed: 0 });
  a.resolve(90);
  await wait(() => expect(first.status()).toBeNull());
  expect(h.batch(5).entries[0]).toMatchObject({ downloadId: 90, state: 'saved', format: 'png' });
  expect(h.batch(6).entries[0]).toMatchObject({ downloadId: 91, state: 'failed' });
});

it('shares twelve slots fairly across tabs, including a waiting sequential batch', async () => {
  const h = harness();
  const tabs = new TabQueues(openStores(sessionStorageMock()), h.effects);
  const [a, b, c] = await Promise.all([5, 6, 7].map((id) => tabs.forTab(id)));
  await a.begin(target, keysFor(30), 'parallel');
  await wait(() => expect(h.starts).toHaveLength(12));
  await b.begin({ ...target, tabId: 6 }, keysFor(20).map((key) => 'b' + key), 'parallel');
  await c.begin({ ...target, tabId: 7 }, ['first', 'second'], 'sequential');
  expect(b.status()).toMatchObject({ active: 0, done: false });
  expect(c.status()).toMatchObject({ active: 0, done: false });

  async function finish(id: number) {
    h.files.get(id)!.state = 'complete';
    await tabs.changed(id, { state: 'complete', mime: 'image/jpeg' });
  }

  await finish(1);
  await wait(() => expect(h.starts[12]?.key).toBe('b0'));
  await finish(2);
  await wait(() => expect(h.starts[13]?.key).toBe('first'));
  await Promise.all([3, 4, 5, 6, 7, 8].map(finish));
  await wait(() => expect(h.starts).toHaveLength(20));
  expect(h.starts.slice(14).filter(({ key }) => key.startsWith('b'))).toHaveLength(3);
  expect(c.status()).toMatchObject({ active: 1, saved: 0 });
  expect(h.starts.some(({ key }) => key === 'second')).toBe(false);
  await tabs.cancel(5, a.status()!.id);
  await wait(() => expect(b.status()?.active).toBe(11));
  await finish(14);
  await tabs.close(6);
  await wait(() => expect(h.starts.at(-1)?.key).toBe('second'));
  await finish(h.starts.at(-1)!.id);
  expect(c.status()).toBeNull();
  expect(h.peak()).toBe(12);
});

it('counts restored transfers before filling slots and removes waiting tabs without dispatch', async () => {
  const h = harness();
  const stores = openStores(sessionStorageMock());
  await stores.forTab(5).create(target, ['waiting'], 'parallel');
  const full = stores.forTab(6);
  const batch = await full.create({ ...target, tabId: 6 }, keysFor(12), 'parallel');
  for (const entry of batch.entries) {
    entry.state = 'transferring';
    entry.downloadId = entry.position + 20;
    h.files.set(entry.downloadId, { id: entry.downloadId, state: 'in_progress' });
  }
  await full.save(batch, batch.entries);
  const blocked = Promise.withResolvers<Transfer>();
  h.effects.search = async (id) => id === 20 ? blocked.promise : h.files.get(id);
  const tabs = new TabQueues(stores, h.effects);
  expect((await tabs.forTab(5)).status()).toMatchObject({ active: 0, done: false });
  const third = await tabs.forTab(7);
  await third.begin({ ...target, tabId: 7 }, ['new'], 'sequential');
  expect(third.status()?.active).toBe(0);
  await tabs.close(5);
  blocked.resolve(h.files.get(20)!);
  expect((await tabs.forTab(6)).status()?.active).toBe(12);
  h.files.get(20)!.state = 'complete';
  await tabs.changed(20, { state: 'complete', mime: 'image/jpeg' });
  await wait(() => expect(h.starts.map(({ key }) => key)).toEqual(['new']));
  expect(h.peak()).toBe(12);
  await Promise.all([tabs.close(6), tabs.close(7)]);
  expect(await stores.tabIds()).toEqual([]);
});

it('holds a slot until a cancelled Chrome start returns its ID', async () => {
  const h = harness();
  const tabs = new TabQueues(openStores(sessionStorageMock()), h.effects);
  const start = h.effects.start;
  const late = Promise.withResolvers<number>();
  const dispatched = Promise.withResolvers<void>();
  h.effects.start = async (url, name) => {
    if (url.endsWith('/late.jpg')) {
      dispatched.resolve();
      return late.promise;
    }
    return start(url, name);
  };
  const first = await tabs.forTab(5);
  await first.begin(target, ['late'], 'sequential');
  await dispatched.promise;
  const second = await tabs.forTab(6);
  await second.begin({ ...target, tabId: 6 }, keysFor(12), 'parallel');
  await wait(() => expect(h.starts).toHaveLength(11));
  await tabs.close(5);
  expect(second.status()?.active).toBe(11);
  late.resolve(100);
  await wait(() => expect(h.starts).toHaveLength(12));
  expect(h.files.get(100)?.state).toBe('interrupted');
  await tabs.close(6);
});

it('recovers both queues and clocks within the session and starts fresh on browser restart', async () => {
  const session = sessionStorageMock();
  const stores = openStores(session);
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 0, 1).getTime());
  const stamp = await nextStem(stores, 'shared', 5);
  const batch = await stores.forTab(5).create(target, ['old'], 'sequential', { bottomUp: true });
  await stores.forTab(8).create({ ...target, tabId: 8 }, ['other'], 'parallel');
  const resumed = openStores(session);
  expect(await resumed.tabIds()).toEqual([5, 8]);
  expect(await resumed.forTab(5).load()).toEqual(batch);
  expect(await nextStem(resumed, 'shared') > stamp).toBe(true);
  const fresh = openStores(sessionStorageMock());
  expect(await fresh.tabIds()).toEqual([]);
  expect(await fresh.forTab(5).load()).toBeUndefined();
  expect(await nextStem(fresh, 'shared', 5)).toBe(stamp);
});

it('formats local time and keeps names unique across ties, clock rollback and restarts', async () => {
  const session = sessionStorageMock();
  const stores = openStores(session);
  const start = new Date(2006, 0, 2, 3, 4, 5, 998).getTime();
  const now = vi.spyOn(Date, 'now').mockReturnValue(start);
  expect(await nextStem(stores, '@UserHandle')).toBe('UserHandle 060102030405998');
  expect(await nextStem(stores, '@UserHandle')).toBe('UserHandle 060102030405999');
  expect(await nextStem(stores, '@UserHandle')).toBe('UserHandle 060102030406000');
  now.mockReturnValue(start - 1000);
  expect(await nextStem(openStores(session), 'userhandle')).toBe('userhandle 060102030406001');
  expect(await nextStem(openStores(session), 'Other')).toBe('Other 060102030404998');
  expect(prefix('@NUL. ')).toBe('_NUL');
  expect(prefix('@a\\b/c\u0001.. ')).toBe('a_b_c_');
  expect(prefix('@...')).toBe('Images');
});

it('saves each sequential filename and clock in the same write at dispatch and response', async () => {
  const session = sessionStorageMock();
  const set = vi.spyOn(session, 'set');
  const h = harness(openStore(session));
  await h.queue.begin(target, ['A'], 'sequential');
  await wait(() => expect(h.starts).toHaveLength(1));
  const name = await h.queue.filename(1, 'https://photos.test/A.jpg', 'image/png');
  const writes = set.mock.calls.map(([records]) => records).filter((records) => 'clock:userhandle' in records);
  expect(writes).toHaveLength(2);
  const [start, response] = writes.map((records) => JSON.parse(String(records['queue:5:0'])));
  expect(start.stem + '.jpg').toBe(h.starts[0].name);
  expect(response.stem + '.png').toBe(name);
  expect((await openStore(session).load())?.entries[0]).toMatchObject(response);
  await h.finish('A');
});

it('timestamps each sequential file when Chrome receives the response, including delayed responses', async () => {
  const h = harness();
  const start = new Date(2026, 11, 16, 13, 30).getTime();
  const now = vi.spyOn(Date, 'now').mockReturnValue(start);
  await h.queue.begin(target, ['A', 'B'], 'sequential', { bottomUp: false });
  await wait(() => expect(h.starts).toHaveLength(1));
  expect(h.starts[0].name).toBe('UserHandle 261216133000000.jpg');
  now.mockReturnValue(start + 3123);
  expect(await h.queue.filename(1, 'https://photos.test/A.jpg', 'image/jpeg')).toBe(
    'UserHandle 261216133003123.jpg',
  );
  now.mockReturnValue(start + 3245);
  await h.finish('A');
  await wait(() => expect(h.starts).toHaveLength(2));
  expect(h.starts[1].name).toBe('UserHandle 261216133003245.jpg');
  await h.finish('B');
  expect(h.batch().entries.map((entry) => entry.stem)).toEqual([
    'UserHandle 261216133003123', 'UserHandle 261216133003245',
  ]);
});

it('commits concurrent parallel attempts and their clock together, then saves only changed rows', async () => {
  const session = sessionStorageMock();
  const store = openStore(session);
  const batch = await store.create(target, keysFor(20), 'parallel');
  const set = vi.spyOn(session, 'set');
  const launching = batch.entries.slice(0, 12);
  const stems = await Promise.all(launching.map((entry) => {
    entry.state = 'starting';
    return store.prepare(batch, entry);
  }));
  expect(new Set(stems).size).toBe(12);
  expect(set).toHaveBeenCalledOnce();
  expect(Object.keys(set.mock.calls[0][0])).toHaveLength(13);
  expect(set.mock.calls[0][0]['clock:userhandle']).toEqual(expect.any(Number));
  set.mockClear();
  const [first, second] = launching;
  first.state = 'transferring';
  first.stem = stems[0];
  first.downloadId = 55;
  const started = store.save(batch, [first]);
  first.state = 'saved';
  second.state = 'failed';
  second.stem = stems[1];
  await Promise.all([started, store.save(batch, [first]), store.save(batch, [second])]);
  expect(set).toHaveBeenCalledOnce();
  expect(Object.keys(set.mock.calls[0][0])).toEqual(['queue:5:0', 'queue:5:1']);
  const entries = (await store.load())!.entries;
  expect(entries[0]).toMatchObject({ state: 'saved', downloadId: 55, stem: '' });
  expect(entries[1]).toMatchObject({ state: 'failed', stem: '' });
  expect(entries.slice(2, 12).map((entry) => entry.stem)).toEqual(stems.slice(2));
  expect(entries.slice(12).every((entry) => entry.state === 'pending')).toBe(true);
});

it('timestamps parallel downloads at dispatch and keeps the stamp when the MIME type changes', async () => {
  const h = harness();
  const start = new Date(2026, 11, 16, 13, 30).getTime();
  const now = vi.spyOn(Date, 'now').mockReturnValue(start);
  const delayed = Promise.withResolvers<Resolution>();
  h.effects.resolve = async (_, entry) => entry.key === 'D' ? delayed.promise : ready(entry.key);
  await h.queue.begin(target, ['A', 'B', 'C', 'D', 'E'], 'parallel', { bottomUp: true });
  await wait(() => expect(h.starts).toHaveLength(4));
  expect(h.starts.map((s) => s.key).sort()).toEqual(['A', 'B', 'C', 'E']);
  expect(h.starts.map((s) => s.name)).toEqual([
    'UserHandle 261216133000000.jpg',
    'UserHandle 261216133000001.jpg',
    'UserHandle 261216133000002.jpg',
    'UserHandle 261216133000003.jpg',
  ]);
  now.mockReturnValue(start + 2345);
  delayed.resolve(ready('D'));
  await wait(() => expect(h.starts).toHaveLength(5));
  expect(h.starts[4].name).toBe('UserHandle 261216133002345.jpg');
  now.mockReturnValue(start + 3000);
  expect(await h.queue.filename(5, 'https://photos.test/D.jpg', 'image/png')).toBe(
    'UserHandle 261216133002345.png',
  );
  await h.finish('D');
  expect(h.peak()).toBe(5);
  await h.queue.cancel(h.queue.status()!.id);
});

it('names parallel X files by post author and advances ties only for the same handle', async () => {
  const session = sessionStorageMock();
  const h = harness(openStore(session));
  const home = { ...target, source: { ...target.source, adapter: 'x', handle: 'X' } };
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 0, 2, 3, 4, 5, 678).getTime());
  h.effects.resolve = async (_, entry) => ({
    ...ready(entry.key),
    author: ['@Sky', 'Hills', 'Sky', undefined][entry.position],
  });
  await h.queue.begin(home, ['A', 'B', 'C', 'D'], 'parallel', { onDemand: true });
  await wait(() => expect(h.starts).toHaveLength(4));
  expect(h.starts.map(({ name }) => name).sort()).toEqual([
    'Hills 260102030405678.jpg',
    'Images 260102030405678.jpg',
    'Sky 260102030405678.jpg',
    'Sky 260102030405679.jpg',
  ]);
  const hills = h.starts.find(({ key }) => key === 'B')!;
  expect(await h.queue.filename(hills.id, 'https://photos.test/B.jpg', 'image/png')).toBe(
    'Hills 260102030405678.png',
  );
  expect(await nextStem(openStores(session), 'sky')).toBe('sky 260102030405680');
  await h.queue.cancel(h.queue.status()!.id);
});

it('keeps the X author for sequential response naming after a worker restart', async () => {
  const session = sessionStorageMock();
  const h = harness(openStore(session));
  const source = { ...target.source, adapter: 'x', handle: 'ProfileOwner' };
  const now = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 0, 2, 3, 4, 5, 120).getTime());
  h.effects.resolve = async () => ({ ...ready('A'), author: '@Photo_Artist' });
  await h.queue.begin({ ...target, source }, ['A'], 'sequential', { handleFolder: true });
  await wait(async () => expect((await h.store.load())?.entries[0].downloadId).toBe(1));
  expect(h.starts[0].name).toBe('Photo_Artist/Photo_Artist 260102030405120.jpg');
  const resumed = new Queue(openStore(session), h.effects);
  await resumed.restore();
  now.mockReturnValue(new Date(2026, 0, 2, 3, 4, 6, 789).getTime());
  expect(await resumed.filename(1, 'https://photos.test/A.jpg', 'image/webp')).toBe(
    'Photo_Artist/Photo_Artist 260102030406789.webp',
  );
  await h.finish('A', resumed);
});

it.each(['parallel', 'sequential'] as const)('skips GIFs by default in %s mode', async (mode) => {
  const h = harness();
  h.effects.resolve = async (_, entry) => ({
    kind: 'ready',
    url: 'https://photos.test/' + entry.key,
    width: 1200,
    height: 900,
  });
  await h.queue.begin(target, ['photo.GIF?v=1', 'image?format=gif', 'keep.png'], mode);
  await wait(() => expect(h.starts).toHaveLength(1));
  expect(h.starts[0].key).toBe('keep');
  await h.finish('keep');
  await wait(() => expect(h.queue.status()).toBeNull());
  expect(h.counts.at(-1)).toMatchObject({ skipped: 2, saved: 1, failed: 0 });
  expect(h.outputs.get('photo.GIF?v=1')).toBe('skipped');
  expect(h.outputs.get('image?format=gif')).toBe('skipped');
});

it('uses the size and folder settings from each click while a previous download is active', async () => {
  const h = harness();
  h.effects.resolve = async (_, entry) => ({
    kind: 'ready',
    url: 'https://photos.test/' + entry.key + '.jpg',
    width: entry.key === 'small' ? 320 : 900,
    height: 600,
  });
  await h.queue.begin(target, ['first'], 'parallel', { onDemand: true, ignoreSmall: true });
  await wait(() => expect(h.starts).toHaveLength(1));
  await h.queue.begin(target, ['small', 'large'], 'parallel', {
    onDemand: true,
    ignoreSmall: false,
    handleFolder: true,
  });
  await wait(() => expect(h.starts.length + (h.queue.status()?.skipped ?? 0)).toBe(3));
  expect(h.starts[0].name).not.toContain('/');
  expect(h.starts.slice(1).map(({ key }) => key).sort()).toEqual(['large', 'small']);
  for (const { name } of h.starts.slice(1)) {
    expect(name).toMatch(/^UserHandle\/UserHandle \d{15}\.jpg$/);
  }
  for (const { key } of h.starts) {
    await h.finish(key);
  }
  expect(h.counts.at(-1)).toMatchObject({ skipped: 0, saved: 3 });
});

it('uses the GIF setting from each click while a previous download is active', async () => {
  const h = harness();
  const options = { onDemand: true, ignoreGifs: true };
  await h.queue.begin(target, ['first'], 'parallel', options);
  await wait(() => expect(h.starts).toHaveLength(1));
  await h.queue.begin(target, ['second'], 'parallel', { ...options, ignoreGifs: false });
  await wait(() => expect(h.starts).toHaveLength(2));
  const filename = (id: number, key: string) =>
    h.queue.filename(id, 'https://photos.test/' + key + '.jpg', 'image/gif');
  expect(await filename(1, 'first')).toBeUndefined();
  expect(h.files.get(1)?.state).toBe('interrupted');
  expect(h.outputs.get('first')).toBe('skipped');
  expect(await filename(2, 'second')).toMatch(/\.gif$/);
  h.files.get(2)!.mime = 'image/gif';
  await h.finish('second');
  expect(h.counts.at(-1)).toMatchObject({ skipped: 1, saved: 1, failed: 0, cancelling: false });
});

it('skips a GIF when Chrome reports its type before the filename event', async () => {
  const h = harness();
  const search = h.effects.search;
  h.effects.search = async (id) => {
    const file = await search(id);
    return file && id === 1 ? { ...file, mime: 'image/gif' } : file;
  };
  await h.queue.begin(target, ['opaque', 'next'], 'sequential');
  await wait(() => expect(h.starts[1]?.key).toBe('next'));
  expect(h.files.get(1)?.state).toBe('interrupted');
  expect(h.outputs.get('opaque')).toBe('skipped');
  expect(await h.queue.filename(1, 'https://photos.test/opaque.jpg', 'image/gif')).toBeUndefined();
  await h.finish('next');
  expect(h.counts.at(-1)).toMatchObject({ skipped: 1, saved: 1, failed: 0, cancelling: false });
});

it('skips a GIF detected during recovery and continues the sequential batch', async () => {
  const h = harness();
  const batch = await h.store.create(target, ['opaque', 'next'], 'sequential', {
    ignoreGifs: true,
  });
  const first = batch.entries[0];
  first.state = 'transferring';
  first.downloadId = 99;
  await h.store.save(batch, [first]);
  h.files.set(99, { id: 99, state: 'in_progress', mime: 'image/gif' });
  await h.queue.restore();
  await wait(() => expect(h.starts[0]?.key).toBe('next'));
  expect(h.files.get(99)?.state).toBe('interrupted');
  expect(h.outputs.get('opaque')).toBe('skipped');
  await h.finish('next');
  expect(h.counts.at(-1)).toMatchObject({ skipped: 1, saved: 1, failed: 0, cancelling: false });
});

it('filters resolved dimensions, including both boundaries, and restores author folders', async () => {
  const h = harness();
  const dimensions = [[499, 1200], [1200, 499], [500, 500], [500, 1200], [900, 700]];
  h.effects.resolve = async (_, entry) => {
    const [width, height] = dimensions[entry.position];
    return {
      kind: 'ready',
      url: 'https://photos.test/' + entry.key + '.jpg',
      width,
      height,
      author: [undefined, undefined, '@Artist/One', '@NUL', undefined][entry.position],
    };
  };
  const options = { ignoreSmall: true, handleFolder: true };
  await h.store.create(target, ['A', 'B', 'C', 'D', 'E'], 'sequential', options);
  await h.queue.restore();
  await wait(() => expect(h.starts).toHaveLength(1));
  expect(h.queue.status()).toMatchObject({ active: 1, skipped: 2, failed: 0 });
  expect(h.starts[0].name).toMatch(/^Artist_One\/UserHandle \d{15}\.jpg$/);
  expect(await h.queue.filename(1, 'https://photos.test/C.jpg', 'image/png')).toMatch(
    /^Artist_One\/UserHandle \d{15}\.png$/,
  );
  await h.finish('C');
  await wait(() => expect(h.starts).toHaveLength(2));
  expect(h.starts[1].name).toMatch(/^_NUL\/UserHandle \d{15}\.jpg$/);
  await h.finish('D');
  await wait(() => expect(h.starts).toHaveLength(3));
  expect(h.starts[2].name).toMatch(/^UserHandle\/UserHandle \d{15}\.jpg$/);
  await h.finish('E');
  expect(h.counts.at(-1)).toMatchObject({ done: true, skipped: 2, saved: 3 });
  expect(h.batch().entries[0].error).toContain('499 × 1200');
});

it('refills individual slots out of order across restart and ignores duplicate completions', async () => {
  const h = harness();
  const keys = keysFor(14);
  const pending = await h.queue.begin(target, keys, 'parallel');
  expect(pending).toBe(true);
  keys.push('C1', 'C2');
  expect(await h.queue.begin(target, keys, 'parallel')).toBe(false);
  await wait(() => expect(h.starts.length).toBe(12));
  expect(new Set(h.starts.map((x) => x.key))).toEqual(new Set(keysFor(12)));
  expect(h.queue.status()).toMatchObject({ active: 12, saved: 0, total: 14 });
  await wait(async () =>
    expect(
      (await h.store.load())!.entries.filter((item) => item.state === 'transferring'),
    ).toHaveLength(12),
  );
  const after = new Queue(h.store, h.effects);
  await after.restore();
  expect(after.status()).toMatchObject({ active: 12, saved: 0, total: 14 });
  await h.finish('8', after);
  await wait(() => expect(h.starts[12]?.key).toBe('12'));
  await h.finish('8', after);
  expect(after.status()).toMatchObject({ active: 12, saved: 1, total: 14 });
  await h.finish('12', after);
  await wait(() => expect(h.starts[13]?.key).toBe('13'));
  expect(after.status()).toMatchObject({ active: 12, saved: 2, total: 14 });
  for (const key of keysFor(14).reverse().filter((key) => key !== '8' && key !== '12')) {
    await h.finish(key, after);
  }
  expect(h.peak()).toBe(12);
  expect(after.status()).toBeNull();
  const names = h.starts.map((entry) => entry.name);
  expect(names).toEqual(names.toSorted());
  expect(new Set(names).size).toBe(14);
  expect([...h.outputs.values()]).toEqual(Array(14).fill('saved'));
  await new Queue(h.store, h.effects).restore();
  expect(h.starts.length).toBe(14);
});

it('waits for Chrome in sequential mode and uses the response format', async () => {
  const h = harness();
  await h.queue.begin(target, ['A', 'B'], 'sequential');
  await wait(() => expect(h.starts.length).toBe(1));
  expect(h.queue.status()).toMatchObject({ active: 1, saved: 0 });
  h.files.get(1)!.mime = 'image/webp';
  expect(await h.queue.filename(1, 'https://photos.test/A.jpg', 'image/webp')).toMatch(
    /^UserHandle \d{15}\.webp$/,
  );
  await h.finish('A');
  await wait(() => expect(h.starts.length).toBe(2));
  await h.finish('B');
  expect(h.peak()).toBe(1);
  expect(h.batch().entries.map((e) => e.format)).toEqual(['webp', 'jpg']);
});

it('refills parallel slots while a status lookup and another ID checkpoint are still pending', async () => {
  const store = openStore();
  const slowWrite = Promise.withResolvers<void>();
  const slowSearch = Promise.withResolvers<Transfer>();
  const writing = Promise.withResolvers<void>();
  const searching = Promise.withResolvers<void>();
  const h = harness({
    ...store,
    async save(batch, changed) {
      const block = changed.some((entry) => entry.state === 'transferring' && entry.downloadId === 2);
      await store.save(batch, changed);
      if (block) {
        writing.resolve();
        await slowWrite.promise;
      }
    },
  });
  h.effects.search = async (id) => {
    if (id === 1) {
      searching.resolve();
      return slowSearch.promise;
    }
    return h.files.get(id);
  };
  const report = vi.spyOn(h.effects, 'report');
  await h.queue.begin(target, keysFor(14), 'parallel');
  await Promise.all([writing.promise, searching.promise]);
  await wait(() => expect(h.starts).toHaveLength(12));
  const save = vi.spyOn(h.store, 'save');
  const [first, second] = h.starts;
  const url = 'https://photos.test/' + second.key + '.jpg';
  expect(await h.queue.filename(2, url, 'image/png')).toBe(second.name.replace('.jpg', '.png'));
  expect(await h.queue.filename(2, 'https://photos.test/other.jpg', 'image/gif')).toBeUndefined();
  expect(save).not.toHaveBeenCalled();
  h.files.get(2)!.state = 'complete';
  await h.queue.changed(2, { state: 'complete' });
  await wait(() => expect(h.starts[12]?.key).toBe('12'));
  h.files.get(1)!.state = 'complete';
  await Promise.all([
    h.queue.changed(1, { state: 'complete', mime: 'image/jpeg' }),
    h.queue.changed(1, { state: 'interrupted', error: 'USER_CANCELED' }),
  ]);
  await wait(() => expect(h.starts[13]?.key).toBe('13'));
  slowSearch.resolve({ id: 1, state: 'interrupted', error: 'SERVER_FAILED' });
  slowWrite.resolve();
  await h.queue.changed(2, { state: 'complete', mime: 'image/png' });
  await h.queue.changed(99, { state: 'interrupted', error: 'USER_CANCELED' });
  expect(h.queue.status()).toMatchObject({ active: 12, saved: 2, failed: 0, cancelling: false });
  expect(report.mock.calls.filter(([, entry]) => entry.key === first.key).map(([, , result]) => result))
    .toEqual(['downloading', 'saved']);
  expect(h.batch().entries.find((entry) => entry.downloadId === 2)?.format).toBe('png');
  const saved = (await store.load())!.entries.find((entry) => entry.downloadId === 2)!;
  expect(saved.state).toBe('saved');
  expect(saved.fingerprint).toBeUndefined();
  await h.queue.cancel(h.queue.status()!.id);
  expect(h.counts.at(-1)).toMatchObject({ done: true, active: 0, saved: 2, cancelling: true });
});

it('uses terminal event details, validates MIME and falls back for an incomplete interruption', async () => {
  const h = harness();
  const search = vi.spyOn(h.effects, 'search');
  await h.queue.begin(target, keysFor(5), 'parallel');
  await wait(() => expect(search).toHaveBeenCalledTimes(5));
  search.mockClear();
  h.files.set(4, { id: 4, state: 'interrupted', error: 'NETWORK_FAILED' });
  await Promise.all([
    h.queue.changed(1, { state: 'complete' }),
    h.queue.changed(2, { state: 'complete', mime: 'text/html' }),
    h.queue.changed(3, { state: 'interrupted', error: 'SERVER_FAILED' }),
    h.queue.changed(4, { state: 'interrupted' }),
    h.queue.changed(5, { state: 'complete', mime: 'application/octet-stream' }),
  ]);
  expect(search.mock.calls).toEqual([[4]]);
  expect(h.counts.at(-1)).toMatchObject({ done: true, saved: 2, failed: 3, active: 0 });
  const entries = h.batch().entries;
  expect(entries.find((entry) => entry.downloadId === 4)?.error).toBe('NETWORK_FAILED');
  expect(entries.find((entry) => entry.downloadId === 3)?.error).toBe('SERVER_FAILED');
});

it('starts the replacement lookup immediately but waits for persistence before dispatch', async () => {
  const store = openStore();
  const release = Promise.withResolvers<void>();
  const h = harness({
    ...store,
    async save(batch, changed) {
      if (changed.some((entry) => entry.state === 'saved')) {
        await release.promise;
      }
      await store.save(batch, changed);
    },
  });
  const resolve = vi.spyOn(h.effects, 'resolve');
  await h.queue.begin(target, keysFor(13), 'parallel');
  await wait(() => expect(h.starts).toHaveLength(12));
  h.files.get(5)!.state = 'complete';
  const completing = h.queue.changed(5, { state: 'complete', mime: 'image/jpeg' });
  expect(resolve).toHaveBeenCalledTimes(13);
  expect(resolve.mock.calls[12][1].key).toBe('12');
  expect(h.starts).toHaveLength(12);
  release.resolve();
  await completing;
  await wait(() => expect(h.starts[12]?.key).toBe('12'));
  await h.queue.cancel(h.queue.status()!.id);
  expect(h.peak()).toBe(12);
});

it('never dispatches an unpersisted start and continues after a rejected parallel download', async () => {
  const store = openStore();
  const h = harness({
    ...store,
    async prepare(batch, entry) {
      if (entry.key === 'A') {
        throw new Error('Write failed');
      }
      return store.prepare(batch, entry);
    },
  });
  const start = vi.fn(async (url: string) => {
    if (url.endsWith('/B.jpg')) {
      throw new Error('Rejected by Chrome');
    }
    return 11;
  });
  h.effects.start = start;
  h.effects.search = async (id) => ({ id, state: 'complete', mime: 'image/jpeg' });
  await h.queue.begin(target, ['A', 'B', 'C'], 'parallel');
  await wait(() => expect(h.queue.status()).toBeNull());
  expect(start.mock.calls.map(([url]) => url).sort()).toEqual([
    'https://photos.test/B.jpg', 'https://photos.test/C.jpg',
  ]);
  expect(h.counts.at(-1)).toMatchObject({ saved: 1, failed: 2, done: true });
  await new Queue(store, h.effects).restore();
  expect(start).toHaveBeenCalledTimes(2);
});

it('reconciles early parallel events with or without a filename arriving before the ID', async () => {
  const h = harness();
  const first = Promise.withResolvers<number>();
  const second = Promise.withResolvers<number>();
  const search = vi.spyOn(h.effects, 'search');
  const cancel = vi.spyOn(h.effects, 'cancel');
  const start = vi.fn(async (url: string, name: string) => {
    h.starts.push({ key: url, name, id: 0 });
    return url.endsWith('/A.jpg') ? first.promise : second.promise;
  });
  h.effects.start = start;
  await h.queue.begin(target, ['A', 'B'], 'parallel');
  await wait(() => expect(start).toHaveBeenCalledTimes(2));
  const url = 'https://photos.test/A.jpg';
  const name = h.starts.find((item) => item.key === url)!.name;
  expect(await h.queue.filename(40, url, 'image/webp')).toBe(name.replace('.jpg', '.webp'));
  expect((await h.store.load())!.entries[0]).toMatchObject({ downloadId: 40, state: 'transferring' });
  h.files.set(41, { id: 41, state: 'complete', mime: 'image/png' });
  await h.queue.changed(40, { state: 'complete' });
  await h.queue.changed(41, { state: 'complete' });
  first.resolve(40);
  second.resolve(41);
  await wait(() => expect(h.queue.status()).toBeNull());
  expect(search.mock.calls).toEqual([[41]]);
  expect(cancel).not.toHaveBeenCalled();
  expect(h.counts.at(-1)).toMatchObject({ done: true, active: 0, saved: 2 });
  expect(h.batch().entries.map((entry) => entry.format)).toEqual(['webp', 'png']);
});

it('keeps distinct Chrome IDs for entries sharing a URL when filename events arrive early', async () => {
  const h = harness();
  const ids = [Promise.withResolvers<number>(), Promise.withResolvers<number>()];
  const url = 'https://photos.test/shared.jpg';
  const starts: string[] = [];
  h.effects.resolve = async () => ready('shared');
  h.effects.start = async (_, filename) => ids[starts.push(filename) - 1].promise;
  h.effects.search = async (id) => ({ id, state: 'in_progress', mime: 'image/jpeg' });
  await h.queue.begin(target, ['A', 'B'], 'parallel');
  await wait(() => expect(h.queue.status()?.duplicate).toMatchObject({ inProgress: true, multiple: true }));
  expect(starts).toHaveLength(1);
  await answerDuplicates(h.queue, true);
  await wait(() => expect(starts).toHaveLength(2));
  const names = await Promise.all([h.queue.filename(22, url, 'image/jpeg'), h.queue.filename(21, url, 'image/jpeg')]);
  expect(new Set(names)).toEqual(new Set(starts));
  ids[0].resolve(21);
  ids[1].resolve(22);
  await wait(async () => {
    const rows = (await h.store.load())!.entries;
    expect(starts.map((name) => rows.find((entry) => entry.stem + '.jpg' === name)?.downloadId)).toEqual([21, 22]);
  });
  await Promise.all([h.queue.changed(21, { state: 'complete' }), h.queue.changed(22, { state: 'complete' })]);
  expect(h.counts.at(-1)).toMatchObject({ done: true, active: 0, saved: 2 });
});

it('starts the next lookup on completion without a timer or a duplicate dispatch', async () => {
  const h = harness();
  const resolve = vi.spyOn(h.effects, 'resolve');
  await h.queue.begin(target, ['A', 'B', 'C'], 'sequential');
  await wait(() => expect(h.starts).toHaveLength(1));
  // Sequential mode still verifies the actual transfer even with a complete delta.
  await h.queue.changed(1, { state: 'complete', mime: 'image/jpeg' });
  await h.queue.changed(99);
  expect(resolve).toHaveBeenCalledTimes(1);
  await h.finish('A');
  expect(resolve).toHaveBeenCalledTimes(2);
  await h.queue.changed(1);
  await wait(() => expect(h.starts).toHaveLength(2));
  expect(resolve).toHaveBeenCalledTimes(2);
  await h.finish('B');
  expect(resolve).toHaveBeenCalledTimes(3);
  await wait(() => expect(h.starts).toHaveLength(3));
  await h.finish('C');
  expect(h.peak()).toBe(1);
  expect(h.counts.at(-1)).toMatchObject({ done: true, saved: 3 });
});

it('reconciles a completion that arrives before Chrome returns the download ID', async () => {
  const h = harness();
  const first = Promise.withResolvers<number>();
  const start = h.effects.start;
  h.effects.start = (url, name) => url.endsWith('A.jpg') ? first.promise : start(url, name);
  await h.queue.begin(target, ['A', 'B'], 'sequential');
  await wait(async () => expect((await h.store.load())!.entries[0].state).toBe('starting'));
  h.files.set(42, { id: 42, state: 'complete' });
  await h.queue.changed(42);
  expect(h.starts).toHaveLength(0);
  first.resolve(42);
  await wait(() => expect(h.starts[0]?.key).toBe('B'));
  await h.finish('B');
  expect(h.counts.at(-1)).toMatchObject({ saved: 2, done: true });
});

it('resumes bottom up and keeps sequential filenames in order even with a frozen clock', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 0, 2, 3, 4, 5, 6).getTime());
  const h = harness();
  const store = h.store;
  const keys = ['A', 'B', 'C'];
  const batch = await store.create(target, keys, 'sequential', { bottomUp: true });
  expect(keys).toEqual(['A', 'B', 'C']);
  const first = batch.entries[0];
  expect(first.key).toBe('C');
  first.state = 'starting';
  first.stem = await store.prepare(batch, first);
  first.state = 'saved';
  await store.save(batch, [first]);
  await h.queue.restore();
  for (const [index, key] of ['B', 'A'].entries()) {
    await wait(() => expect(h.starts[index]?.key).toBe(key));
    await h.queue.filename(h.starts[index].id, 'https://photos.test/' + key + '.jpg', 'image/jpeg');
    await h.finish(key);
  }
  const stems = [first.stem, ...h.batch().entries.slice(1).map((entry) => entry.stem)];
  expect(new Set(stems).size).toBe(3);
  expect(stems).toEqual(stems.toSorted());
  expect(h.peak()).toBe(1);
});

it('keeps the first sequential save when cancelling the next transfer', async () => {
  const h = harness();
  await h.queue.begin(target, ['A', 'B', 'C'], 'sequential');
  await wait(() => expect(h.starts).toHaveLength(1));
  await h.finish('A');
  await wait(() => expect(h.starts).toHaveLength(2));
  await h.queue.cancel(h.queue.status()!.id);
  expect(h.starts.map((entry) => entry.key)).toEqual(['A', 'B']);
  expect(h.files.get(2)?.state).toBe('interrupted');
  expect(h.batch().entries.map((entry) => entry.state)).toEqual([
    'saved', 'cancelled', 'cancelled',
  ]);
});

it('counts 7 saved, 2 preview-only and 1 failed independently', async () => {
  const h = harness();
  h.effects.resolve = async (_, entry) =>
    entry.position < 2
      ? { kind: 'noHighRes' }
      : entry.position === 2
        ? { kind: 'error' }
        : ready(entry.key);
  h.effects.search = async (id) => ({ id, state: 'complete' });
  await h.queue.begin(
    target,
    Array.from({ length: 10 }, (_, i) => String(i)),
    'parallel',
  );
  await wait(() => expect(h.queue.status()).toBeNull());
  const results = [...h.outputs.values()];
  expect(results.filter((r) => r === 'saved')).toHaveLength(7);
  expect(results.filter((r) => r === 'skipped')).toHaveLength(2);
  expect(results.filter((r) => r === 'failed')).toHaveLength(1);
  expect(h.starts).toHaveLength(7);
  expect(h.counts.at(-1)).toMatchObject({
    total: 10,
    saved: 7,
    skipped: 2,
    failed: 1,
    active: 0,
    done: true,
  });
});

it('cancels pending resolutions, active transfers and late starts, then allows a fresh batch', async () => {
  const h = harness();
  const resolution = Promise.withResolvers<Resolution>();
  const late = Promise.withResolvers<number>();
  const start = h.effects.start;
  h.effects.resolve = async (_, entry) =>
    entry.key === 'C' ? resolution.promise : ready(entry.key);
  h.effects.start = (url, name) => (url.endsWith('D.jpg') ? late.promise : start(url, name));
  const keys = ['A', 'B', 'C', 'D', ...keysFor(10)];
  await h.queue.begin(target, keys, 'parallel');
  await wait(() => expect(h.starts).toHaveLength(10));
  await h.finish('A');
  await wait(() => expect(h.starts).toHaveLength(11));
  await h.queue.cancel(h.queue.status()!.id);
  expect(h.batch().cancelled).toBe(true);
  expect(await h.store.load()).toBeUndefined();
  expect(h.counts.at(-1)).toMatchObject({ done: true, cancelling: true, active: 0, saved: 1 });
  expect(h.effects.abort).toHaveBeenCalledOnce();
  await new Queue(h.store, h.effects).restore();
  late.resolve(98);
  resolution.resolve(ready('C'));
  await wait(() => expect(h.files.get(98)?.state).toBe('interrupted'));
  expect(h.starts).toHaveLength(11);
  expect(h.files.get(h.starts.find((s) => s.key === 'A')!.id)?.state).toBe('complete');
  expect([...h.files.values()].filter((f) => f.state === 'interrupted')).toHaveLength(11);
  expect([...h.outputs.values()]).not.toContain('failed');
  h.effects.start = start;
  h.effects.search = async (id) => ({ id, state: 'complete' });
  await h.queue.begin(target, keys, 'parallel');
  await answerDuplicates(h.queue, true);
  await wait(() => expect(h.queue.status()).toBeNull());
  expect(h.starts).toHaveLength(25);
});

it('clears active download badges on cancellation without touching pending files', async () => {
  const h = harness();
  await h.queue.begin(target, ['active', 'pending'], 'sequential');
  await wait(() => expect(h.outputs.get('active')).toBe('downloading'));
  expect(h.outputs.has('pending')).toBe(false);
  await h.queue.cancel(h.queue.status()!.id);
  expect([...h.outputs.entries()]).toEqual([['active', undefined]]);
  expect(h.queue.status()).toBeNull();
});

it('recovers ambiguous Chrome starts and never restarts a cancelled batch', async () => {
  const h = harness();
  const batch = await h.store.create(target, ['A', 'B'], 'sequential');
  batch.entries[0].state = 'starting';
  await h.store.save(batch, [batch.entries[0]]);
  h.effects.recover = async () => ({ id: 100, state: 'complete', mime: 'image/png' });
  await h.queue.restore();
  await wait(() => expect(h.starts).toHaveLength(1));
  expect(h.starts[0].key).toBe('B');
  expect(h.outputs.get('A')).toBe('saved');
  await h.queue.cancel(batch.id);
  await new Queue(h.store, h.effects).restore();
  expect(h.starts).toHaveLength(1);
});

it('persists attempts before parallel dispatch and recovers a start with no returned ID', async () => {
  const session = sessionStorageMock();
  const h = harness(openStore(session));
  const pending = Promise.withResolvers<number>();
  const dispatched = Promise.withResolvers<string>();
  h.effects.resolve = async () => ({ ...ready('A'), author: '@Photo/Artist' });
  h.effects.start = async (_, filename) => {
    dispatched.resolve(filename);
    return pending.promise;
  };
  await h.queue.begin(target, ['A'], 'parallel', { handleFolder: true });
  const filename = await dispatched.promise;
  const store = openStore(session);
  const [attempt] = (await store.load())!.entries;
  expect(attempt.state).toBe('starting');
  expect(attempt.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(filename).toBe('Photo_Artist/' + attempt.stem + '.jpg');
  expect(JSON.stringify(attempt)).not.toContain('photos.test');
  h.effects.recover = async () => ({ id: 51, state: 'in_progress', mime: 'image/png' });
  const after = new Queue(store, h.effects);
  const start = vi.spyOn(h.effects, 'start');
  await after.restore();
  expect(await after.filename(51, 'https://photos.test/A.jpg', 'image/png')).toBe(
    filename.replace('.jpg', '.png'),
  );
  await after.changed(51, { state: 'complete' });
  expect(h.batch().entries[0]).toMatchObject({
    downloadId: 51, format: 'png', stem: attempt.stem, state: 'saved',
  });
  await new Queue(store, h.effects).restore();
  expect(start).not.toHaveBeenCalled();
});

it('applies events received during parallel recovery once and rechecks the active ID', async () => {
  const h = harness();
  const batch = await h.store.create(target, ['A', 'B'], 'parallel');
  for (const entry of batch.entries) {
    entry.state = 'transferring';
    entry.downloadId = entry.position + 1;
  }
  await h.store.save(batch, batch.entries);
  const lookup = Promise.withResolvers<Transfer>();
  h.effects.search = vi.fn(async (id) => id === 1 ? lookup.promise : { id, state: 'complete' as const });
  const restoring = h.queue.restore();
  await wait(() => expect(h.effects.search).toHaveBeenCalledTimes(2));
  const event = { state: 'complete' as const, mime: 'image/png' };
  const changes = [h.queue.changed(1, event), h.queue.changed(2, event)];
  lookup.resolve({ id: 1, state: 'in_progress' });
  await Promise.all([restoring, ...changes]);
  expect(h.counts.at(-1)).toMatchObject({ done: true, saved: 2, active: 0 });
  expect(h.effects.search).toHaveBeenCalledTimes(2);
  expect(h.starts).toHaveLength(0);
});

it('cancels during a parallel start checkpoint and ignores its late return in the next batch', async () => {
  const store = openStore();
  const preparing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const h = harness({
    ...store,
    async prepare(batch, entry) {
      const stem = await store.prepare(batch, entry);
      if (entry.key === 'A') {
        preparing.resolve();
        await release.promise;
      }
      return stem;
    },
  });
  await h.queue.begin(target, ['A', 'B'], 'parallel');
  await preparing.promise;
  await wait(() => expect(h.starts[0]?.key).toBe('B'));
  const id = h.queue.status()!.id;
  await h.queue.cancel(id);
  expect(h.counts.at(-2)).toMatchObject({ id, cancelling: true, done: false });
  expect(h.counts.at(-1)).toMatchObject({ id, cancelling: true, done: true, active: 0 });
  expect(h.batch().entries.every((entry) => entry.state === 'cancelled')).toBe(true);
  await h.queue.begin(target, ['C'], 'parallel');
  release.resolve();
  await wait(() => expect(h.starts[1]?.key).toBe('C'));
  await h.finish('C');
  expect(h.starts.map((s) => s.key)).toEqual(['B', 'C']);
  expect(h.counts.at(-1)).toMatchObject({ saved: 1, done: true, cancelling: false });
});

it('cancels every other live ID promptly while one parallel cancellation check is slow', async () => {
  const h = harness();
  const search = vi.spyOn(h.effects, 'search');
  await h.queue.begin(target, keysFor(13), 'parallel');
  await wait(() => expect(search).toHaveBeenCalledTimes(12));
  const last = Promise.withResolvers<Transfer>();
  search.mockImplementation(async (id) => id === 1 ? last.promise : h.files.get(id));
  const cancelling = h.queue.cancel(h.queue.status()!.id);
  await wait(() => expect([...h.files.values()].filter((file) => file.state === 'interrupted')).toHaveLength(11));
  expect(h.queue.status()).toMatchObject({ cancelling: true, done: false });
  last.resolve({ id: 1, state: 'complete', mime: 'image/jpeg' });
  await cancelling;
  expect(h.counts.at(-1)).toMatchObject({ saved: 1, done: true, active: 0, cancelling: true });
  expect(h.starts).toHaveLength(12);
});

it('restores a partially saved session queue in order and drops it on completion', async () => {
  const session = sessionStorageMock();
  const store = openStore(session);
  const batch = await store.create(target, ['A', 'B', 'C'], 'sequential', { bottomUp: true });
  expect(await session.get('queue:5')).toMatchObject({ 'queue:5': { id: batch.id, keys: ['C', 'B', 'A'] } });
  const [saved, active] = batch.entries;
  saved.state = 'saved';
  active.state = 'transferring';
  active.downloadId = 22;
  await store.save(batch, [saved, active]);
  const h = harness(openStore(session));
  h.files.set(22, { id: 22, state: 'in_progress' });
  await h.queue.restore();
  expect(h.starts).toHaveLength(0);
  expect(h.queue.status()).toMatchObject({ active: 1, saved: 1, total: 3 });
  h.files.get(22)!.state = 'complete';
  await h.queue.changed(22);
  await wait(() => expect(h.starts[0]?.key).toBe('A'));
  await h.finish('A');
  expect(await store.load()).toBeUndefined();
  expect(h.batch().entries.map((entry) => entry.state)).toEqual(['saved', 'saved', 'saved']);
});

it('stops instead of repeating an unconfirmed sequential start after restart', async () => {
  const h = harness();
  const batch = await h.store.create(target, ['A', 'B'], 'sequential');
  batch.entries[0].state = 'starting';
  await h.store.save(batch, [batch.entries[0]]);
  await h.queue.restore();
  expect(h.starts).toHaveLength(0);
  expect(h.counts.at(-1)).toMatchObject({ done: true, failed: 1, saved: 0 });
});

it('honors cancellation while the worker is still restoring its batch', async () => {
  const h = harness();
  const batch = await h.store.create(target, ['A', 'B'], 'sequential');
  const restored = Promise.withResolvers<Batch>();
  const queue = new Queue({ ...h.store, load: () => restored.promise }, h.effects);
  const resolve = vi.spyOn(h.effects, 'resolve');
  const restoring = queue.restore();
  const stopping = queue.cancel(batch.id);
  restored.resolve(batch);
  await Promise.all([restoring, stopping]);
  await new Queue(h.store, h.effects).restore();
  expect(resolve).not.toHaveBeenCalled();
  expect(h.starts).toHaveLength(0);
  expect(h.batch().cancelled).toBe(true);
  expect(await h.store.load()).toBeUndefined();
});

it.each([false, true])('stops after a Chrome cancellation (restart %s)', async (restart) => {
  const h = harness();
  await h.queue.begin(target, keysFor(14), 'parallel');
  await wait(async () =>
    expect((await h.store.load())!.entries.filter((entry) => entry.state === 'transferring')).toHaveLength(12),
  );
  h.files.set(2, { id: 2, state: 'interrupted', error: 'USER_CANCELED' });
  const report = vi.spyOn(h.effects, 'report');
  if (restart) {
    await new Queue(h.store, h.effects).restore();
  } else {
    await h.queue.changed(2);
  }
  await new Queue(h.store, h.effects).restore();
  expect(h.starts).toHaveLength(12);
  expect([...h.files.values()].every((file) => file.state === 'interrupted')).toBe(true);
  const cleared = report.mock.calls.filter(([, , result]) => result === undefined);
  expect(cleared.map(([, entry]) => entry.key).sort()).toEqual(keysFor(12).sort());
  expect(h.counts.at(-1)).toMatchObject({ active: 0, cancelling: true, done: true });
});

it('closes the dispatch gate when cancel arrives during the start-attempt write', async () => {
  const store = openStore();
  const waiting = Promise.withResolvers<void>();
  const written = Promise.withResolvers<void>();
  const h = harness({
    ...store,
    async prepare(batch, entry) {
      expect(entry.state).toBe('starting');
      waiting.resolve();
      await written.promise;
      return store.prepare(batch, entry);
    },
  });
  await h.queue.begin(target, ['A', 'B'], 'sequential');
  await waiting.promise;
  const done = h.queue.cancel(h.queue.status()!.id);
  written.resolve();
  await done;
  expect(h.starts).toHaveLength(0);
  expect(h.batch().entries.map((entry) => entry.state)).toEqual([
    'cancelled',
    'cancelled',
  ]);
});

it.each([false, true])('stops a sequential batch on interruption (restart %s)', async (restart) => {
  const h = harness();
  const resolve = vi.spyOn(h.effects, 'resolve');
  await h.queue.begin(target, ['A', 'B', 'C'], 'sequential');
  await wait(() => expect(h.starts).toHaveLength(1));
  await h.finish('A');
  await wait(async () => expect((await h.store.load())!.entries[1].state).toBe('transferring'));
  h.files.set(2, { id: 2, state: 'interrupted', error: 'SERVER_FAILED' });
  if (restart) {
    await new Queue(h.store, h.effects).restore();
  } else {
    await h.queue.changed(2);
  }
  await new Queue(h.store, h.effects).restore();
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(h.starts.map((entry) => entry.key)).toEqual(['A', 'B']);
  expect([...h.outputs.values()]).toEqual(['saved', 'failed']);
  expect(h.counts.at(-1)).toMatchObject({ active: 0, saved: 1, failed: 1, done: true });
  expect(h.batch().entries.map((entry) => entry.state)).toEqual([
    'saved', 'failed', 'cancelled',
  ]);
});

it.each(['error', 'unavailable', 'cancelled', 'start'] as const)(
  'ends a sequential batch when the first image cannot start (%s)',
  async (reason) => {
    const h = harness();
    if (reason === 'start') {
      h.effects.start = async () => {
        throw new Error('Chrome rejected the download');
      };
    } else {
      h.effects.resolve = async () => ({ kind: reason });
    }
    const resolve = vi.spyOn(h.effects, 'resolve');
    await h.queue.begin(target, ['A', 'B'], 'sequential');
    await wait(() => expect(h.queue.status()).toBeNull());
    await new Queue(h.store, h.effects).restore();
    expect(resolve).toHaveBeenCalledOnce();
    expect(h.batch().entries.map((entry) => entry.state)).toEqual([
      reason === 'cancelled' ? 'cancelled' : 'failed', 'cancelled',
    ]);
  },
);

it('continues sequentially past a preview-only image', async () => {
  const h = harness();
  h.effects.resolve = async (_, entry) => entry.key === 'A' ? { kind: 'noHighRes' } : ready(entry.key);
  await h.queue.begin(target, ['A', 'B'], 'sequential');
  await wait(() => expect(h.starts[0]?.key).toBe('B'));
  await h.finish('B');
  expect(h.counts.at(-1)).toMatchObject({ done: true, saved: 1, skipped: 1, failed: 0 });
});

it('saves 5,000 unique parallel names under a frozen clock with bounded work and accurate progress', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 0, 2, 3, 4, 5).getTime());
  const session = sessionStorageMock();
  const h = harness(openStore(session));
  const names = new Set<string>();
  const completion = Promise.withResolvers<Progress>();
  let started = 0;
  let active = 0;
  let peak = 0;
  h.effects.start = async (_, name) => {
    names.add(name);
    peak = Math.max(peak, ++active);
    return ++started;
  };
  h.effects.search = async (id) => {
    active--;
    return { id, state: 'complete', mime: 'image/jpeg' };
  };
  h.effects.notify = (progress) => {
    h.counts.push(progress);
    if (progress.done) {
      completion.resolve(progress);
    }
  };
  await h.queue.begin(target, keysFor(5000), 'parallel');
  expect(await completion.promise).toMatchObject({
    saved: 5000, failed: 0, skipped: 0, total: 5000, active: 0, done: true,
  });
  expect(started).toBe(5000);
  expect(peak).toBeLessThanOrEqual(12);
  expect(active).toBe(0);
  expect(h.counts[0]).toMatchObject({ active: 12, saved: 0, done: false });
  expect(h.counts.length).toBeLessThan(200);
  expect(h.counts.filter((p) => p.done)).toHaveLength(1);
  expect(h.counts.every((p, i) => p.active <= 12 && (!i || p.saved >= h.counts[i - 1].saved))).toBe(true);
  expect(names.size).toBe(5000);
  expect([...names]).toEqual([...names].sort());
  expect(h.outputs.size).toBe(5000);
  expect(await openStore(session).load()).toBeUndefined();
  const entries = h.batch().entries;
  expect(entries.length).toBe(5000);
  expect(entries.every((entry) => entry.state === 'saved' && names.has(entry.stem + '.jpg'))).toBe(true);
  expect(new Set(entries.map((entry) => entry.downloadId)).size).toBe(5000);
  now.mockReturnValue(0);
  expect(await nextStem(openStores(session), target.source.handle)).toBe('UserHandle 260102030410000');
  const keys = await session.getKeys();
  const buckets = keys.filter((key) => key.startsWith('saved:'));
  expect(keys.filter((key) => !key.startsWith('saved:'))).toEqual(['clock:userhandle']);
  expect(buckets.length).toBeLessThanOrEqual(256);
  expect(Object.values(await session.get(buckets)).flat()).toHaveLength(5000);
}, 20000);
