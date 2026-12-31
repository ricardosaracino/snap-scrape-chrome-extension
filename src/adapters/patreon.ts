import { parseWebUrl, type Media } from '../model';
import {
  absolute,
  context,
  direct,
  excluded,
  failure,
  fullLink,
  imageSize,
  pathKey,
  preview,
  regions,
  responsiveSources,
  text,
  type Found,
  type Site,
} from './common';
import { patreonHosts, type PatreonRequest } from './patreon-files';

const cards = '[data-tag="post-card"],[data-testid="post-card"],[data-post-id],article';

const blocked =
  excluded +
  ',[data-locked="true"],[data-tag*="locked"],[data-tag*="recommend"],[data-tag*="shop"],[data-tag*="gift"],[data-tag*="banner"],[data-tag*="avatar"],[data-tag*="profile-picture"],[data-tag*="comment"]';

const gallery =
  '[data-tag*="carousel"],[data-tag*="post-image"],[data-tag="post-content"],[data-tag*="gallery"],[data-testid*="carousel"],[data-media-id],[data-slide-index],[aria-roledescription="carousel"],figure,.carousel,.gallery';

const viewerSelector =
  '[role="dialog"],[data-tag="image-viewer"],[data-testid="image-viewer"],.lightbox';

function identify(card: Element, single?: string) {

  const link = card.querySelector<HTMLAnchorElement>('a[href*="/posts/"]');

  const url = parseWebUrl(link?.getAttribute('href'), document.baseURI);

  const path = url?.pathname;

  // The full post has its title and gallery in sibling containers, with no self-link.
  const primary =
    single &&
    card.querySelector(
      `[data-testid="full-post-wrapper"],img[src*="/patreon-media/p/post/${single}/"]`,
    );

  const id =
    card.getAttribute('data-post-id') ||
    (primary ? single : path?.match(/\/posts\/(?:.*-)?(\d+)\/?$/)?.[1] || path);

  const title =
    text(card.querySelector('[data-tag="post-title"],[data-testid="post-title"]')) ||
    text(card.querySelector('h1,h2,h3,[role="heading"]')) ||
    text(link);

  return { id, permalink: url?.href, title };
}

function locked(card: Element) {

  return !!(
    card.closest(blocked) ||
    card.querySelector('[data-tag="locked-post"],[data-locked="true"],[data-tag="post-paywall"]')
  );
}

function index(element: Element): number | undefined {

  const attr = element.closest(
    '[data-slide-index],[data-index],[aria-posinset],[aria-label*=" of "]',
  );

  if (!attr) {
    return;
  }

  const zero = attr.getAttribute('data-slide-index') ?? attr.getAttribute('data-index');

  const one =
    attr.getAttribute('aria-posinset') ??
    attr.getAttribute('aria-label')?.match(/(\d+) of \d+/i)?.[1];

  const position = zero !== null ? Number(zero) : Number(one) - 1;

  return Number.isInteger(position) && position >= 0 ? position : undefined;
}

function idFor(element: Element) {

  return (
    element.closest<HTMLElement>('[data-media-id],[data-image-id]')?.dataset.mediaId ??
    element.closest<HTMLElement>('[data-image-id]')?.dataset.imageId
  );
}

