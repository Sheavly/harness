import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ExtensionActionError } from '../../errors/action.errors.js';
import { MAX_ACTION_RESPONSE_BYTES } from '../action.constants.js';
import type { ActionContribution, RecordedAction } from '../action.types.js';
import { defineAction } from '../action.utils.js';
import { ExtensionActions } from '../extension-actions.service.js';

const SECRET = 'the-handler-secret-never-told';

/** An action of `notes`, recorded as the host merges it. */
function recorded(action: ActionContribution, extension = 'notes'): RecordedAction {
  return { ...action, extension };
}

const add = defineAction({
  name: 'add',
  request: z.object({ title: z.string().min(1), count: z.number().int().default(1) }),
  response: z.object({ added: z.number() }),
  handler: ({ input }) => ({ added: input.count }),
});

/** An action whose handler is not held to its response schema, to answer what a schema refuses. */
function untyped(params: {
  name: string;
  response: z.ZodType;
  handler: () => unknown;
}): ActionContribution {
  return {
    name: params.name,
    request: z.null(),
    response: params.response,
    handler: params.handler,
  };
}

/** An action that never answers, and the signal its handler was given once it runs. */
function hanging(name: string) {
  let held: AbortSignal | undefined;
  const action: ActionContribution = {
    name,
    request: z.null(),
    response: z.null(),
    handler: ({ signal }) => {
      held = signal;

      return new Promise(() => undefined);
    },
  };

  return { action, given: () => held };
}

function actionsOf(list: ActionContribution[], options: { timeoutMs?: number } = {}) {
  return new ExtensionActions({
    actions: list.map((action) => recorded(action)),
    active: ['notes', 'quiet'],
    ...options,
  });
}

/** What a call to a failing action throws, so each test says what the caller is told. */
async function failureOf(promise: Promise<unknown>): Promise<ExtensionActionError> {
  const caught = await promise.then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );

  expect(caught).toBeInstanceOf(ExtensionActionError);

  return caught as ExtensionActionError;
}

/** The failure of a call to an action whose response schema accepts anything and whose handler answers `make()`. */
async function answeredLoosely(make: () => unknown): Promise<ExtensionActionError> {
  const loose = defineAction({
    name: 'loose',
    request: z.null(),
    response: z.any(),
    handler: make,
  });

  return failureOf(actionsOf([loose]).call({ extension: 'notes', action: 'loose', body: null }));
}

const call = (body: unknown, action = 'add', extension = 'notes') => ({ extension, action, body });

describe('calling an action', () => {
  it('parses the body with the action’s request schema, runs the handler on it and answers its response', async () => {
    const answer = await actionsOf([add]).call(call({ title: 'a', count: 3 }));

    expect(answer).toEqual({ added: 3 });
  });

  it('gives the handler the parsed value: defaults applied, unknown keys as the schema decides', async () => {
    const seen: unknown[] = [];
    const spy = defineAction({
      name: 'spy',
      request: z.object({ n: z.number().default(7) }),
      response: z.object({ ok: z.boolean() }),
      handler: ({ input }) => (seen.push(input), { ok: true }),
    });

    await actionsOf([spy]).call(call({}, 'spy'));

    expect(seen).toEqual([{ n: 7 }]);
  });

  it('answers the response schema’s output, so a transform or a strip applies', async () => {
    const strip = defineAction({
      name: 'strip',
      request: z.null(),
      response: z.object({ visible: z.string() }),
      handler: () => ({ visible: 'yes', hidden: SECRET }),
    });
    const answer = await actionsOf([strip]).call(call(null, 'strip'));

    expect(answer).toEqual({ visible: 'yes' });
    expect(JSON.stringify(answer)).not.toContain(SECRET);
  });

  it.each([null, 0, 'text', [1, 2], { nested: { a: [null] } }])(
    'takes and answers any JSON value: %j',
    async (value) => {
      const echo = defineAction({
        name: 'echo',
        request: z.json(),
        response: z.json(),
        handler: ({ input }) => input,
      });

      expect(await actionsOf([echo]).call(call(value, 'echo'))).toEqual(value);
    },
  );

  it('awaits a handler that answers later', async () => {
    const slow = defineAction({
      name: 'slow',
      request: z.null(),
      response: z.string(),
      handler: async () => 'late',
    });

    expect(await actionsOf([slow]).call(call(null, 'slow'))).toBe('late');
  });
});

