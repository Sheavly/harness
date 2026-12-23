import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ExtensionActionError } from '../../errors/action.errors.js';
import type { ActionContribution } from '../action.types.js';
import { ExtensionActions } from '../extension-actions.service.js';

const mods = { shift: false, ctrl: false, alt: false, meta: false };
const pointer = { t: 'pointer', phase: 'down', x: 0.5, y: 0.5, button: 0, mods };
const key = (name: string) => ({ t: 'key', phase: 'down', key: name, mods });

/**
 * An action as a careless extension writes it: its request schema takes any body, so the schema
 * itself would let a batch with Escape through. The handler says what it was given.
 */
function lax() {
  const handler = vi.fn((_call: { input: unknown }) => ({ ok: true }));
  const action: ActionContribution = {
    name: 'page-input',
    request: z.any(),
    response: z.object({ ok: z.boolean() }),
    handler,
  };
  const actions = new ExtensionActions({
    actions: [{ ...action, extension: 'browser' }],
    active: ['browser'],
  });
  const call = (body: unknown) =>
    actions.call({ extension: 'browser', action: 'page-input', body });

  return { call, handler };
}

async function refusal(promise: Promise<unknown>): Promise<ExtensionActionError | undefined> {
  const caught = await promise.then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );

  return caught instanceof ExtensionActionError ? caught : undefined;
}

describe('the host holds a media batch to the protocol before any handler runs', () => {
  it.each([
    ['Escape', [pointer, key('Escape')]],
    ['Esc in capitals with a space', [key(' ESC ')]],
    ['Control and 3', [{ ...key('3'), mods: { ...mods, ctrl: true } }]],
    ['text holding the Escape character', [{ t: 'text', text: 'a\u001b[A' }]],
    ['text holding a C1 control', [{ t: 'text', text: 'a\u009bA' }]],
    ['a position outside the frame', [{ ...pointer, x: 2 }]],
    ['more than 64 events', Array.from({ length: 65 }, () => pointer)],
    ['a field of its own', [{ ...pointer, extra: 1 }]],
    ['a mixed array whose last item is Escape', [null, 5, 'x', key('Escape')]],
  ])('refuses %s, and the lax handler never runs', async (_name, input) => {
    const { call, handler } = lax();
    const failure = await refusal(call({ view: 'main', component: 'page', input }));

    expect(failure?.reason).toBe('invalid_request');
    expect(failure?.message).toContain('input is not a media batch');
    expect(handler).not.toHaveBeenCalled();
  });

  it('says what is wrong in the protocol words and never copies the value in', async () => {
    const { call } = lax();
    const failure = await refusal(call({ input: [{ t: 'text', text: 'SECRET\u001b' }] }));

    expect(failure?.message).toContain('the Escape character is never forwarded');
    expect(failure?.message).not.toContain('SECRET');
  });

  it('passes a valid batch through to the handler', async () => {
    const { call, handler } = lax();
    const input = [pointer, key('a'), { t: 'text', text: 'héllo\tthere\n' }];

    await expect(call({ view: 'main', component: 'page', input })).resolves.toEqual({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no input', { view: 'main' }],
    ['an input that is a string', { input: 'Escape' }],
    ['an input that is a number', { input: 27 }],
    ['an input that is an object', { input: { t: 'key', key: 'Escape' } }],
    ['an empty array', { input: [] }],
    ['an array of numbers', { input: [27, 28] }],
    ['an array of strings', { input: ['Escape'] }],
    ['an array of objects with another tag', { input: [{ t: 'other', key: 'Escape' }] }],
    ['an array of objects with no tag', { input: [{ key: 'Escape' }] }],
    ['a body that is not an object', 'Escape'],
    ['a null body', null],
    ['a body that is an array', [{ t: 'key', key: 'Escape' }]],
  ])('does not touch an ordinary action: %s', async (_name, body) => {
    const { call, handler } = lax();

    await expect(call(body)).resolves.toEqual({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('the body is read once, and the check, the schema and the handler share that copy', () => {
  it('gives the handler what the check saw: a getter that says Escape only the second time', async () => {
    const { call, handler } = lax();
    let reads = 0;
    const body = {
      get input() {
        reads += 1;

        return reads === 1 ? [pointer] : [key('Escape')];
      },
    };

    await call(body);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0].input).toEqual({ input: [pointer] });
    expect(reads).toBe(1);
  });

  it('refuses a body that cannot be copied as data, and the handler never runs', async () => {
    const { call, handler } = lax();
    const failure = await refusal(call({ input: () => 'a function' }));

    expect(failure?.reason).toBe('invalid_request');
    expect(failure?.message).toContain('cannot be read as data');
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses an own __proto__ key, which a handler copying the body could turn into a prototype', async () => {
    const { call, handler } = lax();
    const body: unknown = JSON.parse('{"__proto__":{"input":[{"t":"key","key":"Escape"}]}}');
    const failure = await refusal(call(body));

    expect(failure?.reason).toBe('invalid_request');
    expect(failure?.message).toContain('__proto__');
    expect(handler).not.toHaveBeenCalled();
  });
});
