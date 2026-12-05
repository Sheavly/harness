import { describe, expect, it } from 'vitest';
import {
  buttonSchema,
  choiceSchema,
  confirmSchema,
  formSchema,
} from '../view-interaction.validator.js';

type Schema = { safeParse: (value: unknown) => { success: boolean } };
const accepts = (schema: Schema, value: unknown) => schema.safeParse(value).success;
const action = { name: 'go' };
const button = { type: 'button', id: 'b1', label: 'Go', action };
const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
];

describe('button', () => {
  it('needs an id, a label and an action, and may have a style', () => {
    expect(accepts(buttonSchema, button)).toBe(true);

    for (const style of ['default', 'primary', 'subtle', 'danger']) {
      expect(accepts(buttonSchema, { ...button, style })).toBe(true);
    }
  });

  it('refuses a missing id (an invocation names the component), label or action', () => {
    expect(accepts(buttonSchema, { type: 'button', label: 'Go', action })).toBe(false);
    expect(accepts(buttonSchema, { ...button, label: '' })).toBe(false);
    expect(accepts(buttonSchema, { type: 'button', id: 'b1', action })).toBe(false);
    expect(accepts(buttonSchema, { type: 'button', id: 'b1', label: 'Go' })).toBe(false);
    expect(accepts(buttonSchema, { ...button, style: 'loud' })).toBe(false);
  });

  it('caps the label at 64 characters and refuses an owner in the action', () => {
    expect(accepts(buttonSchema, { ...button, label: 'a'.repeat(64) })).toBe(true);
    expect(accepts(buttonSchema, { ...button, label: 'a'.repeat(65) })).toBe(false);
    expect(accepts(buttonSchema, { ...button, action: { name: 'go', extension: 'other' } })).toBe(
      false,
    );
  });
});

describe('form', () => {
  const form = {
    type: 'form',
    id: 'f1',
    fields: [{ kind: 'toggle', name: 'on', label: 'On' }],
    submit: { label: 'Save', action },
  };

  it('has fields, a submit and an optional cancel with or without an action', () => {
    expect(accepts(formSchema, form)).toBe(true);
    expect(
      accepts(formSchema, { ...form, title: 'T', description: 'D', cancel: { label: 'No' } }),
    ).toBe(true);
    expect(accepts(formSchema, { ...form, cancel: { label: 'No', action } })).toBe(true);
  });

  it('needs an id and a submit', () => {
    expect(accepts(formSchema, { ...form, id: undefined })).toBe(false);
    expect(accepts(formSchema, { type: 'form', id: 'f1', fields: [] })).toBe(false);
    expect(accepts(formSchema, { ...form, submit: { label: 'Save' } })).toBe(false);
  });

  it('refuses a secret field (reserved) and the same name twice', () => {
    expect(
      accepts(formSchema, { ...form, fields: [{ kind: 'secret', name: 'pw', label: 'P' }] }),
    ).toBe(false);
    expect(
      accepts(formSchema, {
        ...form,
        fields: [
          { kind: 'toggle', name: 'on', label: 'A' },
          { kind: 'toggle', name: 'on', label: 'B' },
        ],
      }),
    ).toBe(false);
  });

  it('holds at most 32 fields', () => {
    const fields = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        kind: 'toggle',
        name: `f${index}`,
        label: 'x',
      }));

    expect(accepts(formSchema, { ...form, fields: fields(32) })).toBe(true);
    expect(accepts(formSchema, { ...form, fields: fields(33) })).toBe(false);
  });
});

