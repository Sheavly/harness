import { describe, expect, it } from 'vitest';
import { DefinitionError } from '../../errors/definition.errors.js';
import { textAttachmentType } from '../../testing/text-attachment-type.fake.js';
import { AttachmentTypes } from '../attachment-types.service.js';
import { imageAttachmentType } from '../image-attachment.utils.js';

const pdf = {
  name: 'pdf.document',
  mediaTypes: ['application/pdf'],
  inspect: () => ({ pages: 1 }),
};

describe('AttachmentTypes', () => {
  it('finds the type that takes a media type, and none for another', () => {
    const types = new AttachmentTypes([imageAttachmentType(), textAttachmentType(), pdf]);

    expect(types.find('image/png')?.name).toBe('core.image');
    expect(types.find('text/csv')?.name).toBe('fake.text');
    expect(types.find('application/pdf')?.name).toBe('pdf.document');
    expect(types.find('application/zip')).toBeUndefined();
  });

  it('refuses a media type no type takes, naming the ones the run does take', () => {
    const types = new AttachmentTypes([imageAttachmentType(), pdf]);

    expect(() => types.require('application/zip')).toThrow(/does not take application\/zip/);
    expect(() => types.require('application/zip')).toThrow(/application\/pdf, image\/gif/);
    expect(types.mediaTypes()).toEqual([
      'application/pdf',
      'image/gif',
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
  });

  it('fails loudly when two types take one media type, naming both', () => {
    const second = { ...pdf, name: 'other.pdf' };

    expect(() => new AttachmentTypes([pdf, second])).toThrow(DefinitionError);
    expect(() => new AttachmentTypes([pdf, second])).toThrow(
      /other\.pdf: application\/pdf is already taken by pdf\.document/,
    );
  });

  it('fails loudly for one name twice, no name, no media types and a malformed media type', () => {
    const bad = [
      [pdf, { ...pdf, mediaTypes: ['application/x-pdf'] }],
      [{ ...pdf, name: '' }],
      [{ ...pdf, mediaTypes: [] }],
      [{ ...pdf, mediaTypes: ['PDF'] }],
    ];

    for (const types of bad) {
      expect(() => new AttachmentTypes(types)).toThrow(DefinitionError);
    }
  });

  it('wants a name like every contribution: <owner>.<name>, lowercase', () => {
    for (const name of ['pdf', 'PDF.document', 'pdf.', '.document', 'pdf.doc.x', 'pdf document']) {
      expect(() => new AttachmentTypes([{ ...pdf, name }])).toThrow(/its name must be/);
    }

    expect(() => new AttachmentTypes([{ ...pdf, name: 'my-pdf.doc-1' }])).not.toThrow();
  });
});
