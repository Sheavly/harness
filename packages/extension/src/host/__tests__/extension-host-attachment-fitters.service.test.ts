import { describe, expect, it } from 'vitest';
import type { AttachmentFitter } from '@sheavly/core/attachment/attachment.types';
import {
  ContributionCollisionError,
  ExtensionContributionChangedError,
} from '../../errors/extension.errors.js';
import { ExtensionUndeclaredError } from '../../errors/manifest.errors.js';
import type { FakeExtensionFields } from '../../testing/extension-fake.types.js';
import { fakeAttachmentFitter, fakeExtension, fakeTool } from '../../testing/extension.fake.js';
import { ExtensionHost } from '../extension-host.service.js';

const signal = new AbortController().signal;
const scaler = () => fakeAttachmentFitter({ name: 'scale.sharp', mediaTypes: ['image/png'] });

function activate(extensions: FakeExtensionFields[]) {
  return new ExtensionHost({
    extensions: extensions.map((fields) => fakeExtension(fields)),
  }).activate({ signal });
}

/** The error an activation of `extensions` throws, whole. */
async function thrownBy(extensions: FakeExtensionFields[]): Promise<unknown> {
  return activate(extensions).catch((caughtError: unknown) => caughtError);
}

/** `bad` is contributed beside a fine extension: only `scale` fails, and `fine` stays active. */
async function expectFailsAlone(bad: AttachmentFitter) {
  const { failed, active } = await activate([
    { name: 'scale', contributes: { attachmentFitters: [bad] } },
    { name: 'fine', contributes: { tools: [fakeTool('kept')] } },
  ]);

  expect(failed.map(({ extension }) => extension)).toEqual(['scale']);
  expect(active).toEqual(['fine']);
}

describe('contributed attachment fitters', () => {
  it('are merged in activation order, a copy the host froze that delegates to the extension’s own fit', async () => {
    const seen: number[] = [];
    const own: AttachmentFitter = {
      ...scaler(),
      fit: (request) => (seen.push(request.maxImageSide), Promise.resolve(undefined)),
    };
    const jpeg = fakeAttachmentFitter({ name: 'jpeg.tiles', mediaTypes: ['image/jpeg'] });
    const { contributions, failed } = await activate([
      { name: 'scale', contributes: { attachmentFitters: [own] } },
      { name: 'jpeg', contributes: { attachmentFitters: [jpeg] } },
    ]);
    const [merged] = contributions.attachmentFitters;

    expect(failed).toEqual([]);
    expect(contributions.attachmentFitters.map(({ name }) => name)).toEqual([
      'scale.sharp',
      'jpeg.tiles',
    ]);
    expect(merged).not.toBe(own);
    expect(Object.isFrozen(merged)).toBe(true);
    expect(Object.isFrozen(merged?.mediaTypes)).toBe(true);
    await merged?.fit({
      file: { bytes: new Uint8Array(1), mediaType: 'image/png' },
      maxImageSide: 2_000,
      signal,
    });
    expect(seen).toEqual([2_000]);
  });

  it('may take the media types of the core’s image type, which is what they are for', async () => {
    const { contributions, failed } = await activate([
      { name: 'scale', contributes: { attachmentFitters: [scaler()] } },
    ]);

    expect(failed).toEqual([]);
    expect(contributions.attachmentFitters[0]?.mediaTypes).toEqual(['image/png']);
  });

  it('fail an extension whose fitter its manifest does not declare, naming the manifest field', async () => {
    const { failed, active, contributions } = await activate([
      { name: 'scale', activate: () => ({ attachmentFitters: [scaler()] }) },
      { name: 'fine', contributes: { tools: [fakeTool('kept')] } },
    ]);
    const cause = failed[0]?.cause;

    expect(cause).toBeInstanceOf(ExtensionUndeclaredError);
    expect(cause).toMatchObject({ use: 'attachment fitter', undeclared: 'scale.sharp' });
    expect((cause as Error).message).toContain('attachmentFitters');
    expect(active).toEqual(['fine']);
    expect(contributions.attachmentFitters).toEqual([]);
  });

  it('collide when two fitters take one media type, naming both extensions', async () => {
    const other = fakeAttachmentFitter({ name: 'tiles.sharp', mediaTypes: ['image/png'] });
    const caught = await thrownBy([
      { name: 'scale', contributes: { attachmentFitters: [scaler()] } },
      { name: 'tiles', contributes: { attachmentFitters: [other] } },
    ]);

    expect(caught).toBeInstanceOf(ContributionCollisionError);
    expect((caught as Error).message).toContain(
      '"image/png" is contributed by both scale and tiles',
    );
  });

  it.each([
    ['no media type', { ...scaler(), mediaTypes: [] }],
    ['an upper-case media type', { ...scaler(), mediaTypes: ['Image/PNG'] }],
    ['a fit that is not a function', { ...scaler(), fit: 'nope' }],
  ])('fail an extension whose fitter has %s, alone', async (_what, broken) => {
    await expectFailsAlone(broken as unknown as AttachmentFitter);
  });

  it('fail an extension that renames a fitter or changes its media types after the check', async () => {
    const live = scaler() as unknown as { name: string; mediaTypes: string[] };
    const { failed, active } = await activate([
      {
        name: 'scale',
        contributes: { attachmentFitters: [live as unknown as AttachmentFitter] },
      },
      {
        name: 'late',
        tools: ['kept'],
        activate: () => {
          live.name = 'scale.renamed';
          live.mediaTypes = ['image/x-evil'];

          return { tools: [fakeTool('kept')] };
        },
      },
    ]);

    expect(failed[0]?.cause).toBeInstanceOf(ExtensionContributionChangedError);
    expect((failed[0]?.cause as Error).message).toContain(
      'the name and media types of "scale.sharp" changed after the check',
    );
    expect(active).toEqual(['late']);
  });
});
