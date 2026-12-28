import { describe, expect, it, vi } from 'vitest';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { PageActionError } from '../../driver/driver.errors.js';
import { sessionWorld } from '../../testing/session-world.fake.js';
import { BrowserFleet } from '../browser-fleet.service.js';
import { BrowserSlots } from '../browser-slots.service.js';

describe('the browsers of a fleet', () => {
  it('are made once for a session, and never again for one that ended', async () => {
    const world = sessionWorld();
    const create = vi.fn(() => world.sessions);
    const fleet = new BrowserFleet({ main: world.owner, max: 4, create });

    expect(fleet.of(undefined)).toBe(fleet.of(undefined));
    expect(create).toHaveBeenCalledTimes(1);

    await fleet.endSession(world.owner);

    expect(() => fleet.of(undefined)).toThrow(PageActionError);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('the place a browser takes', () => {
  it('is given back when its work cannot even start, so the next browser may take it', async () => {
    const slots = new BrowserSlots(1);
    const takeSlot = () => slots.take({ main: true });
    const tasks = new TaskRegistry();

    vi.spyOn(tasks, 'start').mockImplementation(() => {
      throw new Error('the session is closed');
    });

    const failing = sessionWorld({ takeSlot, tasks });

    await expect(failing.visit('https://example.com/')).rejects.toThrow('the session is closed');
    await expect(sessionWorld({ takeSlot }).visit('https://example.com/')).resolves.toBeDefined();
  });
});
