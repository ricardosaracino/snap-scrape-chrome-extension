import { xHosts } from '../adapters/x-grid';
import { xPreviewSources } from '../adapters/x-media';
import { Gallery } from '../gallery';
import {
  feedOffset,
  isSmall,
  minImageSize,
  type Feed,
  type FeedPosition,
  type GalleryAction,
  type GalleryPosition,
  type Group,
  type Item,
  type ResultUpdate,
  type ScrollAnchor,
  type Selection,
} from '../model';
import { bindSelectionBox, type DragMode } from './selection-box';

const labels: Record<NonNullable<Item['result']>, string> = {
  downloading: 'Downloading…',
  saved: 'Saved',
  skipped: 'No high-resolution file',
  failed: 'Download failed',
};

const svg = 'http://www.w3.org/2000/svg';

const gap = 8;

const defaultSize = 160;

const sizeStep = 32;

const minSize = 64;

const heading = 34;

// The floating toolbar starts 5px from the edge and is 40px tall.
const toolbarClearance = 5 + 40 + gap;

type PostRow = { top: number; group: Group; images?: never };

type Row = PostRow | { top: number; group?: never; images: Item[]; start: number; post?: PostRow };

interface Preview {
  box: DOMRect;
  mode: DragMode;
  hits: Set<string>;
  excluded: Set<string>;
  initialCount: number;
}

const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'short' });

function formatFileSize(bytes: number) {

  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

  let unit = 0;

  while (Math.round(bytes) >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }

  return Number(bytes.toFixed(bytes < 10 ? 1 : 0)) + ' ' + units[unit];
}

function statusIcon(name: string) {

  const icon = document.createElementNS(svg, 'svg');

  const use = document.createElementNS(svg, 'use');

  use.setAttribute('href', '#' + name);

  icon.setAttribute('aria-hidden', 'true');
  icon.append(use);

  return icon;
}

function status(tile: HTMLButtonElement, { result, reason, fileSize }: Item, locked: boolean) {

  const existing = tile.querySelector('.result');

  const description = result ? reason || labels[result] : '';

  const size = fileSize ? formatFileSize(fileSize) : '';

  const date = tile.querySelector('.post-date')?.textContent;

  if (size) {
    let label = tile.querySelector('.file-size');

    if (!label) {
      const metadata = tile.querySelector('.metadata')!;

      label = document.createElement('span');
      label.className = 'file-size';

      if (date) {
        const separator = document.createElement('span');

        separator.className = 'separator';
        separator.textContent = ' \u00b7 ';
        metadata.append(separator);
      }

      metadata.append(label);
    }

    if (label.textContent !== size) {
      label.textContent = size;
    }
  }

  // Lock the click immediately, but preserve the previous badge until Chrome starts the copy.
  tile.disabled = locked;
  tile.ariaBusy = locked ? 'true' : null;
  tile.ariaDescription = locked
    ? result === 'downloading'
      ? labels.downloading
      : 'Waiting to download'
    : date || size
      ? [description, date, size].filter(Boolean).join(', ')
      : null;

  if (tile.title === description && (!result || existing?.classList.contains(result))) {
    return;
  }

  tile.title = description;

  existing?.remove();

  if (result) {
    const badge = document.createElement('span');

    badge.classList.add('result', result);
    badge.setAttribute('role', 'img');
    badge.ariaLabel = description;
    badge.append(statusIcon(result));

    if (result === 'saved' || result === 'downloading') {
      const text = document.createElement('span');

      text.textContent = labels[result];
      badge.append(text);
    }

    tile.append(badge);
  }
}

export class Grid {

  private data = new Gallery();

  private visible: Item[] = [];

  private grouped = true;

  private previewSources?: (thumbnail: string) => string | undefined;

  private ignoreSmall = false;

  private ignoreGifs = true;

  private filterFrame = 0;

  private notice = '';

  private autoSelect = document.querySelector<HTMLInputElement>('#auto-select')!;

  private toast = document.querySelector<HTMLElement>('#toast')!;

  private toastTimer?: number;

  private viewport = document.querySelector<HTMLElement>('#viewport')!;

  private canvas = document.querySelector<HTMLElement>('#rows')!;

  private previews = this.canvas.getElementsByTagName('img');

  private stickyPost = document.querySelector<HTMLElement>('#sticky-post')!;

  private stickyRow?: PostRow;

  private message = document.querySelector<HTMLElement>('#message')!;

  private loading = document.querySelector<HTMLElement>('#loading')!;

  private scanning = true;

  private canScrollFeed = false;

  private scrollSync = document.querySelector<HTMLButtonElement>('#scroll-sync')!;

  private canOpenPhoto = false;

  private activePhoto?: string;

  private photoTemplate = document.querySelector<HTMLTemplateElement>('#photo-template')!;

  private nextFeedScroll = 0;

  private syncTimer?: number;

  private restoringFocus = false;

  private lastScrollTop = 0;

  private syncedPosition?: FeedPosition;

  private downloading = false;

  private rows: Row[] = [];

  private postTops = new Map<string, number>();

