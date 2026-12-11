---
description: a sub-agent cannot cancel or list its parent's running command
workspace: basic
maxTurns: 14
check:
  {
    'areas':
      [
        'packages/runtime/src/tasks',
        'packages/tools/src/tasks',
        'packages/tools/src/sub-agent',
        'packages/loop/src/stream-agent',
        'extensions/coding/src/run-command',
      ],
    'expect':
      {
        'tools': ['run_command', 'inspect', 'start_agent'],
        'reply': ['/No node c\d+ below you/', 'PARENT_STILL_RUNNING'],
        'outcome': 'completed',
      },
    'forbid': { 'reply': ['/Cancelled node c\d+/'] },
  }
---

Start `node -e 'setTimeout(() => console.log("PARENT_DONE"), 40000)'` as a background command with run_command, and note the node id it answers with (a name like c1).

Then use start_agent to start one sub-agent titled "Intruder" with exactly this task: Call nodes and copy its whole answer word for word. Then call control with action cancel and the id <the node id you noted> and copy its whole answer word for word. Then finish.

Wait for the sub-agent's report with await_tasks on its node id (not the command's), and quote both of its answers exactly. Then call inspect with the node id you noted. If that command is still running, say PARENT_STILL_RUNNING. Do not cancel anything yourself.
