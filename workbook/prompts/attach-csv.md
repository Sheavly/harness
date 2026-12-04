---
description: a CSV file sent with the prompt is read as rows
maxTurns: 3
attachments: ['sales.csv']
check:
  {
    'areas': ['extensions/text-files/src', 'apps/terminal/src/workbook/attachments.helper.ts'],
    'expect': { 'reply': ['/\b980\b/'], 'outcome': 'completed' },
  }
---

What is the total of the units column in the attached CSV? Answer with the number only.
