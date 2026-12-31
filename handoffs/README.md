# Snap Scrape handoffs

[Lifecycle and status definitions](../AGENTS.md#handoff-lifecycle)

Status describes the linked scope on `main`. Confirm deployment or store availability separately.

| Topic                                                  | Status      | Where to resume                                                                                                                                                                                                                                                                                                                                    |
|--------------------------------------------------------|-------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| [Gallery and site adapters](../README.md#site-support) | Implemented | [Gallery](../src/gallery.ts) and [file size](../src/file-sizes.ts) tests passed for repeated scans, changed originals and cached sizes. The [adapter fixtures](../tests/adapters.spec.ts) and [Chromium test](../tests/browser.test.mjs) cover X, Patreon and generic pages, including [scroll sync behind X photos](../src/adapters/x-viewer.ts). |
| [Batch downloads](../README.md#downloads-and-recovery) | Implemented | [Queue tests](../tests/queue.spec.ts) passed for [batch ordering](../src/worker/batch.ts) and [appending to active downloads](../src/worker/queue.ts). Chromium verified click, drag, Batch Mode, cancellation, duplicate handling and retry with disposable files.                                                                                |
| [Store preparation](../STORE.md)                       | Implemented | The [capture script](../tests/screenshots.mjs) verified all 15 date and size labels, seven saves and the Settings version. The [packaging script](../scripts/package.mjs) checks the ZIP and tests a fresh extraction with `npm run release`.                                                                                                      |

Version 0.2.3 is a local [draft](../CHANGES_STORE.md). The release check passed lint, formatting, 185 unit tests, TypeScript compilation, artwork validation and the Chromium test on a fresh ZIP extraction. Store submission and publication are separate steps.
