import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { entryEvent, putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { defaultPalette } from '../../theme/palette.utils.js';
import { terminalCatalogue } from '../../views/terminal-catalogue.utils.js';
import { drawViews } from '../draw-views.helper.js';

function boundView() {
  const driver = fakeViewFeed();
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: capabilitiesOf({ catalogue: terminalCatalogue, surfaces: ['panel'] }),
  });

  driver.emit(
    entryEvent(
      putEntry({
        owner: 'build',
        root: { type: 'log', title: 'Output', source: { kind: 'node-output', node: 'c1' } },
      }),
    ),
  );

  return { runtime, views: runtime.views('transcript') };
}

const draw = (params: Partial<Parameters<typeof drawViews>[0]>) => {
  const { runtime, views } = boundView();
  const rows = drawViews({
    runtime,
    views,
    columns: 60,
    palette: defaultPalette,
    noColor: true,
    ...params,
  });

  return stripVTControlCharacters(rows.join('\n'));
};

describe('drawViews with the lines a screen follows', () => {
  it('draws a bound log as the name of its node when it is given no lines', () => {
    expect(draw({})).toContain('(live log: c1)');
  });

  it('draws the lines it is given for the owner of the view, up to the rows it has', () => {
    const asked: unknown[] = [];
    const text = draw({
      live: {
        rows: 2,
        reader: (params) => {
          asked.push(params.owner);

          return { status: 'live', lines: ['one', 'two', 'three'], version: 1 };
        },
      },
    });

    expect(text).toContain('▸ 1 earlier line\n');
    expect(text).toContain('two');
    expect(text).toContain('three');
    expect(text).not.toContain('one');
    expect(asked).toEqual([{ by: 'extension', extension: 'build' }]);
  });
});
