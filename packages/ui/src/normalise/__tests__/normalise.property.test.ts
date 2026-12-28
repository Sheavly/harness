import { describe, expect, it } from 'vitest';
import { MAX_VIEW_BYTES, VIEW_ISSUE_CODES } from '@sheavly/protocol/view/component.constants';
import { componentSchema } from '@sheavly/protocol/view/view-component.validator';
import { validateView } from '@sheavly/protocol/view/view-validate.utils';
import { hasDangerousCharacter } from '../../testing/dangerous-text.fake.js';
import { normaliseView } from '../normalise.utils.js';

const SEEDS = 400;
const MARKER = 'SECRET';

/** A small seeded generator (mulberry32): the same seed, the same tree, on every Node. */
function seeded(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;

    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

type Random = () => number;

const pick = <T>(random: Random, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)] as T;

const FRAGMENTS = [
  '\u001b[31m',
  '\u001b[0m',
  '\u001b[1;3;32m',
  '\u001b[38;5;200m',
  '\u001b[38;2;1;2;3m',
  '\u001b[2J',
  '\u001b[?25l',
  '\u001b]0;title\u0007',
  '\u001b]8;;http://x\u001b\\',
  '\u001bP1;2|data\u001b\\',
  '\u001b',
  '\u001b[',
  '\u001b]',
  '\u001b[99999999999m',
  '\r',
  '\r\n',
  '\n',
  '\u0000',
  '\u0007',
  '\u0008',
  '\u007f',
  '\u009b',
  '\u0085',
  '\u202e',
  '\u2066',
  '\u200b',
  '\u200d',
  '\u{e0041}',
  '\ud800',
  '\udc00',
  '😀',
  'abc',
  ' ',
  'ünï',
  MARKER,
  'x'.repeat(700),
  '\u001b[31ma\u001b[32mb'.repeat(80),
];

function randomText(random: Random): string {
  const count = Math.floor(random() * 12);
  const text = Array.from({ length: count }, () => pick(random, FRAGMENTS)).join('');

  return random() < 0.05 ? text.repeat(6) : text;
}

function randomLine(random: Random): unknown {
  const roll = random();

  if (roll < 0.04) {
    return pick(random, [null, 5, 'a string', [], { text: 5 }, { text: 'a', extra: 1 }]);
  }

  if (roll < 0.1) return { text: [{ text: randomText(random).slice(0, 2000), tone: 'info' }] };

  return {
    text: randomText(random),
    ...(random() < 0.3 ? { tone: pick(random, ['info', 'danger', 'muted', 'nope']) } : {}),
    ...(random() < 0.2 ? { at: pick(random, [0, 1_700_000_000_000, -1, 1.5]) } : {}),
  };
}

function randomLog(random: Random): Record<string, unknown> {
  const count = random() < 0.05 ? 300 + Math.floor(random() * 400) : Math.floor(random() * 6);

  return {
    type: 'log',
    lines: Array.from({ length: count }, () => randomLine(random)),
    ...(random() < 0.5 ? { ansi: pick(random, ['sgr', 'strip', 'other']) } : {}),
    ...(random() < 0.2 ? { title: random() < 0.1 ? 'T'.repeat(4100) : 'title' } : {}),
  };
}

let nextId = 0;

/**
 * A payload around the depth bound (32), with `constructor` keys. Deeper ones (2,000 to 100,000
 * levels) cannot go through `asReceived` on every Node build: `normalise-hostile.test.ts` has them.
 */
function randomPayload(random: Random): unknown {
  const depth = 1 + Math.floor(random() * 40);
  let value: unknown = random() < 0.5 ? null : 'leaf';

  for (let level = 1; level < depth; level += 1) {
    value = random() < 0.5 ? [value] : { constructor: value };
  }

  return value;
}

