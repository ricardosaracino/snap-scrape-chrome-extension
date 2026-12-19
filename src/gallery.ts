import {
  imageUrl,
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

    for (const { images, ...meta } of posts) {
      const valid = images.filter(
        (image) =>
          image.id &&
          imageUrl(image.thumbnail) &&
          Number.isFinite(image.position) &&
          image.position >= 0,
      );

      if (!meta.id || !valid.length) {
        continue;
      }

      let group = this.groups.get(meta.id);

      if (!group) {
        group = { ...meta, images: [] };
        this.groups.set(meta.id, group);
      } else {
        Object.assign(group, meta);
      }

      for (const media of valid) {
        const key = JSON.stringify([meta.id, media.id]);

        const item = this.items.get(key);

        if (item) {
          Object.assign(item, media);
        } else {
          const next = { ...media, key, post: meta.id, selected: this.autoSelect };

          this.items.set(key, next);
          group.images.push(next);
        }
      }

      changed.add(group);
    }

    for (const group of changed) {
      group.images.sort((a, b) => a.position - b.position);
    }

    // Fill the mounted slots in DOM order. Offscreen posts retain their places.
    const visible = [...new Set(mountedOrder)].filter((id) => this.groups.has(id));

    const mounted = new Set(visible);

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

  select({ selected, post, keys }: Selection) {

    if (keys) {
      for (const key of keys) {
        const item = this.items.get(key);

        if (item) {
          item.selected = selected;
        }
      }

      return;
    }

    const items = post ? (this.groups.get(post)?.images ?? []) : this.items.values();

    for (const item of items) {
      item.selected = selected;
    }
  }

  applyResult({ key, result, reason, onDemand }: ResultUpdate) {

    const item = this.items.get(key);

    if (!item || (item.result === result && item.reason === reason)) {
      return;
    }

    const previous = item.result;

    // A click-to-save transfer can finish after the user starts a new batch selection.
    const deselected = !onDemand && result === 'saved' && item.selected;

    if (deselected) {
      item.selected = false;
    }

    item.result = result;
    item.reason = reason;

    return { item, previous, deselected };
  }

  selection() {

    return this.order.flatMap((id) =>
      this.groups
        .get(id)!
        .images.filter((i) => i.selected)
        .map((i) => i.key),
    );
  }
}
