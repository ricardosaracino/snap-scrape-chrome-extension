import {
  parseImageUrl,
  parseWebUrl,
  urlFormat,
  webUrl,
  type FeedPosition,
  type GalleryPosition,
  type Item,
  type Post,
  type Resolution,
  type Source,
} from '../model';

type Context = Omit<Source, 'session' | 'revision'>;

export type Found = Post & { anchor: Element };

export interface Adapter {
  context: Context;
  supported: boolean;

  notice?(): string | undefined;

  scrollFeed?(position?: GalleryPosition, signal?: AbortSignal, lastPost?: string): void;

  feedPosition?(initial?: boolean): FeedPosition | undefined;

  viewer?: {
    current(href: string): { id: string; position: number; liked?: boolean } | undefined;
    sync(item: Item, signal: AbortSignal): void;
    open(item: Item, signal: AbortSignal): Promise<string | undefined>;
    close(): Promise<string | undefined>;
  };

  region?(element: Element): Element;

  createComparator?(): (a: Element, b: Element) => number;

  keepMountedPost?(id: string, alreadyInFeed: boolean): boolean;

  discover(root: ParentNode): Found[];

  expand?(posts: Found[], refresh: boolean, retry?: (posts: Found[]) => void): Promise<Found[]>;

  cachedOriginals?(item: Item): Promise<string[]> | undefined;

  resolve(item: Item, signal: AbortSignal): Promise<Resolution>;
}

export interface Site {
  match(url: URL): boolean;

  create(url: URL): Adapter;
}

export function context(adapter: string, url: URL, handle: string): Context {

  return {
    adapter,
    url: url.href,
    feed: url.origin + url.pathname + url.search + url.hash,
    handle,
  };
}

export function regions(root: ParentNode, selector: string): Element[] {

  const parent = root instanceof Element && root.closest(selector);

  return parent ? [parent] : Array.from(root.querySelectorAll(selector));
}

export function text(element?: Element | null) {

  return element?.textContent?.trim().replace(/\s+/g, ' ') ?? '';
}

export function postDate(card?: Element | null) {

  const date = card?.querySelector('time[datetime]')?.getAttribute('datetime');

  return date && Number.isFinite(Date.parse(date)) ? date : undefined;
}

export function absolute(value?: string | null) {

  return webUrl(value, document.baseURI);
}

const identityFields = ['id', 'image', 'media', 'file', 'photo', 'url'];

export function pathKey(value: string) {

  const url = new URL(value);

  const path = url.host + url.pathname;

  if (url.search) {
    for (const field of identityFields) {
      const identity = url.searchParams.get(field);

      if (identity) {
        return path + '?' + identity.split('?', 1)[0];
      }
    }
  }

  return path;
}

function srcset(elements: Element[]) {

  // Commas inside image URLs are legal, including in CDN transformations.
  const sources: { url: string; size: number }[] = [];

  for (const element of elements) {
    const value = element.getAttribute('srcset') || element.getAttribute('data-srcset');

    if (!value) {
      continue;
    }

    const entries = value
      .trim()
      .matchAll(/(?:^|,\s*)(\S+?)(?:\s+([\d.]+)([wx])\s*(?=,|$)|(?=,\s|$))/g);

    for (const [, path, amount, unit] of entries) {
      const url = absolute(path);

      if (url) {
        sources.push({ url, size: Number(amount || 1) * (unit === 'x' ? 1000 : 1) });
      }
    }
  }

  return sources.sort((a, b) => b.size - a.size);
}

export function responsiveSources(image: HTMLImageElement) {

  const picture = image.closest('picture');

  return srcset(
    [...(picture?.querySelectorAll('source') ?? []), image].filter(
      (element) =>
        !element.hasAttribute('media') || window.matchMedia(element.getAttribute('media')!).matches,
    ),
  );
}

