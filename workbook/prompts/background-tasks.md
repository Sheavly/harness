---
description: run_command, a background task, and inspect
workspace: basic
check:
  {
    'areas':
      [
        'packages/runtime/src/tasks',
        'packages/tools/src/tasks',
        'extensions/coding/src/run-command',
        'packages/process/src/process',
      ],
    'expect':
      { 'tools': ['run_command', 'inspect'], 'events': ['task_running'], 'outcome': 'completed' },
  }
---

Run pwd. Also start 'ls -la src' as a background task, then check its status with inspect on its node and tell me what it printed.
