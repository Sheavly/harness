/**
 * Whether a server address is a web address the adapter may send a key to: `http` or `https`, and
 * no user name or password in the URL (a key goes in the `authorization` header, never in the address).
 * Plain `http` is allowed on purpose: a local server has no certificate.
 */
export function isWebAddress(address: string): boolean {
  const url = URL.parse(address);

  if (url === null) return false;

  return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
}
