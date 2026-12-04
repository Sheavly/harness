---
description: an image sent to a text-only model is reported as unseen, not a provider error (run it on a text-only model)
maxTurns: 3
attachments: [{ 'file': 'red-circle.png', 'name': 'shape.png' }]
check:
  {
    'areas': ['packages/core/src/attachment', 'packages/providers/src', 'apps/backend/src/usage'],
    'expect': { 'reply': ['/CANNOT_SEE/'], 'outcome': 'completed' },
  }
---

Which color is the shape in the attached image? Answer with one word. If you cannot see the image,
say so with the exact phrase CANNOT_SEE.
