// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useActedViews } from '../../testing/use-acted-views.fake.js';
import {
  action,
  button,
  click,
  reaches,
  stack,
} from '@sheavly/ui-runtime/testing/interaction-build.fake';

const draw = useActedViews();
const columns = [
  { key: 'name', label: 'Name', sortable: true },
  { key: 'size', label: 'Size', align: 'end', sortable: true },
];
const rows = [
  { id: 'r1', cells: { name: 'b.txt', size: 20 } },
  { id: 'r2', cells: { name: 'a.txt', size: 100 } },
  { id: 'r3', cells: { name: 'c.txt', size: 3 } },
];
const table = (more: object = {}, id: string | null = 'files') => ({
  type: 'table',
  ...(id !== null && { id }),
  caption: 'Files',
  columns,
  rows,
  ...more,
});
const names = () =>
  [...document.querySelectorAll('tbody tr')].map((row) => row.querySelector('th')?.textContent);

describe('a table is a real table in a region that scrolls and takes the keyboard', () => {
  it('draws a caption, headings that say their column and a heading for each row', () => {
    draw(stack(table()));

    const region = screen.getByRole('region', { name: 'Files' });

    expect(region.getAttribute('tabindex')).toBe('0');
    expect(within(region).getByRole('table', { name: 'Files' })).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((one) => one.getAttribute('scope'))).toEqual([
      'col',
      'col',
    ]);
    expect(screen.getAllByRole('rowheader').map((one) => one.textContent)).toEqual([
      'b.txt',
      'a.txt',
      'c.txt',
    ]);
  });

  it('aligns a column as the view says, and draws the width class for the stylesheet', () => {
    draw(stack(table()), 'narrow');

    expect(screen.getByText('20').getAttribute('data-align')).toBe('end');
    expect(document.querySelector('.sw-table')?.getAttribute('data-width')).toBe('narrow');
  });

  it('draws a cell the row lacks, a cell of null and a column called constructor as empty', () => {
    draw(
      stack(
        table({
          columns: [...columns, { key: 'constructor', label: 'Ctor' }],
          rows: [{ id: 'r1', cells: { name: 'x', size: null } }],
        }),
      ),
    );

    expect(screen.getAllByRole('cell').map((one) => one.textContent)).toEqual(['', '']);
  });

  it('draws what the view says when it has no rows, or nothing to say', () => {
    draw(stack(table({ rows: [], empty: 'No files yet' })));

    expect(screen.getByText('No files yet')).toBeTruthy();
  });

  it('writes a number in the format of its column and a text as it is, whatever the column says', () => {
    draw(
      stack(
        table({
          columns: [
            { key: 'name', label: 'Name', format: 'bytes' },
            { key: 'size', label: 'Size', format: 'number' },
            { key: 'span', label: 'Span', format: 'duration' },
          ],
          rows: [{ id: 'r1', cells: { name: '2 KB', size: 1234567, span: 1500 } }],
        }),
      ),
    );

    expect(screen.getByRole('rowheader').textContent).toBe('2 KB');
    expect(screen.getByText(new Intl.NumberFormat().format(1234567))).toBeTruthy();
    expect(screen.getByText(/^1\.5\s?s$/u)).toBeTruthy();
  });

  it('draws markup in a caption, a heading and a cell as text', () => {
    draw(
      stack(
        table({
          caption: '<b>Files</b>',
          columns: [{ key: 'name', label: '<i>Name</i>' }],
          rows: [{ id: 'r1', cells: { name: '<img src=x onerror=1>' } }],
        }),
      ),
    );

    expect(document.querySelector('b, i, img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=1>')).toBeTruthy();
  });

  it('draws the cells that are components, runs, switches and text as the runtime and the cell say', () => {
    draw(
      stack(
        table({
          columns: [
            { key: 'name', label: 'Name' },
            { key: 'flag', label: 'Flag' },
            { key: 'note', label: 'Note' },
          ],
          rows: [
            {
              id: 'r1',
              cells: {
                name: { type: 'text', content: 'from a text' },
                flag: true,
                note: [{ text: 'bold', strong: true }],
              },
            },
          ],
        }),
      ),
    );

    expect(screen.getByRole('rowheader').textContent).toContain('from a text');
    expect(screen.getByText('true')).toBeTruthy();
    expect(document.querySelector('td strong')?.textContent).toBe('bold');
  });
});

