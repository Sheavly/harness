---
description: attach_file imports a workspace picture and a vision model sees it (run it on a vision model)
workspace: attach-photo
maxTurns: 5
check:
  {
    'areas':
      [
        'packages/core/src/attachment',
        'packages/providers/src',
        'extensions/attachments/src/attach-file',
      ],
    'expect': { 'tools': ['attach_file'], 'reply': ['/red/i'], 'outcome': 'completed' },
    'forbid': { 'reply': ['/blue|green|black/i'] },
  }
---

The workspace holds a picture, shape.png. Import it with the attach_file tool, then tell me which
color the shape in it is. Answer with one word.
