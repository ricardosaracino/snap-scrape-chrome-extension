import { fingerprint } from './batch';
import { DownloadPool } from './pool';
import { Queue, type Effects, type Transfer } from './queue';
import { type openStores } from './store';

interface Tab {
  queue: Queue;
  ready: Promise<void>;
}

export class TabQueues {

  private tabs = new Map<number, Tab>();

  private pool = new DownloadPool();

  private readonly discovered: Promise<void>;

  private restored = Promise.resolve();

  constructor(
    private stores: ReturnType<typeof openStores>,
    private effects: Effects,
  ) {

    this.discovered = this.discover();
  }

  private async discover() {

    const ids = await this.stores.tabIds();

    const stores = ids.map((id) => this.stores.forTab(id));

    const claimed = new Set<number>();

    // Account for every tab before a new or restored queue can dispatch.
    const batches = await Promise.all(stores.map((store) => store.load()));

    for (const [index, id] of ids.entries()) {
      const queue = new Queue(stores[index], this.effects, this.pool);

      const batch = batches[index];

      const ready = queue.restore(Promise.resolve(batch), claimed);

      for (const entry of batch?.entries ?? []) {
        if (entry.downloadId !== undefined) {
          claimed.add(entry.downloadId);
        } else if (entry.state === 'starting' && entry.fingerprint) {
          const { recovering } = this.pool;

          recovering.set(entry.fingerprint, recovering.has(entry.fingerprint) ? null : ready);
        }

        if (entry.state === 'starting' || entry.state === 'transferring') {
          this.pool.reserve(entry, queue);
        }
      }

      this.tabs.set(id, { queue, ready });
    }

    this.restored = Promise.all([...this.tabs.values()].map((tab) => tab.ready)).then(() => {

      this.pool.recovering.clear();
    });
  }

  async forTab(tabId: number) {

    await this.discovered;

    let tab = this.tabs.get(tabId);

    if (!tab) {
      tab = {
        queue: new Queue(this.stores.forTab(tabId), this.effects, this.pool),
        ready: Promise.resolve(),
      };
      this.tabs.set(tabId, tab);
    }

    await tab.ready;

    return tab.queue;
  }

  async cancel(tabId: number, id: string) {

    // A cancellation can wake the worker. Shut the dispatch gate before restore finishes.
    await this.discovered;

    await this.tabs.get(tabId)?.queue.cancel(id);
  }

  async close(tabId: number) {

    await this.discovered;

    const tab = this.tabs.get(tabId);

    if (tab) {
      this.tabs.delete(tabId);
      await tab.queue.close();
    }
  }

  async changed(id: number, change?: Omit<Transfer, 'id'>) {

    await this.discovered;

    // Only unconfirmed starts need to wait for recovery in other tabs.
    if (!this.pool.owners.has(id)) {
      await this.restored;
    }

    const owner = this.pool.owners.get(id);

    if (owner) {
      await owner.changed(id, change);
    } else if (this.pool.starts.size) {
      // Do not block an event on an outstanding download() call.
      void this.pendingOwner(id).then((queue) => queue?.changed(id, change));
    }
  }

  async filename(id: number, url: string, mime: string) {

    await this.discovered;

    const owner = this.pool.owners.get(id) ?? (await this.pendingOwner(id, url));

    if (owner) {
      return owner.filename(id, url, mime);
    }

    // For ambiguous starts, immediately use the unique name passed to download().
    if (this.pool.recovering.size) {
      await this.pool.recovering.get(await fingerprint(url));
    }

    return this.pool.owners.get(id)?.filename(id, url, mime);
  }

  private async pendingOwner(id: number, url?: string) {

    // Several tabs can start the same URL. Only the returned ID proves ownership.
    const starts = [...this.pool.starts.values()].filter(
      (item) => url === undefined || item.url === url,
    );

    if (!starts.length) {
      return;
    }

    return Promise.any(
      starts.map(async ({ queue, start }) => {

        if ((await start) !== id) {
          throw new Error('Different download');
        }

        return queue;
      }),
    ).catch(() => undefined);
  }
}
