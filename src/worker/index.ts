import { patreonHosts, readPatreonFiles, type PatreonRequest } from '../adapters/patreon-files';
import { readGridPhotos, xHosts, type GridRequest } from '../adapters/x-grid';
import {
  optionsKey,
  panelPath,
  panelTabId,
  webUrl,
  type PageRequest,
  type Resolution,
  type SavedImagesRequest,
  type Target,
  type VerifiedSelection,
  type WorkerRequest,
} from '../model';
import { fingerprint, type Batch, type Entry } from './batch';
import { openStores } from './store';
import { TabQueues } from './tabs';

function page<T>(target: Target, message: PageRequest): Promise<T> {

  return chrome.tabs.sendMessage(target.tabId, message, { documentId: target.documentId });
}

function imageLabel(batch: Batch, entry: Entry) {

  return `[Snap Scrape] ${batch.target.source.adapter} image ${entry.position + 1} of ${batch.entries.length}`;
}

const naming = new Map<number, PromiseWithResolvers<void>>();

async function waitForName(id: number) {

  const named = naming.get(id) ?? Promise.withResolvers<void>();

  naming.set(id, named);

  try {

    // Recheck after subscribing in case Chrome already delivered the change.
    const [file] = await chrome.downloads.search({ id });

    if (file?.state !== 'in_progress' || file.filename) {
      return file;
    }

    await named.promise;

    return (await chrome.downloads.search({ id }))[0];

  } finally {

    named.resolve();
    naming.delete(id);
  }
}

// Discard older versions' persistent data without importing it into this session.
chrome.runtime.onInstalled.addListener(async () => {

  indexedDB.deleteDatabase('snap-scrape');

  const keys = await chrome.storage.local.getKeys();

  const legacy = keys.filter(
    (key) =>
      ['bottom-up', 'ignore-small', 'handle-folder', 'sequential'].includes(key) ||
      /^sequentialQueue(?::\d+)?$/.test(key),
  );

  if (legacy.length) {
    await chrome.storage.local.remove(legacy);
  }
});

const stores = openStores(chrome.storage.session);

const queues = new TabQueues(stores, {
  async resolve(batch, entry) {

    const result = await page<Resolution>(batch.target, {
      type: 'resolve',
      session: batch.target.source.session,
      revision: batch.target.source.revision,
      batch: batch.id,
      key: entry.key,
    });

    if (result?.diagnostics) {
      const details =
        result.kind === 'ready'
          ? { width: result.width, height: result.height }
          : { reason: result.reason };

      console.log(`${imageLabel(batch, entry)} ${result.kind}`, {
        previewOnly: result.diagnostics.previewOnly,
        candidates: result.diagnostics.candidateCount,
        ...details,
      });
    }

    return result;
  },
  abort(batch) {

    void page(batch.target, { type: 'abort', batch: batch.id }).catch(() => undefined);
  },
  start: (url, filename) =>
    chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false }),
  async search(id) {

    return (await chrome.downloads.search({ id }))[0];
  },
  async recover(entry, claimed, shared) {

    const startedAfter = new Date((entry.attemptedAt ?? 0) - 1000).toISOString();

    const recent = await chrome.downloads.search({
      startedAfter,
      orderBy: ['-startTime'],
      limit: 0,
    });

    // Check assigned names before waiting for another tab's response.
    if (shared) {
      recent.sort((a, b) => Number(!!b.filename) - Number(!!a.filename));
    }

    for (let file of recent) {
      if (file.byExtensionId !== chrome.runtime.id || claimed.has(file.id)) {
        continue;
      }

      // A worker can stop between dispatch and saving the returned IDs. If
      // two such starts share a URL, only their unique stems distinguish them.
      if (shared && !file.filename) {
        if ((await fingerprint(file.url)) !== entry.fingerprint) {
          continue;
        }

        file = await waitForName(file.id);

        if (!file?.filename) {
          continue;
        }
      }

      if (
        file.filename &&
        !file.filename
          .split(/[\\/]/)
          .pop()
          ?.startsWith(entry.stem + '.')
      ) {
        continue;
      }

      if ((await fingerprint(file.url)) === entry.fingerprint && !claimed.has(file.id)) {
        claimed.add(file.id);

        return file;
      }
    }

    return;
  },
  async cancel(id) {

    await chrome.downloads.cancel(id).catch(() => undefined);
  },
  async report(batch, entry, result) {

    let fileSize = entry.fileSize;

    if (result === 'failed' || result === 'skipped') {
      console.warn(`${imageLabel(batch, entry)} ${result}`, entry.error);
    } else if (result === 'saved') {
      console.log(`${imageLabel(batch, entry)} saved`);

      // For chunked transfers Chrome can omit the final size from the change event.
      if (!fileSize && entry.downloadId !== undefined) {
        const [file] = await chrome.downloads.search({ id: entry.downloadId }).catch(() => []);

        if (file) {
          fileSize = file.fileSize > 0 ? file.fileSize : file.bytesReceived;
        }
      }
    }

    void page(batch.target, {
      type: 'result',
      session: batch.target.source.session,
      key: entry.key,
      result,
      fileSize: result === 'saved' ? fileSize : undefined,
      reason: entry.error,
    }).catch(() => undefined);
  },
  notify(progress) {

    void chrome.runtime
      .sendMessage({ type: 'status', tabId: progress.tabId, progress })
      .catch(() => undefined);
  },
});

