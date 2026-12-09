---
description: a persistent service started with start_service, then stopped with control (cancel)
workspace: basic
maxTurns: 10
check:
  {
    'areas':
      [
        'extensions/coding/src/run-command',
        'packages/tools/src/tasks',
        'packages/loop/src/stream-agent',
        'apps/backend/src/harness',
      ],
    'expect':
      {
        'tools': ['start_service', 'control'],
        'events': ['task_running'],
        'reply': ['SERVICE_STOPPED'],
        'outcome': 'completed',
      },
    'forbid': { 'tools': ['task_status'] },
  }
---

Start this long-running process as a service, not as a finite check:

- `node -e 'setInterval(() => {}, 1000)'`

Do not wait for it to exit. As soon as it has started, find its node with nodes and stop it with control (action cancel), then reply with
the single word SERVICE_STOPPED.
