import { choose } from './adapters';
import { type Adapter, type Found } from './adapters/common';
import { FileSizes } from './file-sizes';
import { Gallery } from './gallery';
import {
  fromWorker,
  isSmall,
  panelTabId,
  type FeedUpdate,
  type GalleryAction,
  type Group,
  type PageRequest,
  type Resolution,
  type SavedImagesRequest,
  type ScrollAnchor,
  type Source,
} from './model';

interface Session {
  id: string;
  gallery: Gallery;
  anchor?: ScrollAnchor;
}

function token() {

  return crypto.getRandomValues(new Uint32Array(4)).join('-');
}

function install() {

  const panels = new Set<chrome.runtime.Port>();

  const sessions = new Map<string, Session>();

  const anchors = new Map<string, WeakRef<Element>>();

  const pending = new Set<Element>();

  const jobs = new Map<string, Set<AbortController>>();

  let tabId: number | undefined;
  let revision: AbortController;
  let scrollSync: AbortController | undefined;
  let source: Source;
  let adapter: Adapter;
  let session: Session;
  let gallery: Gallery;
  let sizes: FileSizes | undefined;
  let activePhoto: string | undefined;
  let blockReason: string | undefined;
  let timer: number | undefined;
  let previous = new WeakMap<Element, Group>();

  function blocked() {

    if (
      document
        .querySelector('input[type="password"]:not([hidden]),form[action*="login"]')
        ?.getClientRects().length
    ) {
      return 'Sign in on the page, then choose Settings → Rescan Page.';
    }

    if (/^(Just a moment|Access denied|Verify you are human)/i.test(document.title)) {
      return 'Complete the site’s access check, then choose Settings → Rescan Page.';
    }

    return adapter.notice?.();
  }

  function publish(update: FeedUpdate) {

    for (const port of panels) {
      port.postMessage(update);
    }
  }

  function stopSizes() {

    sizes?.stop();

    sizes = undefined;
  }

  function setScrollSync(enabled: boolean) {

    if (!enabled) {
      scrollSync?.abort();
      scrollSync = undefined;
    } else if (!scrollSync && adapter.scrollFeed) {
      scrollSync = new AbortController();
      window.addEventListener('scroll', () => syncGallery(), {
        passive: true,
        signal: scrollSync.signal,
      });
    }
  }

  function syncGallery(initial = false) {

    if (!panels.size || document.hidden || (!activePhoto && location.href !== source.url)) {
      return;
    }

    const position = adapter.feedPosition?.(initial);

    if (position && !blocked()) {
      publish({ type: 'feedPosition', position });
    }
  }

  function sendGroups(groups: Group[], reset = false) {

    if (panels.size) {
      // Keep original download links out of panel messages.
      const data = groups.map((group) => ({
        ...group,
        images: group.images.map(({ candidates, ...item }) => ({
          ...item,
          thumbnailIsFile: candidates?.length === 1 && candidates[0] === item.thumbnail,
        })),
      }));

      publish({
        type: 'feed',
        source,
        groups: data,
        reset,
        order: gallery.order,
        autoSelect: gallery.autoSelect,
        canScrollFeed: !!adapter.scrollFeed && !blockReason,
        canOpenPhoto: !!adapter.viewer,
        activePhoto,
        anchor: reset ? session.anchor : undefined,
        message: blockReason ?? '',
      });
    }
  }

  async function restoreSaved(groups: Group[], signal: AbortSignal) {

    const byUrl = new Map<string, { key: string; candidates?: string[] }[]>();

    const pendingLinks: Promise<void>[] = [];

    for (const group of groups) {
      for (const item of group.images) {
        if (item.result || item.previewOnly) {
          continue;
        }

        const { key, candidates } = item;

        function add(urls: string[]) {

          for (const url of urls) {
            const items = byUrl.get(url) ?? [];

            items.push({ key, candidates });
            byUrl.set(url, items);
          }
        }

        // X previews can change size. Match the original download URL, including its query.
        add(candidates ?? []);

        const originals = adapter.cachedOriginals?.(item);

        if (originals) {
          pendingLinks.push(originals.then(add));
        }
      }
    }

    if (pendingLinks.length) {
      await Promise.all(pendingLinks);
    }

    // Bound the number of URLs in each message and concurrent digests in the worker.
    const links = [...byUrl.keys()];

    for (let start = 0; start < links.length && !signal.aborted; start += 256) {
      const urls = links.slice(start, start + 256);

      const matches = await chrome.runtime
        .sendMessage<SavedImagesRequest, number[]>({ type: 'savedImages', urls })
        .catch(() => []);

      if (signal.aborted || !panels.size || !Array.isArray(matches)) {
        return;
      }

      const keys: string[] = [];

      for (const index of matches) {
        const url = urls[index];

        // A newer scan may have replaced this item's links during the lookup.
        for (const { key, candidates } of byUrl.get(url) ?? []) {
          if (gallery.items.get(key)?.candidates === candidates) {
            keys.push(key);
          }
        }
      }

      const restored = gallery.restoreSaved(keys);

      if (restored.length) {
        publish({
          type: 'savedImages',
          session: session.id,
          keys: restored.map((item) => item.key),
        });
      }
    }
  }

  function merge(posts: Found[], reset = false, noticeChanged = false) {

    for (const post of posts) {
      if (!anchors.get(post.id)?.deref()?.isConnected) {
        anchors.set(post.id, new WeakRef(post.anchor));
      }
    }

    const mounted: { id: string; element: Element }[] = [];

    for (const [id, ref] of anchors) {
      const element = ref.deref();

      if (element?.isConnected) {
        mounted.push({ id, element });
      } else {
        // Virtual feeds remount these posts later. The gallery retains their order.
        anchors.delete(id);
      }
    }

    const compare = adapter.createComparator?.();

    mounted.sort((a, b) => {

      if (a.element === b.element) {
        return 0;
      }

      const visual = compare?.(a.element, b.element);

      if (visual) {
        return visual;
      }

      return a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING
        ? -1
        : 1;
    });

    const previousOrder = gallery.order;

    const changed = gallery.merge(
      posts,
      mounted.map(({ id }) => id),
    );

    const groups = reset ? [...gallery.groups.values()] : changed;

    if (reset || noticeChanged || groups.length || previousOrder !== gallery.order) {
      sendGroups(groups, reset);
    }

    if (panels.size && groups.length) {
      void restoreSaved(groups, revision.signal).catch(onScanError);
    }

    // X can mount the posts for a new screen after the last scroll event.
    if (!reset && scrollSync) {
      syncGallery();
    }
  }

  function onScanError(error: unknown) {

    // Chrome can throw before sendMessage returns a promise, even while
    // the old script can still read its extension ID.
    if (!chrome.runtime?.id || String(error).includes('Extension context invalidated')) {
      stopScanning();

      return;
    }

    throw error;
  }

  function scan(roots: ParentNode[], reset = false) {

    const previousBlock = blockReason;

    blockReason = blocked();

    const posts = blockReason
      ? []
      : roots
        .flatMap((root) => adapter.discover(root))
        .filter((post) => {

          const old = previous.get(post.anchor);

          if (
            old &&
            old.id === post.id &&
            !adapter.keepMountedPost?.(post.id, gallery.groups.has(post.id)) &&
            old.title === post.title &&
            old.images.length === post.images.length &&
            old.images.every((image, i) => image.thumbnail === post.images[i].thumbnail)
          ) {
            return false;
          }

          previous.delete(post.anchor);

          return true;
        });

    // Start the page's original-link lookup before checking the gallery against saved files.
    if (posts.length && adapter.expand) {
      const { signal } = revision;

      const expand = adapter.expand;

      const apply = (expanded: Found[]) => {

        if (!signal.aborted && expanded.length) {
          merge(expanded);
        }
      };

      void expand(posts, reset, (remaining) => {

        if (!signal.aborted && !navigate()) {
          void expand(remaining, true).then(apply, onScanError);
        }
      }).then(apply, onScanError);
    }

    if (reset || posts.length || !gallery.items.size) {
      merge(posts, reset, previousBlock !== blockReason);
    } else if (previousBlock !== blockReason) {
      // A sign-in prompt can interrupt an existing feed without changing its photos.
      sendGroups([]);
    }
  }

  function scheduleScan(element: Element) {

    pending.add(adapter.region?.(element) ?? element);

    if (timer === undefined) {
      timer = window.setTimeout(() => {

        timer = undefined;

        const roots = [...pending].filter((element) => {

          if (!element.isConnected) {
            return false;
          }

          for (let parent = element.parentElement; parent; parent = parent.parentElement) {
            if (pending.has(parent)) {
              return false;
            }
          }

          return true;
        });

        pending.clear();

        if (!navigate() && roots.length) {
          scan(roots);
        }
      }, 120);
    }
  }

  const observer = new MutationObserver((records) => {

    if (navigate()) {
      return;
    }

    for (const record of records) {
      if (
        record.target instanceof Element &&
        (record.type === 'attributes' || (blockReason && record.removedNodes.length))
      ) {
        scheduleScan(record.target);
      } else {
        for (const node of record.addedNodes) {
          const element = node instanceof Element ? node : node.parentElement;

          if (element) {
            scheduleScan(element);
          }
        }
      }
    }
  });

  function stopScanning() {

    observer.disconnect();

    setScrollSync(false);

    stopSizes();

    revision?.abort();

    window.clearTimeout(timer);

    pending.clear();

    panels.clear();

    window.clearInterval(poll);
    window.removeEventListener('popstate', navigate);
    window.removeEventListener('hashchange', navigate);
  }

  function navigate() {

    // An old content script can still receive history events after an extension reload.
    if (!chrome.runtime?.id) {
      stopScanning();

      return true;
    }

    const photo = source && adapter.viewer?.current(location.href);

    if (photo || (source && location.href === source.url)) {
      const group = photo && gallery.groups.get(photo.id);

      if (group && photo.liked !== undefined && group.liked !== photo.liked) {
        group.liked = photo.liked;
        sendGroups([group]);
      }

      const key = photo && group?.images.find((item) => item.position === photo.position)?.key;

      if (key !== activePhoto) {
        activePhoto = key;
        publish({ type: 'viewer', key });
      }

      return false;
    }

    activePhoto = undefined;

    observer.disconnect();

    setScrollSync(false);

    stopSizes();

    revision?.abort();

    window.clearTimeout(timer);

    timer = undefined;

    pending.clear();

    // A SPA may change its address before replacing the old creator's feed.
    previous = new WeakMap();

    if (source && new URL(source.url).pathname !== location.pathname) {
      for (const [id, ref] of anchors) {
        const element = ref.deref();

        const group = gallery.groups.get(id);

        if (element?.isConnected && group) {
          previous.set(element, group);
        }
      }
    }

    anchors.clear();

    revision = new AbortController();

    adapter = choose(new URL(location.href));

    session = sessions.get(adapter.context.feed) ?? {
      id: token(),
      gallery: new Gallery(),
    };

    sessions.set(adapter.context.feed, session);

    gallery = session.gallery;

    source = { ...adapter.context, session: session.id, revision: token() };

    // Chrome can select a responsive image after the DOM change without mutating src.
    if (source.adapter === 'generic') {
      document.addEventListener(
        'load',
        ({ target }) => {

          if (target instanceof HTMLImageElement && target.matches('picture img, img[srcset]')) {
            scheduleScan(target);
          }
        },
        { capture: true, signal: revision.signal },
      );
    }

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'src',
        'srcset',
        'href',
        'data-src',
        'data-lazy-src',
        'data-original',
        'data-original-url',
        'data-srcset',
        'data-full',
        'data-full-url',
        'data-full-src',
        'data-image-id',
        'data-media-id',
        'data-post-id',
        'data-preview-only',
        'data-slide-index',
        'datetime',
        ...(adapter.context.adapter === 'x' ? ['data-testid', 'aria-pressed'] : []),
      ],
    });

    scan([document], true);

    return true;
  }

  async function resolve(request: Extract<PageRequest, { type: 'resolve' }>): Promise<Resolution> {

    navigate();

    const item = gallery.items.get(request.key);

    if (source.session !== request.session || source.revision !== request.revision || !item) {
      return { kind: 'unavailable', reason: 'The source changed or closed' };
    }

    const controller = new AbortController();

    const active = jobs.get(request.batch) ?? new Set<AbortController>();

    active.add(controller);

    jobs.set(request.batch, active);

    const signal = AbortSignal.any([
      revision.signal,
      controller.signal,
      AbortSignal.timeout(25000),
    ]);

    try {

      const candidates = item.candidates;

      const result = await adapter.resolve({ ...item }, signal);

      navigate();

      if (request.revision !== source.revision) {
        return { kind: 'unavailable' };
      }

      if (signal.aborted) {
        return { kind: 'error', reason: 'Resolution stopped' };
      }

      if (result.kind !== 'ready') {
        return result;
      }

      const group = gallery.groups.get(item.post);

      // Some pages expose only a preview until the download is resolved.
      // Remember the actual dimensions for filtering, including after a rescan.
      if (group && item.candidates === candidates && result.url !== item.thumbnail) {
        const wasSmall = isSmall(item.originalSize?.width, item.originalSize?.height);

        item.originalSize = { width: result.width, height: result.height };

        if (wasSmall !== isSmall(result.width, result.height)) {
          sendGroups([group]);
        }
      }

      return { ...result, author: group?.author };

    } catch {

      return { kind: 'error', reason: 'Could not resolve image' };

    } finally {

      active.delete(controller);

      if (!active.size) {
        jobs.delete(request.batch);
      }
    }
  }

  chrome.runtime.onMessage.addListener((request: PageRequest, sender, reply) => {

    if (!request || !fromWorker(sender)) {
      return false;
    }

    switch (request.type) {
      case 'verify': {
        navigate();

        if (
          source.revision !== request.source.revision ||
          source.session !== request.source.session
        ) {
          reply(null);

          break;
        }

        const selection = gallery.verify(request.keys);

        reply(selection && { source, ...selection });

        break;
      }
      case 'resolve':
        void resolve(request).then(reply);
        return true;
      case 'result': {
        const owner =
          session?.id === request.session
            ? session
            : [...sessions.values()].find((entry) => entry.id === request.session);

        // Keep the batch selection current even when its panel is closed.
        const change = owner?.gallery.applyResult(request);

        if (change && owner === session) {
          publish(request);
        }

        reply(true);

        break;
      }
      case 'abort':
        jobs.get(request.batch)?.forEach((controller) => controller.abort());
        reply(true);
        break;
    }

    return false;
  });

  chrome.runtime.onConnect.addListener(async (port) => {

    const panel = panelTabId(port.sender?.url);

    if (
      port.name !== 'gallery' ||
      port.sender?.id !== chrome.runtime.id ||
      port.sender.tab ||
      panel === undefined
    ) {
      port.disconnect();

      return;
    }

    let disconnected = false;

    port.onDisconnect.addListener(() => {

      disconnected = true;

      panels.delete(port);

      if (!panels.size) {
        setScrollSync(false);
        stopSizes();
      }
    });

    // Only the worker sees this document's actual tab ID in the message sender.
    tabId ??= await chrome.runtime.sendMessage({ type: 'sourceTab' }).catch(() => undefined);

    if (disconnected) {
      return;
    }

    if (panel !== tabId) {
      port.disconnect();

      return;
    }

    panels.add(port);

    port.onMessage.addListener(async (action: GalleryAction & { revision: string }) => {

      if (navigate() || source.revision !== action.revision) {
        return;
      }

      if (action.type === 'autoSelect') {
        gallery.autoSelect = action.enabled;
      } else if (action.type === 'fileSizes') {
        sizes ??= new FileSizes(adapter, (key, fileSize) => {

          publish({ type: 'fileSize', session: session.id, key, fileSize });
        });
        sizes.update(action.keys, gallery.items);
      } else if (action.type === 'scrollSync') {
        setScrollSync(action.enabled);

        if (scrollSync && action.align) {
          syncGallery(true);
        }
      } else if (action.type === 'select') {
        gallery.select(action);
      } else if (action.type === 'scroll') {
        session.anchor = action.anchor;

        if (scrollSync && action.position && !document.hidden && !blocked()) {
          adapter.scrollFeed?.(action.position, scrollSync.signal);
        }
      } else if (action.type === 'scrollFeed') {
        if (scrollSync && !document.hidden && !blocked()) {
          adapter.scrollFeed?.(undefined, scrollSync.signal, action.lastPost);
        }
      } else if (adapter.viewer && !document.hidden && !blocked()) {
        const item = gallery.items.get(action.key);

        if (!item || (action.type === 'closePhoto' && action.key !== activePhoto)) {
          return;
        }

        if (action.type === 'syncPhoto') {
          if (scrollSync) {
            adapter.viewer.sync(item, scrollSync.signal);
          }

          return;
        }

        const message =
          action.type === 'closePhoto'
            ? await adapter.viewer.close()
            : await adapter.viewer.open(item, revision.signal);

        navigate();

        if (message && !disconnected && source.revision === action.revision) {
          port.postMessage({ type: 'notice', message } satisfies FeedUpdate);
        }
      }
    });

    if (!navigate()) {
      // A reconnect can arrive between the URL change and replacement of the old posts.
      scan([document], true);
    }
  });

  const poll = window.setInterval(navigate, 400);

  window.addEventListener('popstate', navigate);
  window.addEventListener('hashchange', navigate);
}

// Reopening the panel injects into the same isolated world.
const scope = globalThis as typeof globalThis & { snapScrapeInstalled?: boolean };

if (!scope.snapScrapeInstalled) {
  install();
  scope.snapScrapeInstalled = true;
}