function mediaId(src: URL | string) {

  const url = typeof src === 'string' ? new URL(src) : src;

  // Patreon varies the resize path and signature after the post and media IDs.
  return url.protocol === 'https:' && url.hostname.endsWith('.patreonusercontent.com')
    ? url.pathname.match(/\/patreon-media\/p\/post\/(\d+\/[\w-]+)\//)?.[1]
    : undefined;
}

// Only inspect transformations on recognized Patreon media paths.
function resized(url: URL) {

  const variant = url.pathname.split('/').at(-2)!;

  if (/^(preview|thumbnail|thumb|small)$/i.test(variant)) {
    return true;
  }

  // Read the CDN transformation to recognize a resize. Never construct an
  // original URL by changing the transformation or reusing the signature.
  try {

    const transform = JSON.parse(atob(decodeURIComponent(variant)));

    return !!(transform?.w || transform?.h);

  } catch {

    return false;
  }
}

async function originalFiles(ids: string[]) {

  const urls = await chrome.runtime
    .sendMessage<PatreonRequest, string[]>({ type: 'patreonFiles', ids })
    .catch(() => []);

  const files = new Map<string, string[]>();

  for (const value of Array.isArray(urls) ? urls : []) {
    const url = parseWebUrl(value);

    const id = url && mediaId(url);

    if (url && id && !resized(url)) {
      const candidates = files.get(id) ?? [];

      candidates.push(url.href);
      files.set(id, candidates);
    }
  }

  return files;
}

function slide(image: HTMLImageElement, position: number, single?: string): Media | undefined {

  if (image.closest(blocked + ',' + viewerSelector)) {
    return;
  }

  const link = fullLink(image);

  const sources = responsiveSources(image);

  const thumbnail =
    sources.length > 1
      ? sources.at(-1)?.url
      : (absolute(image.dataset.src ?? image.dataset.lazySrc ?? image.getAttribute('src')) ??
        preview(image) ??
        sources[0]?.url);

  if (!thumbnail) {
    return;
  }

  const url = new URL(thumbnail);

  if (
    /avatar|profile[_ -]?image|banner|emoji|gift|logo|icon/i.test(image.alt + ' ' + url.pathname)
  ) {
    return;
  }

  const label = index(image);

  const identity = mediaId(url);

  if (
    single &&
    (identity ? !identity.startsWith(single + '/') : !image.closest(gallery) && !link)
  ) {
    return;
  }

  const id =
    idFor(image) ?? (label === undefined ? (identity ?? pathKey(thumbnail)) : `slide-${label}`);

  const matchingSources = identity
    ? [absolute(image.getAttribute('src')), absolute(image.currentSrc)].filter(
        (url) => url && mediaId(url) === identity,
      )
    : [];

  const candidates = new Set([
    absolute(image.dataset.original),
    link,
    sources[0]?.url,
    ...matchingSources,
  ]);

  const originals = [...candidates].filter((value): value is string => {

    if (!value || value === thumbnail) {
      return false;
    }

    const candidate = new URL(value);

    const file = mediaId(candidate);

    return !file || ((!identity || identity === file) && !resized(candidate));
  });

  const previewOnly = !!image.closest('[data-preview-only="true"]');

  // An unmodified gallery file can be the original. A resized preview cannot.
  if (
    !previewOnly &&
    !originals.length &&
    image.dataset.tag === 'gallery-image' &&
    (!identity || !resized(url))
  ) {
    originals.push(thumbnail);
  }

  return {
    id,
    position: label ?? position,
    thumbnail,
    ...imageSize(image, thumbnail),
    candidates: originals,
    previewOnly,
  };
}

function slides(card: Element, single?: string) {

  const scoped = !single && !!card.querySelector(gallery);

  const images: Media[] = [];

  const nodes = new Map<string, WeakRef<HTMLImageElement>>();

  for (const image of card.querySelectorAll('img')) {
    if (single && image.closest(cards) !== card) {
      continue;
    }

    if (scoped && !image.closest(gallery) && !fullLink(image)) {
      continue;
    }

    const media = slide(image, images.length, single);

    if (media && !nodes.has(media.id)) {
      images.push(media);
      nodes.set(media.id, new WeakRef(image));
    }
  }

  images.sort((a, b) => a.position - b.position);

  return { images, nodes };
}

export const patreon: Site = {
  match: (url) => patreonHosts.includes(url.hostname),
  create(url) {

    const route = url.pathname.match(/^\/(?:cw\/)?([^/]+)\/posts\/?$/);

    const post = url.pathname.match(/^\/(?:(?:cw\/)?([^/]+)\/)?posts\/(?:[^/]+-)?(\d+)\/?$/);

    const single = post?.[2];

    const handle = route?.[1] ?? post?.[1] ?? 'Patreon';

    const originals = new Map<string, Promise<string[]>>();

    const missing = new Set<string>();

    function lookup(ids: string[], allowRetry: boolean) {

      const files = originalFiles(ids);

      for (const id of ids) {
        missing.delete(id);

        const pending: Promise<string[]> = files.then((result) => {

          const urls = result.get(id) ?? [];

          if (allowRetry && !urls.length && originals.get(id) === pending) {
            missing.add(id);
          }

          return urls;
        });

        originals.set(id, pending);
      }

      return files;
    }

    const mounted = new Map<
      string,
      { card: WeakRef<Element>; nodes: Map<string, WeakRef<HTMLImageElement>> }
    >();

    return {
      context: context('patreon', url, handle),
      supported: !!route || !!single,
      region: (element) => element.closest(cards) ?? element,
      notice: () =>
        /^\/(login|signin)\b/.test(url.pathname) ||
        document.querySelector('[data-tag="login-form"]')
          ? 'Sign in to Patreon, then open the creator’s Posts feed.'
          : undefined,
      discover(root) {

        const found: Found[] = [];

        for (const card of regions(root, cards)) {
          if (locked(card) || card.closest(viewerSelector)) {
            continue;
          }

          const { id, permalink, title } = identify(card, single);

          if (!id || !title || (single && id !== single)) {
            continue;
          }

          const { images, nodes } = slides(card, single);

          if (images.length) {
            mounted.set(id, { card: new WeakRef(card), nodes });
            found.push({
              anchor: card,
              id,
              permalink: single ? url.origin + url.pathname : permalink,
              title,
              author: handle,
              images,
            });
          }
        }

        return found;
      },
      async expand(posts, refresh) {

        // Read a whole set of cards together, before scrolling can unmount them.
        const ids = new Set<string>();

        for (const post of posts) {
          for (const image of post.images) {
            const id = mediaId(image.thumbnail);

            if (
              id?.startsWith(post.id + '/') &&
              !image.previewOnly &&
              (refresh || !originals.has(id))
            ) {
              ids.add(id);
            }
          }
        }

        if (ids.size) {
          await lookup([...ids], true);
        }

        return [];
      },
      cachedOriginals(item) {

        const id = mediaId(item.thumbnail);

        return id?.startsWith(item.post + '/') && !item.previewOnly ? originals.get(id) : undefined;
      },
      async resolve(item, signal) {

        const id = mediaId(item.thumbnail);

        if (signal.aborted) {
          return { kind: 'cancelled' };
        }

        let urls: string[] | undefined;

        if (id?.startsWith(item.post + '/') && !item.previewOnly) {
          const initial = originals.get(id);

          urls = await initial;

          // The gallery can attach its props after the first scan. Recheck misses
          // together on demand rather than injecting once per image.
          if (!urls?.length && missing.has(id) && !signal.aborted) {
            await lookup([...missing], false);
          }

          if (originals.get(id) !== initial) {
            urls = await originals.get(id);
          }
        }

        const post = mounted.get(item.post);

        const card = post?.card.deref();

        if (card?.isConnected && (identify(card, single).id !== item.post || locked(card))) {
          return failure('Post changed or locked');
        }

        // Recheck the selected image for updated links without rescanning every slide.
        const image = post?.nodes.get(item.id)?.deref();

        const fresh =
          image && card?.isConnected && card.contains(image) && slide(image, item.position, single);

        const target =
          fresh && fresh.id === item.id && mediaId(fresh.thumbnail) === id
            ? { ...item, ...fresh }
            : item;

        const candidates = [...new Set([...(urls ?? []), ...(target.candidates ?? [])])];

        const result = await direct(
          { ...target, candidates },
          signal,
          urls?.length ? 'first' : 'largest',
        );

        if (
          result.kind === 'noHighRes' &&
          !target.previewOnly &&
          id &&
          resized(new URL(target.thumbnail))
        ) {
          return {
            ...result,
            reason:
              'Only a resized preview was found. Open the full image on Patreon, then choose Settings → Rescan Page.',
          };
        }

        return result;
      },
    };
  },
};
