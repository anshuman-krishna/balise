import type { CDPSession, Page, Request, Response } from 'playwright-core';

/** what came of one answer. */
export interface Arrival {
  /** encoded body plus response headers. null when the browser never said. */
  transferredBytes: number | null;
  /** the body after content-encoding is undone. null when it is not whole, or nobody said. */
  decodedBytes: number | null;
  /** it ended before its last byte. */
  cutShort: boolean;
}

/** one answer as the protocol tells it, from its headers to its end. */
class Answer {
  readonly method: string;
  /** the status and the headers as they came over the wire. */
  readonly wire: () => { status: number; headers: Record<string, string> };
  headBytes = 0;
  bodyBytes = 0;
  decodedBytes = 0;
  #end!: (how: 'finished' | 'failed') => void;
  readonly ended = new Promise<'finished' | 'failed'>((resolve) => {
    this.#end = resolve;
  });
  #finishedBytes = 0;

  constructor(method: Answer['method'], wire: Answer['wire']) {
    this.method = method;
    this.wire = wire;
  }

  finish(bytes: number): void {
    this.#finishedBytes = bytes;
    this.#end('finished');
  }

  fail(): void {
    this.#end('failed');
  }

  async arrival(): Promise<Arrival> {
    const { status, headers } = this.wire();
    const declared = hasNoBody(this.method, status) ? 0 : lengthDeclaredIn(headers);

    if ((await this.ended) === 'failed') {
      // the count of encoded bytes can lag behind the decoded one, which is the
      // same count where nothing was encoded.
      const body = header(headers, 'content-encoding') === undefined
        ? Math.max(this.bodyBytes, this.decodedBytes)
        : this.bodyBytes;
      // an empty answer no script reads fails like one cancelled before its
      // first byte. with no length declared nothing tells them apart, and
      // nothing is claimed.
      return this.#told(this.headBytes + body, declared === null ? body > 0 : body < declared);
    }
    // a picture the browser cannot decode ends where it gave up. that is
    // reported as finished, with the headers left out of the count.
    const gaveUp = declared !== null && this.#finishedBytes > 0 && this.#finishedBytes <= declared;
    return gaveUp
      ? this.#told(this.headBytes + this.#finishedBytes, this.#finishedBytes < declared)
      : this.#told(this.#finishedBytes, false);
  }

  #told(transferredBytes: number, cutShort: boolean): Arrival {
    return { transferredBytes, cutShort, decodedBytes: cutShort ? null : this.decodedBytes };
  }
}

function header(headers: Record<string, string>, name: string): string | undefined {
  return Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
}

function lengthDeclaredIn(headers: Record<string, string>): number | null {
  const length = header(headers, 'content-length');
  return length === undefined ? null : Number(length);
}

/** whatever length it declares. */
const hasNoBody = (method: string, status: number) => method === 'HEAD' || [204, 205, 304].includes(status);

const withoutFragment = (url: string) => url.split('#', 1)[0]!;

/** put together by the page out of what it already has. playwright reports these, and leaves `data:` out by itself. */
const madeByThePage = (url: string) => url.startsWith('blob:');

/**
 * everything a page asked for from the moment it is created until `stop`.
 *
 * sizes come from the protocol's own events, and no body is ever read back:
 * playwright answers a request for a body the browser did not keep by
 * downloading it again, which the audited site would see and nobody measured.
 */
export class NetworkLog {
  readonly #page: Page;
  readonly #responses: Response[] = [];
  readonly #loading = new Set<Request>();
  #requestCount = 0;

  /** by request id, the answer being received. */
  readonly #open = new Map<string, Answer>();
  /** by request id, what the last answer said on the wire. */
  readonly #wire = new Map<string, { status: number; headers: Record<string, string> }>();
  readonly #requests = new Map<string, { url: string; method: string }>();
  /** by address, in the order they began, which is the order of `responses`. */
  readonly #answers = new Map<string, (Answer | Arrival)[]>();

