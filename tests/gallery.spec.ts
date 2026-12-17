import { expect, it } from 'vitest';
import { Gallery } from '../src/gallery';
import { type Post } from '../src/model';

export function post(id: string, count = 10): Post {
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

it('starts empty and Select all only includes images already discovered', () => {
  const gallery = new Gallery();
  gallery.merge([post('A', 2)]);
  expect(gallery.autoSelect).toBe(false);
  expect(gallery.selection()).toEqual([]);
  gallery.select({ type: 'select', selected: true });
  gallery.merge([post('A', 3), post('B', 2)]);
  expect(gallery.selection().map((key) => gallery.items.get(key)!.id)).toEqual(['A1', 'A2']);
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

it('turns off automatic selection only when deselecting the whole feed', () => {
  const gallery = new Gallery();
  gallery.autoSelect = true;
  gallery.merge([post('A', 2)]);
  gallery.select({ type: 'select', post: 'A', selected: false });
  expect(gallery.autoSelect).toBe(true);
  gallery.select({ type: 'select', selected: true });
  gallery.select({ type: 'select', selected: false });
  gallery.merge([post('A', 3)]);
  expect(gallery.autoSelect).toBe(false);
  expect(gallery.selection()).toEqual([]);

  gallery.select({ type: 'select', selected: true });
  gallery.merge([post('B', 2)]);
  expect(gallery.autoSelect).toBe(false);
  expect(gallery.selection()).toHaveLength(3);
  expect(gallery.groups.get('B')!.images.every((item) => !item.selected)).toBe(true);
});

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

it('inserts a newly discovered neighbor ahead of unmounted later posts', () => {
  const gallery = new Gallery();
  gallery.merge([post('A'), post('C'), post('D')]);
  gallery.merge([post('B')], ['A', 'B']);
  expect(gallery.order).toEqual(['A', 'B', 'C', 'D']);
});

it('merges 5,000 images twice and applies bulk selection to every row', () => {
  const gallery = new Gallery();
  const posts = Array.from({ length: 500 }, (_, i) => post(String(i)));
  gallery.merge(posts);
  gallery.merge(posts);
  expect(gallery.items.size).toBe(5000);
  gallery.select({ type: 'select', selected: false });
  expect(gallery.selection()).toHaveLength(0);
  gallery.select({ type: 'select', selected: true });
  expect(gallery.selection()).toHaveLength(5000);
});
