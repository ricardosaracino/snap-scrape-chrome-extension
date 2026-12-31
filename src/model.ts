export type Mode = 'sequential' | 'parallel';

export const parallelLimit = 12;

export interface DownloadOptions {
  onDemand?: boolean;
  ignoreSmall?: boolean;
  ignoreGifs?: boolean;
  bottomUp?: boolean;
  handleFolder?: boolean;
}

export const minImageSize = 500;

export function isSmall(width?: number, height?: number) {

  return !!width && !!height && (width < minImageSize || height < minImageSize);
}

export type Result = 'saved' | 'skipped' | 'failed';

export interface Source {
  adapter: string;
  url: string;
  feed: string;
  handle: string;
  session: string;
  revision: string;
}

export interface Target {
  tabId: number;
  documentId: string;
  source: Source;
}

export interface DuplicateCheck {
  saved: string[];
  links: [key: string, url: string][];
}

export interface SavedImagesRequest {
  type: 'savedImages';
  urls: string[];
}

export interface VerifiedSelection extends DuplicateCheck {
  source: Source;
}

// Keep the page's live image lookup and the gallery's selection keys identical.
export function itemKey(post: string, media: string) {

  return JSON.stringify([post, media]);
}

export interface Media {
  id: string;
  position: number;
  thumbnail: string;
  width?: number;
  height?: number;
  originalSize?: { width: number; height: number };
  candidates?: string[];
  previewOnly?: boolean;
}

export interface Post<T = Media> {
  id: string;
  title: string;
  author: string;
  postedAt?: string;
  liked?: boolean;
  images: T[];
}

export interface Item extends Media {
  key: string;
  post: string;
  selected: boolean;
  isGif?: boolean;
  thumbnailIsFile?: boolean;
  fileSize?: number;
  result?: Result | 'downloading';
  reason?: string;
}

export type Group = Post<Item>;

export type Resolution = (
  | { kind: 'ready'; url: string; width: number; height: number; author?: string }
  | { kind: 'noHighRes' | 'cancelled' | 'unavailable' | 'error'; reason?: string }
  ) & {
  diagnostics?: { previewOnly: boolean; candidateCount: number };
};

export interface Progress {
  id: string;
  tabId: number;
  onDemand?: boolean;
  duplicate?: { selection: number; multiple: boolean; inProgress: boolean };
  total: number;
  saved: number;
  failed: number;
  skipped: number;
  active: number;
  cancelling: boolean;
  done: boolean;
}

export type Selection = { type: 'select'; selected: boolean; post?: string; keys?: string[] };

export interface ScrollAnchor {
  post: string;
  key?: string;
  offset: number;
}

export interface FeedPosition {
  from: string;
  to: string;
  progress: number;
}

export interface GalleryPosition {
  top: FeedPosition;
  bottom: FeedPosition;
  shift: number;
}

// A post may be missing from either view while X loads images or the panel filters them.
export function feedOffset(
  { from, to, progress }: FeedPosition,
  offsets: ReadonlyMap<string, number>,
) {

  const start = offsets.get(from);

  const end = offsets.get(to);

  if (start === undefined || end === undefined) {
    return start ?? end;
  }

  return start + (end - start) * progress;
}

export type GalleryAction =
  | Selection
  | { type: 'fileSizes'; keys: string[] }
  | { type: 'autoSelect'; enabled: boolean }
  | { type: 'scrollSync'; enabled: boolean; align: boolean }
  | { type: 'scroll'; anchor: ScrollAnchor; position?: GalleryPosition }
  | { type: 'syncPhoto' | 'openPhoto' | 'closePhoto'; key: string }
  | { type: 'scrollFeed'; lastPost?: string };

export type ResultUpdate = {
  type: 'result';
  session: string;
  key: string;
  result?: Item['result'] | 'declined';
  fileSize?: number;
  reason?: string;
};

export interface Feed {
  type: 'feed';
  source: Source;
  groups: Group[];
  order: string[];
  autoSelect: boolean;
  canScrollFeed: boolean;
  canOpenPhoto: boolean;
  activePhoto?: string;
  anchor?: ScrollAnchor;
  message: string;
  reset: boolean;
}

export type FeedUpdate =
  | Feed
  | { type: 'fileSize'; session: string; key: string; fileSize: number }
  | { type: 'savedImages'; session: string; keys: string[] }
  | { type: 'feedPosition'; position: FeedPosition }
  | { type: 'viewer'; key?: string }
  | { type: 'notice'; message: string }
  | ResultUpdate;

export type WorkerRequest =
  | { type: 'begin'; target: Target; keys: string[]; mode: Mode; options: DownloadOptions }
  | { type: 'duplicates'; id: string; selection: number; allow: boolean }
  | { type: 'cancel'; id: string }
  | { type: 'progress' };

export type PageRequest =
  | { type: 'verify'; source: Source; keys: string[] }
  | { type: 'resolve'; session: string; revision: string; batch: string; key: string }
  | { type: 'abort'; batch: string }
  | ResultUpdate;

export function fromWorker(sender: chrome.runtime.MessageSender) {

  return (
    sender.id === chrome.runtime.id &&
    !sender.tab &&
    !sender.documentId &&
    (!sender.url || sender.url === chrome.runtime.getURL('worker.js'))
  );
}

export function panelPath(tabId: number) {

  return `panel.html?tabId=${tabId}`;
}

export function optionsKey(tabId: number) {

  return `options:${tabId}`;
}

export function panelTabId(url?: string) {

  if (!url) {
    return;
  }

  const tabId = Number(URL.parse(url)?.searchParams.get('tabId'));

  return Number.isInteger(tabId) && tabId > 0 && url === chrome.runtime.getURL(panelPath(tabId))
    ? tabId
    : undefined;
}

export function parseWebUrl(value: unknown, base?: string) {

  if (typeof value !== 'string' || !value || value.startsWith('#')) {
    return;
  }

  const url = URL.parse(value, base);

  if (
    !url ||
    url.username ||
    url.password ||
    (url.protocol !== 'https:' && url.protocol !== 'http:')
  ) {
    return;
  }

  return url;
}

export function webUrl(value: unknown, base?: string) {

  return parseWebUrl(value, base)?.href;
}

// Image URLs may include signed access tokens. Never request them over
// plaintext HTTP outside the local machine, even on an HTTP source page.
export function parseImageUrl(value: unknown) {

  const url = parseWebUrl(value);

  if (url?.protocol === 'http:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
    return;
  }

  return url;
}

export function imageFormat(value: string): string | undefined {

  const ext = value
    .toLowerCase()
    .replace(/^image\//, '')
    .split(';')[0];

  if (ext === 'jpeg' || ext === 'pjpeg') {
    return 'jpg';
  }

  if (ext === 'svg+xml') {
    return 'svg';
  }

  return /^(jpg|png|webp|gif|avif|bmp|tiff?|jxl|heic|heif|apng|svg)$/.test(ext) ? ext : undefined;
}

export function urlFormat(value: URL | string): string | undefined {

  const url = typeof value === 'string' ? URL.parse(value) : value;

  if (!url) {
    return;
  }

  const format = url.search && url.searchParams.get('format');

  const path = url.pathname;

  return (
    (format ? imageFormat(format) : undefined) ?? imageFormat(path.slice(path.lastIndexOf('.') + 1))
  );
}
