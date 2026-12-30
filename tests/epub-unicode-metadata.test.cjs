const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crc32 } = require('node:zlib');

const HEADING_CAP = 150;
const METADATA_CAP = 500;
const SHORT_UNICODE = 'Café 😀 𐐷 𝄞 🚀';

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

function buildEpub({
  title = 'Synthetic EPUB',
  author = 'Test Author',
  rawTitle,
  rawAuthor,
  chapters,
}) {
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

  const metadataLines = [];
  if (rawTitle !== undefined) {
    metadataLines.push(`<dc:title>${rawTitle}</dc:title>`);
  } else if (title !== null) {
    metadataLines.push(`<dc:title>${escapeXml(title)}</dc:title>`);
  }
  if (rawAuthor !== undefined) {
    metadataLines.push(`<dc:creator>${rawAuthor}</dc:creator>`);
  } else if (author !== null) {
    metadataLines.push(`<dc:creator>${escapeXml(author)}</dc:creator>`);
  }

  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    ${metadataLines.join('\n    ')}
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

function assertCappedValue(actual, expected, cap) {
  assert.equal(actual.isWellFormed(), true);
  assert.ok(actual.length <= cap);
  assert.equal(actual, expected);
}

function assertHeadingLocation(location, sectionNumber, expectedTitle, partNumber = null) {
  assert.equal(location.isWellFormed(), true);
  const sectionLabel = `Section ${sectionNumber}`;
  const partSuffix = partNumber === null ? '' : ` · part ${partNumber}`;

  if (expectedTitle) {
    const expectedLocation = `${sectionLabel} · ${expectedTitle}${partSuffix}`;
    assert.equal(location, expectedLocation);
    const titleStart = sectionLabel.length + ' · '.length;
    const titleEnd = location.length - partSuffix.length;
    const actualTitle = location.slice(titleStart, titleEnd);
    assertCappedValue(actualTitle, expectedTitle, HEADING_CAP);
  } else {
    assert.equal(location, `${sectionLabel}${partSuffix}`);
    if (partNumber === null) {
      assert.equal(location.includes('·'), false);
    }
  }
}

test('chapter heading regressions avoid splitting surrogate pairs at the 150-unit cap', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const cases = [
    {
      headingHtml: `${'a'.repeat(HEADING_CAP - 1)}😀tail`,
      expectedTitle: 'a'.repeat(HEADING_CAP - 1),
      expectedUnitText: `${'a'.repeat(HEADING_CAP - 1)}😀tail\n\nBody prose.`,
    },
    {
      headingHtml: `${'a'.repeat(HEADING_CAP - 1)}𐐷`,
      expectedTitle: 'a'.repeat(HEADING_CAP - 1),
      expectedUnitText: `${'a'.repeat(HEADING_CAP - 1)}𐐷\n\nBody prose.`,
    },
    {
      headingHtml: `${'a'.repeat(HEADING_CAP - 2)}<br/>&#x1F680;more`,
      expectedTitle: `${'a'.repeat(HEADING_CAP - 2)} `,
      expectedUnitText: `${'a'.repeat(HEADING_CAP - 2)}\n\n🚀more\n\nBody prose.`,
    },
  ];

  for (const { headingHtml, expectedTitle, expectedUnitText } of cases) {
    const progress = [];
    const epub = buildEpub({
      chapters: [xhtml(`<h1>${headingHtml}</h1><p>Body prose.</p>`)],
    });
    const result = await extractBook(epub, 'epub', (current, total) => progress.push([current, total]));

    assertCappedValue(result.title, 'Synthetic EPUB', METADATA_CAP);
    assertCappedValue(result.author, 'Test Author', METADATA_CAP);
    assert.equal(result.units.length, 1);
    assertHeadingLocation(result.units[0].location, 1, expectedTitle);
    assert.equal(result.units[0].text.isWellFormed(), true);
    assert.equal(result.units[0].text, expectedUnitText);
    assert.deepEqual(progress, [[1, 1]]);
  }
});

