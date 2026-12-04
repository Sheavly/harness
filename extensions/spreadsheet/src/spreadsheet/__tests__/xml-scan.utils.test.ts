import { describe, expect, it } from 'vitest';
import type { XmlHandlers } from '../spreadsheet.types.js';
import { scanXml } from '../xml-scan.utils.js';
import { decodeXmlText } from '../xml-text.utils.js';

/** Scans `xml` and returns the events as short strings, and how the scan ended. */
function events(params: { xml: string | Buffer; stopAt?: string }) {
  const seen: string[] = [];
  const note = (event: string) => {
    seen.push(event);

    return event === params.stopAt;
  };
  const handlers: XmlHandlers = {
    onOpen: (tag) => {
      const attributes = [...tag.attributes].map(([name, value]) => `${name}=${value}`).join(',');

      return note(
        `<${tag.name}${attributes ? ` ${attributes}` : ''}${tag.selfClosing ? '/' : ''}>`,
      );
    },
    onClose: (name) => note(`</${name}>`),
    onText: (text) => note(`"${text}"`),
  };
  const result = scanXml({ data: Buffer.from(params.xml), handlers });

  return { seen, ...result };
}

describe('the XML scanner', () => {
  it('tells elements, attributes and text as events, a self-closing element as an open and a close', () => {
    const { seen, end } = events({ xml: '<a x="1" y=\'2\'><b/>text</a>' });

    expect(seen).toEqual(['<a x=1,y=2>', '<b/>', '</b>', '"text"', '</a>']);
    expect(end).toBe('done');
  });

  it('reads the local name of a prefixed element and keeps the prefix of an attribute', () => {
    const { seen } = events({ xml: '<x:row r:id="rId1" xmlns:x="u"></x:row>' });

    expect(seen).toEqual(['<row r:id=rId1,xmlns:x=u>', '</row>']);
  });

  it('is not ended early by a > inside an attribute value', () => {
    const { seen } = events({ xml: '<a b="x>y" c=\'<\'>t</a>' });

    expect(seen).toEqual(['<a b=x>y,c=<>', '"t"', '</a>']);
  });

  it('decodes the predefined entities and numeric references in text and in attributes', () => {
    const { seen } = events({ xml: '<a v="&lt;&amp;&#65;&#x42;">&gt;&quot;&apos;&#9731;</a>' });

    expect(seen).toEqual(['<a v=<&AB>', `">"'☃"`, '</a>']);
  });

  it('skips comments and processing instructions and tells CDATA as text, not decoded', () => {
    const { seen } = events({
      xml: '<?xml version="1.0"?><a><!-- <b> --><![CDATA[<x>&amp;]]></a>',
    });

    expect(seen).toEqual(['<a>', '"<x>&amp;"', '</a>']);
  });

  it('stops when a handler says so, and says where', () => {
    const { seen, end, position } = events({ xml: '<a><b/><c/></a>', stopAt: '<b/>' });

    expect(seen).toEqual(['<a>', '<b/>']);
    expect(end).toBe('stopped');
    expect(position).toBe('<a><b/>'.length);
  });
});

