import { createServer, type RequestListener, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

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
const stop = new AbortController();
fetch('/large.bin', { signal: stop.signal })
  .then((response) => response.body.getReader().read())
  .then(() => stop.abort());
</script>`;

function send(response: ServerResponse, type: string, body: string, headers: Record<string, string> = {}): void {
  response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', ...headers });
  response.end(body);
}

/** declares five megabytes, sends sixty-four kilobytes, and waits to be hung up on. */
function sendPartOfLarge(response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': FIXTURE_LARGE_BYTES });
  response.write(Buffer.alloc(FIXTURE_LARGE_SENT_BYTES));
}

export interface FixtureSite {
  origin: string;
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
  const thirdParty = await listen((request, response) => {
    if (request.url === '/large.bin') return sendPartOfLarge(response);
    if (request.url === '/frame') return send(response, 'text/html', html(CUT_SHORT));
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
    '/framed-cut': `<iframe src="${elsewhere}/frame"></iframe>`,
    '/private': '<script src="/app.js?session=s3cr3t#frag"></script>',
    '/cached': '<script src="/cached.js"></script>',
  };

  const service = await listen((request, response) => {
    const path = (request.url ?? '/').split('?')[0]!;
    const page = pages[path];
    if (page !== undefined) return send(response, 'text/html', html(page));
    switch (path) {
      case '/app.js':
        return send(response, 'text/javascript', `/*${'a'.repeat(FIXTURE_SCRIPT_BYTES - 4)}*/`);
      case '/cached.js':
        return send(response, 'text/javascript', `/*${'c'.repeat(FIXTURE_SCRIPT_BYTES - 4)}*/`, {
          'cache-control': 'max-age=3600',
        });
      case '/style.css':
        return send(response, 'text/css', 'body{margin:0}');
      case '/large.bin':
        return sendPartOfLarge(response);
      case '/moved':
        // a body the browser throws away, declared far larger than a redirect is.
        response.writeHead(302, { location: '/', 'content-length': '3000' });
        return response.end('m'.repeat(3000));
      default:
        response.writeHead(404);
        return response.end();
    }
  });

  return {
    origin: `http://localhost:${service.port}`,
    close: async () => {
      await close(service.server);
      await close(thirdParty.server);
    },
  };
}
