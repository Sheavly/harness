import type { ExtensionPresenceOption, Presence } from '../ui/ui.types.js';
import { fakePresenceSource } from './presence-source.fake.js';
import { uiWorld } from './ui-world.fake.js';

/**
 * Test-only: a `ui` world of one extension, `tests`, that declared a view kind (so it may read
 * presence) over a source a test drives. `option` overrides what the host is given (a reporter
 * that throws, say); by default it is the source's own, whose `reported` records what was reported.
 */
export async function presenceWorld(
  params: {
    initial?: Presence;
    option?: (own: ExtensionPresenceOption) => ExtensionPresenceOption;
  } = {},
) {
  const fake = fakePresenceSource(params.initial);
  const world = await uiWorld({
    extensions: [{ name: 'tests', ui: { views: ['tests.run'], surfaces: ['transcript'] } }],
    presence: params.option ? params.option(fake.option) : fake.option,
  });

  return { fake, world, ui: world.ui('tests') };
}
