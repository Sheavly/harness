import type { DriverPage } from '../driver/browser-driver.types.js';
import type { LoggedEvent } from './testing.types.js';

const EVENTS = [
  'mousedown',
  'mouseup',
  'mousemove',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'wheel',
  'keydown',
  'keyup',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
  'pointerdown',
  'pointerup',
];

/**
 * A page that records every pointer, finger and key event it receives, in order, and writes them
 * as JSON into itself, so a test reads exactly what a page could have seen (`readLog`). The page
 * takes touch for itself (`touch-action: none`), so a finger gives events and not a scroll, and
 * has the viewport a phone page has, so a layout that is not a phone's does not hide a point.
 */
export function eventLogPage(extra = ''): string {
  return `<meta name="viewport" content="width=device-width, initial-scale=1">
    <style>body { margin: 0; touch-action: none; } #out { position: fixed; bottom: 0; left: 0; font-size: 1px; pointer-events: none; }</style>
    ${extra}
    <pre id="out">LOG:[]</pre>
    <script>
      const log = [];
      const out = document.getElementById('out');
      const points = (list) => Array.from(list, (touch) => [Math.round(touch.clientX), Math.round(touch.clientY)]);

      for (const type of ${JSON.stringify(EVENTS)}) {
        addEventListener(type, (event) => {
          const entry = { type, t: Math.round(performance.now()) };

          if ('clientX' in event) { entry.x = Math.round(event.clientX); entry.y = Math.round(event.clientY); }
          if ('button' in event) { entry.button = event.button; }
          if ('shiftKey' in event) { entry.shift = event.shiftKey; }
          if ('key' in event) { entry.key = event.key; }
          if ('deltaY' in event) { entry.deltaX = event.deltaX; entry.deltaY = event.deltaY; }
          if ('pointerType' in event) { entry.pointerType = event.pointerType; }
          if ('touches' in event) { entry.touches = points(event.touches); }
          log.push(entry);
          out.textContent = 'LOG:' + JSON.stringify(log);
        }, { capture: true, passive: true });
      }
    </script>`;
}

/** The events the logging page has seen so far. */
export async function readLog(params: {
  page: DriverPage;
  signal: AbortSignal;
}): Promise<LoggedEvent[]> {
  const text = await params.page.text({ maxBytes: 500_000, signal: params.signal });

  // Whatever else the page shows comes before the marker.
  return JSON.parse(text.slice(text.indexOf('LOG:') + 4)) as LoggedEvent[];
}

/** The events of one type, in order. */
export function ofType(log: readonly LoggedEvent[], type: string): LoggedEvent[] {
  return log.filter((entry) => entry.type === type);
}
