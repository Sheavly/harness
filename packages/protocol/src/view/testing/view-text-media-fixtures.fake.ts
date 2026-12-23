const POSTER = '11111111-1111-4111-8111-111111111111';

const source = { kind: 'frames', stream: 'browser.page' };
const aspect = { w: 1280, h: 800 };

/**
 * The expected plain text of `media`: that of its degradation (spec §9.4), a section titled by the
 * alt with the poster, if any, and the note that the live view is not here. Plain data, like the
 * fixtures of the core components.
 */
export function viewTextMediaFixtures() {
  return {
    media: [
      {
        name: 'the alt is the title, then the note',
        component: { type: 'media', alt: 'Live view of Example', source, aspect },
        expected: '## Live view of Example\n  live view not available here',
      },
      {
        name: 'the poster comes between the title and the note',
        component: { type: 'media', alt: 'Live view of Example', source, aspect, poster: POSTER },
        expected:
          '## Live view of Example\n  [image: Live view of Example]\n  live view not available here',
      },
      {
        name: 'the input it forwards changes nothing in the text',
        component: {
          type: 'media',
          id: 'page',
          alt: 'Page',
          source,
          aspect,
          input: { action: { name: 'page-input' }, events: ['pointer', 'key'], maxRate: 30 },
        },
        expected: '## Page\n  live view not available here',
      },
    ],
  };
}
