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

function assertChapterUnits(units, { expectedText, expectedLengths, expectedLocations, unitLimit }) {
  assert.deepEqual(
    units.map(unit => unit.location),
    expectedLocations,
  );
  assert.deepEqual(
    units.map(unit => unit.text.length),
    expectedLengths,
  );

  let offset = 0;
  for (let index = 0; index < units.length; index++) {
    const { text } = units[index];
    assert.equal(text.isWellFormed(), true);
    assert.ok(text.length > 0 && text.length <= unitLimit);
    const expectedPart = expectedText.slice(offset, offset + expectedLengths[index]);
    assert.equal(text, expectedPart);
    offset += expectedLengths[index];
  }

  assert.equal(offset, expectedText.length);
  assert.equal(units.map(unit => unit.text).join(''), expectedText);
}

test('emoji straddling the unit cap moves intact to the next part', async () => {
  const { extractBook, limits } = await import('../scripts/book-extraction.mjs');
  const N = limits.unitChars;
  assert.equal(N, 120_000);

  const body = `${'a'.repeat(N - 1)}😀end`;
  const result = await extractBook(buildEpub({ chapters: [xhtml(`<p>${body}</p>`)] }), 'epub');

  assertChapterUnits(result.units, {
    expectedText: body,
    expectedLengths: [119_999, 5],
    expectedLocations: ['Section 1 · part 1', 'Section 1 · part 2'],
    unitLimit: N,
  });
});

test('non-emoji supplementary letter at chapter end stays intact in the final part', async () => {
  const { extractBook, limits } = await import('../scripts/book-extraction.mjs');
  const N = limits.unitChars;
  assert.equal(N, 120_000);

  const body = `${'a'.repeat(N - 1)}𐐷`;
  const result = await extractBook(buildEpub({ chapters: [xhtml(`<p>${body}</p>`)] }), 'epub');

  assertChapterUnits(result.units, {
    expectedText: body,
    expectedLengths: [119_999, 2],
    expectedLocations: ['Section 1 · part 1', 'Section 1 · part 2'],
    unitLimit: N,
  });
});

test('consecutive surrogate-adjusted boundaries advance from the true next character', async () => {
  const { extractBook, limits } = await import('../scripts/book-extraction.mjs');
  const N = limits.unitChars;
  assert.equal(N, 120_000);

  const body = `${'a'.repeat(N - 1)}😀${'a'.repeat(N - 3)}𝄞tail`;
  const result = await extractBook(buildEpub({ chapters: [xhtml(`<p>${body}</p>`)] }), 'epub');

  assertChapterUnits(result.units, {
    expectedText: body,
    expectedLengths: [119_999, 119_999, 6],
    expectedLocations: ['Section 1 · part 1', 'Section 1 · part 2', 'Section 1 · part 3'],
    unitLimit: N,
  });
});

test('shortened first part on a 2N-length chapter emits a third part numbered sequentially', async () => {
  const { extractBook, limits } = await import('../scripts/book-extraction.mjs');
  const N = limits.unitChars;
  assert.equal(N, 120_000);

  const body = `${'a'.repeat(N - 1)}🌙${'a'.repeat(N - 1)}`;
  assert.equal(body.length, 2 * N);
  const result = await extractBook(buildEpub({ chapters: [xhtml(`<p>${body}</p>`)] }), 'epub');

  assertChapterUnits(result.units, {
    expectedText: body,
    expectedLengths: [119_999, 120_000, 1],
    expectedLocations: ['Section 1 · part 1', 'Section 1 · part 2', 'Section 1 · part 3'],
    unitLimit: N,
  });
});

