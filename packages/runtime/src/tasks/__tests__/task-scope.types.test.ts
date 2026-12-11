import { describe, expectTypeOf, it } from 'vitest';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import type { NodeControl } from '../../nodes/node-control.types.js';
import type { BackgroundTaskScope, TaskStarter } from '../task-scope.types.js';
import type { TaskRegistry } from '../tasks.service.js';

describe('the task scope contracts', () => {
  it('lets the registry and a scope start work through one TaskStarter', () => {
    expectTypeOf<TaskRegistry>().toExtend<TaskStarter>();
    expectTypeOf<BackgroundTaskScope>().toExtend<TaskStarter>();
  });

  it('never reads an absent session as every node: NodeControl always takes a sessionId', () => {
    expectTypeOf<Parameters<NodeControl['cancel']>[0]['sessionId']>().toEqualTypeOf<SessionId>();
    expectTypeOf<Parameters<NodeControl['interrupt']>[0]['sessionId']>().toEqualTypeOf<SessionId>();
    expectTypeOf<Parameters<NodeControl['group']>[0]['sessionId']>().toEqualTypeOf<SessionId>();
  });

  it('keeps the registry-wide verbs out of both scopes', () => {
    expectTypeOf<BackgroundTaskScope>().not.toHaveProperty('cancelAll');
    expectTypeOf<BackgroundTaskScope>().not.toHaveProperty('cancelSession');
    expectTypeOf<NodeControl>().not.toHaveProperty('start');
    expectTypeOf<Parameters<BackgroundTaskScope['get']>[0]>().toEqualTypeOf<TaskId>();
  });
});
