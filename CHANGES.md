# Changelog

## Unreleased

### Added

- Active downloads show a fuchsia spinner and **Downloading…** on the thumbnail. Small thumbnails show just the spinner. The indicator stays still when reduced motion is enabled.

### Fixed

- Downloading images stay selected during clicks, range selections, drags, whole-post changes and **Deselect All**. Other thumbnails remain available. The lock follows active downloads across mode changes, panel refreshes and worker restarts.
- Successful saves still deselect automatically. Failed, skipped and cancelled downloads unlock, and declining another copy keeps the original **Saved** badge.

## [0.2.0] - Draft

### Added

- **Ignore GIFs** is on by default in both download modes. It hides recognized GIFs from the gallery and skips GIFs identified from the original link or Chrome’s response without stopping other downloads. Turn it off in Settings to include GIFs.

### Improved

- Saved thumbnails now have a light fuchsia tint. The selection border still shows which images are selected for download.
- Before starting a batch or a multi-image drag, Snap Scrape checks the entire selection for saved images and known duplicate links. The shorter **Download again?** prompt appears before the first transfer and confirms that new images will be saved. The choice applies only to that selection.
- The current post name stays pinned beside the gallery controls after its heading scrolls out of view in either mode. The checkbox and whole-post selection remain available only in **Batch Mode**.
- Reduced the floating **Download** button from 172 × 44 px to 156 × 40 px so it covers less of the gallery.
- Unselected thumbnails share the same 1px translucent white border as the floating toolbars and **Download** button. Selected thumbnails keep their thicker fuchsia border.

### Fixed

- The progress bar stays pinned to the top of the gallery in **Full screen** while images load or download. It stays in place as you scroll and leaves the gallery at full height.
- **Deselect All** now clears the current selection and preserves **Select new images**. When the setting is on, only newly discovered images are selected automatically.
- Snap Scrape now deselects each successfully saved image in both download modes, including after a retry. This also works if you switch modes, change the size filter, drag across thumbnails, refresh the gallery, or close the panel during a download. Saved badges and unrelated selections stay intact.
- Choosing **Cancel**, **Skip duplicates**, or **Escape** in the duplicate prompt deselects only the declined copies. Existing badges stay visible, and new downloads continue.
- Each click or drag uses its own image filters and **Folder per handle** setting, even while an earlier download is running.
- Overlapping selections keep separate duplicate prompts. A drag that includes an active download and one saved image still asks before saving another copy.
- Fixed a timeout when the Chrome Web Store screenshot script switched from the final gallery screenshot to rendering the extension icon.

### Technical Changes

- Save the initial queue and its pending duplicate decision together so a worker restart cannot bypass the prompt.
- Check GIFs when Chrome first reports the file type, including before filename assignment and during recovery.
- Add regression tests for duplicate prompts, queue recovery, filter changes, saved selections, pinned headings and full-screen progress.
- Refresh the guide and store screenshots for version 0.2.0 and resolve existing formatting issues without changing project rules.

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
