export const xHosts = ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'];

export interface GridRequest {
  type: 'gridPhotos';
  ids: string[];
}

export interface GridPhotos {
  id: string;
  urls: string[];
}

// Runs in the page world. A media grid tile can render only its first photo while
// the component still has the post's other photo entities. Never open the tile.
export function readGridPhotos(ids: string[]): GridPhotos[] {

  interface Tweet {
    id_str?: string;
    rest_id?: string;
    tweet?: Tweet;
    legacy?: Tweet;
    extended_entities?: { media?: unknown };
    entities?: { media?: unknown };
    media?: unknown;
  }

  interface State {
    entities?: { tweets?: { entities?: Record<string, Tweet> } };
  }

  interface Provider {
    store?: { getState(): State };
  }

  interface Props extends Tweet, Provider {
    value?: Provider;
    status?: Tweet;
    tweetId?: string;
    tweet_results?: { result?: Tweet };
    itemContent?: { tweet_results?: { result?: Tweet } };
  }

  interface Fiber {
    memoizedProps?: Props;
    dependencies?: { firstContext?: { memoizedValue?: Provider } };
    alternate?: Fiber;
    return?: Fiber;
  }

  // The Photos grid can give a tile just its cover and post ID. The shared
  // provider sits above the grid, much higher than the tile's own components.
  const visited = new Set<Fiber>();

  function findTweets(node?: Fiber) {

    for (; node && !visited.has(node); node = node.return) {
      visited.add(node);

      const props = node.memoizedProps;

      const store =
        props?.value?.store ??
        props?.store ??
        node.dependencies?.firstContext?.memoizedValue?.store;

      if (typeof store?.getState !== 'function') {
        continue;
      }

      try {

        const tweets = store.getState()?.entities?.tweets?.entities;

        if (tweets) {
          return tweets;
        }

      } catch {
        // A provider can be unavailable while X replaces the timeline.
      }
    }

    return;
  }

  function photos(props: Props | undefined, id: string) {

    if (!props || (props.tweetId && props.tweetId !== id)) {
      return;
    }

    const result =
      props.tweet ??
      props.status ??
      props.itemContent?.tweet_results?.result ??
      props.tweet_results?.result ??
      props;

    const tweet = result.tweet ?? result;

    const post = tweet.legacy ?? tweet;

    if ((tweet.rest_id && tweet.rest_id !== id) || (post.id_str && post.id_str !== id)) {
      return;
    }

    for (const media of [
      post.extended_entities?.media,
      post.entities?.media,
      post.media,
      props.media,
    ]) {
      if (!Array.isArray(media) || media.length < 2) {
        continue;
      }

      const urls = media
        .filter((file) => file?.type === 'photo' && typeof file.media_url_https === 'string')
        .map((file) => file.media_url_https);

      if (urls.length > 1) {
        return urls;
      }
    }

    return;
  }

  const wanted = new Set(ids);

  const results: GridPhotos[] = [];

  let tweets: Record<string, Tweet> | undefined;

  for (const anchor of document.querySelectorAll<HTMLAnchorElement>('a[href*="/photo/1"]')) {
    const id = anchor.pathname.match(/^\/[^/]+\/status\/(\d+)\/photo\/1\/?$/)?.[1];

    if (!id || !wanted.has(id)) {
      continue;
    }

    const keys = Object.keys(anchor);

    const props = keys.find((name) => name.startsWith('__reactProps$'));

    const fiber = keys.find((name) => name.startsWith('__reactFiber$'));

    let node: Fiber | undefined = fiber ? Reflect.get(anchor, fiber) : undefined;

    // Read one snapshot per scan and look up only IDs with matching grid links.
    tweets ??= findTweets(node);

    let urls =
      photos(tweets?.[id], id) ?? (props ? photos(Reflect.get(anchor, props), id) : undefined);

    // A reused link can point at the previous render of its component.
    for (let depth = 0; node && !urls && depth < 24; depth++, node = node.return) {
      urls = photos(node.memoizedProps, id) ?? photos(node.alternate?.memoizedProps, id);
    }

    if (urls) {
      results.push({ id, urls });
      wanted.delete(id);

      if (!wanted.size) {
        break;
      }
    }
  }

  return results;
}
