import type { CoreComponentType } from '@sheavly/protocol/view/view.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { normalisedViewOrThrow } from '@sheavly/ui/testing/views.fake';

const ATTACHMENT = '123e4567-e89b-42d3-a456-426614174000';

/**
 * The wire component an authored one normalises to, as plain JSON (the parsed wire's branded types
 * do not serialise as data a fixture can hold). It throws, with the issues, for one the host would
 * refuse, so a sample can never drift from what an author can really write.
 */
function wire(authored: unknown): Record<string, unknown> {
  return { ...normalisedViewOrThrow(authored) };
}

/**
 * One valid wire component of every core type, written with the author's builders and normalised
 * as the host does. Keyed by the core types, so a core component added to the catalogue without a
 * sample here does not compile: the conformance fixtures and the text renderer's tests both start
 * from it.
 */
export function coreSamples(): Record<CoreComponentType, Record<string, unknown>> {
  const label = ui.text({ content: 'Label' });
  const go = ui.button({
    id: 'go',
    label: 'Go',
    action: { name: 'go', payload: { scope: 'all' } },
  });

  return {
    stack: wire(ui.stack({ gap: 'small' }, label, ui.divider())),
    section: wire(ui.section({ title: 'Section', level: 2 }, label)),
    divider: wire(ui.divider()),
    text: wire(
      ui.text({
        content: [
          { text: 'Plain, ' },
          { text: 'strong', strong: true },
          { text: ' and ' },
          { text: 'code', code: true },
          { text: ' with a ' },
          { text: 'link', href: { url: 'https://example.com/docs' } },
        ],
      }),
    ),
    code: wire(ui.code({ text: 'const answer = 42;', language: 'ts', title: 'answer.ts' })),
    list: wire(ui.list({ ordered: true }, label, ui.text({ content: 'Second' }))),
    table: wire(
      ui.table.fromRows(
        [
          { name: 'readme.md', size: '2 KB' },
          { name: 'main.ts', size: '9 KB' },
        ],
        [
          { key: 'name', label: 'Name', priority: 1 },
          { key: 'size', label: 'Size', align: 'end', priority: 3 },
        ],
        { caption: 'Files' },
      ),
    ),
    kv: wire(ui.kv({ items: [{ label: 'Branch', value: 'main' }] })),
    progress: wire(
      ui.progress({ value: { done: 5, total: 10 }, label: 'Build', state: 'running' }),
    ),
    link: wire(ui.link({ to: { url: 'https://example.com/docs' }, label: 'Docs' })),
    image: wire(ui.image({ attachment: ATTACHMENT, alt: 'A diagram of the build' })),
    log: wire(ui.log({ title: 'Output', lines: [{ text: 'compiled 12 files' }] })),
    button: wire(go),
    form: wire(
      ui.form({
        id: 'rename',
        title: 'Rename',
        fields: [{ kind: 'text', name: 'title', label: 'Title', required: true }],
        submit: { label: 'Save', action: 'save' },
      }),
    ),
    choice: wire(
      ui.choice({
        id: 'pick',
        prompt: 'Pick one',
        options: [
          { value: 'a', label: 'Option A' },
          { value: 'b', label: 'Option B' },
        ],
        action: 'pick',
      }),
    ),
    confirm: wire(
      ui.confirm({
        id: 'delete',
        title: 'Delete the branch?',
        message: 'This cannot be undone.',
        confirmLabel: 'Delete',
        tone: 'danger',
        child: go,
      }),
    ),
  };
}
