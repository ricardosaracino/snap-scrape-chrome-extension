import {
  itemKey,
  parseImageUrl,
  urlFormat,
  type DuplicateCheck,
  type Group,
  type Item,
  type Post,
  type ResultUpdate,
  type Selection,
} from './model';

export class Gallery {

  readonly groups = new Map<string, Group>();

  readonly items = new Map<string, Item>();

  order: string[] = [];

  autoSelect = false;

  merge(posts: Post[], mountedOrder: string[] = posts.map((post) => post.id)) {

    const changed = new Set<Group>();

    // DOM anchors and adapter links stay on the page, outside the gallery.
    for (const { id, title, author, images } of posts) {
      if (!id) {
        continue;
      }

      let group: Group | undefined;

      for (const media of images) {
        if (!media.id || !Number.isFinite(media.position) || media.position < 0) {
          continue;
        }

        const thumbnail = parseImageUrl(media.thumbnail);

        if (!thumbnail) {
          continue;
        }

        // An empty or invalid scan must not replace a valid post's metadata.
        if (!group) {
          group = this.groups.get(id);

          if (group) {
            group.title = title;
            group.author = author;
          } else {
            group = { id, title, author, images: [] };
            this.groups.set(id, group);
          }

          changed.add(group);
        }

        const key = itemKey(id, media.id);

        const item = this.items.get(key);

        // The panel receives the thumbnail, but the original may have a different format.
        const isGif =
          urlFormat(thumbnail) === 'gif' ||
          media.candidates?.some((url) => url !== media.thumbnail && urlFormat(url) === 'gif');

        if (item) {
          // The same gallery slot can acquire a different original during a rescan.
          const changedOriginal =
            item.previewOnly !== media.previewOnly ||
            item.candidates?.length !== media.candidates?.length ||
            item.candidates?.some((url, index) => url !== media.candidates?.[index]);

          if (
            changedOriginal ||
            (item.thumbnail !== media.thumbnail && !media.candidates?.length)
          ) {
            item.originalSize = undefined;
          }

          if (changedOriginal || item.thumbnail !== media.thumbnail) {
            item.fileSize = undefined;
          }

          Object.assign(item, media, { isGif });
        } else {
          const next = { ...media, key, post: id, selected: this.autoSelect, isGif };

          this.items.set(key, next);
          group.images.push(next);
        }
      }
    }

    for (const group of changed) {
      group.images.sort((a, b) => a.position - b.position);
    }

    // Fill the mounted slots in DOM order. Offscreen posts retain their places.
    const mounted = new Set(mountedOrder);

    const visible = [...mounted].filter((id) => this.groups.has(id));

    if (!this.order.length || visible.length === this.groups.size) {
      this.order = visible;

      return [...changed];
    }

    const existing = new Set(this.order);

    const lastMounted = this.order.findLast((id) => mounted.has(id));

    let index = 0;

    const order: string[] = [];

    for (const id of this.order) {
      if (!mounted.has(id)) {
        order.push(id);

        continue;
      }

      while (index < visible.length && !existing.has(visible[index])) {
        order.push(visible[index++]);
      }

      order.push(visible[index++]);

      if (id === lastMounted) {
        order.push(...visible.slice(index));
        index = visible.length;
      }
    }

    this.order = order.concat(visible.slice(index));

    return [...changed];
  }

  // A history match isn't a new download completion. Preserve any selections made
  // while the lookup was running, and give live transfers and failures priority.
  restoreSaved(keys: string[]) {

    const restored: Item[] = [];

    for (const key of keys) {
      const item = this.items.get(key);

      if (item && !item.result && !item.previewOnly) {
        item.result = 'saved';
        restored.push(item);
      }
    }

    return restored;
  }

  verify(keys: string[]): DuplicateCheck | null {

    const check: DuplicateCheck = { saved: [], links: [] };

    for (const key of keys) {
      const item = this.items.get(key);

      if (!item) {
        return null;
      }

      // Single clicks and ambiguous originals go through live resolution.
      if (keys.length > 1) {
        if (item.result === 'saved') {
          check.saved.push(key);
        } else if (!item.previewOnly && item.candidates?.length === 1) {
          check.links.push([key, item.candidates[0]]);
        }
      }
    }

    return check;
  }

  select({ selected, post, keys }: Selection) {

    if (keys) {
      for (const key of keys) {
        const item = this.items.get(key);

        if (item && item.result !== 'downloading') {
          item.selected = selected;
        }
      }

      return;
    }

    const items = post ? (this.groups.get(post)?.images ?? []) : this.items.values();

    for (const item of items) {
      if (item.result !== 'downloading') {
        item.selected = selected;
      }
    }
  }

  applyResult({ key, result, reason, fileSize }: ResultUpdate) {

    const item = this.items.get(key);

    // A retry can fail or be skipped for the same reason before reaching Chrome.
    // The panel still needs that result to release the pending selection.
    const retryResult = result === 'failed' || result === 'skipped';

    if (!item || (!retryResult && item.result === result && item.reason === reason)) {
      return;
    }

    const previous = item.result;

    const clearSelection = result === 'saved' || result === 'declined';

    const wasSelected = item.selected;

    if (result === 'saved' && fileSize !== undefined && fileSize > 0) {
      item.fileSize = fileSize;
    }

    if (clearSelection) {
      item.selected = false;
    }

    // Declining another copy leaves the original badge and its explanation intact.
    if (result !== 'declined') {
      item.result = result;
      item.reason = reason;
    }

    return { item, previous, clearSelection, wasSelected };
  }

  selection() {

    const keys: string[] = [];

    for (const id of this.order) {
      for (const item of this.groups.get(id)!.images) {
        if (item.selected) {
          keys.push(item.key);
        }
      }
    }

    return keys;
  }
}