export function imageSize(image: HTMLImageElement | undefined, url: string) {

  // Responsive images report density-adjusted dimensions. A lazy placeholder may also
  // belong to a different file. Let the panel or download resolver measure those URLs.
  const exact = image?.currentSrc === url && !image.srcset && !image.closest('picture');

  return {
    width: (exact && image.naturalWidth) || undefined,
    height: (exact && image.naturalHeight) || undefined,
  };
}

export function preview(image: HTMLImageElement) {

  return (
    absolute(image.dataset.src ?? image.dataset.lazySrc) ??
    absolute(image.currentSrc) ??
    absolute(image.getAttribute('src')) ??
    absolute(image.dataset.original) ??
    srcset([image]).at(-1)?.url
  );
}

export function fullLink(element: Element) {

  const explicit = element.closest<HTMLElement>(
    '[data-full-src],[data-full-url],[data-full],[data-original-url]',
  );

  if (explicit) {
    const d = explicit.dataset;

    const full = absolute(d.fullSrc ?? d.fullUrl ?? d.full ?? d.originalUrl);

    if (full) {
      return full;
    }
  }

  const link = element.closest<HTMLAnchorElement>('a[href]');

  const url = parseWebUrl(link?.getAttribute('href'), document.baseURI);

  return url &&
  !url.pathname.split('/').pop()?.includes(':') &&
  (urlFormat(url) || link?.type.startsWith('image/') || link?.hasAttribute('download'))
    ? url.href
    : undefined;
}

export function failure(reason: string): Resolution {

  return { kind: 'error', reason };
}

// A successful decode verifies that the URL actually served an image to this tab.
export function loadImage(url: string, signal: AbortSignal): Promise<Resolution> {

  if (signal.aborted) {
    return Promise.resolve({ kind: 'cancelled' });
  }

  if (!parseImageUrl(url)) {
    return Promise.resolve(failure('Invalid image link'));
  }

  return new Promise((resolve) => {

    const image = new Image();

    image.referrerPolicy = 'no-referrer';

    const timeout = window.setTimeout(() => finish(failure('Image load timed out')), 15000);

    function finish(result: Resolution) {

      window.clearTimeout(timeout);

      signal.removeEventListener('abort', abort);

      image.onload = image.onerror = null;
      image.removeAttribute('src');

      resolve(result);
    }

    function abort() {

      finish({ kind: 'cancelled' });
    }

    signal.addEventListener('abort', abort, { once: true });

    image.onload = () => {

      const width = image.naturalWidth;

      const height = image.naturalHeight;

      const loaded = webUrl(image.currentSrc || image.src);

      finish(
        width && height && loaded === url
          ? { kind: 'ready', url, width, height }
          : failure('Unexpected image'),
      );
    };
    image.onerror = () => finish(failure('Image request rejected'));
    image.src = url;
  });
}

export async function direct(
  item: Item,
  signal: AbortSignal,
  prefer: 'first' | 'largest' = 'first',
): Promise<Resolution> {

  if (signal.aborted) {
    return { kind: 'cancelled' };
  }

  const candidates = item.candidates ?? [];

  // The worker needs the chosen URL for a download, but no URLs for logging.
  const diagnostics = { previewOnly: !!item.previewOnly, candidateCount: candidates.length };

  if (item.previewOnly) {
    return { kind: 'noHighRes', reason: 'Marked as preview-only', diagnostics };
  }

  let result: Resolution = { kind: 'noHighRes' };

  for (const url of candidates) {
    const file = await loadImage(url, signal);

    if (file.kind === 'cancelled' || signal.aborted) {
      return { kind: 'cancelled' };
    }

    if (
      result.kind !== 'ready' ||
      (file.kind === 'ready' && file.width * file.height > result.width * result.height)
    ) {
      result = file;
    }

    if (prefer === 'first' && result.kind === 'ready') {
      break;
    }
  }

  return { ...result, diagnostics };
}

export const excluded =
  'nav, header[role="banner"], aside, footer, [role="navigation"], [role="banner"], [aria-hidden="true"][role="presentation"], [data-ad], [data-promoted], .advertisement, .ads, .sponsored';