test('titled split chapter with numeric entity, untitled split chapter, and following short chapter preserve labels, metadata, order, and progress', async () => {
  const { extractBook, limits } = await import('../scripts/book-extraction.mjs');
  const N = limits.unitChars;
  assert.equal(N, 120_000);

  const headingPrefix = 'Rocket\n\nNotes\n\n';
  assert.equal(headingPrefix.length, 15);
  const ch1Pad = 'a'.repeat(N - 1 - headingPrefix.length);
  const ch1Expected = `${headingPrefix}${ch1Pad}🚀launch`;

  const ch2Expected = `${'b'.repeat(N - 1)}😀done`;
  const ch3Expected = 'Epilogue\n\nShort ending with 🚀.';

  const epub = buildEpub({
    title: 'Unicode & Chapters',
    author: 'Split Author',
    chapters: [
      xhtml(`<h1>Rocket<br/>Notes</h1><p>${ch1Pad}&#x1F680;launch</p>`),
      xhtml(`<p>${ch2Expected}</p>`),
      xhtml('<h1>Epilogue</h1><p>Short ending with 🚀.</p>'),
    ],
  });

  const progress = [];
  const result = await extractBook(epub, 'epub', (current, total) => progress.push([current, total]));

  assert.equal(result.title, 'Unicode & Chapters');
  assert.equal(result.author, 'Split Author');
  assert.equal(result.units.length, 5);
  assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);

  const ch1Units = result.units.slice(0, 2);
  assertChapterUnits(ch1Units, {
    expectedText: ch1Expected,
    expectedLengths: [119_999, 8],
    expectedLocations: ['Section 1 · Rocket Notes · part 1', 'Section 1 · Rocket Notes · part 2'],
    unitLimit: N,
  });
  assert.equal(ch1Units[0].text.endsWith('a'), true);
  assert.equal(ch1Units[1].text.startsWith('🚀'), true);

  const ch2Units = result.units.slice(2, 4);
  assertChapterUnits(ch2Units, {
    expectedText: ch2Expected,
    expectedLengths: [119_999, 6],
    expectedLocations: ['Section 2 · part 1', 'Section 2 · part 2'],
    unitLimit: N,
  });

  const ch3Units = result.units.slice(4, 5);
  assertChapterUnits(ch3Units, {
    expectedText: ch3Expected,
    expectedLengths: [ch3Expected.length],
    expectedLocations: ['Section 3 · Epilogue'],
    unitLimit: N,
  });
});

test('every actual emitted part after surrogate-safe splitting counts against limits.units', async () => {
  const { extractBook, limits } = await import('../scripts/book-extraction.mjs');
  const N = limits.unitChars;
  assert.equal(N, 120_000);

  const shortChapter = xhtml('<p>x</p>');
  const threePartChapter = xhtml(`<p>${'a'.repeat(N - 1)}🌙${'a'.repeat(N - 1)}</p>`);
  const chapters = Array.from({ length: limits.units - 2 }, () => shortChapter);
  chapters.push(threePartChapter);

  const epub = buildEpub({ chapters });
  await assert.rejects(
    extractBook(epub, 'epub'),
    /This book has too many pages or sections\./,
  );
});

test('controls: exact N, exact 2N ASCII, pair ending at N, pair starting after N, and short supplementary body', async () => {
  const { extractBook, limits } = await import('../scripts/book-extraction.mjs');
  const N = limits.unitChars;
  assert.equal(N, 120_000);

  const exactN = 'a'.repeat(N);
  const exactNResult = await extractBook(buildEpub({ chapters: [xhtml(`<p>${exactN}</p>`)] }), 'epub');
  assertChapterUnits(exactNResult.units, {
    expectedText: exactN,
    expectedLengths: [120_000],
    expectedLocations: ['Section 1'],
    unitLimit: N,
  });

  const exact2N = 'a'.repeat(2 * N);
  const exact2NResult = await extractBook(buildEpub({ chapters: [xhtml(`<p>${exact2N}</p>`)] }), 'epub');
  assertChapterUnits(exact2NResult.units, {
    expectedText: exact2N,
    expectedLengths: [120_000, 120_000],
    expectedLocations: ['Section 1 · part 1', 'Section 1 · part 2'],
    unitLimit: N,
  });

  const endsAtN = `${'a'.repeat(N - 2)}😀tail`;
  const endsAtNResult = await extractBook(buildEpub({ chapters: [xhtml(`<p>${endsAtN}</p>`)] }), 'epub');
  assertChapterUnits(endsAtNResult.units, {
    expectedText: endsAtN,
    expectedLengths: [120_000, 4],
    expectedLocations: ['Section 1 · part 1', 'Section 1 · part 2'],
    unitLimit: N,
  });

  const startsAfterN = `${'a'.repeat(N)}😀tail`;
  const startsAfterNResult = await extractBook(buildEpub({ chapters: [xhtml(`<p>${startsAfterN}</p>`)] }), 'epub');
  assertChapterUnits(startsAfterNResult.units, {
    expectedText: startsAfterN,
    expectedLengths: [120_000, 6],
    expectedLocations: ['Section 1 · part 1', 'Section 1 · part 2'],
    unitLimit: N,
  });

  const shortBody = 'Short chapter with 😀, 𐐷, 𝄞, 🌙, and 🚀.';
  const shortResult = await extractBook(buildEpub({ chapters: [xhtml(`<p>${shortBody}</p>`)] }), 'epub');
  assertChapterUnits(shortResult.units, {
    expectedText: shortBody,
    expectedLengths: [shortBody.length],
    expectedLocations: ['Section 1'],
    unitLimit: N,
  });
});
