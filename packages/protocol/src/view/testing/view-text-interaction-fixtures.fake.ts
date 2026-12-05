const optionPair = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
];

type Cases = { name: string; component: unknown; expected: string }[];

/** The `viewText` cases of the interactive components: see `viewTextContentFixtures`. */
export function viewTextInteractionFixtures(): Record<
  'button' | 'form' | 'choice' | 'confirm',
  Cases
> {
  return {
    button: [
      {
        name: 'its label in brackets',
        component: {
          type: 'button',
          id: 'b1',
          label: 'Rerun failed',
          action: { name: 'rerun-failed' },
        },
        expected: '[Rerun failed]',
      },
    ],
    form: [
      {
        name: 'every field kind with its constraints, then the buttons',
        component: {
          type: 'form',
          id: 'f1',
          title: 'Settings',
          description: 'Change the limits.',
          fields: [
            { kind: 'text', name: 'url', label: 'Address', required: true, format: 'url' },
            { kind: 'number', name: 'count', label: 'Count', integer: true, min: 1, max: 10 },
            { kind: 'toggle', name: 'on', label: 'Enabled' },
            { kind: 'select', name: 'mode', label: 'Mode', options: optionPair },
            { kind: 'multiselect', name: 'tags', label: 'Tags', options: optionPair, minItems: 1 },
          ],
          submit: { label: 'Save', action: { name: 'save' } },
          cancel: { label: 'Close' },
        },
        expected:
          'Settings\nChange the limits.\n- Address (url): text, required, format url\n- Count (count): number, whole, min 1, max 10\n- Enabled (on): toggle\n- Mode (mode): select, options: Alpha, Beta\n- Tags (tags): multiselect, options: Alpha, Beta, min items 1\n[Save]  [Close]',
      },
    ],
    choice: [
      {
        name: 'a prompt and options with descriptions',
        component: {
          type: 'choice',
          id: 'c1',
          prompt: 'Pick one',
          options: [
            { value: 'a', label: 'Alpha', description: 'The first' },
            { value: 'b', label: 'Beta' },
          ],
          action: { name: 'pick' },
        },
        expected: 'Pick one\n- Alpha: The first\n- Beta',
      },
      {
        name: 'multiple, with a range',
        component: {
          type: 'choice',
          id: 'c2',
          options: optionPair,
          multiple: { min: 1, max: 2 },
          action: { name: 'pick' },
        },
        expected: '- Alpha\n- Beta\n(choose at least 1, at most 2)',
      },
    ],
    confirm: [
      {
        name: 'the title, the message, the gated child and the two labels',
        component: {
          type: 'confirm',
          id: 'k1',
          title: 'Delete?',
          message: 'This cannot be undone.',
          confirmLabel: 'Delete',
          tone: 'danger',
          child: {
            type: 'button',
            id: 'del',
            label: 'Delete',
            action: { name: 'delete' },
            style: 'danger',
          },
        },
        expected: 'Confirm: Delete?\nThis cannot be undone.\n  [Delete]\n[Delete]  [Cancel]',
      },
    ],
  };
}
