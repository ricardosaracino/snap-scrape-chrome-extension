import { afterEach, expect, it, vi } from 'vitest';
import { type Adapter, context } from '../src/adapters/common';
import { FileSizes } from '../src/file-sizes';
import { type Item } from '../src/model';

const adapter: Adapter = {
  context: context('generic', new URL('https://photos.test/'), 'Albums'),
  supported: true,
  discover: () => [],
  resolve: async () => ({ kind: 'cancelled' }),
};

function photo(key: string, name = key): Item {
  const thumbnail = 'https://photos.test/' + name + '.jpg';
  return { key, id: key, position: 0, post: 'album', thumbnail, candidates: [thumbnail], selected: false };
}

function response(size: number) {
  return new Response(null, { headers: { 'Content-Length': String(size), 'Content-Type': 'image/jpeg' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('shares a single header lookup for identical originals across rows and rescans', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response(2400));
  vi.stubGlobal('fetch', fetch);
  const report = vi.fn();
  const sizes = new FileSizes(adapter, report);
  const items = new Map(['a', 'b', 'c'].map((key) => [key, photo(key, 'same')]));
  sizes.update(['a', 'b'], items);
  await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2));
  sizes.update(['b', 'c'], items);
  await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(3));
  expect(fetch).toHaveBeenCalledExactlyOnceWith('https://photos.test/same.jpg',
    expect.objectContaining({ method: 'HEAD', referrerPolicy: 'no-referrer', redirect: 'error' }));
  expect([...items.values()].map((item) => item.fileSize)).toEqual([2400, 2400, 2400]);
  sizes.stop();
});

it('evicts old URL lookups on long feeds without losing measurements on the original tiles', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response(1000));
  vi.stubGlobal('fetch', fetch);
  const report = vi.fn();
  const sizes = new FileSizes(adapter, report);
  const keys = Array.from({ length: 513 }, (_, index) => String(index));
  const items = new Map(keys.map((key) => [key, photo(key)]));
  sizes.update(keys.toReversed(), items);
  await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(513));
  items.set('recent', photo('recent', '512'));
  items.set('old', photo('old', '0'));
  sizes.update(['recent', 'old', '0'], items);
  await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(515));
  expect(fetch).toHaveBeenCalledTimes(514);
  expect(fetch.mock.lastCall?.[0]).toBe(items.get('0')!.thumbnail);
  expect(items.get('0')!.fileSize).toBe(1000);
  sizes.stop();
});

it('ignores late sizes for replaced originals and stopped sessions', async () => {
  const first = Promise.withResolvers<Response>();
  const last = Promise.withResolvers<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(response(3000))
    .mockReturnValueOnce(last.promise);
  vi.stubGlobal('fetch', fetch);
  const report = vi.fn();
  const sizes = new FileSizes(adapter, report);
  const item = photo('a');
  const items = new Map([['a', item], ['b', photo('b')]]);
  sizes.update(['a'], items);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  item.candidates = ['https://photos.test/new.jpg'];
  first.resolve(response(1000));
  sizes.update(['a'], items);
  await vi.waitFor(() => expect(report).toHaveBeenCalledExactlyOnceWith('a', 3000));
  sizes.update(['b'], items);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  sizes.stop();
  expect(fetch.mock.calls[2][1]?.signal?.aborted).toBe(true);
  last.resolve(response(4000));
  sizes.update(['b'], items);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(report).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(3);
});
