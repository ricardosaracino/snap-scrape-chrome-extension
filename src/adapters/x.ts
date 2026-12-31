import type { Media } from '../model';
import {
  context,
  direct,
  excluded,
  fullLink,
  imageSize,
  pathKey,
  postDate,
  preview,
  regions,
  text,
  type Found,
  type Site,
} from './common';
import { xHosts, type GridPhotos, type GridRequest } from './x-grid';
import { canResizeXPhoto, xPhotoUrl } from './x-media';
import { dialogs, photoInfo, postLiked, tweet, xViewer } from './x-viewer';

const grid = '[data-testid="mediaGridItem"],[data-testid="cellInnerDiv"]';

const skip =
  excluded +
  ',[data-testid="card.wrapper"],[data-testid="videoPlayer"],[data-testid="videoComponent"],[data-testid="UserAvatar-Container"],[data-testid="placementTracking"],[data-testid="promotedIndicator"]';

function skipPhoto(link: HTMLAnchorElement, allowDialog = false) {

  const selector = allowDialog ? skip : skip + ',' + dialogs;

  const blocked = link.closest(selector);

  if (!blocked) {
    return false;
  }

  // X marks a post's swipeable photo strip as navigation. Ignore only that
  // wrapper, keeping any restrictions outside the carousel in effect.
  if (
    blocked.matches('nav,[role="navigation"]') &&
    blocked.closest(tweet) &&
    blocked.contains(link.closest('[data-testid="ScrollSnap-List"]'))
  ) {
    return !!blocked.parentElement?.closest(selector);
  }

  return true;
}

// X keeps the media grid in the same document when the user opens a photo.
const viewed = new Map<string, Media[]>();

// X's photo grid often omits the timestamp. Snowflake post IDs carry the
// creation time in milliseconds above the lower 22 bits.
function snowflakeDate(id: string) {

  if (/^\d{15,19}$/.test(id)) {
    return new Date(Number(BigInt(id) >> 22n) + 1288834974657).toISOString();
  }

  return;
}

// A quoted post and the enclosing post can have different authors and actions.
// Prefer the timestamp's permalink, then an unambiguous photo link.
function ownsPost(card: Element, id: string) {

  const origin = new URL(document.baseURI).origin;

  const links = card.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]');

  let matched = false;

  for (const link of links) {
    if (
      link.origin !== origin ||
      link.closest(tweet) !== card ||
      link.parentElement?.closest('[role="link"]')
    ) {
      continue;
    }

    const status = link.pathname.match(/^\/[^/]+\/status\/(\d+)\/?$/)?.[1];

    if (status && link.querySelector('time')) {
      return status === id;
    }

    const photo = photoInfo(link.href);

    if (photo) {
      if (photo.id !== id) {
        return false;
      }

      matched = true;
    }
  }

  return matched;
}

export function xAuthor(element: Element, linked?: string) {

  // Look only in the post's author block. Mentions in the text can name other users.
  const card = element.closest(tweet);

  const name = card?.querySelector('[data-testid="User-Name"]');

  if (name && name.closest(tweet) === card) {
    for (const label of [...name.querySelectorAll('span, a'), name]) {
      const handle = text(label).match(/^@(\w{1,15})$/)?.[1];

      if (handle) {
        return handle;
      }
    }
  }

  // Media tiles can have only a photo link. /i/status/... carries no handle.
  return linked && /^\w{1,15}$/.test(linked) && linked !== 'i' ? linked : 'Images';
}

