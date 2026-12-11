---
description: two sub-agents run background commands at once; every node id in the run is different
workspace: basic
maxTurns: 14
check:
  {
    'areas':
      [
        'packages/runtime/src/tasks',
        'packages/tools/src/sub-agent',
        'packages/tools/src/tasks',
        'packages/loop/src/stream-agent',
        'packages/host/src/host',
        'extensions/coding/src/run-command',
      ],
    'expect':
      {
        'tools': ['start_agent', 'await_tasks'],
        'events': ['task_running'],
        'reply': ['SHARED_IDS_LISTED', '/IDS: c\d+, c\d+, c\d+, c\d+/'],
        'outcome': 'completed',
      },
    'forbid': { 'reply': ['/IDS: .*\b(c\d+)\b.*\b\1\b/'] },
  }
---

Use start_agent twice, at the same time, to start two sub-agents:

- "Echo one" with exactly this task: Start `node -e 'setTimeout(() => console.log("ONE_DONE"), 8000)'` as a background command with run_command, and note the node id its result gives (a name like c3). Wait for it, then reply with exactly: NODE_ID=<that id> and the command's output.
- "Echo two" with exactly this task: Start `node -e 'setTimeout(() => console.log("TWO_DONE"), 8000)'` as a background command with run_command, and note the node id its result gives (a name like c3). Wait for it, then reply with exactly: NODE_ID=<that id> and the command's output.

Group both sub-agents' node ids with await_tasks and wait for both reports. Then reply with one line `IDS: ` followed by the four node ids, comma separated: the node id of each sub-agent (from start_agent's result) and each NODE_ID its report gave. Add SHARED_IDS_LISTED after the line. Do not change an id to make them differ.
