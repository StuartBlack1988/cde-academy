"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useConfirm } from "./confirm-dialog";
import { Modal } from "./modal";
import { Badge, FormStatus, TableWrap } from "./ui";
import { slugify } from "./admin-courses";
import type { AdminDownload, AdminDownloadCategory } from "@/lib/commerce/downloads";
import { rands } from "@/lib/format";
import { readJson } from "@/lib/read-json";

export type ProductsView = "courses" | "downloads";

/** The Products tab's views. */
export function ProductsNav({ view }: { view: ProductsView }) {
  const items: [ProductsView, string][] = [
    ["courses", "Courses"],
    ["downloads", "Downloads"],
  ];
  return (
    <nav aria-label="Product views">
      <ul className="inline-flex rounded-full border border-line bg-white p-0.5">
        {items.map(([key, label]) => (
          <li key={key}>
            <Link
              href={`/admin?tab=products&view=${key}`}
              aria-current={view === key ? "page" : undefined}
              className={`block rounded-full px-4 py-1.5 text-sm font-semibold no-underline ${view === key ? "bg-navy text-white" : "text-navy hover:bg-mist"}`}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const ENDPOINT = "/api/admin/downloads";

/** One step of a multi-step action: the reply, or an Error whose message is shown. */
async function call<T extends object>(body: Record<string, unknown>): Promise<T> {
  let response: Response;
  try {
    response = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Couldn't reach the site. Check your connection and try again.");
  }
  const json = await readJson<T & { error?: string }>(response);
  if (!response.ok) throw new Error(json.error ?? "That didn't work. Try again.");
  return json;
}

/** Sends a file to a signed Storage upload address, reporting progress (0–1). */
function put(url: string, file: Blob, contentType: string, onProgress?: (share: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", contentType);
    request.setRequestHeader("x-upsert", "true");
    request.upload.onprogress = (event) => event.lengthComputable && onProgress?.(event.loaded / event.total);
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error("The upload was refused. Try again.")));
    request.onerror = () => reject(new Error("The upload stopped. Check your connection and try again."));
    request.send(file);
  });
}

const toBlob = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't make the preview image."))), "image/jpeg", quality));

/** Width of a clear preview, and of the blurred one, in pixels. */
const CLEAR_WIDTH = 900;
const BLURRED_WIDTH = 360;
/** The blurred preview is drawn from a copy this wide, so no text survives, whatever the browser's support for blur. */
const BLUR_SOURCE_WIDTH = 44;

/**
 * Renders the first `count` pages of a PDF in this browser (pdf.js): a clear image of each, for
 * owners, and a blurred one the public sees. The blurred one is made from a tiny copy of the page,
 * then blurred, so nothing readable leaves the admin's browser for the public bucket.
 */
async function renderPreviews(pdf: ArrayBuffer, count: number): Promise<{ clear: Blob[]; blurred: Blob[] }> {
  const pdfjs = await import("pdfjs-dist");
  const worker = new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
  pdfjs.GlobalWorkerOptions.workerPort = worker;
  const loading = pdfjs.getDocument({ data: new Uint8Array(pdf) });
  const doc = await loading.promise;
  try {
    const clear: Blob[] = [];
    const blurred: Blob[] = [];
    for (let number = 1; number <= Math.min(count, doc.numPages); number += 1) {
      const page = await doc.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: CLEAR_WIDTH / base.width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      clear.push(await toBlob(canvas, 0.82));

      const tiny = document.createElement("canvas");
      tiny.width = BLUR_SOURCE_WIDTH;
      tiny.height = Math.max(1, Math.round((canvas.height * BLUR_SOURCE_WIDTH) / canvas.width));
      tiny.getContext("2d")!.drawImage(canvas, 0, 0, tiny.width, tiny.height);
      const soft = document.createElement("canvas");
      soft.width = BLURRED_WIDTH;
      soft.height = Math.round((canvas.height * BLURRED_WIDTH) / canvas.width);
      const softContext = soft.getContext("2d")!;
      softContext.imageSmoothingEnabled = true;
      softContext.imageSmoothingQuality = "high";
      softContext.filter = "blur(8px)";
      softContext.drawImage(tiny, 0, 0, soft.width, soft.height);
      blurred.push(await toBlob(soft, 0.7));
      page.cleanup();
    }
    return { clear, blurred };
  } finally {
    await loading.destroy();
    worker.terminate();
  }
}

/** A chosen cover image, as a JPEG at most 1200 pixels wide. */
async function coverJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("That image couldn't be read. Use a JPEG, PNG or WebP.");
  });
  const scale = Math.min(1, 1200 / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return toBlob(canvas, 0.85);
}