describe('a table sorts by its sortable headings, which are buttons', () => {
  it('says which columns can be sorted and which way the sorted one goes', () => {
    draw(stack(table({ sort: { by: 'name', dir: 'asc' } })));

    const headings = screen.getAllByRole('columnheader');

    expect(headings.map((one) => one.getAttribute('aria-sort'))).toEqual(['ascending', 'none']);
    expect(names()).toEqual(['a.txt', 'b.txt', 'c.txt']);
  });

  it('sorts with the keyboard, again for the other way, and keeps the choice in the runtime', async () => {
    draw(stack(table()));

    const user = userEvent.setup();
    const sortBySize = screen.getByRole('button', { name: 'Size' });

    await user.tab();
    await user.tab();
    await user.tab();
    await user.keyboard('{Enter}');

    expect(document.activeElement).toBe(sortBySize);
    expect(names()).toEqual(['c.txt', 'b.txt', 'a.txt']);
    expect(screen.getAllByRole('columnheader')[1]?.getAttribute('aria-sort')).toBe('ascending');

    await user.keyboard(' ');

    expect(names()).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(screen.getAllByRole('columnheader')[1]?.getAttribute('aria-sort')).toBe('descending');
  });

  it('sorts the numbers as numbers and the digits in a text as numbers, with an empty cell last', async () => {
    draw(
      stack(
        table({
          rows: [
            { id: 'r1', cells: { name: 'file10', size: null } },
            { id: 'r2', cells: { name: 'file2', size: 5 } },
          ],
        }),
      ),
    );

    await userEvent.setup().click(screen.getByRole('button', { name: 'Name' }));

    expect(names()).toEqual(['file2', 'file10']);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Size' }));

    expect(names()).toEqual(['file2', 'file10']);
  });

  it('sends the sort when the view sorts on the server, and leaves the rows as the view gave them', async () => {
    const view = draw(
      stack(
        table({ paging: { sortAction: action('sort-files') }, sort: { by: 'name', dir: 'asc' } }),
      ),
    );

    await view.interact({ step: { do: 'sort', component: 'files', key: 'size' } });

    expect(view.sent()).toEqual([
      reaches({
        action: 'sort-files',
        component: 'files',
        more: { values: { by: 'size', dir: 'asc' } },
      }),
    ]);
    expect(names()).toEqual(['b.txt', 'a.txt', 'c.txt']);
  });
});

describe('a table turns its pages with buttons that need an action', () => {
  it('draws Previous and Next, each enabled only when the view gave it an action, and the total', () => {
    draw(stack(table({ paging: { next: action('more'), total: 40 } })));

    expect(screen.getByRole('button', { name: 'Previous' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Next' }).hasAttribute('disabled')).toBe(false);
    expect(screen.getByText('40 in all')).toBeTruthy();
    expect(screen.getByRole('navigation')).toBeTruthy();
  });

  it('writes a large total in the number format of the reader, not as raw digits', () => {
    draw(stack(table({ paging: { next: action('more'), total: 1234567 } })));

    expect(document.querySelector('.sw-table-total')?.textContent).toBe(
      `${new Intl.NumberFormat().format(1234567)} in all`,
    );
  });

  it('sends the action of the page it turns to, with the reference of the table', async () => {
    const view = draw(
      stack(table({ paging: { next: action('more', { cursor: 'c2' }), prev: action('less') } })),
    );

    await view.interact({ step: { do: 'page', component: 'files', direction: 'next' } });
    await view.interact({ step: { do: 'page', component: 'files', direction: 'prev' } });

    expect(view.sent()).toEqual([
      reaches({
        action: 'more',
        component: 'files',
        more: { payload: { cursor: 'c2' } },
      }),
      reaches({ action: 'less', component: 'files' }),
    ]);
  });

  it('says the failure of a page that could not be turned in the first alert', async () => {
    const view = draw(stack(table({ paging: { next: action('more') } })));
    const outcome = await view.interact({
      step: { do: 'page', component: 'files', direction: 'next' },
      answer: { status: 500 },
    });

    expect(outcome.error).toBe('action failed');
    expect(screen.getAllByRole('alert')[0]?.textContent).toBe('action failed');
  });
});

describe('a row can have buttons of its own', () => {
  it('draws them in a last cell under a heading only a screen reader reads, and sends each', async () => {
    const view = draw(
      stack(
        table({
          rows: [
            {
              id: 'r1',
              cells: { name: 'a.txt', size: 1 },
              actions: [button('rerun', action('rerun'))],
            },
          ],
        }),
      ),
    );

    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeTruthy();

    await view.interact({ step: click('rerun') });

    expect(view.sent()).toEqual([reaches({ action: 'rerun', component: 'rerun' })]);
  });
});

describe('a table with no id is drawn inert', () => {
  it('draws no button to sort or page, is sorted as the view says and sends nothing', () => {
    draw(
      stack(table({ sort: { by: 'size', dir: 'desc' }, paging: { next: action('more') } }, null)),
    );

    expect(screen.queryByRole('button')).toBeNull();
    expect(names()).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(document.querySelector('[data-component]')).toBeNull();
    expect(screen.getAllByRole('columnheader')[1]?.getAttribute('aria-sort')).toBe('descending');
  });
});
