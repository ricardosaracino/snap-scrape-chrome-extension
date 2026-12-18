import type { Media } from '../model';
import {
  absolute,
  context,
  direct,
  excluded,
  fullLink,
  imageSize,
  pathKey,
  preview,
  regions,
  text,
  type Found,
  type Site,
} from './common';
import { xHosts, type GridPhotos, type GridRequest } from './x-grid';
import { canResizeXPhoto, xPhotoUrl } from './x-media';

const tweet = 'article[data-testid="tweet"],article,[data-testid="tweet"]';

const grid = '[data-testid="mediaGridItem"],[data-testid="cellInnerDiv"]';

const skip =
  excluded +
  ',[data-testid="card.wrapper"],[data-testid="videoPlayer"],[data-testid="videoComponent"],[data-testid="UserAvatar-Container"],[data-testid="placementTracking"],[data-testid="promotedIndicator"]';

const photo = /^\/([^/]+)\/status\/(\d+)\/photo\/(\d+)\/?$/;

const dialogs = '[role="dialog"],[data-testid="swipe-to-dismiss"]';

// X keeps the media grid in the same document when the user opens a photo.
const viewed = new Map<string, Media[]>();

function scrollFeed() {

  if (document.querySelector(dialogs)) {
    return;
  }

  // Keep some overlap so X can mount the next posts before recycling the current ones.
  window.scrollBy({ top: window.innerHeight * 0.8, behavior: 'instant' });
}

function visualOrder(a: Element, b: Element) {

  const left = a.getBoundingClientRect();

  const right = b.getBoundingClientRect();

  return Math.abs(left.top - right.top) < 4 ? left.left - right.left : left.top - right.top;
}

function photoInfo(href: string | null) {

  const full = absolute(href);

  if (!full) {
    return;
  }

  const url = new URL(full);

  const match = xHosts.includes(url.hostname) && url.pathname.match(photo);

  if (match && Number(match[3]) > 0) {
    return {
      author: match[1],
      id: match[2],
      position: Number(match[3]) - 1,
      permalink: url.origin + '/' + match[1] + '/status/' + match[2],
    };
  }

  return;
}

function title(card: Element, author: string) {

  const body = text(card.querySelector('[data-testid="tweetText"]'));

  const date = card.querySelector('time');

  const fallback = text(date) || date?.getAttribute('datetime')?.split('T')[0];

  return body
    ? body.length > 100
      ? body.slice(0, 99) + '…'
      : body
    : ['@' + author, fallback].filter(Boolean).join(' · ');
}

function mediaFor(
  value: string | undefined,
  position: number,
  image?: HTMLImageElement,
): Media | undefined {

  const media = xPhotoUrl(value);

  if (!media) {
    return;
  }

  // X's photo entities use file extensions while the grid uses format and name.
  const file = media.pathname.match(/^\/media\/([\w-]+)\.(jpg|jpeg|png|webp)$/i);

  if (file && !media.search) {
    media.pathname = '/media/' + file[1];
    media.searchParams.set('format', file[2]);
    media.searchParams.set('name', 'small');
  }

  const thumbnail = media.href;

  const id = pathKey(thumbnail);

  const candidates = new Set<string>();

  const full = image && fullLink(image);

  if (full && full !== thumbnail && pathKey(full) === id) {
    candidates.add(full);
  }

  if (canResizeXPhoto(media)) {
    media.searchParams.set('name', 'orig');
    candidates.add(media.href);
  }

  return {
    id,
    position,
    thumbnail,
    ...imageSize(image, thumbnail),
    candidates: [...candidates],
  };
}

function addImage(images: Media[], media?: Media) {

  if (media && !images.some((item) => item.id === media.id)) {
    images.push(media);
  }
}

function slidePosition(image: HTMLImageElement) {

  // X leaves empty list items for unloaded slides. A mutation may expose just one image.
  const slide = image.closest('[data-testid="swipe-to-dismiss"]')?.closest('li,[role="listitem"]');

  const slots = slide?.parentElement?.children;

  return slide && slots && slots.length > 1 ? Array.from(slots).indexOf(slide) : undefined;
}

function viewerPhotos(root: ParentNode, focus: NonNullable<ReturnType<typeof photoInfo>>) {

  const viewer = regions(root, dialogs)[0];

  if (!viewer) {
    return;
  }

  const images: Media[] = [];

  const photos = Array.from(
    viewer.querySelectorAll<HTMLImageElement>('img[src*="/media/"],img[data-src*="/media/"]'),
  ).filter((image) => !image.closest(skip + ',' + tweet));

  for (const [index, image] of photos.entries()) {
    const link = photoInfo(image.closest('a[href]')?.getAttribute('href') ?? null);

    if (link && link.id !== focus.id) {
      continue;
    }

    const position =
      link?.position ?? slidePosition(image) ?? (photos.length === 1 ? focus.position : index);

    addImage(images, mediaFor(preview(image), position, image));
  }

  if (images.length) {
    return {
      id: focus.id,
      author: focus.author,
      permalink: focus.permalink,
      title: '@' + focus.author,
      anchor: viewer,
      images,
    };
  }

  return;
}

