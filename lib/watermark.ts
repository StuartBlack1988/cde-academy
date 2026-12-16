/**
 * Reads uploaded PDFs and stamps each buyer's copy (pdf-lib). No database or storage: callers
 * pass bytes in and get bytes back, so this is unit-tested. The watermark's wording is
 * watermarkText in lib/download-rules.ts.
 */
import { degrees, PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";

export type PdfInfo = { pages: number | null; encrypted: boolean };

/**
 * What an upload is: its page count, or null when it can't be read. A protected PDF (a password,
 * or only restrictions on printing or copying) can't be stamped, so it's reported as encrypted.
 */
export async function inspectPdf(bytes: Uint8Array): Promise<PdfInfo> {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    return { pages: doc.getPageCount(), encrypted: false };
  } catch (error) {
    // pdf-lib's EncryptedPDFError is compiled so that `instanceof` doesn't recognise it.
    if (error instanceof Error && /is encrypted/.test(error.message)) return { pages: null, encrypted: true };
    return { pages: null, encrypted: false };
  }
}

const FOOTER_SIZE = 7;
const SMALLEST_SIZE = 4;
/** Space kept at each end of the footer, and between it and the page's bottom edge, in points. */
const SIDE_MARGIN = 18;
const BOTTOM_GAP = 10;

/**
 * A buyer's copy: `footer` along the bottom of every page (as the page is shown, whatever its
 * rotation), shrunk to fit narrow pages, and in the document's metadata.
 */
export async function watermarkPdf(bytes: Uint8Array, footer: string, keywords: string[] = []): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const text = drawable(font, footer);
  for (const page of doc.getPages()) stampFooter(page, font, text);
  doc.setSubject(text);
  doc.setKeywords(keywords.map((keyword) => drawable(font, keyword)));
  doc.setProducer("CDE Academy");
  doc.setModificationDate(new Date());
  return doc.save();
}

function stampFooter(page: PDFPage, font: PDFFont, text: string): void {
  const box = page.getCropBox();
  const rotation = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  // The width of the page's bottom edge as the reader sees it.
  const shownWidth = rotation % 180 === 0 ? box.width : box.height;
  const room = Math.max(shownWidth - 2 * SIDE_MARGIN, 1);
  let size = FOOTER_SIZE;
  const full = font.widthOfTextAtSize(text, size);
  if (full > room) size = Math.max(SMALLEST_SIZE, (size * room) / full);
  const along = Math.max((shownWidth - font.widthOfTextAtSize(text, size)) / 2, 0);
  // /Rotate turns the page clockwise when shown, so the shown bottom edge is a different edge of
  // the page itself: the bottom (0), right (90), top (180) or left (270), read in that direction.
  const place = {
    0: { x: box.x + along, y: box.y + BOTTOM_GAP, angle: 0 },
    90: { x: box.x + box.width - BOTTOM_GAP, y: box.y + along, angle: 90 },
    180: { x: box.x + box.width - along, y: box.y + box.height - BOTTOM_GAP, angle: 180 },
    270: { x: box.x + BOTTOM_GAP, y: box.y + box.height - along, angle: 270 },
  }[rotation] ?? { x: box.x + along, y: box.y + BOTTOM_GAP, angle: 0 };
  page.drawText(text, { x: place.x, y: place.y, size, font, color: rgb(0.35, 0.35, 0.35), opacity: 0.85, rotate: degrees(place.angle) });
}

/** `value` with each character the standard font can't draw replaced: by its plain letter ("ł" → "l"), else "?". */
function drawable(font: PDFFont, value: string): string {
  let out = "";
  for (const char of value) {
    if (canDraw(font, char)) {
      out += char;
      continue;
    }
    const plain = char.normalize("NFKD").replace(/[̀-ͯ]/g, "");
    out += plain && [...plain].every((part) => canDraw(font, part)) ? plain : PLAIN_LETTERS[char] ?? "?";
  }
  return out;
}

// Letters with no decomposition into a plain letter and an accent.
const PLAIN_LETTERS: Record<string, string> = { ł: "l", Ł: "L", đ: "d", Đ: "D", ı: "i", ø: "o", Ø: "O", ß: "ss" };

function canDraw(font: PDFFont, char: string): boolean {
  try {
    font.encodeText(char);
    return true;
  } catch {
    return false;
  }
}
