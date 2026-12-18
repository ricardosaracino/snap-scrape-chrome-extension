import {
  fromWorker,
  panelTabId,
  type FeedUpdate,
  type Progress,
  type Target,
  type WorkerRequest,
} from '../model';
import { Grid } from './grid';
import { bindOptions } from './options';

const button = (id: string) => document.getElementById(id) as HTMLButtonElement;

const download = button('download');

const retry = button('retry');

const summary = document.querySelectorAll('#summary span');

const advancedMode = document.querySelector<HTMLInputElement>('#advanced-mode')!;

const dismiss = button('dismiss');

const cancel = button('cancel');

const dialog = document.querySelector<HTMLDialogElement>('#download-progress')!;

const confirmation = document.querySelector<HTMLDialogElement>('#confirm-on-demand')!;

const duplicates = document.querySelector<HTMLDialogElement>('#confirm-duplicates')!;

const progressTitle = document.getElementById('progress-title')!;

const progress = document.querySelector('progress')!;

const refresh = button('refresh');

const fullscreen = button('fullscreen');

const selectAll = button('all');

const deselectAll = button('none');

const numbers = new Intl.NumberFormat('en-US');

document.getElementById('version')!.textContent = 'v' + chrome.runtime.getManifest().version;

// Chrome can keep this panel alive while another tab is active.
const tabId = panelTabId(location.href);

let target: Target | undefined;
let port: chrome.runtime.Port | undefined;
let connection = 0;
let batch: Progress | undefined;
let closeTimer: number | undefined;
let closeAfter = 0;
let starting = false;
let pendingPicks = 0;

function request<T>(message: WorkerRequest): Promise<T> {

  return chrome.runtime.sendMessage(message);
}

function formatCounts(total: number, saved: number, failed: number, selected = false) {

  const label = selected ? 'selected' : total === 1 ? 'file' : 'files';

  return [
    numbers.format(total) + ' ' + label,
    numbers.format(saved) + ' saved',
    numbers.format(failed) + ' failed',
  ];
}

function enable() {

  const { selected, saved, failed } = grid.counts;

  formatCounts(selected, saved, failed, true).forEach((text, index) => {

    if (summary[index].textContent !== text) {
      summary[index].textContent = text;
    }
  });

  selectAll.disabled = deselectAll.disabled = !advancedMode.checked || !port || !target;

  advancedMode.disabled = !port || !target || starting || !!(batch && !batch.onDemand);

  const downloading = starting || pendingPicks > 0 || !!batch;

  download.disabled = !advancedMode.checked || downloading || !selected || !port || !target;

  retry.hidden = !failed;
  retry.disabled = downloading || !failed || !port || !target;

  grid.setDownloading(downloading);
}

const grid = new Grid(
  (action) => port?.postMessage({ ...action, revision: target?.source.revision }),
  enable,
  downloadPicks,
);

const options = bindOptions(
  tabId,
  (enabled) => grid.filterSmall(enabled),
  (enabled) => grid.setScrollSync(enabled),
);

const ready = options.ready.then(() => grid.onDemand(!advancedMode.checked));

function setAdvancedMode(enabled: boolean) {

  options.setAdvancedMode(enabled);

  grid.onDemand(!enabled);
}

advancedMode.onchange = () => {

  if (advancedMode.checked || !grid.hasManualSelection()) {
    setAdvancedMode(advancedMode.checked);

    return;
  }

  advancedMode.checked = true;

  // Never apply a confirmation to a different feed.
  const revision = target?.source.revision;

  confirmation.returnValue = '';

  confirmation.onclose = () => {

    if (confirmation.open) {
      return;
    }

    confirmation.onclose = null;

    if (
      confirmation.returnValue === 'continue' &&
      !advancedMode.disabled &&
      target?.source.revision === revision
    ) {
      grid.clearManualSelection();
      setAdvancedMode(false);
    }
  };

  confirmation.showModal();
};

async function downloadPicks(keys: string[]) {

  if (!target || !port || advancedMode.checked) {
    return;
  }

  const { revision } = target.source;

  pendingPicks++;

  enable();

  const started = await request<boolean>({
    type: 'begin',
    target,
    keys,
    mode: 'parallel',
    options: { ...options.read().options, onDemand: true },
  }).catch(() => false);

  pendingPicks--;

  enable();

  if (!started && target?.source.revision === revision) {
    grid.notify('Could not start download. Try selecting again.');
  }
}

