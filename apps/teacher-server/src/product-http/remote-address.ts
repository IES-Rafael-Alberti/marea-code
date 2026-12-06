/**
 * The peer address the listener saw for each request. It is kept beside the request object, never
 * in a header, so a client cannot claim another address. Behind a proxy it is the proxy's address.
 */
const addresses = new WeakMap<Request, string | null>();

export function rememberRemoteAddress(request: Request, address: string | undefined): void {
  addresses.set(request, address ?? null);
}

export function remoteAddressOf(request: Request): string | null {
  return addresses.get(request) ?? null;
}
