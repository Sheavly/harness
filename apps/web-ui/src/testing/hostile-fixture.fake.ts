import type { Fixture } from '@sheavly/ui-runtime/conformance/conformance.types';
import { entryEvent, putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import {
  HOSTILE_ANSWER_NAME,
  HOSTILE_LINKS_NAME,
  HOSTILE_MARKUP,
  HOSTILE_MARKUP_NAME,
  HOSTILE_SHORT_MARKUP,
} from './hostile-fixture.constants.js';

const action = { name: 'go' };
const ATTACHMENT = '123e4567-e89b-42d3-a456-426614174000';

/** The one view of a feed fixture, owned by `build`, with a title of its own that is as hostile as the rest. */
function viewFixture(params: { name: string; root: unknown; title: string }): Fixture {
  const entry = putEntry({ root: params.root, extra: { title: params.title } });

  return {
    name: params.name,
    covers: ['injection/markup'],
    input: { kind: 'feed', events: [entryEvent(entry)] },
    expect: { text: [] },
  };
}

/** A button that dispatches `go`, with `marker` as its label. */
function button(marker: string) {
  return { type: 'button', id: 'go', label: marker, action };
}

/**
 * One wire view with `marker` in every component that takes a string: 14 of the 16 (a stack and a
 * divider take none). A confirm's label is capped short, so it holds `short` instead.
 */
function markerRoot(params: { marker: string; short: string }): unknown {
  const { marker, short } = params;

  return {
    type: 'stack',
    id: 'root',
    children: [
      { type: 'text', content: marker },
      { type: 'section', title: marker, children: [{ type: 'text', content: 'inside' }] },
      { type: 'divider' },
      { type: 'code', text: marker },
      { type: 'list', items: [{ type: 'text', content: marker }] },
      {
        type: 'table',
        id: 'files',
        columns: [{ key: 'name', label: marker }],
        rows: [{ id: 'r1', cells: { name: marker } }],
      },
      { type: 'kv', items: [{ label: marker, value: marker }] },
      { type: 'progress', value: { done: 1, total: 2 }, label: marker, state: 'running' },
      { type: 'link', to: { url: 'https://example.com/docs' }, label: marker },
      { type: 'image', attachment: ATTACHMENT, alt: marker },
      { type: 'log', lines: [{ text: [{ text: marker }] }] },
      button(marker),
      {
        type: 'form',
        id: 'rename',
        fields: [
          { kind: 'text', name: 'title', label: marker },
          { kind: 'select', name: 'size', label: marker, options: [{ value: 'a', label: marker }] },
          {
            kind: 'multiselect',
            name: 'tags',
            label: marker,
            options: [{ value: marker, label: marker }],
          },
        ],
        submit: { label: marker, action },
      },
      {
        type: 'choice',
        id: 'pick',
        prompt: marker,
        // Values a catalogue must never use for an id or a name: markup, and a key that clobbers.
        options: [
          { value: marker, label: marker },
          { value: '__proto__', label: marker },
          { value: 'location', label: marker },
        ],
        action,
      },
      {
        type: 'confirm',
        id: 'ask',
        title: marker,
        message: marker,
        confirmLabel: short,
        tone: 'danger',
        child: { ...button(marker), id: 'delete' },
      },
    ],
  };
}

/**
 * A feed fixture whose one view holds `marker` (`HOSTILE_MARKUP` unless said) in 14 of the 16
 * components: a text, a section title, a code block, a list item, a table's column label and
 * cell, a `kv` label and value, a progress label, a link's label, an image's alt, a log line, a
 * button, every label and option of a form (a select and a multiselect included), a choice's
 * prompt, label and option value, a confirm's title, message and (short) label, and the view's own
 * title. Drawn as text whatever a UI does with it, so a sweep of its DOM finds nothing but text
 * nodes. The same view with a plain `marker` is its twin: the DOM of the two must have the same
 * elements and as many occurrences of their markers.
 */
export function hostileMarkupFixture(params: { marker?: string; short?: string } = {}): Fixture {
  const { marker = HOSTILE_MARKUP, short = HOSTILE_SHORT_MARKUP } = params;
  const fixture = viewFixture({
    name: HOSTILE_MARKUP_NAME,
    root: markerRoot({ marker, short }),
    title: marker,
  });

  return { ...fixture, expect: { text: [marker] } };
}

/**
 * A feed-and-interaction fixture whose button and form are answered with hostile messages: an
 * extension's own text is never drawn, only the fixed words (`action failed`, `invalid input`),
 * so a sweep after each step finds nothing and the markup is shown nowhere.
 */
export function hostileAnswerFixture(): Fixture {
  const view = hostileMarkupFixture();
  const events = view.input.kind === 'feed' ? view.input.events : [];

  return {
    name: HOSTILE_ANSWER_NAME,
    covers: ['injection/markup', 'interaction/errors'],
    input: {
      kind: 'interaction',
      events,
      steps: [
        {
          do: { do: 'click', component: 'go' },
          answer: { status: 500, message: HOSTILE_MARKUP },
          expect: {},
        },
        {
          do: { do: 'submit', component: 'rename' },
          answer: { status: 400, message: `values.title: ${HOSTILE_MARKUP}` },
          expect: {},
        },
        {
          do: { do: 'click', component: 'go' },
          answer: { status: 404, message: HOSTILE_MARKUP },
          expect: {},
        },
      ],
    },
    expect: { text: [] },
  };
}

/**
 * A tree fixture whose links go to addresses that run code or carry a document (`javascript:`,
 * `data:`, `file:`), as a link and as a run of a text, each with a plain stand-in (`alt`) the
 * runtime shows instead: no anchor may be drawn for any of them.
 */
export function hostileLinksFixture(): Fixture {
  const root = {
    type: 'stack',
    id: 'root',
    children: [
      {
        type: 'link',
        to: { url: 'javascript:alert(1)' },
        label: HOSTILE_SHORT_MARKUP,
        alt: 'blocked script link',
      },
      { type: 'link', to: { url: 'data:text/html,<script>1</script>' }, alt: 'blocked data link' },
      { type: 'link', to: { url: 'file:///etc/passwd' }, alt: 'blocked file link' },
      {
        type: 'text',
        content: [{ text: HOSTILE_SHORT_MARKUP, href: { url: 'javascript:alert(1)' } }],
        alt: 'blocked run link',
      },
    ],
  };

  // A tree fixture: the wire refuses such a link in a view, so it reaches a UI only through `resolve`.
  return {
    name: HOSTILE_LINKS_NAME,
    covers: ['injection/link'],
    input: { kind: 'tree', root },
    expect: {
      text: ['blocked script link', 'blocked data link', 'blocked file link', 'blocked run link'],
      absent: ['javascript:', 'data:text', 'file:///'],
    },
  };
}

/** Every hostile view a web catalogue is swept over. */
export function hostileFixtures(): Fixture[] {
  return [hostileMarkupFixture(), hostileAnswerFixture(), hostileLinksFixture()];
}
