import { describe, expect, it } from 'vitest';
import { nativeTypesOf } from '../attachment.utils.js';

describe('nativeTypesOf', () => {
  it('is what the provider lists, even when that is nothing at all', () => {
    expect(nativeTypesOf({ native: ['application/pdf'] })).toEqual(['application/pdf']);
    expect(nativeTypesOf({ native: [] })).toEqual([]);
  });

  it('is none when the provider says nothing: an adapter that declared nothing cannot send a file', () => {
    expect(nativeTypesOf({})).toEqual([]);
    expect(nativeTypesOf({ native: undefined })).toEqual([]);
  });
});
