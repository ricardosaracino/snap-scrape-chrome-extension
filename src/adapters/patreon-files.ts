export const patreonHosts = ['patreon.com', 'www.patreon.com'];

export interface PatreonRequest {
  type: 'patreonFiles';
  ids: string[];
}

// Chrome injects this function by itself in the page world. Only return original
// links for images the content script already found in accessible post cards.
export function readPatreonFiles(ids: string[]): string[] {

  const wanted = new Set(ids);

  const originals = new Set<string>();

  const downloads = new Set<string>();

  function identity(value: unknown) {

    if (typeof value !== 'string' || !value.startsWith('https://')) {
      return;
    }

    const url = URL.parse(value);

    if (!url || url.username || url.password || !url.hostname.endsWith('.patreonusercontent.com')) {
      return;
    }

    return url.pathname.match(/\/patreon-media\/p\/post\/(\d+\/[^/]+)\//)?.[1];
  }

  function record(name: string, value: unknown) {

    const id = identity(value);

    if (id && wanted.has(id) && typeof value === 'string') {
      (name.startsWith('download') ? downloads : originals).add(value);
    }
  }

  // The initial post can be serialized in the document. Parse only individual
  // JSON strings, never evaluate scripts or alter the signed path or query.
  const links =
    /"(original|original_url|originalUrl|download_url|downloadUrl)"\s*:\s*("(?:\\.|[^"\\])*")/g;

  for (const script of document.scripts) {
    if (script.src || !script.text.includes('patreonusercontent.com')) {
      continue;
    }

    for (const [, name, encoded] of script.text.matchAll(links)) {
      try {

        record(name, JSON.parse(encoded));

      } catch {
        // Ignore non-JSON text in inline scripts.
      }
    }
  }

  // The download link can be beside the gallery or in an already open viewer.
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    'a[href*="/patreon-media/p/post/"]',
  )) {
    record('download_url', link.href);
  }

  // Posts appended while scrolling can carry the image variants only in
  // the gallery component's props, outside the extension's isolated world.
  const seen = new WeakSet<object>();

  function inspect(value: unknown, depth: number) {

    if (!value || typeof value !== 'object' || seen.has(value) || depth > 8) {
      return;
    }

    seen.add(value);

    if (Array.isArray(value)) {
      for (const child of value) {
        inspect(child, depth + 1);
      }

      return;
    }

    const props = value as Record<string, unknown>;

    if (props.isLocked || props.is_locked || props.previewOnly || props.preview_only) {
      return;
    }

    for (const name of ['original', 'original_url', 'originalUrl', 'download_url', 'downloadUrl']) {
      record(name, props[name]);
    }

    for (const name of [
      'imageUrls',
      'image_urls',
      'image',
      'images',
      'media',
      'mediaItem',
      'mediaItems',
      'postImages',
      'postMedia',
      'items',
      'slides',
      'gallery',
      'post',
      'attributes',
      'data',
      'thumbnail',
      'file',
    ]) {
      inspect(props[name], depth + 1);
    }
  }

  interface Fiber {
    memoizedProps?: unknown;
    alternate?: Fiber;
    return?: Fiber;
  }

  const visited = new Set<Fiber>();

  for (const image of document.images) {
    if (
      ![image.currentSrc, image.src, image.dataset.src, image.dataset.lazySrc].some((src) => {

        const id = identity(src);

        return id && wanted.has(id);
      })
    ) {
      continue;
    }

    if (
      image.closest(
        '[role="dialog"],[data-tag="image-viewer"],[data-testid="image-viewer"],.lightbox',
      )
    ) {
      record('download_url', image.currentSrc || image.src);
    }

    for (const key of Object.keys(image)) {
      if (key.startsWith('__reactProps$')) {
        inspect(Reflect.get(image, key), 0);
      } else if (key.startsWith('__reactFiber$')) {
        let node: Fiber | undefined = Reflect.get(image, key);

        for (let depth = 0; node && !visited.has(node) && depth < 24; depth++, node = node.return) {
          visited.add(node);
          inspect(node.memoizedProps, 0);
          inspect(node.alternate?.memoizedProps, 0);
        }
      }
    }
  }

  return [...new Set([...originals, ...downloads])];
}