test('split chapter appends part suffixes after surrogate-safe heading truncation without altering body text', async () => {
  const { extractBook, limits } = await import('../scripts/book-extraction.mjs');
  const body = 'x'.repeat(limits.unitChars);
  const heading = `${'a'.repeat(HEADING_CAP - 1)}😀tail`;
  const expectedTitle = 'a'.repeat(HEADING_CAP - 1);
  const expectedFullText = `${heading}\n\n${body}`;

  const progress = [];
  const epub = buildEpub({
    chapters: [xhtml(`<h1>${heading}</h1><p>${body}</p>`)],
  });
  const result = await extractBook(epub, 'epub', (current, total) => progress.push([current, total]));

  assertCappedValue(result.title, 'Synthetic EPUB', METADATA_CAP);
  assertCappedValue(result.author, 'Test Author', METADATA_CAP);
  assert.equal(result.units.length, 2);
  assertHeadingLocation(result.units[0].location, 1, expectedTitle, 1);
  assertHeadingLocation(result.units[1].location, 1, expectedTitle, 2);
  for (const unit of result.units) {
    assert.equal(unit.text.isWellFormed(), true);
    assert.ok(unit.text.length > 0 && unit.text.length <= limits.unitChars);
  }
  assert.equal(result.units.map(unit => unit.text).join(''), expectedFullText);
  assert.deepEqual(progress, [[1, 1]]);
});

test('book title regressions avoid splitting surrogate pairs at the 500-unit cap', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const chapter = xhtml('<h1>Chapter One</h1><p>Body prose.</p>');
  const cases = [
    {
      options: { title: `${'a'.repeat(METADATA_CAP - 1)}😀tail`, author: 'Test Author' },
      expectedTitle: 'a'.repeat(METADATA_CAP - 1),
    },
    {
      options: { title: `${'a'.repeat(METADATA_CAP - 1)}𐐷`, author: 'Test Author' },
      expectedTitle: 'a'.repeat(METADATA_CAP - 1),
    },
    {
      options: { rawTitle: `${'a'.repeat(METADATA_CAP - 2)} &#x1F680;more`, author: 'Test Author' },
      expectedTitle: `${'a'.repeat(METADATA_CAP - 2)} `,
    },
  ];

  for (const { options, expectedTitle } of cases) {
    const progress = [];
    const epub = buildEpub({ ...options, chapters: [chapter] });
    const result = await extractBook(epub, 'epub', (current, total) => progress.push([current, total]));

    assertCappedValue(result.title, expectedTitle, METADATA_CAP);
    assertCappedValue(result.author, 'Test Author', METADATA_CAP);
    assert.equal(result.units.length, 1);
    assertHeadingLocation(result.units[0].location, 1, 'Chapter One');
    assert.equal(result.units[0].text, 'Chapter One\n\nBody prose.');
    assert.deepEqual(progress, [[1, 1]]);
  }
});

test('author name regressions avoid splitting surrogate pairs at the 500-unit cap', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const chapter = xhtml('<h1>Chapter One</h1><p>Body prose.</p>');
  const cases = [
    {
      options: { title: 'Test Book', author: `${'a'.repeat(METADATA_CAP - 1)}😀tail` },
      expectedAuthor: 'a'.repeat(METADATA_CAP - 1),
    },
    {
      options: { title: 'Test Book', author: `${'a'.repeat(METADATA_CAP - 1)}𐐷` },
      expectedAuthor: 'a'.repeat(METADATA_CAP - 1),
    },
    {
      options: { title: 'Test Book', rawAuthor: `${'a'.repeat(METADATA_CAP - 2)} &#x1F680;more` },
      expectedAuthor: `${'a'.repeat(METADATA_CAP - 2)} `,
    },
  ];

  for (const { options, expectedAuthor } of cases) {
    const progress = [];
    const epub = buildEpub({ ...options, chapters: [chapter] });
    const result = await extractBook(epub, 'epub', (current, total) => progress.push([current, total]));

    assertCappedValue(result.title, 'Test Book', METADATA_CAP);
    assertCappedValue(result.author, expectedAuthor, METADATA_CAP);
    assert.equal(result.units.length, 1);
    assertHeadingLocation(result.units[0].location, 1, 'Chapter One');
    assert.equal(result.units[0].text, 'Chapter One\n\nBody prose.');
    assert.deepEqual(progress, [[1, 1]]);
  }
});

