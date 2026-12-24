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

test('tightly adjacent EPUB table header and data cells separate with a single space per row', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    chapters: [
      xhtml('<table><tr><th>Product</th><th>Price</th></tr><tr><td>Coffee</td><td>&euro;4</td></tr><tr><td>Tea</td><td>€3</td></tr></table>'),
    ],
  });

  const result = await extractBook(epub, 'epub');
  const { text } = result.units[0];
  const lines = text.split('\n').filter(Boolean);

  assert.deepEqual(lines, ['Product Price', 'Coffee €4', 'Tea €3']);
  assert.equal(text.includes('ProductPrice'), false);
  assert.equal(text.includes('Coffee€4'), false);
  assert.equal(text.includes('Tea€3'), false);
});

test('pretty-printed table markup whitespace and wrapped cell text stay on one clean line per row', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const table = `<table>
  <tr>
    <th>  Product  </th>
    <th>  Price  </th>
  </tr>
  <tr>
    <td>
      Dark
      roast
    </td>
    <td>  €5  </td>
  </tr>
  <tr>
    <td>  Tea  </td>
    <td>
      €3
    </td>
  </tr>
</table>`;

  const result = await extractBook(buildEpub({ chapters: [xhtml(table)] }), 'epub');
  const { text } = result.units[0];
  const rawLines = text.split('\n');
  const nonEmptyLines = rawLines.filter(Boolean);

  assert.deepEqual(nonEmptyLines, ['Product Price', 'Dark roast €5', 'Tea €3']);
  for (const line of rawLines) {
    assert.equal(line, line.trim());
    assert.equal(line.includes('  '), false);
  }
});

test('empty and whitespace-only cells do not join neighboring words or add placeholders', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const table = [
    '<table>',
    '<tr><td></td><td>Tea</td><td>   </td><td></td><td>€3</td><td>\n  </td></tr>',
    '<tr><th></th><th>Item</th><th>\t</th><th>Cost</th><th/></tr>',
    '<tr><td>   </td><td>Coffee</td><td/><td>€4</td><td></td></tr>',
    '</table>',
  ].join('');

  const result = await extractBook(buildEpub({ chapters: [xhtml(table)] }), 'epub');
  const { text } = result.units[0];
  const rawLines = text.split('\n');
  const nonEmptyLines = rawLines.filter(Boolean);

  assert.deepEqual(nonEmptyLines, ['Tea €3', 'Item Cost', 'Coffee €4']);
  assert.equal(text.includes('Tea€3'), false);
  assert.equal(text.includes('ItemCost'), false);
  assert.equal(text.includes('Coffee€4'), false);
  for (const line of rawLines) {
    assert.equal(line, line.trim());
    assert.equal(line.includes('  '), false);
  }
});

test('inline formatting, Unicode, and decoded entities are preserved inside table cells', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const table = [
    '<table>',
    '<tr><td>Cof<em>fee</em></td><td><strong>&euro;4</strong></td></tr>',
    '<tr><td><em>Hot</em> <span>tea</span></td><td>€3</td></tr>',
    '<tr><td>Café &amp; crème</td><td>日本語</td><td>&ldquo;Fresh&rdquo;</td></tr>',
    '</table>',
  ].join('');

  const result = await extractBook(buildEpub({ chapters: [xhtml(table)] }), 'epub');
  const lines = result.units[0].text.split('\n').filter(Boolean);

  assert.deepEqual(lines, [
    'Coffee €4',
    'Hot tea €3',
    'Café & crème 日本語 \u201CFresh\u201D',
  ]);
});

test('prose outside tables keeps surrounding paragraphs, adjacent paragraph breaks, and literal newlines', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const body = [
    '<p>Intro paragraph before the table.</p>',
    '<table><tr><th>Product</th><th>Price</th></tr><tr><td>Coffee</td><td>€4</td></tr></table>',
    '<p>Closing paragraph after the table.</p>',
    '<p>First prose line\nSecond prose line</p>',
    '<p>One</p><p>Two</p>',
  ].join('');

  const result = await extractBook(buildEpub({ chapters: [xhtml(body)] }), 'epub');
  const { text } = result.units[0];

  assert.equal(text.includes('First prose line\nSecond prose line'), true);
  assert.equal(text.includes('First prose line Second prose line'), false);
  assert.equal(text.includes('One\n\nTwo'), true);
  assert.equal(text.includes('OneTwo'), false);
  assert.deepEqual(text.split('\n').filter(Boolean), [
    'Intro paragraph before the table.',
    'Product Price',
    'Coffee €4',
    'Closing paragraph after the table.',
    'First prose line',
    'Second prose line',
    'One',
    'Two',
  ]);
});