function openProgress() {

  window.clearTimeout(closeTimer);

  if (!dialog.open) {
    dialog.showModal();
  }

  closeAfter = performance.now() + 1000;
}

function renderProgress(state: Progress) {

  progress.max = state.total;
  progress.value = state.saved + state.failed + state.skipped;

  document.getElementById('statistics')!.textContent = formatCounts(
    state.total,
    state.saved,
    state.failed,
  ).join(' · ');
}

async function checkProgress() {

  const previous = batch;

  const state = await request<Progress | null>({ type: 'progress' }).catch(() => undefined);

  if (previous === batch && state !== undefined) {
    show(state);
  }
}

function confirmDuplicates(state?: Progress) {

  duplicates.onsubmit = null;
  duplicates.onclose = null;
  duplicates.close();

  if (!state?.duplicate) {
    return;
  }

  const {
    id,
    duplicate: { selection, multiple, inProgress },
  } = state;

  document.getElementById('duplicate-message')!.textContent = multiple
    ? 'Some images were saved this session or are downloading now. Save another copy of each duplicate? New images will download either way.'
    : inProgress
      ? 'This image is already downloading. Do you want another copy?'
      : 'You already saved this image during this Chrome session.';

  button('skip-duplicates').textContent = multiple ? 'Skip duplicates' : 'Cancel';

  async function decide(allow: boolean) {

    duplicates.onsubmit = null;
    duplicates.onclose = null;

    const accepted = await request<boolean>({
      type: 'duplicates',
      id,
      selection,
      allow,
    }).catch(() => false);

    if (!accepted) {
      await checkProgress();

      if (batch?.id === id && batch.duplicate?.selection === selection) {
        confirmDuplicates(batch);
      }
    }
  }

  // Chrome can defer a hidden panel's close event until its tab is visible again.
  duplicates.onsubmit = (event) => {

    void decide(
      event.submitter instanceof HTMLButtonElement && event.submitter.value === 'continue',
    );
  };
  duplicates.onclose = () => {

    if (!duplicates.open) {
      void decide(false);
    }
  };
  duplicates.showModal();
}

function show(state: Progress | null) {

  if (state && state.tabId !== tabId) {
    return;
  }

  const previous = batch?.id;

  const selection = batch?.duplicate?.selection;

  // A restarting worker may report an earlier batch that was already finished.
  if (state?.done && state.id !== previous) {
    return;
  }

  batch = state && !state.done ? state : undefined;

  if (previous !== batch?.id) {
    enable();
  }

  if (!state?.onDemand) {
    showProgress(state, previous);
  }

  // On reopen, the confirmation must sit above any restored progress dialog.
  if (batch?.id !== previous || selection !== batch?.duplicate?.selection) {
    confirmDuplicates(batch);
  }
}

function showProgress(state: Progress | null, previous?: string) {

  if (state) {
    renderProgress(state);
  }

  if (state && !state.done) {
    progressTitle.textContent = 'Downloading';
    dismiss.ariaLabel = dismiss.title = 'Cancel downloads';
    dismiss.disabled = cancel.disabled = state.cancelling;
    cancel.textContent = state.cancelling ? 'Cancelling…' : 'Cancel';

    if (previous !== state.id) {
      openProgress();
    }

    return;
  }

  if (dialog.open) {
    progressTitle.textContent = state?.cancelling
      ? 'Cancelled'
      : state?.failed
        ? 'Finished with errors'
        : 'Finished';
    dismiss.ariaLabel = dismiss.title = 'Close';
    dismiss.disabled = cancel.disabled = false;
    cancel.textContent = 'Done';

    const remaining = Math.ceil(closeAfter - performance.now());

    if (remaining > 0) {
      closeTimer = window.setTimeout(() => dialog.close(), remaining);
    } else {
      dialog.close();
    }
  }
}

