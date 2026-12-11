---
description: start_agent picks the sub-agent's model by name; needs a profile with at least two uniquely named models. The check proves a name was passed and accepted, not which model ran (read that from the run's channels)
workspace: basic
check:
  {
    'areas':
      [
        'packages/tools/src/sub-agent',
        'extensions/agents/src/agents',
        'apps/backend/src/harness/selected-provider.helper.ts',
        'apps/backend/src/harness/served.helper.ts',
      ],
    'expect':
      {
        'tools': ['start_agent'],
        'reply': ['SUBAGENT_DONE', '/MODEL=\S/'],
        'outcome': 'completed',
      },
    'forbid': { 'toolErrors': { 'start_agent': ['/./'] } },
  }
---

Use start_agent to start one sub-agent titled "Delegate" with its model parameter set to the name of a model other than the one you run on, taken from that parameter's description. Its task: Reply with exactly the word SUBAGENT_DONE and nothing else. Wait for its reply and then answer with two lines: MODEL=<the exact model name you gave it> and REPLY=<its reply, word for word>.
