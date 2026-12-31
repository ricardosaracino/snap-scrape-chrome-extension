import { type DownloadOptions, type Mode, type Progress, type Result, type Target } from '../model';

export interface Entry {
  position: number;
  key: string;
  stem: string;
  handle?: string;
  folder?: string;
  state: 'pending' | 'resolving' | 'starting' | 'transferring' | Result | 'cancelled';
  attemptedAt?: number;
  fingerprint?: string;
  duplicateSelection?: number;
  format?: string;
  downloadId?: number;
  fileSize?: number;
  error?: string;
}

export interface Batch {
  id: string;
  target: Target;
  mode: Mode;
  options?: DownloadOptions;
  cancelled: boolean;
  selections: {
    end: number;
    options?: DownloadOptions;
    allowDuplicates?: boolean;
    inProgress?: boolean;
  }[];
  duplicate?: Progress['duplicate'];
  entries: Entry[];
}

export function prefix(handle: string) {

  const safe =
    Array.from(handle.normalize('NFC').trim().replace(/^@+/, ''), (c) =>
      c.charCodeAt(0) < 32 || /[<>:"/\\|?*\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(c)
        ? '_'
        : c,
    )
      .slice(0, 60)
      .join('')
      .replace(/[. ]+$/, '') || 'Images';

  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(safe) ? '_' + safe : safe;
}

export function filename(entry: Entry) {

  const name = entry.stem + '.' + (entry.format || 'img');

  return entry.folder ? entry.folder + '/' + name : name;
}

export function pending(key: string, position: number): Entry {

  return { key, position, stem: '', state: 'pending' };
}

// Freeze each selection in download order, including picks appended to a live queue.
export function pendingEntries(
  keys: string[],
  options: DownloadOptions,
  start = 0,
  busy?: ReadonlySet<string>,
) {

  const entries: Entry[] = [];

  for (let index = 0; index < keys.length; index++) {
    const key = keys[options.bottomUp ? keys.length - 1 - index : index];

    if (!busy?.has(key)) {
      entries.push(pending(key, start + entries.length));
    }
  }

  return entries;
}

export function freeze(
  target: Target,
  keys: string[],
  mode: Mode,
  options: DownloadOptions = {},
): Batch {

  return {
    id: crypto.randomUUID(),
    target,
    mode,
    options,
    cancelled: false,
    selections: [{ end: keys.length }],
    entries: pendingEntries(keys, options),
  };
}

export function progress(batch: Batch): Progress {

  const counts: Progress = {
    id: batch.id,
    tabId: batch.target.tabId,
    onDemand: batch.options?.onDemand,
    duplicate: batch.duplicate,
    total: batch.entries.length,
    saved: 0,
    skipped: 0,
    failed: 0,
    active: 0,
    cancelling: batch.cancelled,
    done: true,
  };

  for (const { state } of batch.entries) {
    switch (state) {
      case 'pending':
        counts.done = false;
        break;
      case 'skipped':
      case 'failed':
      case 'saved':
        counts[state]++;
        break;
      case 'cancelled':
        break;
      default:
        counts.done = false;
        counts.active++;
    }
  }

  return counts;
}

// A running parallel batch only reports entries that just left the pool.
export function advanceProgress(previous: Progress, changed: Entry[], active: number): Progress {

  const counts = { ...previous, active };

  for (const { state } of changed) {
    if (state === 'saved' || state === 'failed' || state === 'skipped') {
      counts[state]++;
    }
  }

  counts.done = counts.saved + counts.failed + counts.skipped === counts.total;

  return counts;
}

export function isLive(entry: Entry) {

  return ['resolving', 'starting', 'transferring'].includes(entry.state);
}

export async function fingerprint(url: string) {

  const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));

  return Array.from(new Uint8Array(data), (n) => n.toString(16).padStart(2, '0')).join('');
}
