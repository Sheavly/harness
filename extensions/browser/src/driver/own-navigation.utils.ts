/**
 * Whether a navigation the browser reports is the one the driver itself started: the same address
 * the driver sent the page to, asked for with GET and no body. A page that navigates to that very
 * address in that moment, or posts a form to it, is not the agent's own and gets no more reach
 * than any page-made navigation.
 */
export function isOwnNavigation(params: {
  drivenUrl: string;
  url: string;
  method: string;
  hasBody: boolean;
}): boolean {
  const { drivenUrl, url } = params;

  return (
    params.method === 'GET' &&
    !params.hasBody &&
    URL.canParse(drivenUrl) &&
    URL.canParse(url) &&
    new URL(drivenUrl).href === new URL(url).href
  );
}
