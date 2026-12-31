import { itemKey, type Media } from '../model';
import {
  absolute,
  context,
  direct,
  imageSize,
  pathKey,
  postDate,
  regions,
  responsiveSources,
  text,
  type Found,
  type Site,
} from './common';
import { xAuthor } from './x';
import { xHosts } from './x-grid';
import { photoInfo } from './x-viewer';

const articles = 'article,[role="article"],.gallery,[data-gallery],section';

const containers = articles + ',[role="group"],figure';

// Emoji sprite sheets can be much larger than ordinary photos.
const emojiAsset = /\/(?:twemoji|emojis?)(?:\/|@|[_-]sprite[.-])/i;

// Different images can share a path. Keep their full URLs out of persisted download keys.
const sourceIds = new Map<string, string>();

const previous = new WeakMap<HTMLImageElement, { path: string; id: string }>();

function imageId(image: HTMLImageElement, url: string, source = url) {

  const path = pathKey(source);

  const last = previous.get(image);

  // A signed URL can refresh in place without changing the selected image.
  const id = sourceIds.get(url) ?? (last?.path === path ? last.id : `src-${sourceIds.size}`);

  sourceIds.set(url, id);

  previous.set(image, { path, id });

  return id;
}

function media(image: HTMLImageElement, position: number): Media | undefined {

  // currentSrc can change as a picture loads or the viewport changes. Keep its selection.
  const source =
    absolute(image.dataset.src ?? image.dataset.lazySrc) ??
    absolute(image.getAttribute('src')) ??
    responsiveSources(image).at(-1)?.url ??
    absolute(image.dataset.original);

  const thumbnail = absolute(image.currentSrc) ?? source;

  if (
    !thumbnail ||
    image.matches('.emoji, .twemoji, [data-emoji]') ||
    emojiAsset.test(new URL(thumbnail).pathname)
  ) {
    return;
  }

  return {
    id: image.dataset.mediaId || image.id || imageId(image, thumbnail, source),
    position,
    thumbnail,
    ...imageSize(image, thumbnail),
    candidates: [thumbnail],
  };
}

function groupFor(container: Element | null) {

  const article = container?.closest(articles);

  const heading = article?.querySelector('h1,h2,h3,h4,[role="heading"]');

  const caption = container?.querySelector('figcaption,[data-caption]');

  const group = heading ? article : caption ? container : undefined;

  const title = text(heading) || text(caption) || document.title || 'Images';

  let id = group?.id || 'page';

  if (group && !group.id) {
    const link = group.querySelector('a[rel="bookmark"],h1 a,h2 a,h3 a');

    const permalink = absolute(link?.getAttribute('href'));

    id = permalink ? pathKey(permalink) : title;
  }

  return { group, title, id, postedAt: postDate(group) };
}

export const generic: Site = {
  match: (url) => /^https?:$/.test(url.protocol),
  create(url) {

    // X can show posts on routes outside the dedicated timeline scanner.
    const handle = xHosts.includes(url.hostname)
      ? ''
      : document.querySelector<HTMLMetaElement>('meta[name="author"]')?.content?.trim() ||
      url.hostname;

    const mounted = new Map<string, WeakRef<HTMLImageElement>>();

    return {
      context: context('generic', url, handle),
      supported: true,
      region: (element) =>
        element.closest(articles) ?? element.closest('figure,main,[role="main"]') ?? element,
      discover(root) {

        const groups = new Map<string, Found>();

        // Reuse headings and links within this scan. A later scan can see edits to the page.
        const metadata = new Map<Element | null, ReturnType<typeof groupFor>>();

        const seen = new Set<string>();

        const images = regions(root, 'img') as HTMLImageElement[];

        for (const image of images) {
          const container = image.closest(containers);

          let info = metadata.get(container);

          if (!info) {
            info = groupFor(container);
            metadata.set(container, info);
          }

          const { group, title, id: groupId } = info;

          const photo = handle
            ? undefined
            : photoInfo(image.closest('a[href]')?.getAttribute('href') ?? null);

          const author = handle || xAuthor(image, photo?.author);

          const id = handle ? groupId : JSON.stringify([groupId, photo?.id ?? author]);

          const existing = groups.get(id);

          const item = media(image, existing?.images.length ?? 0);

          if (!item) {
            continue;
          }

          const key = itemKey(id, item.id);

          if (seen.has(key)) {
            // A shared placeholder may later load a different picture.
            previous.delete(image);

            continue;
          }

          seen.add(key);

          const post: Found = existing ?? {
            anchor: group ?? image,
            id,
            title,
            postedAt: info.postedAt,
            author,
            images: [],
          };

          post.images.push(item);
          mounted.set(key, new WeakRef(image));
          groups.set(id, post);
        }

        return [...groups.values()];
      },
      resolve(item, signal) {

        const image = mounted.get(item.key)?.deref();

        const latest = image?.isConnected && media(image, item.position);

        return direct(latest && latest.id === item.id ? { ...item, ...latest } : item, signal);
      },
    };
  },
};
