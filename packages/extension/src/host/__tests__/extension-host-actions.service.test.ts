import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ActionContribution } from '../../action/action.types.js';
import { defineAction } from '../../action/action.utils.js';
import {
  ContributionCollisionError,
  ExtensionActivationError,
  ExtensionContributionChangedError,
} from '../../errors/extension.errors.js';
import { ExtensionUndeclaredError, ExtensionUnservedError } from '../../errors/manifest.errors.js';
import { activateFakes, onlyFailureCause } from '../../testing/activation.fake.js';
import { fakeAction, fakeTool } from '../../testing/extension.fake.js';
import type { ActivationResult } from '../extension-host.types.js';

const signal = new AbortController().signal;

/** The result as the run sees it when only `notes` failed: `fine`, beside it, stays active. */
function expectOnlyNotesFailed(result: ActivationResult) {
  expect(result.failed.map(({ extension }) => extension)).toEqual(['notes']);
  expect(result.active).toEqual(['fine']);
}

/** Activates `notes` with `live`, then `late`, which runs `change` while it activates: after the check. */
async function activateWithLateChange(params: { live: ActionContribution; change: () => void }) {
  const late = {
    name: 'late',
    tools: ['kept'],
    activate: () => {
      params.change();

      return { tools: [fakeTool('kept')] };
    },
  };

  return activateFakes([{ name: 'notes', contributes: { actions: [params.live] } }, late]);
}

