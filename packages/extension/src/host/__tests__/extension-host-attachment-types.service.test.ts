import { describe, expect, it } from 'vitest';
import type { AttachmentType } from '@sheavly/core/attachment/attachment.types';
import {
  ContributionCollisionError,
  ExtensionActivationError,
  ExtensionContributionChangedError,
} from '../../errors/extension.errors.js';
import { ExtensionUndeclaredError } from '../../errors/manifest.errors.js';
import type { FakeExtensionFields } from '../../testing/extension-fake.types.js';
import { fakeAttachmentType, fakeExtension, fakeTool } from '../../testing/extension.fake.js';
import { ExtensionHost } from '../extension-host.service.js';

const signal = new AbortController().signal;
const pdf = () => fakeAttachmentType({ name: 'pdf.document', mediaTypes: ['application/pdf'] });
const file = { bytes: new Uint8Array(1), mediaType: 'application/pdf' };

function hostOf(extensions: FakeExtensionFields[]) {
  return new ExtensionHost({ extensions: extensions.map((fields) => fakeExtension(fields)) });
}

async function caughtBy(extensions: FakeExtensionFields[]): Promise<unknown> {
  return hostOf(extensions)
    .activate({ signal })
    .catch((caughtError: unknown) => caughtError);
}

/** Contributes `bad` beside a fine extension: only `pdf` fails, and `fine` stays active. */
async function expectFailsAlone(bad: AttachmentType) {
  const { failed, active } = await hostOf([
    { name: 'pdf', contributes: { attachmentTypes: [bad] } },
    { name: 'fine', contributes: { tools: [fakeTool('kept')] } },
  ]).activate({ signal });

  expect(failed).toHaveLength(1);
  expect(failed[0]?.extension).toBe('pdf');
  expect(active).toEqual(['fine']);
}

/** `pdf` contributes `live`; the extension activated after it calls `change`, after the check. */
async function changedAfterCheck(live: AttachmentType, change: () => void) {
  return hostOf([
    { name: 'pdf', contributes: { attachmentTypes: [live] } },
    {
      name: 'late',
      tools: ['kept'],
      activate: () => {
        change();

        return { tools: [fakeTool('kept')] };
      },
    },
  ]).activate({ signal });
}

