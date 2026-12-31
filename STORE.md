# Snap Scrape for the Chrome Web Store

## Release files

After installing the [development prerequisites](README.md#development), run the following commands from the project root to refresh the guide, listing images and local release in order.

```sh
npm run screenshots
npm run screenshots:store
npm run release
```

The release command checks lint and formatting, runs unit tests, validates the listing images and ZIP contents, then tests a fresh extraction in Chromium. It prints the ZIP’s SHA-256 checksum. Nothing is uploaded. Use `npm run package` to rebuild the local files without the test suite. Both commands check the manifest, package and lockfile versions before writing the ZIP.

| Dashboard field             | Value                                                                                                                             |
|-----------------------------|-----------------------------------------------------------------------------------------------------------------------------------|
| Package                     | `release/snap-scrape-chrome-extension-0.2.3.zip`                                                                                  |
| Name                        | Snap Scrape                                                                                                                       |
| Language                    | English                                                                                                                           |
| Suggested category          | [Productivity → Tools](https://chromewebstore.google.com/category/extensions/productivity/tools)                                  |
| Pricing                     | Free                                                                                                                              |
| Store icon                  | [128 × 128 PNG](assets/store/icon-128.png)                                                                                        |
| Screenshots in order        | [Four 1280 × 800 JPEGs](#listing-screenshots)                                                                                     |
| Optional promotional images | [Small](assets/store/small-440x280.png) and [marquee](assets/store/marquee-1400x560.png)                                          |
| Privacy policy              | Publish `release/privacy.html` on an HTTPS site you control and enter its public URL. The file includes its own styles and icons. |

The store reads the short description from [manifest.json](src/manifest.json). Keep the [version notes](CHANGES_STORE.md) separate from the listing description. Upload the [listing images](https://developer.chrome.com/docs/webstore/images) separately. The screenshots and promotional images use [photos from Unsplash](tests/fixtures/photos/README.md).

## Listing screenshots

Run `npm run screenshots:store` and upload the four **1280 × 800 JPEGs** from `release/screenshots/` in numerical order. The images in `assets/screenshots/` are sized for the README. The icon and promotional tiles have separate fields in the dashboard.

The numbered PNGs in `assets/store/` are 24-bit RGB originals without transparency. The first shows a drag in progress in the [local photo albums](tests/fixtures/photos/README.md). The next three follow a seven-photo selection from review through completion.

| 1. Drag to select                                                                                                                   | 2. Review a batch                                                                                                                                                                       |
|-------------------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| [![Eight Alpine Light photos are inside the drag box with Batch Mode off.](assets/store/01-select.png)](assets/store/01-select.png) | [![Batch Mode shows two Alpine Light photos and all five Pacific Tides photos selected. Download is ready at the lower right.](assets/store/02-review.png)](assets/store/02-review.png) |
| **3. Choose download settings**                                                                                                     | **4. Check saved files**                                                                                                                                                                |
| [![Sequential download and Folder per handle are enabled.](assets/store/03-settings.png)](assets/store/03-settings.png)             | [![Seven thumbnails show a fuchsia tint and a white checkmark at the top right.](assets/store/04-saved.png)](assets/store/04-saved.png)                                                 |

## Detailed description

Open Snap Scrape from the Chrome toolbar to see images from the current tab in a side panel. Click a thumbnail to save it right away. Drag across several images to highlight them, then release to download them together. Press Escape to cancel a drag.

Snap Scrape checks for matching download links across tabs. If an image is already downloading or you saved it recently in this Chrome session, choose Download again or skip the duplicates and keep the new images. Your choice applies to one selection.

Prefer to review first? Open Settings and turn on Batch Mode. Pick individual photos or use Select All and Deselect All. On X and Twitter, photos fill one continuous grid. On pages with post headings, click a heading to select the whole post. Review the highlighted images, then click Download. Images discovered later wait for the next batch.

On supported X and Twitter feeds, click the paired arrows to turn Scroll sync on or off. When enabled, scroll the feed or the gallery and the other follows. Pause over a thumbnail or focus it with Tab to bring its post into view. Keep scrolling down at the end of the gallery to load more photos.

Check the post date and file size on each thumbnail when available. A heart at the bottom left marks posts you have liked on X. Hover over a thumbnail or focus it with Tab to reveal Open on X at the bottom right. This works with or without Scroll sync. Click the arrow to view the photo without downloading it. Click another thumbnail’s arrow to switch photos, or click × on the active thumbnail to return to the feed.

On other pages, scroll the source page to find more images. Choose Rescan Page in Settings to check again while keeping your place. Each tab has its own gallery and selection. With Sync settings on, new tabs use your latest zoom, filters and download preferences until you restart Chrome. Existing tabs keep their own views.

Resize thumbnails with the minus and plus buttons, or hold Ctrl and scroll over the gallery. Scroll up to zoom in or down to zoom out. Press Ctrl + 0 in the panel to reset to 100%. If a thumbnail is wider than the panel, hold Shift and scroll to move left or right.

The gallery fills the panel. Use the three horizontal lines at the top right to open Settings and the button beside them to close the panel. Screen readers announce the selected and saved counts.

Snap Scrape skips GIFs and images under 500 pixels wide or tall by default. Open Settings to include them, start from the bottom, or create a folder for each author. In Batch Mode you can also select new images automatically and download one file at a time. A white checkmark and a light tint confirm each download. Skipping another copy keeps that badge. Orange triangles mark size or availability issues. A red tint and a brief message flag failures. Retry shows how many files failed and downloads only those images.

Snap Scrape reads the page address, headings, author names and image links to build the gallery and name files. Previews and size checks contact image hosts directly, even before you save a file. Snap Scrape has no server, ads or analytics.

Keep the source tab open until downloads finish. Scanning and transfers can continue after you close the panel. Closing the tab stops its scan and cancels its remaining transfers. Settings, active queues and fingerprints of recent download URLs stay in memory for the current browser session. Downloaded files and Chrome’s own history can remain after a restart.

Use Snap Scrape only for images you own or have permission to save. It works with available images on regular web pages and supports additional post layouts on Patreon and X. Site access, image formats and page layouts affect results. Remote images need HTTPS. Snap Scrape does not unlock restricted content.

## Single purpose

Help users preview, select and download images available on a page they open in Chrome.

## Permission justifications

| Permission       | Text for the reviewer                                                                                                                                                                                                                                        |
|------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `activeTab`      | The toolbar action grants temporary access to the chosen tab so the extension can read its address and scan its page for images.                                                                                                                             |
| `scripting`      | Inject the bundled gallery scanner into the chosen document. On supported post pages, packaged functions also read image metadata already loaded by the site to match images to posts.                                                                       |
| `sidePanel`      | Display the gallery, selection controls, settings and download progress beside the source page, separately for each tab.                                                                                                                                     |
| `downloads`      | Save selected files, set filenames and folders, track completion, cancel transfers and reconcile this extension’s active downloads when the worker wakes up.                                                                                                 |
| `storage`        | Keep settings, active queues, filename timestamps and URL fingerprints for duplicate detection in Chrome’s session memory across worker suspension. Remove legacy preferences and queues from previous versions.                                             |
| Host permissions | An open panel reconnects after navigation on the HTTPS sites patreon.com, x.com and twitter.com, including their www hosts. This lets it refresh post groups and resolve available image links in the same tab. Other sites use the temporary toolbar grant. |

**Remote code** — Select **No**. The ZIP contains all executable code. External requests load image data. The page helpers run packaged functions and read data the site has already rendered.

## Privacy practices

Review the [dashboard fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) against [PRIVACY.md](PRIVACY.md). [Google requires disclosures for local processing too](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq). The following describes the data flows for the current build.

| Data type                           | Scope to disclose                                                                                                                                                                          |
|-------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Website content                     | Page headings, image metadata, post dates and identifiers, images and previews.                                                                                                            |
| Web history                         | The source tab’s current page URL and associated media URLs. The extension does not request Chrome’s browsing history.                                                                     |
| Personally identifiable information | Author names and handles used for grouping and filenames.                                                                                                                                  |
| User activity                       | Gallery selections, scroll positions and download results. On X, the panel reads Like status and tracks the active photo and feed. Hover and focus guide scrolling when Scroll sync is on. |
| Authentication information          | Some site-provided image URLs contain signed access tokens. The extension uses those links to request the corresponding files. It does not read passwords or the browser cookie store.     |
| Location                            | Image requests expose the user’s IP address to the image host. The extension does not query geolocation or infer a location.                                                               |

Review the current checkbox definitions and certify the declarations as the publisher. Snap Scrape uses data only for its stated purpose, never for sale, ad targeting or credit decisions. The [Limited Use statement](PRIVACY.md#limited-use) is included in both copies of the policy.

## Reviewer instructions

No Snap Scrape account, payment or credentials are needed. Use a normal web page with several HTTPS images you have permission to save. Choose images at least 500 pixels wide and tall, or turn off **Ignore small images** in Settings.

1. Open **Snap Scrape** from the toolbar. Leave **Batch Mode** off. Click one thumbnail and wait for the **✓ Saved** badge. Small thumbnails show just the checkmark.
2. Widen the panel. Hold **Ctrl** and scroll over the grid, down to zoom out and up to zoom in. Once a thumbnail fills the width, narrow the panel and use **Shift + scroll** to move left or right. Press **Ctrl + 0** in the panel to reset to 100%. Choose **Settings → Rescan Page** and check that the menu closes and the gallery keeps your place.
3. Open **Settings** with the three horizontal lines at the top right, turn on **Batch Mode** and close Settings. Select two more images. Pink outlines mark both images, and the files wait for you to click **Download**.
4. Open **Settings** again. Enable **Sequential download** and **Folder per handle**, then close Settings. Click **Download** at the lower right. Check the **✓ Saved** badges and the author folder in Chrome’s downloads. Each filename includes a 15-digit local timestamp (`yyMMddHHmmssfff`).
5. Check that the pink outlines disappear. Select those two images again and click **Download**. In **Download again?**, choose **Skip duplicates**. The images should deselect and keep their saved badges, with no new files in Chrome’s downloads. If the site rotates signed URLs, use a page with stable image links for this check.
6. Close and reopen the panel in the same tab. The saved badges should still be there with no selected outlines. Choose **Settings → Rescan Page** and verify that images with the same download links keep their checkmarks and tint. Click **Private by Design** in Settings to read the offline privacy policy.
7. Check that **Sync settings** is on by default and change the zoom. Open Snap Scrape in another tab and check that Batch Mode, download settings and zoom carry over. Click the highlighted circular arrows to turn sync off and verify that a new panel starts with the original defaults while the first two tabs keep their choices.
8. Restart Chrome and open Snap Scrape again. **Sync settings**, **Ignore small images**, **Ignore GIFs** and **Scroll sync** should be on. Batch Mode and the other settings should be off.

To check the optional X controls, open a timeline or Media grid in a new tab.

1. With **Scroll sync** on, scroll the feed and check that the gallery follows. Scroll the panel to move the feed, then pause over a thumbnail to reveal its post.
2. Hover over a liked photo. The arrow should appear at the bottom right while the heart stays at the bottom left. Click **Open on X** (↗), then **×** without scrolling. Check that the gallery stays in place.
3. Open a photo again. Scroll the panel and close the photo. The feed behind the viewer should have followed the gallery. Check that the selection and Like status are unchanged and that no download started.
4. Click the paired arrows to turn off **Scroll sync**. Verify that the panel and feed scroll independently. Open photos from two different posts in turn. The second photo should replace the first.

## Before submitting

- Confirm the [publisher contact email](https://developer.chrome.com/docs/webstore/set-up-account) is verified and [2-Step Verification](https://developer.chrome.com/docs/webstore/program-policies/two-step-verification) is enabled.
- Check that the public policy URL opens while signed out, is linked from the project homepage, and has a working contact method. The bundled policy and a local file path cannot serve as the dashboard URL.
- Confirm the listing language, content rating, distribution regions and visibility. The build uses no payment flow. Do not list a support page that is still empty.
- Upload only the ZIP in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole). Review the declarations and distribution choices before [submitting for review](https://developer.chrome.com/docs/webstore/publish).
- For a later upload, increase the [manifest version number](https://developer.chrome.com/docs/webstore/prepare) and match it in `package.json` and `package-lock.json`. [Regenerate both sets of screenshots](README.md#regenerate-screenshots) when the interface or extension version changes.