  private mounted = new Map<number, HTMLElement>();

  private tiles = new Map<string, HTMLButtonElement>();

  private sizeTimer?: number;

  private preferredSize = defaultSize;

  private size = this.preferredSize;

  private smaller = document.querySelector<HTMLButtonElement>('#smaller')!;

  private larger = document.querySelector<HTMLButtonElement>('#larger')!;

  private picks?: Set<string>;

  // Cover the gap between a click and the worker dispatching the file to Chrome.
  private pending = new Set<string>();

  private lockedCount = 0;

  private selectionAnchor?: string;

  private preview?: Preview;

  private readonly cancelDrag: () => void;

  private columns = 1;

  readonly counts = { selected: 0, saved: 0, failed: 0 };

  selectNewOnLoad = false;

  private frame = 0;

  constructor(
    private send: (action: GalleryAction) => void,
    private enable: () => void,
    private download: (keys: string[]) => void,
  ) {

    this.autoSelect.onchange = () => {

      this.hideToast();

      this.setAutoSelect(this.autoSelect.checked);
    };

    this.canvas.addEventListener('load', this.updateLoading, true);
    this.canvas.addEventListener(
      'error',
      ({ target }) => {

        // Removing the failed alternatives retries the page thumbnail just once.
        if (
          target instanceof HTMLImageElement &&
          target.srcset &&
          target.currentSrc !== target.src
        ) {
          target.removeAttribute('srcset');
        }

        this.updateLoading();
      },
      true,
    );

    this.cancelDrag = bindSelectionBox(
      this.viewport,
      (box, mode) => this.previewBox(box, mode),
      (commit) => this.finishBox(commit),
    );

    this.canvas.addEventListener('focusin', (event) => {

      if (
        !this.restoringFocus &&
        event.target instanceof HTMLElement &&
        event.target.matches(':focus-visible')
      ) {
        this.followPhoto('focus');
      }
    });

    this.viewport.addEventListener('scroll', () => {

      const delta = this.scrollDelta;

      if (delta) {
        this.syncedPosition = undefined;
        window.clearTimeout(this.syncTimer);
      }

      this.lastScrollTop = this.viewport.scrollTop;

      const anchor = this.anchor();

      if (anchor) {
        const position = delta && this.canFollow ? this.feedPosition(delta) : undefined;

        this.send({ type: 'scroll', anchor, position });
      }

      if (!this.frame) {
        this.frame = requestAnimationFrame(() => {

          this.frame = 0;
          this.render();
        });
      }
    });

    const actions = document.querySelector<HTMLElement>('.actions')!;

    const observer = new ResizeObserver(() => {

      this.canvas.style.setProperty('--actions-left', actions.offsetLeft + 'px');

      this.resize();
    });

    observer.observe(this.viewport);
    observer.observe(actions);
  }

  private get step() {

    return this.size + gap;
  }

  private setAutoSelect(enabled: boolean) {

    this.data.autoSelect = enabled;

    this.send({ type: 'autoSelect', enabled });
  }

  private get syncActive() {

    return !this.scrollSync.hidden && this.scrollSync.ariaPressed === 'true';
  }

  private get canFollow() {

    return this.syncActive && !this.preview;
  }

  setScrollSync(enabled: boolean) {

    this.scrollSync.ariaPressed = String(enabled);
    this.scrollSync.title = enabled ? 'Disable scroll sync' : 'Enable scroll sync';

    this.updateScrollSync();
    this.updateMessage();
  }

  private updateScrollSync(align = false) {

    window.clearTimeout(this.syncTimer);

    this.syncedPosition = undefined;
    this.nextFeedScroll = 0;

    this.scrollSync.hidden = !this.canScrollFeed || this.scanning;

    this.send({ type: 'scrollSync', enabled: this.syncActive, align });
  }

  private rowPosition(top: number, column: number): FeedPosition | undefined {

    const index = this.first(top);

    const row = this.rows[index];

    const from = row?.images?.at(column)?.post;

    if (!from) {
      return;
    }

    return {
      from,
      to: this.rows[index + 1]?.images?.at(column)?.post ?? from,
      progress: Math.max(0, Math.min(1, (top - row.top) / this.step)),
    };
  }

  private feedPosition(delta: number): GalleryPosition | undefined {

    const { scrollTop, scrollHeight, clientHeight } = this.viewport;

    const travel = clientHeight - this.size;

    const top = this.rowPosition(scrollTop + Math.min(0, travel / 2), 0);

    const bottom = this.rowPosition(scrollTop + Math.max(travel, travel / 2), -1);

    if (!top || !bottom) {
      return;
    }

    // Shift between edges over a viewport of scrolling. Shorten the transition
    // near either end so we can still reach the first and last photos.
    const limit = scrollHeight - clientHeight;

    const previous = scrollTop - delta;

    const span = Math.max(this.step, Math.min(travel, previous, limit - previous));

    const remaining = delta > 0 ? limit - previous : previous;

    return { top, bottom, shift: delta / Math.max(1, Math.min(span, remaining)) };
  }

