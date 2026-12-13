// A small PDF writer: Helvetica text, filled rectangles and lines on any number of pages.
// No dependencies. Coordinates are in points measured from the top-left of the page.

export type Rgb = [number, number, number];

type TextOptions = { size?: number; bold?: boolean; color?: Rgb; align?: "left" | "right" | "center" };

// Advance widths (1/1000 em) for characters 32–126, from the standard Helvetica AFM files.
// prettier-ignore
const REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

// WinAnsi bytes for the few characters outside Latin-1 that reports are likely to contain.
const SPECIAL: Record<string, [number, number]> = {
  "€": [0x80, 556],
  "…": [0x85, 1000],
  "‘": [0x91, 222],
  "’": [0x92, 222],
  "“": [0x93, 333],
  "”": [0x94, 333],
  "•": [0x95, 350],
  "–": [0x96, 556],
  "—": [0x97, 1000],
};

/** WinAnsi byte for one character, or "?" when Helvetica's encoding has no such character. */
function byteOf(char: string): number {
  const code = char.codePointAt(0) ?? 63;
  if (code >= 32 && code <= 126) return code;
  if (code >= 160 && code <= 255) return code;
  if (SPECIAL[char]) return SPECIAL[char][0];
  if (code < 32) return 32;
  // Try the unaccented letter (ā → a) before giving up.
  const base = char.normalize("NFD")[0];
  if (base && base !== char) return byteOf(base);
  return 63;
}

function encode(value: string): number[] {
  return [...value.normalize("NFC")].map(byteOf);
}

function widthOfByte(byte: number, bold: boolean): number {
  if (byte >= 32 && byte <= 126) return (bold ? BOLD : REGULAR)[byte - 32];
  const special = Object.values(SPECIAL).find(([b]) => b === byte);
  return special ? special[1] : 556;
}

function literal(bytes: number[]): string {
  let out = "(";
  for (const byte of bytes) {
    if (byte === 40 || byte === 41 || byte === 92) out += `\\${String.fromCharCode(byte)}`;
    else if (byte > 126) out += `\\${byte.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(byte);
  }
  return `${out})`;
}

const n = (value: number) => (Math.round(value * 100) / 100).toString();
const colour = (rgb: Rgb) => rgb.map(n).join(" ");

export function hex(value: string): Rgb {
  const clean = value.replace("#", "");
  return [0, 2, 4].map((i) => Number.parseInt(clean.slice(i, i + 2), 16) / 255) as Rgb;
}

export class PdfDocument {
  readonly width: number;
  readonly height: number;
  private pages: string[][] = [];
  private current = -1;

  /** A4 landscape by default. */
  constructor(width = 842, height = 595) {
    this.width = width;
    this.height = height;
  }

  get pageCount(): number {
    return this.pages.length;
  }

  addPage(): void {
    this.pages.push([]);
    this.current = this.pages.length - 1;
  }

  /** Draw on an earlier page, e.g. to add "Page 1 of 3" once the page count is known. */
  usePage(index: number): void {
    if (index < 0 || index >= this.pages.length) throw new Error("No such page");
    this.current = index;
  }

  measure(value: string, size: number, bold = false): number {
    return encode(value).reduce((sum, byte) => sum + widthOfByte(byte, bold), 0) * (size / 1000);
  }

  /** The text, shortened with an ellipsis if it is wider than `maxWidth`. */
  fit(value: string, maxWidth: number, size: number, bold = false): string {
    if (this.measure(value, size, bold) <= maxWidth) return value;
    let cut = value;
    while (cut.length > 0 && this.measure(`${cut}…`, size, bold) > maxWidth) cut = cut.slice(0, -1);
    return `${cut.trimEnd()}…`;
  }

  /** `y` is the text baseline. */
  text(x: number, y: number, value: string, options: TextOptions = {}): void {
    const size = options.size ?? 9;
    const bold = options.bold ?? false;
    const width = this.measure(value, size, bold);
    const left = options.align === "right" ? x - width : options.align === "center" ? x - width / 2 : x;
    this.draw(
      `BT ${colour(options.color ?? [0, 0, 0])} rg /${bold ? "F2" : "F1"} ${n(size)} Tf ${n(left)} ${n(this.height - y)} Td ${literal(encode(value))} Tj ET`,
    );
  }

  rect(x: number, y: number, width: number, height: number, fill: Rgb): void {
    this.draw(`${colour(fill)} rg ${n(x)} ${n(this.height - y - height)} ${n(width)} ${n(height)} re f`);
  }

  line(x1: number, y1: number, x2: number, y2: number, stroke: Rgb, width = 0.5): void {
    this.draw(`${colour(stroke)} RG ${n(width)} w ${n(x1)} ${n(this.height - y1)} m ${n(x2)} ${n(this.height - y2)} l S`);
  }

  private draw(op: string): void {
    if (this.current < 0) this.addPage();
    this.pages[this.current].push(op);
  }

  /** The finished file. Every byte is ASCII, so string offsets are byte offsets. */
  toBytes(title = ""): Uint8Array {
    if (this.pages.length === 0) this.addPage();
    const objects: string[] = [];
    const pageIds = this.pages.map((_, i) => 5 + i * 2);
    objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
    objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
    objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
    objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
    this.pages.forEach((ops, i) => {
      const stream = ops.join("\n");
      objects[pageIds[i]] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(this.width)} ${n(this.height)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`;
      objects[pageIds[i] + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    });
    const infoId = objects.length;
    objects[infoId] = `<< /Title ${literal(encode(title))} /Producer (CDE Academy) >>`;

    let out = "%PDF-1.4\n";
    const offsets: number[] = [];
    for (let id = 1; id < objects.length; id++) {
      offsets[id] = out.length;
      out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
    }
    const xref = out.length;
    out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
    for (let id = 1; id < objects.length; id++) out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new TextEncoder().encode(out);
  }
}
