// POST /api/extract-text: an uploaded resume (PDF, DOCX or plain text) -> plain text for /api/parse-resume.
// Nothing is stored; the file lives in memory for the length of the request.
import mammoth from 'mammoth';
import { extractText as pdfText, getDocumentProxy } from 'unpdf';
import { HttpError } from '../errors';
import { tidy } from '../posting/html';

export interface ExtractedText {
  kind: 'pdf' | 'docx' | 'txt';
  text: string;
  pages?: number;
  /** True when the text was cut to MAX_TEXT, the limit parse-resume accepts. */
  truncated: boolean;
}

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TEXT = 30_000;
const MAX_PAGES = 20;
const MIN_CHARS = 50;

const unreadable = (message: string) => new HttpError(422, 'file_unreadable', message);

export function detectKind(buf: Buffer, filename = ''): ExtractedText['kind'] | null {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return /\.docx$/i.test(filename) || buf.includes('word/') ? 'docx' : null;
  // Plain text: valid UTF-8 with no NUL bytes.
  if (!buf.includes(0) && Buffer.from(buf.toString('utf8'), 'utf8').equals(buf)) return 'txt';
  return null;
}

export async function extractText(buf: Buffer, filename?: string): Promise<ExtractedText> {
  const kind = detectKind(buf, filename);
  if (!kind) throw new HttpError(415, 'unsupported_file', 'Upload a PDF, a Word file (.docx) or a text file.');

  let raw: string;
  let pages: number | undefined;
  if (kind === 'pdf') {
    let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
    try {
      pdf = await getDocumentProxy(new Uint8Array(buf));
    } catch (e) {
      if ((e as { name?: string })?.name === 'PasswordException') throw unreadable('This PDF is password-protected. Remove the password or paste the text instead.');
      throw unreadable('We could not open this PDF. Try exporting it again, or paste the text instead.');
    }
    try {
      pages = pdf.numPages;
      if (pages > MAX_PAGES) throw unreadable(`This PDF has ${pages} pages; a resume should be at most ${MAX_PAGES}.`);
      raw = (await pdfText(pdf, { mergePages: true })).text;
    } finally {
      await pdf.cleanup().catch(() => {});
    }
  } else if (kind === 'docx') {
    const problem = zipProblem(buf);
    if (problem) throw unreadable(problem);
    try {
      raw = (await mammoth.extractRawText({ buffer: buf })).value;
    } catch {
      throw unreadable('We could not open this Word file. Save it as .docx again, or paste the text instead.');
    }
  } else {
    raw = buf.toString('utf8');
  }

  // mammoth puts a blank line after every paragraph; one line per paragraph reads like the resume.
  const text = tidy(kind === 'docx' ? raw.replace(/\n\n/g, '\n') : raw);
  if (text.replace(/\s/g, '').length < MIN_CHARS) {
    throw unreadable(kind === 'pdf'
      ? 'We could not find any text in this PDF. It may be a scanned image. Paste the text instead.'
      : 'This file has almost no text. Paste the text instead.');
  }
  return { kind, text: text.slice(0, MAX_TEXT), pages, truncated: text.length > MAX_TEXT };
}

const MAX_UNZIPPED_BYTES = 50 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;

/**
 * Reads the zip's central directory (its table of contents) without unpacking anything, and refuses
 * files that would expand past MAX_UNZIPPED_BYTES: a small upload must not become gigabytes in memory.
 */
export function zipProblem(buf: Buffer): string | null {
  const bad = 'We could not open this Word file. Save it as .docx again, or paste the text instead.';
  // End-of-central-directory record: signature 0x06054b50, within the last 22 + 65535 bytes.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return bad;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) return 'This Word file is too large to read.'; // ZIP64: never needed for a resume
  if (count > MAX_ZIP_ENTRIES) return 'This Word file is too large to read.';
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return bad;
    const size = buf.readUInt32LE(p + 24);
    if (size === 0xffffffff) return 'This Word file is too large to read.';
    total += size;
    if (total > MAX_UNZIPPED_BYTES) return 'This Word file is too large to read.';
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return null;
}
