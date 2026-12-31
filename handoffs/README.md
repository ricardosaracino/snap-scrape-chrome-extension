# Snap Scrape handoffs

[Lifecycle and status definitions](../AGENTS.md#handoff-lifecycle) · [CI checks](../AGENTS.md#continuous-integration)

Status describes the linked scope on `main`. Confirm deployment or store availability separately.

| Topic                                                  | Status      | Where to resume                                                                                     |
| ------------------------------------------------------ | ----------- | --------------------------------------------------------------------------------------------------- |
| [Gallery and site adapters](../README.md#site-support) | Implemented | Use [adapters](../src/adapters/) and the generic fallback to compare discovery and image filtering. |
| [Batch downloads](../README.md#downloads-and-recovery) | Implemented | Check cancellation, duplicate handling and retry with `npm run test:browser` and disposable files.  |
| [Store preparation](../STORE.md)                       | Implemented | Review the package checklist separately. A successful browser build does not confirm publication.   |