function fileSizeText(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function DownloadsPanel({ downloads, categories }: { downloads: AdminDownload[]; categories: AdminDownloadCategory[] }) {
  // null: closed; "new": adding; otherwise the id being edited.
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [status, setStatus] = useState("");
  const opener = useRef<HTMLElement | null>(null);

  function remember() {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setStatus("");
  }
  function restoreFocus() {
    const target = opener.current;
    requestAnimationFrame(() => target?.isConnected && target.focus());
  }

  const groups = [
    ...categories.map((category) => ({ key: category.id, name: category.name, items: downloads.filter((download) => download.categoryId === category.id) })),
    { key: "none", name: "No category", items: downloads.filter((download) => !download.categoryId || !categories.some((category) => category.id === download.categoryId)) },
  ].filter((group) => group.items.length > 0);

  return (
    <section className="card grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-navy">Downloads</h2>
          <p className="text-sm text-ink/75">PDFs sold on the Resources pages. Each buyer gets their own copy, watermarked with their name.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="secondary" onClick={() => { remember(); setCategoriesOpen(true); }}>
            Categories
          </button>
          <button type="button" onClick={() => { remember(); setEditing("new"); }}>
            Add download
          </button>
        </div>
      </div>
      <div aria-live="polite" className="empty:hidden">
        {status ? <p className="font-medium text-emerald-800" role="status">{status}</p> : null}
      </div>
      {downloads.length === 0 ? (
        <p>No downloads yet. Add the first one, then upload its PDF.</p>
      ) : (
        <TableWrap label="Downloads">
          <table>
            <thead>
              <tr>
                <th>Download</th>
                <th>Status</th>
                <th className="num">Price</th>
                <th className="num">Pages</th>
                <th className="num">Sold</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group.key}>
                <tr>
                  <th colSpan={6} scope="colgroup" className="bg-mist/60 text-left text-sm font-semibold text-navy">
                    {group.name}
                  </th>
                </tr>
                {group.items.map((download) => (
                  <tr key={download.id}>
                    <td>
                      <div className="font-semibold text-navy">{download.title}</div>
                      <div className="font-mono text-xs text-ink/70">/resources/{download.slug}</div>
                    </td>
                    <td>
                      {!download.file ? (
                        <Badge tone="warning">No PDF</Badge>
                      ) : download.active ? (
                        <Badge tone="success">On sale</Badge>
                      ) : (
                        <Badge tone="neutral">Off sale</Badge>
                      )}
                      {download.file && download.previewCount === 0 ? (
                        <span className="ml-1">
                          <Badge tone="warning">No previews</Badge>
                        </span>
                      ) : null}
                    </td>
                    <td className="num">{download.priceCents === null ? "—" : rands(download.priceCents)}</td>
                    <td className="num">{download.file ? download.file.pages : "—"}</td>
                    <td className="num">{download.sales}</td>
                    <td className="text-right">
                      <button
                        type="button"
                        className="secondary px-4 py-1.5 text-sm"
                        aria-label={`Edit ${download.title}`}
                        onClick={() => { remember(); setEditing(download.id); }}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </TableWrap>
      )}
      {editing ? (
        <DownloadDialog
          key={editing}
          startId={editing === "new" ? null : editing}
          downloads={downloads}
          categories={categories}
          onClose={(message) => {
            setEditing(null);
            if (message) setStatus(message);
            restoreFocus();
          }}
        />
      ) : null}
      {categoriesOpen ? (
        <CategoriesDialog
          categories={categories}
          onClose={() => {
            setCategoriesOpen(false);
            restoreFocus();
          }}
        />
      ) : null}
    </section>
  );
}

type Draft = {
  title: string;
  slug: string;
  categoryId: string;
  summary: string;
  description: string;
  price: string;
  sort: string;
  active: boolean;
};

function toDraft(download: AdminDownload | undefined, categories: AdminDownloadCategory[]): Draft {
  return {
    title: download?.title ?? "",
    slug: download?.slug ?? "",
    categoryId: download?.categoryId ?? categories[0]?.id ?? "",
    summary: download?.summary ?? "",
    description: download?.description ?? "",
    price: download?.priceCents === null || download?.priceCents === undefined ? "" : (download.priceCents / 100).toFixed(2),
    sort: String(download?.sort ?? 0),
    active: download?.active ?? false,
  };
}

type Errors = Partial<Record<keyof Draft, string>>;

function validate(draft: Draft): { errors: Errors; download?: Record<string, unknown> } {
  const errors: Errors = {};
  if (!draft.title.trim()) errors.title = "Add a title";
  const slug = draft.slug.trim();
  if (!slug) errors.slug = "Add a web address";
  else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) errors.slug = "Use lowercase letters, numbers and single hyphens only";
  let priceCents: number | null = null;
  const price = draft.price.trim().replace(/\s|,/g, "").replace(/^R/i, "");
  if (price) {
    if (!/^\d+(\.\d{1,2})?$/.test(price)) errors.price = "Enter the price in rands, like 250 or 249.99";
    else priceCents = Math.round(Number(price) * 100);
  } else if (draft.active) errors.price = "Set a price before putting this on sale";
  const sort = Number(draft.sort.trim());
  if (!/^\d+$/.test(draft.sort.trim()) || sort > 10_000) errors.sort = "A whole number from 0 to 10000";
  const download = {
    title: draft.title.trim(),
    slug,
    categoryId: draft.categoryId || null,
    summary: draft.summary.trim(),
    description: draft.description.trim(),
    priceCents,
    active: draft.active,
    sort: Number.isFinite(sort) ? sort : 0,
  };
  return Object.keys(errors).length ? { errors } : { errors, download };
}

function DownloadDialog({
  startId,
  downloads,
  categories,
  onClose,
}: {
  startId: string | null;
  downloads: AdminDownload[];
  categories: AdminDownloadCategory[];
  onClose: (message?: string) => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  // Set once a new download is saved, so its PDF can be uploaded without closing the dialog.
  const [id, setId] = useState(startId);
  const current = downloads.find((download) => download.id === id);
  const [saved, setSaved] = useState<Draft>(() => toDraft(current, categories));
  const [draft, setDraft] = useState<Draft>(saved);
  const [slugTouched, setSlugTouched] = useState(Boolean(startId));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const pdfInput = useRef<HTMLInputElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);
  const working = busy || refreshing;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  async function requestClose() {
    if (working) return;
    if (dirty && !(await confirm({ title: "Discard your changes?", body: "Your changes to this download are not saved.", confirmLabel: "Discard changes", cancelLabel: "Keep editing", destructive: true }))) return;
    onClose();
  }

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((now) => {
      const next = { ...now, [key]: value };
      if (key === "title" && !slugTouched) next.slug = slugify(String(value));
      return next;
    });
    if (errors[key]) setErrors((now) => ({ ...now, [key]: undefined }));
  }

  /** Runs one multi-step action with the dialog busy, showing its message or error. */
  async function run(action: () => Promise<string>) {
    if (working) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const done = await action();
      setMessage(done);
      startRefresh(() => router.refresh());
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validate(draft);
    setErrors(result.errors);
    if (!result.download) {
      const first = Object.keys(result.errors)[0];
      if (first) document.getElementById(`download-${first}`)?.focus();
      return;
    }
    await run(async () => {
      if (id) {
        await call({ action: "save", id, download: result.download });
      } else {
        const reply = await call<{ id: string }>({ action: "create", download: result.download });
        setId(reply.id);
        setSlugTouched(true);
      }
      setSaved(draft);
      return id ? "Saved." : "Added. Now upload its PDF.";
    });
  }

  async function makePreviews(downloadId: string, pdf: ArrayBuffer, pages: number) {
    setProgress("Making the previews…");
    const images = await renderPreviews(pdf, pages);
    const targets = await call<{ clear: string[]; blurred: string[] }>({ action: "previews-start", id: downloadId });
    await Promise.all([
      ...targets.clear.map((url, index) => put(url, images.clear[index], "image/jpeg")),
      ...targets.blurred.map((url, index) => put(url, images.blurred[index], "image/jpeg")),
    ]);
    await call({ action: "previews-finish", id: downloadId });
  }

  function uploadPdf(file: File) {
    if (!id) return;
    void run(async () => {
      if (file.type && file.type !== "application/pdf") throw new Error("Choose a PDF file.");
      setProgress("Uploading… 0%");
      const target = await call<{ signedUrl: string; path: string }>({ action: "upload-start", id });
      await put(target.signedUrl, file, "application/pdf", (share) => setProgress(`Uploading… ${Math.round(share * 100)}%`));
      setProgress("Checking the PDF…");
      const { pages } = await call<{ pages: number }>({ action: "upload-finish", id, path: target.path });
      await makePreviews(id, await file.arrayBuffer(), pages);
      return `PDF uploaded: ${pages} ${pages === 1 ? "page" : "pages"}, previews made.`;
    });
  }

  function remakePreviews() {
    if (!id || !current?.file) return;
    const pages = current.file.pages;
    void run(async () => {
      setProgress("Fetching the PDF…");
      const { url } = await call<{ url: string }>({ action: "original-link", id });
      const response = await fetch(url).catch(() => null);
      if (!response?.ok) throw new Error("Couldn't fetch the PDF. Try again.");
      await makePreviews(id, await response.arrayBuffer(), pages);
      return "Previews made again.";
    });
  }

  function uploadCover(file: File) {
    if (!id) return;
    void run(async () => {
      setProgress("Uploading the cover…");
      const jpeg = await coverJpeg(file);
      const { signedUrl } = await call<{ signedUrl: string }>({ action: "cover-start", id });
      await put(signedUrl, jpeg, "image/jpeg");
      await call({ action: "cover-finish", id });
      return "Cover saved.";
    });
  }

  async function removeCover() {
    if (!id) return;
    if (!(await confirm({ title: "Remove the cover?", body: "The first page's blurred preview is shown instead.", confirmLabel: "Remove cover", destructive: true }))) return;
    void run(async () => {
      await call({ action: "cover-remove", id });
      return "Cover removed.";
    });
  }

  const field = (key: keyof Draft) => ({
    id: `download-${key}`,
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `download-${key}-error` : undefined,
  });
  const fieldError = (key: keyof Draft) => (errors[key] ? <p id={`download-${key}-error`} className="field-error mt-1 text-sm">{errors[key]}</p> : null);

  return (
    <Modal
      dialog={dialog}
      size="xl"
      labelledBy="download-dialog-title"
      scroll={false}
      onRequestClose={requestClose}
      onClose={() => {
        if (!dialog.current?.open) onClose();
      }}
    >
      <form onSubmit={save} noValidate className="flex max-h-[calc(100dvh-2rem)] flex-col" aria-busy={working}>
        <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div>
            <h2 id="download-dialog-title" className="text-xl font-semibold text-navy">
              {id ? "Edit download" : "Add a download"}
            </h2>
            {current ? <p className="text-sm text-ink/75">{current.title}</p> : null}
          </div>
          <button type="button" className="secondary px-3 py-1 text-sm" onClick={requestClose} aria-label="Close">
            Close
          </button>
        </header>

        <div className="grid gap-6 overflow-y-auto px-6 py-5">
          <fieldset className="grid gap-4">
            <legend className="mb-2 text-sm font-semibold uppercase tracking-wide text-navy/80">Details</legend>
            <div>
              <label htmlFor="download-title">Title</label>
              <input {...field("title")} value={draft.title} onChange={(e) => set("title", e.target.value)} autoComplete="off" />
              {fieldError("title")}
            </div>
            <div>
              <label htmlFor="download-slug">Web address</label>
              <div className="flex items-center gap-1">
                <span className="font-mono text-sm text-ink/70">/resources/</span>
                <input
                  {...field("slug")}
                  className="font-mono"
                  value={draft.slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    set("slug", e.target.value.toLowerCase());
                  }}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              {fieldError("slug")}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="download-categoryId">Category</label>
                <select {...field("categoryId")} value={draft.categoryId} onChange={(e) => set("categoryId", e.target.value)}>
                  <option value="">No category</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="download-price">Price</label>
                <div className="flex items-center gap-1">
                  <span aria-hidden="true" className="text-ink/70">R</span>
                  <input {...field("price")} inputMode="decimal" value={draft.price} onChange={(e) => set("price", e.target.value)} />
                </div>
                {fieldError("price")}
              </div>
              <div>
                <label htmlFor="download-sort">Order in its category</label>
                <input {...field("sort")} inputMode="numeric" value={draft.sort} onChange={(e) => set("sort", e.target.value)} />
                {fieldError("sort")}
              </div>
            </div>
            <div>
              <label htmlFor="download-summary">Summary</label>
              <textarea {...field("summary")} rows={2} value={draft.summary} onChange={(e) => set("summary", e.target.value)} />
              <p className="mt-1 text-sm text-ink/70">One or two sentences, shown in the list and at the top of its page.</p>
            </div>
            <div>
              <label htmlFor="download-description">Description</label>
              <textarea {...field("description")} rows={5} value={draft.description} onChange={(e) => set("description", e.target.value)} />
            </div>
            <label className="flex items-center gap-3 font-semibold" htmlFor="download-active">
              <input id="download-active" type="checkbox" className="h-5 w-5" checked={draft.active} disabled={!current?.file} onChange={(e) => set("active", e.target.checked)} />
              On sale
            </label>
            {!current?.file ? <p className="-mt-2 text-sm text-ink/70">Upload its PDF before putting it on sale.</p> : null}
            <div className="flex justify-end">
              <button type="submit" disabled={working}>
                {id ? "Save details" : "Add download"}
              </button>
            </div>
          </fieldset>

          <fieldset className="grid gap-4" disabled={!id || working}>
            <legend className="mb-2 text-sm font-semibold uppercase tracking-wide text-navy/80">The PDF and its previews</legend>
            {!id ? <p className="text-sm text-ink/70">Add the download first, then upload its PDF here.</p> : null}
            {current?.file ? (
              <p>
                {current.file.pages} {current.file.pages === 1 ? "page" : "pages"}, {fileSizeText(current.file.bytes)}. A new PDF is used for buyers from now on; people who
                bought it keep their copy.
              </p>
            ) : id ? (
              <p>No PDF yet.</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <input
                ref={pdfInput}
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) uploadPdf(file);
                }}
              />
              <button type="button" className="secondary" onClick={() => pdfInput.current?.click()}>
                {current?.file ? "Replace the PDF" : "Upload the PDF"}
              </button>
              {current?.file ? (
                <button type="button" className="secondary" onClick={remakePreviews}>
                  Make the previews again
                </button>
              ) : null}
            </div>
            <p className="text-sm text-ink/70">Up to 50 MB, without a password or limits on printing or copying.</p>
            {current && current.previews.length ? (
              <div className="grid gap-2">
                <p className="text-sm text-ink/75">The first {current.previews.length === 1 ? "page" : `${current.previews.length} pages`}: clear for buyers, blurred for everyone else.</p>
                {/* Small images straight from Storage (signed or public), not files to optimise. */}
                {/* eslint-disable @next/next/no-img-element */}
                <ul className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                  {current.previews.flatMap((preview, index) => [
                    <li key={`clear-${index}`} className="grid gap-1 text-center text-xs text-ink/70">
                      {preview.clear ? <img src={preview.clear} alt={`Page ${index + 1}, clear`} className="rounded border border-line" /> : <span>Page {index + 1}</span>}
                      Page {index + 1}
                    </li>,
                    <li key={`blurred-${index}`} className="grid gap-1 text-center text-xs text-ink/70">
                      <img src={preview.blurred} alt={`Page ${index + 1}, blurred`} className="rounded border border-line" />
                      Blurred
                    </li>,
                  ])}
                </ul>
                {/* eslint-enable @next/next/no-img-element */}
              </div>
            ) : null}

            <div className="grid gap-2 border-t border-line pt-4">
              <p className="font-semibold text-navy">Cover image (optional)</p>
              <div className="flex flex-wrap items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- the cover, straight from Storage */}
                {current?.cover ? <img src={current.cover} alt="The cover" className="h-24 rounded border border-line" /> : <p className="text-sm text-ink/70">None: the first page&apos;s blurred preview is shown.</p>}
                <input
                  ref={coverInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) uploadCover(file);
                  }}
                />
                <button type="button" className="secondary" onClick={() => coverInput.current?.click()}>
                  {current?.cover ? "Replace the cover" : "Add a cover"}
                </button>
                {current?.cover ? (
                  <button type="button" className="secondary" onClick={removeCover}>
                    Remove the cover
                  </button>
                ) : null}
              </div>
            </div>
          </fieldset>
        </div>

        <footer className="grid gap-2 border-t border-line px-6 py-4">
          <div aria-live="polite" className="empty:hidden">
            {progress ? <p role="status">{progress}</p> : null}
          </div>
          <FormStatus error={error} message={message} />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="secondary" onClick={requestClose} disabled={working}>
              Done
            </button>
          </div>
        </footer>
      </form>
      {confirmDialog}
    </Modal>
  );
}

