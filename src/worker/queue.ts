import {
  imageFormat,
  imageUrl,
  isSmall,
  minImageSize,
  parallelLimit,
  urlFormat,
  type DownloadOptions,
  type Mode,
  type Progress,
  type Resolution,
  type Result,
  type Target,
} from '../model';
import {
  advanceProgress,
  filename,
  fingerprint,
  isLive,
  pending,
  prefix,
  progress,
  type Batch,
  type Entry,
} from './batch';
import { DownloadPool } from './pool';
import { type Store } from './store';

const progressInterval = 100;

export interface Transfer {
  id: number;
  state: 'in_progress' | 'complete' | 'interrupted';
  mime?: string;
  error?: string;
}

export interface Effects {
  resolve(batch: Batch, entry: Entry): Promise<Resolution>;

  abort(batch: Batch): void;

  start(url: string, filename: string): Promise<number>;

  search(id: number): Promise<Transfer | undefined>;

  recover(entry: Entry, claimed: Set<number>, shared: boolean): Promise<Transfer | undefined>;

  cancel(id: number): Promise<void>;

  report(batch: Batch, entry: Entry, result?: Result): void;

  notify(progress: Progress): void;
}

function terminal(entry: Entry, file?: Transfer) {

  const format = file?.mime && imageFormat(file.mime);

  if (format) {
    entry.format = format;
  }

  if (file?.state === 'in_progress') {
    entry.state = 'transferring';
  } else if (
    file?.state === 'complete' &&
    (!file.mime || !!format || file.mime === 'application/octet-stream')
  ) {
    entry.state = 'saved';
  } else if (file?.error === 'USER_CANCELED') {
    entry.state = 'cancelled';
  } else {
    entry.state = 'failed';
    entry.error = file?.error || 'Transfer unavailable or invalid format';
  }
}

export class Queue {

  private current?: Batch;

  private closed = false;

  private stopRequested?: string;

  private serial = Promise.resolve();

  private cursor = 0;

  private active = new Set<Entry>();

  // Set only once a parallel batch is ready to handle events outside the lifecycle lock.
  private parallelProgress?: Progress;

  private progressTimer?: ReturnType<typeof setTimeout>;

  // Only keep the original URL in memory while a parallel transfer is active.
  private urls = new Map<Entry, string>();

  private mimes = new WeakMap<Entry, string>();

  constructor(
    private store: Store,
    private effects: Effects,
    private pool = new DownloadPool(),
  ) {
  }

  // Batch lifecycle and sequential downloads retain their original ordering.
  private run<T>(task: () => Promise<T>) {

    const next = this.serial.then(task);

    this.serial = next.then(
      () => undefined,
      () => undefined,
    );

    return next;
  }

  // Parallel operations claim their entry synchronously and recheck it after I/O.
  // Until restore has reconciled the batch, events must still wait for that barrier.
  private update<T>(batch: Batch | undefined, task: () => Promise<T>) {

    return batch === this.current && this.parallelProgress ? task() : this.run(task);
  }

  status() {

    const state = this.parallelProgress ?? (this.current && progress(this.current));

    return state && !state.done ? { ...state } : null;
  }

  private reset(batch: Batch) {

    this.current = batch;
    this.cursor = 0;
    this.parallelProgress = undefined;

    this.active.clear();

    this.urls.clear();
  }

  begin(target: Target, keys: string[], mode: Mode, options: DownloadOptions = {}) {

    return this.run(async () => {

      if (this.closed || !keys.length || new Set(keys).size !== keys.length) {
        return false;
      }

      if (this.current && this.status()) {
        const current = this.current;

        if (
          !options.onDemand ||
          !current.options?.onDemand ||
          current.cancelled ||
          this.stopRequested === current.id ||
          current.target.tabId !== target.tabId ||
          current.target.documentId !== target.documentId ||
          current.target.source.session !== target.source.session ||
          current.target.source.revision !== target.source.revision
        ) {
          return false;
        }

        return this.append(current, keys, options);
      }

      const batch = await this.store.create(target, keys, mode, options).catch(() => undefined);

      if (!batch) {
        return false;
      }

      this.reset(batch);

      await this.advance(batch, []);

      return !batch.cancelled;
    });
  }

