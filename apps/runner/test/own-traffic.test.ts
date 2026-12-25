import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as pause } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { DICTIONARIES, launchBrowser } from '../src/browser.js';
import { browserInstalled } from './browser.js';

/** forms and a password field: what chromium asks its own services about. */
const PAGE = `<!doctype html><html lang="fr"><title>un formulaire</title><link rel="icon" href="data:,">
<form action="/envoi" method="post"><input name="nom" autocomplete="family-name"><input name="ville">
<input name="adresse" autocomplete="street-address"><input name="courriel" type="email"><button>envoyer</button></form>
<form action="/connexion" method="post"><input name="identifiant"><input type="password" name="mot-de-passe"></form>
<textarea autofocus>un texte avec une fotte</textarea></html>`;

it.skipIf(!(await browserInstalled()))('the browser asks for the page and for nothing of its own', async () => {
  const asked = new Set<string>();
  const proxy = createServer(({ url }, response) => {
    asked.add(new URL(url!).host);
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(PAGE);
  });
  proxy.on('connect', ({ url }, socket) => {
    asked.add(url!);
    socket.destroy();
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const { port } = proxy.address() as AddressInfo;
  const browser = await launchBrowser({
    args: [`--proxy-server=http://127.0.0.1:${port}`, `--proxy-bypass-list=<-loopback>;${DICTIONARIES}`],
  });
  try {
    const page = await browser.newPage();
    await page.goto('http://site.example/');
    // past the proxy, so what is asked for there has to end inside the browser.
    const dictionary = page.waitForEvent('requestfailed');
    await page.evaluate((host) => void fetch(`https://${host}/`).catch(() => null), DICTIONARIES);
    expect((await dictionary).failure()?.errorText).toBe('net::ERR_NAME_NOT_RESOLVED');
    // the check-in for push messages is the last of them, and takes its time.
    await pause(12_000);
    expect([...asked]).toEqual(['site.example']);
  } finally {
    await browser.close();
    proxy.close();
  }
});
