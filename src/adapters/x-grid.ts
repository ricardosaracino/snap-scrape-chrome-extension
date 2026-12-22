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
    legacy?: Tweet;
    extended_entities?: { media?: unknown };
    entities?: { media?: unknown };
    media?: unknown;
  }

  interface Props extends Tweet {
    tweet?: Tweet;
    status?: Tweet;
    tweetId?: string;
    tweet_results?: { result?: Tweet };
    itemContent?: { tweet_results?: { result?: Tweet } };
  }

  interface Fiber {
    memoizedProps?: Props;
    alternate?: Fiber;
    return?: Fiber;
  }

  function photos(props: Props | undefined, id: string) {

    if (!props || (props.tweetId && props.tweetId !== id)) {
      return;
    }

    const tweet =
      props.tweet ??
      props.status ??
      props.itemContent?.tweet_results?.result ??
      props.tweet_results?.result ??
      props;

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

  for (const anchor of document.querySelectorAll<HTMLAnchorElement>('a[href*="/photo/1"]')) {
    const id = anchor.pathname.match(/^\/[^/]+\/status\/(\d+)\/photo\/1\/?$/)?.[1];

    if (!id || !wanted.has(id)) {
      continue;
    }

    const keys = Object.keys(anchor);

    const props = keys.find((name) => name.startsWith('__reactProps$'));

    const fiber = keys.find((name) => name.startsWith('__reactFiber$'));

    let urls = props ? photos(Reflect.get(anchor, props), id) : undefined;

    let node: Fiber | undefined = fiber ? Reflect.get(anchor, fiber) : undefined;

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