function CategoriesDialog({ categories, onClose }: { categories: AdminDownloadCategory[]; onClose: () => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const fromList = (list: AdminDownloadCategory[]) => list.map((category) => ({ id: category.id as string | undefined, name: category.name, sort: String(category.sort), downloads: category.downloads }));
  const [rows, setRows] = useState(() => fromList(categories));
  // After a save the page refreshes with the stored categories: show those (a new one gets its id).
  const [shown, setShown] = useState(categories);
  if (categories !== shown) {
    setShown(categories);
    setRows(fromList(categories));
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [refreshing, startRefresh] = useTransition();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  async function saveRow(index: number) {
    const row = rows[index];
    const sort = Number(row.sort.trim());
    if (!/^\d+$/.test(row.sort.trim())) {
      setError("The order is a whole number, like 0, 1 or 2.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await call({ action: "category", id: row.id, name: row.name, sort });
      setMessage(row.id ? `Saved “${row.name.trim()}”.` : `Added “${row.name.trim()}”.`);
      startRefresh(() => router.refresh());
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal dialog={dialog} title="Download categories" subtitle="The Resources page shows them in this order." size="lg" onRequestClose={() => !busy && onClose()} onClose={() => !dialog.current?.open && onClose()}>
      <div className="grid gap-3" aria-busy={busy || refreshing}>
        <ul className="grid gap-2">
          {rows.map((row, index) => (
            <li key={row.id ?? `new-${index}`} className="flex flex-wrap items-end gap-2">
              <div className="min-w-48 flex-1">
                <label htmlFor={`category-name-${index}`} className="text-sm">
                  Name{row.downloads ? ` (${row.downloads} ${row.downloads === 1 ? "download" : "downloads"})` : ""}
                </label>
                <input id={`category-name-${index}`} value={row.name} onChange={(e) => setRows((now) => now.map((each, i) => (i === index ? { ...each, name: e.target.value } : each)))} />
              </div>
              <div className="w-24">
                <label htmlFor={`category-sort-${index}`} className="text-sm">
                  Order
                </label>
                <input id={`category-sort-${index}`} inputMode="numeric" value={row.sort} onChange={(e) => setRows((now) => now.map((each, i) => (i === index ? { ...each, sort: e.target.value } : each)))} />
              </div>
              <button type="button" className="secondary" disabled={busy} onClick={() => saveRow(index)}>
                {row.id ? "Save" : "Add"}
              </button>
            </li>
          ))}
        </ul>
        {rows.every((row) => row.id) ? (
          <div>
            <button
              type="button"
              className="secondary"
              onClick={() => setRows((now) => [...now, { id: undefined, name: "", sort: String(Math.max(0, ...now.map((each) => Number(each.sort) || 0)) + 1), downloads: 0 }])}
            >
              New category
            </button>
          </div>
        ) : null}
        <FormStatus error={error} message={message} />
      </div>
    </Modal>
  );
}
