---
description: a Markdown file sent with the prompt is read as text
maxTurns: 3
attachments: ['codename.md']
check:
  {
    'areas': ['extensions/text-files/src', 'apps/terminal/src/workbook/attachments.helper.ts'],
    'expect': { 'reply': ['HALCYON-7342'], 'outcome': 'completed' },
  }
---

What is the internal codename of the migration project, according to the attached file? Answer with the codename only.
