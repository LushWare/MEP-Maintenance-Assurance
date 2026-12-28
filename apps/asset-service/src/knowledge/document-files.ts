import { inflateRawSync } from 'node:zlib';

/**
 * Engineering document files: accepted types, content checks and text extraction.
 * The declared MIME type is never trusted: the content must match it.
 */

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
/** Extracted text kept per version (characters). Longer text is truncated and says so. */
export const MAX_EXTRACTED_CHARS = 2_000_000;
/** Guard against zip bombs: no single OOXML part may inflate beyond this. */
const MAX_INFLATED_PART_BYTES = 64 * 1024 * 1024;

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const DOCUMENT_MIME_TYPES = [
  'application/pdf', DOCX, XLSX, 'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'text/markdown', 'text/csv',
] as const;
export type DocumentMimeType = (typeof DOCUMENT_MIME_TYPES)[number];

export class DocumentFileError extends Error {}

const isZip = (b: Buffer) => b.length > 4 && b.readUInt32LE(0) === 0x04034b50;

function isUtf8Text(b: Buffer): boolean {
  if (b.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

const SIGNATURES: Record<DocumentMimeType, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  [DOCX]: (b) => isZip(b) && zipEntryNames(b).includes('word/document.xml'),
  [XLSX]: (b) => isZip(b) && zipEntryNames(b).includes('xl/workbook.xml'),
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'text/plain': isUtf8Text,
  'text/markdown': isUtf8Text,
  'text/csv': isUtf8Text,
};

/** Throws DocumentFileError when the file is empty, too large, of an unaccepted type or not what it claims to be. */
export function validateDocument(bytes: Buffer, mimeType: string): asserts mimeType is DocumentMimeType {
  if (bytes.length === 0) throw new DocumentFileError('Empty file');
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new DocumentFileError(`File larger than ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB`);
  const check = SIGNATURES[mimeType as DocumentMimeType];
  if (!check) throw new DocumentFileError(`Unsupported file type ${mimeType}; accepted: PDF, DOCX, XLSX, JPEG, PNG, WebP, plain text, Markdown, CSV`);
  let ok = false;
  try {
    ok = check(bytes);
  } catch {
    ok = false;
  }
  if (!ok) throw new DocumentFileError(`File content is not a valid ${mimeType}`);
}

/** A file name safe to show and to send in Content-Disposition. */
export function cleanFileName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? 'document';
  const cleaned = base.replace(/[^\p{L}\p{N} ._()-]/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 200);
  return cleaned || 'document';
}

// ------------------------------------------------------------------ minimal ZIP reader (OOXML)

interface ZipEntry { name: string; method: number; compressedSize: number; size: number; localOffset: number }

function centralDirectory(b: Buffer): ZipEntry[] {
  // End of central directory: last 22 bytes plus an optional comment of up to 65535 bytes.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new DocumentFileError('Not a ZIP archive (no central directory)');
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new DocumentFileError('ZIP64 archives are not supported');
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw new DocumentFileError('Corrupt ZIP central directory');
    const nameLen = b.readUInt16LE(p + 28);
    entries.push({
      method: b.readUInt16LE(p + 10),
      compressedSize: b.readUInt32LE(p + 20),
      size: b.readUInt32LE(p + 24),
      localOffset: b.readUInt32LE(p + 42),
      name: b.subarray(p + 46, p + 46 + nameLen).toString('utf8'),
    });
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return entries;
}

export function zipEntryNames(b: Buffer): string[] {
  return centralDirectory(b).map((e) => e.name);
}

function readZipEntry(b: Buffer, e: ZipEntry): Buffer {
  const p = e.localOffset;
  if (p + 30 > b.length || b.readUInt32LE(p) !== 0x04034b50) throw new DocumentFileError(`Corrupt ZIP entry ${e.name}`);
  const start = p + 30 + b.readUInt16LE(p + 26) + b.readUInt16LE(p + 28);
  const data = b.subarray(start, start + e.compressedSize);
  if (e.method === 0) return Buffer.from(data);
  if (e.method === 8) return inflateRawSync(data, { maxOutputLength: MAX_INFLATED_PART_BYTES });
  throw new DocumentFileError(`Unsupported ZIP compression method ${e.method} in ${e.name}`);
}

// ------------------------------------------------------------------ XML text helpers

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) =>
    e.startsWith('#x') ? String.fromCodePoint(parseInt(e.slice(2), 16)) : e.startsWith('#') ? String.fromCodePoint(parseInt(e.slice(1), 10)) : ENTITIES[e]!,
  );
}

