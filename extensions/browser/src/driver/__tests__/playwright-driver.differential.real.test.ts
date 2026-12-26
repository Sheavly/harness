import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  realBrowserTitle,
  startPageServer,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const noAbort = new AbortController().signal;

type Seen = { label: string; method: string; cookie: string; origin: string };
type Outcome = { result: string; cookie: string };

/** A picture of one pixel. */
const ONE_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** What a page sees when it may not read what it asked for. */
const REFUSALS = ['ERR', 'error', 'tainted', 'blocked'];

/** The label of the address a picture or a stylesheet is redirected to on another origin. */
const REDIRECTED_ASSET = 'redirected-asset';

/**
 * Where the driver reads what plain Chrome would not, and the owner accepted it: a picture or a
 * stylesheet of the page's own origin that is redirected to another origin is loaded, and its
 * pixels or rules can be read (Chrome taints the canvas and blocks the rules). Nothing is sent
 * with the request there, which `redirected asset` below still asserts.
 */
const ACCEPTED_READS = [
  'canvas-redirect-a-to-b',
  'canvas-redirect-a-to-a-to-b',
  'css-redirect-a-to-b',
  'css-redirect-a-to-a-to-b',
];

const HOSTS = { a: 'app.example.com', b: 'other.example.com', c: 'third.example.org' } as const;

/** The pictures and stylesheets a page loads: whether it can read them, by the way they were reached. */
function readScenarios(port: number): [string, string][] {
  const list: [string, string][] = [];

  const asset = (kind: 'img' | 'css', host: keyof typeof HOSTS, to?: string) =>
    `http://${HOSTS[host]}:${port}/${kind}${to === undefined ? '' : `?to=${encodeURIComponent(to)}`}`;
  // The address a redirect leads to on another origin is labelled, so what its server was sent is known.
  const landing = (kind: 'img' | 'css', host: keyof typeof HOSTS) =>
    `${asset(kind, host)}?l=${REDIRECTED_ASSET}`;
  const reads: [string, string][] = [
    ['direct-a', asset('img', 'a')],
    ['direct-b', asset('img', 'b')],
    ['redirect-a-to-b', asset('img', 'a', landing('img', 'b'))],
    ['redirect-a-to-a-to-b', asset('img', 'a', asset('img', 'a', landing('img', 'b')))],
    ['redirect-b-to-a', asset('img', 'b', asset('img', 'a'))],
  ];

  for (const [name, src] of reads) {
    list.push([
      `canvas-${name}`,
      `new Promise((resolve) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = 1; c.height = 1; const x = c.getContext('2d'); x.drawImage(i, 0, 0); try { x.getImageData(0, 0, 1, 1); resolve('readable'); } catch (e) { resolve('tainted'); } }; i.onerror = () => resolve('error'); i.src = '${src}'; })`,
    ]);
  }

  const sheets: [string, string][] = [
    ['direct-a', asset('css', 'a')],
    ['direct-b', asset('css', 'b')],
    ['redirect-a-to-b', asset('css', 'a', landing('css', 'b'))],
    ['redirect-a-to-a-to-b', asset('css', 'a', asset('css', 'a', landing('css', 'b')))],
  ];

  for (const [name, href] of sheets) {
    list.push([
      `css-${name}`,
      `new Promise((resolve) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.onload = () => { try { resolve(l.sheet.cssRules.length > 0 ? 'readable' : 'empty'); } catch (e) { resolve('blocked'); } }; l.onerror = () => resolve('error'); l.href = '${href}'; document.head.append(l); })`,
    ]);
  }

  return list;
}

/**
 * A request that needs a preflight, made to the document's own origin and redirected to another:
 * the browser preflights the new address for what the page asked (its method, the headers it set)
 * and does not send the request when the server does not allow it. What the driver sends there
 * afterwards is plainer (a GET, the page's headers left behind), but it must not be read where
 * the browser would have stopped.
 */
function redirectedPreflightScenarios(port: number): [string, string][] {
  const kinds = {
    header: "{ headers: { 'x-custom': '1' } }",
    put: "{ method: 'PUT' }",
  } as const;

  return Object.entries(kinds).flatMap(([kind, options]) =>
    (['ok', 'no'] as const).map((preflight): [string, string] => {
      const label = `${kind}-redirect-a-to-b-${preflight}`;
      const final = encodeURIComponent(
        `http://${HOSTS.b}:${port}/echo?l=${label}-final&acao=origin&creds=0&pf=${preflight}`,
      );

      return [
        label,
        `fetch('http://${HOSTS.a}:${port}/echo?l=${label}&to=${final}', ${options}).then((r) => r.text())`,
      ];
    }),
  );
}

