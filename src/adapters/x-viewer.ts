import { feedOffset, parseWebUrl, type FeedPosition, type Item } from '../model';
import { type Adapter } from './common';
import { xHosts } from './x-grid';

export const dialogs = '[role="dialog"],[data-testid="swipe-to-dismiss"]';

export const tweet = 'article,[data-testid="tweet"]';

// Only read the action for this post. A photo dialog may also contain replies.
export function postLiked(root: Element | null) {

  if (!root) {
    return;
  }

  const owner = root.closest(tweet);

  const buttons = root.querySelectorAll('[data-testid="like"],[data-testid="unlike"]');

  for (const button of buttons) {
    if (button.closest(tweet) === owner && !button.closest('[role="link"]')) {
      return (
        button.getAttribute('data-testid') === 'unlike' ||
        button.getAttribute('aria-pressed') === 'true'
      );
    }
  }

  return;
}

const photo = /^\/([^/]+)\/status\/(\d+)\/photo\/(\d+)\/?$/;

type SkipPhoto = (link: HTMLAnchorElement) => boolean;

interface OpenPhoto {
  id: string;
  position?: number;
  feed: NavigationHistoryEntry | null;
  feedTop: number;
  viewerTop?: number;
  syncedTop?: number;
}

export function photoInfo(href: string | null) {

  const url = parseWebUrl(href, document.baseURI);

  if (!url) {
    return;
  }

  const match = xHosts.includes(url.hostname) && url.pathname.match(photo);

  if (match && Number(match[3]) > 0) {
    return {
      author: match[1],
      id: match[2],
      position: Number(match[3]) - 1,
    };
  }

  return;
}

function inView({ width, height, top, bottom, left, right }: DOMRect) {

  return (
    width > 0 && height > 0 && bottom > 0 && right > 0 && top < innerHeight && left < innerWidth
  );
}

function photoLink(item: Item, origin: string, skipPhoto: SkipPhoto) {

  const selector = `a[href*="/status/${item.post}/photo/"]:not([download],[target="_blank"])`;

  let cover: { link: HTMLAnchorElement; image: HTMLImageElement } | undefined;

  // X recycles feed nodes. Match the current link before clicking anything.
  for (const link of document.querySelectorAll<HTMLAnchorElement>(selector)) {
    const image = link.querySelector('img');

    if (link.origin !== origin || !image || skipPhoto(link)) {
      continue;
    }

    const info = photoInfo(link.href);

    if (info?.id !== item.post) {
      continue;
    }

    if (info.position === item.position) {
      return { link, image };
    }

    if (info.position === 0) {
      cover = { link, image };
    }
  }

  return cover;
}

function clickPhoto(link: HTMLAnchorElement) {

  // Let X handle the click, then cancel any default browser navigation.
  function preventNavigation(event: MouseEvent) {

    if (event.target === link) {
      event.preventDefault();
    }
  }

  window.addEventListener('click', preventNavigation);

  try {

    link.click();

  } finally {

    window.removeEventListener('click', preventNavigation);
  }
}

function slideControl(forward: boolean) {

  const id = forward ? 'Carousel-NavRight' : 'Carousel-NavLeft';

  const label = forward ? 'Next slide' : 'Previous slide';

  return document.querySelector<HTMLElement>(
    `[role="dialog"] :is([data-testid="${id}"],button[aria-label="${label}"]):not(:disabled,[aria-disabled="true"],article *)`,
  );
}

function waitForViewer() {

  return new Promise<void>((resolve) => window.setTimeout(resolve, 75));
}

