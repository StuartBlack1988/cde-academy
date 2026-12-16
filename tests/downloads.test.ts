import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inflateSync } from "node:zlib";
import { degrees, PDFArray, PDFDocument, type PDFRawStream, PDFRef } from "pdf-lib";
import {
  DOWNLOAD_SOFT_LIMIT,
  looksLikePdf,
  MAX_PDF_BYTES,
  paths,
  reachesSoftLimit,
  refundableDownload,
  slugFor,
  uploadProblem,
  watermarkText,
} from "../lib/download-rules.ts";
import { PdfDocument } from "../lib/pdf.ts";
import { inspectPdf, watermarkPdf } from "../lib/watermark.ts";

/** A small real PDF from the site's own writer: `pages` pages of text. */
function samplePdf(pages = 2): Uint8Array {
  const pdf = new PdfDocument();
  for (let page = 1; page <= pages; page += 1) {
    if (page > 1) pdf.addPage();
    pdf.text(72, 72, `Carb counting guide, page ${page}`, { size: 14 });
  }
  return pdf.toBytes("Carb counting guide");
}

/** Every content stream of every page, decompressed, as text. */
async function pageContents(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    return refs
      .map((ref) => {
        const stream = (ref instanceof PDFRef ? doc.context.lookup(ref) : ref) as PDFRawStream;
        const raw = Buffer.from(stream.getContents());
        try {
          return inflateSync(raw).toString("latin1");
        } catch {
          return raw.toString("latin1");
        }
      })
      .join("\n");
  });
}

/** How pdf-lib writes a standard-font string in a content stream: hex of its WinAnsi bytes. */
const hexOf = (text: string) => Buffer.from(text, "latin1").toString("hex").toUpperCase();

const footer = watermarkText({ name: "Jane Smith", email: "jane@example.com", orderNumber: "ABC123", date: "16 Dec 2026" });

