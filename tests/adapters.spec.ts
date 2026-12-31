// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { choose } from '../src/adapters';
import { loadImage, type Found } from '../src/adapters/common';
import { readPatreonFiles } from '../src/adapters/patreon-files';
import { readGridPhotos } from '../src/adapters/x-grid';
import { xPreviewSources } from '../src/adapters/x-media';
import { Gallery } from '../src/gallery';
import { webUrl } from '../src/model';

const signal = new AbortController().signal;
const site = (url: string) => choose(new URL(url));
const patreon = 'https://www.patreon.com/cw/UserHandle/posts?sort=oldest';

function items(posts: Found[]) {
  const data = new Gallery();
  data.merge(posts);
  data.select({ type: 'select', selected: true });
  return data.selection().map((key) => data.items.get(key)!);
}

function fixture(html: string, base = patreon) {
  document.head.innerHTML = `<base href="${base}"><title>Collection</title>`;
  document.body.innerHTML = html;
}

function loaded(image: HTMLImageElement, src: string, width = 2160, height = 2688) {
  Object.defineProperties(image, {
    currentSrc: { value: src, configurable: true },
    naturalWidth: { value: width, configurable: true },
    naturalHeight: { value: height, configurable: true },
    complete: { value: true, configurable: true },
  });
}

function imageRequests(succeeds = true) {
  return vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (
    this: HTMLImageElement,
    src,
  ) {
    expect(this.isConnected).toBe(false);
    if (succeeds) {
      loaded(this, src);
    }
    this.dispatchEvent(new Event(succeeds ? 'load' : 'error'));
  });
}

beforeEach(() => fixture(''));

describe('routing and URL checks', () => {
  it.each([
    [patreon, 'patreon', true],
    ['https://www.patreon.com/Creator/posts', 'patreon', true],
    ['https://www.patreon.com/Creator/posts/story-101?view=full', 'patreon', true],
    ['https://patreon.com/posts/story-101/', 'patreon', true],
    ['https://patreon.com/cw/Creator/posts/101', 'patreon', true],
    ['https://www.patreon.com/cw/Creator', 'generic', true],
    ['https://patreon.com/shop', 'generic', true],
    ['https://x.com/author/media', 'x', true],
    ['https://x.com/author/status/123', 'x', true],
    ['https://x.com/author/status/123/photo/2', 'x', true],
    ['https://www.x.com/i/flow/login', 'generic', true],
    ['https://twitter.com/settings/profile', 'generic', true],
    ['https://www.twitter.com/author', 'x', true],
    ['https://twitter.com/search?q=patreon.com', 'x', true],
    ['https://x.com.fake.test/?page=patreon.com', 'generic', true],
    ['https://notpatreon.com/article', 'generic', true],
    ['https://www.patreon.com.fake.test/', 'generic', true],
  ])('%s', (url, id, supported) => {
    const adapter = site(url);
    expect(adapter.context.adapter).toBe(id);
    expect(adapter.supported).toBe(supported);
  });
  it('rejects credentials, executable URLs and extension pages', () => {
    expect(webUrl('javascript:alert(1)')).toBeUndefined();
    expect(webUrl('file:///photo.jpg')).toBeUndefined();
    expect(webUrl('chrome://settings')).toBeUndefined();
    expect(webUrl('https://name@example.test/')).toBeUndefined();
    expect(() => site('chrome://settings')).toThrow();
    expect(() => site('ftp://x.com/author')).toThrow();
  });
  it('excludes insecure remote images before preview or resolution, including deceptive loopback names', async () => {
    const url = 'http://localhost.example.test/asset.jpg?token=private';
    const page = 'http://example.test/';
    fixture(`<img src="${url}"><img src="/image.jpg"><img src="https://images.test/a.jpg"><img src="http://127.0.0.1:9000/a.jpg">`, page);
    expect(items(site(page).discover(document)).map(({ thumbnail }) => thumbnail)).toEqual([
      'https://images.test/a.jpg', 'http://127.0.0.1:9000/a.jpg',
    ]);
    const requested = imageRequests();
    expect(await loadImage(url, signal)).toMatchObject({ kind: 'error' });
    expect(requested).not.toHaveBeenCalled();
  });
  it('chooses by route even when a dedicated feed has no posts or photos', () => {
    fixture('<nav><img alt="" src="/avatar.png"></nav>');
    expect(site(patreon).discover(document)).toEqual([]);
    expect(site('https://x.com/author/media').discover(document)).toEqual([]);
    expect(site('https://www.patreon.com/shop').discover(document)).toHaveLength(1);
    expect(site('https://x.com/settings/profile').discover(document)).toHaveLength(1);
    expect(site('https://x.com/i/flow/login').notice?.()).toContain('Sign in');
  });
});