  private get scrollDelta() {

    const delta = this.viewport.scrollTop - this.lastScrollTop;

    // Chrome clamps scrollTop when the panel grows taller during opening.
    return delta < 0 && this.nearEnd() ? 0 : delta;
  }

  followFeed(position: FeedPosition) {

    if (!this.canFollow || this.scrollDelta) {
      return;
    }

    window.clearTimeout(this.syncTimer);

    this.syncedPosition = position;
    this.restoreScroll();
  }

  private restoreScroll(fallback = this.viewport.scrollTop) {

    // Keep the post centered as Chrome restores the panel's width and height.
    const top = this.syncedPosition && feedOffset(this.syncedPosition, this.postTops);

    this.viewport.scrollTop =
      top === undefined ? fallback : top - (this.viewport.clientHeight - this.size) / 2;

    // Save the clamped offset so the scroll event records the anchor without moving X again.
    this.lastScrollTop = this.viewport.scrollTop;
  }

  private followPhoto(trigger: 'hover' | 'focus') {

    if (this.activePhoto || !this.canFollow) {
      return;
    }

    // A deliberate hover or keyboard focus can override the scrolling position.
    window.clearTimeout(this.syncTimer);

    this.syncTimer = window.setTimeout(() => {

      if (!this.canFollow) {
        return;
      }

      const selector = trigger === 'focus' ? '.photo:focus-within .tile' : '.photo:hover .tile';

      const key = this.canvas.querySelector<HTMLElement>(selector)?.dataset.key;

      if (key) {
        this.syncedPosition = undefined;
        this.send({ type: 'syncPhoto', key });
      }
    }, 100);
  }

  private nearEnd() {

    const { scrollTop, scrollHeight, clientHeight } = this.viewport;

    return clientHeight > 0 && scrollHeight - clientHeight - scrollTop <= 1;
  }

  private scrollFeed() {

    const now = performance.now();

    if (!this.canFollow) {
      return;
    }

    window.clearTimeout(this.syncTimer);

    if (now >= this.nextFeedScroll) {
      // Give the page time to render and the scanner time to collect each screen of posts.
      this.nextFeedScroll = now + 180;
      this.syncedPosition = undefined;
      this.send({ type: 'scrollFeed', lastPost: this.visible.at(-1)?.post });
    }
  }

  bindScrollControls(zoom: number | undefined, saveZoom: (size: number) => void) {

    if (zoom !== undefined && Number.isSafeInteger(zoom) && zoom >= minSize) {
      this.preferredSize = zoom;
      this.resize();
    }

    // Only user input changes the saved zoom. Chrome can resize the panel during startup.
    const zoomTo = (size: number) => {

      this.preferredSize = Math.max(minSize, size);
      this.resize();

      saveZoom(this.preferredSize);
    };

    let wheelPoint: { x: number; y: number } | undefined;

    this.viewport.addEventListener('pointerleave', () => {

      wheelPoint = undefined;
    });

    this.canvas.addEventListener('pointermove', (event) => {

      // Tiny movements while using the wheel shouldn't recenter X on the cursor.
      if (
        event.buttons ||
        (wheelPoint && Math.hypot(event.clientX - wheelPoint.x, event.clientY - wheelPoint.y) < 6)
      ) {
        return;
      }

      wheelPoint = undefined;

      this.followPhoto('hover');
    });

    this.smaller.onclick = () => zoomTo(Math.floor((this.size - 1) / sizeStep) * sizeStep);

    this.larger.onclick = () => zoomTo(this.preferredSize + sizeStep);

    const ctrlOnly = (event: KeyboardEvent | WheelEvent) =>
      event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey;

    const plain = (event: KeyboardEvent | WheelEvent) =>
      !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey;

    let previous: HTMLButtonElement | undefined;
    let lastWheel = 0;
    let distance = 0;

    // Scrolling over the gallery can leave keyboard focus on the panel body.
    window.addEventListener('keydown', (event) => {

      if (ctrlOnly(event) && event.key === '0') {
        event.preventDefault();
        previous = undefined;
        zoomTo(defaultSize);
      }
    });

    // At the bottom (including a gallery too short to scroll), only the input event fires.
    this.viewport.addEventListener('keydown', (event) => {

      if (
        plain(event) &&
        this.nearEnd() &&
        (['ArrowDown', 'PageDown', 'End'].includes(event.key) ||
          (event.key === ' ' && event.target === this.viewport))
      ) {
        this.scrollFeed();
      }
    });

    this.viewport.addEventListener(
      'wheel',
      (event) => {

        const delta = event.deltaY;

        if (delta) {
          wheelPoint = { x: event.clientX, y: event.clientY };
          window.clearTimeout(this.syncTimer);
        }

        if (plain(event) && !event.buttons && delta > Math.abs(event.deltaX) && this.nearEnd()) {
          this.scrollFeed();
        }

        if (!ctrlOnly(event) || event.buttons || !delta) {
          previous = undefined;

          return;
        }

        event.preventDefault();

        const control = delta < 0 ? this.larger : this.smaller;

        // Respond immediately, then accumulate small trackpad deltas in the same direction.
        const continuing = control === previous && event.timeStamp - lastWheel < 150;

        previous = control;

        lastWheel = event.timeStamp;

        distance += Math.abs(delta);

        if (continuing && event.deltaMode === WheelEvent.DOM_DELTA_PIXEL && distance < 60) {
          return;
        }

        distance = 0;

        control.click();
      },
      { passive: false },
    );
  }

