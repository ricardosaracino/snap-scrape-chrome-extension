import { copyFile, glob, mkdir, readFile, writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import { build } from 'esbuild';

await mkdir('dist/icons', { recursive: true });

const { metafile } = await build({
  entryPoints: {
    worker: 'src/worker/index.ts',
    content: 'src/content.ts',
    panel: 'src/panel/index.ts',
    styles: 'src/panel/styles.css',
    privacy: 'src/panel/privacy.css',
  },
  outdir: 'dist',
  bundle: true,
  metafile: true,
  minify: true,
  target: 'chrome141',
  loader: { '.woff2': 'file' },
  assetNames: 'fonts/[name]',
  legalComments: 'none',
});

// Package only the artifacts of this build, even if dist contains stale files.
export const outputs = Object.keys(metafile.outputs).map((path) =>
  relative('dist', path).split(sep).join('/'),
);

await copyFile('src/manifest.json', 'dist/manifest.json');

const panel = await readFile('src/panel/panel.html', { encoding: 'utf8' });

await writeFile('dist/panel.html', panel.replace('src="index.ts"', 'src="panel.js"'));

const privacy = await readFile('src/panel/privacy.html', 'utf8');

// The policy uses headings, paragraphs and inline HTTPS links.
const policy = (await readFile('PRIVACY.md', 'utf8'))
  .trim()
  .split(/\r?\n\r?\n/)
  .map((block) => {

    const tag = block.startsWith('# ') ? 'h1' : block.startsWith('## ') ? 'h2' : 'p';

    const text = block
      .replace(/^#{1,2} /, '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replace(
        /\[([^\]]+)\]\((https:\/\/[^\s"()]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
      );

    return `<${tag}>${text}</${tag}>`;
  })
  .join('\n');

await writeFile(
  'dist/privacy.html',
  privacy.replace('<!-- privacy-policy -->', () => policy),
);

await copyFile('LICENSE.md', 'dist/LICENSE.txt');

await copyFile('node_modules/@fontsource-variable/open-sans/LICENSE', 'dist/Open-Sans-LICENSE.txt');

for await (const icon of glob('icons/*.png', { cwd: 'src' })) {
  await copyFile(`src/${icon}`, `dist/${icon}`);
}
