// the site of a metropolis that does not exist, to measure without bothering
// anyone. three pages: one that is always the same, one that gets heavier in the
// second version, and the news, which open with one of three pictures by chance.
//
//   node examples/sevre-et-loire/site.mjs [--port 3201] [--version 1]
//
// everything else is generated from fixed seeds, so the same version sends the
// same bytes every time.

import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import { crc32, deflateSync } from 'node:zlib';

const { values } = parseArgs({
  options: { port: { type: 'string', default: '3201' }, version: { type: 'string', default: '1' } },
});
const port = Number(values.port);
const second = values.version === '2';
const elsewhere = `http://127.0.0.1:${port + 1}`;

function random(seed) {
  let state = seed;
  return () => (state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 4_294_967_296;
}

const WORDS = 'dossier piece usager mairie acte copie extrait demande delai agent guichet date lieu nom statut'.split(' ');

/** a script of about `bytes` bytes that defines helpers and calls a few of them. */
function script(seed, bytes, then = '') {
  const next = random(seed);
  const word = () => WORDS[Math.floor(next() * WORDS.length)];
  let text = '"use strict";\n';
  for (let index = 0; text.length < bytes - then.length - 1; index += 1) {
    text += `function ${word()}_${word()}_${index}(a, b) { return a ? (b ?? ${Math.floor(next() * 1e6)}) + "${word()} ${word()}" : null; }\n`;
  }
  return `${text}${then}\n`;
}

function stylesheet(seed, bytes) {
  const next = random(seed);
  let text = `:root { --encre: #1d2b36; --fond: #fbfaf6; }
body { margin: 0; font: 17px/1.55 Georgia, serif; color: var(--encre); background: var(--fond); }
header, main, footer { max-width: 62rem; margin: 0 auto; padding: 1.5rem; }
nav a { margin-right: 1.25rem; color: inherit; }
img, video { display: block; width: 100%; height: auto; }
label { display: block; margin: 1rem 0 0.25rem; }
input, select, button { font: inherit; padding: 0.5rem; }
`;
  for (let index = 0; text.length < bytes; index += 1) {
    text += `.bloc-${index} { padding: ${Math.floor(next() * 40)}px; border-top: 1px solid #${Math.floor(next() * 0xffffff).toString(16).padStart(6, '0')}; }\n`;
  }
  return text;
}

/** a picture that does not compress, so its weight is its pixels. */
function picture(seed, width, height) {
  const next = random(seed);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let index = 0; index < rows.length; index += 1) {
    rows[index] = index % (width * 3 + 1) === 0 ? 0 : 150 + Math.floor(next() * 90);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const page = (title, body) => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title} - Métropole de Sèvre-et-Loire</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/css/site.css">
</head>
<body>
<header><strong>Métropole de Sèvre-et-Loire</strong>
<nav><a href="/">Accueil</a><a href="/demarches/acte-naissance">Acte de naissance</a><a href="/actualites">Actualités</a></nav></header>
<main><h1>${title}</h1>
${body}
</main>
<footer>Site fictif, écrit pour être mesuré.</footer>
<script src="/js/app.js"></script>
</body>
</html>`;

const list = (seed, count) => {
  const next = random(seed);
  const word = () => WORDS[Math.floor(next() * WORDS.length)];
  return `<ul>${Array.from({ length: count }, () => `<li><a href="/">${word()} ${word()} ${word()}</a></li>`).join('')}</ul>`;
};

// sorts and rebuilds a list, so that there is script time to measure.
const WORK = `const lignes = Array.from({ length: 20000 }, (_, i) => ((i * 7919) % 20011).toString(36)).sort();
document.querySelector('footer').dataset.lignes = lignes.length;`;

const text = (type, body) => [`text/${type}; charset=utf-8`, body];
const html = (title, body) => text('html', page(title, body));

const FRONT_PICTURES = [picture(10, 640, 360), picture(13, 610, 343), picture(14, 660, 371)];

const pages = {
  '/': html('Accueil', `<img src="/img/bandeau.png" alt="Les quais de Sèvre">\n${list(1, 90)}`),
  '/demarches/acte-naissance': html(
    'Demander un acte de naissance',
    `<p>La demande est gratuite. Le délai moyen est de trois jours ouvrés.</p>
<form><label>Nom <input name="nom"></label><label>Date de naissance <input type="date" name="date"></label>
<label>Type d'acte <select name="type"><option>Copie intégrale</option><option>Extrait avec filiation</option></select></label>
<p><button type="button">Continuer</button></p></form>
${list(2, 60)}
<img src="/img/exemple-acte.png" alt="Exemple d'acte">
<script src="/js/formulaire.js"></script>${second ? '\n<script src="/js/dates-toutes-langues.js"></script>' : ''}
<script src="${elsewhere}/mesure-audience.js"></script>`,
  ),
  '/actualites': html(
    'Actualités',
    `<p>Le nouveau pont ouvre le 14 septembre.</p>
<img src="/img/a-la-une.png" alt="Le pont vu du quai nord">
${list(3, 140)}
<iframe src="${elsewhere}/carte" title="Carte du chantier" width="600" height="300"></iframe>
<script src="${elsewhere}/mesure-audience.js"></script>`,
  ),
  '/css/site.css': text('css', stylesheet(4, 28_000)),
  '/js/app.js': text('javascript', script(5, 380_000, WORK)),
  '/js/formulaire.js': text('javascript', script(6, 142_000)),
  '/js/dates-toutes-langues.js': text('javascript', script(7, 184_000)),
  '/img/bandeau.png': ['image/png', picture(8, 520, 240)],
  '/img/exemple-acte.png': ['image/png', picture(9, 480, 300)],
  '/img/a-la-une.png': () => ['image/png', FRONT_PICTURES[Math.floor(Math.random() * FRONT_PICTURES.length)]],
};

const thirdParty = {
  '/mesure-audience.js': text('javascript', script(11, 61_000)),
  '/carte': text('html', `<!doctype html><title>Carte</title><script src="/carte.js"></script>`),
  '/carte.js': text('javascript', script(12, 93_000)),
};

const serve = (routes) => (request, response) => {
  const route = routes[new URL(request.url, 'http://x').pathname];
  if (route === undefined) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    return response.end('404');
  }
  const [type, body] = typeof route === 'function' ? route() : route;
  response.writeHead(200, {
    'content-type': type,
    'content-length': Buffer.byteLength(body),
    'cache-control': type.startsWith('text/html') ? 'no-cache' : 'max-age=3600',
  });
  response.end(body);
};

createServer(serve(pages)).listen(port, '127.0.0.1');
createServer(serve(thirdParty)).listen(port + 1, '127.0.0.1');
console.log(`version ${second ? 2 : 1}: http://localhost:${port}/demarches/acte-naissance`);
