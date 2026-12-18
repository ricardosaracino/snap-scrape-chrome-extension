import { minImageSize, optionsKey, parallelLimit, type DownloadOptions, type Mode } from '../model';

export function bindOptions(
  tabId: number | undefined,
  filterSmall: (enabled: boolean) => void,
  setScrollSync: (enabled: boolean) => void,
) {

  const input = (id: string) => document.getElementById(id) as HTMLInputElement;

  const sequential = input('sequential');

  const advancedMode = input('advanced-mode');

  const scrollSync = document.querySelector<HTMLButtonElement>('#scroll-sync')!;

  const bottomUp = input('bottom-up');

  const ignoreSmall = input('ignore-small');

  const handleFolder = input('handle-folder');

  const preferences = [bottomUp, ignoreSmall, handleFolder];

  const switches = [sequential, ...preferences];

  // Older panels saved these switches in the extension's Web Storage.
  for (const control of switches) {
    localStorage.removeItem(control.id);
  }

  const key = tabId === undefined ? undefined : optionsKey(tabId);

  let values: Record<string, boolean>;

  document.getElementById('size-description')!.textContent =
    `Skip images under ${minImageSize} px wide or tall.`;

  function apply() {

    // Keep the tab's sequential setting while on-demand downloads run in parallel.
    sequential.disabled = !advancedMode.checked;
    sequential.checked = advancedMode.checked && values[sequential.id];

    document.getElementById('mode-description')!.textContent = !advancedMode.checked
      ? 'Turn on Batch Mode to download images one at a time.'
      : sequential.checked
        ? 'Start the next image as soon as Chrome finishes saving the current one. Stop on failure.'
        : `Download up to ${parallelLimit} images at once across all tabs. Files can finish in any order.`;

    document.getElementById('order-description')!.textContent = bottomUp.checked
      ? 'Start at the bottom of the preview and work up.'
      : 'Start at the top of the preview and work down.';

    filterSmall(ignoreSmall.checked);
  }

  async function load() {

    for (const control of switches) {
      control.disabled = true;
    }

    if (!key) {
      return;
    }

    const saved = await chrome.storage.session.get<Record<string, Record<string, boolean>>>(key);

    // Take the shared defaults once. Changing a preference in another panel
    // must not change this tab's view, even while this panel is closed.
    values =
      saved[key] ??
      (await chrome.storage.session.get<Record<string, boolean>>(
        preferences.map((control) => control.id),
      ));

    for (const control of switches) {
      control.checked = values[control.id] ?? control.defaultChecked;
      values[control.id] = control.checked;
      control.disabled = false;
      control.onchange = () => {

        values[control.id] = control.checked;

        void chrome.storage.session.set({
          [key]: values,
          ...(control !== sequential && { [control.id]: control.checked }),
        });

        apply();
      };
    }

    advancedMode.checked = values[advancedMode.id] ?? false;

    setScrollSync(values[scrollSync.id] ?? false);

    scrollSync.onclick = () => {

      const enabled = !values[scrollSync.id];

      values[scrollSync.id] = enabled;

      setScrollSync(enabled);

      void chrome.storage.session.set({ [key]: values });
    };

    if (!saved[key]) {
      await chrome.storage.session.set({ [key]: values });
    }

    apply();
  }

  function setAdvancedMode(enabled: boolean) {

    advancedMode.checked = enabled;

    if (key) {
      values[advancedMode.id] = enabled;

      void chrome.storage.session.set({ [key]: values });
    }

    apply();
  }

  function read(): { mode: Mode; options: DownloadOptions } {

    return {
      mode: sequential.checked ? 'sequential' : 'parallel',
      options: {
        ignoreSmall: ignoreSmall.checked,
        bottomUp: bottomUp.checked,
        handleFolder: handleFolder.checked,
      },
    };
  }

  return { ready: load(), read, setAdvancedMode };
}
