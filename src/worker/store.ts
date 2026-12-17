import { type DownloadOptions, type Mode, type Target } from '../model';
import { freeze, isLive, pending, prefix, type Batch, type Entry } from './batch';

interface SessionStorage {
  get(keys: string | string[]): Promise<Record<string, unknown>>;

  getKeys(): Promise<string[]>;

  set(items: Record<string, unknown>): Promise<void>;

  remove(keys: string[]): Promise<void>;
}

type Order = Omit<Batch, 'entries'> & { keys: string[] };

export interface Store {
  create(target: Target, keys: string[], mode: Mode, options?: DownloadOptions): Promise<Batch>;

  load(): Promise<Batch | undefined>;

  remove(): Promise<void>;

  nextTimestamp(handle: string): Promise<string>;

  prepare(batch: Batch, entry: Entry): Promise<string>;

  save(batch: Batch, changed: Entry[]): Promise<void>;
}

function order({ entries, ...meta }: Batch): Order {

  return { ...meta, keys: entries.map((entry) => entry.key) };
}

function timestamp(ticks: number) {

  return new Date(Math.floor(ticks / 10)).toISOString().replace(/\D/g, '') + (ticks % 10);
}

export function openStores(session: SessionStorage) {

  // One writer owns all tabs. Allocate names in write order, even if two
  // tabs start the same author's files in the same millisecond.
  let committed = Promise.resolve();

  function schedule(task: () => Promise<void>) {

    const done = committed.then(task);

    committed = done.catch(() => undefined);

    return done;
  }

  const clocks = new Map<string, number>();

  async function reserve(handle: string, records: Record<string, unknown>, count: number) {

    const key = 'clock:' + prefix(handle).toLowerCase();

    const previous = clocks.get(key) ?? Number((await session.get(key))[key] ?? 0);

    // Shift to local wall time. Use the fourth fractional digit to break ties.
    const now = Date.now();

    const local = now - new Date(now).getTimezoneOffset() * 60_000;

    const first = Math.max(local * 10, previous + 1);

    const last = first + count - 1;

    clocks.set(key, last);

    records[key] = last;

    return first;
  }

  function forTab(tabId: number): Store {

    const key = `queue:${tabId}`;

    const row = (position: number) => `${key}:${position}`;

    interface Checkpoint {
      batch: Batch;
      entries: Map<number, Entry>;
      starts: Entry[];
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
        const handle = prefix(batch.target.source.handle);

        let ticks = await reserve(handle, records, starts.length);

        for (const entry of starts) {
          entry.stem = handle + ' ' + timestamp(ticks++);
        }
      }

      // Keep the order once. Only an on-demand append or cancellation changes it.
      if (batch.cancelled || [...entries.values()].some((entry) => entry.state === 'pending')) {
        records[key] = order(batch);
      }

      // After a transfer, recovery only needs the result for progress and the
      // Chrome ID to prevent another start from claiming the same download.
      for (const entry of entries.values()) {
        const { state, downloadId } = entry;

        records[row(entry.position)] = JSON.stringify(
          isLive(entry) ? entry : { state, downloadId },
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
          done: schedule(() => commit(write)),
        };

        writing = write;
      }

      for (const entry of changed) {
        writing.entries.set(entry.position, { ...entry });
      }

      if (start) {
        writing.entries.set(start.position, start);
        writing.starts.push(start);
      }

      return writing.done;
    }

    return {
      async create(target, keys, mode, options) {

        if (target.tabId !== tabId) {
          throw new Error('The source tab does not own this queue');
        }

        const batch = freeze(target, keys, mode, options);

        await schedule(() => session.set({ [key]: order(batch) }));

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
      async nextTimestamp(handle) {

        let ticks = 0;

        await schedule(async () => {

          const records = {};

          ticks = await reserve(handle, records, 1);

          await session.set(records);
        });

        return timestamp(ticks);
      },
      async prepare(batch, entry) {

        const start = { ...entry };

        await checkpoint(batch, [], start);

        return start.stem;
      },
      save: (batch, changed) => checkpoint(batch, changed),
    };
  }

  return {
    async tabIds() {

      await committed;

      const keys = await session.getKeys();

      return keys.filter((key) => /^queue:\d+$/.test(key)).map((key) => Number(key.slice(6)));
    },
    forTab,
  };
}
