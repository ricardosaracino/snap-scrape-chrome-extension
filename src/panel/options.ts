import { minImageSize, optionsKey, parallelLimit, type DownloadOptions, type Mode } from '../model';
import type { Grid } from './grid';

type PanelValues = Record<string, boolean | number>;

export function bindOptions(tabId: number | undefined, grid: Grid) {

  const input = (id: string) => document.getElementById(id) as HTMLInputElement;

  const sequential = input('sequential');

  const advancedMode = input('advanced-mode');

  const scrollSync = document.querySelector<HTMLButtonElement>('#scroll-sync')!;

  const fullscreen = document.querySelector<HTMLButtonElement>('#fullscreen')!;

  const bottomUp = input('bottom-up');

  const ignoreSmall = input('ignore-small');

  const ignoreGifs = input('ignore-gifs');

  const handleFolder = input('handle-folder');

  const switches = [sequential, bottomUp, ignoreSmall, ignoreGifs, handleFolder];

  const shared = [
    bottomUp.id,
    ignoreSmall.id,
    ignoreGifs.id,
    handleFolder.id,
    fullscreen.id,
    scrollSync.id,
    'zoom',
  ];

  // Older panels saved these switches in the extension's Web Storage.
  for (const control of switches) {
    localStorage.removeItem(control.id);
  }

  const key = tabId === undefined ? undefined : optionsKey(tabId);

  let values: PanelValues = {};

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

  function save(id: string, value: boolean | number) {

    values[id] = value;

    if (key) {
      void chrome.storage.session.set({
        [key]: values,
        ...(shared.includes(id) && { [id]: value }),
      });
    }
  }

  function bindToggle(button: HTMLButtonElement, update: (enabled: boolean) => void) {

    update(values[button.id] === true);

    button.onclick = () => {

      const enabled = !values[button.id];

      update(enabled);

      save(button.id, enabled);
    };
  }

  function bindView() {

    bindToggle(fullscreen, (enabled) => {

      fullscreen.ariaPressed = String(enabled);
      fullscreen.title = enabled
        ? 'Exit full screen (show header and footer)'
        : 'Full screen (hide header and footer)';
    });

    bindToggle(scrollSync, (enabled) => grid.setScrollSync(enabled));

    const zoom = typeof values.zoom === 'number' ? values.zoom : undefined;

    grid.bindScrollControls(zoom, (size) => save('zoom', size));
  }

  async function load() {

    for (const control of switches) {
      control.disabled = true;
    }

    if (!key) {
      return;
    }

    const saved = await chrome.storage.session.get<Record<string, PanelValues>>(key);

    // Take the shared defaults once. Changing a preference in another panel
    // must not change this tab's view, even while this panel is closed.
    values = saved[key] ?? (await chrome.storage.session.get<PanelValues>(shared));

    for (const control of switches) {
      control.checked = Boolean(values[control.id] ?? control.defaultChecked);
      values[control.id] = control.checked;
      control.disabled = false;
      control.onchange = () => {

        save(control.id, control.checked);

        apply();
      };
    }

    advancedMode.checked = values[advancedMode.id] === true;

    if (!saved[key]) {
      await chrome.storage.session.set({ [key]: values });
    }

    apply();
  }

  function setAdvancedMode(enabled: boolean) {

    advancedMode.checked = enabled;

    save(advancedMode.id, enabled);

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
