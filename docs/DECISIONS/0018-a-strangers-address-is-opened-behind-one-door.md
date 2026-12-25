# 0018. A stranger's address is opened behind one door

- **Status**: Accepted
- **Date**: 2026-12-25
- **Area**: the free scan

## Context

The free scan opens an address somebody typed, in a browser on the server. The
page that answers runs its scripts there, inside our network. It can ask for the
address of the router, of a database, of the metadata service of a hosting
provider. It can send the browser on with a redirect. It can carry a name whose
address is public while it is checked and `127.0.0.1` a second later.

Checking the address before the browser opens it catches none of this, because
the browser looks the name up again, and because most of what a page loads was
never typed by anyone.

## Decision

The browser of a scan has one way to the network: a proxy on this machine, which
belongs to that scan alone and ends with it. Chromium is told to use it for
everything, its own machine included, and to resolve no name itself.

- The proxy looks a name up once for the whole scan, and refuses it unless every
  address it has is on the public internet and none belongs to this machine.
  Then it connects to the address it checked. There is no second lookup to
  answer differently.
- IPv6 goes by what is allowed. The ways of writing an IPv4 address inside an
  IPv6 one are too many to list.
- Ports 80 and 443, 50 MB in both directions together, 100 connections at once,
  200 different names, 8 lookups at a time, 10 seconds for each.
- Names are asked of the name servers directly. The lookup of the operating
  system occupies one of the four threads Node also reads files with, and a page
  can name a hundred hosts whose name server is slow.
- WebRTC, QUIC and WebTransport speak UDP, which the proxy does not carry. They
  are switched off, and a test listens for the datagrams.
- The browser runs in its own sandbox. Without one there is no scan, whatever
  `BALISE_CHROMIUM_SANDBOX` says.

The page is told only that a connection failed. The visitor is told which hosts
were not reached, and that a name nobody has and a name that points inside read
the same. Whoever typed the address may have written the page too, and would
otherwise learn which names exist in our network. The difference is in the log.

## Consequences

- A page that needs another port, or more than 50 MB, is measured without what
  it could not load, and the result names what was missing.
- A site whose name also has a private address is not scanned.
- How long a refusal takes still differs between a name that exists inside and
  one that does not. A name server that knows no internal names closes that too,
  and `docs/RUNBOOK.md` asks for one.
- The memory of the browser is not limited here. That takes a container or a
  virtual machine around the server, which the runbook asks for as well.

## Alternatives considered

**Checking each request with the browser's own interception.** It sees the name
and not the address the connection goes to, and it does not see WebSocket, WebRTC
or a preconnect.

**A firewall around the server.** It is the right second wall and the runbook
recommends it. It cannot be the only one: the server would not know it is there.
