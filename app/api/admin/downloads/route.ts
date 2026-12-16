import { NextResponse } from "next/server";
import { z } from "zod";
import {
  assertRole,
  createDownload,
  finishCover,
  finishPreviews,
  finishUpload,
  originalLink,
  removeCover,
  saveDownload,
  saveDownloadCategory,
  startCover,
  startPreviews,
  startUpload,
} from "@/lib/commerce";
import { jsonError, viewer } from "@/lib/http";

// Admin only: the Products tab's Downloads editor. Files go to Storage directly from the browser;
// these actions hand out the upload addresses and check what arrived.
export const maxDuration = 60;

const id = z.string().uuid();
const details = z.object({
  title: z.string().trim().min(1, "Add a title.").max(200),
  slug: z
    .string()
    .trim()
    .min(1, "Add a web address.")
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single hyphens in the web address."),
  categoryId: id.nullable(),
  summary: z.string().trim().max(500),
  description: z.string().trim().max(10_000),
  priceCents: z.number().int().min(0).max(10_000_000).nullable(),
  active: z.boolean(),
  sort: z.number().int().min(0).max(10_000),
});

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), download: details }),
  z.object({ action: z.literal("save"), id, download: details }),
  z.object({ action: z.literal("upload-start"), id }),
  z.object({ action: z.literal("upload-finish"), id, path: z.string().max(200) }),
  z.object({ action: z.literal("original-link"), id }),
  z.object({ action: z.literal("previews-start"), id }),
  z.object({ action: z.literal("previews-finish"), id }),
  z.object({ action: z.literal("cover-start"), id }),
  z.object({ action: z.literal("cover-finish"), id }),
  z.object({ action: z.literal("cover-remove"), id }),
  z.object({ action: z.literal("category"), id: id.optional(), name: z.string().max(80), sort: z.number().int().min(0).max(10_000) }),
]);

export async function POST(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "admin");
    const body = bodySchema.parse(await request.json());
    switch (body.action) {
      case "create":
        return NextResponse.json({ ok: true, id: await createDownload(user, body.download) });
      case "save":
        await saveDownload(user, body.id, body.download);
        return NextResponse.json({ ok: true });
      case "upload-start":
        return NextResponse.json({ ok: true, ...(await startUpload(user, body.id)) });
      case "upload-finish":
        return NextResponse.json({ ok: true, pages: await finishUpload(user, body.id, body.path) });
      case "original-link":
        return NextResponse.json({ ok: true, url: await originalLink(user, body.id) });
      case "previews-start":
        return NextResponse.json({ ok: true, ...(await startPreviews(user, body.id)) });
      case "previews-finish":
        await finishPreviews(user, body.id);
        return NextResponse.json({ ok: true });
      case "cover-start":
        return NextResponse.json({ ok: true, signedUrl: await startCover(user, body.id) });
      case "cover-finish":
        await finishCover(user, body.id);
        return NextResponse.json({ ok: true });
      case "cover-remove":
        await removeCover(user, body.id);
        return NextResponse.json({ ok: true });
      case "category":
        await saveDownloadCategory(user, { id: body.id, name: body.name, sort: body.sort });
        return NextResponse.json({ ok: true });
    }
  } catch (error) {
    return jsonError(error);
  }
}
