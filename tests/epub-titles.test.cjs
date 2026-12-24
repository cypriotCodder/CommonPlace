const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crc32 } = require('node:zlib');

function escapeXml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'ascii');
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const crc = crc32(data) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += 30 + nameBuf.length + data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocdr = Buffer.alloc(22);
  eocdr.writeUInt32LE(0x06054b50, 0);
  eocdr.writeUInt16LE(0, 4);
  eocdr.writeUInt16LE(0, 6);
  eocdr.writeUInt16LE(entries.length, 8);
  eocdr.writeUInt16LE(entries.length, 10);
  eocdr.writeUInt32LE(centralDirectory.length, 12);
  eocdr.writeUInt32LE(offset, 16);
  eocdr.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, eocdr]);
}

function xhtml(body, head = '') {
  return `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter</title>${head}</head><body>${body}</body></html>`;
}

function buildEpub({ title = 'Synthetic EPUB', author = 'Test Author', chapters }) {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const manifestItems = chapters
    .map((_, index) => `<item id="ch${index + 1}" href="chapter-${index + 1}.xhtml" media-type="application/xhtml+xml"/>`)
    .join('\n    ');
  const spineItems = chapters
    .map((_, index) => `<itemref idref="ch${index + 1}"/>`)
    .join('\n    ');

  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
  </metadata>
  <manifest>
    ${manifestItems}
  </manifest>
  <spine>
    ${spineItems}
  </spine>
</package>`;

  const entries = [
    { name: 'mimetype', content: 'application/epub+zip' },
    { name: 'META-INF/container.xml', content: containerXml },
    { name: 'OEBPS/content.opf', content: opfXml },
    ...chapters.map((content, index) => ({
      name: `OEBPS/chapter-${index + 1}.xhtml`,
      content,
    })),
  ];

  return buildZip(entries);
}

test('br inside chapter headings acts as a word boundary and collapses repeated breaks', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');

  const singleBreak = await extractBook(
    buildEpub({ chapters: [xhtml('<h1>Getting<br/>Started</h1><p>Body prose.</p>')] }),
    'epub',
  );
  assert.equal(singleBreak.units[0].location, 'Section 1 · Getting Started');

  const repeatedBreaks = await extractBook(
    buildEpub({ chapters: [xhtml('<h2>First <br/><br/> Second</h2><p>Body prose.</p>')] }),
    'epub',
  );
  assert.equal(repeatedBreaks.units[0].location, 'Section 1 · First Second');
});

test('ordinary ASCII whitespace runs in headings collapse to a single trimmed space', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [
      xhtml('<h1>  Across\n   two\t lines  </h1><p>Body prose.</p>'),
      xhtml('<h2>\r\n  Leading\f   and\t\ttrailing  \n</h2><p>Body prose.</p>'),
    ],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.units[0].location, 'Section 1 · Across two lines');
  assert.equal(result.units[1].location, 'Section 2 · Leading and trailing');
});

test('script, style, and svg subtrees inside headings are excluded at any depth without adding spaces', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [
      xhtml('<h1>Safe<script>PROBE_SCRIPT</script> title</h1><p>Body prose.</p>'),
      xhtml('<h2>Safe<style>PROBE_STYLE</style> title</h2><p>Body prose.</p>'),
      xhtml('<h1>Safe<svg><text>PROBE_SVG</text></svg> title</h1><p>Body prose.</p>'),
      xhtml('<h1>Safe<span><em><svg><g><text>PROBE_DEEP</text></g></svg></em></span> title</h1><p>Body prose.</p>'),
      xhtml('<h1>Under<svg><text>PROBE_MID</text></svg>standing</h1><p>Body prose.</p>'),
    ],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.units[0].location, 'Section 1 · Safe title');
  assert.equal(result.units[1].location, 'Section 2 · Safe title');
  assert.equal(result.units[2].location, 'Section 3 · Safe title');
  assert.equal(result.units[3].location, 'Section 4 · Safe title');
  assert.equal(result.units[4].location, 'Section 5 · Understanding');
});

test('heading candidates inside svg, script, and style subtrees are ignored', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [
      xhtml('<svg><foreignObject><h1>PROBE_FAKE</h1></foreignObject></svg><h2>Visible</h2><p>Body prose.</p>'),
      xhtml('<script><h1>PROBE_FAKE_SCRIPT</h1></script><h2>Visible</h2><p>Body prose.</p>'),
      xhtml('<style><h1>PROBE_FAKE_STYLE</h1></style><h2>Visible</h2><p>Body prose.</p>'),
      xhtml('<svg><foreignObject><h2>PROBE_FAKE_H2</h2></foreignObject></svg><h2>Visible</h2><p>Body prose.</p>'),
    ],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.units[0].location, 'Section 1 · Visible');
  assert.equal(result.units[1].location, 'Section 2 · Visible');
  assert.equal(result.units[2].location, 'Section 3 · Visible');
  assert.equal(result.units[3].location, 'Section 4 · Visible');
});

test('heading containing only excluded svg content emits bare Section N without separator', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [xhtml('<h1><svg><text>PROBE_ONLY</text></svg></h1><p>Body prose.</p>')],
  });

  const result = await extractBook(epub, 'epub');
  const { location } = result.units[0];
  assert.equal(location, 'Section 1');
  assert.equal(location.includes('·'), false);
  assert.equal(location.includes('PROBE'), false);
});

test('150-character title cap applies after br and whitespace cleanup', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const repeatedTitle = Array(40).fill('abcdef').join('<br/>  \n');
  const expectedCapped = Array(40).fill('abcdef').join(' ').slice(0, 150);
  const whitespaceHeavyTitle = Array(12).fill('word').join(' '.repeat(20));
  const expectedUncapped = Array(12).fill('word').join(' ');

  const epub = buildEpub({
    chapters: [
      xhtml(`<h1>${repeatedTitle}</h1><p>Body prose.</p>`),
      xhtml(`<h1>${whitespaceHeavyTitle}</h1><p>Body prose.</p>`),
    ],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.units[0].location, `Section 1 · ${expectedCapped}`);
  assert.equal(result.units[1].location, `Section 2 · ${expectedUncapped}`);
});

test('part suffixes are appended after cleaned chapter titles on long chapters', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [xhtml(`<h1>Long<br/>Chapter</h1><p>${'x'.repeat(130_000)}</p>`)],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.units.length, 2);
  assert.equal(result.units[0].location, 'Section 1 · Long Chapter · part 1');
  assert.equal(result.units[1].location, 'Section 1 · Long Chapter · part 2');
});

test('heading precedence selects first eligible h1 over h2 and keeps empty h1 as bare section label', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [
      xhtml('<h2>Early</h2><h1>Main</h1><p>Body prose.</p>'),
      xhtml('<h2>Only Two</h2><h2>Later</h2><p>Body prose.</p>'),
      xhtml('<h1>First</h1><h1>Second</h1><p>Body prose.</p>'),
      xhtml('<h1></h1><h2>Fallback</h2><p>Body prose.</p>'),
      xhtml('<h1>   </h1><h2>Fallback</h2><p>Body prose.</p>'),
      xhtml('<h3>Subheading</h3><p>Body prose.</p>'),
    ],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.units[0].location, 'Section 1 · Main');
  assert.equal(result.units[1].location, 'Section 2 · Only Two');
  assert.equal(result.units[2].location, 'Section 3 · First');
  assert.equal(result.units[3].location, 'Section 4');
  assert.equal(result.units[4].location, 'Section 5');
  assert.equal(result.units[5].location, 'Section 6');
});

test('inline word continuity, intentional spaces, Unicode, and decoded entities are preserved in titles', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [
      xhtml('<h1>Under<em>standing</em></h1><p>Body prose.</p>'),
      xhtml('<h1>Hello <em>big</em> world</h1><p>Body prose.</p>'),
      xhtml('<h1>Café &amp; <strong>日本語</strong></h1><p>Body prose.</p>'),
    ],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.units[0].location, 'Section 1 · Understanding');
  assert.equal(result.units[1].location, 'Section 2 · Hello big world');
  assert.equal(result.units[2].location, 'Section 3 · Café & 日本語');
});

test('plain titles over 150 characters are capped at 150 characters', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [xhtml(`<h1>${'a'.repeat(200)}</h1><p>Body prose.</p>`)],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.units[0].location, `Section 1 · ${'a'.repeat(150)}`);
});

test('multi-chapter spine numbering and heading-less part suffixes are preserved', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');

  const multi = await extractBook(
    buildEpub({
      chapters: [
        xhtml('<h1>Opening Chapter</h1><p>First body.</p>'),
        xhtml('<p>Untitled interlude.</p>'),
        xhtml('<h2>Closing Notes</h2><p>Third body.</p>'),
      ],
    }),
    'epub',
  );
  assert.equal(multi.units.length, 3);
  assert.equal(multi.units[0].location, 'Section 1 · Opening Chapter');
  assert.equal(multi.units[1].location, 'Section 2');
  assert.equal(multi.units[2].location, 'Section 3 · Closing Notes');

  const longUntitled = await extractBook(
    buildEpub({
      chapters: [xhtml(`<p>${'y'.repeat(130_000)}</p>`)],
    }),
    'epub',
  );
  assert.equal(longUntitled.units.length, 2);
  assert.equal(longUntitled.units[0].location, 'Section 1 · part 1');
  assert.equal(longUntitled.units[1].location, 'Section 1 · part 2');
});

test('body text for chapters with title defects is preserved unchanged', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [
      xhtml('<h1>Getting<br/>Started</h1><p>Body prose.</p>'),
      xhtml('<h2>First <br/><br/> Second</h2><p>Body prose.</p>'),
      xhtml('<h1>  Across\n   two\t lines  </h1><p>Body prose.</p>'),
      xhtml('<h1>Safe<script>PROBE_SCRIPT</script> title</h1><p>Body prose.</p>'),
      xhtml('<h2>Safe<style>PROBE_STYLE</style> title</h2><p>Body prose.</p>'),
      xhtml('<h1>Safe<svg><text>PROBE_SVG</text></svg> title</h1><p>Body prose.</p>'),
      xhtml('<svg><foreignObject><h1>PROBE_FAKE</h1></foreignObject></svg><h2>Visible</h2><p>Body prose.</p>'),
      xhtml('<h1><svg><text>PROBE_ONLY</text></svg></h1><p>Body prose.</p>'),
      xhtml('<p>First line\nSecond line</p>'),
    ],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.units.length, 9);
  assert.equal(result.units[0].text, 'Getting\n\nStarted\n\nBody prose.');
  assert.equal(result.units[1].text, 'First\n\nSecond\n\nBody prose.');
  assert.equal(result.units[2].text, 'Across\ntwo lines\n\nBody prose.');
  assert.equal(result.units[3].text, 'Safe title\n\nBody prose.');
  assert.equal(result.units[4].text, 'Safe title\n\nBody prose.');
  assert.equal(result.units[5].text, 'Safe title\n\nBody prose.');
  assert.equal(result.units[6].text, 'Visible\n\nBody prose.');
  assert.equal(result.units[7].text, 'Body prose.');
  assert.equal(result.units[8].text, 'First line\nSecond line');

  for (const unit of result.units) {
    assert.doesNotMatch(unit.text, /PROBE_/);
  }
});

test('OPF metadata and spine unit order are preserved independently of section labels', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    title: 'Cafés & Titles',
    author: 'Editor & Co.',
    chapters: [
      xhtml('<h1>Getting<br/>Started</h1><p>Chapter one.</p>'),
      xhtml('<svg><foreignObject><h1>PROBE_FAKE</h1></foreignObject></svg><h2>Visible</h2><p>Chapter two.</p>'),
      xhtml('<h1><svg><text>PROBE_ONLY</text></svg></h1><p>Chapter three.</p>'),
    ],
  });

  const result = await extractBook(epub, 'epub');
  assert.equal(result.title, 'Cafés & Titles');
  assert.equal(result.author, 'Editor & Co.');
  assert.equal(result.units.length, 3);
  assert.deepEqual(
    result.units.map(unit => unit.text),
    [
      'Getting\n\nStarted\n\nChapter one.',
      'Visible\n\nChapter two.',
      'Chapter three.',
    ],
  );
});
