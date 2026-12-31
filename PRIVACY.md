# Snap Scrape Privacy Policy

Last updated 2026-12-31

Snap Scrape helps you find and save images from a tab you choose. Clicking its toolbar action starts a scan in that tab. The extension runs on your device and has no backend, advertising or analytics. It does not send the developer your browsing activity, image links or files.

## What the extension reads

Snap Scrape reads the page address, headings, author names or handles, post identifiers, image links and image dimensions to group previews, find available images and name downloads. On supported sites it also checks image details the page has already loaded, including photos grouped in a single post. This can include content visible only when you are signed in.

As you scroll the source page, Snap Scrape updates the gallery. Choose Settings → Rescan Page to scan the current page again. On supported sites, an open panel can reconnect when you navigate in the same tab.

On X and Twitter, Snap Scrape remembers post positions in page memory to help find photos again. Scroll sync starts on for supported feeds. Click the up and down arrows to turn it off. When Scroll sync is on, the gallery follows the feed as you scroll. Scrolling the gallery, hovering over a thumbnail or focusing it with the keyboard can then scroll the feed to the matching post. Scrolling can cause the site to load more posts.

Snap Scrape reads available post dates and the Like status of X posts for the gallery. It keeps these details in page memory and never changes your likes.

When you choose Open on X, Snap Scrape clicks the photo link in the current tab and may use the viewer’s arrows to reach that photo. It keeps a reference to the feed’s navigation entry in page memory so you can return to it. X can receive requests for the photos you open.

Snap Scrape checks Chrome’s download events and records to name files, track progress and recover interrupted work. It matches transfers to its own queues and does not build a history of other downloads.

## Who receives requests

Chrome requests images directly from the sites and media hosts linked by the page. Loading previews and checking image sizes can make requests before you download anything. Those hosts receive your IP address and the requested URL, which may contain a signed access token. Chrome may include cookies for the host. Snap Scrape uses HTTPS for remote image requests and permits HTTP for images on the local machine.

## What stays on your device

Snap Scrape keeps its settings and download state in memory for the current browser session. Restarting Chrome or disabling, reloading or updating the extension clears its session storage. Snap Scrape does not write settings to disk or sync them between devices.

Each tab has its own gallery, selections, scroll position and download results. Closing the tab clears its settings. Reloading the source page starts a new gallery.

Sync settings starts on each time you start Chrome. Changing a preference in any tab updates the default for new panels, including zoom and Scroll sync. Open tabs keep their own settings. Click the circular arrows to clear the shared defaults and turn sync off until you turn it back on or restart Chrome. Images, selections and queues stay in their original tabs.

To warn about duplicate downloads across tabs, Snap Scrape compares the full image URL, including its query string, with active transfers and recent successful downloads. It keeps up to 16,384 SHA-256 fingerprints of successfully saved URLs in session memory. The gallery checks the same fingerprints to restore Saved badges after a page reload or rescan. The duplicate cache contains no image links or files. Older fingerprints can drop out as you download more images. Deleting a file does not clear its fingerprint.

Snap Scrape uses image links in memory to check for duplicates and start downloads. To resume an active batch when its background worker wakes up, it checks Chrome’s download records. The temporary queue can include post and image identifiers, URL fingerprints, filenames, download IDs, progress, errors and your choice about duplicates. Snap Scrape clears the queue when the batch finishes or is cancelled. It keeps the latest filename timestamp for each author or site until the session ends to avoid reusing a name.

Local diagnostics report image counts, dimensions, outcomes and errors. Snap Scrape leaves image addresses out of its console messages.

## Limited use

Snap Scrape follows the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use), including its Limited Use requirements, when using and transferring data from Chrome APIs. The extension uses data only to show images from the page and save your selections. It does not sell data, use it for advertising or credit decisions, or give the developer access to read your page content.

## Your controls

With Batch Mode off, selecting a thumbnail starts a download. When you drag across thumbnails, downloads start when you release the mouse. Press Escape during a drag to cancel it. Turn on Batch Mode to review your selection before clicking Download.

If you turn off Batch Mode with images selected, Download saves the images that match your filters. Discard clears the selection, including hidden images. Cancel keeps Batch Mode on. Discarding a selection leaves downloads already in progress running.

If an image is already downloading or matches a recent download, you can skip duplicates or choose Download again. The choice applies only to the current selection. If you close the panel before choosing, reopen it in the same tab to answer.

Closing the panel can leave the scan and downloads running in the source tab. Use Cancel in the download dialog to stop a batch. Closing the source tab stops its scan and cancels its remaining transfers. Files already saved stay on your device.

Restart Chrome to reset all settings. Downloaded files and Chrome’s own records, including download history and browser cache, can remain after a restart. You can delete the files on your device and clear browsing data in Chrome.

## Contact

Report a privacy concern through the [Snap Scrape repository](https://github.com/ricardosaracino/snap-scrape-chrome-extension). Please avoid including private information in public reports.
