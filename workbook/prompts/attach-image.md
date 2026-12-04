---
description: a PNG sent with the prompt reaches a vision model as an image
maxTurns: 3
attachments: ['red-circle.png']
check:
  {
    'areas':
      [
        'packages/core/src/attachment',
        'packages/providers/src',
        'apps/terminal/src/workbook/attachments.helper.ts',
      ],
    'expect': { 'reply': ['/red/i'], 'outcome': 'completed' },
    'forbid': { 'reply': ['/blue|green|black/i'] },
  }
---

Which color is the shape in the attached image? Answer with one word.
