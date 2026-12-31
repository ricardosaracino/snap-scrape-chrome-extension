# Snap Scrape Chrome Extension

Snap Scrape collects images from the current tab in Chrome’s side panel. Click a thumbnail to save one image, drag across several to save them together, or turn on **Batch Mode** to review your choices before downloading.

**[Install Snap Scrape from the Chrome Web Store](https://chromewebstore.google.com/detail/snap-scrape/phjhhaebghiidafogammhkgmnodakgfa)** · [Install from source](#install-from-source) · [Gallery controls](#gallery-controls) · [Batch Mode](#batch-mode) · [Settings](#settings) · [Duplicates](#duplicate-downloads) · [Development](#development) · [Store release](#chrome-web-store-release)

[Privacy policy](PRIVACY.md) · [MIT license](LICENSE.md) · [Agent guide](AGENTS.md) · [Changelog](CHANGES.md)

To find a missing image, choose **Settings → Rescan Page**. By default, new tabs use your latest zoom, filters and download preferences. Each tab keeps its own selection.

<p align="center">
  <a href="assets/screenshots/panel-drag.png"><img src="assets/screenshots/panel-drag.png" width="48%" alt="Drag selection around eight photos in the Snap Scrape side panel"></a>
  <a href="assets/screenshots/panel-batch.png"><img src="assets/screenshots/panel-batch.png" width="48%" alt="Seven photos ready to download in Batch Mode"></a>
  <br>
  <a href="assets/screenshots/panel-saved.png"><img src="assets/screenshots/panel-saved.png" width="48%" alt="Seven photos marked as saved"></a>
  <a href="assets/screenshots/panel-settings.png"><img src="assets/screenshots/panel-settings.png" width="48%" alt="Rescan Page at the top of Settings, with Sync settings enabled in the toolbar"></a>
</p>

## Install from source

Use Chrome 141 or later and Node.js 24.x (24.15 or later) with npm. From the project root, run

```sh
npm ci
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the generated `dist/` directory.
3. Open a web page, sign in if needed, and click **Snap Scrape** in the extensions menu or toolbar. This starts a scan of that tab and loads previews directly from image hosts.

Each tab gets its own gallery, selection and download queue. [Duplicate detection](#duplicate-downloads) works across tabs. After editing the code, rebuild and click **Reload** on the extension card. Reopen Snap Scrape from the toolbar in any tab that was already open to start a fresh scan.

## Gallery controls

**Batch Mode is off by default.** Click a thumbnail to download one image or [drag across several thumbnails](assets/screenshots/panel-drag.png) to select them together. A fuchsia outline marks each selection as you drag. Release the mouse to download the newly selected images or press **Escape** to cancel the drag.

A **Downloading…** badge and fuchsia outline mark each active download. Small thumbnails show just the spinner. Active images stay selected through clicks, drags, **Deselect All** and mode changes. You can still select other images.

In both modes, Snap Scrape deselects each image when Chrome confirms the save. The **Saved** badge and tint return after a page reload or rescan when the download link matches a recent save in the same Chrome session. Select the image again to save another copy. Failed, skipped and cancelled downloads unlock automatically.

By default, Snap Scrape ignores GIFs and images under **500 px in either dimension**. Turn off **Ignore GIFs** or **Ignore small images** in [Settings](#settings) to include them. Both filters apply independently.

The gallery fills the side panel. Scroll to browse images while the controls float at the top right and progress stays visible along the top edge. Scroll the **source page** to discover more images. On supported [X and Twitter](#browsing-x-and-twitter) feeds, **Scroll sync** is on by default.

When a post heading scrolls out of view, its name stays pinned beside the gallery controls. In **Batch Mode**, the pinned heading also has a checkbox for selecting the whole post.

| Gesture                          | Result                                                                                                                                 |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Click, **Space** or **Enter**    | Toggle a thumbnail unless it is downloading. A fuchsia outline marks a selection.                                                      |
| **Shift-click**                  | Extend the previous click across a range, including across posts. If the first click deselected an image, the range is deselected too. |
| Drag                             | Replace the selection with the images inside the box. Drag near the top or bottom to scroll.                                           |
| **Shift-drag**                   | Add the images in the box to your selection.                                                                                           |
| **Ctrl-drag** or **⌘-drag**      | Toggle each image inside the box.                                                                                                      |
| **Ctrl + scroll** over the grid  | Scroll up to zoom in or down to zoom out.                                                                                              |
| **Ctrl + 0** in the side panel   | Reset thumbnails to 100% (160 px).                                                                                                     |
| **Shift + scroll** over the grid | Scroll up to move left or down to move right when a thumbnail is wider than the panel.                                                 |
| **−** or **+**                   | Resize thumbnails in 32 px steps, from 64 px up to the panel width. Narrowing the panel keeps your zoom level.                         |
| **Scroll sync** (paired arrows)  | Link the gallery and feed on supported X and Twitter pages. A slash through the arrows means sync is off.                              |
| **Sync settings** (two arrows)   | Use your current preferences as defaults for new tabs. A slash through the circular arrows means sync is off.                          |
| **Settings** (three lines)       | Rescan the page, change Batch Mode and download settings, or view the extension version and privacy policy.                            |
| **Close panel** (panel with ×)   | Close Snap Scrape for this tab.                                                                                                        |

**Sync settings** starts on. Changing a preference in any tab updates that default for new panels, including zoom and Scroll sync. Existing tabs keep their own settings and selections when you close and reopen the panel.

Click the highlighted circular arrows to turn off **Sync settings** and clear the shared defaults. New tabs then start with the original settings. Click the arrows again to use the current tab’s preferences as the new defaults.

### Browsing X and Twitter

On timelines, profiles, Media grids and searches, click the up and down arrows beside **Sync settings** to turn **Scroll sync** on or off. The button appears only when scroll sync is available.

Closing, reopening or resizing the panel keeps your place in the feed. With **Scroll sync** on, the gallery follows the posts in view, even if you scrolled the feed while the panel was closed.

When you scroll the synced gallery down, X follows the photo at the bottom right. Scroll up and X follows the photo at the top left. If you reverse direction, X gradually shifts between those photos as you scroll. Move the pointer to a thumbnail and pause, or focus it with **Tab**, to bring its post into view.

Keep scrolling down at the end of the synced gallery to load more posts. If all thumbnails fit in the panel, scroll down over the gallery or focus it and press **Page Down** to catch up to the last photo and continue browsing.

A filled heart at the bottom left means X reports the post as liked. All photos from that post share the indicator. The heart stays visible when you hover over a thumbnail or focus it with **Tab** to reveal **Open on X** at the bottom right. The gallery never changes your likes.

**Open on X** (↗) works even when sync is off. Click the arrow to view the photo without selecting or downloading it. Choose another photo from the same post to move through the carousel. Choose a different post and Snap Scrape closes the previous viewer before opening the new photo. Click **×** on the active thumbnail to return to the feed with your selections intact.

With **Scroll sync** on, scrolling the gallery moves the X feed behind the open photo. Scrolling that feed moves the gallery right away. Scrolling inside the photo dialog leaves the gallery in place. Opening or closing the photo keeps your current gallery position.

If X has unloaded a post, Snap Scrape tries its last known position. If the photo is still missing, scroll to the post on X and try again. If the panel can’t return to the feed, use the close button on X.

## Batch Mode

Open **Settings** (☰) at the top right and turn on **Batch Mode**. Downloads wait until you click **Download**. Screen readers announce the selected and saved counts. If a download fails, the gallery shows the failure count and **Retry**.

1. Click individual thumbnails or drag to select a range. On pages with post headings, click a title or its checkbox to select the entire post. If any images in that post are selected, clicking the heading clears them.
2. Use **Select All** to select every image found so far or **Deselect All** to clear the current selection. Both leave **Select new images** unchanged.
3. Click **Download** at the lower right. The batch uses the current selection and settings. Images found later wait for the next batch.

Failed and unfinished images stay selected for the next batch, as do images skipped because of a filter or an unavailable original.

In the [Batch Mode screenshot](assets/screenshots/panel-batch.png), the dash beside **Alpine Light** means two of its ten photos are selected. The check beside **Pacific Tides** means all five are selected. Together they make a batch of seven.

If you turn off Batch Mode with images selected, the prompt shows how many match your filters.

- **Download** starts a batch with the matching images, then turns Batch Mode off. Turn it back on to review unfinished or filtered selections. If all selected images are hidden, adjust your filters first.
- **Discard** clears the selection, including hidden images, and turns Batch Mode off. Downloads already in progress continue.
- **Cancel** or **Escape** keeps Batch Mode on and leaves the selection in place.

## Settings

Open **Settings** with the three horizontal lines beside **Close panel**. If an image is missing, choose **Rescan Page** at the top of the menu. Snap Scrape checks the current page again without reloading the tab. Your selection and scroll position stay in place on the same feed.

Turn on **Batch Mode** to enable **Select new images** and **Sequential download**.

| Setting                 | What changes when enabled                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Batch Mode**          | Lets you review your selection before clicking Download. When off, a click or drag starts downloading right away.           |
| **Select new images**   | Automatically selects images discovered later in this feed. Existing selections stay unchanged.                             |
| **Sequential download** | Waits for Chrome to finish each file before starting the next. A failure stops the batch. A skipped image lets it continue. |
| **Bottom up**           | Starts with the last selected image and works back to the first, including within each post.                                |
| **Ignore small images** | On by default. Skips images under 500 px wide or tall. If only a preview is available, it checks the full image later.      |
| **Ignore GIFs**         | On by default. Hides known GIFs from the gallery and skips files identified as GIFs during download.                        |
| **Folder per handle**   | Creates a subfolder for each author under Chrome’s Downloads directory. Generic pages use the page author or hostname.      |

**Select new images** applies to the current feed. If saved for new tabs, it starts after the first scan so the initial photos stay unselected. Each new click or drag uses your current filters and folder setting, even while earlier downloads are running.

Restarting Chrome clears saved settings. Zoom returns to 100%. **Sync settings**, **Scroll sync**, **Ignore small images** and **Ignore GIFs** start on. The other switches start off.

In the [Settings screenshot](assets/screenshots/panel-settings.png), **Ignore small images** is off so the 320 px sample photos appear in the gallery.

## Downloads and recovery

By default, the queue runs from top to bottom with up to **12 simultaneous downloads** shared across tabs. Files can finish out of order. With Batch Mode off, you can keep picking images while earlier downloads run.

### Duplicate downloads

Before a batch or multi-image drag starts, Snap Scrape checks the selection for **Saved** badges in the current gallery. It also compares known download links with active transfers and recent saves across all Snap Scrape tabs. If it finds a match, **Download again?** appears before the first file starts. Your answer applies only to the current click, drag or batch.

- **Download again** saves another copy of each duplicate. Snap Scrape rechecks the source page before starting the transfer.
- **Cancel** deselects the duplicate and keeps its existing badge. **Skip duplicates** deselects only the duplicates and lets new images download. **Escape** does the same as the skip or cancel button in this prompt.
- If you close the panel before answering, reopen it in the same tab to continue. Transfers already underway can finish while the prompt is open.

Some sites reveal the original download link only when an image is ready to download. Snap Scrape checks that link again at that point. It compares the full URL, including its query string. A new signed link to the same image can count as new. Only successful saves enter the session cache. Deleting a file leaves its fingerprint in the cache. Older entries can expire as the cache fills, and restarting Chrome clears it.

### Results and recovery

The top left of each thumbnail shows the **post date · file size** when available. The size refers to the original image, even when the gallery shows a smaller preview. If the image host doesn’t report a size, Chrome can supply it after saving. Smaller thumbnails stack the date and size. The smallest show only the size.

Download status appears at the top right of each thumbnail. Declining another copy leaves the previous badge in place.

- **✓ Saved** means Chrome confirmed the download. The thumbnail has a light fuchsia tint. On small thumbnails, the checkmark appears on its own. Find the file in Chrome’s downloads. [See all seven saved photos](assets/screenshots/panel-saved.png).
- An **orange triangle** marks a skipped image, such as a file below the size limit or a preview without an available original. Hover for the reason.
- A **red cross** and a red tint mark a failed download. A brief message appears in the gallery. Hover over the thumbnail for details or click **Retry** to download just the failed images again.

In the **Downloading** dialog, **Cancel**, **Escape** or **×** stops active and queued downloads for that tab. Cancelling a transfer in Chrome also stops its batch. Completed files stay on disk.

Keep the source tab and feed open. Reopening the panel on the same document restores the Batch Mode selection, results and batch progress. The gallery keeps its scroll position unless it’s following a synced X or Twitter feed. Reloading the page starts a new gallery. Closing the tab cancels its batch and clears its per-tab settings. If a large selection exceeds Chrome’s session storage limit, try smaller batches.

### Filenames

Files use local time in `Handle yyMMddHHmmssfff.ext`. For example, `Ridgeline 261216133003123.jpg` represents December 16, 2026 at 13:30:03.123. If files for the same handle would share a timestamp, Snap Scrape advances the next one by one millisecond. Parallel downloads use dispatch time and sequential downloads use response time.

On X and Twitter, each filename starts with the post author’s handle without the `@`, even on the Home timeline. **Folder per handle** uses the same handle. If the post exposes no handle, Snap Scrape uses `Images`.

## Site support

| Page                                       | How Snap Scrape finds images                                                                                                                                                        |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Patreon creator feeds and individual posts | Matches slides to files by post and image ID. Checks again for signed originals at download time and skips recognized resizes and preview-only images.                              |
| X and Twitter                              | Shows photos from profiles, Media grids, statuses, timelines and searches in one continuous grid. Finds extra photos behind a thumbnail and keeps them when you return to the grid. |
| Other HTTP and HTTPS pages                 | Uses the image the browser displays in each `<img>` element, with fallbacks for lazy loading. This can include icons and avatars. Links to larger files are ignored.                |

On X and Twitter, Chrome chooses a preview to match the thumbnail size and your display density. If a larger preview fails to load, Snap Scrape falls back to the page thumbnail. Resizing previews leaves download quality unchanged.

Remote images must use HTTPS, even on HTTP pages. For local galleries, HTTP also works on `localhost` and `127.0.0.1`. Snap Scrape skips invalid thumbnail links and keeps scanning the rest of the page.

On pages without dedicated support, the generic scanner skips recognized emoji images and sprite sheets, even with **Ignore small images** off. If a site loads a full image only in its viewer, open the image on the source page, then choose **Settings → Rescan Page** in Snap Scrape. Snap Scrape does not unlock restricted content. Use it only for images you have permission to save. Site layouts and account access can affect results.

## Permissions and local data

The [manifest](src/manifest.json) uses `activeTab` and `scripting` to scan a page when you open the extension, `sidePanel` for the gallery, `downloads` to save files, and `storage` for settings and queue state. HTTPS permissions for `patreon.com`, `x.com`, `twitter.com` and their `www` hosts let an open panel reconnect after navigation. On other sites, click the extension again if Chrome needs to grant access.

Snap Scrape uses Chrome’s in-memory session storage for settings, active queues, filename timestamps and fingerprints of recent download URLs. Downloads can resume when the worker wakes up in the same session. Finishing or cancelling a batch clears its queue.

Restarting Chrome or disabling, reloading or updating the extension clears its session storage. Downloaded files and Chrome’s own download history and cache can remain.

The extension version appears at the bottom of **Settings**. For diagnostics, open `chrome://extensions`, click **service worker** on the Snap Scrape card and check **Console** for `[Snap Scrape]` messages. They show how many links were available for each image, whether it was preview-only, its resolved dimensions or the reason it was skipped or failed. The messages omit image URLs and download IDs.

## Development

After [building from source](#install-from-source), install Chromium once with `npx playwright-core install chromium`. The browser tests and screenshot commands use it with a temporary profile.

```sh
npm test
npm run lint
npm run format:check
npm run test:browser
npm audit
```

The [unit tests](tests) cover image discovery, repeated scans, file sizes, selection, download ordering and worker recovery. The [Chromium test](tests/browser.test.mjs) exercises the native side panel with local pages that reproduce X, Patreon and generic galleries. It checks two-way scrolling behind the X photo viewer, drag selection, a 5,000-image gallery, concurrent tabs, duplicate confirmations, real file transfers, retries and cancellation. It also checks that Sync settings carries preferences to new tabs and that restarting Chromium clears them.

### Project layout

- The [content script](src/content.ts) chooses a [site adapter](src/adapters/index.ts) and watches the page. The [gallery](src/gallery.ts) tracks changed posts and their order so repeated scans can skip unnecessary panel updates. [File size checks](src/file-sizes.ts) share requests for the same original and keep up to 512 recent lookups per active gallery.
- The [panel](src/panel/index.ts) handles settings and download prompts. Its [grid](src/panel/grid.ts) renders rows around the viewport and handles selections.
- The [worker](src/worker/index.ts) connects Chrome’s download events to [per-tab queues](src/worker/queue.ts). The [shared pool](src/worker/pool.ts) limits concurrency and checks active transfers. The [session store](src/worker/store.ts) saves queue progress, timestamps and up to 64 URL fingerprints per SHA-256 first byte across 256 buckets.
- The [build script](scripts/build.mjs) reads the Chrome target and icon paths from [the manifest](src/manifest.json). It lists the files to package so leftover files in `dist/` stay out of the ZIP. Store graphics, social previews, artwork and favicons live under `assets`.
- Formatting and lint rules are adapted from [Snap Copy](https://github.com/ricardosaracino/snap-copy-web).

### Regenerate screenshots

Run both commands after changing the UI or version. Each builds the extension and opens a [local gallery](tests/fixtures/gallery.html) of [15 photos](tests/fixtures/photos/README.md). The [capture script](tests/screenshots.mjs) zooms out one step to 128 px to fit five columns and turns off **Ignore small images** in its temporary profile to include the 320 px photos. It checks the dates, file sizes and Settings version, saves seven photos, verifies the saved count and removes the temporary files. The photos and screenshots stay out of `dist/`.

| Command                     | Output                                                                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run screenshots`       | Four [side panel screenshots](assets/screenshots) for this guide.                                                                                                                                   |
| `npm run screenshots:store` | [Four 1280 × 800 listing screenshots](STORE.md#listing-screenshots) as PNGs in `assets/store/` and upload-ready JPEGs in `release/screenshots/`, plus two promotional graphics and the 128 px icon. |

The README screenshots capture the extension directly at 730 × 705 px, without Chrome’s title bar, pin button or window frame. Store screenshots include the source tab. On Windows, the store command uses a temporary desktop to include the browser toolbar. Append `-- --headless` to omit the toolbar as on other systems.

## Chrome Web Store release

Regenerate the [screenshots](#regenerate-screenshots) after a UI or version change. Run `npm run release` to lint, check formatting, run unit tests, validate the store images and test a fresh extraction of the ZIP in Chromium. Use `npm run package` for a local build without the test suite.

Both commands check that `src/manifest.json`, `package.json` and `package-lock.json` have the same version. For 0.2.3, they write `release/snap-scrape-chrome-extension-0.2.3.zip` and a standalone `release/privacy.html`. The [full changelog](CHANGES.md) and [Chrome Web Store notes](CHANGES_STORE.md) track the same version.

The [store submission guide](STORE.md) includes the description, artwork, permission justifications, data disclosures and reviewer instructions. Packaging is local. No script publishes the extension or the policy.

## Privacy

Snap Scrape builds the gallery on your device. It has no backend, advertising or analytics. Chrome contacts image hosts directly to load previews and check image sizes, even before you save a file. **Sync settings** shares preferences only within the current Chrome session. Restarting Chrome clears those defaults and the duplicate cache. Saved files remain on your device.

Read the [Snap Scrape privacy policy](PRIVACY.md) for details on [local storage](PRIVACY.md#what-stays-on-your-device) and [Limited Use](PRIVACY.md#limited-use). To read it offline, open **Settings** and click **Private by Design**.

## License

[MIT License](LICENSE.md) · Copyright © 2026 Ricardo Saracino

Open Sans is distributed under the SIL Open Font License 1.1. The extension includes both license notices.