export function xViewer(
  origin: string,
  skipPhoto: SkipPhoto,
): NonNullable<Adapter['viewer']> &
  Pick<Adapter, 'scrollFeed' | 'feedPosition'> & {
  remember(id: string, image: HTMLImageElement): void;
} {

  // Keep the last known bounds for unloaded posts, but follow only live images on X.
  const positions = new Map<string, number>();

  const heights = new Map<string, number>();

  const mounted = new Map<string, WeakRef<HTMLImageElement>>();

  let opened: OpenPhoto | undefined;
  let returning: OpenPhoto | undefined;
  let pending: Promise<string | undefined> | undefined;
  let latest = 0;
  let frame = 0;
  let target = 0;
  let panelTop: number | undefined = window.scrollY;
  let edgeProgress: number | undefined;

  function measure(id: string, image: HTMLImageElement) {

    const rect = image.getBoundingClientRect();

    if (!rect.height) {
      return;
    }

    const center = window.scrollY + rect.top + rect.height / 2;

    positions.set(id, center);

    heights.set(id, rect.height);

    return center;
  }

  function scrollBounds(position: FeedPosition) {

    const center = feedOffset(position, positions);

    if (center === undefined) {
      return;
    }

    const height = feedOffset(position, heights) ?? innerHeight;

    // Follow the grid behind a photo immediately. On the unobstructed feed,
    // keep a visible post in place while it clears X's sticky header.
    const room = opened ? 0 : Math.max(0, (innerHeight - height) / 2 - 64);

    const top = center - innerHeight / 2;

    return { min: top - room, max: top + room };
  }

  function stopFollowing() {

    window.cancelAnimationFrame(frame);

    frame = 0;

    edgeProgress = undefined;

    panelTop = window.scrollY;

    returning = undefined;
  }

  // Only the photo viewer opened from this gallery can share the underlying feed.
  function canSyncFeed() {

    return (
      !pending &&
      (opened ? photoInfo(location.href)?.id === opened.id : !document.querySelector(dialogs))
    );
  }

  function restoreFeed() {

    if (!returning || window.scrollY !== returning.feedTop) {
      return false;
    }

    const { feed, syncedTop } = returning;

    returning = undefined;

    // Only undo Chrome's history restoration if the feed actually moved under the photo.
    if (
      syncedTop !== undefined &&
      syncedTop !== window.scrollY &&
      feed?.key === window.navigation.currentEntry?.key
    ) {
      scrollTo(syncedTop);
    }

    panelTop = window.scrollY;

    return true;
  }

  function leaveViewer() {

    const photo = opened;

    opened = undefined;

    stopFollowing();

    if (!photo?.feed || photo.feed.key !== window.navigation.currentEntry?.key) {
      return;
    }

    returning = photo;

    // Native Back can restore the old offset after popstate. X can also unlock
    // the document later, so keep a locked viewer's offset until it is restored.
    if (!restoreFeed() && photo.viewerTop === photo.feedTop) {
      window.requestAnimationFrame(() => {

        if (returning === photo) {
          restoreFeed();
          returning = undefined;
        }
      });
    }
  }

  function scrollTo(top: number) {

    window.scrollTo({ top, behavior: 'instant' });

    // Chrome delivers the scroll event later, including after the final animation frame.
    panelTop = window.scrollY;

    if (opened) {
      opened.syncedTop = panelTop;
    }
  }

  // Retarget the same animation as the gallery moves, including direction changes.
  function follow(top: number, signal?: AbortSignal) {

    target = top;

    if (frame) {
      return;
    }

    panelTop = window.scrollY;

    returning = undefined;

    let previous = performance.now();
    let current = panelTop;

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    function step(now: number) {

      frame = 0;

      // Let a direct scroll on X take over immediately.
      if (signal?.aborted || document.hidden || window.scrollY !== panelTop || !canSyncFeed()) {
        return;
      }

      const max = document.documentElement.scrollHeight - innerHeight;

      const end = Math.max(0, Math.min(target, max));

      const distance = end - current;

      const elapsed = Math.min(40, Math.max(1, now - previous));

      previous = now;

      const done = reduced || Math.abs(distance) < 1;

      // A single row of small thumbnails can span several screens on X.
      const response = Math.abs(distance) > innerHeight ? 20 : 45;

      current = done ? end : current + distance * (1 - Math.exp(-elapsed / response));

      scrollTo(current);

      if (!done) {
        frame = window.requestAnimationFrame(step);
      }
    }

    frame = window.requestAnimationFrame(step);
  }

  function reveal(item: Item, mode: 'sync' | 'open' | 'retry', signal: AbortSignal) {

    const photo = photoLink(item, origin, skipPhoto);

    if (!photo) {
      const center = positions.get(item.post);

      if (center !== undefined && mode === 'sync') {
        follow(center - innerHeight / 2, signal);
      } else if (center !== undefined && mode === 'open') {
        scrollTo(center - innerHeight / 2);
      }

      return;
    }

    const { image, link } = photo;

    const rect = image.getBoundingClientRect();

    if (inView(rect) && rect.top >= 0 && rect.bottom <= innerHeight) {
      return link;
    }

    if (mode === 'sync') {
      follow(window.scrollY + rect.top + (rect.height - innerHeight) / 2, signal);

      return;
    }

    image.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });

    panelTop = window.scrollY;

    return inView(image.getBoundingClientRect()) ? link : undefined;
  }

  // Finish the current navigation before acting on the most recent thumbnail click.
  async function changeViewer(action: (request: number) => Promise<string | undefined>) {

    const request = ++latest;

    if (pending) {
      await pending;
    }

    if (request !== latest || document.hidden) {
      return;
    }

    pending = action(request);

    try {

      const message = await pending;

      return request === latest ? message : undefined;

    } finally {

      pending = undefined;
    }
  }

  async function closeViewer() {

    if (!opened || photoInfo(location.href)?.id !== opened.id) {
      return;
    }

    // Each slide can create a history entry. Never go back past a replaced feed.
    const { feed } = opened;

    const fallback = 'Use the close button on X to return to the feed.';

    if (!feed || feed.index < 0 || feed.index >= (window.navigation.currentEntry?.index ?? -1)) {
      return fallback;
    }

    try {

      await window.navigation.traverseTo(feed.key).finished;

    } catch {

      return fallback;
    }

    // X can leave the old overlay mounted briefly after the URL changes.
    for (let attempt = 0; attempt < 12 && document.querySelector(dialogs); attempt++) {
      await waitForViewer();
    }

    if (window.navigation.currentEntry?.key !== feed.key || document.querySelector(dialogs)) {
      return fallback;
    }

    leaveViewer();

    return;
  }

  return {
    remember(id, image) {

      mounted.set(id, new WeakRef(image));

      measure(id, image);
    },
    feedPosition(initial = false) {

      if (!canSyncFeed() || (initial && opened)) {
        return;
      }

      if (!initial && (window.scrollY === panelTop || restoreFeed())) {
        return;
      }

      returning = undefined;

      if (opened) {
        opened.syncedTop = window.scrollY;
      }

      // A direct scroll takes over, even if it returns to the panel's last offset.
      panelTop = undefined;

      edgeProgress = undefined;

      const center = window.scrollY + innerHeight / 2;

      let before: { id: string; y: number } | undefined;
      let after: { id: string; y: number } | undefined;

      for (const [id, ref] of mounted) {
        const image = ref.deref();

        if (
          !image?.isConnected ||
          !image.closest('a')?.pathname.includes('/status/' + id + '/photo/')
        ) {
          mounted.delete(id);

          continue;
        }

        const y = measure(id, image);

        if (y === undefined) {
          continue;
        }

        if (y <= center && (!before || y > before.y)) {
          before = { id, y };
        }

        if (y >= center && (!after || y < after.y)) {
          after = { id, y };
        }
      }

      const from = before ?? after;

      const to = after ?? before;

      if (!from || !to) {
        return;
      }

      return {
        from: from.id,
        to: to.id,
        progress: from.y === to.y ? 0 : (center - from.y) / (to.y - from.y),
      };
    },
    scrollFeed(position, signal, lastPost) {

      if (!canSyncFeed()) {
        return;
      }

      if (!position) {
        // Zooming out can fit many screens of X in the panel. Catch up to the last
        // photo and never replace an in-flight scroll with a shorter one.
        const last = lastPost ? positions.get(lastPost) : undefined;

        const start = Math.max(window.scrollY, frame ? target : 0);

        edgeProgress = 1;
        follow(Math.max(start + innerHeight * 0.8, (last ?? 0) - innerHeight / 2), signal);

        return;
      }

      const first = scrollBounds(position.top);

      const last = scrollBounds(position.bottom);

      if (first && last && first.max < last.min) {
        const span = last.min - first.max;

        // Resume from the actual view after hover, focus or direct scrolling on X.
        // A reversal then retraces the same posts without switching edges in one frame.
        edgeProgress ??= Math.max(0, Math.min(1, (window.scrollY - first.max) / span));

        edgeProgress = Math.max(0, Math.min(1, edgeProgress + position.shift));
        follow(first.max + span * edgeProgress, signal);

        return;
      }

      edgeProgress = undefined;

      const start = last ?? first;

      const end = first ?? last;

      if (start && end) {
        // Both edges fit on X, or only one is known. Keep visible posts in place.
        follow(Math.max(start.min, Math.min(window.scrollY, end.max)), signal);
      }
    },
    sync(item, signal) {

      if (!pending && !opened && !document.querySelector(dialogs)) {
        stopFollowing();
        reveal(item, 'sync', signal);
      }
    },
    current(href) {

      // Keep the feed only for a viewer opened from this gallery.
      if (!opened) {
        return;
      }

      const current = photoInfo(href);

      const dialog = document.querySelector(dialogs);

      if (current?.id === opened.id) {
        // The photo URL can appear before X mounts the dialog and locks the page.
        if (dialog && opened.viewerTop === undefined) {
          opened.viewerTop = window.scrollY;
          panelTop = window.scrollY;
        }

        opened.position = current.position;

        return { ...current, liked: postLiked(dialog) };
      }

      // Back can restore the feed URL before X removes the photo overlay.
      if (opened.position !== undefined && href === opened.feed?.url && (pending || dialog)) {
        return { id: opened.id, position: opened.position };
      }

      if (!pending) {
        leaveViewer();
      }

      return;
    },
    open(item, signal) {

      return changeViewer(async (request) => {

        if (signal.aborted) {
          return;
        }

        let current = photoInfo(location.href);

        if (current && current.id === opened?.id && current.id !== item.post) {
          const message = await closeViewer();

          if (message || signal.aborted || document.hidden || request !== latest) {
            return message;
          }

          current = photoInfo(location.href);
        }

        if (current ? current.id !== item.post : document.querySelector(dialogs)) {
          return 'Close the open dialog on X first.';
        }

        if (!current) {
          stopFollowing();

          let link = reveal(item, 'open', signal);

          // Give X time to render a recycled post, then verify the live link again.
          for (let retry = 0; !link && positions.has(item.post) && retry < 12; retry++) {
            await waitForViewer();

            if (
              signal.aborted ||
              document.hidden ||
              request !== latest ||
              document.querySelector(dialogs)
            ) {
              return;
            }

            link = reveal(item, 'retry', signal);
          }

          if (!link) {
            return 'This photo is out of view on X. Scroll to the post and try again.';
          }

          // Keep the feed position after revealing the link across all slides.
          panelTop = window.scrollY;
          opened = { id: item.post, feed: window.navigation.currentEntry, feedTop: panelTop };
          clickPhoto(link);
        }

        // Media grids may link only to the first slide. Click once per confirmed slide.
        let entered = false;
        let advancedFrom: number | undefined;

        for (let attempt = 0; attempt < 40; attempt++) {
          if (signal.aborted || document.hidden) {
            return;
          }

          const slide = photoInfo(location.href);

          if (slide?.id === item.post) {
            entered = true;

            if (slide.position === item.position || request !== latest) {
              return;
            }

            if (slide.position !== advancedFrom) {
              const arrow = slideControl(slide.position < item.position);

              if (arrow) {
                advancedFrom = slide.position;
                arrow.click();

                // X can update the address synchronously. Release the viewer for the next
                // gallery click as soon as the requested slide is active.
                const next = photoInfo(location.href);

                if (next?.id === item.post && next.position === item.position) {
                  return;
                }
              }
            }
          } else if (slide || entered) {
            return;
          }

          await waitForViewer();
        }

        return entered
          ? `Use the arrows on X to reach photo ${item.position + 1}.`
          : 'Could not open this photo on X. Try again.';
      });
    },
    close() {

      return changeViewer(closeViewer);
    },
  };
}
