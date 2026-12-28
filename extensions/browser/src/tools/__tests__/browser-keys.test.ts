import { describe, expect, it } from 'vitest';
import { openToolWorld, toolWorld } from '../../testing/tool-world.fake.js';

describe('browser_keyboard', () => {
  it('presses an allowed key, holds one down and lets it up, and types a text key by key', async () => {
    const world = await openToolWorld();

    await world.call('browser_keyboard', { action: 'press', key: 'Shift+Tab' });
    await world.call('browser_keyboard', { action: 'down', key: 'Shift' });
    await world.call('browser_keyboard', { action: 'up', key: 'Shift' });
    await world.call('browser_keyboard', { action: 'type', text: 'hello', delay_ms: 20 });
    await world.call('browser_keyboard', { action: 'type', text: 'x' });

    expect(world.page().pressed).toEqual(['Shift+Tab']);
    expect(world.page().strokes).toEqual([
      { action: 'down', key: 'Shift' },
      { action: 'up', key: 'Shift' },
      { action: 'type', text: 'hello', delayMs: 20 },
      { action: 'type', text: 'x', delayMs: 0 },
    ]);
  });

  it.each([
    'Control+t',
    'Control+n',
    'Control+Shift+i',
    'Control+p',
    'Control+s',
    'Control+o',
    'Alt+ArrowLeft',
    'Control+v',
    'F12',
  ])(
    'refuses the browser shortcut %s, saying which are refused, and presses nothing',
    async (key) => {
      const world = await openToolWorld();
      const result = await world.call('browser_keyboard', { action: 'press', key });

      expect(result.isError).toBe(true);
      expect(result.content).toContain('Shortcuts of the browser itself are refused');
      expect(result.content).toContain('developer tools');
      expect(world.page().pressed).toEqual([]);
    },
  );

  it.each(['Control', 'Meta', 'Alt', 'Control+a', 'Shift+a', 'F5', 'ab', 'ContextMenu'])(
    'holds down no %s: only a key of the list, or Shift',
    async (key) => {
      const world = await openToolWorld();

      for (const action of ['down', 'up']) {
        expect((await world.call('browser_keyboard', { action, key })).isError).toBe(true);
      }

      expect(world.page().strokes).toEqual([]);
    },
  );

  it.each([
    ['a press with no key', { action: 'press' }],
    ['a press with a text', { action: 'press', key: 'a', text: 'b' }],
    ['a press with a delay', { action: 'press', key: 'a', delay_ms: 5 }],
    ['a hold with a delay', { action: 'down', key: 'a', delay_ms: 5 }],
    ['a typed text with no text', { action: 'type' }],
    ['a typed text with a key', { action: 'type', text: 'a', key: 'a' }],
    ['a text of more than 5000 characters', { action: 'type', text: 'x'.repeat(5001) }],
    ['a delay over the limit', { action: 'type', text: 'a', delay_ms: 201 }],
    [
      'a text that cannot be typed in the time there is',
      { action: 'type', text: 'x'.repeat(300), delay_ms: 200 },
    ],
    [
      'a longer text, by its characters and not its bytes',
      { action: 'type', text: '\u{1F600}'.repeat(51), delay_ms: 200 },
    ],
    ['an empty key', { action: 'press', key: '' }],
    ['a key too long', { action: 'press', key: 'x'.repeat(41) }],
  ])('refuses %s, and does nothing', async (_name, input) => {
    const world = await openToolWorld();

    expect((await world.call('browser_keyboard', input)).isError).toBe(true);
    expect([...world.page().pressed, ...world.page().strokes]).toEqual([]);
  });

  it('needs an open browser, and starts none', async () => {
    const world = toolWorld();

    expect((await world.call('browser_keyboard', { action: 'press', key: 'Tab' })).isError).toBe(
      true,
    );
    expect(world.driver.browsers).toHaveLength(0);
  });
});

describe('browser_select', () => {
  it('chooses by value, or by label', async () => {
    const world = await openToolWorld();

    await world.call('browser_select', { ref: 'e2', value: 'g' });
    await world.call('browser_select', { ref: 'e2', label: 'Red' });

    expect(world.page().selected).toEqual([
      { ref: 'e2', choice: { value: 'g' } },
      { ref: 'e2', choice: { label: 'Red' } },
    ]);
  });

  it.each([
    ['both', { ref: 'e2', value: 'g', label: 'Green' }],
    ['neither', { ref: 'e2' }],
    ['a reference that names more than an element', { ref: "e2'] > *", value: 'g' }],
    ['an option text over the limit', { ref: 'e2', value: 'x'.repeat(501) }],
  ])('refuses %s, and chooses nothing', async (_name, input) => {
    const world = await openToolWorld();

    expect((await world.call('browser_select', input)).isError).toBe(true);
    expect(world.page().selected).toEqual([]);
  });
});
