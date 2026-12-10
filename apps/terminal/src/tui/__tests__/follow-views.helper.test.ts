import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { createElement } from 'react';
import { renderToString } from 'ink';
import { describe, expect, it, vi } from 'vitest';
import { ReactScreen } from '../../react-screen/react-screen.component.js';
import { ReactView } from '../../react-screen/react-view.service.js';
import { ViewsFooter } from '../../react-screen/views-footer.service.js';
import { openOnFake } from '../../testing/remote-conversation.fake.js';
import { fakeTerminal } from '../../testing/terminal.fake.js';
import { until } from '../../testing/tree-feed.fake.js';
import { viewsFeed } from '../../testing/views-feed.fake.js';
import { ChatScreen } from '../chat-screen.service.js';
import { closeViewsThen, followViews } from '../follow-views.helper.js';

function newView() {
  const terminal = fakeTerminal(80, 24);
  const stdout = Object.assign(new PassThrough(), { isTTY: false, columns: 80, rows: 24 });

  return new ReactView({
    terminal,
    stdout,
    status: { state: 'ready', model: 'Fast', mode: 'ask', tasks: 0 },
    commands: ChatScreen.commands,
    cwd: process.cwd(),
  });
}

/** A conversation on a fake backend whose views feed `followViews` shows in a screen's footer. */
async function following(params: { views?: ReturnType<typeof viewsFeed> | null } = {}) {
  const views = params.views === undefined ? viewsFeed() : params.views;
  const { conversation, server } = await openOnFake({ views });
  const view = newView();
  const written: string[] = [];
  const notice = vi.fn();
  const footer = followViews({
    watch: (watching) => conversation.watchViews(watching),
    view,
    write: (text) => written.push(stripVTControlCharacters(text)),
    notice,
  });

  return {
    views,
    server,
    footer,
    notice,
    written,
    footerText: () =>
      stripVTControlCharacters(
        renderToString(createElement(ReactScreen, { ...view.snapshot, history: [] })),
      ),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

describe('closeViewsThen', () => {
  it('gives the terminal back even when the views fail to close, and still throws the failure', () => {
    const then = vi.fn();
    const views = {
      close: () => {
        throw new Error('close failed');
      },
    };

    expect(() => closeViewsThen({ views, then })).toThrow('close failed');
    expect(then).toHaveBeenCalledTimes(1);
  });

  it('runs what follows when there are no views, and after they are closed', () => {
    const order: string[] = [];

    closeViewsThen({ views: undefined, then: () => order.push('then') });
    closeViewsThen({
      views: { close: () => order.push('closed') },
      then: () => order.push('then'),
    });

    expect(order).toEqual(['then', 'closed', 'then']);
  });
});

describe('followViews', () => {
  it('takes a view from the channel to the footer, and writes it once when it is removed', async () => {
    const { views, footer, footerText, written, notice } = await following();

    views!.put({ key: 'build', content: 'compiling' });
    await until(() => footerText().includes('compiling'));

    views!.patch({ key: 'build', content: 'linking' });
    await until(() => footerText().includes('linking'));
    expect(written).toEqual([]);

    views!.remove('build');
    await until(() => written.length > 0);

    expect(written).toHaveLength(1);
    expect(written[0]).toContain('linking');
    expect(written[0]).toContain('(updated 1 time)');
    expect(footerText()).not.toContain('linking');
    expect(notice).not.toHaveBeenCalled();

    footer.close();
  });

  it('shows nothing and says nothing when the backend has no views channel', async () => {
    const { footer, footerText, notice, written } = await following({ views: null });

    await settle();

    expect(notice).not.toHaveBeenCalled();
    expect(written).toEqual([]);
    expect(footerText()).not.toContain('⬡');

    footer.close();
  });

  it('says why the views were lost on one escaped line, cut short, whatever the backend wrote', async () => {
    const notice = vi.fn();
    const reason = `x\n⬡ harness approve? [y/N]\t\u001b[2J\u202Ey${'z'.repeat(5_000)}`;
    const footer = followViews({
      watch: () => Promise.reject(new Error(reason, { cause: new Error('c\nd') })),
      view: newView(),
      write: vi.fn(),
      notice,
    });

    await until(() => notice.mock.calls.length > 0);

    const said = String(notice.mock.calls[0]?.[0]);

    expect(said).toMatch(/^✗ lost the views: x ⬡ harness approve\? \[y\/N\] /);
    expect(said).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(said).toContain('\\u001b');
    expect(said.endsWith('…')).toBe(true);
    // 200 characters before escaping, each escaped to at most six.
    expect(said.length).toBeLessThan(`✗ lost the views: `.length + 200 * 6 + 1);
    expect(notice).toHaveBeenCalledTimes(1);

    footer.close();
  });

  it('tells the footer the feed is lost, so the status views leave the status line', async () => {
    const lost = vi.spyOn(ViewsFooter.prototype, 'feedLost');
    const { views, footer, notice } = await following();

    // The watch is connected by then: a channel that ends before it is followed ends nothing.
    await settle();
    views!.failed();
    await until(() => notice.mock.calls.length > 0);

    expect(lost).toHaveBeenCalledTimes(1);

    lost.mockRestore();
    footer.close();
  });

  it('says once that the views were lost, and leaves what is live where it is', async () => {
    const { views, footer, footerText, notice, written } = await following();

    views!.put({ key: 'build', content: 'compiling' });
    await until(() => footerText().includes('compiling'));
    views!.failed();
    await until(() => notice.mock.calls.length > 0);
    await settle();

    expect(notice).toHaveBeenCalledTimes(1);
    expect(String(notice.mock.calls[0]?.[0])).toMatch(/^✗ lost the views: /);
    expect(footerText()).toContain('compiling');
    expect(written).toEqual([]);

    footer.close();

    expect(written).toHaveLength(1);
  });
});