  private resize() {

    const available = this.viewport.clientWidth - 24;

    if (available <= 0) {
      return;
    }

    // Limit zoom-in to the panel width, but let a narrower panel pan across a zoomed image.
    const size = Math.min(this.preferredSize, Math.max(available, this.size));

    const columns = Math.max(1, Math.floor((available + gap) / (size + gap)));

    this.smaller.disabled = size <= minSize;

    this.larger.disabled = size >= available;

    if (this.size !== size || this.columns !== columns) {
      this.size = size;
      this.columns = columns;
      this.layout();
    } else {
      if (this.syncedPosition && !this.scrollDelta) {
        this.restoreScroll();
      }

      this.render();
    }
  }

  manualSelectionCounts() {

    let hidden = 0;

    if (this.filtering) {
      for (const item of this.data.items.values()) {
        if (item.selected && this.hidden(item) && !this.locked(item)) {
          hidden++;
        }
      }
    }

    return { visible: this.counts.selected - this.lockedCount, hidden };
  }

  clearManualSelection() {

    // Include filtered images and leave the "Select new images" preference alone.
    this.select({ type: 'select', selected: false, keys: this.data.selection() });
  }

  onDemand(enabled: boolean) {

    this.cancelDrag();
    this.hideToast();
    this.selectionAnchor = undefined;
    this.picks = enabled ? new Set() : undefined;

    this.autoSelect.disabled = enabled || this.scanning;

    this.refreshSelection();
  }

  private locked(item: Item) {

    return item.result === 'downloading' || this.pending.has(item.key);
  }

  private picked(item: Item) {

    return this.picks?.has(item.key) ?? item.selected;
  }

  downloadKeys(retry: boolean) {

    const keys: string[] = [];

    for (const item of this.visible) {
      if (!this.locked(item) && (retry ? item.result === 'failed' : this.picked(item))) {
        keys.push(item.key);
      }
    }

    return keys;
  }

  private get filtering() {

    return this.ignoreSmall || this.ignoreGifs;
  }

  filterImages(ignoreSmall: boolean, ignoreGifs: boolean) {

    if (ignoreSmall !== this.ignoreSmall || ignoreGifs !== this.ignoreGifs) {
      this.ignoreSmall = ignoreSmall;
      this.ignoreGifs = ignoreGifs;
      this.layout();
    }
  }

  private hidden(item: Item) {

    const size = item.originalSize ?? (item.thumbnailIsFile ? item : undefined);

    return (
      (this.ignoreGifs && item.isGif) || (this.ignoreSmall && isSmall(size?.width, size?.height))
    );
  }

  startScan() {

    this.scanning = true;

    this.scrollSync.hidden = true;

    this.autoSelect.disabled = true;

    this.updateLoading();
  }

  clear(message: string, scanning = false) {

    window.clearTimeout(this.syncTimer);

    this.hideToast();

    this.selectionAnchor = undefined;

    this.picks?.clear();

    this.pending.clear();

    this.scanning = scanning;
    this.canScrollFeed = false;
    this.syncedPosition = undefined;

    this.scrollSync.hidden = true;

    this.canOpenPhoto = false;
    this.activePhoto = undefined;
    this.data = new Gallery();

    this.autoSelect.disabled = true;

    this.notice = message;

    this.layout();
  }

  feed(update: Feed, newFeed: boolean) {

    const previousItems = this.data.items;

    if (update.reset) {
      this.hideToast();
      this.scanning = false;
      this.data = new Gallery();
      this.data.autoSelect = update.autoSelect;

      if (this.selectNewOnLoad) {
        this.selectNewOnLoad = false;
        this.setAutoSelect(true);
      }
    }

    if (newFeed) {
      this.grouped = !xHosts.includes(new URL(update.source.url).hostname);
      this.previewSources = update.source.adapter === 'x' ? xPreviewSources : undefined;
      this.selectionAnchor = undefined;
      this.picks?.clear();
      this.pending.clear();
    }

    this.canOpenPhoto = update.canOpenPhoto;
    this.notice = update.message;

    if (
      update.reset ||
      this.canScrollFeed !== update.canScrollFeed ||
      this.activePhoto !== update.activePhoto
    ) {
      this.canScrollFeed = update.canScrollFeed;
      this.activePhoto = update.activePhoto;
      this.updateScrollSync(newFeed);
    }

    this.autoSelect.disabled = !!this.picks;

    for (const group of update.groups) {
      this.data.groups.set(group.id, group);

      for (const item of group.images) {
        // A refresh can disconnect the panel while a save completes.
        if (item.result !== previousItems.get(item.key)?.result) {
          this.pending.delete(item.key);

          if (item.result === 'saved') {
            this.deselectItem(item.key);
          }
        }

        this.data.items.set(item.key, item);
      }
    }

    this.data.order = update.order;

    this.layout(newFeed, update.anchor);
  }