  constructor(page: Page, cdp: CDPSession) {
    this.#page = page;
    page.on('request', this.#onRequest);
    page.on('response', this.#onResponse);
    page.on('requestfinished', this.#onEnd);
    page.on('requestfailed', this.#onEnd);
    this.#listen(cdp);
  }

  #listen(cdp: CDPSession): void {
    cdp.on('Network.requestWillBeSent', ({ requestId, request, redirectResponse }) => {
      if (redirectResponse !== undefined) {
        this.#keep(redirectResponse.url, {
          transferredBytes: redirectResponse.encodedDataLength,
          decodedBytes: null,
          cutShort: false,
        });
      }
      this.#requests.set(requestId, { url: request.url, method: request.method });
    });
    cdp.on('Network.responseReceivedExtraInfo', ({ requestId, statusCode, headers }) => {
      this.#wire.set(requestId, { status: statusCode, headers });
    });
    cdp.on('Network.responseReceived', ({ requestId, response, hasExtraInfo }) => {
      const request = this.#requests.get(requestId);
      if (request === undefined) return;
      // a revalidated answer reads 200 here and 304 on the wire, and the wire
      // can be heard after this. a cached one has no wire to hear.
      const answer = new Answer(request.method, () => (hasExtraInfo ? this.#wire.get(requestId) : undefined) ?? response);
      answer.headBytes = response.encodedDataLength;
      this.#open.set(requestId, answer);
      this.#keep(request.url, answer);
    });
    cdp.on('Network.dataReceived', ({ requestId, dataLength, encodedDataLength }) => {
      const answer = this.#open.get(requestId);
      if (answer === undefined) return;
      answer.decodedBytes += dataLength;
      answer.bodyBytes += encodedDataLength;
    });
    cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
      this.#open.get(requestId)?.finish(encodedDataLength);
    });
    cdp.on('Network.loadingFailed', ({ requestId }) => {
      this.#open.get(requestId)?.fail();
    });
  }

  #keep(url: string, answer: Answer | Arrival): void {
    const queue = this.#answers.get(withoutFragment(url));
    if (queue === undefined) this.#answers.set(withoutFragment(url), [answer]);
    else queue.push(answer);
  }

  readonly #onRequest = (request: Request): void => {
    if (madeByThePage(request.url())) return;
    this.#requestCount += 1;
    this.#loading.add(request);
  };

  readonly #onEnd = (request: Request): void => {
    this.#loading.delete(request);
  };

  /** the addresses that were asked for and have not ended yet. */
  loading(): string[] {
    return [...new Set([...this.#loading].map((request) => request.url()))];
  }

  readonly #onResponse = (response: Response): void => {
    if (!madeByThePage(response.url())) this.#responses.push(response);
  };

  /**
   * closes the window being measured. a page that polls would otherwise keep
   * adding requests while the answers are being read.
   */
  stop(): { requestCount: number; responses: readonly Response[] } {
    this.#page.off('request', this.#onRequest);
    this.#page.off('response', this.#onResponse);
    return { requestCount: this.#requestCount, responses: this.#responses };
  }

  /** each response of `responses` once, in that order. */
  async arrivalOf(response: Response): Promise<Arrival> {
    const answer = this.#answers.get(withoutFragment(response.url()))?.shift();
    if (answer === undefined) return heardFromPlaywright(response);
    if (!(answer instanceof Answer)) return answer;
    // the document of a frame from another site begins here and ends in a
    // process this session does not hear.
    const endedElsewhere = response.finished().then(() => Promise.resolve('elsewhere' as const));
    return (await Promise.race([answer.ended, endedElsewhere])) === 'elsewhere'
      ? heardFromPlaywright(response)
      : answer.arrival();
  }
}

/**
 * the little that is known of an answer inside a frame from another site. how
 * much arrived of one that failed is not part of it.
 */
async function heardFromPlaywright(response: Response): Promise<Arrival> {
  const request = response.request();
  const failed = request.failure() !== null;
  const whole = hasNoBody(request.method(), response.status());
  if (failed && !whole) return { transferredBytes: null, decodedBytes: null, cutShort: true };

  const { responseBodySize, responseHeadersSize } = await request.sizes();
  // for these two it gives the length that was declared as the body.
  const body = failed || request.redirectedTo() !== null ? 0 : responseBodySize;
  return { transferredBytes: Math.max(0, body + responseHeadersSize), decodedBytes: null, cutShort: false };
}