describe("downloads: rules", () => {
  it("recognises a PDF by its first bytes", () => {
    assert.equal(looksLikePdf(samplePdf()), true);
    assert.equal(looksLikePdf(new TextEncoder().encode("<html>not a pdf</html>")), false);
    assert.equal(looksLikePdf(new Uint8Array()), false);
  });

  it("refuses an upload that isn't a usable PDF, saying why", () => {
    const fine = { bytes: 1000, isPdf: true, encrypted: false, pages: 4 };
    assert.equal(uploadProblem(fine), null);
    assert.match(uploadProblem({ ...fine, isPdf: false }) ?? "", /isn't a PDF/);
    assert.match(uploadProblem({ ...fine, bytes: MAX_PDF_BYTES + 1 }) ?? "", /up to 50 MB/);
    assert.match(uploadProblem({ ...fine, encrypted: true, pages: null }) ?? "", /protected/);
    assert.match(uploadProblem({ ...fine, pages: null }) ?? "", /couldn't be read/);
  });

  it("makes a web address from a title", () => {
    assert.equal(slugFor("Carb Counting (2nd ed.)"), "carb-counting-2nd-ed");
    assert.equal(slugFor("  Café — Nutrition: Basics!  "), "cafe-nutrition-basics");
    assert.equal(slugFor("x".repeat(100)).length, 80);
  });

  it("words the watermark with the buyer, the order and the licence", () => {
    assert.equal(
      footer,
      "Licensed to Jane Smith · jane@example.com · Order ABC123 · 16 Dec 2026 · For your own use and your own patients. Not for distribution.",
    );
  });

  it("keeps each kind of file in its own place", () => {
    const version = "0b8f3f5e-4a43-4f7e-9f55-0d7e8f1c2a11";
    assert.equal(paths.original("p1", version), `originals/p1/${version}.pdf`);
    assert.equal(paths.isOriginalOf("p1", paths.original("p1", version)), true);
    assert.equal(paths.isOriginalOf("p1", paths.original("p2", version)), false, "Another download's file");
    assert.equal(paths.isOriginalOf("p1", `originals/p1/../../licensed/u/e.pdf`), false);
    assert.equal(paths.licensed("u1", "e1"), "licensed/u1/e1.pdf");
    assert.equal(paths.clearPreview("p1", 2), "previews/p1/2.jpg");
    assert.equal(paths.blurredPreview("p1", 2), "p1/2.jpg");
  });

  it("lets a download be refunded only until it's first downloaded", () => {
    assert.equal(refundableDownload({ first_downloaded_at: null, revoked_at: null }), true);
    assert.equal(refundableDownload({ first_downloaded_at: "2026-12-16T10:00:00Z", revoked_at: null }), false);
    assert.equal(refundableDownload({ first_downloaded_at: null, revoked_at: "2026-12-16T10:00:00Z" }), false);
  });

  it("tells the admins once, at the soft limit", () => {
    assert.equal(reachesSoftLimit(DOWNLOAD_SOFT_LIMIT - 1, false), false);
    assert.equal(reachesSoftLimit(DOWNLOAD_SOFT_LIMIT, false), true);
    assert.equal(reachesSoftLimit(DOWNLOAD_SOFT_LIMIT + 5, true), false);
  });
});

describe("downloads: reading and watermarking PDFs", () => {
  it("counts an upload's pages", async () => {
    assert.deepEqual(await inspectPdf(samplePdf(3)), { pages: 3, encrypted: false });
  });

  it("can't read a file that isn't a PDF", async () => {
    assert.deepEqual(await inspectPdf(new TextEncoder().encode("%PDF-1.4 but nothing else")), { pages: null, encrypted: false });
  });

  it("reports a protected PDF, which can't be stamped", async () => {
    const protectedPdf = Buffer.from(samplePdf()).toString("latin1").replace("trailer\n<< ", "trailer\n<< /Encrypt << /Filter /Standard >> ");
    assert.deepEqual(await inspectPdf(Buffer.from(protectedPdf, "latin1")), { pages: null, encrypted: true });
  });

  it("stamps the footer on every page and keeps it in the metadata", async () => {
    const stamped = await watermarkPdf(samplePdf(3), footer, ["Order ABC123"]);
    assert.deepEqual(await inspectPdf(stamped), { pages: 3, encrypted: false }, "Same pages, still readable");
    const pages = await pageContents(stamped);
    for (const [index, content] of pages.entries()) {
      assert.ok(content.includes(hexOf("Licensed to Jane Smith")), `Footer on page ${index + 1}`);
      assert.ok(content.includes("Carb counting guide"), `Page ${index + 1} keeps its own content`);
    }
    const doc = await PDFDocument.load(stamped);
    assert.equal(doc.getSubject(), footer);
    assert.equal(doc.getKeywords(), "Order ABC123");
    assert.equal(doc.getTitle(), "Carb counting guide", "The document's own title is kept");
  });

  it("follows a page's rotation, so the footer is along the bottom as it's shown", async () => {
    const source = await PDFDocument.load(samplePdf(1));
    source.getPage(0).setRotation(degrees(90));
    const { width } = source.getPage(0).getCropBox();
    const stamped = await watermarkPdf(await source.save(), footer);
    const [content] = await pageContents(stamped);
    // The text matrix is [cos sin -sin cos x y]: turned 90°, along the page's right edge, which
    // is the bottom as the page is shown. (cos 90° comes out as a tiny float, not 0.)
    const matrix = content.match(/(\S+) (\S+) (\S+) (\S+) ([\d.]+) ([\d.]+) Tm\n<4C6963/);
    assert.ok(matrix, "The footer has its own text matrix");
    assert.deepEqual(matrix.slice(1, 5).map((value) => Math.round(Number(value))), [0, 1, -1, 0]);
    assert.equal(Number(matrix[5]), width - 10);
  });

  it("replaces characters the standard font can't draw", async () => {
    const stamped = await watermarkPdf(samplePdf(1), "Licensed to Łukasz Ñúñez 李");
    assert.equal((await PDFDocument.load(stamped)).getSubject(), "Licensed to Lukasz Ñúñez ?");
  });
});