  private async save(batch: Batch, changed: Entry[]): Promise<boolean> {

    try {

      await this.store.save(batch, changed);

      return true;

    } catch {

      // Session memory is limited. Stop this tab before an outdated checkpoint
      // can replay downloads, and never fall back to disk.
      if (batch === this.current && !batch.cancelled) {
        console.warn('[Snap Scrape] Could not update the session queue. Stopping this batch.');
        await this.stop(
          batch,
          changed.filter((entry) => !isLive(entry) && entry.state !== 'pending'),
        );
      }

      return false;
    }
  }

  private async append(batch: Batch, keys: string[], options: DownloadOptions) {

    const busy = new Set(
      batch.entries
        .filter((entry) => entry.state === 'pending' || isLive(entry))
        .map((entry) => entry.key),
    );

    const added = (options.bottomUp ? keys.toReversed() : keys)
      .filter((key) => !busy.has(key))
      .map((key, index) => pending(key, batch.entries.length + index));

    if (added.length) {
      batch.entries.push(...added);

      if (this.parallelProgress) {
        this.parallelProgress = { ...this.parallelProgress, total: batch.entries.length };
      }

      if (!(await this.save(batch, added))) {
        return false;
      }

      await this.advance(batch, []);
    }

    return true;
  }

  restore(saved?: Promise<Batch | undefined>, claimed = new Set<number>()) {

    return this.run(async () => {

      const batch = await (saved ?? this.store.load());

      if (!batch) {
        return;
      }

      this.reset(batch);

      const changed: Entry[] = [];

      if (batch.entries.some((entry) => entry.state === 'resolving')) {
        this.effects.abort(batch);
      }

      // Known IDs are independent. Ambiguous starts still claim matching files one at a time.
      const lookups = new Map<number, Promise<Transfer | undefined>>();

      for (const entry of batch.entries) {
        if (entry.downloadId !== undefined) {
          const id = entry.downloadId;

          claimed.add(id);

          if (entry.state === 'starting' || entry.state === 'transferring') {
            lookups.set(
              id,
              this.effects.search(id).catch(() => undefined),
            );
          }
        }
      }

      for (const entry of batch.entries) {
        if (entry.state === 'starting' || entry.state === 'transferring') {
          const file =
            entry.downloadId === undefined
              ? await this.effects
                .recover(
                  entry,
                  claimed,
                  this.pool.recovering.get(entry.fingerprint ?? '') === null,
                )
                .catch(() => undefined)
              : await lookups.get(entry.downloadId);

          if (file) {
            entry.downloadId = file.id;
            claimed.add(file.id);

            if (file.mime) {
              this.mimes.set(entry, file.mime);
            }
          }

          // A retry of an unconfirmed sequential start could overlap its original transfer.
          if (!file && entry.state === 'starting' && batch.mode === 'parallel') {
            entry.state = 'pending';
            entry.downloadId = undefined;
          } else {
            terminal(entry, file);
          }

          changed.push(entry);
        } else if (entry.state === 'resolving') {
          entry.state = 'pending';
          changed.push(entry);
        }

        if (isLive(entry)) {
          this.active.add(entry);
          this.pool.reserve(entry, this);
        }
      }

      if (this.closed || batch.cancelled || this.stopRequested === batch.id) {
        await this.stop(batch, changed);
      } else {
        await this.advance(batch, changed);
      }
    });
  }

  private async notify(batch: Batch, changed: Entry[], stopping = false) {

    const previous = this.parallelProgress;

    const counts =
      previous && !batch.cancelled
        ? advanceProgress(previous, changed, this.active.size)
        : progress(batch);

    // Keep the batch busy until the last cancellation checkpoint is durable.
    if (stopping) {
      counts.done = false;
    }

    if (batch.mode === 'parallel') {
      this.parallelProgress = counts;
    }

    if (previous && !batch.cancelled && !counts.done) {
      this.progressTimer ??= setTimeout(() => {

        this.progressTimer = undefined;

        if (batch === this.current && !batch.cancelled && this.parallelProgress) {
          this.effects.notify(this.parallelProgress);
        }
      }, progressInterval);

      return;
    }

    clearTimeout(this.progressTimer);

    this.progressTimer = undefined;

    if (counts.done) {
      // The page owns the results. Only an unfinished queue needs recovery data.
      this.current = undefined;
      this.parallelProgress = undefined;

      await this.store.remove();
    }

    this.effects.notify(counts);
  }

