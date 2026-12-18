# Snap Scrape Chrome Extension

Snap Scrape collects images from the current tab in Chrome’s side panel. Click a thumbnail to save one image, drag across several to save them together, or turn on **Batch Mode** to review your choices before downloading.

[Install](#install-from-source) · [Gallery controls](#gallery-controls) · [Batch Mode](#batch-mode) · [Settings](#settings) · [Development](#development) · [Privacy](#privacy) · [License](#license)

![Chrome showing a photo gallery beside Snap Scrape. A drag box covers eight Alpine Light thumbnails and the header reads 8 selected, 0 saved, 0 failed.](assets/screenshots/default-drag.png)

## Install from source

Use Chrome 141 or later and Node.js 24.x (24.15 or later) with npm. From the project root, run

```sh
npm ci
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the generated `dist/` directory.
3. Open a web page, sign in if needed, and click **Snap Scrape** in the extensions menu or toolbar. This starts a scan of that tab and loads previews directly from image hosts.

Each tab gets its own gallery, selection and download queue, even when two tabs show the same URL. After editing the code, rebuild and click **Reload** on the extension card.

## Gallery controls

**New tabs start with Batch Mode off.** Clicking an unselected thumbnail starts a download immediately. During a drag, the count at the top left previews the selection. Release the mouse to download the newly selected images or press **Escape** to cancel the drag.

Scroll the **side panel** to browse images. On X and Twitter timelines, profiles, Media grids and searches, scrolling down near the last two rows also advances the feed to find more photos. If the gallery fits in the panel, scroll down over it or focus it and press **Page Down**. Scrolling back up only moves the gallery.

On other pages, scroll the **source page** to discover more images. The controls at the top right of the grid stay in place as you scroll.

| Gesture                          | Result                                                                                                                                 |
|----------------------------------|----------------------------------------------------------------------------------------------------------------------------------------|
| Click, **Space** or **Enter**    | Toggle one thumbnail. A fuchsia outline marks a selection. Deselecting an image leaves any active download running.                    |
| **Shift-click**                  | Extend the previous click across a range, including across posts. If the first click deselected an image, the range is deselected too. |
| Drag                             | Replace the selection with the images inside the box. Drag near the top or bottom to scroll.                                           |
| **Shift-drag**                   | Add the images in the box to your selection.                                                                                           |
| **Ctrl-drag** or **⌘-drag**      | Toggle each image inside the box.                                                                                                      |
| **Ctrl + scroll** over the grid  | Scroll up to zoom in or down to zoom out.                                                                                              |
| **Ctrl + 0** in the side panel   | Reset thumbnails to 100% (128 px).                                                                                                     |
| **Shift + scroll** over the grid | Scroll up to move left or down to move right when a thumbnail is wider than the panel.                                                 |
| **−** or **+**                   | Resize thumbnails in 32 px steps, from 64 px up to the panel width. Narrowing the panel keeps your zoom level.                         |
| **Full screen** (next to **+**)  | Hide the panel header and footer. Click the inward-facing corners to bring them back.                                                  |
| **Refresh** (circular arrow)     | Rescan the same feed while keeping the selection and scroll position.                                                                  |

## Batch Mode

Turn on **Batch Mode** at the top right to build a separate selection. Downloads wait until you click **Download**. The **selected**, **saved** and **failed** counts stay visible above the grid.

1. Click individual thumbnails or drag to select a range. On pages with post headings, click a title or its checkbox to select the entire post. If any images in that post are selected, clicking the heading clears them.
2. Use **Select All** to select every image found so far or **Deselect All** to clear the selection and turn off **Select new images**.
3. Click **Download** at the lower right. The batch uses the current selection and settings. Images found later wait for the next batch.

In the example below, the dash beside **Alpine Light** means two of its ten photos are selected. The check beside **Pacific Tides** means all five are selected. Together they make a batch of seven.

![Batch Mode with seven photos selected, the selection and zoom controls at the upper right, and Download at the lower right.](assets/screenshots/batch-mode.png)

If you switch off Batch Mode with images selected, **Continue** clears the selection without downloading it. **Cancel** or **Escape** keeps Batch Mode and the selection.

## Settings

Open **Settings** with the three vertical dots beside the panel’s close button. The first two switches are available in Batch Mode.

| Setting                 | What changes when enabled                                                                                                   |
|-------------------------|-----------------------------------------------------------------------------------------------------------------------------|
| **Select new images**   | Automatically selects images discovered later in this feed. Existing selections stay unchanged.                             |
| **Sequential download** | Waits for Chrome to finish each file before starting the next. A failure stops the batch. A skipped image lets it continue. |
| **Bottom up**           | Starts with the last selected image and works back to the first, including within each post.                                |
| **Ignore small images** | Hides known files under 300 px wide or tall. When only a preview is available, the size check waits for the full image.     |
| **Folder per handle**   | Creates a subfolder for each author under Chrome’s Downloads directory. Generic pages use the page author or hostname.      |

**Select new images** applies to the current feed. **Batch Mode** and **Sequential download** apply to the tab. The last three switches also set defaults for new panels in the current browser session. Changing them leaves other open tabs alone. Restarting Chrome resets all switches to off.

<details>
<summary>View the Settings menu with all five switches off</summary>

![The Settings menu open over the same seven-photo selection. Sequential download is off, so up to 12 images can download at once across all tabs.](assets/screenshots/settings.png)

</details>

## Downloads and recovery

By default, the queue runs from top to bottom with up to **12 simultaneous downloads** shared across tabs. Files can finish out of order. Each tab runs one batch at a time.

| Thumbnail mark  | Meaning                        | What to do                                                                                    |
|-----------------|--------------------------------|-----------------------------------------------------------------------------------------------|
| Green check     | Chrome confirmed the save.     | Find the file in Chrome’s downloads. [See the seven saved photos](assets/store/04-saved.png). |
| Orange triangle | Snap Scrape skipped the image. | Hover for the reason, such as a size limit or an unavailable original.                        |
| Red cross       | The download failed.           | Hover for details. Click **Retry** in the footer to try only the failed images again.         |

- In the Batch Mode download dialog, **Cancel**, **Escape** or **×** stops the active and queued downloads for that tab. Cancelling a transfer in Chrome also stops its batch. Completed files stay on disk.
- Keep the source tab and feed open during a download. Reopening the panel on the same document restores the Batch Mode selection, scroll position, results and batch progress. Reloading the page starts a new gallery. Closing the tab cancels its batch and clears its per-tab settings.
- If a large selection exceeds Chrome’s session storage limit, try smaller batches. Snap Scrape never moves the queue to disk.

Files use local time in `Handle yyyyMMddHHmmssffff.ext`, for example `Ridgeline 202612161330031230.jpg`. The final digit distinguishes files for the same handle within a millisecond. Parallel downloads use dispatch time and sequential downloads use response time. Sort by **Name** to see timestamp order.

## Site support

| Page                                       | How Snap Scrape finds images                                                                                                                                                        |
|--------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Patreon creator feeds and individual posts | Matches slides to files by post and image ID. Checks again for signed originals at download time and skips recognized resizes and preview-only images.                              |
| X and Twitter                              | Shows photos from profiles, Media grids, statuses, timelines and searches in one continuous grid. Finds extra photos behind a thumbnail and keeps them when you return to the grid. |
| Other HTTP and HTTPS pages                 | Uses the image the browser displays in each `<img>` element, with fallbacks for lazy loading. This can include icons and avatars. Links to larger files are ignored.                |

On X and Twitter, Chrome chooses a preview to match the thumbnail size and your display density. If a larger preview fails to load, Snap Scrape falls back to the page thumbnail. Resizing previews leaves download quality unchanged.

Remote images must use HTTPS, even on HTTP pages. For local galleries, HTTP also works on `localhost` and `127.0.0.1`.

On pages without dedicated support, Snap Scrape uses the generic image scanner. If a site loads a full image only in its viewer, open the image on the source page, then click **Refresh** in the gallery. Snap Scrape does not click through carousels or unlock restricted content. Use it only for images you have permission to save. Site layouts and account access can affect results.

## Permissions and local data

The [manifest](src/manifest.json) uses `activeTab` and `scripting` to scan a page when you open the extension, `sidePanel` for the gallery, `downloads` to save files, and `storage` for settings and queue state. HTTPS permissions for `patreon.com`, `x.com`, `twitter.com` and their `www` hosts let an open panel reconnect after navigation. On other sites, click the extension again if Chrome needs to grant access.

Snap Scrape uses Chrome’s in-memory session storage for settings, active queues and filename timestamps. Downloads can resume when the worker wakes up in the same session. Finishing or cancelling a batch clears its queue.

Restarting Chrome or disabling, reloading or updating the extension clears its session storage. Downloaded files and Chrome’s own download history and cache can remain.

The extension version appears at the bottom right of the panel. For diagnostics, open `chrome://extensions`, click **service worker** on the Snap Scrape card and check **Console** for `[Snap Scrape]` messages. They include candidate counts, dimensions and reasons for skips or failures. Snap Scrape omits image URLs and download IDs from these messages.

## Development

After [building from source](#install-from-source), install Chromium once with `npx playwright-core install chromium`. The browser tests and screenshot commands use it with a temporary profile.

```sh
npm test
npm run lint
npm run format:check
npm run test:browser
```

The Chromium test exercises the native side panel, drag selection, a 5,000-image gallery, concurrent tabs, file transfers, retries, cancellation and worker recovery. It restarts Chromium with the same profile to check that settings reset and legacy data is removed. Site-specific tests use local fixtures.

- [Site adapters](src/adapters/) discover images and resolve download links. The [content script](src/content.ts) watches for changes and updates the [gallery](src/gallery.ts).
- The [panel](src/panel/) renders rows around the viewport and handles selections. The [worker](src/worker/) schedules transfers and tracks progress per tab.
- [Icons](src/icons/), [store graphics](assets/store/), [social previews](assets/social/), [artwork](assets/artwork/) and [favicons](assets/favicons/) are kept separately. The extension bundles only the PNG icons.
- Formatting and lint rules are adapted from [Snap Copy](https://github.com/ricardosaracino/snap-copy).

### Regenerate screenshots

Run both commands after changing the visible UI. Each builds the extension and opens a [local gallery](tests/fixtures/gallery.html) of [15 photos](tests/fixtures/photos/README.md). The photos and screenshots stay out of `dist/`.

| Command                     | Output                                                                                                                                                                                                       |
|-----------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `npm run screenshots`       | [Drag preview](assets/screenshots/default-drag.png), [Batch Mode](assets/screenshots/batch-mode.png) and [Settings](assets/screenshots/settings.png) for this guide.                                         |
| `npm run screenshots:store` | [Four 1280 × 800 listing screenshots](STORE.md#listing-screenshots), two promotional graphics and the padded 128 px icon. The script saves seven photos, verifies the count and removes the temporary files. |

On Windows, the capture script runs Chromium on a temporary desktop and includes the browser toolbar in wide shots. On other systems, or with `-- --headless` appended to either command, it places the tab and panel side by side without the toolbar. Batch Mode and Settings close-ups always come directly from the panel.

## Chrome Web Store release

Run `npm run release` to lint, check formatting, run unit tests and verify the exact ZIP in Chromium. The ZIP and a standalone copy of the privacy policy go in `release/`. Use `npm run package` for a quick local build without the test suite.

The [store submission guide](STORE.md) includes the description, artwork, permission justifications, data disclosures and reviewer instructions. Packaging is local. No script publishes the extension or the policy.

## Privacy

Snap Scrape builds the gallery on your device. It has no backend, advertising or analytics. Chrome contacts image hosts directly to load previews and check image sizes, even before you save a file.

Read the [Snap Scrape privacy policy](PRIVACY.md) for details on [local storage](PRIVACY.md#what-stays-on-your-device) and [Limited Use](PRIVACY.md#limited-use). To read it offline, click **Private by design** at the bottom left of the panel.

## License

Snap Scrape is licensed under the [MIT License](LICENSE.md). © 2026 Ricardo Saracino.

Open Sans is distributed under the SIL Open Font License 1.1. The extension includes both license notices.
