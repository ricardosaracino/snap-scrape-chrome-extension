import {
  imageFormat,
  isSmall,
  minImageSize,
  parallelLimit,
  parseImageUrl,
  urlFormat,
  type DownloadOptions,
  type DuplicateCheck,
  type Mode,
  type Progress,
  type Resolution,
  type ResultUpdate,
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

type Duplicates = Map<string, 'saved' | 'active'>;

export interface Transfer {
  id: number;
  state: 'in_progress' | 'complete' | 'interrupted';
  mime?: string;
  fileSize?: number;
  totalBytes?: number;
  bytesReceived?: number;
  error?: string;
}

export interface Effects {
  resolve(batch: Batch, entry: Entry): Promise<Resolution>;

  abort(batch: Batch): void;

  start(url: string, filename: string): Promise<number>;

  search(id: number): Promise<Transfer | undefined>;

  recover(entry: Entry, claimed: Set<number>, shared: boolean): Promise<Transfer | undefined>;

  cancel(id: number): Promise<void>;

  report(batch: Batch, entry: Entry, result?: ResultUpdate['result']): void;

  notify(progress: Progress): void;
}

// Each click or drag appends a range with its own settings and duplicate decision.
// The exclusive ends are ordered, even when a range downloads bottom up.
function selectionIndex({ selections }: Batch, { position }: Entry) {

  let low = 0;
  let high = selections.length - 1;

  while (low < high) {
    const mid = (low + high) >>> 1;

    if (position < selections[mid].end) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }

  return low;
}

function optionsFor(batch: Batch, entry: Entry) {

  return batch.selections[selectionIndex(batch, entry)].options ?? batch.options;
}

function isFinished(entry: Entry) {

  return entry.state !== 'pending' && !isLive(entry);
}

function promptForDuplicates(batch: Batch, selection: number, inProgress = false) {

  const group = batch.selections[selection];

  const first = batch.selections[selection - 1]?.end ?? 0;

  // A second selection can need its own prompt while the first is still open.
  group.inProgress ||= inProgress;

  batch.duplicate ??= {
    selection,
    multiple: group.end - first > 1,
    inProgress: group.inProgress,
  };
}

function skipGif(batch: Batch, entry: Entry, format?: string) {

  if (format !== 'gif' || optionsFor(batch, entry)?.ignoreGifs === false) {
    return false;
  }

  entry.state = 'skipped';
  entry.error = 'GIF skipped. Turn off “Ignore GIFs” in Settings to download it.';

  return true;
}

function terminal(entry: Entry, file?: Transfer) {

  const format = file?.mime && imageFormat(file.mime);

  if (format) {
    entry.format = format;
  }

  if (file?.state === 'in_progress') {
    entry.state = 'transferring';
    entry.fileSize = file.totalBytes;
  } else if (
    file?.state === 'complete' &&
    (!file.mime || !!format || file.mime === 'application/octet-stream')
  ) {
    entry.state = 'saved';
    entry.fileSize = [file.fileSize, file.bytesReceived, file.totalBytes, entry.fileSize].find(
      (bytes) => bytes !== undefined && bytes > 0,
    );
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
  ) {}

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

  private duplicateStatus(hash: string) {

    const match = this.pool.matchingDownload(hash);

    if (match) {
      return match.state === 'saved' ? 'saved' : 'active';
    }

    return this.store.hasDownloaded(hash) ? 'saved' : undefined;
  }

  private async findDuplicates({ saved, links }: DuplicateCheck) {

    const duplicates: Duplicates = new Map(saved.map((key) => [key, 'saved']));

    // Hash known links in memory. Never fetch full-size images or store signed links for this check.
    await Promise.all(
      links.map(async ([key, url]) => {

        const status = this.duplicateStatus(await fingerprint(url));

        if (status) {
          duplicates.set(key, status);
        }
      }),
    );

    return duplicates;
  }

  private markDuplicates(batch: Batch, entries: Entry[], duplicates?: Duplicates) {

    if (!duplicates?.size) {
      return [];
    }

    const selection = batch.selections.length - 1;

    const matches: Entry[] = [];

    let inProgress = false;

    for (const entry of entries) {
      const status = duplicates.get(entry.key);

      if (status) {
        inProgress ||= status === 'active';
        entry.duplicateSelection = selection;
        matches.push(entry);
      }
    }

    if (matches.length) {
      promptForDuplicates(batch, selection, inProgress);
    }

    return matches;
  }

  begin(
    target: Target,
    keys: string[],
    mode: Mode,
    options: DownloadOptions = {},
    selection?: DuplicateCheck,
  ) {

    return this.run(async () => {

      if (this.closed || !keys.length || new Set(keys).size !== keys.length) {
        return false;
      }

      const duplicates =
        selection && keys.length > 1 ? await this.findDuplicates(selection) : undefined;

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

        return this.append(current, keys, options, duplicates);
      }

      const batch = await this.store
        .create(target, keys, mode, options, (initial) =>
          this.markDuplicates(initial, initial.entries, duplicates),
        )
        .catch(() => undefined);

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
        await this.stop(batch, changed);
      }

      return false;
    }
  }

  private async append(
    batch: Batch,
    keys: string[],
    options: DownloadOptions,
    duplicates?: Duplicates,
  ) {

    const busy = new Set<string>();

    for (const entry of batch.entries) {
      if (!isFinished(entry)) {
        busy.add(entry.key);
      }
    }

    const added = (options.bottomUp ? keys.toReversed() : keys)
      .filter((key) => !busy.has(key))
      .map((key, index) => pending(key, batch.entries.length + index));

    if (added.length) {
      batch.entries.push(...added);
      batch.selections.push({ end: batch.entries.length, options });
      this.markDuplicates(batch, added, duplicates);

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

  decideDuplicates(id: string, selection: number, allow: boolean) {

    return this.run(async () => {

      const batch = this.current;

      if (
        !batch ||
        batch.id !== id ||
        batch.cancelled ||
        this.closed ||
        this.stopRequested === id ||
        !batch.duplicate ||
        batch.duplicate.selection !== selection
      ) {
        return false;
      }

      batch.selections[selection].allowDuplicates = allow;

      batch.duplicate = undefined;

      const declined: Entry[] = [];

      for (const entry of batch.entries) {
        const index = entry.duplicateSelection;

        if (entry.state !== 'pending' || index === undefined) {
          continue;
        }

        // Clear every declined image now, even if it's far behind the current transfer.
        if (index === selection && !allow) {
          entry.state = 'skipped';
          declined.push(entry);
        } else if (batch.selections[index].allowDuplicates === undefined) {
          promptForDuplicates(batch, index);
        }
      }

      if (!(await this.save(batch, []))) {
        return false;
      }

      await this.advance(batch, declined);

      return true;
    });
  }

  restore(saved?: Promise<Batch | undefined>, claimed = new Set<number>()) {

    return this.run(async () => {

      const batch = saved ? await saved : await this.store.load();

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
          } else if (
            file?.state === 'in_progress' &&
            skipGif(batch, entry, imageFormat(file.mime ?? ''))
          ) {
            await this.effects.cancel(file.id);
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
          this.effects.report(batch, entry, 'downloading');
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

    counts.duplicate = batch.duplicate;

    // Keep the batch busy until the last cancellation checkpoint is durable.
    if (stopping) {
      counts.done = false;
    }

    if (batch.mode === 'parallel') {
      this.parallelProgress = counts;
    }

    if (previous && previous.duplicate === counts.duplicate && !batch.cancelled && !counts.done) {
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
      !batch.duplicate &&
      this.stopRequested !== batch.id &&
      this.active.size < limit &&
      this.cursor < batch.entries.length
    ) {
      const entry = batch.entries[this.cursor];

      if (entry.state === 'pending') {
        // A paused transfer may have disappeared while the worker slept. A decline
        // still applies to the image that prompted the question.
        if (
          entry.duplicateSelection !== undefined &&
          batch.selections[entry.duplicateSelection].allowDuplicates === false
        ) {
          entry.state = 'skipped';
          changed.push(entry);
          this.cursor++;

          continue;
        }

        if (!this.pool.take(this, entry, () => this.resume(batch, entry))) {
          break;
        }

        entry.duplicateSelection = undefined;
        entry.state = 'resolving';
        this.active.add(entry);
        launch.push(entry);
      }

      this.cursor++;
    }

    const cancelling = batch.cancelled;

    // A pending duplicate can change state while this write is in flight.
    // Only count results that were final when we scheduled the write.
    const finished = changed.filter(isFinished);

    // Resolve replacements while the previous file's write commits. Dispatch still
    // waits for both the result and the replacement's own start checkpoint.
    const lookups = this.parallelProgress ? launch.map((entry) => this.lookup(batch, entry)) : [];

    if (!cancelling && (changed.length || launch.length)) {
      // During recovery a pending entry can also be in the new launch list.
      const writes = launch.length ? [...new Set([...changed, ...launch])] : changed;

      if (!(await this.save(batch, writes))) {
        return;
      }
    }

    if (batch !== this.current) {
      return;
    }

    for (const entry of finished) {
      if (entry.state === 'skipped' && entry.duplicateSelection !== undefined) {
        this.effects.report(batch, entry, 'declined');
      } else if (
        entry.state === 'cancelled' &&
        (entry.attemptedAt !== undefined || entry.downloadId !== undefined)
      ) {
        // Only dispatched entries have an in-progress badge to clear.
        this.effects.report(batch, entry);
      } else if (entry.state === 'saved' || entry.state === 'failed' || entry.state === 'skipped') {
        this.effects.report(batch, entry, entry.state);
      }
    }

    if (cancelling !== batch.cancelled) {
      return;
    }

    await this.notify(batch, finished);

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

  private lookup(batch: Batch, entry: Entry) {

    // Recheck the live document after confirmation, even if the worker stayed awake.
    // The user may have navigated away or the image link may have expired.
    return this.effects.resolve(batch, entry).catch(() => undefined);
  }

  // Check and claim a URL in the same turn, even when two tabs resolve it together.
  private deferDuplicate(batch: Batch, entry: Entry, hash: string) {

    const status = this.duplicateStatus(hash);

    if (!status) {
      return false;
    }

    // An on-demand click can join a batch without inheriting the last click's answer.
    const selection = selectionIndex(batch, entry);

    const { allowDuplicates } = batch.selections[selection];

    if (allowDuplicates) {
      return false;
    }

    entry.duplicateSelection = selection;

    if (allowDuplicates === false) {
      entry.state = 'skipped';

      return true;
    }

    // Release a waiting slot before rewinding the cursor to this image.
    const waiting = batch.entries[this.cursor];

    if (waiting?.state === 'pending') {
      this.pool.release(waiting, this);
    }

    promptForDuplicates(batch, selection, status === 'active');

    entry.state = 'pending';

    this.cursor = Math.min(this.cursor, entry.position);

    return true;
  }

  private async resolve(batch: Batch, entry: Entry, lookup = this.lookup(batch, entry)) {

    const result: Resolution = (await lookup) ?? { kind: 'unavailable' };

    const image =
      result.kind === 'ready' && result.width > 0 && result.height > 0 && parseImageUrl(result.url);

    const hash = image && (await fingerprint(image.href));

    await this.update(batch, async () => {

      if (
        !this.isCurrent(batch, entry) ||
        this.stopRequested === batch.id ||
        entry.state !== 'resolving'
      ) {
        return;
      }

      if (result.kind !== 'ready' || !image || !hash) {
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
          batch.duplicate = undefined;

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

      const url = image.href;

      const format = urlFormat(image);

      if (skipGif(batch, entry, format)) {
        await this.advance(batch, [entry]);

        return;
      }

      const options = optionsFor(batch, entry);

      if (options?.ignoreSmall && isSmall(result.width, result.height)) {
        entry.state = 'skipped';
        entry.error = `Image is ${result.width} × ${result.height} px. Both sides must be at least ${minImageSize} px.`;
        await this.advance(batch, [entry]);

        return;
      }

      if (this.deferDuplicate(batch, entry, hash)) {
        await this.advance(batch, [entry]);

        return;
      }

      const { source } = batch.target;

      // A timeline can mix authors. Keep the post's handle through response naming and recovery.
      if (source.adapter === 'x' || !source.handle) {
        entry.handle = prefix(result.author || '');
      }

      if (options?.handleFolder) {
        entry.folder = entry.handle ?? prefix(result.author || source.handle);
      }

      entry.state = 'starting';
      entry.attemptedAt = Date.now();
      entry.fingerprint = hash;
      entry.format = format;

      try {

        entry.stem = await this.store.prepare(batch, entry);

      } catch {

        if (this.isCurrent(batch, entry)) {
          entry.state = 'failed';
          entry.error = 'Could not save the download start';
          await this.advance(batch, [entry]);
        }

        return;
      }

      if (
        !this.isCurrent(batch, entry) ||
        entry.state !== 'starting' ||
        this.stopRequested === batch.id
      ) {
        return;
      }

      if (batch.mode === 'parallel') {
        this.urls.set(entry, url);
      }

      this.effects.report(batch, entry, 'downloading');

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
        if (id !== undefined && entry.state !== 'saved' && entry.state !== 'skipped') {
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
    } else if (skipGif(batch, entry, imageFormat(file.mime ?? ''))) {
      await this.effects.cancel(id);
      await this.advance(batch, [entry]);
    } else {
      // A parallel completion event can omit the length from the initial response.
      entry.fileSize = file.totalBytes;

      if (file.mime && !this.mimes.has(entry)) {
        this.mimes.set(entry, file.mime);
      }
    }
  }

  private activeDownload(id: number, url?: string, hash?: string) {

    let pending: Entry | undefined;

    for (const entry of this.active) {
      if (entry.downloadId === id) {
        return entry;
      }

      // A filename may arrive before download() returns an ID. Prefer an exact ID match.
      if (
        url !== undefined &&
        !pending &&
        entry.state === 'starting' &&
        entry.downloadId === undefined &&
        (hash ? entry.fingerprint === hash : this.urls.get(entry) === url)
      ) {
        pending = entry;
      }
    }

    return pending;
  }

  changed(id: number, change?: Omit<Transfer, 'id'>) {

    return this.update(this.current, async () => {

      const batch = this.current;

      const entry = this.activeDownload(id);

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

      const entry = this.activeDownload(id, url, hash);

      if (!entry) {
        return;
      }

      const original = this.urls.get(entry);

      // Restored transfers only have a fingerprint. Live parallel transfers need no digest.
      if (
        (original ? original !== url : entry.fingerprint !== (hash ?? (await fingerprint(url)))) ||
        !this.isCurrent(batch, entry) ||
        !isLive(entry)
      ) {
        return;
      }

      entry.downloadId = id;
      entry.format = imageFormat(mime) || entry.format;

      // Extensionless links can reveal their format only in Chrome's response.
      if (skipGif(batch, entry, entry.format)) {
        await this.effects.cancel(id);
        await this.advance(batch, [entry]);

        return;
      }

      // Only sequential downloads follow the response time. Parallel downloads
      // keep their dispatch timestamp even if responses arrive out of order.
      if (batch.mode === 'sequential') {
        entry.stem = await this.store.prepare(batch, entry);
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

    // Restore also reports live entries. Collect those once in the cancellation loop below.
    const updates = changed.filter(isFinished);

    if (!batch.cancelled) {
      batch.cancelled = true;
      batch.duplicate = undefined;
      await this.store.save(batch, []).catch(() => this.store.remove());
      await this.notify(batch, [], true);
    }

    this.effects.abort(batch);

    const transfers: Promise<void>[] = [];

    for (const entry of batch.entries) {
      if (!isFinished(entry)) {
        updates.push(entry);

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

    // Chrome may already have completed a file when cancellation reached the worker.
    const saved = updates.filter((entry) => entry.state === 'saved');

    if (saved.length) {
      await this.store.save(batch, saved).catch(() => undefined);
    }

    await this.advance(batch, updates);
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
