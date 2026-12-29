/**
 * What this enforces: a presenter is a pure function of public builders, protocol types and the
 * host's normalisation (no I/O, no other module of the runtime), and every harness action a
 * presented view names is one the closed table reads, with arguments it takes. What it does NOT
 * enforce: that a presenter's output is right (the presenters' own tests), or an import built at
 * run time.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { normaliseView } from '@sheavly/ui/normalise/normalise.utils';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { presentedFixtures } from '../../testing/presenter-fixtures.fake.js';
import {
  actionsOf,
  presenterActionProblems,
  presenterSourceProblems,
} from '../../testing/presenter-guards.fake.js';

const FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const sources = () =>
  readdirSync(FOLDER)
    .filter((file) => file.endsWith('.ts'))
    .map((file) => ({ name: file, source: readFileSync(path.join(FOLDER, file), 'utf8') }));

/** A wire root made from authored components: the fixtures of a failing case. */
function rootOf(authored: Parameters<typeof normaliseView>[0]): ViewComponent {
  const normalised = normaliseView(authored);

  if (!normalised.ok) throw new TypeError('the fixture is not a valid view');

  return normalised.view;
}

describe('the presenters import only builders, protocol types and normaliseView', () => {
  it('holds for every source file of presenters/, which is not an empty set', () => {
    const files = sources();

    expect(files.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['present-message.utils.ts', 'present-approval.utils.ts']),
    );
    expect(presenterSourceProblems(files)).toEqual([]);
  });

  it.each([
    ['the client', "import { watch } from '@sheavly/client/watch.helper';", 'imports'],
    ['node', "import { readFile } from 'node:fs';", 'imports'],
    ['a module of the runtime', "import { x } from '../runtime/runtime.service.js';", 'imports'],
    ['a UI fake', "import { views } from '@sheavly/ui/testing/views.fake';", 'imports'],
    [
      'a protocol validator',
      "import { z } from '@sheavly/protocol/views/views.validator';",
      'imports',
    ],
    ['react', "import { useState } from 'react';", 'imports'],
    ['a re-export of the runtime', "export { x } from '../runtime/runtime.service.js';", 'imports'],
    [
      'a type imported as a value',
      "import { HarnessActionName } from '../action/action.types.js';",
      'as a value',
    ],
    ['a side-effect import', "import 'node:fs';", 'imports'],
    ['a dynamic import', "const m = await import('./other.js');", 'a dynamic import'],
    ['fetch', "await fetch('https://example.com');", 'fetch'],
    ['process', 'const home = process.env.HOME;', 'process'],
    ['the clock', 'const at = Date.now();', 'the clock'],
    ['randomness', 'const id = Math.random();', 'randomness'],
    ['a timer', 'setTimeout(() => {}, 1);', 'a timer'],
  ])('fails %s', (_name, source, says) => {
    const problems = presenterSourceProblems([{ name: 'bad.utils.ts', source }]);

    expect(problems).not.toEqual([]);
    expect(problems.join('\n')).toContain(says);
  });

  it('allows a builder, a type of the protocol, the closed table’s name as a type and a sibling', () => {
    const source = [
      "import { ui } from '@sheavly/ui/builders/builders.utils';",
      "import type { Child } from '@sheavly/ui/builders/builders.types';",
      "import type { ViewComponent } from '@sheavly/protocol/view/view.types';",
      "import type { HarnessActionName } from '../action/action.types.js';",
      "import { normaliseView } from '@sheavly/ui/normalise/normalise.utils';",
      "import { MAX_SHOWN_TEXT_CHARS } from './presenters.constants.js';",
    ].join('\n');

    expect(presenterSourceProblems([{ name: 'ok.utils.ts', source }])).toEqual([]);
  });
});

describe('every harness action a presenter emits is in the closed table', () => {
  it('holds for every presented fixture, which between them emit the actions presenters use', () => {
    const emitted = new Set<string>();

    for (const { name, view } of presentedFixtures()) {
      expect(presenterActionProblems(view.root), name).toEqual([]);

      for (const action of actionsOf(view.root)) emitted.add(action.name);
    }

    expect([...emitted].sort()).toEqual(['answer-approval', 'cancel-node', 'message-node']);
  });

  it('fails a name outside the table', () => {
    const root = rootOf(ui.button({ id: 'wipe', label: 'Wipe', action: { name: 'format-disk' } }));

    expect(presenterActionProblems(root)).toEqual([
      'wipe names format-disk, which is not in the closed harness table',
    ]);
  });

  it('fails an extension’s action name, which a harness view may not send', () => {
    const root = rootOf(ui.button({ id: 'go', label: 'Go', action: 'rerun-failed' }));

    expect(presenterActionProblems(root)).toHaveLength(1);
  });

  it.each([
    ['a payload with an extra key', { node: 'agent-1', extra: true }],
    ['no payload', undefined],
    ['a node that is not an id', { node: 'Not An Id' }],
  ])('fails cancel-node with %s', (_name, payload) => {
    const root = rootOf(
      ui.button({ id: 'stop', label: 'Stop', action: { name: 'cancel-node', payload } }),
    );

    expect(presenterActionProblems(root)).toEqual([
      'stop sends cancel-node with arguments the table does not take',
    ]);
  });

  it('fails an answer that is not an approval response', () => {
    const root = rootOf(
      ui.button({
        id: 'yes',
        label: 'Yes',
        action: {
          name: 'answer-approval',
          payload: { approval: 'a1', response: { decision: 'approve_everything' } },
        },
      }),
    );

    expect(presenterActionProblems(root)).toEqual([
      'yes sends answer-approval with arguments the table does not take',
    ]);
  });

  it('fails a form that lets the user type more than the table takes', () => {
    const root = rootOf(
      ui.form({
        id: 'say',
        fields: [
          { kind: 'text', name: 'text', label: 'Text' },
          { kind: 'text', name: 'node', label: 'Node' },
        ],
        submit: { label: 'Send', action: { name: 'message-node', payload: { node: 'agent-1' } } },
      }),
    );

    expect(presenterActionProblems(root)).toEqual([
      'say sends message-node with arguments the table does not take',
    ]);
  });
});
