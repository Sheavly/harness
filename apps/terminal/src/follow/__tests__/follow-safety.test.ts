import { afterEach, describe, expect, it, vi } from 'vitest';
import { showing } from '../testing/follow-show.fake.js';
import { followWorld } from '../testing/follow-world.fake.js';

const CTRL_C = '\u0003';
const TASK = '00000000-0000-4000-8000-000000000001';

afterEach(() => vi.unstubAllEnvs());

/** The helper says `reply` in a run it was given the task `task` for, and the follower draws it. */
async function drawn(params: { reply: string; task?: string; env?: NodeJS.ProcessEnv }) {
  const world = followWorld();
  const { helper } = world;

  helper.runStarted({ cause: 'prompt', messageId: TASK, text: params.task ?? 'Report' });
  helper.event({ event: { seq: 1, type: 'text_delta', text: `${params.reply}\n` } });
  helper.event({
    event: {
      seq: 2,
      type: 'done',
      reason: 'completed',
      session: { id: 'helper', rootId: 'helper', depth: 1 },
    },
  });

  const shown = showing({ world, node: 'helper', ...(params.env && { env: params.env }) });

  await shown.started();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await shown.type(CTRL_C);
  await shown.done;

  return shown;
}

describe('what a followed sub-agent says is drawn as the chat draws it', () => {
  it('escapes a terminal sequence and a bidi control in its reply and in its task', async () => {
    const hostile = 'before\u001b]52;c;data\u0007after\u202eevil\u001b[2J';
    const shown = await drawn({ reply: hostile, task: `task${hostile}` });

    for (const injected of ['\u001b]52', '\u0007', '\u202e', '\u001b[2J']) {
      expect(shown.drawn()).not.toContain(injected);
    }

    expect(shown.text()).toContain('\\u001b]52;c;data\\u0007after\\u202e');
  });

  it('draws a line of 10,000 characters in rows no wider than the terminal', async () => {
    const shown = await drawn({ reply: 'x'.repeat(10_000) });
    const rows = shown.text().split('\n');

    expect(rows.filter((row) => row.includes('xxxx')).length).toBeGreaterThan(1);
    expect(Math.max(...rows.map((row) => row.length))).toBeLessThanOrEqual(80);
  });

  it('draws no colour with NO_COLOR set, even to an empty value, and some without it', async () => {
    const styled = await drawn({ reply: '**bold** reply' });

    // The repo treats an empty NO_COLOR as set; no-color.org says it must be non-empty to count.
    vi.stubEnv('NO_COLOR', '');

    const plain = await drawn({ reply: '**bold** reply' });
    // A foreground colour or bold: the shell marks and the resets stay, as in the chat.
    const colours = ['\u001b[3', '\u001b[9', '\u001b[1m'];
    const coloured = (output: string) => colours.some((code) => output.includes(code));

    expect(coloured(styled.drawn())).toBe(true);
    expect(coloured(plain.drawn())).toBe(false);
    expect(plain.text()).toContain('bold');
  });

  it('refuses a theme there is not, before anything is drawn', async () => {
    const world = followWorld();
    const shown = showing({ world, node: 'helper', env: { SHEAVLY_THEME: 'nonexistent' } });

    await expect(shown.done).rejects.toThrow('nonexistent');
    expect(shown.drawn()).toBe('');
    expect(world.routes()).toEqual([]);
  });
});