test('script, style, and svg content remain excluded inside and beside tables', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const body = [
    '<script>const outside = "NO_OUTSIDE_SCRIPT";</script>',
    '<style>.outside { content: "NO_OUTSIDE_STYLE"; }</style>',
    '<svg><text>NO_OUTSIDE_SVG</text></svg>',
    '<table>',
    '<tr><td>Coffee<script>const inner = "NO_CELL_SCRIPT";</script><style>.cell { color: red; }</style><svg><text>NO_CELL_SVG</text></svg></td><td>€4</td></tr>',
    '<tr><td><svg><title>NO_SVG_TITLE</title></svg>Tea</td><td>€3</td></tr>',
    '</table>',
  ].join('');

  const result = await extractBook(buildEpub({ chapters: [xhtml(body)] }), 'epub');
  const { text } = result.units[0];

  assert.deepEqual(text.split('\n').filter(Boolean), ['Coffee €4', 'Tea €3']);
  assert.doesNotMatch(text, /NO_OUTSIDE_SCRIPT|NO_OUTSIDE_STYLE|NO_OUTSIDE_SVG|NO_CELL_SCRIPT|NO_CELL_SVG|NO_SVG_TITLE|\.cell/);
});

test('metadata, section heading labels, and multi-chapter spine order are preserved', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');
  const epub = buildEpub({
    title: 'Cafés & Tables',
    author: 'Menu Author',
    chapters: [
      xhtml('<h1>Drinks Menu</h1><table><tr><th>Product</th><th>Price</th></tr><tr><td>Coffee</td><td>€4</td></tr></table>'),
      xhtml('<h2>Pastry Menu</h2><table><tr><td>Croissant</td><td>€3</td></tr></table>'),
    ],
  });

  const result = await extractBook(epub, 'epub');

  assert.equal(result.title, 'Cafés & Tables');
  assert.equal(result.author, 'Menu Author');
  assert.equal(result.units.length, 2);
  assert.equal(result.units[0].location, 'Section 1 · Drinks Menu');
  assert.equal(result.units[1].location, 'Section 2 · Pastry Menu');
  assert.deepEqual(result.units[0].text.split('\n').filter(Boolean), ['Drinks Menu', 'Product Price', 'Coffee €4']);
  assert.deepEqual(result.units[1].text.split('\n').filter(Boolean), ['Pastry Menu', 'Croissant €3']);
});

test('pre elements in td and th cells preserve line breaks and resume ordinary cell handling after </pre>', async () => {
  const { extractBook } = await import('../scripts/book-extraction.mjs');

  const tdPreBody = [
    '<table>',
    '<tr><th>Label</th><th>Code</th></tr>',
    '<tr><td>Before</td><td><pre>line one\n<code>line two</code></pre></td><td>After</td></tr>',
    '<tr><td>Coffee</td><td>€4</td></tr>',
    '</table>',
  ].join('');

  const tdResult = await extractBook(buildEpub({ chapters: [xhtml(tdPreBody)] }), 'epub');
  const tdText = tdResult.units[0].text;

  assert.equal(tdText.includes('line one\nline two'), true);
  assert.equal(tdText.includes('line one line two'), false);
  assert.equal(tdText.includes('Label Code'), true);
  assert.equal(tdText.includes('Coffee €4'), true);
  assert.equal(tdText.includes('Coffee€4'), false);

  const beforeIdx = tdText.indexOf('Before');
  const preIdx = tdText.indexOf('line one\nline two');
  const afterIdx = tdText.indexOf('After');
  const nextRowIdx = tdText.indexOf('Coffee €4');
  assert.ok(beforeIdx >= 0);
  assert.ok(preIdx > beforeIdx);
  assert.ok(afterIdx > preIdx);
  assert.ok(nextRowIdx > afterIdx);

  const thPreBody = [
    '<table>',
    '<tr><th>Lead</th><th><pre><span>line one\nline two\nline three</span></pre></th><th>Trail\n  note</th></tr>',
    '<tr><td>Tea</td><td>€3</td><td>Warm</td></tr>',
    '</table>',
  ].join('');

  const thResult = await extractBook(buildEpub({ chapters: [xhtml(thPreBody)] }), 'epub');
  const thText = thResult.units[0].text;

  assert.equal(thText.includes('line one\nline two'), true);
  assert.equal(thText.includes('line one\nline two\nline three'), true);
  assert.equal(thText.includes('line one line two'), false);
  assert.equal(thText.includes('Trail note'), true);
  assert.equal(thText.includes('Tea €3 Warm'), true);
  assert.equal(thText.includes('Tea€3'), false);

  const leadIdx = thText.indexOf('Lead');
  const thPreIdx = thText.indexOf('line one\nline two\nline three');
  const trailIdx = thText.indexOf('Trail note');
  const thNextRowIdx = thText.indexOf('Tea €3 Warm');
  assert.ok(leadIdx >= 0);
  assert.ok(thPreIdx > leadIdx);
  assert.ok(trailIdx > thPreIdx);
  assert.ok(thNextRowIdx > trailIdx);
});