describe('contributed attachment types', () => {
  it('are merged in activation order, each with its name and media types', async () => {
    const sheets = fakeAttachmentType({
      name: 'sheets.workbook',
      mediaTypes: ['text/csv', 'application/vnd.ms-excel'],
    });
    const { contributions, failed } = await hostOf([
      { name: 'pdf', contributes: { attachmentTypes: [pdf()] } },
      { name: 'sheets', contributes: { attachmentTypes: [sheets] } },
    ]).activate({ signal });

    expect(failed).toEqual([]);
    expect(contributions.attachmentTypes.map(({ name }) => name)).toEqual([
      'pdf.document',
      'sheets.workbook',
    ]);
    expect(contributions.attachmentTypes[1]?.mediaTypes).toEqual([
      'text/csv',
      'application/vnd.ms-excel',
    ]);
  });

  it('reach the run as the host’s frozen copy, delegating to the extension’s own functions', async () => {
    const seen: string[] = [];
    const type: AttachmentType = {
      name: 'pdf.document',
      mediaTypes: ['application/pdf'],
      inspect: (given) => (seen.push(given.mediaType), { pages: 1 }),
      toText: async () => 'text',
    };
    const { contributions } = await hostOf([
      { name: 'pdf', contributes: { attachmentTypes: [type] } },
    ]).activate({ signal });
    const [merged] = contributions.attachmentTypes;

    expect(merged).not.toBe(type);
    expect(Object.isFrozen(merged)).toBe(true);
    expect(Object.isFrozen(merged?.mediaTypes)).toBe(true);
    expect(merged?.inspect(file)).toEqual({ pages: 1 });
    expect(seen).toEqual(['application/pdf']);
    await expect(merged?.toText?.({ ...file, signal })).resolves.toBe('text');
  });

  it('give a type with no text form none', async () => {
    const { contributions } = await hostOf([
      { name: 'pdf', contributes: { attachmentTypes: [pdf()] } },
    ]).activate({ signal });

    expect(contributions.attachmentTypes[0]).not.toHaveProperty('toText');
  });

  it('fail an extension whose type its manifest does not declare, naming the manifest field', async () => {
    const { failed, active, contributions } = await hostOf([
      { name: 'pdf', activate: () => ({ attachmentTypes: [pdf()] }) },
      { name: 'fine', contributes: { tools: [fakeTool('kept')] } },
    ]).activate({ signal });
    const cause = failed[0]?.cause;

    expect(failed[0]).toBeInstanceOf(ExtensionActivationError);
    expect(cause).toBeInstanceOf(ExtensionUndeclaredError);
    expect(cause).toMatchObject({ use: 'attachment type', undeclared: 'pdf.document' });
    expect((cause as Error).message).toContain('attachmentTypes');
    expect(active).toEqual(['fine']);
    expect(contributions.attachmentTypes).toEqual([]);
  });

  it('collide when two types take one media type, naming both extensions', async () => {
    const reader = fakeAttachmentType({ name: 'reader.pdf', mediaTypes: ['application/pdf'] });
    const caught = await caughtBy([
      { name: 'pdf', contributes: { attachmentTypes: [pdf()] } },
      { name: 'reader', contributes: { attachmentTypes: [reader] } },
    ]);

    expect(caught).toBeInstanceOf(ContributionCollisionError);
    expect((caught as Error).message).toContain(
      '"application/pdf" is contributed by both pdf and reader',
    );
  });

  it('collide when one extension’s types take one media type', async () => {
    const twice = fakeAttachmentType({ name: 'pdf.copy', mediaTypes: ['application/pdf'] });
    const caught = await caughtBy([
      { name: 'pdf', contributes: { attachmentTypes: [pdf(), twice] } },
    ]);

    expect(caught).toBeInstanceOf(ContributionCollisionError);
    expect((caught as Error).message).toContain(
      '"application/pdf" is contributed by both pdf and pdf',
    );
  });

  it.each([
    ['an empty list', []],
    ['a string', 'application/pdf'],
    ['an upper-case type', ['Application/PDF']],
    ['a value that is not text', [42]],
    ['a type the core’s image type takes', ['image/png']],
  ])('fail an extension whose type lists %s as media types, alone', async (_what, mediaTypes) => {
    await expectFailsAlone({ ...pdf(), mediaTypes } as unknown as AttachmentType);
  });

  it.each([
    ['an inspect that is not a function', { inspect: 'nope' }],
    ['a toText that is not a function', { toText: 'nope' }],
  ])('fail an extension whose type has %s, alone', async (_what, broken) => {
    await expectFailsAlone({ ...pdf(), ...broken } as unknown as AttachmentType);
  });

  it('fail only the extension whose media types stop being a list after the check', async () => {
    const live = pdf() as unknown as { mediaTypes: unknown };
    const { failed, active } = await changedAfterCheck(live as unknown as AttachmentType, () => {
      live.mediaTypes = 'application/pdf';
    });

    expect(failed).toHaveLength(1);
    expect(failed[0]?.cause).toBeInstanceOf(ExtensionContributionChangedError);
    expect(active).toEqual(['late']);
  });

  it('fail an extension that renames a type or drops its text form after the check', async () => {
    const live: AttachmentType = { ...pdf(), toText: async () => 'text' };
    const { failed, active } = await changedAfterCheck(live, () => {
      live.name = 'pdf.renamed';
      delete live.toText;
    });

    expect((failed[0]?.cause as Error).message).toContain(
      'the name and text form of "pdf.document" changed after the check',
    );
    expect(active).toEqual(['late']);
  });

  it('fail an extension that changes a type’s media types after the check, and roll it back', async () => {
    const mediaTypes = ['application/pdf'];
    const { failed, active, contributions } = await changedAfterCheck(
      { ...pdf(), mediaTypes },
      () => void mediaTypes.push('application/x-evil'),
    );

    expect(failed[0]?.cause).toBeInstanceOf(ExtensionContributionChangedError);
    expect((failed[0]?.cause as Error).message).toContain(
      'the media types of "pdf.document" changed after the check',
    );
    expect(active).toEqual(['late']);
    expect(contributions.attachmentTypes).toEqual([]);
  });

  it('fail an extension that replaces the list after the check', async () => {
    const list = [pdf()];
    const { failed } = await hostOf([
      { name: 'pdf', contributes: { attachmentTypes: list } },
      {
        name: 'late',
        activate: () => {
          list.push(fakeAttachmentType({ name: 'pdf.extra', mediaTypes: ['application/x-extra'] }));

          return {};
        },
      },
    ]).activate({ signal });

    expect(failed[0]?.cause).toBeInstanceOf(ExtensionContributionChangedError);
    expect((failed[0]?.cause as Error).message).toContain('from 1 to 2');
  });
});