  private async advance(batch: Batch, changed: Entry[]) {

    if (!batch.cancelled && changed.some((entry) => entry.state === 'cancelled')) {
      await this.stop(batch, changed);

      return;
    }

    // A sequential failure ends the batch. Persist the failure and unstarted items together.
    if (batch.mode === 'sequential' && changed.some((entry) => entry.state === 'failed')) {
      for (const entry of batch.entries) {
        if (entry.state === 'pending') {
          entry.state = 'cancelled';
          changed.push(entry);
        }
      }
    }

    const limit = batch.mode === 'parallel' ? parallelLimit : 1;

    const launch: Entry[] = [];

    for (const entry of changed) {
      if (!isLive(entry)) {
        this.active.delete(entry);
        this.urls.delete(entry);
        this.mimes.delete(entry);

        // A cancelled download() can still return a live Chrome ID. Hold its
        // slot until started() has cancelled that transfer.
        if (entry.downloadId !== undefined || !this.pool.starts.has(entry)) {
          this.pool.release(entry, this);
        }
      }
    }

    while (
      !this.closed &&
      !batch.cancelled &&
      this.stopRequested !== batch.id &&
      this.active.size < limit &&
      this.cursor < batch.entries.length
      ) {
      const entry = batch.entries[this.cursor];

      if (entry.state === 'pending') {
        if (!this.pool.take(this, entry, () => this.resume(batch, entry))) {
          break;
        }

        entry.state = 'resolving';
        this.active.add(entry);
        launch.push(entry);
      }

      this.cursor++;
    }

    const writes = [...new Set([...changed, ...launch])];

    const cancelling = batch.cancelled;

    const checkpoint = writes.length && !cancelling ? this.save(batch, writes) : undefined;

    // Fill vacated slots immediately. Resolution can overlap the previous file's write,
    // but the replacement cannot dispatch until both checkpoints have committed.
    const lookups = this.parallelProgress ? launch.map((entry) => this.lookup(batch, entry)) : [];

    if (checkpoint && !(await checkpoint)) {
      return;
    }

    if (batch !== this.current) {
      return;
    }

    for (const entry of writes) {
      if (entry.state === 'resolving') {
        this.effects.report(batch, entry);
      } else if (entry.state === 'saved' || entry.state === 'failed' || entry.state === 'skipped') {
        this.effects.report(batch, entry, entry.state);
      }
    }

    if (cancelling !== batch.cancelled) {
      return;
    }

    await this.notify(batch, changed);

    for (const [index, entry] of launch.entries()) {
      if (this.stopRequested !== batch.id && this.isCurrent(batch, entry)) {
        void this.resolve(batch, entry, lookups[index]);
      }
    }
  }

  private resume(batch: Batch, entry: Entry) {

    void this.update(batch, async () => {

      if (batch === this.current && entry.state === 'pending') {
        await this.advance(batch, []);
      }
    });
  }

  private isCurrent(batch: Batch, entry: Entry) {

    return !this.closed && batch === this.current && !batch.cancelled && this.active.has(entry);
  }

  private async saveName(batch: Batch, entry: Entry) {

    const handle = batch.target.source.handle;

    entry.stem = prefix(handle) + ' ' + (await this.store.nextTimestamp(handle));

    await this.store.save(batch, [entry]);

    return entry.stem;
  }

  private lookup(batch: Batch, entry: Entry) {

    return this.effects.resolve(batch, entry).catch(() => undefined);
  }