  setActivePhoto(key?: string) {

    const previous = this.activePhoto;

    this.activePhoto = key;

    this.updateScrollSync();

    for (const id of [previous, key]) {
      if (id) {
        this.updatePhotoButton(id);
      }
    }
  }

  private deselectItem(key: string) {

    this.picks?.delete(key);

    if (this.selectionAnchor === key) {
      this.selectionAnchor = undefined;
    }
  }

  fileSize(key: string, bytes: number) {

    const item = this.data.items.get(key);

    if (!item) {
      return;
    }

    item.fileSize = bytes;

    const tile = this.tiles.get(key);

    if (tile) {
      status(tile, item, this.locked(item));
    }
  }

  restoreSaved(keys: string[]) {

    for (const item of this.data.restoreSaved(keys)) {
      if (this.hidden(item)) {
        continue;
      }

      this.counts.saved++;

      const tile = this.tiles.get(item.key);

      if (tile) {
        status(tile, item, this.locked(item));
      }
    }

    this.enable();
  }

  result(update: ResultUpdate) {

    const change = this.data.applyResult(update);

    if (!change) {
      return;
    }

    const { item, previous, clearSelection, wasSelected } = change;

    const wasLocked = this.pending.delete(item.key) || previous === 'downloading';

    const selectedBefore = wasLocked || (this.picks?.has(item.key) ?? wasSelected);

    if (clearSelection) {
      this.deselectItem(item.key);
    }

    if (this.hidden(item)) {
      return;
    }

    const locked = this.locked(item);

    const delta = Number(locked || this.picked(item)) - Number(selectedBefore);

    this.lockedCount += Number(locked) - Number(wasLocked);

    if (this.preview && (clearSelection || wasLocked !== locked)) {
      this.preview.initialCount += delta;

      if (clearSelection) {
        this.preview.excluded.add(item.key);
      }

      this.previewBox(this.preview.box, this.preview.mode);
    } else if (delta) {
      this.counts.selected += delta;
      this.update();
    }

    if (delta) {
      this.canvas.dataset.selected = String(this.preview?.initialCount ?? this.counts.selected);
    }

    if (previous !== item.result) {
      this.countResult(previous, -1);
      this.countResult(item.result, 1);
    }

    if (delta || previous !== item.result) {
      this.enable();
    }

    const tile = this.tiles.get(item.key);

    if (tile) {
      status(tile, item, locked);
    }
  }

  selectAll(selected: boolean) {

    this.select({ type: 'select', selected });
  }

  notify(message: string) {

    window.clearTimeout(this.toastTimer);

    this.toast.textContent = message;

    this.toastTimer = window.setTimeout(this.hideToast, 3000);
  }

  private hideToast = () => {

    this.toast.textContent = '';
  };

  private selectTile(item: Item, extend: boolean) {

    if (this.locked(item)) {
      return;
    }

    // Rows are virtualized, so resolve both ends in the filtered gallery order.
    if (extend && this.selectionAnchor) {
      const start = this.visible.findIndex(({ key }) => key === this.selectionAnchor);

      const end = this.visible.indexOf(item);

      if (start >= 0 && end >= 0) {
        const range = this.visible.slice(Math.min(start, end), Math.max(start, end) + 1);

        this.select({
          type: 'select',
          keys: range.map(({ key }) => key),
          selected: this.pressed(this.visible[start]),
        });

        return;
      }
    }

    this.selectionAnchor = item.key;
    this.select({ type: 'select', keys: [item.key], selected: !this.picked(item) });
  }

  private previewBox(box: DOMRect, mode: DragMode) {

    const tiles = this.canvas.querySelector<HTMLElement>('.tiles')!;

    // All rows use the same space-evenly grid, including rows outside the DOM.
    const space = (tiles.clientWidth + gap - this.columns * this.step) / (this.columns + 1);

    const left = tiles.offsetLeft + space;

    const top = this.canvas.offsetTop;

    // Only visit intersecting rows, even when adding to thousands of existing picks.
    const hits = new Set<string>();

    const excluded = this.preview?.excluded ?? new Set<string>();

    const initialCount = this.preview?.initialCount ?? this.counts.selected;

    let count = mode === 'replace' ? this.lockedCount : initialCount;

    for (let i = this.first(box.top - top); i < this.rows.length; i++) {
      const row = this.rows[i];

      const y = top + row.top;

      if (y >= box.bottom) {
        break;
      }

      if (!row.images || y + this.size <= box.top) {
        continue;
      }

      row.images.forEach((item, column) => {

        const x = left + column * (this.step + space);

        if (
          x >= box.right ||
          x + this.size <= box.left ||
          excluded.has(item.key) ||
          this.locked(item)
        ) {
          return;
        }

        hits.add(item.key);

        if (mode === 'replace' || !this.picked(item)) {
          count++;
        } else if (mode === 'toggle') {
          count--;
        }
      });
    }

    this.preview = { box, mode, hits, excluded, initialCount };

    if (this.counts.selected !== count) {
      this.counts.selected = count;
      this.enable();
    }

    this.update();
  }