describe('choice', () => {
  const choice = { type: 'choice', id: 'c1', options, action };

  it('has 1 to 12 options and an action, and may allow several', () => {
    expect(accepts(choiceSchema, choice)).toBe(true);
    expect(accepts(choiceSchema, { ...choice, prompt: 'Pick', multiple: { min: 1, max: 2 } })).toBe(
      true,
    );
    expect(accepts(choiceSchema, { ...choice, multiple: {} })).toBe(true);
  });

  it('bounds the options: none and 13 are refused, 1 and 12 are not', () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ value: `v${index}`, label: 'x' }));

    expect(accepts(choiceSchema, { ...choice, options: [] })).toBe(false);
    expect(accepts(choiceSchema, { ...choice, options: many(1) })).toBe(true);
    expect(accepts(choiceSchema, { ...choice, options: many(12) })).toBe(true);
    expect(accepts(choiceSchema, { ...choice, options: many(13) })).toBe(false);
  });

  it('bounds an option: value 1 to 128, label 1 to 64, unique values, an optional tone', () => {
    const one = (option: object) => ({ ...choice, options: [option] });

    expect(accepts(choiceSchema, one({ value: 'a'.repeat(128), label: 'x' }))).toBe(true);
    expect(accepts(choiceSchema, one({ value: 'a'.repeat(129), label: 'x' }))).toBe(false);
    expect(accepts(choiceSchema, one({ value: '', label: 'x' }))).toBe(false);
    expect(accepts(choiceSchema, one({ value: 'a', label: 'a'.repeat(65) }))).toBe(false);
    expect(
      accepts(choiceSchema, one({ value: 'a', label: 'x', tone: 'danger', description: 'd' })),
    ).toBe(true);
    expect(accepts(choiceSchema, one({ value: 'a', label: 'x', tone: 'red' }))).toBe(false);
    expect(accepts(choiceSchema, { ...choice, options: [options[0], options[0]] })).toBe(false);
  });

  it('refuses a missing id or action, min above max, and a min above the number of options', () => {
    expect(accepts(choiceSchema, { type: 'choice', options, action })).toBe(false);
    expect(accepts(choiceSchema, { type: 'choice', id: 'c1', options })).toBe(false);
    expect(accepts(choiceSchema, { ...choice, multiple: { min: 3, max: 2 } })).toBe(false);
    expect(accepts(choiceSchema, { ...choice, multiple: { min: 3 } })).toBe(false);
  });
});

describe('confirm', () => {
  const confirm = {
    type: 'confirm',
    id: 'k1',
    title: 'Sure?',
    message: 'This deletes it.',
    confirmLabel: 'Delete',
    tone: 'danger',
    child: button,
  };

  it('gates a button, a form or a choice', () => {
    expect(accepts(confirmSchema, confirm)).toBe(true);
    expect(accepts(confirmSchema, { ...confirm, cancelLabel: 'Keep', tone: 'warning' })).toBe(true);
    expect(
      accepts(confirmSchema, {
        ...confirm,
        child: { type: 'form', id: 'f', fields: [], submit: { label: 'Go', action } },
      }),
    ).toBe(true);
    expect(
      accepts(confirmSchema, { ...confirm, child: { type: 'choice', id: 'c', options, action } }),
    ).toBe(true);
  });

  it('gates nothing else: a text, a stack or another confirm is refused', () => {
    for (const child of [
      { type: 'text', content: 'x' },
      { type: 'stack', children: [button] },
      confirm,
    ]) {
      expect(accepts(confirmSchema, { ...confirm, child })).toBe(false);
    }
  });

  it('needs an id, a tone of warning or danger, and labels of at most 32 characters', () => {
    expect(accepts(confirmSchema, { ...confirm, id: undefined })).toBe(false);
    expect(accepts(confirmSchema, { ...confirm, tone: 'info' })).toBe(false);
    expect(accepts(confirmSchema, { ...confirm, tone: undefined })).toBe(false);
    expect(accepts(confirmSchema, { ...confirm, confirmLabel: 'a'.repeat(32) })).toBe(true);
    expect(accepts(confirmSchema, { ...confirm, confirmLabel: 'a'.repeat(33) })).toBe(false);
    expect(accepts(confirmSchema, { ...confirm, cancelLabel: 'a'.repeat(33) })).toBe(false);
    expect(accepts(confirmSchema, { ...confirm, confirmLabel: '' })).toBe(false);
  });
});
