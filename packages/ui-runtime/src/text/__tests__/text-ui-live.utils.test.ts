import { describe, expect, it } from 'vitest';
import { createUiRuntime } from '../../runtime/runtime.helper.js';
import { fakeSourcePort, outputParams } from '../../testing/source-port.fake.js';
import { entryEvent, putEntry } from '../../testing/view-entries.fake.js';
import { fakeViewFeed } from '../../testing/view-feed.fake.js';
import { TEXT_SURFACE_ORDER } from '../text.constants.js';
import { renderTextUi, viewTextOf } from '../text-ui.utils.js';

const tick = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

function setup(extra: Record<string, unknown> = {}) {
  const fake = fakeSourcePort();
  const driver = fakeViewFeed();
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: [], surfaces: [] },
    sources: fake.port,
  });

  driver.emit(
    entryEvent(
      putEntry({
        owner: 'build',
        root: {
          type: 'log',
          title: 'Output',
          source: { kind: 'node-output', node: 'c1' },
          ...extra,
        },
      }),
    ),
  );

  return { fake, runtime };
}

describe('the text UI with a bound log', () => {
  it('shows the canonical live line until the source is followed and has output', async () => {
    const { fake, runtime } = setup();

    expect(renderTextUi(runtime)).toContain('(live log: c1)');

    runtime.live().subscribe({
      params: outputParams({ node: 'c1', owner: { by: 'extension', extension: 'build' } }),
      listener: () => undefined,
    });
    fake.outputs[0]?.push(new TextEncoder().encode('step 1\nstep 2\n'));
    await tick();

    const text = renderTextUi(runtime);

    expect(text).toContain('Output\nstep 1\nstep 2');
    expect(text).not.toContain('(live log: c1)');
  });

  it('shows the last tail lines of the log and cleans what the node wrote', async () => {
    const { fake, runtime } = setup({ tail: 2 });
    const owner = { by: 'extension', extension: 'build' } as const;

    runtime.live().subscribe({
      params: outputParams({ node: 'c1', tail: 2, owner }),
      listener: () => undefined,
    });
    fake.outputs[0]?.push(
      new TextEncoder().encode('old\n\u001b[31mnew\u001b[0m\n\u001b]0;pwned\u0007last\u001b[2J\n'),
    );
    await tick();

    const text = renderTextUi(runtime);

    expect(text).toContain('Output\nnew\nlast');
    expect(text).not.toContain('old');
    expect(['\u001b', '\u0007'].filter((char) => text.includes(char))).toEqual([]);
    expect(text).not.toContain('pwned');
  });

  it('draws a view from the live sources it is given, not those of the runtime it draws', async () => {
    const { runtime } = setup();
    const other = fakeSourcePort();
    const following = createUiRuntime({
      feed: fakeViewFeed().feed,
      capabilities: { components: [], surfaces: [] },
      sources: other.port,
    });
    const view = TEXT_SURFACE_ORDER.flatMap((surface) => runtime.views(surface))[0];

    following.live().subscribe({
      params: outputParams({ node: 'c1', owner: { by: 'extension', extension: 'build' } }),
      listener: () => undefined,
    });
    other.outputs[0]?.push(new TextEncoder().encode('from elsewhere\n'));
    await tick();

    expect(view && viewTextOf({ view, runtime })).toContain('(live log: c1)');
    expect(view && viewTextOf({ view, runtime, live: following.live() })).toContain(
      'from elsewhere',
    );
  });

  it('does not show lines followed for a view of another owner', async () => {
    const { fake, runtime } = setup();

    runtime.live().subscribe({
      params: outputParams({ node: 'c1', owner: { by: 'extension', extension: 'other' } }),
      listener: () => undefined,
    });
    fake.outputs[0]?.push(new TextEncoder().encode('secret\n'));
    await tick();

    expect(renderTextUi(runtime)).not.toContain('secret');
  });
});
