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

test('compact EPUB glossary puts heading, terms, and descriptions on separate lines in order', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [
      xhtml('<h1>Glossary</h1><dl><dt>Index</dt><dd>A lookup structure.</dd><dt>Row</dt><dd>One record.</dd></dl>'),
    ],
  });

  const result = await extractBook(epub, 'epub');
  const { text, location } = result.units[0];
  const rawLines = text.split('\n');
  const nonEmptyLines = rawLines.filter(Boolean);

  assert.deepEqual(nonEmptyLines, ['Glossary', 'Index', 'A lookup structure.', 'Row', 'One record.']);
  assert.equal(text.includes('IndexA'), false);
  assert.equal(text.includes('structure.Row'), false);
  assert.equal(text.includes('RowOne'), false);
  assert.equal(location, 'Section 1 · Glossary');
  assert.equal(text.includes('\n\n\n'), false);
  for (const line of rawLines) {
    assert.equal(line, line.trim());
    assert.equal(/[:\-•]/.test(line), false);
  }
});

test('consecutive terms, multiple descriptions, and nested definition lists preserve source order', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');

  const multiTerm = await extractBook(
    buildEpub({
      chapters: [xhtml('<dl><dt>Colour</dt><dt>Color</dt><dd>Hue.</dd></dl>')],
    }),
    'epub',
  );
  assert.deepEqual(multiTerm.units[0].text.split('\n').filter(Boolean), ['Colour', 'Color', 'Hue.']);

  const multiDesc = await extractBook(
    buildEpub({
      chapters: [xhtml('<dl><dt>Key</dt><dd>First sense.</dd><dd>Second sense.</dd></dl>')],
    }),
    'epub',
  );
  assert.deepEqual(multiDesc.units[0].text.split('\n').filter(Boolean), ['Key', 'First sense.', 'Second sense.']);

  const nested = await extractBook(
    buildEpub({
      chapters: [
        xhtml('<dl><dt>Outer</dt><dd>Before<dl><dt>Inner</dt><dd>Inner definition.</dd></dl>After</dd><dt>Next</dt><dd>Last.</dd></dl>'),
      ],
    }),
    'epub',
  );
  assert.deepEqual(nested.units[0].text.split('\n').filter(Boolean), [
    'Outer',
    'Before',
    'Inner',
    'Inner definition.',
    'After',
    'Next',
    'Last.',
  ]);
});

test('pretty-printed description lists match compact output with clean trimmed lines', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const compact = '<h1>Glossary</h1><dl><dt>Index</dt><dd>A lookup structure.</dd><dt>Row</dt><dd>One record.</dd></dl>';
  const pretty = `<h1>  Glossary  </h1>
<dl>
  <dt>  Index  </dt>
  <dd>
    A   lookup structure.
  </dd>
  <dt>
    Row
  </dt>
  <dd>  One   record.  </dd>
</dl>`;

  const compactResult = await extractBook(buildEpub({ chapters: [xhtml(compact)] }), 'epub');
  const prettyResult = await extractBook(buildEpub({ chapters: [xhtml(pretty)] }), 'epub');

  const compactLines = compactResult.units[0].text.split('\n').filter(Boolean);
  const prettyText = prettyResult.units[0].text;
  const prettyRawLines = prettyText.split('\n');
  const prettyNonEmptyLines = prettyRawLines.filter(Boolean);

  assert.deepEqual(prettyNonEmptyLines, compactLines);
  assert.equal(prettyText.includes('\n\n\n'), false);
  for (const line of prettyRawLines) {
    assert.equal(line, line.trim());
    assert.equal(line.includes('  '), false);
  }
});

test('inline formatting, Unicode, and decoded entities are preserved inside definition lists', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const body = '<dl><dt>In<em>dex</em></dt><dd>A <strong>lookup</strong> <span>structure</span>.</dd><dt>Café &amp; crème</dt><dd>日本語 &ldquo;quoted&rdquo; &euro;4</dd></dl>';

  const result = await extractBook(buildEpub({ chapters: [xhtml(body)] }), 'epub');
  const { text } = result.units[0];

  assert.deepEqual(text.split('\n').filter(Boolean), [
    'Index',
    'A lookup structure.',
    'Café & crème',
    '日本語 \u201Cquoted\u201D €4',
  ]);
  assert.equal(text.includes('In\ndex'), false);
});

test('surrounding prose and bare text stay separated from description list boundaries', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');

  const paragraphBoundary = await extractBook(
    buildEpub({
      chapters: [xhtml('<p>Intro.</p><dl><dt>Term</dt><dd>Meaning.</dd></dl><p>Outro.</p>')],
    }),
    'epub',
  );
  const paragraphText = paragraphBoundary.units[0].text;
  assert.deepEqual(paragraphText.split('\n').filter(Boolean), ['Intro.', 'Term', 'Meaning.', 'Outro.']);
  assert.equal(paragraphText.includes('Intro.Term'), false);
  assert.equal(paragraphText.includes('Meaning.Outro'), false);

  const bareTextBoundary = await extractBook(
    buildEpub({
      chapters: [xhtml('<div>Lead text<dl><dt>Term</dt><dd>Meaning.</dd></dl>Trailing text</div>')],
    }),
    'epub',
  );
  const bareText = bareTextBoundary.units[0].text;
  assert.deepEqual(bareText.split('\n').filter(Boolean), ['Lead text', 'Term', 'Meaning.', 'Trailing text']);
  assert.equal(bareText.includes('Lead textTerm'), false);
  assert.equal(bareText.includes('Meaning.Trailing'), false);
});

