import { viewsChannelEntrySchema } from '@sheavly/protocol/views/views-channel.validator';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { describe, expect, it } from 'vitest';
import { refusalOf, uiWorld } from '../../testing/ui-world.fake.js';

const tests = {
  name: 'tests',
  ui: { views: ['tests.report'], surfaces: ['transcript', 'panel', 'notification'] },
} as const;

const REPORT = [
  '# Report',
  '',
  'All **green**, see [the log](https://example.com/log) or [bad](javascript:alert(1)).',
  '',
  '| Suite | Passed |',
  '| ----- | -----: |',
  '| unit  | 42 |',
  '',
  '```ts',
  'run();',
  '```',
  '',
  '<b>raw html</b>',
].join('\n');

/** Every component `type` written in a JSON value, read from its text. */
function typesIn(value: unknown): string[] {
  return [...JSON.stringify(value).matchAll(/"type":"([a-z-]+)"/g)].map(([, type]) => type ?? '');
}

describe('an extension’s markdown through context.ui', () => {
  it('arrives on the channel as core components only, and the entry validates', async () => {
    const world = await uiWorld({ extensions: [tests] });

    world.ui('tests').put({
      key: 'report',
      kind: 'tests.report',
      surface: 'transcript',
      view: ui.stack({ id: 'root' }, ui.markdown(REPORT)),
    });

    const [, put] = await world.entries();
    const types = typesIn(put);

    expect(viewsChannelEntrySchema.safeParse(put).success).toBe(true);
    expect(types).not.toContain('markdown');
    expect(types).toEqual(expect.arrayContaining(['section', 'text', 'table', 'code']));
    expect(JSON.stringify(put)).toContain('<b>raw html</b>');
    expect(JSON.stringify(put)).not.toContain('javascript:');
    expect(JSON.stringify(put)).toContain('https://example.com/log');
  });

  it('writes the same view for the same markdown, and the snapshot holds core components', async () => {
    const write = async () => {
      const world = await uiWorld({ extensions: [tests] });

      world
        .ui('tests')
        .put({ key: 'report', surface: 'panel', title: 'Report', view: ui.markdown(REPORT) });

      return (await world.registry.snapshot()).views[0]?.root;
    };

    const first = await write();

    expect(await write()).toEqual(first);
    expect(typesIn(first)).not.toContain('markdown');
  });

  it('expands markdown in a replacement and in appended items, too', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const handle = world.ui('tests').put({
      key: 'report',
      surface: 'transcript',
      view: ui.stack({ id: 'root' }, ui.text({ id: 'old', content: 'old' })),
    });

    handle.replace('old', ui.markdown({ id: 'note', source: '- one\n- two' }));
    handle.append('root', [ui.markdown('## Added')]);

    const entries = await world.entries();

    expect(entries.length).toBeGreaterThan(2);
    expect(typesIn(entries)).not.toContain('markdown');
    expect(typesIn(entries.slice(2))).toEqual(expect.arrayContaining(['list', 'section']));
  });

  it('writes a reply that nests deep, its deepest lists as indented lines', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const deep = '# Plan\n\n- a\n  - b\n    - c\n      - d\n        - e\n          - f';

    world.ui('tests').put({
      key: 'report',
      surface: 'transcript',
      view: ui.stack(ui.section({ title: 'Reply' }, ui.markdown(deep))),
    });

    const [, put] = await world.entries();

    expect(put).toMatchObject({ type: 'view_put' });
    expect(JSON.stringify(put)).toContain('- f');
    expect(typesIn(put)).not.toContain('markdown');
  });

  it('refuses a markdown past the view size at its own path, and writes nothing', async () => {
    const world = await uiWorld({ extensions: [tests] });
    // 150 code blocks: more than a stack holds, and no fit merges them into fewer components.
    const view = ui.stack(ui.markdown('```\nx\n```\n\n'.repeat(150)));
    const error = refusalOf(() =>
      world.ui('tests').put({ key: 'blocks', surface: 'transcript', view }),
    );
    const written = await world.entries();

    expect({ failure: error.failure, issues: error.issues }).toEqual({
      failure: 'invalid-view',
      issues: [{ path: 'root.children.0', code: 'too_big' }],
    });
    expect(written.map(({ type }) => type)).toEqual(['opened']);
  });

  it('refuses a markdown over 20,000 characters at its source', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const error = refusalOf(() =>
      world
        .ui('tests')
        .put({ key: 'report', surface: 'transcript', view: ui.markdown('x'.repeat(20_001)) }),
    );

    expect(error.issues).toEqual([{ path: 'root.source', code: 'too_big' }]);
  });
});
