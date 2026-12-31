import { type Adapter } from './adapters/common';
import { parseImageUrl, type Item } from './model';

// Completed sizes live on their items. Keep only a bounded window of shared
// URLs and unsuccessful lookups as a long feed scrolls past.
const recentLimit = 512;

async function readSize(url: string, signal: AbortSignal) {

  // Reuse a completed image request when the origin exposes resource timing.
  const entries = performance.getEntriesByName(url, 'resource') as PerformanceResourceTiming[];

  const loaded = entries.findLast((entry) => entry.initiatorType === 'img');

  if (loaded?.responseStatus === 200 && loaded.decodedBodySize > 0) {
    return loaded.decodedBodySize;
  }

  const response = await fetch(url, {
    method: 'HEAD',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });

  const type = response.headers.get('content-type')?.split(';')[0].toLowerCase();

  if (
    response.status !== 200 ||
    (type && !type.startsWith('image/') && type !== 'application/octet-stream') ||
    response.headers.has('content-encoding')
  ) {
    return;
  }

  const bytes = Number(response.headers.get('content-length'));

  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}

export class FileSizes {

  private readonly controller = new AbortController();

  private readonly requests = new Map<string, Promise<number | undefined>>();

  private readonly recent = new Map<string, number | undefined>();

  private pending: Item[] = [];

  private active = 0;

  constructor(
    private adapter: Adapter,
    private report: (key: string, bytes: number) => void,
  ) {
  }

  stop() {

    this.controller.abort();

    this.requests.clear();

    this.recent.clear();

    this.pending = [];
  }

  update(keys: string[], items: ReadonlyMap<string, Item>) {

    if (this.controller.signal.aborted) {
      return;
    }

    // Drop queued work for rows that scrolled out of the virtual gallery.
    this.pending = [];

    for (const key of keys) {
      const item = items.get(key);

      if (item && !item.fileSize && !item.previewOnly) {
        this.pending.push(item);
      }
    }

    this.run();
  }

  private run() {

    while (this.active < 4 && this.pending.length) {
      const item = this.pending.pop()!;

      this.active++;

      void this.measure(item).finally(() => {

        this.active--;

        this.run();
      });
    }
  }

  private sizeFor(url: string, signal: AbortSignal) {

    if (this.recent.has(url)) {
      return this.recent.get(url);
    }

    let request = this.requests.get(url);

    if (!request) {
      request = readSize(url, signal)
        .catch(() => undefined)
        .then((bytes) => {

          this.requests.delete(url);

          if (!signal.aborted) {
            if (this.recent.size >= recentLimit) {
              this.recent.delete(this.recent.keys().next().value!);
            }

            this.recent.set(url, bytes);
          }

          return bytes;
        });
      this.requests.set(url, request);
    }

    return request;
  }

  private async measure(item: Item) {

    const { candidates } = item;

    const { signal } = this.controller;

    const originals = await this.adapter.cachedOriginals?.(item)?.catch(() => undefined);

    // Patreon can choose among several candidates by decoding them at download time.
    // Never substitute a preview or fetch image bodies just to populate a label.
    const direct = candidates?.length === 1 || this.adapter.context.adapter === 'x';

    const url = parseImageUrl(originals?.[0] ?? (direct ? candidates?.[0] : undefined))?.href;

    if (!url || signal.aborted || item.candidates !== candidates || item.fileSize) {
      return;
    }

    const bytes = await this.sizeFor(url, signal);

    if (bytes && !signal.aborted && item.candidates === candidates && !item.fileSize) {
      item.fileSize = bytes;
      this.report(item.key, bytes);
    }
  }
}
