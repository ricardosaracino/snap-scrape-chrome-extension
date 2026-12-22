# Changelog

## Unreleased

### Improved

- Reuse headings and links for images in the same container during a page scan. Refresh still picks up changes to the page.
- Reduce repeated URL parsing, gallery scans and selection checks when loading photos, dragging across a post or starting downloads.
- Stop scanning X Media grid links once every requested post has been matched.

### Fixed

- Keep the gallery scan running when a photo has a malformed link to an original.
- Explain that a duplicate in a multi-image selection may still be downloading in another tab.
- Clear each active download badge once when Chrome cancels a transfer while the worker is recovering a queue.

### Technical Changes

- Share URL validation, duplicate checks and download lookup logic between scanning, filename handling and queue updates.
- Limit image resolution diagnostics to a candidate count and preview-only flag. The worker still receives the chosen URL for the download.
- Check both lockfile version fields against the package and manifest before packaging.
- Simplify the Windows screenshot helper now that only store screenshots need a browser window.
- Remove the unused SVG album generator and test that refreshed headings and reordered posts preserve image selections.

## [0.2.1] - Draft

### Improved

- The README now links directly to Snap Scrape on the Chrome Web Store above the instructions for installing from source.
- The toolbar, selections, download indicators, settings and privacy links now use fuchsia-400. Lighter hover colors and darker Scroll sync backgrounds come from the same palette.
- Updated the extension icons, favicons, store artwork and social previews to match the fuchsia-400 accent (`#ED6AFF`).
- The README now shows four clickable screenshots of drag selection, Batch Mode, saved photos and Settings. Each image shows just the extension, without Chrome’s title bar or pin button.

### Technical Changes

- ESLint now flags blank lines between consecutive JavaScript and TypeScript imports, including CommonJS declarations and imports in tests.
- Updated the project instructions to keep automated changes within this repository.
- The screenshot script captures all four README images directly from the extension at 730 × 705 px and checks their dimensions. Store captures still include the source tab and preserve the supplied 128 px icon.
- Fixed formatting issues in source files, configuration and documentation that blocked the automated release checks.

## [0.2.0] - 2026-12-20

### Added

- **Ignore GIFs** is on by default in both download modes. It hides recognized GIFs from the gallery and skips GIFs identified from the original link or Chrome’s response without stopping other downloads. Turn it off in Settings to include GIFs.
- Active downloads show a fuchsia spinner and **Downloading…** on the thumbnail. Small thumbnails show just the spinner. The indicator stays still when reduced motion is enabled.

### Improved

- The gallery fills the side panel. **Settings** and **Close panel** float beside **Refresh** and share its fuchsia styling. A right arrow inside a panel outline identifies **Close panel**.
- **Batch Mode** is the first switch in **Settings**. The extension version and **Private by design** link appear at the bottom of the menu.
- Selection and download counts float at the bottom left. **Retry** and **Download** share the lower right and move below the counts on narrow panels. The last row can scroll clear of the controls.
- Saved thumbnails now have a light fuchsia tint. The selection border still shows which images are selected for download.
- Before starting a batch or a multi-image drag, Snap Scrape checks the entire selection for saved images and known duplicate links. The shorter **Download again?** prompt appears before the first transfer and confirms that new images will be saved. The choice applies only to that selection.
- The current post name stays pinned beside the gallery controls after its heading scrolls out of view in either mode. The checkbox and whole-post selection remain available only in **Batch Mode**.
- Reduced the floating **Download** button from 172 × 44 px to 156 × 40 px so it covers less of the gallery.
- Unselected thumbnails share the same 1px translucent white border as the floating toolbars and **Download** button. Selected thumbnails keep their thicker fuchsia border.

### Fixed