  private pressed(item: Item, locked = this.locked(item)) {

    const preview = this.preview;

    const selected = locked || this.picked(item);

    if (!preview || locked) {
      return selected;
    }

    if (preview.hits.has(item.key)) {
      return preview.mode !== 'toggle' || !selected;
    }

    return preview.mode !== 'replace' && selected;
  }

  private finishBox(commit: boolean) {

    const preview = this.preview;

    this.preview = undefined;

    if (!commit || !preview) {
      this.refreshSelection();

      return;
    }

    this.selectionAnchor = undefined;

    const added: string[] = [];

    const removed: string[] = [];

    // Only a replacement can deselect images outside the box.
    if (preview.mode === 'replace' && preview.initialCount > this.lockedCount) {
      for (const item of this.visible) {
        if (this.picked(item) && !this.locked(item) && !preview.hits.has(item.key)) {
          removed.push(item.key);
        }
      }
    }

    for (const key of preview.hits) {
      if (!this.picked(this.data.items.get(key)!)) {
        added.push(key);
      } else if (preview.mode === 'toggle') {
        removed.push(key);
      }
    }

    if (removed.length) {
      this.applySelection({ type: 'select', selected: false, keys: removed });
    }

    if (added.length) {
      this.applySelection({ type: 'select', selected: true, keys: added });
    }

    this.refreshSelection();
  }

  private select(action: Selection) {

    this.applySelection(action);
    this.refreshSelection();
  }

  private applySelection(action: Selection) {

    if (!action.keys) {
      this.selectionAnchor = undefined;
    }

    if (this.picks) {
      if (!action.keys) {
        return;
      }

      const added: string[] = [];

      for (const key of action.keys) {
        if (this.locked(this.data.items.get(key)!)) {
          continue;
        }

        if (!action.selected) {
          this.picks.delete(key);
        } else if (!this.picks.has(key)) {
          this.picks.add(key);
          added.push(key);
        }
      }

      if (added.length) {
        this.download(added);
      }
    } else {
      if (this.pending.size) {
        // A click can still be resolving when the user turns on Batch Mode.
        const keys =
          action.keys ??
          (action.post
            ? this.data.groups.get(action.post)!.images.map((item) => item.key)
            : [...this.data.items.keys()]);

        action = { ...action, keys: keys.filter((key) => !this.pending.has(key)) };
      }

      this.data.select(action);
      this.send(action);
    }
  }

  private refreshSelection() {

    this.recount();
    this.update();
  }

  private countResult(result: Item['result'], change: number) {

    if (result === 'saved' || result === 'failed') {
      this.counts[result] += change;
    }
  }

  private recount() {

    this.autoSelect.checked = !this.picks && this.data.autoSelect;

    this.counts.selected = this.counts.saved = this.counts.failed = 0;

    this.lockedCount = 0;

    for (const item of this.visible) {
      const locked = this.locked(item);

      this.lockedCount += Number(locked);
      this.counts.selected += Number(locked || this.picked(item));
      this.countResult(item.result, 1);
    }

    // The mounted rows represent only the part of the gallery near the viewport.
    this.canvas.dataset.selected = String(this.counts.selected);
    this.canvas.dataset.total = String(this.visible.length);

    this.enable();
  }

  // Store the top visible image and offset. Chrome can open the panel at a
  // temporary width before resizing it to the user's previous column count.
  private anchor(): ScrollAnchor | undefined {

    const scroll = this.viewport.scrollTop;

    const row = this.rows[this.first(scroll)];

    if (!row) {
      return;
    }

    const offset = scroll - row.top;

    if (row.images) {
      const { post, key } = row.images[0];

      return { post, key, offset };
    }

    return { post: row.group.id, offset };
  }

  private layout(reset = false, saved?: ScrollAnchor) {

    this.cancelDrag();

    const anchor = reset ? saved : this.anchor();

    const key = anchor?.key;

    const focus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement.dataset.key
        : undefined;

    this.rows = [];
    this.visible = [];

    this.postTops.clear();

    // Headings share the toolbar's space. Every image row includes a trailing gap.
    let top = toolbarClearance - (this.grouped ? heading : 0);
    let restore = reset ? 0 : this.viewport.scrollTop;

    for (const id of this.data.order) {
      const group = this.data.groups.get(id)!;

      const start = this.visible.length;

      let post: PostRow | undefined;

      for (const item of group.images) {
        if (this.hidden(item)) {
          continue;
        }

        // Only headings need a list of visible images for their checkboxes.
        if (this.grouped && !post) {
          if (anchor?.post === id && !key) {
            restore = top + anchor.offset;
          }

          post = { top, group: { ...group, images: [] } };
          this.rows.push(post);
          top += heading;
        }

        post?.group.images.push(item);

        let row = this.rows.at(-1);

        if (!row?.images || row.images.length === this.columns) {
          row = { top, images: [], start: this.visible.length, post };
          this.rows.push(row);
          top += this.step;
        }

        if (anchor && key === item.key) {
          restore = row.top + Math.min(anchor.offset, this.step - 1);
        }

        if (this.canScrollFeed && this.visible.length === start) {
          this.postTops.set(id, row.top);
        }

        row.images.push(item);
        this.visible.push(item);
      }
    }

    this.updateMessage();

    this.canvas.style.setProperty('--columns', String(this.columns));

    this.canvas.style.setProperty('--thumb', this.size + 'px');

    this.canvas.style.height = top + 'px';

    this.canvas.replaceChildren();

    this.restoreScroll(restore);

    this.mounted.clear();

    this.tiles.clear();

    this.recount();
    this.render();

    if (focus && !reset) {
      this.restoringFocus = true;
      Array.from(this.viewport.querySelectorAll<HTMLElement>('[data-key]'))
        .find((el) => el.dataset.key === focus)
        ?.focus({ preventScroll: true });
      this.restoringFocus = false;
    }
  }

