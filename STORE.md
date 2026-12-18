# Snap Scrape for the Chrome Web Store

## Release files

Run `npm run release` after installing the [development prerequisites](README.md#development). This builds a local ZIP, verifies its contents and tests a fresh extraction in Chromium. Nothing is uploaded. Use `npm run package` to rebuild the local files without the browser suite.

| Dashboard field             | Value                                                                                                                             |
|-----------------------------|-----------------------------------------------------------------------------------------------------------------------------------|
| Package                     | `release/snap-scrape-chrome-extension-0.1.0.zip` for the initial release                                                          |
| Name                        | Snap Scrape                                                                                                                       |
| Language                    | English                                                                                                                           |
| Suggested category          | [Productivity → Tools](https://chromewebstore.google.com/category/extensions/productivity/tools)                                  |
| Pricing                     | Free                                                                                                                              |
| Store icon                  | [128 × 128 PNG](assets/store/icon-128.png)                                                                                        |
| Screenshots in order        | [Four 1280 × 800 PNGs](#listing-screenshots)                                                                                      |
| Optional promotional images | [Small](assets/store/small-440x280.png) and [marquee](assets/store/marquee-1400x560.png)                                          |
| Privacy policy              | Publish `release/privacy.html` on an HTTPS site you control and enter its public URL. The file includes its own styles and icons. |

The store reads the short description from [manifest.json](src/manifest.json). Upload the [listing images](https://developer.chrome.com/docs/webstore/images) separately. The screenshots and promotional images use [photos from Unsplash](tests/fixtures/photos/README.md).

## Listing screenshots

Run `npm run screenshots:store` to capture the current build with the [local photo albums](tests/fixtures/photos/README.md). The first screenshot shows a drag in progress. The next three follow a separate seven-photo selection from review through completion. Upload the four PNGs in numerical order.

| 1. Drag to select                                                                                                                   | 2. Review a batch                                                                                                                                                                       |
|-------------------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| [![Eight Alpine Light photos are inside the drag box with Batch Mode off.](assets/store/01-select.png)](assets/store/01-select.png) | [![Batch Mode shows two Alpine Light photos and all five Pacific Tides photos selected. Download is ready at the lower right.](assets/store/02-review.png)](assets/store/02-review.png) |
| **3. Choose download settings**                                                                                                     | **4. Check saved files**                                                                                                                                                                |
| [![Sequential download and Folder per handle are enabled.](assets/store/03-settings.png)](assets/store/03-settings.png)             | [![Green checks confirm that Chrome saved all seven selected photos.](assets/store/04-saved.png)](assets/store/04-saved.png)                                                            |

## Detailed description

Open Snap Scrape from the Chrome toolbar to see images from the current tab in a side panel. Click a thumbnail to save it right away. Drag across several images to preview the count, then release to download them together. Press Escape to cancel a drag.

Prefer to review first? Turn on Batch Mode. Pick individual photos or use Select All and Deselect All. On X and Twitter, photos fill one continuous grid. On pages with post headings, click a heading to select the whole post. Check the selected count, then click Download. Images discovered later wait for the next batch.

Scroll down near the end of the gallery to load more photos from an X or Twitter feed. On other pages, scroll the source page to find more images. Refresh rescans the page while keeping your place. Each tab has its own gallery and selection.

Resize thumbnails with the minus and plus buttons, or hold Ctrl and scroll over the gallery. Scroll up to zoom in or down to zoom out. Press Ctrl + 0 in the panel to reset to 100%. If a thumbnail is wider than the panel, hold Shift and scroll to move left or right.

Click Full screen beside the plus button to hide the panel header and footer. Click it again to bring them back.

Open Settings to start from the bottom, skip images under 300 pixels wide or tall, or create a folder for each author. In Batch Mode you can also select new images automatically and download one file at a time. Green checks mark saved files, orange triangles mark skips, and red crosses mark failures. Retry downloads only the failed images.

Snap Scrape reads the page address, headings, author names and image links to build the gallery and name files. Previews and size checks contact image hosts directly, even before you save a file. Snap Scrape has no server, ads or analytics.

Keep the source tab open until downloads finish. Scanning and transfers can continue after you close the panel. Closing the tab stops its scan and cancels its remaining transfers. Settings and active queues stay in memory for the current browser session. Downloaded files and Chrome’s own history can remain after a restart.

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
| `storage`        | Keep settings, active queues and filename timestamps in Chrome’s session memory across worker suspension. Remove legacy preferences and queues from previous versions.                                                                                       |
| Host permissions | An open panel reconnects after navigation on the HTTPS sites patreon.com, x.com and twitter.com, including their www hosts. This lets it refresh post groups and resolve available image links in the same tab. Other sites use the temporary toolbar grant. |

**Remote code** — Select **No**. The ZIP contains all executable code. External requests load image data. The page helpers run packaged functions and read data the site has already rendered.

## Privacy practices

Review the [dashboard fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) against [PRIVACY.md](PRIVACY.md). [Google requires disclosures for local processing too](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq). The following describes the data flows for the current build.

| Data type                           | Scope to disclose                                                                                                                                                                      |
|-------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Website content                     | Page headings, image metadata, post identifiers, images and previews.                                                                                                                  |
| Web history                         | The source tab’s current page URL and associated media URLs. The extension does not request Chrome’s browsing history.                                                                 |
| Personally identifiable information | Author names and handles used for grouping and filenames.                                                                                                                              |
| User activity                       | Gallery selections, scroll position and download results for the active page.                                                                                                          |
| Authentication information          | Some site-provided image URLs contain signed access tokens. The extension uses those links to request the corresponding files. It does not read passwords or the browser cookie store. |
| Location                            | Image requests expose the user’s IP address to the image host. The extension does not query geolocation or infer a location.                                                           |

Review the current checkbox definitions and certify the declarations as the publisher. Snap Scrape uses data only for its stated purpose, never for sale, ad targeting or credit decisions. The [Limited Use statement](PRIVACY.md#limited-use) is included in both copies of the policy.

## Reviewer instructions

No Snap Scrape account, payment or credentials are needed. Use a normal web page with several HTTPS images you have permission to save.

1. Open **Snap Scrape** from the toolbar. Leave **Batch Mode** off. Click one thumbnail and wait for a green check.
2. Widen the panel. Hold **Ctrl** and scroll over the grid, down to zoom out and up to zoom in. Once a thumbnail fills the width, narrow the panel and use **Shift + scroll** to move left or right. Press **Ctrl + 0** in the panel to reset to 100%. Click **Refresh** to rescan the page.
3. Turn on **Batch Mode**. Select two more images. The count at the top left changes, and the files wait for you to click **Download**.
4. Open **Settings** with the three dots at the top right. Enable **Sequential download** and **Folder per handle**, then close Settings. Click **Download** at the lower right. Check the green marks, folder and filenames in Chrome’s downloads.
5. Close and reopen the panel in the same tab. The batch selection should still be there. Click **Private by design** at the bottom right to open the offline privacy policy.
6. Restart Chrome and open Snap Scrape again. Batch Mode and all five settings should be off.

## Before submitting

- Confirm the [publisher contact email](https://developer.chrome.com/docs/webstore/set-up-account) is verified and [2-Step Verification](https://developer.chrome.com/docs/webstore/program-policies/two-step-verification) is enabled.
- Check that the public policy URL opens while signed out, is linked from the project homepage, and has a working contact method. The bundled policy and a local file path cannot serve as the dashboard URL.
- Confirm the listing language, content rating, distribution regions and visibility. The build uses no payment flow. Do not list a support page that is still empty.
- Upload only the ZIP in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole). Review the declarations and distribution choices before [submitting for review](https://developer.chrome.com/docs/webstore/publish).
- For a later upload, increase the [manifest version number](https://developer.chrome.com/docs/webstore/prepare) and match it in `package.json` and `package-lock.json`. [Regenerate both sets of screenshots](README.md#regenerate-screenshots) when the interface or footer version changes.