test('paragraphs and preformatted blocks inside descriptions and literal prose newlines are preserved', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const body = [
    '<dl>',
    '<dt>Notes</dt>',
    '<dd><p>One</p><p>Two</p></dd>',
    '<dt>Code</dt>',
    '<dd><pre>line one\nline two</pre></dd>',
    '</dl>',
    '<p>First prose line\nSecond prose line</p>',
  ].join('');

  const result = await extractBook(buildEpub({ chapters: [xhtml(body)] }), 'epub');
  const { text } = result.units[0];

  assert.equal(text.includes('One\n\nTwo'), true);
  assert.equal(text.includes('OneTwo'), false);
  assert.equal(text.includes('line one\nline two'), true);
  assert.equal(text.includes('line one line two'), false);
  assert.equal(text.includes('First prose line\nSecond prose line'), true);
  assert.equal(text.includes('First prose line Second prose line'), false);
  assert.equal(text.includes('\n\n\n'), false);
  assert.deepEqual(text.split('\n').filter(Boolean), [
    'Notes',
    'One',
    'Two',
    'Code',
    'line one',
    'line two',
    'First prose line',
    'Second prose line',
  ]);
});

test('script, style, and svg content remain excluded inside and beside description lists', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const body = [
    '<script>const outside = "NO_OUTSIDE_SCRIPT";</script>',
    '<style>.outside { content: "NO_OUTSIDE_STYLE"; }</style>',
    '<svg><text>NO_OUTSIDE_SVG</text></svg>',
    '<dl>',
    '<dt>Index<script>const inner = "NO_DT_SCRIPT";</script><style>.term { color: red; }</style><svg><text>NO_DT_SVG</text></svg></dt>',
    '<dd><svg><title>NO_DD_SVG</title></svg>A lookup structure.<script>const desc = "NO_DD_SCRIPT";</script><style>.desc { display: none; }</style></dd>',
    '</dl>',
  ].join('');

  const result = await extractBook(buildEpub({ chapters: [xhtml(body)] }), 'epub');
  const { text } = result.units[0];

  assert.deepEqual(text.split('\n').filter(Boolean), ['Index', 'A lookup structure.']);
  assert.doesNotMatch(text, /NO_OUTSIDE_SCRIPT|NO_OUTSIDE_STYLE|NO_OUTSIDE_SVG|NO_DT_SCRIPT|NO_DT_SVG|NO_DD_SVG|NO_DD_SCRIPT|\.outside|\.term|\.desc/);
});

test('tables beside description lists keep space-separated cells and source order', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const body = [
    '<table><tr><th>Product</th><th>Price</th></tr><tr><td>Coffee</td><td>&euro;4</td></tr></table>',
    '<dl><dt>Espresso</dt><dd>Concentrated coffee.</dd></dl>',
  ].join('');

  const result = await extractBook(buildEpub({ chapters: [xhtml(body)] }), 'epub');
  const { text } = result.units[0];

  assert.deepEqual(text.split('\n').filter(Boolean), [
    'Product Price',
    'Coffee €4',
    'Espresso',
    'Concentrated coffee.',
  ]);
  assert.equal(text.includes('ProductPrice'), false);
  assert.equal(text.includes('Coffee€4'), false);
  assert.equal(text.includes('EspressoConcentrated'), false);
});

test('metadata, section heading labels, and multi-chapter spine order are preserved for glossaries', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    title: 'Glossary & Reference',
    author: 'Lexicon Author',
    chapters: [
      xhtml('<h1>Key Terms</h1><dl><dt>Index</dt><dd>A lookup structure.</dd></dl>'),
      xhtml('<h2>More Terms</h2><dl><dt>Row</dt><dd>One record.</dd></dl>'),
    ],
  });

  const result = await extractBook(epub, 'epub');

  assert.equal(result.title, 'Glossary & Reference');
  assert.equal(result.author, 'Lexicon Author');
  assert.equal(result.units.length, 2);
  assert.equal(result.units[0].location, 'Section 1 · Key Terms');
  assert.equal(result.units[1].location, 'Section 2 · More Terms');
  assert.deepEqual(result.units[0].text.split('\n').filter(Boolean), ['Key Terms', 'Index', 'A lookup structure.']);
  assert.deepEqual(result.units[1].text.split('\n').filter(Boolean), ['More Terms', 'Row', 'One record.']);
});
