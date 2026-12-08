import { describe, expect, it } from 'vitest';
import { DefinitionError } from '../../errors/definition.errors.js';
import { pngFitter } from '../../testing/fitter.fake.js';
import { AttachmentFitters } from '../attachment-fitters.service.js';
import type { AttachmentFitter } from '../attachment.types.js';

const named = (name: string, mediaTypes: readonly string[]): AttachmentFitter => ({
  ...pngFitter({}),
  name,
  mediaTypes,
});

describe('AttachmentFitters', () => {
  it('finds the fitter that takes a media type, and none for another', () => {
    const fitters = new AttachmentFitters([pngFitter({})]);

    expect(fitters.find('image/png')?.name).toBe('test.png-fitter');
    expect(fitters.find('image/jpeg')).toBeUndefined();
  });

  it('fails when two fitters take one media type, naming both', () => {
    expect(
      () => new AttachmentFitters([named('a.one', ['image/png']), named('b.two', ['image/png'])]),
    ).toThrow(/Attachment fitter b\.two: image\/png is already taken by a\.one/);
  });

  it.each([
    [
      'a repeated name',
      [named('a.one', ['image/png']), named('a.one', ['image/jpeg'])],
      /another fitter has the same name/,
    ],
    ['a malformed name', [named('One', ['image/png'])], /its name must be <owner>\.<name>/],
    ['no media type', [named('a.one', [])], /it takes no media types/],
    ['a malformed media type', [named('a.one', ['PNG'])], /is not a media type/],
  ])('refuses %s when it is built', (_, list, message) => {
    expect(() => new AttachmentFitters(list)).toThrow(DefinitionError);
    expect(() => new AttachmentFitters(list)).toThrow(message);
  });
});
