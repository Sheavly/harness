/**
 * What a model writes is never refused for how deep it nests. A markdown is fitted to the levels
 * the view has below it (`roomAt`): headings are sibling sections and cost one level, a list or a
 * quote costs one and a nested list's item a stack more, and what does not fit is written as the
 * indented lines of a text. So any mix of headings, lists and quotes within the caps is accepted
 * wherever it stands, and a reply that nests deep comes out as components all the same.
 */
import { describe, expect, it } from 'vitest';
import { validateView as validateWire } from '@sheavly/protocol/view/view-validate.utils';
import { ui } from '../../builders/builders.utils.js';
import { DEEP_REPLY, REPLY } from '../../testing/markdown-replies.fake.js';
import { seeded } from '../../testing/seeded-random.fake.js';
import { normaliseView } from '../normalise.utils.js';

type Block =
  | { kind: 'paragraph' | 'code' | 'table' | 'rule' }
  | { kind: 'heading'; level: number }
  | { kind: 'list'; ordered: boolean; items: Block[][] }
  | { kind: 'quote'; children: Block[] };

/** Blocks nested up to `levels` deep: how deep is the point, so lists and quotes are likely. */
function randomBlocks(params: { random: () => number; levels: number; count: number }): Block[] {
  const { random, levels, count } = params;

  return Array.from({ length: count }, (): Block => {
    const pick = random();

    if (levels > 0 && pick < 0.35) {
      const items = Array.from({ length: 1 + Math.floor(random() * 2) }, () =>
        randomBlocks({ random, levels: levels - 1, count: 1 + Math.floor(random() * 2) }),
      );

      return { kind: 'list', ordered: random() < 0.4, items };
    }

    if (levels > 0 && pick < 0.5) {
      return {
        kind: 'quote',
        children: randomBlocks({ random, levels: levels - 1, count: 1 + Math.floor(random() * 2) }),
      };
    }

    if (pick < 0.6) return { kind: 'heading', level: 1 + Math.floor(random() * 6) };

    if (pick < 0.68) return { kind: 'code' };

    if (pick < 0.74) return { kind: 'table' };

    return pick < 0.78 ? { kind: 'rule' } : { kind: 'paragraph' };
  });
}

/** The lines of blocks, each led by `prefix` (the markers of the containers they stand in). */
function render(params: { blocks: readonly Block[]; prefix: string }): string[] {
  const { blocks, prefix } = params;

  return blocks.flatMap((block, index) => [
    ...(index === 0 ? [] : [prefix.trimEnd()]),
    ...renderBlock({ block, prefix }),
  ]);
}

function renderBlock(params: { block: Block; prefix: string }): string[] {
  const { block, prefix } = params;

  switch (block.kind) {
    case 'heading':
      return [`${prefix}${'#'.repeat(block.level)} A heading`];
    case 'code':
      return [`${prefix}\`\`\`ts`, `${prefix}run();`, `${prefix}\`\`\``];
    case 'table':
      return [`${prefix}| a | b |`, `${prefix}| - | - |`, `${prefix}| 1 | 2 |`];
    case 'rule':
      return [`${prefix}---`];
    case 'quote':
      return render({ blocks: block.children, prefix: `${prefix}> ` });
    case 'list':
      return block.items.flatMap((item, index) => {
        const marker = block.ordered ? `${String(index + 1)}. ` : '- ';
        const inner = render({ blocks: item, prefix: `${prefix}${' '.repeat(marker.length)}` });

        return inner.map((line, at) =>
          at === 0 ? `${prefix}${marker}${line.slice(prefix.length + marker.length)}` : line,
        );
      });
    default:
      return [
        `${prefix}Some words in a paragraph, with **strong** text and a [link](https://e.com).`,
      ];
  }
}

/** Where a markdown may stand: at the root, in a stack, in a section in a stack, three deep. */
const PLACES: Record<string, (markdown: ReturnType<typeof ui.markdown>) => unknown> = {
  'the root': (markdown) => markdown,
  'a stack': (markdown) => ui.stack(markdown),
  'a section in a stack': (markdown) => ui.stack(ui.section({ title: 'T' }, markdown)),
  'a list item in a section': (markdown) => ui.stack(ui.section({ title: 'T' }, ui.list(markdown))),
};

/** How many `list` components nest in each other, along the deepest path. */
function listDepth(node: unknown): number {
  if (typeof node !== 'object' || node === null) return 0;

  const record = node as { type?: string; children?: unknown[]; items?: unknown[] };
  const below = Math.max(0, ...(record.children ?? record.items ?? []).map(listDepth));

  return below + (record.type === 'list' ? 1 : 0);
}

const SEEDS = 150;

describe('a markdown nests as deep as a reader writes, wherever it stands', () => {
  it.each(Object.entries(PLACES))('is accepted, never too_deep, standing in %s', (_name, place) => {
    const failures: string[] = [];
    let nested = 0;

    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const random = seeded(seed);
      const blocks = randomBlocks({ random, levels: 6, count: 2 + Math.floor(random() * 4) });
      const source = render({ blocks, prefix: '' }).join('\n');
      const result = normaliseView(place(ui.markdown(source)));

      if (!result.ok) {
        failures.push(`seed ${String(seed)}: ${JSON.stringify(result.issues)}`);
        continue;
      }

      nested += listDepth(result.view) >= 2 ? 1 : 0;

      if (validateWire(result.view).length > 0) failures.push(`seed ${String(seed)}: not wire`);
    }

    expect(failures).toEqual([]);
    // The generator does nest: many documents hold lists in lists, so the property is not vacuous.
    expect(nested).toBeGreaterThan(30);
  });

  it('accepts a reply with headings, bullets four deep, steps, code, a table and a quote', () => {
    for (const [name, place] of Object.entries(PLACES)) {
      const result = normaliseView(place(ui.markdown(REPLY)));

      expect(result.ok, name).toBe(true);
    }
  });

  it('accepts nesting seven deep and keeps every line of it', () => {
    const result = normaliseView(ui.stack(ui.markdown(DEEP_REPLY)));

    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).toContain('seven');
    expect(JSON.stringify(result)).toContain('a list in that');
  });
});

describe('how much nesting stays structured, by where the markdown stands', () => {
  const bullets = (count: number) =>
    Array.from(
      { length: count },
      (_, index) => `${'  '.repeat(index)}- level ${String(index + 1)}`,
    );
  const structured = (params: { place: (markdown: never) => unknown; source: string }) => {
    const result = normaliseView(params.place(ui.markdown(params.source) as never));

    if (!result.ok) throw new Error(JSON.stringify(result.issues));

    return listDepth(result.view);
  };

  // The wire is 8 levels deep. In a stack the markdown's own stack is level 2, so its content has
  // 6; each nested list costs a list and an item stack (two levels), a heading costs one.
  it.each([
    ['in a stack, no heading', (markdown: never) => ui.stack(markdown), '', 3],
    ['in a stack, with headings', (markdown: never) => ui.stack(markdown), '# H\n\n', 2],
    [
      'in a section in a stack, no heading',
      (markdown: never) => ui.stack(ui.section({ title: 'T' }, markdown)),
      '',
      2,
    ],
    [
      'in a section in a stack, with headings',
      (markdown: never) => ui.stack(ui.section({ title: 'T' }, markdown)),
      '# H\n\n',
      2,
    ],
  ])('keeps the lists of a reply nested %s', (_name, place, heading, expected) => {
    const source = `${heading}${bullets(7).join('\n')}`;

    expect(structured({ place, source })).toBe(expected);
  });
});
