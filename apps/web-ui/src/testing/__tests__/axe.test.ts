// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ViewFrame } from '../../catalogue/view-frame.component.js';
import { webCatalogue } from '../../catalogue/web-catalogue.utils.js';
import { AXE_ALLOWANCES } from '../axe.constants.js';
import { axeFixtures, axeViolationsIn } from '../axe.fake.js';
import { mountDomWith } from '../dom-mount.fake.js';
import { everyComponentRoot } from '../every-component-view.fake.js';
import { sweptFixtures } from '../fixture-sweep.fake.js';
import { bytesOfKind } from '../image-bytes.fake.js';
import { useConversationPage } from '../use-conversation-page.fake.js';
import { useObjectUrls } from '../use-object-urls.fake.js';

const open = useConversationPage();

useObjectUrls();

/** The rule a line of axe's findings is about: it starts the line. */
const ruleOf = (line: string) => line.split(' ')[0] ?? line;

describe('axe-core finds nothing wrong in what the web catalogue draws', () => {
  it('breaks no rule, in any fixture or hostile view or after any step, but those named and justified', async () => {
    const mount = mountDomWith({ catalogue: webCatalogue, frame: ViewFrame });
    const results = await axeFixtures({ mount });
    const unexpected = results.flatMap(({ name, problems }) =>
      problems
        .filter((line) => !Object.hasOwn(AXE_ALLOWANCES[name] ?? {}, ruleOf(line)))
        .map((line) => `${name}: ${line}`),
    );

    expect(results).toHaveLength(sweptFixtures().length);
    expect(unexpected).toEqual([]);
  }, 120_000);

  // The table is empty today, so this guards the entries a future change adds, and nothing yet.
  it('keeps no allowance for a fixture that does not exist or a rule it no longer breaks', async () => {
    const mount = mountDomWith({ catalogue: webCatalogue, frame: ViewFrame });
    const results = await axeFixtures({ mount });
    const stale = Object.entries(AXE_ALLOWANCES).flatMap(([name, rules]) => {
      const found = results.find((result) => result.name === name)?.problems.map(ruleOf) ?? [];

      return Object.keys(rules)
        .filter((rule) => !found.includes(rule))
        .map((rule) => `${name}: ${rule}`);
    });

    expect(stale).toEqual([]);
  }, 120_000);
});

describe('axe-core finds nothing wrong in the page ConversationViews makes', () => {
  it('breaks no rule, the landmark rules included, in a main with a view of every component', async () => {
    const page = open({
      handlers: {
        getAttachment: () => ({
          bytes: bytesOfKind({ kind: 'png', length: 32 }),
          mediaType: 'image/png',
          name: undefined,
        }),
      },
    });

    page.container.setAttribute('role', 'main');
    page.putRoot({ key: 'every', rev: 1, root: everyComponentRoot() });
    await page.widthTo(1200);
    await screen.findAllByRole('button', { name: 'Go' });
    await waitFor(() => expect(page.container.querySelector('img')).not.toBeNull());

    expect(await axeViolationsIn({ root: page.container, disabled: ['color-contrast'] })).toEqual(
      [],
    );
  });

  it('gives no violation for two views of one owner: a group is no landmark, so no two share a name', async () => {
    const page = open();

    page.container.setAttribute('role', 'main');
    page.put({ key: 'first', rev: 1, content: 'the first view' });
    page.put({ key: 'second', rev: 1, content: 'the second view' });
    await page.widthTo(1200);
    await screen.findByText('the second view');

    const frames = page.container.querySelectorAll('.sw-view');

    expect([...frames].map((frame) => frame.getAttribute('aria-label'))).toEqual([
      'build',
      'build',
    ]);
    expect(await axeViolationsIn({ root: page.container, disabled: ['color-contrast'] })).toEqual(
      [],
    );
  });
});
