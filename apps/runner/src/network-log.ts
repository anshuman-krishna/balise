import type { CDPSession, Page, Request, Response } from 'playwright-core';

/**
 * bytes received for answers the browser never finished reading, by address.
 *
 * playwright knows the exact wire size of a response that completed. for one
 * that was redirected or cut short it reports the declared content-length
 * instead, so a cancelled video counts for its full weight. the protocol
 * reports what actually arrived, and this keeps it.
 */
class UnfinishedBytes {
  readonly #urls = new Map<string, string>();
  readonly #received = new Map<string, number>();
  readonly #byUrl = new Map<string, number[]>();

  constructor(cdp: CDPSession) {
    cdp.on('Network.requestWillBeSent', ({ requestId, request, redirectResponse }) => {
      if (redirectResponse !== undefined) {
        this.#push(redirectResponse.url, redirectResponse.encodedDataLength);
      }
      this.#urls.set(requestId, request.url);
      this.#received.delete(requestId);
    });
    cdp.on('Network.responseReceived', ({ requestId, response }) => {
      this.#received.set(requestId, response.encodedDataLength);
    });
    cdp.on('Network.dataReceived', ({ requestId, encodedDataLength }) => {
      this.#received.set(requestId, (this.#received.get(requestId) ?? 0) + encodedDataLength);
    });
    cdp.on('Network.loadingFailed', ({ requestId }) => {
      const url = this.#urls.get(requestId);
      const bytes = this.#received.get(requestId);
      if (url !== undefined && bytes !== undefined) this.#push(url, bytes);
    });
  }

  #push(url: string, bytes: number): void {
    const queue = this.#byUrl.get(url);
    if (queue === undefined) this.#byUrl.set(url, [bytes]);
    else queue.push(bytes);
  }

  /** the next unfinished answer from this address, or null if the browser reported none. */
  take(url: string): number | null {
    return this.#byUrl.get(url)?.shift() ?? null;
  }
}

/** everything a page asked for from the moment it is created until `stop`. */
export class NetworkLog {
  readonly #page: Page;
  readonly #unfinished: UnfinishedBytes;
  readonly #responses: Response[] = [];
  #requestCount = 0;

  constructor(page: Page, cdp: CDPSession) {
    this.#page = page;
    this.#unfinished = new UnfinishedBytes(cdp);
    page.on('request', this.#onRequest);
    page.on('response', this.#onResponse);
  }

  readonly #onRequest = (): void => {
    this.#requestCount += 1;
  };

  readonly #onResponse = (response: Response): void => {
    this.#responses.push(response);
  };

  /**
   * closes the window being measured. a page that polls would otherwise keep
   * adding requests while the responses are being read back.
   */
  stop(): { requestCount: number; responses: readonly Response[] } {
    this.#page.off('request', this.#onRequest);
    this.#page.off('response', this.#onResponse);
    return { requestCount: this.#requestCount, responses: this.#responses };
  }

  /** encoded body plus response headers, or null when the browser never said. */
  async transferredBytes(response: Response): Promise<number | null> {
    const request: Request = response.request();
    if (request.redirectedTo() !== null || request.failure() !== null) {
      return this.#unfinished.take(response.url());
    }
    const { responseBodySize, responseHeadersSize } = await request.sizes();
    return Math.max(0, responseBodySize + responseHeadersSize);
  }
}
