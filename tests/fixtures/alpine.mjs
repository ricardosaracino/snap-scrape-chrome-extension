// Original vector scenes for the local screenshot gallery. A fixed seed keeps
// the same ridgelines, cloud shapes and shorelines on every run.
const palettes = [
  '33306a f07175 ffd488 fff0ae b54b68 672f5a 341f4a 100f2c',
  '05214f 1577a2 aee5db f5fbc7 3379a1 21517a 123758 061731',
  '39215c b95488 fba485 ffdaac a44582 633374 322359 151032',
  '165955 77c897 f3e898 fffbc2 579c80 205966 0b3e48 06222a',
  'bc4d3d f7a639 ffe599 fff1be cd6f3e 843b3d 53273e 251930',
  '111243 364fa3 eaa8ca fff3c6 625897 3c3b84 1a225e 0a0f31',
  '386f96 db9292 fcd2a6 fff4ce 826886 493e68 252d52 0d182e',
  '0b183a 076878 71edc4 ddffe6 177482 155578 0c3257 06162b',
];

export function landscape(index) {
  let seed = 1271 + index * 8849;
  const rand = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
  const colors = palettes[(index + Math.floor(index / 5) * 2) % palettes.length];
  const [blue, mid, light, sun, haze, peak, hill, ink] = colors.split(' ').map(c => '#' + c);
  const gradient = (id, a, b, c) => `<linearGradient id="${id}" x2="0" y2="1">
    <stop stop-color="${a}"/><stop offset=".6" stop-color="${b}"/><stop offset="1" stop-color="${c}"/>
  </linearGradient>`;
  const discX = index % 2 ? 105 + rand(110) : 280 + rand(94);
  const discY = 102 + rand(103);
  const radius = 34 + rand(45);

  function mountain(x, y, width, color, snow) {
    const side = (dir) => Array.from({ length: 16 }, (_, i) =>
      `L${x + dir * ((i + 1) * width / 16 + rand(18))} ${y + (310 - y) * (i + 1) / 16 + rand(16) - 5}`);
    const west = side(-1).reverse().join('');
    const east = side(1).join('');
    const ridge = `M${x} ${y}`;
    const divide = `l12 22 -5 -2 24 26 -9 -1 16 27 -4 -1 38 52 -9 -1 63 80 35 46`;
    return `<g fill="${color}">
      <path d="${ridge}${east}V320H${x - width}${west}Z"/>
      ${snow ? `<path fill="${light}" opacity=".39" d="${ridge}${east}V325H${x + 161}Z"/>
      <path fill="${light}" d="${ridge}l-69 72 46 -32 -7 19 30 -27 19 21 -11 -25 44 24Z"/>
      <path opacity=".85" d="${ridge}${divide}Z"/>
      <path fill="${sun}" opacity=".9" d="${ridge}l19 22 -6 -1 50 32 -24 -19 36 12Z"/>` : ''}
    </g>`;
  }

  function bank(side, y, width, color) {
    const slope = (x) => y + x * (324 - y) / width;
    const trees = repeat(Math.floor(width / 4), i => {
      const x = i * 4;
      return `<use href="#fir" transform="translate(${x} ${slope(x) + 6}) scale(${(.12 + rand(70) / 100 * (1 - x / width)).toFixed(2)})"/>`;
    });
    return `<g fill="${color}" transform="${side ? 'translate(480 0) scale(-1 1)' : ''}">
      <path d="M0 ${y}L${width} 324H0Z"/>${trees}</g>`;
  }

  const hut = `<g transform="translate(${index % 2 ? 348 : 81} 304)">
    <path fill="${ink}" d="M-45 18v-26h7v-14h6v10h25l15-19 35 31h-6v18Z"/>
    <path fill="${peak}" d="M-52 0l17-26H9L-11 0Z"/>
    <path fill="${light}" d="M-52 0l17-26H9l-3 4h-40ZM8-29l36 29h-5L8-24 -11 0Z"/>
    <path fill="${sun}" d="M2 1h9v14H2zM15 1h9v14h-9zM-35 5h11v7h-11zM9-12h7v7H9z"/>
  </g>`;
  const sail = `<g transform="translate(${142 + rand(180)} ${361 + rand(58)})">
    <path fill="${ink}" d="M-22 0h52l-10 7h-35Z"/>
    <path fill="${sun}" d="M0-68v64h-20Z"/><path fill="${light}" d="M3-56v52h28Z"/>
  </g>`;
  const mainPeak = index % 2 ? 310 + rand(108) : 82 + rand(112);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 480 480">
    <defs>
      ${gradient('sky', blue, mid, light)}${gradient('lake', light, mid, hill)}
      <clipPath id="horizon"><rect width="480" height="310"/></clipPath>
      <path id="fir" d="M0 -100l-8 24 4-2 -12 20 8-3 -13 22 10-3 -15 22 11-3 -17 23 30-7v12h4V-7L32 0 15-23l11 3 -15-22 10 3 -13-22 8 3 -12-20 4 2Z"/>
    </defs>
    <rect width="480" height="315" fill="url(#sky)"/>
    ${repeat(62, () => `<circle cx="${rand(480)}" cy="${rand(125)}" r="${rand(12) / 10 + .3}" fill="white" opacity=".6"/>`)}
    <circle fill="${sun}" opacity=".13" cx="${discX}" cy="${discY}" r="${radius + 15}"/>
    <circle fill="${sun}" cx="${discX}" cy="${discY}" r="${radius}"/>
    ${repeat(12, () => `<path transform="translate(${rand(620) - 150} ${rand(165) + 38}) scale(${.3 + rand(14) / 10})"
      fill="${light}" opacity=".45" d="M0 0l35-4 26-7 21 1 13-5 19 3 11 6 36 2 16 4Z"/>`)}
    <g id="land" clip-path="url(#horizon)">
      ${repeat(6, i => mountain(i * 105 - 22, 165 + rand(110), 100 + rand(140), haze, false))}
      ${mountain(mainPeak, 72 + rand(109), 245 + rand(105), peak, true)}
      ${mountain(480 - mainPeak, 191 + rand(73), 233, hill, false)}
      ${bank(false, 206 + rand(84), 170 + rand(110), hill)}
      ${bank(true, 220 + rand(80), 141 + rand(129), hill)}
    </g>
    <rect y="310" width="480" height="170" fill="url(#lake)"/>
    <use href="#land" opacity=".52" transform="translate(0 620) scale(1 -1)"/>
    ${repeat(67, () => `<rect x="${rand(480)}" y="${310 + rand(166)}" width="${rand(68) + 5}" height="${rand(3) + 1}" fill="${light}" opacity=".32"/>`)}
    ${repeat(39, () => `<rect x="${discX + rand(68) - 54}" y="${310 + rand(170)}" width="${rand(36) + 5}" height="2" fill="${sun}" opacity=".82"/>`)}
    ${bank(false, 245 + rand(60), 100 + rand(103), ink)}
    ${bank(true, 230 + rand(80), 115 + rand(90), ink)}
    ${index % 3 === 0 ? hut : index % 3 === 1 ? sail : ''}
    <g fill="${ink}">
      <path d="M0 368Q148 480 267 451T480 392v90H0Z"/>
      ${repeat(19, i => {
    const x = i % 2 ? rand(145) : 480 - rand(126);
    const scale = ((1 - Math.min(x, 480 - x) / 150) * rand(220) / 100 + .14).toFixed(2);
    return `<use href="#fir" transform="translate(${x} ${474 - rand(38)}) scale(${scale})"/>`;
  })}
      ${repeat(3, i => `<path transform="translate(${discX - 63 + 26 * i} ${discY - 43 - rand(19)})" d="M-11-4Q-4-4 0 0Q3-5 11-5Q2-2 0 4Q-3-1-11-4Z"/>`)}
    </g>
  </svg>`;
}