test('controls for chapter headings preserve exact cap boundaries, ASCII limits, and short Unicode', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const cases = [
    {
      heading: `${'a'.repeat(HEADING_CAP - 2)}😀tail`,
      expectedTitle: `${'a'.repeat(HEADING_CAP - 2)}😀`,
    },
    {
      heading: `${'a'.repeat(HEADING_CAP)}😀tail`,
      expectedTitle: 'a'.repeat(HEADING_CAP),
    },
    {
      heading: 'a'.repeat(HEADING_CAP),
      expectedTitle: 'a'.repeat(HEADING_CAP),
    },
    {
      heading: 'a'.repeat(HEADING_CAP + 50),
      expectedTitle: 'a'.repeat(HEADING_CAP),
    },
    {
      heading: SHORT_UNICODE,
      expectedTitle: SHORT_UNICODE,
    },
  ];

  const progress = [];
  const epub = buildEpub({
    chapters: cases.map(({ heading }) => xhtml(`<h1>${heading}</h1><p>Body prose.</p>`)),
  });
  const result = await extractBook(epub, 'epub', (current, total) => progress.push([current, total]));

  assertCappedValue(result.title, 'Synthetic EPUB', METADATA_CAP);
  assertCappedValue(result.author, 'Test Author', METADATA_CAP);
  assert.equal(result.units.length, cases.length);
  cases.forEach(({ heading, expectedTitle }, index) => {
    assertHeadingLocation(result.units[index].location, index + 1, expectedTitle);
    assert.equal(result.units[index].text.isWellFormed(), true);
    assert.equal(result.units[index].text, `${heading}\n\nBody prose.`);
  });
  assert.deepEqual(
    progress,
    cases.map((_, index) => [index + 1, cases.length]),
  );
});

test('controls for book titles and author names preserve exact cap boundaries, ASCII limits, and short Unicode', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const chapter = xhtml('<h1>Chapter One</h1><p>Body prose.</p>');
  const cases = [
    {
      input: `${'a'.repeat(METADATA_CAP - 2)}😀tail`,
      expected: `${'a'.repeat(METADATA_CAP - 2)}😀`,
    },
    {
      input: `${'a'.repeat(METADATA_CAP)}😀tail`,
      expected: 'a'.repeat(METADATA_CAP),
    },
    {
      input: 'a'.repeat(METADATA_CAP),
      expected: 'a'.repeat(METADATA_CAP),
    },
    {
      input: 'a'.repeat(METADATA_CAP + 50),
      expected: 'a'.repeat(METADATA_CAP),
    },
    {
      input: SHORT_UNICODE,
      expected: SHORT_UNICODE,
    },
  ];

  for (const { input, expected } of cases) {
    const titleProgress = [];
    const titleResult = await extractBook(
      buildEpub({ title: input, author: 'Test Author', chapters: [chapter] }),
      'epub',
      (current, total) => titleProgress.push([current, total]),
    );
    assertCappedValue(titleResult.title, expected, METADATA_CAP);
    assertCappedValue(titleResult.author, 'Test Author', METADATA_CAP);
    assert.equal(titleResult.units.length, 1);
    assertHeadingLocation(titleResult.units[0].location, 1, 'Chapter One');
    assert.equal(titleResult.units[0].text, 'Chapter One\n\nBody prose.');
    assert.deepEqual(titleProgress, [[1, 1]]);

    const authorProgress = [];
    const authorResult = await extractBook(
      buildEpub({ title: 'Test Book', author: input, chapters: [chapter] }),
      'epub',
      (current, total) => authorProgress.push([current, total]),
    );
    assertCappedValue(authorResult.title, 'Test Book', METADATA_CAP);
    assertCappedValue(authorResult.author, expected, METADATA_CAP);
    assert.equal(authorResult.units.length, 1);
    assertHeadingLocation(authorResult.units[0].location, 1, 'Chapter One');
    assert.equal(authorResult.units[0].text, 'Chapter One\n\nBody prose.');
    assert.deepEqual(authorProgress, [[1, 1]]);
  }
});

test('fallback controls preserve bare Section labels and empty strings for empty or absent metadata', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const chapter = xhtml('<p>Body prose.</p>');

  for (const options of [
    { title: '', author: '' },
    { title: null, author: null },
  ]) {
    const progress = [];
    const result = await extractBook(
      buildEpub({ ...options, chapters: [chapter] }),
      'epub',
      (current, total) => progress.push([current, total]),
    );

    assertCappedValue(result.title, '', METADATA_CAP);
    assertCappedValue(result.author, '', METADATA_CAP);
    assert.equal(result.units.length, 1);
    assertHeadingLocation(result.units[0].location, 1, '');
    assert.equal(result.units[0].text.isWellFormed(), true);
    assert.equal(result.units[0].text, 'Body prose.');
    assert.deepEqual(progress, [[1, 1]]);
  }
});
