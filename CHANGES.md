# Changelog

## Unreleased

## [0.2.3] - Draft

### Added

- Show the post date and original file size together at the top left of each thumbnail when available. Reuse image metadata or check headers for nearby thumbnails, then use Chrome’s final size after a save. Read post dates from the page or from X post IDs when a timestamp is missing.
- Mark liked X and Twitter posts with a pink heart at the bottom left of each photo. Give the heart a black outline and the same shadow as the other thumbnail icons. Hover or focus to reveal **Open on X** at the bottom right. The arrow matches the heart’s size, and opening a photo leaves likes unchanged.

### Improved

- Skip unchanged posts during repeated page scans. Keep existing selections, download results and file measurements while updating changed photos, dates, Like status and post order.
- Read each X grid tile’s position once per sort. Refresh the positions on the next scan so the gallery follows layout changes.
- Share file size lookups for the same original and bound the cache to 512 recent URLs per active gallery. Retain measured sizes on their thumbnails and cancel pending checks when the last panel disconnects.
- Show download status at the top right. Match **Saved** and **Downloading** to the outlined white date and size text. Increase the text size and corner spacing as thumbnails grow. Keep compact overlays for small thumbnails.
- Enlarge the gallery toolbar buttons and icons while keeping the toolbar height unchanged. Limit thumbnail icons to the size of the Settings icon as you zoom in.
- Hide the selected and saved counts in the gallery while keeping them available to screen readers. Show the failure count alongside **Retry** only when downloads fail.
- Tint failed thumbnails red. Show a brief notice when a download fails and group batch failures into one notice after the progress dialog closes.
- Restore the arrow icons beside **Retry** and **Download** in the gallery and give both buttons the same fuchsia style.

### Fixed

- Keep **Scroll sync** available while **Open on X** displays a photo. Scroll the gallery or the underlying X feed to move the other without changing photos. Keep the gallery in place when opening and closing the viewer, including when Chrome restores the previous page position.
- Hide undersized originals in the gallery when **Ignore small images** is on. Use original photo dimensions from X and Twitter posts, including individual carousel slides, and check files with unknown dimensions when downloading. Keep small previews of larger originals visible and remember confirmed sizes across rescans.
- Restore photos from swipeable X and Twitter posts in feeds, profiles and individual posts. Keep the correct photo order and let **Open on X** reach each slide. When X reuses a feed post on its own page, show its photos without carrying over unrelated posts.
- Find additional photos for each post in the X and Twitter Photos grid using post data the page has already loaded. Match each cover, fill gaps after partial viewer visits and expand new rows as you scroll without opening posts.
- Stop old page scans after reloading the extension so navigating back and forth no longer triggers requests from a disconnected extension.
- Restore the **Saved** badge and tint after a page reload or rescan when an image’s original link matches a completed download in the current Chrome session. Check additional photos as they appear without fetching originals or changing selections.
- Keep pending size and saved-status checks valid across identical rescans. Clear the previous size and candidate links when the original changes or disappears.
- Skip inline emoji images and sprite sheets such as X’s Twemoji sprite during generic page scans, even when the image is large enough to pass the size filter.

### Removed

- Remove unused color variables and redundant copies of post links from the X, Patreon and generic page adapters.

### Security

- Update the development dependency lockfile for `minimatch`, `@isaacs/nonrecursive-glob-match` and `brace-expansion` to resolve two moderate npm audit findings.

### Technical Changes