  private updateMessage() {

    if (this.notice) {
      this.message.textContent = this.notice;
    } else if (!this.data.items.size) {
      const scroll = this.syncActive ? 'Scroll down here to load more posts' : 'Scroll the page';

      this.message.textContent = `No accessible images yet. ${scroll} or try Settings → Rescan Page.`;
    } else if (this.visible.length) {
      this.message.textContent = '';
    } else if (this.ignoreGifs && Array.from(this.data.items.values()).some((item) => item.isGif)) {
      this.message.textContent = this.ignoreSmall
        ? 'No images match your filters. Check “Ignore GIFs” and “Ignore small images” in Settings.'
        : 'GIFs are hidden. Turn off “Ignore GIFs” in Settings to see them.';
    } else {
      this.message.textContent = `No images at least ${minImageSize} px wide and tall. Turn off “Ignore small images” in Settings to see smaller images.`;
    }
  }

  private first(top: number) {

    let low = 0;
    let high = this.rows.length;

    while (low + 1 < high) {
      const mid = (low + high) >>> 1;

      if (this.rows[mid].top <= top) {
        low = mid;
      } else {
        high = mid;
      }
    }

    return low;
  }

  private renderStickyPost(top: number) {

    const index = this.first(top);

    const row = this.rows[index];

    const next = this.rows[index + 1];

    // A photo row starts exactly where its heading ends. Release the overlay
    // before the next heading reaches it, even if the original row was unmounted.
    const approaching = next?.group && next.top < top + toolbarClearance;

    const post = row?.images && !approaching ? row.post : undefined;

    if (post === this.stickyRow) {
      return;
    }

    this.stickyRow = post;

    this.stickyPost.replaceChildren();

    if (post) {
      this.title(this.stickyPost, post.group);
      this.updateRow(post, this.stickyPost);
    }
  }

  private render() {

    const top = this.viewport.scrollTop - this.canvas.offsetTop;

    const start = this.first(top - 2 * this.step);

    const end = this.first(top + this.viewport.clientHeight + 2 * this.step);

    this.renderStickyPost(top);

    let before: HTMLElement | null = null;
    let changed = false;

    for (const [index, node] of this.mounted) {
      const outside = index < start || index > end;

      if (outside && !node.contains(document.activeElement)) {
        changed = true;

        for (const item of this.rows[index].images ?? []) {
          this.tiles.delete(item.key);
        }

        node.remove();
        this.mounted.delete(index);
      } else if (index > end) {
        before = node;
      }
    }

    for (let index = end; index >= start && this.rows.length; index--) {
      const row = this.rows[index];

      let node = this.mounted.get(index);

      if (!node) {
        changed = true;
        node = document.createElement('div');
        node.classList.add('row', row.images ? 'tiles' : 'post');
        node.style.top = row.top + 'px';

        if (row.images) {
          for (const [column, item] of row.images.entries()) {
            node.append(this.tile(item, row.start + column));
          }
        } else {
          this.title(node, row.group);
        }

        this.updateRow(row, node);
        this.canvas.insertBefore(node, before);
        this.mounted.set(index, node);
      }

      if (row.group) {
        node.classList.toggle(
          'under-controls',
          row.top < top + toolbarClearance && row.top + heading > top,
        );
      }

      before = node;
    }

    if (changed) {
      window.clearTimeout(this.sizeTimer);
      this.sizeTimer = window.setTimeout(() => {

        this.send({ type: 'fileSizes', keys: [...this.tiles.keys()] });
      }, 100);
    }

    this.updateLoading();
  }

  setPending(keys: string[], pending: boolean) {

    for (const key of keys) {
      if (pending) {
        this.pending.add(key);
      } else {
        this.pending.delete(key);
      }
    }

    this.refreshSelection();
  }

  setDownloading(active: boolean) {

    if (this.downloading !== active) {
      this.downloading = active;
      this.loading.ariaLabel = active ? 'Downloading images' : 'Loading images';
      this.updateLoading();

      if (active) {
        this.hideToast();
      } else if (this.pending.size) {
        this.pending.clear();
        this.refreshSelection();
      }
    }
  }