function visualOrder() {

  // Read each tile once per sort. A later scan may have a different layout.
  const bounds = new Map<Element, DOMRect>();

  function rect(element: Element) {

    let box = bounds.get(element);

    if (!box) {
      box = element.getBoundingClientRect();
      bounds.set(element, box);
    }

    return box;
  }

  return (a: Element, b: Element) => {

    const left = rect(a);

    const right = rect(b);

    return Math.abs(left.top - right.top) < 4 ? left.left - right.left : left.top - right.top;
  };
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
    const author = xAuthor(viewer, focus.author);

    return {
      id: focus.id,
      author,
      title: '@' + author,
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

    const focusedPost = parts[1] === 'status' ? parts[2] : undefined;

    const source = context('x', url, timeline ? 'X' : parts[0] || 'X');

    // Slide changes have different URLs but share one gallery and selection per post.
    if (focus) {
      source.feed = `${url.origin}/${focus.author}/status/${focus.id}/photo/1`;
    }

    const inspected = new WeakMap<Element, Found>();

    const viewer = focus ? undefined : xViewer(url.origin, skipPhoto);

    const feed = (timeline || profile) && parts[1] !== 'status' ? viewer : undefined;

    async function expand(posts: Found[], refresh: boolean, retry?: (posts: Found[]) => void) {

      const tiles = new Map<string, Found>();

      for (const post of posts) {
        const previous = inspected.get(post.anchor);

        // A previously opened viewer may have supplied only some of the slides.
        if (
          post.images[0]?.position === 0 &&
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

        const images = new Map(post.images.map((image) => [image.id, image]));

        let changed = false;

        for (const [index, url] of result.urls.entries()) {
          const photo = index === 0 ? first : mediaFor(url, index);

          if (!photo) {
            continue;
          }

          const existing = images.get(photo.id);

          if (!existing && !mediaGrid) {
            continue;
          }

          const size = result.sizes?.[index];

          // Preserve the live preview, including its URL and position, when
          // the page supplies original dimensions for a photo we already saw.
          if (
            size &&
            Number.isSafeInteger(size.width) &&
            size.width > 0 &&
            Number.isSafeInteger(size.height) &&
            size.height > 0
          ) {
            images.set(photo.id, {
              ...(existing ?? photo),
              originalSize: { width: size.width, height: size.height },
            });
            changed = true;
          } else if (!existing) {
            images.set(photo.id, photo);
            changed = true;
          }
        }

        const postedAt = post.postedAt ?? result.postedAt;

        const liked = post.liked ?? result.liked;

        if (changed || postedAt !== post.postedAt || liked !== post.liked) {
          expanded.push({
            ...post,
            postedAt,
            liked,
            images: [...images.values()].sort((a, b) => a.position - b.position),
          });
        }

        // A cover can arrive with dimensions before the rest of its carousel.
        if (result.urls.length > 1) {
          tiles.delete(post.id);
        }
      }

      if (mediaGrid && retry && tiles.size) {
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
      // X can reuse the same article when opening a post and returning to its feed.
      keepMountedPost: (id, alreadyInFeed) => id === focusedPost || alreadyInFeed,
      scrollFeed: feed?.scrollFeed,
      feedPosition: feed?.feedPosition,
      viewer,
      notice: () =>
        /^\/(i\/flow\/login|login)\b/.test(url.pathname) ||
        document.querySelector(
          '[role="dialog"] [data-testid="LoginForm_Login_Button"],[role="dialog"] a[href="/i/flow/login"]',
        )
          ? 'Sign in on X, then open the profile or timeline.'
          : undefined,
      createComparator: mediaGrid ? visualOrder : undefined,
      expand: focus ? undefined : expand,
      region: (element) =>
        (focus && element.closest(dialogs)) || element.closest(tweet + ',' + grid) || element,
      discover(root) {

        const posts = new Map<string, Found>();

        const scope = root instanceof Element ? (root.closest(tweet + ',' + grid) ?? root) : root;

        const anchors = regions(scope, 'a[href*="/photo/"]') as HTMLAnchorElement[];

        if (mediaGrid) {
          anchors.sort(visualOrder());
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
            skipPhoto(anchor, !!focus) ||
            card.querySelector(
              '[data-testid="promotedIndicator"],[data-testid="placementTracking"],[data-promoted="true"]',
            )
          ) {
            continue;
          }

          const images = anchor.querySelectorAll<HTMLImageElement>(
            '[data-testid="tweetPhoto"] img,img[src*="/media/"],img[data-src*="/media/"]',
          );

          const { id, position } = info;

          const author = xAuthor(anchor, info.author);

          const post =
            posts.get(id) ??
            ({
              id,
              author,
              title: title(card, author),
              images: [],
              anchor: mediaGrid ? anchor : card,
            } satisfies Found);

          for (const [offset, image] of images.entries()) {
            addImage(post.images, mediaFor(preview(image), position + offset, image));
          }

          if (post.images.length) {
            if (!posts.has(id)) {
              viewer?.remember(id, images[0]);
            }

            posts.set(id, post);
          }
        }

        const visible = focus && viewerPhotos(root, focus);

        if (visible) {
          const post = posts.get(visible.id);

          if (post) {
            visible.images.forEach((image) => addImage(post.images, image));
          } else {
            posts.set(visible.id, visible);
          }
        }

        for (const post of posts.values()) {
          const card = post.anchor.closest(tweet);

          if (card && ownsPost(card, post.id)) {
            post.postedAt = postDate(card);
            post.liked = postLiked(card);
          }

          if (focus) {
            post.liked = postLiked(document.querySelector(dialogs)) ?? post.liked;
          }

          post.postedAt ??= snowflakeDate(post.id);
          viewed.get(post.id)?.forEach((image) => addImage(post.images, image));
          post.images.sort((a, b) => a.position - b.position);

          if (focusedPost === post.id) {
            viewed.set(post.id, post.images);
          }
        }

        return [...posts.values()];
      },
      resolve: direct,
    };
  },
};
