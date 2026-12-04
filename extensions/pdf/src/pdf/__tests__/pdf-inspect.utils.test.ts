import { describe, expect, it } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { buildTestPdf } from '../../testing/pdf-builder.fake.js';
import { inspectPdf } from '../pdf-inspect.utils.js';

function inspect(bytes: Uint8Array) {
  return inspectPdf({ bytes, mediaType: 'application/pdf' });
}

function refusal(bytes: Uint8Array): AttachmentError {
  try {
    inspect(bytes);
  } catch (caughtError) {
    if (caughtError instanceof AttachmentError) return caughtError;
  }

  throw new Error('expected a refusal');
}

describe('inspecting a PDF', () => {
  it('keeps the version and nothing that needs a parse', () => {
    expect(inspect(buildTestPdf({ pages: ['x'] }))).toEqual({ version: '1.7' });
  });

  it('notes a linearized file', () => {
    const body = '%PDF-2.0\n1 0 obj\n<< /Linearized 1 /L 9 >>\nendobj\n%%EOF\n';

    expect(inspect(Buffer.from(body))).toEqual({ version: '2.0', linearized: 'yes' });
  });

  it('takes a header after a few bytes of junk, within the first 1024', () => {
    const body = Buffer.concat([Buffer.alloc(1000, 0x20), Buffer.from('%PDF-1.4\n%%EOF')]);

    expect(inspect(body)).toEqual({ version: '1.4' });
  });

  it('refuses a header past the first 1024 bytes', () => {
    const body = Buffer.concat([Buffer.alloc(1100, 0x20), Buffer.from('%PDF-1.4\n%%EOF')]);

    expect(refusal(body)).toMatchObject({ reason: 'invalid_attachment' });
    expect(refusal(body).message).toMatch(/no %PDF- header/u);
  });

  it('tolerates trailing garbage after %%EOF, up to a few KiB', () => {
    const tolerated = buildTestPdf({ pages: ['x'], trailingBytes: 'z'.repeat(4000) });
    const past = buildTestPdf({ pages: ['x'], trailingBytes: 'z'.repeat(9000) });

    expect(inspect(tolerated)).toEqual({ version: '1.7' });
    expect(refusal(past).message).toMatch(/%%EOF/u);
  });

  it('refuses a file cut short', () => {
    const whole = buildTestPdf({ pages: ['x'] });

    expect(refusal(whole.subarray(0, whole.length - 20)).message).toMatch(/cut short or damaged/u);
  });

  it('refuses garbage and a text file labelled as a PDF', () => {
    expect(refusal(Buffer.from('just some text')).message).toMatch(/not a PDF/u);
    expect(refusal(Buffer.alloc(5000, 7)).message).toMatch(/not a PDF/u);
  });

  it('refuses an encrypted PDF with a fixed message that says what to do', () => {
    const encrypted = buildTestPdf({
      pages: ['x'],
      trailerExtra: '/Encrypt 100 0 R',
      extraObjects: ['<< /Filter /Standard >>'],
    });

    expect(refusal(encrypted).message).toBe(
      'This PDF is password protected (encrypted), so it cannot be read. Remove the protection and attach it again.',
    );
  });

  it('accepts a normal PDF that has the text /Encrypt in a content stream or in a string', () => {
    const inStream = buildTestPdf({ pages: ['the key is /Encrypt 1 0 R'] });
    const inString = buildTestPdf({
      pages: ['x'],
      extraObjects: ['<< /Note (see /Encrypt here) >>'],
    });

    expect(inspect(inStream)).toEqual({ version: '1.7' });
    expect(inspect(inString)).toEqual({ version: '1.7' });
  });

  it('refuses an /Encrypt in the cross-reference stream dictionary, not in text before it', () => {
    const encrypted = buildTestPdf({
      pages: ['/Encrypt in the text'],
      xrefStream: true,
      trailerExtra: '/Encrypt 100 0 R',
      extraObjects: ['<< /Filter /Standard >>'],
    });
    const plain = buildTestPdf({ pages: ['/Encrypt in the text'], xrefStream: true });

    expect(refusal(encrypted).message).toMatch(/password protected/u);
    expect(inspect(plain)).toEqual({ version: '1.7' });
  });

  it('refuses a linearized file whose first-page trailer has /Encrypt', () => {
    const body =
      '%PDF-1.7\n1 0 obj\n<< /Linearized 1 /L 9 >>\nendobj\nxref\n0 1\n0000000000 65535 f \n' +
      'trailer\n<< /Size 1 /Root 1 0 R /Encrypt 5 0 R >>\nstartxref\n0\n%%EOF\n' +
      `${'z'.repeat(20_000)}\nxref\n0 1\ntrailer\n<< /Size 1 >>\nstartxref\n9\n%%EOF\n`;

    expect(refusal(Buffer.from(body, 'latin1')).message).toMatch(/password protected/u);
  });

  it('works on a view into a larger buffer', () => {
    const pdf = buildTestPdf({ pages: ['x'] });
    const holder = Buffer.concat([Buffer.from('junk'), pdf]);

    expect(inspect(new Uint8Array(holder.buffer, holder.byteOffset + 4, pdf.length))).toEqual({
      version: '1.7',
    });
  });

  it('reads at most a few windows of a very large file', () => {
    const big = Buffer.concat([
      Buffer.from('%PDF-1.7\n'),
      Buffer.alloc(30_000_000, 0x20),
      Buffer.from('%%EOF'),
    ]);
    const started = process.cpuUsage();

    inspect(big);

    const used = process.cpuUsage(started);

    expect((used.user + used.system) / 1000).toBeLessThan(100);
  });
});
