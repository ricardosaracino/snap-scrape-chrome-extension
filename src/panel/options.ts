import { minImageSize, optionsKey, parallelLimit, type DownloadOptions, type Mode } from '../model';
import type { Grid } from './grid';

type PanelValues = Record<string, boolean | number>;

// A fresh session syncs changes immediately. Only an explicit opt-out stores false.
type PanelDefaults = PanelValues | false;

export function bindOptions(tabId: number | undefined, grid: Grid) {

  const input = (id: string) => document.getElementById(id) as HTMLInputElement;

  const menu = document.getElementById('options-menu')!;

  const sequential = input('sequential');

  const advancedMode = input('advanced-mode');

  const autoSelect = input('auto-select');

  const syncSettings = document.querySelector<HTMLButtonElement>('#sync-settings')!;

  const scrollSync = document.querySelector<HTMLButtonElement>('#scroll-sync')!;

  const bottomUp = input('bottom-up');

  const ignoreSmall = input('ignore-small');

  const ignoreGifs = input('ignore-gifs');

  const handleFolder = input('handle-folder');

  const switches = [sequential, bottomUp, ignoreSmall, ignoreGifs, handleFolder];

  // Older panels saved these switches in the extension's Web Storage.
  for (const control of switches) {
    localStorage.removeItem(control.id);
  }

  const key = tabId === undefined ? undefined : optionsKey(tabId);

  const session = chrome.storage.session;

  let values: PanelValues = {};

  // Reset before the popover hides so Batch Mode is visible on the next open.
  menu.onbeforetoggle = (event) => {

    if (event.newState === 'closed') {
      menu.scrollTop = 0;
    }
  };

  document.getElementById('size-description')!.textContent =
    `Skip images under ${minImageSize} px wide or tall.`;

  function apply() {

    // Keep the tab's sequential setting while on-demand downloads run in parallel.
    sequential.disabled = !advancedMode.checked;
    sequential.checked = advancedMode.checked && values[sequential.id] === true;

    document.getElementById('mode-description')!.textContent = !advancedMode.checked
      ? 'Turn on Batch Mode to download images one at a time.'
      : sequential.checked
        ? 'Start the next image as soon as Chrome finishes saving the current one. Stop on failure.'
        : `Download up to ${parallelLimit} images at once across all tabs. Files can finish in any order.`;

    document.getElementById('order-description')!.textContent = bottomUp.checked
      ? 'Start at the bottom of the preview and work up.'
      : 'Start at the top of the preview and work down.';

    grid.filterImages(ignoreSmall.checked, ignoreGifs.checked);
  }

  function showSettingsSync(enabled: boolean) {

    syncSettings.ariaPressed = String(enabled);
    syncSettings.title = enabled
      ? 'Stop syncing settings for new tabs'
      : 'Sync settings for new tabs';
  }

  // Serialize edits across panels so a change in one tab cannot undo another tab's
  // preferences or recreate defaults after settings sync is switched off.
  async function updateDefaults(change: (current: PanelDefaults) => PanelDefaults) {

    try {

      await navigator.locks.request('panelDefaults', async () => {

        const { panelDefaults = {} } = await session.get<{ panelDefaults?: PanelDefaults }>(
          'panelDefaults',
        );

        const next = change(panelDefaults);

        if (next !== panelDefaults) {
          await session.set({ panelDefaults: next });
        }
      });

    } catch {

      grid.notify('Could not sync settings for new tabs. Try again.');
    }
  }

  function savePreference(id: string, value: boolean | number) {

    // The page already remembers Select new images for this feed.
    if (key && id !== autoSelect.id) {
      values[id] = value;
      void session.set({ [key]: values });
    }

    // The toolbar can still show the previous state while a toggle is in flight.
    void updateDefaults((current) => current && { ...current, [id]: value });
  }

  autoSelect.addEventListener('change', () => savePreference(autoSelect.id, autoSelect.checked));

  syncSettings.onclick = () => {

    const snapshot = { ...values, [autoSelect.id]: autoSelect.checked };

    void updateDefaults((current) => (current ? false : snapshot));
  };

  function bindView() {

    grid.setScrollSync(values[scrollSync.id] !== false);

    scrollSync.onclick = () => {

      const enabled = scrollSync.ariaPressed !== 'true';

      grid.setScrollSync(enabled);

      savePreference(scrollSync.id, enabled);
    };

    const zoom = typeof values.zoom === 'number' ? values.zoom : undefined;

    grid.bindScrollControls(zoom, (size) => savePreference('zoom', size));
  }

  async function load() {

    for (const control of switches) {
      control.disabled = true;
    }

    if (!key) {
      return;
    }

    const saved = await session.get<Record<string, PanelDefaults>>([key, 'panelDefaults']);

    // Only the toggle follows other panels. Each open tab keeps its own settings.
    showSettingsSync(saved.panelDefaults !== false);

    session.onChanged.addListener(({ panelDefaults }) => {

      if (panelDefaults) {
        showSettingsSync(panelDefaults.newValue !== false);
      }
    });

    // Copy defaults once. The page owns Select new images after the first scan.
    values = saved[key] || saved.panelDefaults || {};

    grid.selectNewOnLoad = values[advancedMode.id] === true && values[autoSelect.id] === true;

    delete values[autoSelect.id];

    for (const control of switches) {
      control.checked = Boolean(values[control.id] ?? control.defaultChecked);
      values[control.id] = control.checked;
      control.disabled = false;
      control.onchange = () => {

        savePreference(control.id, control.checked);

        apply();
      };
    }

    advancedMode.checked = values[advancedMode.id] === true;

    if (!saved[key]) {
      await session.set({ [key]: values });
    }

    syncSettings.disabled = false;

    apply();
  }

  function setAdvancedMode(enabled: boolean) {

    advancedMode.checked = enabled;

    savePreference(advancedMode.id, enabled);

    apply();
  }

  function read(): { mode: Mode; options: DownloadOptions } {

    return {
      mode: sequential.checked ? 'sequential' : 'parallel',
      options: {
        ignoreSmall: ignoreSmall.checked,
        ignoreGifs: ignoreGifs.checked,
        bottomUp: bottomUp.checked,
        handleFolder: handleFolder.checked,
      },
    };
  }

  return { ready: load().then(bindView), read, setAdvancedMode };
}
