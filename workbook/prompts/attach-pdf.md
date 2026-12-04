---
description: a PDF sent with the prompt is read as text
maxTurns: 3
attachments: ['vault.pdf']
check:
  {
    'areas': ['extensions/pdf/src', 'apps/terminal/src/workbook/attachments.helper.ts'],
    'expect': { 'reply': ['QUARTZ-LANTERN-4471'], 'outcome': 'completed' },
  }
---

What is the vault access phrase in the attached PDF? Answer with the phrase only.