describe('what the scanner refuses, whatever follows', () => {
  it.each([
    ['a DOCTYPE', '<!DOCTYPE a><a/>'],
    ['an internal subset that defines entities', '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'],
    [
      'a billion laughs',
      '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">' +
        '<!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">]><lolz>&lol3;</lolz>',
    ],
    ['an external entity', '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>'],
    ['any other declaration', '<!ELEMENT a (b)><a/>'],
    ['a tag that never ends', '<a><b attr="x'],
    ['a comment that never ends', '<a><!-- never'],
    ['a CDATA section that never ends', '<a><![CDATA[never'],
    ['an instruction that never ends', '<a><?pi never'],
  ])('refuses %s', (_name, xml) => {
    expect(events({ xml }).end).toBe('refused');
  });

  it('refuses nesting deeper than a workbook has, and reads what is just inside the bound', () => {
    const deep = (levels: number) => `${'<a>'.repeat(levels)}${'</a>'.repeat(levels)}`;

    expect(events({ xml: deep(129) }).end).toBe('refused');
    expect(events({ xml: deep(128) }).end).toBe('done');
  });

  it('refuses a tag longer than the bound', () => {
    expect(events({ xml: `<a b="${'x'.repeat(70_000)}"/>` }).end).toBe('refused');
  });

  it('keeps at most 64 attributes of a tag and reads on', () => {
    const attributes = Array.from(
      { length: 100 },
      (_unused, index) => `a${String(index)}="1"`,
    ).join(' ');
    const { seen } = events({ xml: `<a ${attributes}/>` });

    expect(seen[0]?.split(',')).toHaveLength(64);
  });

  it('cuts a text node at its bound, so one node cannot fill memory', () => {
    const { seen } = events({ xml: `<a>${'x'.repeat(200_000)}</a>` });

    expect(seen[1]).toBe(`"${'x'.repeat(65_536)}"`);
  });

  it('is linear on a tag of many odd attributes: a hostile one takes milliseconds, not seconds', () => {
    const hostile = `<a ${'='.repeat(30_000)} ${'b'.repeat(30_000)}/>`;
    const started = performance.now();

    events({ xml: hostile });

    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('a part that is not UTF-8 XML', () => {
  it.each([
    ['a UTF-16 little endian byte order mark', Buffer.from([0xff, 0xfe, 0x3c, 0x00, 0x61, 0x00])],
    ['a UTF-16 big endian byte order mark', Buffer.from([0xfe, 0xff, 0x00, 0x3c, 0x00, 0x61])],
    [
      'NUL bytes with no mark',
      Buffer.concat([Buffer.from('<a>'), Buffer.from([0, 0x62]), Buffer.from('</a>')]),
    ],
  ])('is refused for %s, and nothing of it is told', (_name, xml) => {
    const { seen, end } = events({ xml });

    expect(end).toBe('refused');
    expect(seen).toEqual([]);
  });

  it('reads a UTF-8 byte order mark as the UTF-8 it is', () => {
    expect(events({ xml: '\uFEFF<a/>' }).end).toBe('done');
  });
});

describe('the work a scan may do', () => {
  const flood = '<x/><y>t</y><!-- c --><?p?>'.repeat(1000);

  it('ends as limit, having told what came before, once it has visited the markup it may', () => {
    const budget = { items: 10, bytes: 1_000_000 };
    const result = scanXml({
      data: Buffer.from(flood),
      budget,
      handlers: { onOpen: () => false, onClose: () => false, onText: () => false },
    });

    expect(result.end).toBe('limit');
    expect(result.items).toBe(10);
  });

  it('ends as limit once it has passed the bytes it may', () => {
    const result = scanXml({
      data: Buffer.from(flood),
      budget: { items: 1_000_000, bytes: 100 },
      handlers: { onOpen: () => false, onClose: () => false, onText: () => false },
    });

    expect(result.end).toBe('limit');
    expect(result.position).toBeLessThan(140);
  });

  it('is not a limit for a document that ends exactly at it', () => {
    const result = scanXml({
      data: Buffer.from('<a/><b/>'),
      budget: { items: 2, bytes: 1000 },
      handlers: { onOpen: () => false, onClose: () => false, onText: () => false },
    });

    expect(result.end).toBe('done');
  });

  it('spends what it used from the budget, so scans that share one are bounded together', () => {
    const budget = { items: 5, bytes: 1_000_000 };
    const handlers = { onOpen: () => false, onClose: () => false, onText: () => false };
    const first = scanXml({ data: Buffer.from('<a/><b/><c/>'), budget, handlers });
    const second = scanXml({ data: Buffer.from('<a/><b/><c/>'), budget, handlers });

    expect(first.end).toBe('done');
    expect(second).toMatchObject({ end: 'limit', items: 2 });
    expect(budget.items).toBe(0);
  });

  it('counts closing tags, comments and instructions too, not only elements', () => {
    const result = scanXml({
      data: Buffer.from('<?p?><!-- c --></a></b></c>'),
      budget: { items: 3, bytes: 1000 },
      handlers: { onOpen: () => false, onClose: () => false, onText: () => false },
    });

    expect(result).toMatchObject({ end: 'limit', items: 3 });
  });
});

describe('the references in XML text', () => {
  it('leaves a named entity it does not know as the file wrote it: nothing is looked up, nothing grows', () => {
    expect(decodeXmlText('a &foo; &AMP; &constructor; b')).toBe('a &foo; &AMP; &constructor; b');
  });

  it.each([
    ['a code point past Unicode', '&#x110000;'],
    ['a surrogate', '&#xD800;'],
    ['a control character', '&#1;'],
    ['a non-character', '&#xFFFF;'],
    ['null', '&#0;'],
  ])('replaces %s with the replacement character', (_name, reference) => {
    expect(decodeXmlText(reference)).toBe('\u{fffd}');
  });

  it('keeps tab, line feed and carriage return references', () => {
    expect(decodeXmlText('&#9;&#10;&#13;')).toBe('\t\n\r');
  });
});