chrome.tabs.onRemoved.addListener((tabId) => {

  void chrome.storage.session.remove(optionsKey(tabId));

  void queues.close(tabId);
});

chrome.action.onClicked.addListener(({ id: tabId }) => {

  if (tabId === undefined) {
    return;
  }

  // Dispatch both calls during the click. Awaiting setOptions loses Chrome's user gesture.
  void Promise.all([
    chrome.sidePanel.setOptions({ tabId, path: panelPath(tabId), enabled: true }),
    chrome.sidePanel.open({ tabId }),
  ]).catch((error) => console.warn('[Snap Scrape] Could not open the panel', error));

  void chrome.runtime.sendMessage({ type: 'attach', tabId }).catch(() => undefined);
});

chrome.downloads.onChanged.addListener(
  ({ id, state, mime, error, filename, fileSize, totalBytes }) => {

    const current = state?.current;

    const finished = current === 'complete' || current === 'interrupted';

    if (filename?.current || finished) {
      naming.get(id)?.resolve();
    }

    if (finished) {
      void queues.changed(id, {
        state: current,
        mime: mime?.current,
        error: error?.current,
        fileSize: fileSize?.current,
        totalBytes: totalBytes?.current,
      });
    }
  },
);

chrome.downloads.onErased.addListener((id) => {

  naming.get(id)?.resolve();

  void queues.changed(id);
});

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {

  if (item.byExtensionId !== chrome.runtime.id) {
    suggest();

    return;
  }

  void queues.filename(item.id, item.url, item.mime).then(
    (filename) => suggest(filename ? { filename, conflictAction: 'uniquify' } : undefined),
    () => suggest(),
  );

  return true;
});

async function handle(tabId: number, request: WorkerRequest) {

  // A cancel message can wake the worker. Block dispatch while restore is still running.
  if (request.type === 'cancel') {
    await queues.cancel(tabId, request.id);

    return true;
  }

  const queue = await queues.forTab(tabId);

  switch (request.type) {
    case 'progress':
      return queue.status();
    case 'duplicates':
      return (
        typeof request.allow === 'boolean' &&
        queue.decideDuplicates(request.id, request.selection, request.allow)
      );
    case 'begin': {
      const { target, keys, mode } = request;

      if (
        (queue.status() && !request.options?.onDemand) ||
        typeof target.documentId !== 'string' ||
        !target.documentId ||
        !target.source?.session ||
        !target.source.revision ||
        !Array.isArray(keys) ||
        !keys.length ||
        !keys.every((key) => typeof key === 'string') ||
        (mode !== 'sequential' && mode !== 'parallel')
      ) {
        return false;
      }

      const selection = await page<VerifiedSelection | null>(target, {
        type: 'verify',
        source: target.source,
        keys,
      });

      const source = selection?.source;

      if (
        !source ||
        !webUrl(source.url) ||
        source.session !== target.source.session ||
        source.revision !== target.source.revision
      ) {
        return false;
      }

      // Resolution uses the live document. The queue does not need the page or feed URL.
      source.url = '';
      source.feed = '';

      return queue.begin({ ...target, source }, keys, mode, request.options, selection);
    }
  }
}

chrome.runtime.onMessage.addListener(
  (
    request:
      WorkerRequest | GridRequest | PatreonRequest | SavedImagesRequest | { type: 'sourceTab' },
    sender,
    reply,
  ) => {

    if (sender.id !== chrome.runtime.id || !request) {
      return false;
    }

    if (
      request.type === 'sourceTab' ||
      request.type === 'savedImages' ||
      request.type === 'gridPhotos' ||
      request.type === 'patreonFiles'
    ) {
      if (!sender.tab?.id || !sender.documentId || sender.frameId !== 0) {
        return false;
      }

      if (request.type === 'sourceTab') {
        reply(sender.tab.id);

        return false;
      }

      if (request.type === 'savedImages') {
        if (!Array.isArray(request.urls) || !request.urls.every((url) => typeof url === 'string')) {
          return false;
        }

        void stores.savedImages(request.urls).then(reply, () => reply([]));

        return true;
      }

      const patreon = request.type === 'patreonFiles';

      const hosts = patreon ? patreonHosts : xHosts;

      const pattern = patreon ? /^\d+\/[\w-]+$/ : /^\d+$/;

      const url = sender.url && URL.parse(sender.url);

      if (
        !url ||
        url.protocol !== 'https:' ||
        !hosts.includes(url.hostname) ||
        !Array.isArray(request.ids) ||
        !request.ids.every((id) => typeof id === 'string' && pattern.test(id))
      ) {
        return false;
      }

      void chrome.scripting
        .executeScript<[string[]], unknown>({
          target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
          world: 'MAIN',
          func: patreon ? readPatreonFiles : readGridPhotos,
          args: [request.ids],
        })
        .then(
          (results) => reply(results[0]?.result ?? []),
          () => reply([]),
        );

      return true;
    }

    const tabId = panelTabId(sender.url);

    if (
      sender.tab ||
      tabId === undefined ||
      !['begin', 'progress', 'cancel', 'duplicates'].includes(request.type) ||
      ('tabId' in request && request.tabId !== tabId) ||
      (request.type === 'begin' && request.target?.tabId !== tabId)
    ) {
      return false;
    }

    void handle(tabId, request).then(reply, () => reply(false));

    return true;
  },
);
