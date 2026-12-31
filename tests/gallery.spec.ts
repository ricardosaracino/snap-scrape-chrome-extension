import { expect, it } from 'vitest';
import { Gallery } from '../src/gallery';
import { type Post } from '../src/model';

function post(id: string, count = 10): Post {
  return {
    id,
    title: 'Post ' + id,
    author: 'UserHandle',
    images: Array.from({ length: count }, (_, position) => ({
      id: id + (position + 1),
      position,
      thumbnail: `https://photos.test/${id}/${position}.jpg`,
    })),
  };
}

it('keeps page elements and adapter links out of new and refreshed groups', () => {
  const gallery = new Gallery();
  const found = { ...post('A', 1), anchor: {}, permalink: 'https://photos.test/post?token=private' };
  gallery.merge([found]);
  gallery.merge([{ ...found, title: 'Updated', author: 'New author' }]);
  expect(gallery.groups.get('A')).toEqual({
    id: 'A', title: 'Updated', author: 'New author', images: [expect.objectContaining({ id: 'A1' })],
  });
});

it('publishes metadata and position changes without disturbing pending or completed lookups', () => {
  const gallery = new Gallery();
  const group = { ...post('A', 2), postedAt: '2025-09-14', liked: true };
  group.images[0].candidates = [group.images[0].thumbnail];
  gallery.merge([group]);
  const current = gallery.groups.get('A')!;
  const first = current.images[0];
  const { candidates } = first;
  first.fileSize = 2048;
  first.originalSize = { width: 1024, height: 768 };
  first.selected = true;
  first.result = 'saved';
  const copy = structuredClone(group);
  expect(gallery.merge([copy])).toEqual([]);
  copy.liked = false;
  expect(gallery.merge([copy])).toEqual([current]);
  expect(current.liked).toBe(false);
  copy.images[0].position = 2;
  expect(gallery.merge([copy])).toEqual([current]);
  expect(current.images[1]).toBe(first);
  expect(first.candidates).toBe(candidates);
  expect(first).toMatchObject({
    fileSize: 2048, originalSize: { width: 1024, height: 768 }, selected: true, result: 'saved',
  });
  copy.images[0].originalSize = { width: 422, height: 456 };
  expect(gallery.merge([copy])).toEqual([current]);
  expect(first.originalSize).toEqual(copy.images[0].originalSize);
  expect(gallery.merge([structuredClone(copy)])).toEqual([]);
});

it('keeps original dimensions across preview changes and clears them for a replacement file', () => {
  const gallery = new Gallery();
  const group = post('A', 1);
  const image = group.images[0];
  image.candidates = ['https://photos.test/first.jpg'];
  gallery.merge([group]);
  const item = gallery.groups.get('A')!.images[0];
  item.originalSize = { width: 422, height: 456 };
  item.fileSize = 100;
  image.thumbnail = 'https://photos.test/another-preview.jpg';
  gallery.merge([group]);
  expect(item.originalSize).toEqual({ width: 422, height: 456 });
  expect(item.fileSize).toBe(100);
  image.candidates = ['https://photos.test/second.jpg'];
  gallery.merge([group]);
  expect(item.originalSize).toBeUndefined();
  expect(item.fileSize).toBeUndefined();
  delete image.candidates;
  gallery.merge([group]);
  expect(item.candidates).toBeUndefined();
});

it('rejects a stale selection and only checks known originals for a multi-image download', () => {
  const gallery = new Gallery();
  const group = post('A', 5);
  for (const image of group.images) {
    image.candidates = [image.thumbnail];
  }
  group.images[2].previewOnly = true;
  group.images[3].candidates?.push('https://photos.test/alternate.jpg');
  gallery.merge([group]);
  const [saved, direct, preview, ambiguous] = gallery.groups.get('A')!.images;
  saved.result = 'saved';
  expect(gallery.verify([direct.key])).toEqual({ saved: [], links: [] });
  expect(gallery.verify([saved.key, direct.key, 'missing'])).toBeNull();
  expect(gallery.verify([direct.key, preview.key, ambiguous.key, saved.key])).toEqual({
    saved: [saved.key], links: [[direct.key, direct.thumbnail]],
  });
});