describe('Patreon galleries', () => {
  it('scopes an unlinked full post to the requested gallery, including its signed slides', async () => {
    const url = 'https://www.patreon.com/Creator/posts/a-small-lake-101?view=full';
    const cdn = 'https://c10.patreonusercontent.com/4/patreon-media/p/post/';
    const photos = Array.from({ length: 27 }, (_, i) =>
      cdn + '101/image' + i + '/size/image.png?token-hash=private',
    );
    fixture(`<nav><img src="/nav.png"></nav>
      <main>
        <div data-tag="post-card">
          ${photos.map((src) => `<div><img data-tag="gallery-image" src="${src}"></div>`).join('')}
          <div data-testid="full-post-wrapper">
            <h1 data-tag="post-title">A small lake</h1>
            <time datetime="2026-05-10"></time>
            <a href="/Creator"><img src="/profile.jpg"></a>
            <a data-tag="post-attachment-link" href="/file?post_id=101">Photos.zip</a>
            <div data-tag="comment-field"><img data-tag="gallery-image" src="/other.jpg"></div>
            <img data-tag="gallery-image" src="${cdn}202/other/size/image.png">
          </div>
        </div>
        <article data-post-id="202"><h2>Related</h2><img data-tag="gallery-image" src="/related.png"></article>
        <img src="/more.jpg">
      </main>`, url);
    const adapter = site(url);
    expect(adapter.context.handle).toBe('Creator');
    const posts = adapter.discover(document);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ id: '101', title: 'A small lake', author: 'Creator', postedAt: '2026-05-10' });
    const images = items(posts);
    expect(images.map((image) => image.thumbnail)).toEqual(photos);
    const requests = imageRequests();
    expect(await adapter.resolve(images[0], signal)).toMatchObject({ kind: 'ready', url: photos[0] });
    expect(requests).toHaveBeenCalledExactlyOnceWith(photos[0]);
    posts[0].anchor.setAttribute('data-locked', 'true');
    expect(adapter.discover(document)).toEqual([]);
    expect((await adapter.resolve(images[0], signal)).kind).toBe('error');
  });

  it('ignores the previous post still mounted while navigating to a different single post', () => {
    const url = 'https://www.patreon.com/Creator/posts/next-102';
    fixture(`<div data-tag="post-card"><div data-testid="full-post-wrapper"><h1>Old post</h1></div>
      <img data-tag="gallery-image" src="https://c10.patreonusercontent.com/4/patreon-media/p/post/101/abc/size/image.jpg">
      </div><img src="/logo.png">`, url);
    expect(site(url).discover(document)).toEqual([]);
  });

  function mount() {
    fixture(`<header><img alt="" src="https://cdn.example.test/banner.png"></header>
      <article data-post-id="101"><h2>Mountain escapes</h2>
        <img alt="Creator" src="https://cdn.example.test/avatar.jpg">
        <div class="carousel" data-slide-count="10">${Array.from(
      { length: 4 },
      (_, i) =>
        `<button><img alt="Mountain ${i + 1}" data-media-id="m${i}" data-slide-index="${i}" src="/preview/${i}.jpg"></button>`,
    ).join('')}</div></article>
      <article data-post-id="102" data-locked="true"><h2>Locked</h2><img alt="Lake" src="https://cdn.example.test/locked.jpg"></article>
      <aside><article data-post-id="103"><h2>Suggested</h2><img alt="Valley" src="https://cdn.example.test/other.jpg"></article></aside>`);
    document.querySelectorAll<HTMLImageElement>('.carousel img').forEach((image, i) => {
      loaded(image, `https://www.patreon.com/preview/${i}.jpg`, 1080, 1344);
    });
    const adapter = site(patreon);
    const posts = adapter.discover(document);
    expect(posts).toHaveLength(1);
    expect(posts[0].images).toHaveLength(4);
    return { adapter, posts };
  }

  it('collects only the slides the feed exposes and never clicks through the carousel', async () => {
    const click = vi.spyOn(HTMLElement.prototype, 'click');
    const { adapter, posts } = mount();
    const requests = imageRequests();
    const results = await Promise.all(items(posts).map((item) => adapter.resolve(item, signal)));
    expect(results).toMatchObject(
      Array(4).fill({ kind: 'noHighRes', diagnostics: { previewOnly: false, candidateCount: 0 } }),
    );
    expect(requests).not.toHaveBeenCalled();

    const carousel = document.querySelector('.carousel')!;
    for (let i = 9; i >= 4; i--) {
      carousel.insertAdjacentHTML(
        'beforeend',
        `<button><img alt="Lake" data-media-id="m${i}" data-slide-index="${i}" data-src="/preview/${i}.jpg"></button>`,
      );
    }
    const images = items([...posts, ...adapter.discover(carousel)]);
    expect(images.map((item) => item.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(click).not.toHaveBeenCalled();
    expect(adapter.context.handle).toBe('UserHandle');
    expect(adapter.context.feed).toContain('?sort=oldest');
  });

  it('keeps signed originals intact and never falls back to a known gallery resize', async () => {
    const base = 'https://c10.patreonusercontent.com/4/patreon-media/p/post/101/';
    const first = base + 'abc/eyJwIjoxfQ%3D%3D/image.png';
    const second = base + 'def/eyJ3Ijo2MjB9/image.png';
    const original = base + 'def/original/image.png?token-hash=full';
    const signature = '?token-hash=private&token-time=123';
    fixture(`<div data-tag="post-card">
      <div><img data-tag="gallery-image" loading="lazy" src="${first}${signature}"></div>
      <div><img data-tag="gallery-image" loading="lazy" src="${second}${signature}"></div>
      <a data-tag="post-published-at" href="/posts/lake-101">Today</a>
      <h2 data-tag="post-title">Lake</h2>
    </div>`);
    const adapter = site(patreon);
    const [one, two] = items(adapter.discover(document));
    const requests = imageRequests();
    document.images[0].setAttribute('src', first + '?token-hash=fresh&token-time=456');
    document.images[1].dataset.original = original;
    expect(await adapter.resolve(one, signal)).toMatchObject({
      kind: 'ready',
      url: first + '?token-hash=fresh&token-time=456',
      diagnostics: { previewOnly: false, candidateCount: 1 },
    });
    expect(await adapter.resolve(two, signal)).toMatchObject({ kind: 'ready', url: original });
    document.images[0].dataset.previewOnly = 'true';
    expect(await adapter.resolve(one, signal)).toMatchObject({
      kind: 'noHighRes',
      diagnostics: { previewOnly: true },
    });
    document.body.replaceChildren();
    expect(await adapter.resolve(two, signal)).toMatchObject({
      kind: 'noHighRes',
    });
    expect(requests.mock.calls.flat()).toEqual([first + '?token-hash=fresh&token-time=456', original]);
  });

  it('matches signed originals in the embedded post and live gallery to each visible slide', async () => {
    const cdn = 'https://c10.patreonusercontent.com/4/patreon-media/p/post/';
    const preview = (id: string) => cdn + '101/' + id + '/eyJ3IjoxMDgwfQ%3D%3D/1.png?token-hash=small';
    const original = (id: string) => cdn + id + '/eyJwIjoxfQ%3D%3D/1.png?token-hash=full&token-time=123';
    const other = original('102/a');
    const wrong = original('101/other');
    const signed = original('101/a');
    const second = original('101/b');
    const third = original('101/c');
    fixture(`<article data-post-id="101"><h2>Lake</h2>
      ${['a', 'b', 'c', 'd'].map((id) => `<img data-tag="gallery-image" src="${preview(id)}">`).join('')}
      <img data-tag="gallery-image" data-preview-only="true" src="${preview('e')}">
    </article><script type="application/json">${JSON.stringify({
      included: [other, wrong, signed, original('101/e')].map((original) => ({
        attributes: { image_urls: { original } },
      })),
    }).replaceAll('&', '\\u0026')}</script>`);
    Object.assign(document.images[1], {
      __reactFiber$fixture: {
        return: {
          memoizedProps: {
            images: [
              { imageUrls: { original: second } },
              { download_url: third },
              { image_urls: { original: preview('d') } },
              { imageUrls: { original: 'https://other.test/patreon-media/p/post/101/d/original/1.png' } },
            ],
          },
        },
      },
    });
    const adapter = site(patreon);
    const posts = adapter.discover(document);
    const [a, b, c, d, e] = items(posts);
    const requests = imageRequests();
    const sendMessage = vi.fn(async ({ ids }) => readPatreonFiles(ids));
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    try {
      await adapter.expand!(posts, false);
      expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
        type: 'patreonFiles', ids: ['101/a', '101/b', '101/c', '101/d'],
      });
      expect(await adapter.cachedOriginals!(a)).toEqual([signed]);
      expect(await adapter.cachedOriginals!(d)).toEqual([]);
      expect(adapter.cachedOriginals!(e)).toBeUndefined();
      expect(requests).not.toHaveBeenCalled();
      document.body.replaceChildren();
      for (const [item, url] of [[a, signed], [b, second], [c, third]] as const) {
        const result = await adapter.resolve(item, signal);
        expect(result).toMatchObject({ kind: 'ready', url });
        expect(result.diagnostics).toEqual({ previewOnly: false, candidateCount: 1 });
      }
      expect((await adapter.resolve(d, signal)).kind).toBe('noHighRes');
      expect((await adapter.resolve(e, signal)).kind).toBe('noHighRes');
      expect(requests.mock.calls.flat()).toEqual([signed, second, third]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rechecks missing originals together when gallery data arrives after the first scan', async () => {
    const base = 'https://c10.patreonusercontent.com/4/patreon-media/p/post/101/';
    const ids = ['a', 'b', 'c', 'd'];
    const originals = ids.map((id) => base + id + '/original/1.jpg?token-hash=full');
    fixture(`<article data-post-id="101"><h2>Lake</h2>
      ${ids.map((id) => `<img data-tag="gallery-image" src="${base}${id}/eyJ3IjoxMDgwfQ%3D%3D/1.jpg">`).join('')}
    </article>`);
    const adapter = site(patreon);
    const posts = adapter.discover(document);
    const images = items(posts);
    const requests = imageRequests();
    const sendMessage = vi.fn(async ({ ids }) => readPatreonFiles(ids));
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    try {
      await adapter.expand!(posts, false);
      expect(await adapter.resolve(images[0], AbortSignal.abort())).toEqual({ kind: 'cancelled' });
      expect(sendMessage).toHaveBeenCalledTimes(1);
      Object.assign(document.images[0], {
        __reactFiber$fixture: {
          alternate: {
            memoizedProps: {
              images: [{ image_urls: { original: originals[0] } }],
            },
          },
        },
      });
      document.body.insertAdjacentHTML('beforeend', `<div role="dialog"><img src="${originals[1]}">
        <a download href="${originals[2]}">Download</a></div>`);
      const results = await Promise.all(images.map((item) => adapter.resolve(item, signal)));
      expect(results).toMatchObject([
        ...originals.slice(0, 3).map((url) => ({ kind: 'ready', url })),
        { kind: 'noHighRes' },
      ]);
      expect((await adapter.resolve(images[3], signal)).kind).toBe('noHighRes');
      expect(sendMessage).toHaveBeenCalledTimes(2);
      expect(sendMessage).toHaveBeenLastCalledWith({
        type: 'patreonFiles', ids: ids.map((id) => '101/' + id),
      });
      expect(requests.mock.calls.flat().sort()).toEqual(originals.slice(0, 3));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses direct and responsive files even after the post scrolls off the page', async () => {
    fixture(`<article data-post-id="101"><h2>Lake</h2><div class="carousel">
      <a href="/original/0.jpg"><img src="/preview/0.jpg"></a>
      <button><img src="/preview/1.jpg" data-original="/original/1.jpg"></button>
      <picture><source srcset="/preview/2.jpg 540w, /original/2.jpg 2160w">
        <img src="/preview/2.jpg"></picture>
      <img data-src="/preview/3.jpg" data-srcset="/original/3.jpg 2160w">
    </div></article>`);
    const adapter = site(patreon);
    const images = items(adapter.discover(document));
    expect(images).toHaveLength(4);
    document.body.replaceChildren();
    const requests = imageRequests();
    for (const [i, item] of images.entries()) {
      expect(item.thumbnail).toContain('/preview/');
      expect(await adapter.resolve(item, signal)).toEqual({
        kind: 'ready',
        url: 'https://www.patreon.com/original/' + i + '.jpg',
        width: 2160,
        height: 2688,
        diagnostics: { previewOnly: false, candidateCount: 1 },
      });
    }
    expect(requests).toHaveBeenCalledTimes(4);
  });

  it('leaves an existing dialog alone on skips, errors and cancellation', async () => {
    const { adapter, posts } = mount();
    const [item] = items(posts);
    const click = vi.spyOn(HTMLElement.prototype, 'click');
    const requests = imageRequests(false);
    const button = document.querySelector('button')!;
    button.dataset.fullSrc = '/broken.jpg';
    button.dataset.previewOnly = 'true';
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div role="dialog"><img src="/unrelated.jpg"><button aria-label="Close"></button></div>',
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(await adapter.resolve(item, signal)).toMatchObject({
      kind: 'noHighRes',
      reason: 'Marked as preview-only',
      diagnostics: { previewOnly: true, candidateCount: 1 },
    });
    delete button.dataset.previewOnly;
    expect(await adapter.resolve(item, AbortSignal.abort())).toEqual({ kind: 'cancelled' });
    expect(requests).not.toHaveBeenCalled();
    expect(await adapter.resolve(item, signal)).toEqual({
      kind: 'error',
      reason: 'Image request rejected',
      diagnostics: { previewOnly: false, candidateCount: 1 },
    });
    expect(requests).toHaveBeenCalledExactlyOnceWith('https://www.patreon.com/broken.jpg');
    expect(click).not.toHaveBeenCalled();
    expect(dialog.isConnected).toBe(true);
  });

  it('refuses a recycled post card instead of resolving a different creator’s first slide', async () => {
    const { adapter, posts } = mount();
    const item = items(posts)[0];
    posts[0].anchor.setAttribute('data-post-id', 'new-post');
    const clicked = vi.fn();
    document.querySelector('button')!.onclick = clicked;
    expect((await adapter.resolve(item, signal)).kind).toBe('error');
    expect(clicked).not.toHaveBeenCalled();
  });

  it('keeps the selected file when the carousel reuses its image for another slide', async () => {
    const { adapter, posts } = mount();
    const image = posts[0].anchor.querySelector('button img') as HTMLImageElement;
    image.dataset.fullSrc = '/original/0.jpg';
    const [item] = items(adapter.discover(document));
    image.dataset.mediaId = 'm5';
    image.dataset.fullSrc = '/original/5.jpg';
    const requests = imageRequests();
    const selected = 'https://www.patreon.com/original/0.jpg';
    expect(await adapter.resolve(item, signal)).toMatchObject({ kind: 'ready', url: selected });
    expect(requests).toHaveBeenCalledExactlyOnceWith(selected);
  });

  it('matches the same Patreon media across size paths without guessing the signed URL', async () => {
    const base = 'https://c10.patreonusercontent.com/4/patreon-media/p/post/101/';
    const preview = base + 'aabbcc/preview/1.jpg?token-time=1';
    const full = base + 'aabbcc/original/1.jpg?token-time=2';
    fixture(`<article data-post-id="101"><h2>Lake</h2>
      <button class="carousel"><img alt="Lake" src="${preview}"></button></article>`);
    loaded(document.querySelector('img')!, preview, 600, 400);
    const adapter = site(patreon);
    const [item] = items(adapter.discover(document));
    const requests = imageRequests();
    const button = document.querySelector('button')!;
    button.dataset.fullUrl = full;
    expect(await adapter.resolve(item, signal)).toMatchObject({ kind: 'ready', url: full });
    button.dataset.fullUrl = base + 'different/original/1.jpg?token-time=2';
    expect(await adapter.resolve(item, signal)).toEqual({
      kind: 'noHighRes',
      reason: expect.stringContaining('Only a resized preview'),
      diagnostics: { previewOnly: false, candidateCount: 0 },
    });
    expect(requests).toHaveBeenCalledExactlyOnceWith(full);
  });
});

describe('X and Twitter', () => {
  const anchor = (status: number, i: number) =>
    `<a href="/author/status/${status}/photo/${i}"><div data-testid="tweetPhoto"><img alt="Sunrise ${i}" src="https://pbs.twimg.com/media/${status}-${i}?format=jpg&amp;name=small"></div></a>`;

  const carousel = (id: number) => `<nav role="navigation" aria-live="polite">
    <div data-testid="ScrollSnap-SwipeableList"><div data-testid="ScrollSnap-List" role="tablist">
      ${[1, 2, 3, 4].map(i => `<div role="presentation">${anchor(id, i)}</div>`).join('')}
    </div></div>
  </nav>`;

  it.each(['https://twitter.com/home', 'https://x.com/author', 'https://x.com/author/status/710'])(
    'finds every photo in a swipeable post on %s and keeps the surrounding exclusions',
    (url) => {
      fixture(`<article data-testid="tweet">${carousel(710)}<nav>${anchor(711, 1)}</nav></article>
        <nav><article>${carousel(712)}</article></nav>
        <article><div data-testid="card.wrapper">${carousel(713)}</div></article>
        <div role="dialog"><article>${carousel(714)}</article></div>
        <article data-promoted="true">${carousel(715)}</article>`, url);
      const adapter = site(url);
      const posts = adapter.discover(document);
      expect(posts.map(post => post.id)).toEqual(['710']);
      expect(posts[0].images.map(image => image.position)).toEqual([0, 1, 2, 3]);
      expect(posts[0].images.map(image => image.candidates?.[0])).toEqual(
        [1, 2, 3, 4].map(i => `https://pbs.twimg.com/media/710-${i}?format=jpg&name=orig`),
      );
      expect(adapter.discover(document.querySelector('img')!)[0].images).toHaveLength(4);
    },
  );

  it.each(['https://x.com/home', 'https://twitter.com/home', 'https://x.com/i/lists/123'])(
    'finds each photo author on %s without using the page name or mentions',
    (url) => {
      fixture(`<article>
        <div data-testid="User-Name"><span>Artist</span><span>@Lake_View</span></div>
        <div data-testid="tweetText">Thanks @Other</div>
        ${anchor(91, 1).replace('/author/', '/i/')}
      </article>
      <article>${anchor(92, 1).replace('/author/', '/Hilltops/')}</article>
      <article>${anchor(93, 1).replace('/author/', '/i/')}</article>`, url);
      expect(site(url).discover(document).map((post) => post.author)).toEqual([
        'Lake_View', 'Hilltops', 'Images',
      ]);
    },
  );

  it('only offers feed scrolling on X timelines, searches, profiles and Media grids', () => {
    for (const url of ['https://x.com/home', 'https://twitter.com/search?q=photos',
      'https://www.twitter.com/author', 'https://www.x.com/author/media']) {
      expect(site(url).scrollFeed, url).toBeTypeOf('function');
      expect(site(url).feedPosition, url).toBeTypeOf('function');
    }
    for (const url of [patreon, 'https://example.test/', 'https://x.com/i/flow/login',
      'https://x.com/author/status/42', 'https://x.com/author/status/42/photo/1']) {
      expect(site(url).scrollFeed, url).toBeUndefined();
      expect(site(url).feedPosition, url).toBeUndefined();
    }
  });

  it('tracks live X photo centers across a Media grid and skips recycled and unloaded tiles', () => {
    const url = 'https://x.com/author/media';
    fixture([41, 42, 43, 44].map((id) => anchor(id, 1)).join(''), url);
    const feed = site(url);
    const offsets = [200, 600, 600, 1000];
    for (const [i, image] of Array.from(document.images).entries()) {
      vi.spyOn(image, 'getBoundingClientRect').mockImplementation(() =>
        new DOMRect(0, offsets[i] + window.innerHeight / 2 - window.scrollY - 50, 100, 100));
    }
    feed.discover(document);
    expect(feed.feedPosition!()).toBeUndefined();
    try {
      vi.stubGlobal('scrollY', 300);
      expect(feed.feedPosition!()).toEqual({ from: '41', to: '42', progress: 0.25 });
      document.links[1].href = '/author/status/99/photo/1';
      document.links[2].remove();
      offsets[3] = 700;
      expect(feed.feedPosition!()).toEqual({ from: '41', to: '44', progress: 0.2 });
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>');
      expect(feed.feedPosition!()).toBeUndefined();
      expect(feed.feedPosition!(true)).toBeUndefined();
      document.querySelector('[role="dialog"]')!.remove();
      vi.stubGlobal('scrollY', 0);
      expect(feed.feedPosition!()).toEqual({ from: '41', to: '41', progress: 0 });
      document.body.replaceChildren();
      expect(feed.feedPosition!()).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores panel animation frames and lets a direct scroll on X take over', () => {
    const url = 'https://x.com/home';
    fixture(`<article>${anchor(41, 1)}</article>`, url);
    const feed = site(url);
    vi.spyOn(document.images[0], 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 800, 100, 100));
    feed.discover(document);
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(4000);
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation((options) => {
      vi.stubGlobal('scrollY', (options as ScrollToOptions).top);
    });
    vi.useFakeTimers();
    try {
      feed.scrollFeed!();
      vi.advanceTimersToNextFrame();
      expect(window.scrollY).toBeGreaterThan(0);
      expect(feed.feedPosition!()).toBeUndefined();
      vi.stubGlobal('scrollY', 250);
      expect(feed.feedPosition!()).toEqual({ from: '41', to: '41', progress: 0 });
      vi.runAllTimers();
      expect(scroll).toHaveBeenCalledTimes(1);
      feed.scrollFeed!();
      vi.runAllTimers();
      expect(window.scrollY).toBeGreaterThan(250);
      expect(feed.feedPosition!()).toBeUndefined();
      // Reopening must read this same offset even when the previous panel set it.
      const top = window.scrollY;
      expect(feed.feedPosition!(true)).toEqual({ from: '41', to: '41', progress: 0 });
      expect(window.scrollY).toBe(top);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('pauses for X dialogs and stops following when the feed changes', () => {
    vi.useFakeTimers();
    try {
      const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      });
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(window.innerHeight * 3);
      const feed = site('https://x.com/home');
      fixture('<div role="dialog"></div>');
      feed.scrollFeed!();
      vi.runAllTimers();
      expect(scroll).not.toHaveBeenCalled();
      document.querySelector('[role="dialog"]')!.remove();
      feed.scrollFeed!();
      vi.runAllTimers();
      expect(scroll).toHaveBeenLastCalledWith({ top: window.innerHeight * 0.8, behavior: 'instant' });

      const revision = new AbortController();
      scroll.mockClear();
      feed.scrollFeed!(undefined, revision.signal);
      vi.advanceTimersToNextFrame();
      expect(scroll).toHaveBeenCalledTimes(1);
      revision.abort();
      vi.runAllTimers();
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retargets a smooth scroll between remembered posts after X removes them', () => {
    const url = 'https://x.com/home';
    fixture(`<article>${anchor(41, 1)}</article><article>${anchor(42, 1)}</article>`, url);
    const feed = site(url);
    for (const [i, image] of Array.from(document.images).entries()) {
      vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 1000 + i * 800, 200, 200));
    }
    feed.discover(document);
    document.body.replaceChildren();
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(4000);
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
    });
    vi.useFakeTimers();
    try {
      const top = { from: '41', to: '41', progress: 0 };
      const bottom = { from: '41', to: '42', progress: 1 };
      feed.scrollFeed!({ top, bottom, shift: 1 }, signal);
      vi.advanceTimersToNextFrame();
      feed.scrollFeed!({ top, bottom: { ...bottom, progress: 0.25 }, shift: -0.25 }, signal);
      vi.runAllTimers();
      // At a quarter of the way between the two images, the lower edge is at 1400.
      expect(scroll).toHaveBeenLastCalledWith({ top: 1400 + 64 - window.innerHeight, behavior: 'instant' });
      feed.scrollFeed!({ top, bottom, shift: 0.5 }, signal);
      vi.runAllTimers();
      expect(scroll).toHaveBeenLastCalledWith({ top: 1500 - window.innerHeight / 2, behavior: 'instant' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('catches up to a dense gallery and extends an unfinished scroll at the bottom', () => {
    const url = 'https://x.com/author/media';
    fixture(anchor(51, 1), url);
    const feed = site(url);
    vi.spyOn(document.images[0], 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 9000, 200, 200));
    feed.discover(document);
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(12000);
    vi.spyOn(window, 'scrollTo').mockImplementation((options) => {
      vi.stubGlobal('scrollY', (options as ScrollToOptions).top);
    });
    vi.useFakeTimers();
    try {
      feed.scrollFeed!(undefined, signal, '51');
      vi.advanceTimersToNextFrame();
      expect(window.scrollY).toBeGreaterThan(0);
      expect(window.scrollY).toBeLessThan(9000 - window.innerHeight);
      feed.scrollFeed!(undefined, signal, '51');
      vi.runAllTimers();
      expect(window.scrollY).toBeCloseTo(9100 - window.innerHeight / 2 + window.innerHeight * 0.8);
      expect(feed.feedPosition!()).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('reads the date and Like status of the matching article without acting on it or its quote', () => {
    const url = 'https://x.com/home';
    const date = '2026-05-10T12:00:00Z';
    fixture(`<article>
      <a href="/author/status/51"><time datetime="${date}"></time></a>
      ${anchor(51, 1)}
      <div role="link">${anchor(52, 1)}<button data-testid="like"></button></div>
      <button data-testid="unlike"></button>
    </article>`, url);
    const feed = site(url);
    const posts = feed.discover(document);
    expect(posts[0]).toMatchObject({ id: '51', postedAt: date, liked: true });
    expect(posts[1].liked).toBeUndefined();
    const own = document.querySelector<HTMLButtonElement>('button[data-testid="unlike"]')!;
    const click = vi.spyOn(own, 'click');
    own.setAttribute('data-testid', 'like');
    expect(feed.discover(document)[0].liked).toBe(false);
    own.setAttribute('aria-pressed', 'true');
    expect(feed.discover(document)[0].liked).toBe(true);
    expect(click).not.toHaveBeenCalled();
  });

  it('dates an X media tile from its post ID when no time is rendered', () => {
    const url = 'https://x.com/author/media';
    const date = '2026-01-10T11:00:00.000Z';
    const id = String(BigInt(Date.parse(date) - 1288834974657) << 22n);
    fixture(anchor(51, 1).replace('/status/51/', '/status/' + id + '/'), url);
    expect(site(url).discover(document)[0].postedAt).toBe(date);
  });

  it('tries the saved position but never opens a recycled link to a different post', async () => {
    const url = 'https://x.com/author/media';
    fixture(anchor(51, 1), url);
    const feed = site(url);
    vi.spyOn(document.images[0], 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 950, 100, 100));
    const [item] = items(feed.discover(document));
    const link = document.querySelector('a')!;
    link.href = '/author/status/52/photo/1';
    const click = vi.spyOn(link, 'click');
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
    });
    vi.useFakeTimers();
    try {
      const result = feed.viewer!.open(item, signal);
      await vi.runAllTimersAsync();
      expect(await result).toContain('Scroll to the post');
      expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 1000 - window.innerHeight / 2, behavior: 'instant' });
      expect(click).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers the page thumbnail and only larger X previews, keeping the photo format', () => {
    const photo = 'https://pbs.twimg.com/media/a-b_C?format=png&name=';
    const sources = ['240x240 240w', 'small 680w', 'medium 1200w', 'large 2048w'].map((size) => photo + size);
    expect(xPreviewSources(photo + 'thumb')).toBe([photo + 'thumb 150w', ...sources.slice(1)].join(', '));
    expect(xPreviewSources(photo + '240x240')).toBe(sources.join(', '));
    expect(xPreviewSources(photo + 'small')).toBe(sources.slice(1).join(', '));
    expect(xPreviewSources(photo + '900x900')).toBe([photo + '900x900 900w', ...sources.slice(2)].join(', '));
    expect(xPreviewSources(photo + 'medium')).toBe(sources.slice(2).join(', '));
  });

  it.each([
    'https://pbs.twimg.com/media/a?format=jpg&name=small&signature=private',
    'https://pbs.twimg.com/media/a?format=jpg&name=large',
    'https://pbs.twimg.com/media/a?format=jpg&name=4096x4096',
    'https://pbs.twimg.com/media/a?format=jpg&name=orig',
    'https://pbs.twimg.com/media/a?format=jpg&name=unknown',
    'https://pbs.twimg.com/media/a.jpg?name=small',
    'https://pbs.twimg.com/media/a?format=jpg',
    'https://pbs.twimg.com/profile_images/a?format=png&name=small',
    'https://other.example.test/media/a?format=jpg&name=small',
    'https://user@pbs.twimg.com/media/a?format=jpg&name=small',
    'http://pbs.twimg.com/media/a?format=jpg&name=small',
  ])('leaves the preview unchanged for %s', (url) => {
    expect(xPreviewSources(url)).toBeUndefined();
  });

  it('reads the requested post from nested grid data and ignores other statuses', () => {
    fixture(anchor(61, 1) + anchor(62, 1), 'https://x.com/author/media');
    const urls = [1, 2].map((n) => `https://pbs.twimg.com/media/61-${n}.jpg`);
    const media = urls.map((media_url_https) => ({ type: 'photo', media_url_https }));
    const result = { rest_id: '61', legacy: { extended_entities: { media } } };
    for (const link of document.links) {
      Object.assign(link, {
        __reactFiber$fixture: { return: { memoizedProps: { itemContent: { tweet_results: { result } } } } },
      });
    }
    expect(readGridPhotos(['62'])).toEqual([]);
    expect(readGridPhotos(['61', '62'])).toEqual([{ id: '61', urls }]);
  });

  it.each(['https://x.com/author/media?filter=photo', 'https://x.com/home', 'https://x.com/author/status/81'])(
    'matches original dimensions to the right X photo on %s', async (url) => {
      fixture(`<article>${anchor(81, 1)}</article><article>${anchor(82, 1)}${anchor(82, 2)}</article>`, url);
      const adapter = site(url);
      const photo = (id: number, index: number, width: number, height: number) => ({
        type: 'photo', media_url_https: `https://pbs.twimg.com/media/${id}-${index}.jpg`,
        original_info: { width, height },
      });
      const posts = adapter.discover(document);
      for (const link of document.links) {
        const media = link.pathname.includes('/81/') ? [photo(81, 1, 422, 456)] : [
          photo(82, 1, 1200, 900), { type: 'video' }, photo(82, 2, 499, 850),
        ];
        Object.assign(link, { __reactProps$fixture: { media } });
      }
      vi.stubGlobal('chrome', { runtime: { sendMessage: async ({ ids }: { ids: string[] }) => readGridPhotos(ids) } });
      try {
        const expanded = await adapter.expand!(posts, false);
        expect(expanded.flatMap(post => post.images.map(image => image.originalSize))).toEqual([
          { width: 422, height: 456 }, { width: 1200, height: 900 }, { width: 499, height: 850 },
        ]);
        expect(expanded[0].images[0].thumbnail).toContain('name=small');
        expect(expanded[0].images[0].candidates?.[0]).toContain('name=orig');
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('keeps cover dimensions, date and Like state when another component supplies more slides', () => {
    fixture(anchor(83, 1), 'https://x.com/author/media');
    const urls = [1, 2].map(n => `https://pbs.twimg.com/media/83-${n}.jpg`);
    const media = urls.map(media_url_https => ({ type: 'photo', media_url_https }));
    const original_info = { width: 422, height: 456 };
    const postedAt = '2026-04-02T12:00:00Z';
    Object.assign(document.links[0], {
      __reactProps$fixture: { media: [{ ...media[0], original_info }], created_at: postedAt, favorited: true },
      __reactFiber$fixture: { memoizedProps: { tweet: { id_str: '83', media } } },
    });
    expect(readGridPhotos(['83'])).toEqual([{ id: '83', urls, sizes: [original_info, null], postedAt, liked: true }]);
  });

  it('updates a single-photo post when X supplies only Like status and no dimensions', async () => {
    const url = 'https://x.com/author/media';
    fixture(anchor(84, 1), url);
    const adapter = site(url);
    const data = new Gallery();
    const posts = adapter.discover(document);
    const media = [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/84-1.jpg' }];
    const tweet = { rest_id: '84', legacy: { media, favorited: true } };
    Object.assign(document.links[0], { __reactProps$fixture: { tweet } });
    vi.stubGlobal('chrome', { runtime: { sendMessage: async ({ ids }: { ids: string[] }) => readGridPhotos(ids) } });
    try {
      data.merge(await adapter.expand!(posts, true));
      data.merge(posts);
      expect(data.groups.get('84')?.liked).toBe(true);
      tweet.legacy.favorited = false;
      data.merge(await adapter.expand!(posts, true));
      expect(data.groups.get('84')?.liked).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads only matching grid posts from a shared provider above the tile components', () => {
    fixture([70, 71, 72, 73].map(id => anchor(id, 1)).join(''), 'https://x.com/author/media?filter=photo');
    const urls = (id: number) => [1, 2, 3, 4].map(n => `https://pbs.twimg.com/media/${id}-${n}.jpg`);
    const tweet = (id: number) => ({
      id_str: String(id),
      extended_entities: { media: urls(id).map(media_url_https => ({ type: 'photo', media_url_https })) },
    });
    const entities = {
      70: tweet(70), 71: tweet(71), 72: tweet(99),
      get 73() {
        throw new Error('unrequested post');
      },
      get 74() {
        throw new Error('missing grid link');
      },
    };
    const getState = vi.fn(() => ({ entities: { tweets: { entities } } }));
    let parent: object = { memoizedProps: { value: { store: { getState } } } };
    for (let i = 0; i < 40; i++) {
      parent = { return: parent };
    }
    for (const link of document.links) {
      Object.assign(link, { __reactFiber$fixture: { return: parent } });
    }
    expect(readGridPhotos(['70', '71', '72', '74'])).toEqual([
      { id: '70', urls: urls(70) }, { id: '71', urls: urls(71) },
    ]);
    expect(getState).toHaveBeenCalledTimes(1);
  });

  it('fills gaps after a partial viewer visit and rejects a stale cover from the shared list', async () => {
    const viewer = 'https://x.com/author/status/75/photo/3';
    fixture('<div role="dialog"><img src="https://pbs.twimg.com/media/75-3?format=jpg&amp;name=large"></div>', viewer);
    site(viewer).discover(document);
    const grid = 'https://x.com/author/media?filter=photo';
    fixture(anchor(75, 1) + anchor(76, 1), grid);
    const adapter = site(grid);
    const posts = adapter.discover(document);
    expect(posts[0].images.map(image => image.position)).toEqual([0, 2]);
    const media = [1, 2, 3, 4].map(n => ({
      type: 'photo', media_url_https: `https://pbs.twimg.com/media/75-${n}.jpg`,
    }));
    const entities = { 75: { media }, 76: { media } };
    const store = { getState: () => ({ entities: { tweets: { entities } } }) };
    for (const link of document.links) {
      Object.assign(link, { __reactFiber$fixture: { dependencies: { firstContext: { memoizedValue: { store } } } } });
    }
    vi.stubGlobal('chrome', { runtime: { sendMessage: async ({ ids }: { ids: string[] }) => readGridPhotos(ids) } });
    try {
      const expanded = await adapter.expand!(posts, false);
      expect(expanded.map(post => post.id)).toEqual(['75']);
      expect(expanded[0].images.map(image => image.position)).toEqual([0, 1, 2, 3]);
      expect(expanded[0].images.map(image => image.candidates?.[0])).toEqual(
        [1, 2, 3, 4].map(n => `https://pbs.twimg.com/media/75-${n}?format=jpg&name=orig`),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('expands ready tiles immediately and rechecks only unresolved tiles still on the grid', async () => {
    const url = 'https://x.com/author/media';
    fixture(anchor(63, 1) + anchor(64, 1) + anchor(65, 1), url);
    const adapter = site(url);
    const posts = adapter.discover(document);
    const media = [1, 2].map((n) => ({
      type: 'photo',
      media_url_https: `https://pbs.twimg.com/media/63-${n}.jpg`,
    }));
    Object.assign(posts[0].anchor, {
      __reactFiber$fixture: {
        memoizedProps: { tweet: { id_str: '99', media } },
        alternate: { memoizedProps: { tweet: { id_str: '63', media } } },
      },
    });
    // The second tile has stale props with a plausible ID but a different cover photo.
    Object.assign(posts[1].anchor, { __reactProps$fixture: { tweetId: '64', media } });
    const sendMessage = vi.fn(async ({ ids }) => readGridPhotos(ids));
    const retry = vi.fn();
    vi.useFakeTimers();
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    try {
      const expanded = await adapter.expand!(posts, false, retry);
      expect(expanded.map((post) => post.id)).toEqual(['63']);
      expect(expanded[0].images.map((item) => item.position)).toEqual([0, 1]);
      expect(retry).not.toHaveBeenCalled();
      posts[2].anchor.remove();
      await vi.runAllTimersAsync();
      expect(retry).toHaveBeenCalledExactlyOnceWith([posts[1]]);
      expect(await adapter.expand!(adapter.discover(document), false, retry)).toEqual([]);
      expect(sendMessage).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('finds every distinct photo rendered inside a single grid link', () => {
    const url = 'https://x.com/author/media?filter=photo';
    fixture(`<li><a href="/author/status/42/photo/1">
      <img src="https://pbs.twimg.com/media/a?format=jpg&amp;name=240x240">
      <img src="https://pbs.twimg.com/media/b?format=png&amp;name=240x240">
      <img src="https://pbs.twimg.com/media/b?format=png&amp;name=large">
      <img src="https://foreign.example.test/media/other.jpg">
    </a></li>`, url);
    const [post] = site(url).discover(document);
    expect(post.images.map((item) => item.candidates?.[0])).toEqual([
      'https://pbs.twimg.com/media/a?format=jpg&name=orig',
      'https://pbs.twimg.com/media/b?format=png&name=orig',
    ]);
  });

  it('adds photos revealed by the user to the matching grid post on return', () => {
    const grid = 'https://x.com/author/media?filter=photo';
    const second = 'https://x.com/author/status/51/photo/2';
    const click = vi.spyOn(HTMLElement.prototype, 'click');
    fixture(`<div role="dialog">
        <img src="https://pbs.twimg.com/media/51-2?format=jpg&amp;name=large">
        <article>${anchor(52, 1)}</article>
      </div><img src="https://pbs.twimg.com/profile_images/author.jpg">`, second);
    const [post] = site(second).discover(document);
    expect(post.id).toBe('51');
    expect(post.images.map((item) => item.position)).toEqual([1]);
    fixture(anchor(51, 1) + anchor(52, 1), grid);
    const posts = site(grid).discover(document);
    expect(posts.map((post) => post.images.length)).toEqual([2, 1]);
    expect(posts[0].images.map((item) => item.position)).toEqual([0, 1]);
    expect(click).not.toHaveBeenCalled();
  });

  it('uses the carousel slots even when only part of the X viewer is loaded or rescanned', () => {
    const url = 'https://x.com/author/status/53/photo/3';
    const slide = (n: number) =>
      `<div data-testid="swipe-to-dismiss"><img src="https://pbs.twimg.com/media/53-${n}?format=jpg&amp;name=large"></div>`;
    fixture(`<div role="dialog"><div aria-roledescription="carousel"><ul role="list">
      <li></li><li>${slide(2)}</li><li></li><li>${slide(4)}</li>
    </ul></div><article>${anchor(54, 1)}</article></div>`, url);
    const adapter = site(url);
    const [post] = adapter.discover(document);
    expect(post.images.map((image) => image.position)).toEqual([1, 3]);

    const first = document.querySelector('li')!;
    first.innerHTML = slide(1);
    const [updated] = adapter.discover(first.querySelector('img')!);
    expect(updated.images.map(({ position }) => position)).toEqual([0, 1, 3]);
    expect(updated.images.map(({ candidates }) => candidates?.[0])).toEqual(
      [1, 2, 4].map((n) => `https://pbs.twimg.com/media/53-${n}?format=jpg&name=orig`),
    );
  });

  it('resolves the original X photo without opening a preview or needing the post mounted', async () => {
    fixture(`<article>${anchor(9, 1)}${anchor(9, 2)}</article>`, 'https://x.com/author');
    const adapter = site('https://x.com/author');
    document.querySelectorAll('img')[1].src += '&signature=private';
    const [photo, signed] = items(adapter.discover(document));
    expect(signed.candidates).toEqual([]);
    const click = vi.spyOn(HTMLElement.prototype, 'click');
    const requests = imageRequests();
    expect(await adapter.resolve(signed, signal)).toEqual({
      kind: 'noHighRes',
      diagnostics: { previewOnly: false, candidateCount: 0 },
    });
    expect(click).not.toHaveBeenCalled();
    expect(requests).not.toHaveBeenCalled();
    document.body.replaceChildren();
    expect(await adapter.resolve(photo, signal)).toEqual({
      kind: 'ready',
      url: 'https://pbs.twimg.com/media/9-1?format=jpg&name=orig',
      width: 2160,
      height: 2688,
      diagnostics: { previewOnly: false, candidateCount: 1 },
    });
    expect(requests).toHaveBeenCalledExactlyOnceWith('https://pbs.twimg.com/media/9-1?format=jpg&name=orig');
  });

  it('groups and filters photos without opening the viewer when the original fails', async () => {
    fixture(
      `<article><div data-testid="tweetText">Morning light</div>${anchor(1, 2)}${anchor(1, 1)}
        <div data-testid="card.wrapper">${anchor(2, 1)}</div><div data-testid="videoPlayer">${anchor(3, 1)}</div>
        <img alt="Author" src="https://pbs.twimg.com/profile_images/profile.jpg"></article>
      <article><time>May 10</time>${anchor(4, 1)}</article>
      <article><div data-testid="promotedIndicator"></div>${anchor(5, 1)}</article>`,
      'https://twitter.com/author',
    );
    const adapter = site('https://twitter.com/author');
    const posts = adapter.discover(document);
    expect(posts.map((p) => p.title)).toEqual(['Morning light', '@author · May 10']);
    expect(posts[0].images.map((i) => i.position)).toEqual([0, 1]);
    const item = items(posts)[1];
    const click = vi.spyOn(HTMLElement.prototype, 'click');
    const requests = imageRequests(false);
    expect(await adapter.resolve(item, signal)).toEqual({
      kind: 'error',
      reason: 'Image request rejected',
      diagnostics: { previewOnly: false, candidateCount: 1 },
    });
    expect(requests).toHaveBeenCalledExactlyOnceWith(
      'https://pbs.twimg.com/media/1-2?format=jpg&name=orig',
    );
    expect(click).not.toHaveBeenCalled();
  });

  it('orders media grid cells visually and groups a repeated post once', () => {
    fixture(
      anchor(3, 2) + anchor(2, 1) + anchor(3, 1) + anchor(3, 1),
      'https://x.com/author/media',
    );
    document.querySelectorAll('a').forEach((element, i) => {
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
        left: [100, 0, 200, 300][i],
        top: 0,
      } as DOMRect);
    });
    const adapter = site('https://x.com/author/media');
    const posts = adapter.discover(document);
    expect(posts.map((post) => post.id)).toEqual(['2', '3']);
    expect(posts[1].images.map((item) => item.position)).toEqual([0, 1]);
    for (const anchor of document.querySelectorAll('a')) {
      expect(anchor.getBoundingClientRect).toHaveBeenCalledTimes(1);
    }
    vi.mocked(document.querySelector('a')!.getBoundingClientRect).mockReturnValue({
      left: 0, top: -100,
    } as DOMRect);
    expect(adapter.discover(document).map((post) => post.id)).toEqual(['3', '2']);
    expect(site('https://x.com/home').context.handle).toBe('X');
  });
});

describe('generic pages', () => {
  it('skips emoji sprites and inline emoji without dropping photos on X fallback pages', () => {
    const page = 'https://x.com/messages';
    const sprite = 'https://abs.twimg.com/responsive-web/client-web/twemoji_sprite.ca6f739f6813696ba.png';
    const photo = 'https://pbs.twimg.com/media/abc?format=jpg&name=large';
    fixture(
      `<img src="${sprite}">
      <img data-src="https://abs-0.twimg.com/emoji/v2/svg/1f600.svg">
      <img src="${photo}" alt="😀">
      <img src="/placeholder.png">`,
      page,
    );
    loaded(document.images[0], sprite);
    loaded(document.images[3], sprite.replace('ca6f739f6813696ba', 'new') + '?v=2');
    const adapter = site(page);
    expect(adapter.discover(document)).toMatchObject([
      { images: [{ thumbnail: photo, position: 0, candidates: [photo] }] },
    ]);
    expect(adapter.discover(document.images[0])).toEqual([]);
  });

  it('recognizes emoji markup and asset paths without matching photo names or query strings', () => {
    const page = 'https://example.test/';
    fixture(
      `<img class="inline emoji" src="/icons/1f600.png">
      <img data-emoji="smile" src="/icons/smile.png">
      <img srcset="/twemoji/72x72/1f600.png 1x">
      <img src="/photos/emoji-art.jpg?tag=/emoji/">
      <img src="/photos/myemoji.png">`,
      page,
    );
    expect(items(site(page).discover(document)).map((item) => item.thumbnail)).toEqual([
      page + 'photos/emoji-art.jpg?tag=/emoji/',
      page + 'photos/myemoji.png',
    ]);
  });

  it('refreshes shared image headings and links on each scan', () => {
    const base = 'https://example.test/';
    fixture(
      `<article id="album"><h2><a href="/spring">Spring</a></h2>
        <time datetime="2026-03-20"></time>
        <img src="/a.jpg"><img src="/b.jpg">
        <figure><img src="/c.jpg"><figcaption>Lake</figcaption></figure>
      </article>
      <figure id="coast"><img src="/d.jpg"><figcaption>Coast</figcaption></figure>`,
      base,
    );
    const adapter = site(base);
    const [album, coast] = adapter.discover(document);
    expect(album.postedAt).toBe('2026-03-20');
    expect(coast.postedAt).toBeUndefined();
    expect(album).toMatchObject({ id: 'album', title: 'Spring' });
    expect(album.images).toHaveLength(3);
    expect(coast).toMatchObject({ id: 'coast', title: 'Coast' });

    const link = document.querySelector('a')!;
    link.textContent = 'Summer';
    link.href = '/summer';
    const [updated] = adapter.discover(document);
    expect(updated).toMatchObject({ id: 'album', title: 'Summer' });
    expect(updated.images).toEqual(album.images);
    document.querySelector('article')!.removeAttribute('id');
    expect(adapter.discover(document)[0].id).toBe('example.test/summer');
    link.href = '/fall?signature=private';
    expect(adapter.discover(document)[0].id).toBe('example.test/fall');
  });

  it('collects the whole creator homepage and downloads signed images as shown', async () => {
    const home = 'https://www.patreon.com/cw/Creator';
    const cdn = 'https://c10.patreonusercontent.com/4/patreon-media/p/';
    const avatar = cdn + 'user/1/avatar.png?token-hash=private';
    const cover = cdn + 'campaign/2/banner.jpg?token-hash=private';
    const photo = cdn + 'post/3/abc/small/image.png?token-hash=private&token-time=456';
    fixture(
      `<nav><img alt="" class="avatar" src="${avatar}"><img alt="" src="${avatar}"></nav>
      <main>
        <picture><img alt="" aria-hidden="true" src="${cover}"></picture>
        <a href="/posts/story-3" data-preview-only="true"><img alt="" src="${photo}"></a>
      </main>`,
      home,
    );
    const adapter = site(home);
    const images = items([...adapter.discover(document), ...adapter.discover(document)]);
    expect(images.map((image) => image.thumbnail)).toEqual([avatar, cover, photo]);
    const requests = imageRequests();
    document.body.replaceChildren();
    for (const image of images) {
      expect(await adapter.resolve(image, signal)).toMatchObject({
        kind: 'ready',
        url: image.thumbnail,
        diagnostics: { previewOnly: false, candidateCount: 1 },
      });
    }
    expect(requests.mock.calls.flat()).toEqual([avatar, cover, photo]);
  });

  it('includes small, decorative, lazy and out-of-main images without chasing originals', async () => {
    const base = 'https://news.example.test/story';
    const { origin } = new URL(base);
    fixture(
      `<nav><img alt="Home" src="${origin}/nav.png"></nav>
      <main><article id="entry"><h2>Stone and sunlight</h2>
        <a href="/original.jpg" data-full-src="/full.jpg">
          <img alt="Courtyard" data-original="/other.jpg" src="/preview.jpg">
        </a>
        <picture>
          <source srcset="${origin}/low.webp 400w, ${origin}/high.webp 2200w">
          <img alt="Archway" src="${origin}/middle.webp">
        </picture>
        <a href="/read-more"><img alt="Staircase" data-src="/lazy.jpg"></a>
        <img alt="Publisher" src="${origin}/logo.png"><img alt="Pixel" width="1" src="${origin}/tiny.gif">
        <div class="advertisement"><img alt="Offer" src="${origin}/ad.png"></div>
        <img alt="" src="${origin}/decoration.png" role="presentation">
        <img data-lazy-src="/deferred.jpg"><img data-original="/only.jpg">
        <img src="javascript:alert(1)"><img src="file:///local.jpg"><img>
      </article></main>
      <footer><img alt="" src="/footer.png"></footer>`,
      base,
    );
    loaded(document.querySelector('picture img')!, origin + '/low.webp', 400, 200);
    const adapter = site(base);
    const posts = adapter.discover(document);
    expect(posts[1].title).toBe('Stone and sunlight');
    const images = items([...posts, ...adapter.discover(document)]);
    expect(images.map((item) => new URL(item.thumbnail).pathname)).toEqual([
      '/nav.png',
      '/footer.png',
      '/preview.jpg',
      '/low.webp',
      '/lazy.jpg',
      '/logo.png',
      '/tiny.gif',
      '/ad.png',
      '/decoration.png',
      '/deferred.jpg',
      '/only.jpg',
    ]);
    const requests = imageRequests();
    for (const item of images) {
      expect(item.candidates).toEqual([item.thumbnail]);
      expect(await adapter.resolve(item, signal)).toMatchObject({ kind: 'ready', url: item.thumbnail });
    }
    expect(requests.mock.calls.flat()).toEqual(images.map((item) => item.thumbnail));
    expect(adapter.context.handle).toBe('news.example.test');
  });
  it('keeps two uses of the same image in separate posts and ignores volatile parameters', () => {
    const base = 'https://example.test/';
    fixture(
      `<main>
        <article><h2>First</h2><img alt="Lake" src="${base}photo.jpg?v=1"></article>
        <article><h2>Second</h2><img alt="Lake" src="${base}photo.jpg?v=2"></article>
      </main>`,
      base,
    );
    const adapter = site(base);
    const posts = adapter.discover(document);
    document.querySelector('img')!.src = '/photo.jpg?v=3';
    const images = items([...posts, ...adapter.discover(document)]);
    expect(images).toHaveLength(2);
    expect(images[0].thumbnail).toContain('v=3');
  });

  it('distinguishes images served by one endpoint without storing their queries in item keys', () => {
    const base = 'https://example.test/';
    const first = base + 'render?asset=lake&signature=private';
    const second = base + 'render?asset=sky&signature=private';
    fixture(`<img src="${first}"><img src="${second}"><img src="${first}">`, base);
    const adapter = site(base);
    const images = items([...adapter.discover(document), ...adapter.discover(document)]);
    expect(images.map((image) => image.thumbnail)).toEqual([first, second]);
    expect(images.every((image) => !image.key.includes('private'))).toBe(true);
  });

  it('keeps distinct responsive images that share a fallback while they load', () => {
    const base = 'https://example.test/';
    fixture(
      `<img src="/placeholder.png" srcset="/lake.jpg 1x, /lake-large.jpg 2x">
      <img src="/placeholder.png" srcset="/hill.jpg 1x, /hill-large.jpg 2x">`,
      base,
    );
    const adapter = site(base);
    const pending = adapter.discover(document);
    loaded(document.images[0], base + 'lake.jpg');
    loaded(document.images[1], base + 'hill.jpg');
    const images = items([...pending, ...adapter.discover(document)]);
    expect(images.map((image) => image.thumbnail)).toEqual([base + 'lake.jpg', base + 'hill.jpg']);
  });

  it('uses a single source when only a source set is available', () => {
    const base = 'https://example.test/';
    const sources = '/resize/width=400,quality=90/file.jpg?v=2 1x,/large.jpg 2x';
    fixture(`<main><img alt="Lake" srcset="${sources}"></main>`, base);
    const image = site(base).discover(document)[0].images[0];
    expect(image.thumbnail).toBe(base + 'resize/width=400,quality=90/file.jpg?v=2');
    expect(image.candidates).toEqual([image.thumbnail]);
  });
});
