import {
  createServer,
  type OutgoingHttpHeaders,
  type RequestListener,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

export { browserInstalled } from './browser.js';

// the tests assert against these, so a change to the markup below is a change
// to the expectations.
export const FIXTURE_DOM_NODES = 13;
export const FIXTURE_SCRIPT_BYTES = 4096;
export const FIXTURE_THIRD_PARTY_BYTES = 2048;
/** how long the script of `/busy` keeps the main thread. */
export const FIXTURE_BUSY_MS = 80;
/** what `/large.bin` declares, and what it sends before it stops. */
export const FIXTURE_LARGE_BYTES = 5_000_000;
export const FIXTURE_LARGE_SENT_BYTES = 65_536;
export const FIXTURE_BROKEN_PICTURE_BYTES = 90_000;

const html = (body: string) => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>Fixture</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
${body}
</body>
</html>`;

const CUT_SHORT = `<script>
for (const path of ['/large.bin', '/stream']) {
  const stop = new AbortController();
  fetch(path, { signal: stop.signal })
    .then((response) => response.body.getReader().read())
    .then(() => stop.abort());
}
</script>`;

function send(response: ServerResponse, type: string, body: string, headers: OutgoingHttpHeaders = {}): void {
  response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', ...headers });
  response.end(body);
}

/** declares five megabytes, sends sixty-four kilobytes, and waits to be hung up on. */
function sendPartOfLarge(response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': FIXTURE_LARGE_BYTES });
  response.write(Buffer.alloc(FIXTURE_LARGE_SENT_BYTES));
}

/** never says how long it will be, and never ends. */
function sendStream(response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
  response.write('s'.repeat(4_096));
}

/** says it is a picture, begins with bytes no picture begins with, and never gets to the end. */
function sendBrokenPicture(response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'image/png', 'content-length': FIXTURE_BROKEN_PICTURE_BYTES });
  response.write(Buffer.alloc(2_048, 7));
}

export interface FixtureSite {
  origin: string;
  /** every request either server received, in order: `GET /path`, or `GET elsewhere/path`. */
  asked: string[];
  /** by path, what the last answer put on the wire: its headers and its body. */
  written: Map<string, number>;
  close: () => Promise<void>;
}

async function listen(handler: RequestListener): Promise<{ server: Server; port: number }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: (server.address() as AddressInfo).port };
}

function close(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
}

/**
 * two origins on one host: the service on `localhost`, and a third party on
 * `127.0.0.1`, which chromium treats as another site and loads in a process of
 * its own when it is framed.
 */
export async function startFixtureSite(): Promise<FixtureSite> {
  const asked: string[] = [];
  const written = new Map<string, number>();

  const thirdParty = await listen((request, response) => {
    asked.push(`${request.method} elsewhere${request.url}`);
    if (request.url === '/large.bin') return sendPartOfLarge(response);
    if (request.url === '/stream') return sendStream(response);
    if (request.url === '/broken.png') return sendBrokenPicture(response);
    if (request.url === '/home') return send(response, 'text/html', html('<script src="/tag.js"></script>'));
    if (request.url === '/frame') return send(response, 'text/html', html(`${CUT_SHORT}<img src="/broken.png" alt="">`));
    return send(response, 'text/javascript', `/*${'t'.repeat(FIXTURE_THIRD_PARTY_BYTES - 4)}*/`);
  });
  const elsewhere = `http://127.0.0.1:${thirdParty.port}`;

  const pages: Record<string, string> = {
    '/': `<header><h1>Fixture</h1></header>
<main><p>Un</p><p>Deux</p></main>
<script src="/app.js"></script>
<script src="${elsewhere}/tag.js"></script>`,
    '/busy': `<script>const until = performance.now() + ${FIXTURE_BUSY_MS}; while (performance.now() < until) {}</script>`,
    // every metric has something to read here. the script does the same work
    // each time, unlike the one of `/busy`, which watches the clock.
    '/work': `<ul></ul><script>
const words = Array.from({ length: 60000 }, (_, i) => ((i * 7919) % 60013).toString(36));
words.sort();
const list = document.querySelector('ul');
for (const word of words.slice(0, 1500)) list.append(Object.assign(document.createElement('li'), { textContent: word }));
</script>
<script src="${elsewhere}/tag.js"></script>`,
    '/cut': CUT_SHORT,
    '/broken-picture': '<img src="/broken.png" alt="">',
    // one of each kind of answer the browser reports in its own way.
    '/answers': `<link rel="prefetch" href="/ahead.js">
<script src="/app.js"></script><script src="/zipped.js"></script><script src="/chunked.js"></script>
<script src="/revalidated.js"></script><img src="/broken.png" alt=""><img src="/noise.png" alt="">
<script>fetch('/none'); fetch('/large.bin', { method: 'HEAD' }); fetch('/missing'); fetch('/empty');</script>`,
    '/open': '<script>fetch("/stream?session=s3cr3t")</script>',
    '/framed': `<iframe src="${elsewhere}/frame"></iframe>`,
    '/private': '<script src="/app.js?session=s3cr3t#frag"></script>',
    // two files that never cross the wire, one of them made from one that did.
    '/assembled': `<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt=""><script>
fetch('/app.js').then((response) => response.blob()).then((copy) => {
  document.body.append(Object.assign(document.createElement('script'), { src: URL.createObjectURL(copy) }));
});
</script>`,
    '/cached': '<script src="/cached.js"></script>',
    // every way to a window for a page nobody clicked, windows that open windows, and one that waits for a click.
    '/windows': `<form target="_blank" action="/window"></form><a target="_blank" href="/window">x</a><script>
const depth = Number(location.search.slice(1));
if (depth < 3) for (const name of ['', 'named']) window.open('/windows?' + (depth + 1), name);
document.forms[0].submit();
document.links[0].click();
setInterval(() => navigator.userActivation.isActive && window.open('/window'), 5);
</script>`,
    '/registers': '<script>navigator.serviceWorker.register("/worker.js")</script>',
  };

  const comment = (bytes: number) => `/*${'z'.repeat(bytes - 4)}*/`;

  const service = await listen((request, response) => {
    const path = (request.url ?? '/').split('?')[0]!;
    const before = request.socket.bytesWritten;
    asked.push(`${request.method} ${path}`);
    response.on('close', () => written.set(path, request.socket.bytesWritten - before));
    const page = pages[path];
    if (page !== undefined) return send(response, 'text/html', html(page));
    switch (path) {
      case '/app.js':
        return send(response, 'text/javascript', `/*${'a'.repeat(FIXTURE_SCRIPT_BYTES - 4)}*/`);
      case '/worker.js':
        return send(
          response,
          'text/javascript',
          'addEventListener("install", (event) => event.waitUntil(Promise.all([1, 2, 3].map((index) => fetch("/ahead.js?" + index)))))',
        );
      case '/cached.js':
        return send(response, 'text/javascript', `/*${'c'.repeat(FIXTURE_SCRIPT_BYTES - 4)}*/`, {
          'cache-control': 'max-age=3600',
        });
      case '/style.css':
        return send(response, 'text/css', 'body{margin:0}');
      case '/zipped.js':
        return void response
          .writeHead(200, { 'content-type': 'text/javascript', 'content-encoding': 'gzip' })
          .end(gzipSync(comment(FIXTURE_SCRIPT_BYTES)));
      case '/chunked.js':
        response.writeHead(200, { 'content-type': 'text/javascript', 'transfer-encoding': 'chunked' });
        response.write(comment(FIXTURE_SCRIPT_BYTES / 2));
        return response.end(comment(FIXTURE_SCRIPT_BYTES / 2));
      case '/revalidated.js': {
        const headers = { etag: '"1"', 'cache-control': 'no-cache', 'content-length': FIXTURE_SCRIPT_BYTES };
        if (request.headers['if-none-match'] !== undefined) return void response.writeHead(304, headers).end();
        return send(response, 'text/javascript', comment(FIXTURE_SCRIPT_BYTES), headers);
      }
      case '/ahead.js':
        return send(response, 'text/javascript', comment(64));
      case '/noise.png':
        // whole, and still no picture.
        return send(response, 'image/png', 'n'.repeat(60), { 'content-length': '60' });
      case '/none':
        return void response.writeHead(204).end();
      case '/empty':
        // chunked, for want of a length: all it sends is the end of the chunks.
        return void response.writeHead(200).end();
      case '/large.bin':
        return request.method === 'HEAD'
          ? void response.writeHead(200, { 'content-length': FIXTURE_LARGE_BYTES }).end()
          : sendPartOfLarge(response);
      case '/broken.png':
        return sendBrokenPicture(response);
      case '/stream':
        return sendStream(response);
      case '/left':
        return void response.writeHead(302, { location: `${elsewhere}/home` }).end();
      case '/moved':
        // a body the browser throws away, declared far larger than a redirect is.
        response.writeHead(302, { location: '/', 'content-length': '3000' });
        return response.end('m'.repeat(3000));
      default:
        return void response.writeHead(404, { 'content-type': 'text/plain' }).end('nothing here');
    }
  });

  return {
    origin: `http://localhost:${service.port}`,
    asked,
    written,
    close: async () => {
      await close(service.server);
      await close(thirdParty.server);
    },
  };
}
