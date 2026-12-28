import { deflateRawSync } from 'node:zlib';
import { cleanFileName, decodeXml, DOCX, DocumentFileError, extractText, MAX_DOCUMENT_BYTES, validateDocument, XLSX, zipEntryNames } from '../src/knowledge/document-files';

/** Minimal ZIP writer for test fixtures (deflate, no CRC check by the reader). */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text, 'utf8'));
    const n = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(Buffer.byteLength(text), 22); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(Buffer.byteLength(text), 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const docx = zip({
  '[Content_Types].xml': '<Types/>',
  'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Filter section</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Replace when </w:t></w:r><w:r><w:t>loaded &amp; damaged</w:t></w:r><w:r><w:tab/><w:t>see table</w:t></w:r></w:p></w:body></w:document>',
});
const xlsx = zip({
  'xl/workbook.xml': '<workbook/>',
  'xl/sharedStrings.xml': '<sst><si><t>Component</t></si><si><t>Filter bank</t></si><si><r><t>Bear</t></r><r><t>ing</t></r></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="inlineStr"><is><t>inline</t></is></c></row><row r="3"><c r="A3" t="s"><v>2</v></c></row></sheetData></worksheet>',
});

describe('document file validation', () => {
  it('accepts content that matches the declared type', () => {
    expect(() => validateDocument(Buffer.from('%PDF-1.7\n...'), 'application/pdf')).not.toThrow();
    expect(() => validateDocument(docx, DOCX)).not.toThrow();
    expect(() => validateDocument(xlsx, XLSX)).not.toThrow();
    expect(() => validateDocument(Buffer.from('plain text'), 'text/plain')).not.toThrow();
  });

  it('rejects mismatched, empty, oversized, binary-as-text and unsupported files', () => {
    expect(() => validateDocument(Buffer.from('%PDF-1.7'), DOCX)).toThrow(DocumentFileError);
    expect(() => validateDocument(docx, XLSX)).toThrow(/not a valid/);
    expect(() => validateDocument(Buffer.alloc(0), 'application/pdf')).toThrow(/Empty/);
    expect(() => validateDocument(Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 0x20), 'text/plain')).toThrow(/larger than/);
    expect(() => validateDocument(Buffer.from([0x41, 0x00, 0x42]), 'text/plain')).toThrow(/not a valid/);
    expect(() => validateDocument(Buffer.from([0xff, 0xfe, 0xfd]), 'text/csv')).toThrow(/not a valid/);
    expect(() => validateDocument(Buffer.from('MZ'), 'application/x-msdownload')).toThrow(/Unsupported/);
    expect(() => validateDocument(Buffer.from('PK\x03\x04 broken zip'), DOCX)).toThrow(/not a valid/);
  });

  it('cleans file names', () => {
    expect(cleanFileName('C:\\fakepath\\AHU IOM <rev C>.pdf')).toBe('AHU IOM _rev C_.pdf');
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('')).toBe('document');
  });

  it('decodes XML entities', () => {
    expect(decodeXml('a &amp; b &lt;c&gt; &#176; &#x2264;')).toBe('a & b <c> ° ≤');
  });
});

describe('text extraction', () => {
  it('reads the entries of a ZIP', () => {
    expect(zipEntryNames(docx)).toEqual(['[Content_Types].xml', 'word/document.xml']);
  });

  it('extracts DOCX paragraphs, runs, tabs and entities', async () => {
    const r = await extractText(docx, DOCX);
    expect(r).toEqual({ status: 'EXTRACTED', text: 'Filter section\nReplace when loaded & damaged\tsee table', note: null });
  });

  it('extracts XLSX shared, rich and inline strings by sheet and row', async () => {
    const r = await extractText(xlsx, XLSX);
    expect(r.status).toBe('EXTRACTED');
    expect(r.text).toBe('## sheet1\nComponent\nFilter bank\tinline\nBearing');
  });

  it('extracts plain text and drops a BOM', async () => {
    expect((await extractText(Buffer.from('\uFEFFline one\r\nline two'), 'text/plain')).text).toBe('line one\nline two');
  });

  it('does not extract images and says what to do instead', async () => {
    const r = await extractText(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg');
    expect(r.status).toBe('NOT_SUPPORTED');
    expect(r.note).toMatch(/Paste the relevant text/);
  });

  it('records a failure instead of throwing', async () => {
    const r = await extractText(Buffer.from('PK\x03\x04 broken'), DOCX);
    expect(r.status).toBe('FAILED');
    expect(r.text).toBeNull();
  });
});