  private async resolve(batch: Batch, entry: Entry, lookup = this.lookup(batch, entry)) {

    const result: Resolution = (await lookup) ?? { kind: 'unavailable' };

    const url =
      result.kind === 'ready' && result.width > 0 && result.height > 0 && imageUrl(result.url);

    const hash = url && (await fingerprint(url));

    const tooSmall =
      result.kind === 'ready' && batch.options?.ignoreSmall && isSmall(result.width, result.height);

    await this.update(batch, async () => {

      if (
        !this.isCurrent(batch, entry) ||
        this.stopRequested === batch.id ||
        entry.state !== 'resolving'
      ) {
        return;
      }

      if (result.kind !== 'ready' || !url || !hash) {
        entry.state =
          result.kind === 'noHighRes'
            ? 'skipped'
            : result.kind === 'cancelled'
              ? 'cancelled'
              : 'failed';

        if (entry.state === 'failed') {
          entry.error =
            result.kind === 'ready' ? 'Invalid image' : result.reason || 'Image unavailable';
        } else if (result.kind === 'noHighRes') {
          entry.error = result.reason || 'No high-resolution file';
        }

        const changed = [entry];

        if (result.kind === 'unavailable' && batch.mode === 'parallel') {
          // The document is gone. Do not send thousands of messages to a dead tab.
          for (const waiting of batch.entries) {
            if (waiting.state === 'pending') {
              waiting.state = 'failed';
              waiting.error = 'Source unavailable';
              changed.push(waiting);
            }
          }
        }

        await this.advance(batch, changed);

        return;
      }

      if (tooSmall) {
        entry.state = 'skipped';
        entry.error = `Image is ${result.width} × ${result.height} px. Both sides must be at least ${minImageSize} px.`;
        await this.advance(batch, [entry]);

        return;
      }

      if (batch.options?.handleFolder) {
        entry.folder = prefix(result.author || batch.target.source.handle);
      }

      entry.state = 'starting';
      entry.attemptedAt = Date.now();
      entry.fingerprint = hash;
      entry.format = urlFormat(url);

      const preparing =
        batch.mode === 'parallel' ? this.store.prepare(batch, entry) : this.saveName(batch, entry);

      const stem = await preparing.catch(() => undefined);

      if (!this.isCurrent(batch, entry) || entry.state !== 'starting') {
        return;
      }

      if (!stem) {
        entry.state = 'failed';
        entry.error = 'Could not save the download start';
        await this.advance(batch, [entry]);

        return;
      }

      entry.stem = stem;

      if (batch.mode === 'parallel') {
        this.urls.set(entry, url);
      }

      if (this.closed || this.stopRequested === batch.id) {
        return;
      }

      const start = this.effects.start(url, filename(entry));

      this.pool.starts.set(entry, { queue: this, start, url });

      void start
        .then(
          (id) => this.started(batch, entry, id),
          () => this.started(batch, entry),
        )
        .finally(() => {

          this.pool.starts.delete(entry);

          if (entry.downloadId === undefined && !this.active.has(entry)) {
            this.pool.release(entry);
          }
        });
    });
  }

  private started(batch: Batch, entry: Entry, id?: number) {

    return this.update(batch, async () => {

      if (!this.isCurrent(batch, entry)) {
        if (id !== undefined && entry.state !== 'saved') {
          await this.effects.cancel(id);
        }

        return;
      }

      if (id === undefined) {
        entry.state = 'failed';
        entry.error = 'Chrome could not start the download';
        await this.advance(batch, [entry]);

        return;
      }

      // A filename event can identify an early transfer by URL. The returned ID
      // is authoritative when several selected entries share that URL.
      this.pool.owners.set(id, this);

      if (entry.state === 'starting' || entry.downloadId !== id) {
        entry.downloadId = id;
        entry.state = 'transferring';

        await this.save(batch, [entry]);
      }

      // A fast transfer can finish before the promise returning its ID.
      if (this.isCurrent(batch, entry) && entry.downloadId === id) {
        await this.check(batch, entry, id);
      }
    });
  }