async function attach() {

  if (tabId === undefined) {
    grid.clear('Click the Snap Scrape toolbar icon on the tab you want to use.');

    return;
  }

  const version = ++connection;

  confirmation.close();

  port?.disconnect();

  port = undefined;

  // Keep the current scroll anchor until we know whether this is a new document.
  if (target) {
    grid.startScan();
    enable();
  } else {
    grid.clear('Scanning the page…', true);
  }

  try {

    const [tab] = await Promise.all([chrome.tabs.get(tabId), ready]);

    if (version !== connection) {
      return;
    }

    if (!tab.url || !/^https?:\/\//.test(tab.url)) {
      target = undefined;
      grid.clear(
        tab.url
          ? 'Open a regular web page to collect images.'
          : 'Click the Snap Scrape toolbar icon to allow access to this tab.',
      );

      return;
    }

    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });

    if (version !== connection) {
      return;
    }

    const documentId = injection.documentId;

    port = chrome.tabs.connect(tabId, { documentId, name: 'gallery' });

    let connected = false;

    port.onMessage.addListener((update: FeedUpdate) => {

      if (version !== connection) {
        return;
      }

      if (update.type === 'notice') {
        grid.notify(update.message);
      } else if (update.type === 'feedPosition') {
        grid.followFeed(update.position);
      } else if (update.type === 'viewer') {
        grid.setActivePhoto(update.key);
      } else if (update.type === 'result' && update.session === target?.source.session) {
        grid.result(update);
      } else if (update.type === 'feed') {
        const reset =
          target?.documentId !== documentId || target.source.revision !== update.source.revision;

        if (reset) {
          confirmation.close();
        }

        connected = true;
        target = { tabId, documentId, source: update.source };
        grid.feed(update, reset);
      }
    });
    port.onDisconnect.addListener(() => {

      if (version === connection) {
        target = undefined;
        port = undefined;

        if (connected) {
          void attach();
        } else {
          grid.clear('Could not connect to the page. Try Refresh.');
        }
      }
    });

  } catch {

    if (version === connection) {
      target = undefined;
      grid.clear('Chrome blocked access to this page. Try the toolbar icon on a regular web page.');
    }
  }
}

if (tabId !== undefined) {
  button('close').onclick = () => void chrome.sidePanel.close({ tabId });
}

selectAll.onclick = () => grid.selectAll(true);

deselectAll.onclick = () => grid.selectAll(false);

fullscreen.onclick = () => {

  const active = fullscreen.ariaPressed !== 'true';

  fullscreen.ariaPressed = String(active);
  fullscreen.title = active
    ? 'Exit full screen (show header and footer)'
    : 'Full screen (hide header and footer)';
};

refresh.onclick = () => void attach();

download.onclick = () => startDownload(download);

retry.onclick = () => startDownload(retry);

async function startDownload(action: HTMLButtonElement) {

  if (action.disabled || !target) {
    return;
  }

  const keys = action === retry ? grid.failedKeys() : grid.selection();

  if (!advancedMode.checked) {
    await downloadPicks(keys);

    return;
  }

  starting = true;

  enable();

  try {

    const started = await request<boolean>({
      type: 'begin',
      target,
      keys,
      ...options.read(),
    }).catch(() => false);

    if (!started) {
      await checkProgress();

      if (!batch) {
        void attach();
        grid.notify('Could not start the download. Try a smaller selection or refresh the page.');
      }
    }

  } finally {

    starting = false;
    enable();
  }
}

async function closeProgress() {

  if (!batch || batch.tabId !== tabId) {
    dialog.close();

    return;
  }

  if (cancel.disabled) {
    return;
  }

  const { id } = batch;

  dismiss.disabled = cancel.disabled = true;

  cancel.textContent = 'Cancelling…';

  await request({ type: 'cancel', id }).catch(() => undefined);

  if (batch?.id === id) {
    await checkProgress();
  }
}

cancel.onclick = closeProgress;

dismiss.onclick = closeProgress;

dialog.oncancel = (event) => {

  event.preventDefault();

  void closeProgress();
};

dialog.onclose = () => {

  if (dialog.open) {
    return;
  }

  if (batch && batch.tabId === tabId) {
    void closeProgress();
  }

  (download.disabled ? refresh : download).focus();
};

chrome.runtime.onMessage.addListener((event, sender) => {

  if (tabId === undefined || !fromWorker(sender) || event?.tabId !== tabId) {
    return;
  }

  if (event.type === 'status') {
    show(event.progress);
  } else if (event.type === 'attach') {
    void attach();
  }
});

chrome.tabs.onUpdated.addListener((id, change) => {

  if (id === tabId && change.status === 'complete') {
    // X reports completion on modal history changes. A real page load disconnects the port.
    if (port && target?.source.adapter === 'x') {
      return;
    }

    void attach();
  }
});

void attach();

if (tabId !== undefined) {
  void checkProgress();
}
