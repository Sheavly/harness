import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import type { CoreComponentType } from '@sheavly/protocol/view/view.types';
import type { Fixture, FixtureExpectation } from '../conformance/conformance.types.js';
import { putFixture } from './conformance-build.fake.js';
import { coreSamples } from './core-samples.fake.js';

/**
 * What a UI must show for the sample of each core component. Keyed by the core types, so a
 * component added to the catalogue without an expectation here does not compile.
 */
function expectations(): Record<CoreComponentType, FixtureExpectation> {
  return {
    stack: { text: ['Label'] },
    section: { text: ['Section', 'Label'], order: ['Section', 'Label'] },
    divider: { text: ['above', 'below'], order: ['above', 'below'] },
    text: { text: ['Plain,', 'strong', 'code', 'link', 'https://example.com/docs'] },
    code: { text: ['answer.ts', 'const answer = 42;'], order: ['answer.ts', 'const answer = 42;'] },
    list: { text: ['Label', 'Second'], order: ['Label', 'Second'] },
    table: { text: ['Files', 'Name', 'readme.md', 'main.ts', 'Size', '2 KB', '9 KB'] },
    kv: { text: ['Branch', 'main'] },
    progress: { text: ['Build'] },
    link: { text: ['Docs', 'https://example.com/docs'] },
    image: { text: ['A diagram of the build'] },
    log: { text: ['Output', 'compiled 12 files'], order: ['Output', 'compiled 12 files'] },
    button: { text: ['Go'] },
    form: { text: ['Rename', 'Title', 'Save'], order: ['Rename', 'Title', 'Save'] },
    choice: {
      text: ['Pick one', 'Option A', 'Option B'],
      order: ['Pick one', 'Option A', 'Option B'],
    },
    confirm: {
      text: ['Delete the branch?', 'This cannot be undone.', 'Go'],
      order: ['Delete the branch?', 'This cannot be undone.', 'Go'],
    },
  };
}

/** A divider needs something on each side of it to be seen. */
function dividerRoot() {
  return {
    type: 'stack',
    children: [
      { type: 'text', content: 'above' },
      { type: 'divider' },
      { type: 'text', content: 'below' },
    ],
  };
}

/** Every link target kind, so a UI shows the destination whatever it points at (spec §4.1). */
function linkKindsFixture(): Fixture {
  const attachment = '123e4567-e89b-42d3-a456-426614174000';

  return putFixture({
    name: 'link/destination-kinds',
    covers: ['link', 'stack'],
    root: {
      type: 'stack',
      children: [
        { type: 'link', to: { url: 'https://example.com/a' }, label: 'a web page' },
        { type: 'link', to: { url: 'mailto:dev@example.com' }, label: 'an address' },
        { type: 'link', to: { attachment }, label: 'a file' },
        { type: 'link', to: { node: 'c1' }, label: 'a node' },
        { type: 'link', to: { view: 'build-log' }, label: 'a view' },
      ],
    },
    expect: {
      text: ['https://example.com/a', 'mailto:dev@example.com', attachment, 'c1', 'build-log'],
    },
  });
}

/** The core components: one fixture each, then the links of every target kind. */
export function coreFixtures(): Fixture[] {
  const samples = coreSamples();
  const expected = expectations();

  return [
    ...CORE_COMPONENT_TYPES.map((type) =>
      putFixture({
        name: `core/${type}`,
        covers: type === 'divider' ? ['divider', 'stack', 'text'] : [type],
        root: type === 'divider' ? dividerRoot() : samples[type],
        expect: expected[type],
      }),
    ),
    linkKindsFixture(),
  ];
}
