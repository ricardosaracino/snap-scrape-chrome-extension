import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, sep } from 'node:path';
import { build } from 'esbuild';

const manifestText = await readFile('src/manifest.json', 'utf8');

export const manifest = JSON.parse(manifestText);

const copies = new Map([
  ['LICENSE.txt', 'LICENSE.md'],
  ['Open-Sans-LICENSE.txt', 'node_modules/@fontsource-variable/open-sans/LICENSE'],
]);

for (const icon of [
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
]) {
  assert.match(icon, /^icons\/[\w-]+\.png$/);
  copies.set(icon, 'src/' + icon);
}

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
  target: 'chrome' + manifest.minimum_chrome_version,
  loader: { '.woff2': 'file' },
  assetNames: 'fonts/[name]',
  plugins: [
    {
      name: 'open-sans',
      setup(builder) {

        // Keep Fontsource's variable weights and Unicode subsets under the standard family name.
        builder.onLoad(
          { filter: /@fontsource-variable[\\/]open-sans[\\/]index\.css$/ },
          async ({ path }) => ({
            loader: 'css',
            resolveDir: dirname(path),
            contents: (await readFile(path, 'utf8')).replaceAll('Open Sans Variable', 'Open Sans'),
          }),
        );
      },
    },
  ],
  legalComments: 'none',
});

const panel = await readFile('src/panel/panel.html', 'utf8');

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

const generated = {
  'manifest.json': manifestText,
  'panel.html': panel.replace('src="index.ts"', 'src="panel.js"'),
  'privacy.html': privacy.replace('<!-- privacy-policy -->', () => policy),
};

await Promise.all([
  ...[...copies].map(([path, source]) => copyFile(source, 'dist/' + path)),
  ...Object.entries(generated).map(([path, contents]) => writeFile('dist/' + path, contents)),
]);

// Package only the artifacts of this build, even if dist contains stale files.
export const outputs = [
  ...Object.keys(metafile.outputs).map((path) => relative('dist', path).split(sep).join('/')),
  ...copies.keys(),
  ...Object.keys(generated),
];