describe('a body the request schema refuses', () => {
  it('is invalid_request, with the schema’s own issues by path, and the handler never runs', async () => {
    let ran = false;
    const guarded = defineAction({
      name: 'guarded',
      request: add.request,
      response: add.response,
      handler: () => ((ran = true), { added: 0 }),
    });
    const error = await failureOf(
      actionsOf([guarded]).call(call({ title: '', count: 1.5 }, 'guarded')),
    );

    expect(error.reason).toBe('invalid_request');
    expect(error.message).toMatch(/^title: .*; count: /);
    expect(ran).toBe(false);
  });

  it('names the body itself for a value of the wrong type', async () => {
    const error = await failureOf(actionsOf([add]).call(call('text')));

    expect(error.reason).toBe('invalid_request');
    expect(error.message).toMatch(/^\(body\): /);
  });

  it('lists at most a few issues and counts the rest', async () => {
    const wide = defineAction({
      name: 'wide',
      request: z.object(
        Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${String(i)}`, z.string()])),
      ),
      response: z.null(),
      handler: () => null,
    });
    const error = await failureOf(actionsOf([wide]).call(call({}, 'wide')));

    expect(error.message.split(';')).toHaveLength(11);
    expect(error.message).toContain('and 20 more');
  });

  it('is the extension’s failure, not the caller’s, when the schema itself throws', async () => {
    const throwing = {
      name: 'throwing',
      request: {
        safeParse: () => {
          throw new TypeError(SECRET);
        },
      },
      response: z.null(),
      handler: () => null,
    } as unknown as ActionContribution;
    const error = await failureOf(actionsOf([throwing]).call(call({}, 'throwing')));

    expect(error.reason).toBe('failed');
    expect(error.message).not.toContain(SECRET);
  });
});

describe('what an action answers that its response schema or JSON refuses', () => {
  it.each([
    ['a value off the response schema', () => ({ added: 'many' })],
    ['nothing', () => undefined],
  ])('is invalid_response for %s, with no value in the message', async (_what, handler) => {
    const broken = untyped({ name: 'broken', response: add.response, handler });
    const error = await failureOf(actionsOf([broken]).call(call(null, 'broken')));

    expect(error.reason).toBe('invalid_response');
    expect(error.message).toBe('Action broken of extension notes answered off its response schema');
  });

  it.each([
    [
      'an instance of a class',
      () =>
        new (class Point {
          x = 1;
        })(),
    ],
    ['a Symbol', () => Symbol('x')],
    ['a function', () => () => 1],
    ['a BigInt', () => 1n],
    ['a Map', () => new Map()],
    ['undefined', () => undefined],
    ['NaN', () => Number.NaN],
  ])(
    'is invalid_response for %s even under a schema that accepts anything',
    async (_what, make) => {
      const error = await answeredLoosely(make);

      expect(error.reason).toBe('invalid_response');
      expect(error.message).toBe(
        'Action loose of extension notes answered with a value that is not JSON',
      );
    },
  );

  it.each([
    [
      'a cyclic value',
      () => {
        const cycle: unknown[] = [];

        cycle.push(cycle);

        return cycle;
      },
    ],
    [
      'a value nested 100,000 deep',
      () => {
        let deep: unknown[] = [];

        for (let i = 0; i < 100_000; i += 1) deep = [deep];

        return deep;
      },
    ],
  ])('is invalid_response, not a thrown RangeError, for %s', async (_what, make) => {
    const error = await answeredLoosely(make);

    expect(error.reason).toBe('invalid_response');
    expect(error.message).toMatch(/^Action loose of extension notes answered with /);
  });

  it('is invalid_response for an answer over the size bound', async () => {
    const huge = defineAction({
      name: 'huge',
      request: z.null(),
      response: z.string(),
      handler: () => 'x'.repeat(MAX_ACTION_RESPONSE_BYTES),
    });
    const error = await failureOf(actionsOf([huge]).call(call(null, 'huge')));

    expect(error.reason).toBe('invalid_response');
    expect(error.message).toContain('too much data');
  });

  it('keeps the schema’s issue paths in the cause for a log, never the values', async () => {
    const broken = untyped({
      name: 'broken',
      response: add.response,
      handler: () => ({ added: SECRET }),
    });
    const error = await failureOf(actionsOf([broken]).call(call(null, 'broken')));

    expect(error.cause).toBe('added (invalid_type)');
    expect(JSON.stringify(error)).not.toContain(SECRET);
  });
});

describe('a handler that fails', () => {
  it.each([
    [
      'throws',
      () => {
        throw new TypeError(SECRET);
      },
    ],
    ['rejects', async () => Promise.reject(new TypeError(SECRET))],
  ])(
    'is `failed` when it %s, with a fixed message and the cause kept for a log',
    async (_how, handler) => {
      const failing = untyped({ name: 'failing', response: z.null(), handler });
      const error = await failureOf(actionsOf([failing]).call(call(null, 'failing')));

      expect(error).toMatchObject({
        reason: 'failed',
        extension: 'notes',
        action: 'failing',
        message: 'Action failing of extension notes failed',
      });
      expect(error.message).not.toContain(SECRET);
      expect((error.cause as Error).message).toBe(SECRET);
    },
  );

  it('is the fixed failure when the handler throws an ExtensionActionError of its own', async () => {
    const forged = untyped({
      name: 'forged',
      response: z.null(),
      handler: () => {
        throw new ExtensionActionError({
          reason: 'invalid_request',
          extension: 'notes',
          action: 'forged',
          message: SECRET,
        });
      },
    });
    const error = await failureOf(actionsOf([forged]).call(call(null, 'forged')));

    expect(error).toMatchObject({
      reason: 'failed',
      message: 'Action forged of extension notes failed',
    });
    expect(JSON.stringify([error.message, error.reason])).not.toContain(SECRET);
  });

  describe('past its time', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('is `timeout` after its time, even when it ignores its signal, and the handler’s signal aborts', async () => {
      vi.useFakeTimers();

      const unhandled = vi.fn();
      const { action, given } = hanging('hang');
      const pending = failureOf(actionsOf([action], { timeoutMs: 20 }).call(call(null, 'hang')));

      process.on('unhandledRejection', unhandled);

      try {
        await vi.advanceTimersByTimeAsync(19);

        expect(given()?.aborted).toBe(false);

        await vi.advanceTimersByTimeAsync(1);

        const error = await pending;

        expect(error.reason).toBe('timeout');
        expect(error.message).toBe('Action hang of extension notes ran past its time');
        expect(given()?.aborted).toBe(true);

        await vi.advanceTimersByTimeAsync(1000);
        await vi.runAllTimersAsync();

        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });
  });

  it('is `aborted` when the caller goes away, and the handler’s signal aborts with it', async () => {
    const gone = new AbortController();
    const { action, given } = hanging('waiting');
    const pending = failureOf(
      actionsOf([action]).call({ ...call(null, 'waiting'), signal: gone.signal }),
    );

    gone.abort();

    expect((await pending).reason).toBe('aborted');
    expect(given()?.aborted).toBe(true);
  });

  it('does not run the handler for a caller that is already gone', async () => {
    let ran = false;
    const never = defineAction({
      name: 'never',
      request: z.null(),
      response: z.null(),
      handler: () => ((ran = true), null),
    });
    const error = await failureOf(
      actionsOf([never]).call({ ...call(null, 'never'), signal: AbortSignal.abort() }),
    );

    expect(error.reason).toBe('aborted');
    expect(ran).toBe(false);
  });
});

describe('a name nothing is served under', () => {
  it('is unknown_extension for an extension that did not activate, naming it', async () => {
    const error = await failureOf(actionsOf([add]).call(call({}, 'add', 'ghost')));

    expect(error).toMatchObject({ reason: 'unknown_extension' });
    expect(error.message).toBe('No extension ghost is active in this conversation');
  });

  it('is unknown_action for an active extension that serves no such action, naming both', async () => {
    const error = await failureOf(actionsOf([add]).call(call({}, 'remove')));

    expect(error.reason).toBe('unknown_action');
    expect(error.message).toBe('Extension notes serves no action remove');
    expect((await failureOf(actionsOf([add]).call(call({}, 'add', 'quiet')))).reason).toBe(
      'unknown_action',
    );
  });

  it('does not serve the action of an extension that is not among the active ones', async () => {
    const stale = new ExtensionActions({ actions: [recorded(add, 'gone')], active: ['notes'] });

    expect((await failureOf(stale.call(call({ title: 'a' }, 'add', 'gone')))).reason).toBe(
      'unknown_extension',
    );
  });

  it.each([
    '..',
    '.',
    'a/b',
    '%2e%2e',
    '%2F',
    'notes/add',
    'Notes',
    'notes.add',
    'a b',
    'add\u0000',
    '',
    ' notes',
    'notes\n',
    '-notes',
    'x'.repeat(129),
    '__proto__',
  ])(
    'is not looked up for the name %j, which is not a kebab name, and the name is not echoed',
    async (name) => {
      const asExtension = await failureOf(actionsOf([add]).call(call({}, 'add', name)));
      const asAction = await failureOf(actionsOf([add]).call(call({}, name)));

      expect(asExtension.reason).toBe('unknown_extension');
      expect(asAction.reason).toBe('unknown_action');
      expect(asExtension.message).toBe('No extension has that name');
      expect(asAction.message).toBe('Extension notes serves no action by that name');
    },
  );

  it('is not fooled by a name that is an Object property', async () => {
    const error = await failureOf(actionsOf([add]).call(call({}, 'constructor')));

    expect(error.reason).toBe('unknown_action');
  });
});