- Use the same ordering logic for new download batches and images added to a running queue. Skip busy images while retaining contiguous queue positions.
- Share native panel activation and pointer controls across Chromium tests and screenshot capture. Check sample dates, sizes, extension version and completed downloads before saving the screenshots.
- Expand tests for repeated 5,000-image scans, changed originals, file size caching, X grid ordering and viewer scroll sync.
- Refresh the README and Chrome Web Store screenshots, release checklist and reviewer instructions. Apply the existing formatter to the build configuration, scripts and source files.
- Clarify Git permissions and track each handoff in the [status index](handoffs/README.md).
- Align README navigation and privacy formatting. Add [agent instructions](AGENTS.md#start-here) for site adapters, selection and download checks.

## [0.2.2] - Draft

### Added

- Enable **Sync settings** by default each time Chrome starts. Changes to zoom, Scroll sync and other preferences apply to new tabs. Turning sync off clears the shared defaults and leaves existing panels unchanged. Turning it back on copies the current tab’s settings.

### Improved

- Offer **Download**, **Discard** and **Cancel** when turning off Batch Mode. Show how many selected images match the filters. Download checks duplicates and keeps unfinished or hidden selections available for the next batch. Discard clears all selections except active downloads. Cancel and Escape keep Batch Mode on.
- Widen confirmation and download progress dialogs to 480px where space allows. Place **Cancel** on the left, **Discard** in the middle and **Download** on the right when leaving Batch Mode. Keep **Download** first in the tab order and let **Cancel** wrap below the other actions in narrow panels.
- Turn on Scroll sync by default on supported X and Twitter pages. A saved choice to turn it off still applies.
- Move **Refresh** from the toolbar to a full-width fuchsia **Rescan Page** button below the Settings heading. Close the menu when a scan starts and keep the selection and scroll position on the same feed.
- Use **Private by Design** for the privacy link in Settings and its screen reader label.
- Space out the toolbar controls, replace the dots with a three-line Settings icon and center the × in the Close panel icon. Use paired circular arrows for **Sync settings**. Both toolbar toggles use a dark fuchsia highlight when on and a gray slashed icon when off.
- Keep the first and last rows clear of the controls, add shadows at the gallery edges and show a fuchsia scrollbar thumb on a transparent track without arrows.
- Show unselected photos at full brightness.
- Use 15px semibold text for all buttons. Give **Download** and **Discard** the same fuchsia fill and use the **Skip duplicates** outline for secondary actions. Remove the icons from the gallery’s **Download** and **Retry** buttons.
- Reuse headings and links for images in the same container during a page scan. Rescanning still picks up changes to the page.
- Reduce repeated URL parsing when matching Patreon originals and skip duplicate candidates before checking for resized previews.
- Check only the images in the drag box for additions and toggles. Apply changes together before refreshing the gallery counts.
- Release references to posts that leave the page while preserving their gallery order and selections. Avoid copying groups for the continuous X grid.
- Stop scanning X Media grid links once every requested post has been matched.

### Fixed

- Keep X and Twitter feeds in place when closing, reopening or resizing the panel. With Scroll sync on, the gallery follows the current post even if you scrolled while the panel was closed.
- Keep the gallery scan running when a photo has a malformed link to an original.
- Explain that a duplicate in a multi-image selection may still be downloading in another tab.
- Clear each active download badge once when Chrome cancels a transfer while the worker is recovering a queue.

### Technical Changes

- Use the bundled variable Open Sans font in the side panel and offline privacy page, with system font fallbacks.
- Check toolbar layout, gallery spacing, font loading, button styles, dialog layout and saved settings across tabs and browser restarts in Chromium.
- Share image keys between page scans and the gallery. Validate selections and collect known duplicates in one pass. Keep page elements and post links out of gallery messages.
- Share URL validation and active download lookups. Use the same ordered selection ranges to find download settings and duplicate decisions for each click or drag.
- Save each sequential filename and its timestamp in a single session storage write, using the same recovery logic as parallel downloads. Test that cancellation during the write prevents dispatch.
- Limit image resolution diagnostics to a candidate count and preview-only flag. The worker still receives the chosen URL for the download.
- Read the Chrome target and icon paths from the manifest. Package only the current build outputs, validate toolbar and extension icons, and check both lockfile versions against the package and manifest.
- Update the README and privacy policy to explain session defaults, download recovery and the choices when leaving Batch Mode. Refresh the panel and store screenshots for 0.2.2 and wait for all five sample columns before capture.
- Remove unused toolbar classes, share text colors across the panel and privacy page, and standardize formatting in source files, scripts and configuration.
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
