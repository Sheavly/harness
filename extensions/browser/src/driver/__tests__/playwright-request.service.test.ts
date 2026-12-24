import type { Frame, Page, Request } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { DocumentFloor } from '../document-floor.service.js';
import type { RequestOwner } from '../playwright-page.types.js';
import { PlaywrightRequests } from '../playwright-request.service.js';

type FakeFrame = { url: () => string; page: () => Page; parentFrame: () => FakeFrame | null };

/** A page with a main frame at `url`, as much of Playwright as the attribution reads. */
function pageAt(url: string) {
  const main: FakeFrame = {
    url: () => url,
    page: () => page,
    parentFrame: () => null,
  };
  const page = { mainFrame: () => main, frames: () => [main] } as unknown as Page;

  return { page, main };
}

function requestOf(params: { frame: FakeFrame | 'unavailable'; navigation?: boolean }): Request {
  return {
    frame: () => {
      if (params.frame === 'unavailable') {
        throw new Error('Frame for this navigation request is not available');
      }

      return params.frame as unknown as Frame;
    },
    isNavigationRequest: () => params.navigation ?? false,
    url: () => 'http://127.0.0.1:9/x',
    method: () => 'GET',
    postDataBuffer: () => null,
  } as unknown as Request;
}

function ownerWith(floor: DocumentFloor): RequestOwner {
  return { floor, drivenReach: () => undefined };
}

describe('who made a request, and which page it belongs to', () => {
  it('refuses outright a request of a page that is not a current page, whatever its frame says', () => {
    const retired = pageAt('http://127.0.0.1:3000/');
    const requests = new PlaywrightRequests({
      ownerOf: () => undefined,
      noteEverywhere: () => undefined,
    });

    expect(requests.reachOf(requestOf({ frame: retired.main }))).toBeNull();
    expect(requests.reachOf(requestOf({ frame: retired.main, navigation: true }))).toBeNull();
  });

  it('attributes a request of a current page to its frame', () => {
    const current = pageAt('http://127.0.0.1:3000/');
    const requests = new PlaywrightRequests({
      ownerOf: (page) => (page === current.page ? ownerWith(new DocumentFloor()) : undefined),
      noteEverywhere: () => undefined,
    });

    expect(requests.reachOf(requestOf({ frame: current.main }))).toBe('loopback');
  });

  it('holds a navigation the page made to the floor of the page, not only to the frames it has', () => {
    const current = pageAt('http://127.0.0.1:3000/');
    const floor = new DocumentFloor();

    floor.note('http://app.example.com/gone');

    const requests = new PlaywrightRequests({
      ownerOf: () => ownerWith(floor),
      noteEverywhere: () => undefined,
    });

    expect(requests.reachOf(requestOf({ frame: current.main, navigation: true }))).toBe('public');
  });

  it('takes a request with no frame for a public page that cannot be named, and notes its document everywhere', () => {
    const noted: string[] = [];
    const requests = new PlaywrightRequests({
      ownerOf: () => undefined,
      noteEverywhere: (url) => noted.push(url),
    });
    const request = requestOf({ frame: 'unavailable', navigation: true });

    expect(requests.reachOf(request)).toBe('public');
    requests.noteDocument(request);
    expect(noted).toEqual(['http://127.0.0.1:9/x']);
  });
});

describe('the floor of a page', () => {
  it('never rises: a more private place is an upgrade once a more public document ran', () => {
    const floor = new DocumentFloor();

    expect(floor.wouldUpgrade('loopback')).toBe(false);
    floor.note('http://192.168.1.5/');
    expect(floor.wouldUpgrade('loopback')).toBe(true);
    expect(floor.wouldUpgrade('lan')).toBe(false);
    floor.note('http://app.example.com/');
    expect(floor.wouldUpgrade('lan')).toBe(true);
    expect(floor.wouldUpgrade('public')).toBe(false);
    floor.note('http://127.0.0.1:3000/');
    expect(floor.wouldUpgrade('lan')).toBe(true);
  });

  it('counts a document that is not at a web address as public, and an empty one as nothing', () => {
    const floor = new DocumentFloor();

    floor.note('about:blank');
    floor.note('');
    expect(floor.wouldUpgrade('loopback')).toBe(false);
    floor.note('data:text/html,hi');
    expect(floor.wouldUpgrade('lan')).toBe(true);
  });
});