- The progress bar stays pinned to the top of the gallery while images load or download, even as you scroll.
- Reopening **Settings** on a short panel brings **Batch Mode** back into view without changing the gallery’s scroll position.
- Downloading images stay selected during clicks, range selections, drags, whole-post changes and **Deselect All**. The lock follows active downloads across mode changes, panel refreshes and worker restarts. Failed, skipped and cancelled downloads unlock.
- **Deselect All** clears every selection except active downloads and preserves **Select new images**. When the setting is on, only newly discovered images are selected automatically.
- Snap Scrape now deselects each successfully saved image in both download modes, including after a retry. This also works if you switch modes, change the size filter, drag across thumbnails, refresh the gallery, or close the panel during a download. Saved badges and unrelated selections stay intact.
- Choosing **Cancel**, **Skip duplicates**, or **Escape** in the duplicate prompt deselects only the declined copies. Existing badges stay visible, and new downloads continue.
- Each click or drag uses its own image filters and **Folder per handle** setting, even while an earlier download is running.
- Overlapping selections keep separate duplicate prompts. A drag that includes an active download and one saved image still asks before saving another copy.
- Fixed a timeout when the Chrome Web Store screenshot script switched from the final gallery screenshot to rendering the extension icon.

### Removed

- Removed the panel header, footer and **Full screen** toggle. Each tab still remembers its zoom and scroll sync settings.

### Technical Changes

- Save the initial queue and its pending duplicate decision together so a worker restart cannot bypass the prompt.
- Check GIFs when Chrome first reports the file type, including before filename assignment and during recovery.
- Add regression tests for duplicate prompts, queue recovery, filter changes, active and saved selections, pinned headings, download progress and the floating controls on narrow panels.
- Refresh the guide and Chrome Web Store screenshots for the full-height gallery and updated Settings menu.
- Restore consistent formatting across source files and configuration files using the existing release checks.

## [0.1.0] - Draft

Snap Scrape’s first release requires Chrome 141 or later.

### Added

- Browse images from the current tab in Chrome’s side panel. Snap Scrape groups images by post where available and shows X and Twitter photos in a continuous grid.
- Click a thumbnail to download it, drag across several images, or use **Batch Mode** to review a selection before saving. Shift-click selects a range across posts.
- Select or clear a whole post from its heading in **Batch Mode**. Once the heading scrolls completely out of view, its title and checkbox float over the photos without shifting the gallery. A dash indicates a partial selection.
- On supported X and Twitter feeds, turn on **Scroll sync** to scroll the gallery and feed together. Use **Open on X** to view a photo and return to your place without downloading it.
- Choose between parallel and sequential downloads, reverse the download order, filter out small images, or save files in separate folders by author.
- Choose whether to skip duplicates or save another copy. Snap Scrape checks all tabs for matching links in active downloads and recent saves during the current Chrome session.
- Track saved, skipped, and failed images on their thumbnails. Cancel a batch, retry just the failed files, or reopen the panel on the same page to check progress.

### Improved

- Resize thumbnails with **Ctrl + scroll**, reset to 100% with **Ctrl + 0**, and use **Shift + scroll** to move across wide images. **Full screen** hides the header and footer.
- Each tab remembers its zoom, full-screen view, and scroll sync settings. New panels start with the most recent choices until Chrome restarts.
- **Select All** and **Deselect All** now use icons beside the zoom controls. Thin white outlines help both floating toolbars and the **Download** button stand out over photos.
- Snap Scrape checks for an available original on Patreon just before saving. On X, previews adapt to thumbnail size and display density without changing download quality.
- Filenames include a unique timestamp for each author or site. On X and Twitter, filenames and optional folders use each post’s author, even on a mixed timeline.

### Fixed

- Drag selection accounts for horizontal scrolling when thumbnails are wider than the panel.
- Post titles use the space available beside the toolbar and shorten only when needed to keep a gap between the controls. Hover over a shortened title to read it in full.

### Technical Changes

- Render only gallery rows near the viewport. Each photo row references its post so the floating checkbox works even after the gallery removes the original heading from the DOM.
- Keep download queues separate by tab, share up to 12 simultaneous transfers, and reconcile active downloads when the background worker restarts.
- Store recent download URL fingerprints in Chrome’s session storage for duplicate detection across tabs.
- Cover gallery scrolling, post selection, narrow layouts, 5,000-image galleries, and download recovery in Chromium tests.
- Build a reproducible extension ZIP with `fflate` 0.8.4, verify its contents, and generate a standalone privacy policy. The release workflow tests a fresh extraction in Chromium.