function randomNode(params: { random: Random; depth: number }): unknown {
  const { random, depth } = params;
  const kind = pick(random, [
    'log',
    'log',
    'markdown',
    'text',
    'divider',
    'container',
    'button',
    'progress',
    'payload',
    'junk',
  ]);

  if (kind === 'log') return randomLog(random);

  if (kind === 'text') return { type: 'text', content: randomText(random) };

  if (kind === 'markdown') {
    return { type: 'markdown', source: `# ${randomText(random)}\n\n- *${randomText(random)}*` };
  }

  if (kind === 'divider') return { type: 'divider', ...(random() < 0.2 ? { id: 'dup' } : {}) };

  if (kind === 'button') {
    nextId += 1;

    return { type: 'button', id: `b${String(nextId)}`, label: 'B', action: { name: 'go' } };
  }

  if (kind === 'progress') return { type: 'progress', state: 'running', value: random() };

  if (kind === 'payload') {
    nextId += 1;

    return {
      type: 'button',
      id: `p${String(nextId)}`,
      label: 'B',
      action: { name: 'go', payload: randomPayload(random) },
    };
  }

  if (kind === 'junk') {
    return pick(random, [
      { type: 'diff', change: { unified: MARKER } },
      { type: 'text' },
      5,
      null,
      'x',
    ]);
  }

  return randomContainer({ random, depth: depth + 1 });
}

function randomContainer(params: { random: Random; depth: number }): unknown {
  const { random, depth } = params;
  const count = depth > 9 ? 0 : Math.floor(random() * 5);
  const children = Array.from({ length: count }, () => randomNode({ random, depth }));
  const type = pick(random, ['stack', 'section', 'list']);

  if (type === 'list') return { type, items: children };

  return { type, ...(type === 'section' ? { title: 'S' } : {}), children };
}

/** What JSON.parse makes of a tree: the data a host receives, with no shared references. */
const asReceived = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

function runTexts(view: unknown): string[] {
  const texts: string[] = [];
  const pending: unknown[] = [view];

  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (Array.isArray(item)) pending.push(...(item as unknown[]));
    else if (typeof item === 'object' && item !== null) {
      const record = item as Record<string, unknown>;

      if (typeof record.text === 'string') texts.push(record.text);

      pending.push(...Object.values(record));
    }
  }

  return texts;
}

describe('normaliseView, over random authored trees with hostile strings', () => {
  const outcomes = Array.from({ length: SEEDS }, (_, seed) => {
    const random = seeded(seed + 1);
    const authored = asReceived(randomContainer({ random, depth: 0 }));

    return { seed, authored, result: normaliseView(authored) };
  });

  it('exercises both outcomes, so neither assertion below is vacuous', () => {
    expect(outcomes.filter(({ result }) => result.ok).length).toBeGreaterThan(40);
    expect(outcomes.filter(({ result }) => !result.ok).length).toBeGreaterThan(40);
  });

  it('never throws, and an accepted view always parses with the wire schema and its bounds', () => {
    for (const { seed, result } of outcomes) {
      if (!result.ok) continue;

      expect(componentSchema.safeParse(result.view).success, `seed ${String(seed)}`).toBe(true);
      expect(validateView(result.view), `seed ${String(seed)}`).toEqual([]);
      expect(JSON.stringify(result.view).length, `seed ${String(seed)}`).toBeLessThanOrEqual(
        MAX_VIEW_BYTES,
      );
    }
  });

  it('writes nothing a terminal could act on, in any accepted view', () => {
    for (const { seed, result } of outcomes) {
      if (!result.ok) continue;

      // A line break is allowed: a markdown's hard break and its code blocks hold them, and a log
      // line never does (the log tests pin that).
      const dirty = runTexts(result.view).filter((text) =>
        hasDangerousCharacter({ text, allowNewline: true }),
      );

      expect(dirty, `seed ${String(seed)}`).toEqual([]);
    }
  });

  it('refuses with codes and paths of the catalogue, at most 20, and never a value', () => {
    for (const { seed, result } of outcomes) {
      if (result.ok) continue;

      expect(result.issues.length, `seed ${String(seed)}`).toBeGreaterThan(0);
      expect(result.issues.length).toBeLessThanOrEqual(20);

      for (const issue of result.issues) {
        expect(VIEW_ISSUE_CODES).toContain(issue.code);
        expect(issue.path.startsWith('root')).toBe(true);
      }

      expect(JSON.stringify(result.issues), `seed ${String(seed)}`).not.toContain(MARKER);
    }
  });

  it('is a fixed point: normalising an accepted view gives it back', () => {
    for (const { seed, result } of outcomes) {
      if (!result.ok) continue;

      expect(normaliseView(result.view), `seed ${String(seed)}`).toEqual(result);
    }
  });

  it('gives the same answer for the same input', () => {
    for (const { authored, result } of outcomes.slice(0, 60)) {
      expect(normaliseView(authored)).toEqual(result);
    }
  });
});
