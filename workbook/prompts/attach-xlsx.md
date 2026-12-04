---
description: a workbook with two sheets sent with the prompt is read sheet by sheet
maxTurns: 3
attachments: ['inventory.xlsx']
check:
  {
    'areas': ['extensions/spreadsheet/src', 'apps/terminal/src/workbook/attachments.helper.ts'],
    'expect': { 'reply': ['/\b3817\b/'], 'outcome': 'completed' },
  }
---

In the attached workbook, what is the quantity of Gaskets on the second sheet? Answer with the number only.
