// The longest edge of a photo fills the square tile, including for portraits.
const previewSizes = new Map([
  ['small', 680],
  ['medium', 1200],
  ['large', 2048],
]);

export function xPhotoUrl(value: string | undefined) {

  const media = typeof value === 'string' && URL.parse(value);

  if (
    !media ||
    media.protocol !== 'https:' ||
    media.username ||
    media.password ||
    !['pbs.twimg.com', 'pbs.twimg.com.'].includes(media.host) ||
    !media.pathname.startsWith('/media/')
  ) {
    return;
  }

  return media;
}

// Only change the size of ordinary, unsigned X photo URLs.
export function canResizeXPhoto(media: URL) {

  return (
    /^\/media\/[\w-]+$/.test(media.pathname) &&
    media.searchParams.has('name') &&
    [...media.searchParams.keys()].every((key) => key === 'format' || key === 'name')
  );
}

export function xPreviewSources(thumbnail: string) {

  const media = xPhotoUrl(thumbnail);

  if (!media || !canResizeXPhoto(media)) {
    return;
  }

  const name = media.searchParams.get('name')!;

  const size =
    previewSizes.get(name) ?? (name === 'thumb' ? 150 : Number(name.match(/^(\d+)x\1$/)?.[1]));

  if (!size) {
    return;
  }

  const sources = [thumbnail + ' ' + size + 'w'];

  for (const [variant, pixels] of previewSizes) {
    if (pixels > size) {
      media.searchParams.set('name', variant);
      sources.push(media.href + ' ' + pixels + 'w');
    }
  }

  return sources.length > 1 ? sources.join(', ') : undefined;
}