it('starts empty and Select all only includes images already discovered', () => {
  const gallery = new Gallery();
  gallery.merge([post('A', 2)]);
  expect(gallery.autoSelect).toBe(false);
  expect(gallery.selection()).toEqual([]);
  gallery.select({ type: 'select', selected: true });
  gallery.merge([post('A', 3), post('B', 2)]);
  expect(gallery.selection().map((key) => gallery.items.get(key)!.id)).toEqual(['A1', 'A2']);
});

it('ignores malformed links without losing the remaining images or replacing valid post metadata', () => {
  const gallery = new Gallery();
  const group = post('A', 3);
  group.images[0].thumbnail = 'broken link';
  group.images[1].candidates = ['bad URL', 'https://photos.test/full.gif'];
  group.images[2].thumbnail = 'https://photos.test/photo.jpeg?format=unknown';
  gallery.merge([group]);
  const invalid = { ...group, title: 'Invalid', images: [group.images[0]] };
  gallery.merge([invalid, { ...invalid, id: 'B' }]);
  expect(gallery.order).toEqual(['A']);
  expect(gallery.groups.get('A')?.title).toBe('Post A');
  expect([...gallery.items.values()].map(({ id, isGif }) => [id, !!isGif])).toEqual([
    ['A2', true],
    ['A3', false],
  ]);
});

it('identifies GIF thumbnails and originals and clears the flag when a source changes', () => {
  const gallery = new Gallery();
  const group = post('A', 4);
  const [file, query, preview, normal] = group.images;
  file.thumbnail = 'https://photos.test/picture.GIF?token=abc';
  query.thumbnail = 'https://photos.test/picture?format=gif&name=small';
  preview.candidates = ['https://photos.test/full.gif'];
  normal.thumbnail = 'https://photos.test/gifts.png?ref=other.gif';
  gallery.merge([group]);
  const images = gallery.groups.get('A')!.images;
  expect(images.map((image) => !!image.isGif)).toEqual([true, true, true, false]);
  gallery.select({ type: 'select', selected: true });
  gallery.merge([post('A', 4)]);
  expect(images.some((image) => image.isGif)).toBe(false);
  expect(gallery.selection()).toHaveLength(4);
});

it('preserves selections and results when posts remount and earlier posts arrive', () => {
  const gallery = new Gallery();
  gallery.autoSelect = true;
  const a = post('A');
  const b = post('B');
  gallery.merge([b]);
  const [key] = gallery.selection();
  gallery.select({ type: 'select', keys: [key], selected: false });
  gallery.items.get(key)!.result = 'failed';
  gallery.merge([post('C')]);
  b.images[0].thumbnail += '?v=2';
  gallery.merge([a, b]);
  gallery.merge([a, b]);
  expect(gallery.order).toEqual(['A', 'B', 'C']);
  expect(gallery.items.size).toBe(30);
  expect(gallery.items.get(key)).toMatchObject({
    selected: false,
    result: 'failed',
    thumbnail: b.images[0].thumbnail,
  });
  gallery.merge([post('B', 11)]);
  expect(gallery.selection()).toHaveLength(30);
  expect(gallery.items.get(JSON.stringify(['B', 'B11']))?.selected).toBe(true);
});

it('only applies changes to automatic selection to images discovered afterward', () => {
  const gallery = new Gallery();
  gallery.autoSelect = true;
  gallery.merge([post('A', 2)]);
  const [first, second] = gallery.selection();
  gallery.select({ type: 'select', keys: [second], selected: false });
  gallery.autoSelect = false;
  expect(gallery.selection()).toEqual([first]);
  gallery.merge([post('A', 3), post('B', 2)]);
  expect(gallery.selection()).toEqual([first]);
  gallery.select({ type: 'select', post: 'B', selected: true });
  gallery.merge([post('B', 3)]);
  const selected = gallery.selection();
  expect(selected).toHaveLength(3);
  gallery.autoSelect = true;
  expect(gallery.selection()).toEqual(selected);
  gallery.merge([post('A', 4), post('B', 3), post('C', 2)]);
  expect([...gallery.items.values()].filter((item) => item.selected).map((item) => item.id))
    .toEqual(['A1', 'B1', 'B2', 'A4', 'C1', 'C2']);
});