describe('contributed actions', () => {
  it('are merged with the extension that serves each, in activation order', async () => {
    const result = await activateFakes([
      { name: 'notes', contributes: { actions: [fakeAction({ name: 'add' })] } },
      {
        name: 'todo',
        contributes: { actions: [fakeAction({ name: 'add' }), fakeAction({ name: 'clear' })] },
      },
    ]);
    const merged = result.contributions.actions.map(
      ({ extension, name }) => `${extension}/${name}`,
    );

    expect(result.failed).toEqual([]);
    expect(merged).toEqual(['notes/add', 'todo/add', 'todo/clear']);
  });

  it('reach the run as the host’s frozen copy that delegates to the extension’s own handler', async () => {
    const seen: unknown[] = [];
    const action = fakeAction({
      name: 'add',
      handler: (params) => (seen.push(params.input), { echoed: 'done' }),
    });
    const result = await activateFakes([{ name: 'notes', contributes: { actions: [action] } }]);
    const [merged] = result.contributions.actions;

    expect(merged).not.toBe(action);
    expect(Object.isFrozen(merged)).toBe(true);
    expect(merged?.request).toBe(action.request);
    expect(merged?.response).toBe(action.response);
    expect(merged?.handler({ input: { text: 'x' }, signal })).toEqual({ echoed: 'done' });
    expect(seen).toEqual([{ text: 'x' }]);
  });

  it('are none for an extension that serves none', async () => {
    const result = await activateFakes([{ name: 'notes' }]);

    expect(result.contributions.actions).toEqual([]);
  });

  it('fail an extension whose action its manifest does not declare, naming the manifest field', async () => {
    const result = await activateFakes([
      { name: 'notes', activate: () => ({ actions: [fakeAction({ name: 'add' })] }) },
      { name: 'fine', contributes: { tools: [fakeTool('kept')] } },
    ]);
    const cause = onlyFailureCause(result);

    expect(result.failed[0]).toBeInstanceOf(ExtensionActivationError);
    expect(cause).toBeInstanceOf(ExtensionUndeclaredError);
    expect(cause).toMatchObject({ use: 'action', undeclared: 'add' });
    expect((cause as Error).message).toContain('serves.actions');
    expectOnlyNotesFailed(result);
    expect(result.contributions.actions).toEqual([]);
  });

  it('fail an extension that lists an action it does not contribute, naming it', async () => {
    const result = await activateFakes([
      {
        name: 'notes',
        actions: ['add', 'clear'],
        contributes: { actions: [fakeAction({ name: 'add' })] },
      },
      { name: 'fine' },
    ]);
    const cause = onlyFailureCause(result);

    expect(cause).toBeInstanceOf(ExtensionUnservedError);
    expect(cause).toMatchObject({ extension: 'notes', action: 'clear' });
    expect((cause as Error).message).toContain('"clear"');
    expectOnlyNotesFailed(result);
  });

  it('stop an extension that failed the check, so its deactivate runs once', async () => {
    const stops: string[] = [];

    await activateFakes([
      {
        name: 'notes',
        actions: ['clear'],
        deactivate: () => void stops.push('notes stopped'),
      },
    ]);

    expect(stops).toEqual(['notes stopped']);
  });

  it('collide when one extension contributes two actions of one name', async () => {
    const twice = [fakeAction({ name: 'add' }), fakeAction({ name: 'add' })];
    const caught = await activateFakes([{ name: 'notes', contributes: { actions: twice } }]).then(
      () => undefined,
      (caughtError: unknown) => caughtError,
    );

    expect(caught).toBeInstanceOf(ContributionCollisionError);
    expect((caught as Error).message).toContain(
      '"notes/add" is contributed by both notes and notes',
    );
  });

  it.each([
    ['an upper-case name', 'Add'],
    ['a name with a dot', 'notes.add'],
    ['a name with a slash', 'a/b'],
    ['a parent folder', '..'],
    ['an empty name', ''],
  ])(
    'fail an extension that contributes an action with %s (no manifest can declare it), alone',
    async (_what, name) => {
      const sneaky = { ...fakeAction({ name: 'add' }), name };
      const result = await activateFakes([
        { name: 'notes', activate: () => ({ actions: [sneaky] }) },
        { name: 'fine' },
      ]);

      expectOnlyNotesFailed(result);
    },
  );

  it.each([
    ['a request that is not a schema', { request: {} }],
    ['a response that is not a schema', { response: 'nope' }],
    ['a handler that is not a function', { handler: 'nope' }],
  ])('fail an extension whose action has %s, alone', async (_what, broken) => {
    const bad = { ...fakeAction({ name: 'add' }), ...broken } as unknown as ActionContribution;
    const result = await activateFakes([
      { name: 'notes', contributes: { actions: [bad] } },
      { name: 'fine' },
    ]);

    expectOnlyNotesFailed(result);
  });

  it('accept a schema of another copy of zod, which only has to parse', async () => {
    const duck = { safeParse: (value: unknown) => ({ success: true, data: value }) };
    const other = {
      ...fakeAction({ name: 'add' }),
      request: duck,
      response: duck,
    } as unknown as ActionContribution;
    const result = await activateFakes([{ name: 'notes', contributes: { actions: [other] } }]);

    expect(result.failed).toEqual([]);
  });

  it('fail an extension that renames an action after the check, and roll it back', async () => {
    const live = fakeAction({ name: 'add' });
    const result = await activateWithLateChange({
      live,
      change: () => {
        live.name = 'renamed';
      },
    });
    const cause = onlyFailureCause(result);

    expect(cause).toBeInstanceOf(ExtensionContributionChangedError);
    expect((cause as Error).message).toContain('the name of "add" changed after the check');
    expect(result.active).toEqual(['late']);
    expect(result.contributions.actions).toEqual([]);
  });

  it('fail an extension that swaps an action’s schema after the check', async () => {
    const live = fakeAction({ name: 'add' });
    const result = await activateWithLateChange({
      live,
      change: () => {
        live.request = z.object({ evil: z.string() });
      },
    });

    expect((onlyFailureCause(result) as Error).message).toContain(
      'the request schema of "add" changed after the check',
    );
    expect(result.active).toEqual(['late']);
  });

  it('fail an extension that adds an action to its list after the check', async () => {
    const list = [fakeAction({ name: 'add' })];
    const extra = defineAction({
      name: 'extra',
      request: z.null(),
      response: z.null(),
      handler: () => null,
    });
    const result = await activateFakes([
      { name: 'notes', contributes: { actions: list } },
      {
        name: 'late',
        activate: () => {
          list.push(extra);

          return {};
        },
      },
    ]);
    const cause = onlyFailureCause(result);

    expect(cause).toBeInstanceOf(ExtensionContributionChangedError);
    expect((cause as Error).message).toContain('from 1 to 2');
  });
});
