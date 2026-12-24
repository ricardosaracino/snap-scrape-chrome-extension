import { type DownloadOptions, type Mode, type Target } from '../model';
import { fingerprint, freeze, isLive, pending, prefix, type Batch, type Entry } from './batch';

interface SessionStorage {
  get(keys: string | string[]): Promise<Record<string, unknown>>;

  getKeys(): Promise<string[]>;

  set(items: Record<string, unknown>): Promise<void>;

  remove(keys: string[]): Promise<void>;
}

type Order = Omit<Batch, 'entries'> & { keys: string[] };

export interface Store {
  create(
    target: Target,
    keys: string[],
    mode: Mode,
    options?: DownloadOptions,
    markPending?: (batch: Batch) => Entry[],
  ): Promise<Batch>;

  load(): Promise<Batch | undefined>;

  remove(): Promise<void>;

  hasDownloaded(hash: string): boolean;

  prepare(batch: Batch, entry: Entry): Promise<string>;

  save(batch: Batch, changed: Entry[]): Promise<void>;
}

function order({ entries, ...meta }: Batch): Order {

  return { ...meta, keys: entries.map((entry) => entry.key) };
}

export function openStores(session: SessionStorage) {

  // Group by the first byte of the URL digest. A completion only rewrites one small
  // list, and at most 256 lists of 64 digests share session memory with the queues.
  const history = new Map<string, string[]>();

  const historyKey = (hash: string) => 'saved:' + hash.slice(0, 2);

  const historyKeys = Array.from({ length: 256 }, (_, i) =>
    historyKey(i.toString(16).padStart(2, '0')),
  );

  // One writer owns all tabs. Allocate names in write order, even if two
  // tabs start the same author's files in the same millisecond.
  const loaded = session.get(historyKeys).then((records) => {

    for (const [key, hashes] of Object.entries(records)) {
      if (Array.isArray(hashes)) {
        history.set(key, hashes);
      }
    }
  });

  let committed = loaded;

  function hasDownloaded(hash: string) {

    return history.get(historyKey(hash))?.includes(hash) ?? false;
  }

  function schedule(task: () => Promise<void>) {

    const done = committed.then(task);

    committed = done.catch(() => undefined);

    return done;
  }

  const clocks = new Map<string, number>();

  async function reserve(handles: string[], records: Record<string, unknown>) {

    const keys = handles.map((handle) => 'clock:' + handle.toLowerCase());

    const missing = [...new Set(keys.filter((key) => !clocks.has(key)))];

    const saved = missing.length ? await session.get(missing) : {};

    const now = Date.now();

    const local = now - new Date(now).getTimezoneOffset() * 60_000;

    // Advance ties per handle, including repeated authors within one parallel write.
    return keys.map((key) => {

      const previous = clocks.get(key) ?? Number(saved[key] ?? 0);

      const timestamp = Math.max(local, previous + 1);

      clocks.set(key, timestamp);

      records[key] = timestamp;

      return new Date(timestamp).toISOString().slice(2).replace(/\D/g, '');
    });
  }

  function forTab(tabId: number): Store {

    const key = `queue:${tabId}`;

    const row = (position: number) => `${key}:${position}`;

    interface Checkpoint {
      batch: Batch;
      entries: Map<number, Entry>;
      starts: Entry[];
      saveOrder: boolean;
      done: Promise<void>;
    }

    let writing: Checkpoint | undefined;

    async function commit(write: Checkpoint) {

      if (writing === write) {
        writing = undefined;
      }

      const { batch, entries, starts } = write;

      const records: Record<string, unknown> = {};

      if (starts.length) {
        const handles = starts.map((entry) => entry.handle ?? prefix(batch.target.source.handle));

        const stamps = await reserve(handles, records);

        for (const [index, entry] of starts.entries()) {
          entry.stem = handles[index] + ' ' + stamps[index];
        }
      }

      if (write.saveOrder) {
        records[key] = order(batch);
      }

      // A paused entry only needs its selection to recover a pending decision.
      for (const entry of entries.values()) {
        const { state, downloadId } = entry;

        if (state === 'saved' && entry.fingerprint) {
          const bucket = historyKey(entry.fingerprint);

          records[bucket] = history.get(bucket);
        }

        records[row(entry.position)] = JSON.stringify(
          isLive(entry)
            ? entry
            : { state, downloadId, duplicateSelection: entry.duplicateSelection },
        );
      }

      // Write the clock and recoverable starts together before dispatch.
      await session.set(records);
    }

    function checkpoint(batch: Batch, changed: Entry[], start?: Entry) {

      if (!writing || writing.batch !== batch) {
        const write: Checkpoint = {
          batch,
          entries: new Map(),
          starts: [],
          saveOrder: false,
          done: schedule(() => commit(write)),
        };

        writing = write;
      }

      // Keep a decision or cancellation even when another transfer joins the same write.
      writing.saveOrder ||= batch.cancelled || (!start && !changed.length);

      for (const entry of changed) {
        // Losing the source can dismiss a duplicate question without a panel reply.
        writing.saveOrder ||=
          entry.state === 'pending' ||
          (entry.state === 'failed' && entry.duplicateSelection !== undefined);

        // Publish a completed URL before another tab can claim the released slot.
        if (entry.state === 'saved' && entry.fingerprint) {
          const hash = entry.fingerprint;

          const bucket = historyKey(hash);

          const recent = history.get(bucket) ?? [];

          history.set(bucket, [hash, ...recent.filter((value) => value !== hash)].slice(0, 64));
        }

        writing.entries.set(entry.position, { ...entry });
      }

      if (start) {
        writing.entries.set(start.position, start);
        writing.starts.push(start);
      }

      return writing.done;
    }

    return {
      async create(target, keys, mode, options, markPending) {

        if (target.tabId !== tabId) {
          throw new Error('The source tab does not own this queue');
        }

        const batch = freeze(target, keys, mode, options);

        // Recovery must never see the order without its pending duplicate decision.
        await checkpoint(batch, markPending?.(batch) ?? []);

        return batch;
      },
      async load() {

        await committed;

        const saved = (await session.get(key))[key] as Order | undefined;

        if (!saved) {
          return;
        }

        const { keys, ...meta } = saved;

        const rows = await session.get(keys.map((_, index) => row(index)));

        const entries = keys.map((id, index): Entry => {

          const record = rows[row(index)];

          const entry = pending(id, index);

          return typeof record === 'string' ? Object.assign(entry, JSON.parse(record)) : entry;
        });

        return { ...meta, entries };
      },
      remove() {

        return schedule(async () => {

          const keys = await session.getKeys();

          await session.remove(keys.filter((name) => name === key || name.startsWith(key + ':')));
        });
      },
      hasDownloaded,
      async prepare(batch, entry) {

        const start = { ...entry };

        await checkpoint(batch, [], start);

        return start.stem;
      },
      save: (batch, changed) => checkpoint(batch, changed),
    };
  }

  return {
    async savedImages(urls: string[]) {

      await loaded;

      if (!history.size) {
        return [];
      }

      // Only completed downloads belong in the gallery. Return indices, not signed links.
      const hashes = await Promise.all(urls.map(fingerprint));

      return hashes.flatMap((hash, index) => (hasDownloaded(hash) ? [index] : []));
    },
    async tabIds() {

      await committed;

      const keys = await session.getKeys();

      return keys.filter((key) => /^queue:\d+$/.test(key)).map((key) => Number(key.slice(6)));
    },
    forTab,
  };
}
