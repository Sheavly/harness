import { describe, expect, it } from 'vitest';
import { workerFileUrl } from '../worker-url.utils.js';

describe('the worker file beside a module', () => {
  it('is the .ts source when the module runs from source', () => {
    const url = workerFileUrl({
      from: 'file:///app/src/pdf/pdf.helper.ts',
      file: './pdf-extract-worker.helper',
    });

    expect(url.href).toBe('file:///app/src/pdf/pdf-extract-worker.helper.ts');
  });

  it('is the built .js when the module runs built', () => {
    const url = workerFileUrl({
      from: 'file:///app/dist/pdf/pdf.helper.js',
      file: './pdf-extract-worker.helper',
    });

    expect(url.href).toBe('file:///app/dist/pdf/pdf-extract-worker.helper.js');
  });
});
