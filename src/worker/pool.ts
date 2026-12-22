import { parallelLimit } from '../model';
import { type Entry } from './batch';
import { type Queue } from './queue';

export class DownloadPool {

  readonly owners = new Map<number, Queue>();

  readonly starts = new Map<Entry, { queue: Queue; start: Promise<number>; url: string }>();

  // An unconfirmed URL fingerprint maps to its restore operation. Null means
  // several attempts share that fingerprint and Chrome must first name them.
  readonly recovering = new Map<string, Promise<void> | null>();

  private active = new Set<Entry>();

  private waiting = new Map<Entry, { queue: Queue; resume: () => void }>();

  matchingDownload(hash: string) {

    // During recovery Chrome can confirm one file while another lookup is still
    // pending. Its fingerprint must stay visible until the queue saves the result.
    for (const entry of this.active) {
      if (
        entry.fingerprint === hash &&
        (entry.state === 'starting' || entry.state === 'transferring' || entry.state === 'saved')
      ) {
        return entry;
      }
    }

    return;
  }

  // Reserve even unconfirmed starts across all tabs before any queue resumes.
  reserve(entry: Entry, queue: Queue) {

    this.active.add(entry);

    if (entry.downloadId !== undefined) {
      this.owners.set(entry.downloadId, queue);
    }
  }

  take(queue: Queue, entry: Entry, resume: () => void) {

    if (this.active.has(entry)) {
      return true;
    }

    if (this.active.size < parallelLimit) {
      this.reserve(entry, queue);

      return true;
    }

    // Each queue stops at its first pending entry, so it gets one turn in FIFO order.
    this.waiting.set(entry, { queue, resume });

    return false;
  }

  release(entry: Entry, refilling?: Queue) {

    this.waiting.delete(entry);

    if (entry.downloadId !== undefined) {
      this.owners.delete(entry.downloadId);
    }

    if (!this.active.delete(entry) || this.active.size >= parallelLimit) {
      return;
    }

    const next = this.waiting.entries().next().value;

    if (next) {
      const [waiting, { queue, resume }] = next;

      this.waiting.delete(waiting);
      this.reserve(waiting, queue);

      // Give the next tab a chance to rejoin the line before another
      // completion in this same turn. The releasing queue already refills.
      if (queue !== refilling) {
        resume();
      }
    }
  }
}