export const twitter: Site = {
  match: (url) => xHosts.includes(url.hostname),
  create(url) {

    const parts = url.pathname.split('/').filter(Boolean);

    const timeline = ['home', 'search', 'explore'].includes(parts[0]) || !parts.length;

    const profile =
      /^\w{1,15}$/.test(parts[0] ?? '') &&
      ![
        'i',
        'settings',
        'login',
        'signup',
        'compose',
        'notifications',
        'messages',
        'tos',
        'privacy',
      ].includes(parts[0]) &&
      (parts.length === 1 ||
        (parts.length === 2 && parts[1] === 'media') ||
        (parts.length === 3 && parts[1] === 'status' && /^\d+$/.test(parts[2])));

    const mediaGrid = parts[1] === 'media';

    const focus = photoInfo(url.href);

    const source = context('x', url, timeline ? 'X' : parts[0] || 'X');

    // Slide changes have different URLs but share one gallery and selection per post.
    if (focus) {
      source.feed = focus.permalink + '/photo/1';
    }

    const inspected = new WeakMap<Element, Found>();

    async function expand(posts: Found[], refresh: boolean, retry?: (posts: Found[]) => void) {

      const tiles = new Map<string, Found>();

      for (const post of posts) {
        const previous = inspected.get(post.anchor);

        // The multi-photo badge can be outside the link or absent altogether.
        if (
          post.images.length === 1 &&
          post.images[0].position === 0 &&
          (refresh || previous?.id !== post.id || previous.images[0].id !== post.images[0].id)
        ) {
          tiles.set(post.id, post);
          inspected.set(post.anchor, post);
        }
      }

      if (!tiles.size) {
        return [];
      }

      const request: GridRequest = { type: 'gridPhotos', ids: [...tiles.keys()] };

      const results = await chrome.runtime
        .sendMessage<GridRequest, GridPhotos[]>(request)
        .catch(() => []);

      const expanded: Found[] = [];

      for (const result of Array.isArray(results) ? results : []) {
        const post = tiles.get(result?.id);

        if (!post || !Array.isArray(result.urls) || inspected.get(post.anchor) !== post) {
          continue;
        }

        // Reject unrelated or stale component data, even if it has a plausible status ID.
        const first = mediaFor(result.urls[0], 0);

        if (first?.id !== post.images[0].id) {
          continue;
        }

        const images = [...post.images];

        for (const [index, src] of result.urls.entries()) {
          addImage(images, mediaFor(src, index));
        }

        if (images.length > 1) {
          expanded.push({ ...post, images });
          tiles.delete(post.id);
        }
      }

      if (retry && tiles.size) {
        // React can attach the photo list after the thumbnail without a DOM mutation.
        window.setTimeout(() => {

          const remaining = [...tiles.values()].filter(
            (post) => post.anchor.isConnected && inspected.get(post.anchor) === post,
          );

          if (remaining.length) {
            retry(remaining);
          }
        }, 600);
      }

      return expanded;
    }

    return {
      context: source,
      supported: timeline || profile || !!focus,
      scrollFeed: (timeline || profile) && parts[1] !== 'status' ? scrollFeed : undefined,
      notice: () =>
        /^\/(i\/flow\/login|login)\b/.test(url.pathname) ||
        document.querySelector(
          '[role="dialog"] [data-testid="LoginForm_Login_Button"],[role="dialog"] a[href="/i/flow/login"]',
        )
          ? 'Sign in on X, then open the profile or timeline.'
          : undefined,
      compare: mediaGrid ? visualOrder : undefined,
      expand: mediaGrid ? expand : undefined,
      region: (element) => element.closest(tweet + ',' + grid) ?? element,
      discover(root) {

        const posts = new Map<string, Found>();

        const scope = root instanceof Element ? (root.closest(tweet + ',' + grid) ?? root) : root;

        const anchors = regions(scope, 'a[href*="/photo/"]') as HTMLAnchorElement[];

        if (mediaGrid) {
          anchors.sort(visualOrder);
        }

        for (const anchor of anchors) {
          const info = photoInfo(anchor.getAttribute('href'));

          const card =
            anchor.closest(tweet) ??
            (mediaGrid || focus ? (anchor.closest(grid) ?? anchor) : undefined);

          if (
            !info ||
            (focus && info.id !== focus.id) ||
            !card ||
            anchor.closest(focus ? skip : skip + ',' + dialogs) ||
            card.querySelector(
              '[data-testid="promotedIndicator"],[data-testid="placementTracking"],[data-promoted="true"]',
            )
          ) {
            continue;
          }

          const images = anchor.querySelectorAll<HTMLImageElement>(
            '[data-testid="tweetPhoto"] img,img[src*="/media/"],img[data-src*="/media/"]',
          );

          const { author, id, permalink, position } = info;

          const post =
            posts.get(id) ??
            ({
              id,
              author,
              permalink,
              title: title(card, author),
              images: [],
              anchor: mediaGrid ? anchor : card,
            } satisfies Found);

          for (const [offset, image] of images.entries()) {
            addImage(post.images, mediaFor(preview(image), position + offset, image));
          }

          if (post.images.length) {
            posts.set(id, post);
          }
        }

        const visible = focus && viewerPhotos(root, focus);

        if (visible) {
          const post = posts.get(visible.id) ?? visible;

          visible.images.forEach((image) => addImage(post.images, image));
          posts.set(post.id, post);
        }

        for (const post of posts.values()) {
          viewed.get(post.id)?.forEach((image) => addImage(post.images, image));
          post.images.sort((a, b) => a.position - b.position);

          if (focus || (parts[1] === 'status' && parts[2] === post.id)) {
            viewed.set(post.id, post.images);
          }
        }

        return [...posts.values()];
      },
      resolve: direct,
    };
  },
};
