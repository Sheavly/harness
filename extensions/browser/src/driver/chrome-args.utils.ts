import { CHROME_ARGS } from './driver.constants.js';

/**
 * What the browser is started with: the options every browser has, and its way to the network. No
 * name resolves in the browser (the proxy resolves them, through the pinned network), and the one
 * proxy it has is ours, on `proxyPort` of the loopback address, which carries nothing without a
 * ticket. Loopback is not left out of the proxy (that is what `<-loopback>` says), so no request
 * goes anywhere but to it. The address of the proxy itself is the only one the browser may resolve.
 */
export function chromeArgs(proxyPort: number): string[] {
  return [
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    '--proxy-bypass-list=<-loopback>',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ...CHROME_ARGS,
  ];
}