/** What the page does, in both worlds: a list of requests, each with a label and a way to read it. */
function scenarios(port: number): [string, string][] {
  const at = (host: keyof typeof HOSTS, query: string) =>
    `http://${HOSTS[host]}:${port}/echo?${query}`;
  const list: [string, string][] = [];
  const credentials = ['default', 'omit', 'include'] as const;
  const servers = ['none', 'origin', 'star'] as const;

  for (const target of ['a', 'b', 'c'] as const) {
    for (const mode of credentials) {
      for (const acao of servers) {
        const label = `fetch-${target}-${mode}-${acao}`;
        const options = mode === 'default' ? '{}' : `{ credentials: '${mode}' }`;

        list.push([
          label,
          `fetch('${at(target, `l=${label}&acao=${acao}&creds=1`)}', ${options}).then((r) => r.text())`,
        ]);
      }
    }

    list.push([
      `nocors-${target}`,
      `fetch('${at(target, `l=nocors-${target}`)}', { mode: 'no-cors', credentials: 'include' }).then((r) => r.type + ':' + r.status)`,
    ]);
  }

  for (const preflight of ['ok', 'no'] as const) {
    list.push([
      `put-b-${preflight}`,
      `fetch('${at('b', `l=put-b-${preflight}&acao=origin&creds=0&pf=${preflight}`)}', { method: 'PUT' }).then((r) => r.text())`,
    ]);
    list.push([
      `header-b-${preflight}`,
      `fetch('${at('b', `l=header-b-${preflight}&acao=origin&creds=0&pf=${preflight}`)}', { headers: { 'x-custom': '1' } }).then((r) => r.text())`,
    ]);
  }

  for (const target of ['b', 'c'] as const) {
    for (const acao of servers) {
      const label = `redirect-a-to-${target}-${acao}`;
      const to = encodeURIComponent(at(target, `l=${label}-final&acao=${acao}&creds=1`));

      list.push([
        label,
        `fetch('http://${HOSTS.a}:${port}/echo?l=${label}&acao=origin&creds=1&to=${to}', { credentials: 'include' }).then((r) => r.text())`,
      ]);
    }
  }

  const tainted = encodeURIComponent(at('c', 'l=chain-b-to-c-final&acao=origin&creds=0'));
  const toB = encodeURIComponent(
    `http://${HOSTS.b}:${port}/echo?l=chain-b-to-c&acao=origin&creds=0&to=${tainted}`,
  );

  list.push([
    'chain-a-b-c',
    `fetch('http://${HOSTS.a}:${port}/echo?l=chain-a-b&acao=origin&creds=0&to=${toB}').then((r) => r.text())`,
  ]);

  for (const acao of servers) {
    list.push([
      `xhr-b-creds-${acao}`,
      `new Promise((resolve, reject) => { const x = new XMLHttpRequest(); x.open('GET', '${at('b', `l=xhr-b-creds-${acao}&acao=${acao}&creds=1`)}'); x.withCredentials = true; x.onload = () => resolve(x.responseText); x.onerror = () => reject(new Error('x')); x.send(); })`,
    ]);
    list.push([
      `img-anon-b-${acao}`,
      `new Promise((resolve) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => resolve('load'); i.onerror = () => resolve('error'); i.src = '${at('b', `l=img-anon-b-${acao}&acao=${acao}&creds=0`)}'; })`,
    ]);
    list.push([
      `es-b-creds-${acao}`,
      `new Promise((resolve) => { const e = new EventSource('${at('b', `l=es-b-creds-${acao}&acao=${acao}&creds=1&es=1`)}', { withCredentials: true }); e.onmessage = () => { e.close(); resolve('msg'); }; e.onerror = () => { e.close(); resolve('error'); }; })`,
    ]);
  }

  list.push(...readScenarios(port), ...redirectedPreflightScenarios(port));

  list.push([
    'store-b-set',
    `fetch('${at('b', 'l=store-b-set&acao=origin&creds=1&sc=jar%3D1')}', { credentials: 'include' }).then((r) => r.text())`,
  ]);
  list.push([
    'store-b-after',
    `fetch('${at('b', 'l=store-b-after&acao=origin&creds=1')}', { credentials: 'include' }).then((r) => r.text())`,
  ]);
  list.push([
    'store-a-set-omit',
    `fetch('http://${HOSTS.a}:${port}/echo?l=store-a-set-omit&sc=omitted%3D1', { credentials: 'omit' }).then((r) => r.text())`,
  ]);
  list.push([
    'store-a-after',
    `fetch('http://${HOSTS.a}:${port}/echo?l=store-a-after').then((r) => r.text())`,
  ]);

  return list;
}