it.each([true, false])(
  'keeps Select new images set to %s when clearing a post or the whole feed',
  (enabled) => {
    const gallery = new Gallery();
    gallery.autoSelect = enabled;
    gallery.merge([post('A', 2)]);
    gallery.select({ type: 'select', selected: true });
    gallery.select({ type: 'select', post: 'A', selected: false });
    expect(gallery.autoSelect).toBe(enabled);
    gallery.select({ type: 'select', selected: true });
    gallery.select({ type: 'select', selected: false });
    expect(gallery.autoSelect).toBe(enabled);
    expect(gallery.selection()).toEqual([]);

    gallery.merge([post('A', 3), post('B', 2)]);
    const selected = gallery.selection().map((key) => gallery.items.get(key)!.id);
    expect(selected).toEqual(enabled ? ['A3', 'B1', 'B2'] : []);
  },
);

it('freezes 47 of 50 and appends ten selected images only to the gallery', () => {
  const gallery = new Gallery();
  gallery.autoSelect = true;
  gallery.merge(['A', 'B', 'C', 'D', 'E'].map((id) => post(id)));
  gallery.select({ type: 'select', keys: gallery.selection().slice(0, 3), selected: false });
  const frozen = gallery.selection();
  gallery.merge([post('F')]);
  expect(frozen).toHaveLength(47);
  expect(gallery.selection()).toHaveLength(57);
  expect(gallery.items.size).toBe(60);
});

it('clears only successful batch items and keeps new selections through a rescan', () => {
  const gallery = new Gallery();
  gallery.autoSelect = true;
  gallery.merge([post('A', 4)]);
  const [saved, failed, skipped, pending] = gallery.selection();
  const update = { type: 'result', session: 'feed' } as const;
  gallery.applyResult({ ...update, key: failed, result: 'failed' });
  gallery.applyResult({ ...update, key: skipped, result: 'skipped' });
  gallery.merge([post('A', 5)]);
  const added = gallery.selection()[4];
  gallery.applyResult({ ...update, key: saved, result: 'saved' });
  gallery.merge([post('A', 5)]);
  expect(gallery.selection()).toEqual([failed, skipped, pending, added]);
  expect(gallery.items.get(saved)).toMatchObject({ selected: false, result: 'saved' });
  expect(gallery.autoSelect).toBe(true);

  gallery.applyResult({ ...update, key: failed, result: 'saved' });
  expect(gallery.selection()).toEqual([skipped, pending, added]);
  gallery.select({ type: 'select', keys: [saved], selected: true });
  gallery.applyResult({ ...update, key: saved, result: 'saved' });
  expect(gallery.selection()).toEqual([saved, skipped, pending, added]);
});

it('restores only missing badges without clearing picks or replacing live results', () => {
  const gallery = new Gallery();
  const group = post('A', 5);
  group.images[4].previewOnly = true;
  gallery.merge([group]);
  gallery.select({ type: 'select', selected: true });
  const keys = gallery.selection();
  const [saved, active, failed, skipped] = keys;
  const update = { type: 'result', session: 'feed' } as const;
  gallery.applyResult({ ...update, key: active, result: 'downloading' });
  gallery.applyResult({ ...update, key: failed, result: 'failed' });
  gallery.applyResult({ ...update, key: skipped, result: 'skipped' });
  expect(gallery.restoreSaved([...keys, saved, 'missing']).map((item) => item.key)).toEqual([saved]);
  expect(gallery.restoreSaved(keys)).toEqual([]);
  expect([...gallery.items.values()].map((item) => item.result)).toEqual([
    'saved', 'downloading', 'failed', 'skipped', undefined,
  ]);
  expect(gallery.selection()).toEqual(keys);
});

it('protects downloads from bulk, post and range selections until they finish', () => {
  const gallery = new Gallery();
  gallery.merge([post('A', 3)]);
  const [active, retry, other] = gallery.groups.get('A')!.images;
  const update = { type: 'result', session: 'feed' } as const;
  gallery.select({ type: 'select', keys: [active.key], selected: true });
  for (const key of [active.key, retry.key]) {
    gallery.applyResult({ ...update, key, result: 'downloading' });
  }
  gallery.merge([post('A', 3)]);
  for (const scope of [{}, { post: 'A' }, { keys: [active.key, retry.key, other.key] }]) {
    gallery.select({ type: 'select', ...scope, selected: true });
    expect(gallery.selection()).toEqual([active.key, other.key]);
    gallery.select({ type: 'select', ...scope, selected: false });
    expect(gallery.selection()).toEqual([active.key]);
  }
  gallery.applyResult({ ...update, key: active.key, result: 'saved' });
  gallery.applyResult({ ...update, key: retry.key, result: 'failed' });
  expect(gallery.selection()).toEqual([]);
  gallery.select({ type: 'select', selected: true });
  expect(gallery.selection()).toEqual([active.key, retry.key, other.key]);
});

