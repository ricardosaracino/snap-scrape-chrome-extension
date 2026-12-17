import { generic } from './generic';
import { patreon } from './patreon';
import { twitter } from './x';

export function choose(url: URL) {

  if (!generic.match(url)) {
    throw new Error('Unsupported page');
  }

  const adapter = [patreon, twitter].find((site) => site.match(url))?.create(url);

  if (adapter?.supported) {
    return adapter;
  }

  // Keep sign-in notices on known sites even outside their dedicated feeds.
  return { ...generic.create(url), notice: adapter?.notice };
}