  private updateLoading = () => {

    let idle = !this.downloading && !this.scanning;

    if (idle) {
      for (const image of this.previews) {
        if (!image.complete) {
          idle = false;

          break;
        }
      }
    }

    if (this.loading.hidden !== idle) {
      this.loading.hidden = idle;
      this.viewport.ariaBusy = String(!idle);
    }
  };

  private title(node: HTMLElement, group: Group) {

    const label = document.createElement('label');

    const title = document.createElement('span');

    const input = document.createElement('input');

    title.textContent = title.title = group.title;
    title.className = 'title';

    input.type = 'checkbox';

    input.dataset.key = 'post:' + group.id;

    input.addEventListener('change', () => {

      this.select({
        type: 'select',
        post: group.id,
        selected: !group.images.some((image) => !this.locked(image) && this.picked(image)),
      });
    });

    label.append(input, title);

    node.append(label);
  }

  private tile(item: Item, index: number) {

    const tile = document.createElement('button');

    tile.type = 'button';
    tile.className = 'tile';

    tile.dataset.key = item.key;

    const group = this.data.groups.get(item.post)!;

    tile.ariaLabel = this.grouped
      ? group.title + ', image ' + (item.position + 1)
      : 'Image ' + (index + 1);

    tile.addEventListener('click', (event) => this.selectTile(item, event.shiftKey));

    const image = document.createElement('img');

    image.alt = '';
    image.draggable = false;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';

    // A lazy image may have no dimensions on the page yet. Only measure the actual file.
    if (item.thumbnailIsFile) {
      image.onload = () => {

        item.width = image.naturalWidth;
        item.height = image.naturalHeight;

        if (this.hidden(item) && !this.filterFrame) {
          this.filterFrame = requestAnimationFrame(() => {

            this.filterFrame = 0;
            this.layout();
          });
        }
      };
    }

    const sources = this.previewSources?.(item.thumbnail);

    if (sources) {
      // Chrome accounts for display density when choosing a source for this tile.
      image.sizes = this.size + 'px';
      image.srcset = sources;
    }

    image.src = item.thumbnail;

    const metadata = document.createElement('span');

    metadata.className = 'metadata';

    tile.append(image, metadata);

    if (group.liked) {
      const heart = statusIcon('liked');

      heart.classList.add('liked');
      tile.ariaLabel += ', liked on X';
      tile.append(heart);
    }

    if (group.postedAt) {
      const date = new Date(
        group.postedAt.length === 10 ? group.postedAt + 'T00:00:00' : group.postedAt,
      );

      if (Number.isFinite(date.getTime())) {
        const time = document.createElement('time');

        time.className = 'post-date';
        time.dateTime = date.toISOString();
        time.textContent = (this.size < 192 ? shortDate : fullDate).format(date);
        metadata.append(time);
      }
    }

    if (group.postedAt || item.fileSize || item.result || this.pending.has(item.key)) {
      status(tile, item, this.locked(item));
    }

    this.tiles.set(item.key, tile);

    if (!this.canOpenPhoto) {
      return tile;
    }

    // The viewer button is separate from the selection and download button.
    const photo = document.importNode(this.photoTemplate.content.firstElementChild!, true);

    const button = photo.querySelector('button')!;

    button.dataset.key = 'open:' + item.key;
    button.dataset.number = String(index + 1);

    button.onclick = () => {

      window.clearTimeout(this.syncTimer);

      this.hideToast();
      this.send({
        type: this.activePhoto === item.key ? 'closePhoto' : 'openPhoto',
        key: item.key,
      });
    };

    photo.prepend(tile);

    this.updatePhotoButton(item.key);

    return photo;
  }

  private updatePhotoButton(key: string) {

    const button = this.tiles.get(key)?.nextElementSibling;

    if (button instanceof HTMLButtonElement) {
      const active = key === this.activePhoto;

      button.classList.toggle('close-photo', active);
      button.title = active ? 'Close photo on X' : 'Open on X';
      button.ariaLabel = `${active ? 'Close' : 'Open'} image ${button.dataset.number} on X`;
    }
  }

  private update() {

    if (this.stickyRow) {
      this.updateRow(this.stickyRow, this.stickyPost);
    }

    for (const [index, node] of this.mounted) {
      this.updateRow(this.rows[index], node);
    }
  }

  private updateRow({ images, group }: Row, node: HTMLElement) {

    if (images) {
      images.forEach((item) => {

        const tile = this.tiles.get(item.key)!;

        const locked = this.locked(item);

        if (tile.disabled !== locked) {
          status(tile, item, locked);
        }

        const selected = String(this.pressed(item, locked));

        if (tile.ariaPressed !== selected) {
          tile.ariaPressed = selected;
        }
      });

      return;
    }

    const input = node.querySelector('input')!;

    input.disabled = !!this.picks;

    if (!input.disabled) {
      // A mixed post only needs one selected and one unselected image, even during a drag.
      const first = this.pressed(group.images[0]);

      const mixed = group.images.some((item) => this.pressed(item) !== first);

      input.checked = first && !mixed;
      input.indeterminate = mixed;
    }
  }
}