function docxText(b: Buffer): string {
  const entries = centralDirectory(b);
  const doc = entries.find((e) => e.name === 'word/document.xml');
  if (!doc) throw new DocumentFileError('DOCX has no word/document.xml');
  const xml = readZipEntry(b, doc).toString('utf8');
  // Text runs, tabs and breaks in document order; one line per paragraph.
  const token = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>/g;
  const paragraphs = xml.split(/<\/w:p>/).map((para) => {
    let line = '';
    for (const m of para.matchAll(token)) line += m[1] !== undefined ? decodeXml(m[1]) : m[0].startsWith('<w:tab') ? '\t' : '\n';
    return line.trimEnd();
  });
  return paragraphs.filter(Boolean).join('\n').trim();
}

function xlsxText(b: Buffer): string {
  const entries = centralDirectory(b);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const shared: string[] = [];
  const ss = byName.get('xl/sharedStrings.xml');
  if (ss) {
    for (const si of readZipEntry(b, ss).toString('utf8').match(/<si>[\s\S]*?<\/si>/g) ?? []) {
      shared.push(decodeXml((si.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
    }
  }
  const sheets = entries.filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name)).sort((x, y) => x.name.localeCompare(y.name, 'en', { numeric: true }));
  const out: string[] = [];
  for (const s of sheets) {
    out.push(`## ${s.name.replace(/^xl\/worksheets\//, '').replace(/\.xml$/, '')}`);
    for (const row of readZipEntry(b, s).toString('utf8').match(/<row[\s\S]*?<\/row>/g) ?? []) {
      const cells: string[] = [];
      for (const c of row.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
        const type = c.match(/\bt="([^"]+)"/)?.[1];
        const v = c.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        if (type === 's' && v !== undefined) cells.push(shared[Number(v)] ?? '');
        else if (type === 'inlineStr') cells.push(decodeXml((c.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
        else if (v !== undefined) cells.push(decodeXml(v));
      }
      if (cells.some((x) => x !== '')) out.push(cells.join('\t'));
    }
  }
  return out.join('\n').trim();
}

// ------------------------------------------------------------------ extraction

export interface Extraction {
  status: 'EXTRACTED' | 'NOT_SUPPORTED' | 'FAILED';
  text: string | null;
  note: string | null;
}

/** pdf.js (through unpdf) is ESM-only; load it at runtime from this CommonJS service. */
type Unpdf = { extractText(data: Uint8Array, opts: { mergePages: false }): Promise<{ totalPages: number; text: string[] }> };
const importEsm = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<unknown>;
let unpdf: Promise<Unpdf> | null = null;

async function pdfText(bytes: Buffer): Promise<string> {
  unpdf ??= importEsm('unpdf') as Promise<Unpdf>;
  const { text } = await (await unpdf).extractText(new Uint8Array(bytes), { mergePages: false });
  // Page markers let an engineer cite a page from the extracted text.
  return text.map((t, i) => `[page ${i + 1}]\n${t.trim()}`).join('\n\n').trim();
}

function clip(text: string): Pick<Extraction, 'text' | 'note'> {
  if (text.length <= MAX_EXTRACTED_CHARS) return { text, note: null };
  return { text: text.slice(0, MAX_EXTRACTED_CHARS), note: `Text truncated to the first ${MAX_EXTRACTED_CHARS} characters` };
}

/** Best-effort text for search and citation. Never throws: failures are recorded on the version. */
export async function extractText(bytes: Buffer, mimeType: DocumentMimeType): Promise<Extraction> {
  try {
    let text: string;
    if (mimeType === 'text/plain' || mimeType === 'text/markdown' || mimeType === 'text/csv') text = bytes.toString('utf8').replace(/^\uFEFF/, '');
    else if (mimeType === DOCX) text = docxText(bytes);
    else if (mimeType === XLSX) text = xlsxText(bytes);
    else if (mimeType === 'application/pdf') text = await pdfText(bytes);
    else return { status: 'NOT_SUPPORTED', text: null, note: 'No text extraction for images (no OCR). Paste the relevant text when uploading.' };
    text = text.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
    if (!text) {
      return { status: 'FAILED', text: null, note: mimeType === 'application/pdf' ? 'The PDF has no text layer (scanned?). Paste the relevant text when uploading.' : 'No text found in the file' };
    }
    return { status: 'EXTRACTED', ...clip(text) };
  } catch (e) {
    return { status: 'FAILED', text: null, note: `Text extraction failed: ${(e as Error).message}`.slice(0, 500) };
  }
}
