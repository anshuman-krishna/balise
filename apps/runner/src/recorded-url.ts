/**
 * a resource address as it enters the record, where it stays for the life of a
 * contract and ends up inside documents handed to a buyer.
 *
 * query strings, fragments and credentials are where session ids and signed
 * tokens live, so they never get that far. a trailing `?` says a query was
 * there. blob addresses carry a random id per load and keep their origin only.
 */
export function recordedUrl(address: string): string {
  if (address.startsWith('blob:')) {
    return `blob:${new URL(address).origin}/`;
  }
  const url = new URL(address);
  const query = url.search === '' ? '' : '?';
  return url.origin === 'null'
    ? `${url.protocol}${url.pathname}${query}`
    : `${url.origin}${url.pathname}${query}`;
}