  private async check(batch: Batch, entry: Entry, id: number, change?: Omit<Transfer, 'id'>) {

    const mime = change?.mime ?? this.mimes.get(entry);

    const sufficient =
      (change?.state === 'complete' && mime !== undefined) ||
      (change?.state === 'interrupted' && change.error);

    const file =
      batch.mode === 'parallel' && sufficient
        ? { id, ...change, mime }
        : await this.effects.search(id).catch(() => undefined);

    if (!this.isCurrent(batch, entry) || entry.downloadId !== id || !isLive(entry)) {
      return;
    }

    if (file?.state !== 'in_progress') {
      terminal(entry, file);
      await this.advance(batch, [entry]);
    } else if (file.mime && !this.mimes.has(entry)) {
      this.mimes.set(entry, file.mime);
    }
  }

  changed(id: number, change?: Omit<Transfer, 'id'>) {

    return this.update(this.current, async () => {

      const batch = this.current;

      const entry = [...this.active].find((entry) => entry.downloadId === id);

      if (batch && entry && this.isCurrent(batch, entry)) {
        await this.check(batch, entry, id, change);
      }
    });
  }

  async filename(id: number, url: string, mime: string) {

    const hash = this.parallelProgress ? undefined : await fingerprint(url);

    return this.update(this.current, async () => {

      const batch = this.current;

      if (!batch || this.closed || batch.cancelled) {
        return;
      }

      const entries = [...this.active];

      const entry =
        entries.find((value) => value.downloadId === id) ??
        entries.find(
          (value) =>
            value.state === 'starting' &&
            (hash ? value.fingerprint === hash : this.urls.get(value) === url) &&
            value.downloadId === undefined,
        );

      if (!entry) {
        return;
      }

      const original = this.urls.get(entry);

      // Restored transfers only have a fingerprint. Live parallel transfers need no digest.
      if (
        (original ? original !== url : entry.fingerprint !== (hash ?? (await fingerprint(url)))) ||
        !this.isCurrent(batch, entry)
      ) {
        return;
      }

      entry.downloadId = id;
      entry.format = imageFormat(mime) || entry.format;

      // Only sequential downloads follow the response time. Parallel downloads
      // keep their dispatch timestamp even if responses arrive out of order.
      if (batch.mode === 'sequential') {
        await this.saveName(batch, entry);
      } else {
        this.mimes.set(entry, mime);

        // Usually started() already recorded this ID. Recovery can get the
        // corrected format from Chrome's MIME type.
        if (entry.state === 'starting') {
          entry.state = 'transferring';
          await this.save(batch, [entry]);

          if (!this.isCurrent(batch, entry)) {
            return;
          }
        }
      }

      return filename(entry);
    });
  }

  cancel(id: string) {

    // Close the dispatch gate even if a serialized write is still in flight.
    if (!this.current || this.current.id === id) {
      this.stopRequested = id;
    }

    return this.run(async () => {

      const batch = this.current;

      if (!batch || batch.id !== id || batch.cancelled || !this.status()) {
        return;
      }

      await this.stop(batch, []);
    });
  }

  close() {

    this.closed = true;

    return this.run(async () => {

      const batch = this.current;

      if (batch && this.status()) {
        await this.stop(batch, []);
      }
    });
  }

  private async stop(batch: Batch, changed: Entry[]) {

    if (!batch.cancelled) {
      batch.cancelled = true;
      await this.store.save(batch, []).catch(() => this.store.remove());
      await this.notify(batch, [], true);
    }

    this.effects.abort(batch);

    const transfers: Promise<void>[] = [];

    for (const entry of batch.entries) {
      if (entry.state === 'pending' || isLive(entry)) {
        changed.push(entry);

        if (entry.downloadId === undefined) {
          entry.state = 'cancelled';
        } else if (batch.mode === 'parallel') {
          transfers.push(this.stopTransfer(entry, entry.downloadId));
        } else {
          await this.stopTransfer(entry, entry.downloadId);
        }
      }
    }

    if (transfers.length) {
      await Promise.all(transfers);
    }

    await this.advance(batch, changed);
  }

  private async stopTransfer(entry: Entry, id: number) {

    const file = await this.effects.search(id).catch(() => undefined);

    if (file?.state === 'complete') {
      terminal(entry, file);

      return;
    }

    await this.effects.cancel(id);

    entry.state = 'cancelled';
  }
}