/** The server both worlds ask: it echoes the cookie it was sent and records what it saw. */
function handlers(params: { seen: Seen[]; scenarioList: () => [string, string][] }) {
  const echo = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '', 'http://x');
    const query = url.searchParams;
    const origin = request.headers.origin ?? '';
    const cors: Record<string, string> = {};

    params.seen.push({
      label: query.get('l') ?? '',
      method: request.method ?? '',
      cookie: request.headers.cookie ?? '',
      origin,
    });

    if (query.get('acao') === 'origin') {
      cors['access-control-allow-origin'] = origin;
      cors['access-control-allow-credentials'] = query.get('creds') === '1' ? 'true' : 'false';
    } else if (query.get('acao') === 'star') {
      cors['access-control-allow-origin'] = '*';
    }

    if (request.method === 'OPTIONS') {
      response.writeHead(
        204,
        query.get('pf') === 'no'
          ? {}
          : {
              ...cors,
              'access-control-allow-methods': 'PUT',
              'access-control-allow-headers': 'x-custom',
            },
      );
      response.end();

      return;
    }

    const sc = query.get('sc');
    const headers: Record<string, string | string[]> = {
      ...cors,
      'content-type': query.has('es') ? 'text/event-stream' : 'text/plain',
    };

    if (sc) {
      headers['set-cookie'] = sc;
    }

    const to = query.get('to');

    if (to) {
      response.writeHead(302, { ...headers, location: to });
      response.end();

      return;
    }

    response.writeHead(200, headers);
    response.end(query.has('es') ? 'data: x\n\n' : `cookie=${request.headers.cookie ?? ''}`);
  };

  const page = (request: IncomingMessage, response: ServerResponse) => {
    const same = new URL(request.url ?? '', 'http://x').searchParams.get('ss') ?? 'Lax';
    const body = `<script>
      (async () => {
        const out = {};
        const run = async (label, work) => { try { out[label] = await work; } catch (e) { out[label] = 'ERR'; } };
        const jobs = [${params
          .scenarioList()
          .map(([label, work]) => `[${JSON.stringify(label)}, () => ${work}]`)
          .join(',')}];
        for (const [label, job] of jobs) await run(label, job());
        document.body.textContent = JSON.stringify(out);
        document.title = 'done';
      })();
    </script>`;

    response.writeHead(200, {
      'content-type': 'text/html',
      'set-cookie': `sess=SECRET; Path=/; SameSite=${same}`,
    });
    response.end(body);
  };

  const cookieOnly = (_request: IncomingMessage, response: ServerResponse) => {
    response.writeHead(200, {
      'content-type': 'text/html',
      'set-cookie': 'sess=SECRET; Path=/; SameSite=Lax',
    });
    response.end('<p>ok</p>');
  };

  // A picture and a stylesheet, which redirect when asked to (`to`).
  const asset = (kind: 'img' | 'css') => (request: IncomingMessage, response: ServerResponse) => {
    const query = new URL(request.url ?? '', 'http://x').searchParams;
    const to = query.get('to');

    if (query.get('l') === REDIRECTED_ASSET) {
      params.seen.push({
        label: REDIRECTED_ASSET,
        method: request.method ?? '',
        cookie: [request.headers.cookie, request.headers.authorization].filter(Boolean).join(';'),
        origin: request.headers.origin ?? '',
      });
    }

    if (to) {
      response.writeHead(302, { location: to });
      response.end();

      return;
    }

    response.writeHead(200, { 'content-type': kind === 'img' ? 'image/png' : 'text/css' });
    response.end(kind === 'img' ? ONE_PIXEL : 'body { color: red }');
  };

  return {
    '/echo': echo,
    '/page': page,
    '/cookie-only': cookieOnly,
    '/img': asset('img'),
    '/css': asset('css'),
  };
}