it.each(['failed', 'skipped'] as const)('reports a repeated %s result so a pending retry unlocks', (result) => {
  const gallery = new Gallery();
  gallery.merge([post('A', 1)]);
  const [item] = gallery.groups.get('A')!.images;
  const update = { type: 'result', session: 'feed', key: item.key, result, reason: 'Unavailable' } as const;
  gallery.applyResult(update);
  expect(gallery.applyResult(update)).toMatchObject({ previous: result, clearSelection: false });
});

it('deselects declined duplicates without replacing a badge or changing other picks', () => {
  const gallery = new Gallery();
  gallery.autoSelect = true;
  gallery.merge([post('A', 4)]);
  const [saved, otherTab, failed, pending] = gallery.selection();
  const update = { type: 'result', session: 'feed' } as const;
  gallery.applyResult({ ...update, key: saved, result: 'saved' });
  gallery.applyResult({ ...update, key: failed, result: 'failed', reason: 'Unavailable' });
  gallery.select({ type: 'select', keys: [saved], selected: true });
  for (const key of [saved, otherTab, failed]) {
    gallery.applyResult({ ...update, key, result: 'declined' });
  }
  gallery.merge([post('A', 4)]);
  expect(gallery.selection()).toEqual([pending]);
  expect(gallery.items.get(saved)?.result).toBe('saved');
  expect(gallery.items.get(otherTab)?.result).toBeUndefined();
  expect(gallery.items.get(failed)).toMatchObject({ result: 'failed', reason: 'Unavailable' });
  expect(gallery.autoSelect).toBe(true);
});

it('clears a selection made while a download was running without changing other picks', () => {
  const gallery = new Gallery();
  gallery.merge([post('A', 2)]);
  const [first, second] = gallery.groups.get('A')!.images;
  gallery.applyResult({ type: 'result', session: 'feed', key: first.key, result: 'failed' });
  gallery.applyResult({ type: 'result', session: 'feed', key: first.key });
  gallery.select({ type: 'select', selected: true });
  gallery.applyResult({ type: 'result', session: 'feed', key: first.key, result: 'saved' });
  expect(first).toMatchObject({ selected: false, result: 'saved' });
  expect(gallery.selection()).toEqual([second.key]);
});

it('inserts a newly discovered neighbor ahead of unmounted later posts', () => {
  const gallery = new Gallery();
  gallery.merge([post('A'), post('C'), post('D')]);
  gallery.merge([post('B')], ['A', 'B']);
  expect(gallery.order).toEqual(['A', 'B', 'C', 'D']);
  const order = gallery.order;
  expect(gallery.merge([post('B')], ['A', 'B'])).toEqual([]);
  expect(gallery.order).toBe(order);
  expect(gallery.merge([], ['B', 'A'])).toEqual([]);
  expect(gallery.order).toEqual(['B', 'A', 'C', 'D']);
});

it('keeps selection in page order when a complete scan reorders posts', () => {
  const gallery = new Gallery();
  gallery.autoSelect = true;
  gallery.merge([post('A', 2), post('B', 1)], ['A', 'missing', 'B', 'A']);
  const [first, second, third] = gallery.selection();
  gallery.select({ type: 'select', keys: [first], selected: false });
  gallery.merge([post('B', 1)], ['missing', 'B', 'A', 'B']);
  expect(gallery.order).toEqual(['B', 'A']);
  expect(gallery.selection()).toEqual([third, second]);
});

it('merges 5,000 images twice and applies bulk selection to every row', () => {
  const gallery = new Gallery();
  const posts = Array.from({ length: 500 }, (_, i) => post(String(i)));
  expect(gallery.merge(posts)).toHaveLength(500);
  const order = gallery.order;
  expect(gallery.merge(structuredClone(posts))).toEqual([]);
  expect(gallery.order).toBe(order);
  expect(gallery.items.size).toBe(5000);
  gallery.select({ type: 'select', selected: false });
  expect(gallery.selection()).toHaveLength(0);
  gallery.select({ type: 'select', selected: true });
  expect(gallery.selection()).toHaveLength(5000);
});