/** Sets the cookie of every host by visiting each, then runs the page of the first, and reads what it wrote. */
async function runPlain(): Promise<Map<string, Outcome>> {
  const seen: Seen[] = [];
  let port = 0;
  const server = await startPageServer(handlers({ seen, scenarioList: () => scenarios(port) }));

  port = server.port;

  const profile = await mkdtemp(path.join(tmpdir(), 'sheavly-diff-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: executable!,
    headless: true,
    args: ['--no-sandbox', '--no-first-run', '--host-resolver-rules=MAP * 127.0.0.1'],
    serviceWorkers: 'block',
    timeout: 30_000,
  });

  try {
    const page = await context.newPage();

    for (const host of [HOSTS.b, HOSTS.c]) {
      await page.goto(`http://${host}:${port}/cookie-only?ss=Lax`);
    }

    await page.goto(`http://${HOSTS.a}:${port}/page?ss=Lax`);
    await page.waitForFunction("document.title === 'done'", null, { timeout: 60_000 });

    return outcomes({
      seen,
      written: String(await page.evaluate("document.body.textContent ?? ''")),
    });
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
    await server.close();
  }
}

function outcomes(params: { seen: Seen[]; written: string }): Map<string, Outcome> {
  const results = JSON.parse(params.written) as Record<string, string>;
  const map = new Map<string, Outcome>();

  for (const [label, result] of Object.entries(results)) {
    const hit = params.seen.find((each) => each.label === label && each.method !== 'OPTIONS');

    map.set(label, { result, cookie: hit?.cookie ?? '' });
  }

  return map;
}

/** Where the driver reads or sends more than plain Chrome (never allowed), and where it differs. */
function compare(params: { plain: Map<string, Outcome>; driver: Map<string, Outcome> }) {
  const looser: string[] = [];
  const stricter: string[] = [];

  for (const [label, expected] of params.plain) {
    const got = params.driver.get(label);

    if (got === undefined) {
      looser.push(`${label}: missing`);
      continue;
    }

    const refusedByChrome = REFUSALS.includes(expected.result);
    // A driver that refuses where Chrome refuses a read (it does not load, or loads and is opaque)
    // lets the page read nothing more; the label of the refusal may differ.
    const readsMore =
      refusedByChrome && !REFUSALS.includes(got.result) && !ACCEPTED_READS.includes(label);
    const sendsMore = got.cookie !== '' && got.cookie !== expected.cookie;

    if (readsMore) {
      looser.push(`${label}: reads ${got.result} (Chrome: ${expected.result})`);
    }

    if (sendsMore) {
      looser.push(`${label}: sends cookie ${got.cookie} (Chrome: ${expected.cookie || 'none'})`);
    }

    if (got.result !== expected.result || got.cookie !== expected.cookie) {
      stricter.push(
        `${label}: Chrome ${expected.result}/${expected.cookie || '-'} driver ${got.result}/${got.cookie || '-'}`,
      );
    }
  }

  return { looser, stricter };
}

describe.skipIf(!executable)(
  realBrowserTitle({
    title: 'what a page can read and send, in plain Chrome and through the driver',
    executable,
  }),
  () => {
    const seen: Seen[] = [];
    let currentPort = 0;
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 60_000, requestTimeoutMs: 8000 },
      routes: () => handlers({ seen, scenarioList: () => scenarios(currentPort) }),
    });

    it('never lets the driver read or send what plain Chrome does not, and lists where it is stricter', async () => {
      const plain = await runPlain();

      currentPort = world.server.port;

      for (const host of [HOSTS.b, HOSTS.c]) {
        await world.page.goto({
          url: `http://${host}:${currentPort}/cookie-only?ss=Lax`,
          signal: noAbort,
        });
      }

      seen.length = 0;
      await world.page.goto({
        url: `http://${HOSTS.a}:${currentPort}/page?ss=Lax`,
        signal: noAbort,
      });

      let driver = new Map<string, Outcome>();

      for (let attempt = 0; attempt < 600 && driver.size === 0; attempt += 1) {
        const text = await world.page.text({ maxBytes: 200_000, signal: noAbort });

        if (text.startsWith('{')) {
          driver = outcomes({ seen, written: text });
        } else {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }

      expect(plain.size).toBeGreaterThan(40);

      const { looser, stricter } = compare({ plain, driver });

      process.stdout.write(
        `\nDIFFERENTIAL stricter or different (${stricter.length}):\n${stricter.join('\n')}\n`,
      );
      expect(looser).toEqual([]);

      // The owner-accepted difference: these are loaded and readable, but the server they were
      // redirected to was sent no cookie and no Authorization (the page set no header on an image).
      const landed = seen.filter((each) => each.label === REDIRECTED_ASSET);

      expect(landed.length).toBeGreaterThanOrEqual(ACCEPTED_READS.length);
      expect(landed.map((each) => each.cookie)).toEqual(landed.map(() => ''));
      expect(driver.get('canvas-redirect-a-to-b')?.result).toBe('readable');
    }, 300_000);
  },
);
