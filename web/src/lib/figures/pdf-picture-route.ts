// The shared body of the two routes that draw a PDF's page or a box of it as a PNG
// (`/api/papers/[id]/equation-image` and `/api/papers/[id]/page-image`, PDF garbled text G3). It is the figure
// route's access rules, once, for both:
//
//   * an `upload:` id is answered to its owner only (`ownedUpload`, the capability-cookie / account check),
//     with `private, no-store` on every answer, errors included; a spelling that merely claims to be an upload
//     is never looked up as a public paper;
//   * a public paper's PDF is the one the reading was built from (`getFullText`'s source link), never a URL
//     from the request; its pictures keep the day-long edge cache;
//   * an upload's PDF is handed to the engine as a file (`withUploadPdfSource`), or as the page's own small
//     file when the figure route made one before;
//   * work is bounded by the engine's own ceilings (one page, 4.5 Mpx, byte ceiling, two at a time); the
//     caller bounds the page number and the box before it gets here.
//
// A picture kept for an upload (`keepAs`) goes through the same owner-private kept-cut store the figure route
// uses, under a label no figure caption can spell, and is answered with neither the PDF nor the engine touched.

import { NextResponse } from "next/server";
import { fetchPaperById } from "@/lib/papers/fetch-by-id";
import { getFullText } from "@/lib/papers/full-text";
import { getPdfBytes } from "@/lib/papers/pdf-text";
import { rawItemToPaper } from "@/lib/feed/mapper";
import type { PdfBox, PdfRendered, PdfSource } from "@/lib/figures/pdf-engine";
import {
  bareUploadId,
  claimsUploadId,
  readUploadFigureCut,
  readUploadPageFile,
  withUploadPdfSource,
  writeUploadFigureCut,
} from "@/lib/papers/upload-store";
import { ownedUpload, PRIVATE_UPLOAD_HEADERS } from "@/lib/papers/upload-access";

export const MAX_PICTURE_PAGE = 300;

const CACHE_HEADERS = { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" };
const NO_STORE = { "Cache-Control": "no-store" };
const ENGINE = { "X-Peer-Figure-Engine": "mupdf" };

/** A whole number from 1 to `max` written in plain digits, or null. */
export function wholeNumber(raw: string | null, max: number): number | null {
  if (raw === null || !/^[1-9]\d{0,2}$/.test(raw)) return null;
  const value = Number(raw);
  return value <= max ? value : null;
}

/** Points: no page is wider than this; anything past it is not a box on a page. */
const MAX_COORDINATE = 20_000;
/** A page and a half, as the engine bounds a box. */
const MAX_AREA = 612 * 792 * 1.5;
const NUMBER_RE = /^-?\d{1,6}(?:\.\d{1,3})?$/;

/** `x0,y0,x1,y1` as four plain decimal numbers with x0 < x1 and y0 < y1, or null. */
export function parseBox(raw: string | null): PdfBox | null {
  if (raw === null) return null;
  const parts = raw.split(",");
  if (parts.length !== 4 || !parts.every((part) => NUMBER_RE.test(part))) return null;
  const [x0, y0, x1, y1] = parts.map(Number);
  if (![x0, y0, x1, y1].every((v) => Math.abs(v) <= MAX_COORDINATE)) return null;
  if (!(x1 > x0 && y1 > y0) || (x1 - x0) * (y1 - y0) > MAX_AREA) return null;
  return [x0, y0, x1, y1];
}

export function pictureError(paperId: string, status: number, error: string): NextResponse {
  return NextResponse.json({ error }, { status, headers: claimsUploadId(paperId) ? PRIVATE_UPLOAD_HEADERS : NO_STORE });
}

export interface PdfPictureRequest {
  paperId: string;
  page: number;
  /** What to draw from the PDF source; `pageInSource` is the page's number in that source (1 in a page file). */
  render: (source: PdfSource, pageInSource: number) => Promise<PdfRendered | null>;
  /** Keep the first successful picture of an upload under this label. Omit for a picture not kept. */
  keepAs?: string;
  /** The words of the 404 when the engine read the page and drew nothing. */
  nothingToDraw: string;
}

export async function servePdfPicture(request: PdfPictureRequest): Promise<NextResponse> {
  const { paperId, page } = request;
  const privately = claimsUploadId(paperId);
  const picture = (png: Uint8Array) =>
    new NextResponse(Buffer.from(png), {
      headers: {
        ...(privately ? PRIVATE_UPLOAD_HEADERS : CACHE_HEADERS),
        ...ENGINE,
        "Content-Type": "image/png",
        "Content-Length": String(png.byteLength),
      },
    });
  const engineRan = { ...(privately ? PRIVATE_UPLOAD_HEADERS : NO_STORE), ...ENGINE };
  const fail = (status: number, error: string, headers: Record<string, string> = engineRan) =>
    NextResponse.json({ error }, { status, headers });

  /** The engine's call; a throw is the engine failing to load, which is not "nothing there". */
  const draw = async (source: PdfSource, pageInSource: number): Promise<{ result: PdfRendered | null; failed: boolean }> => {
    try {
      return { result: await request.render(source, pageInSource), failed: false };
    } catch (err) {
      console.warn("[pdf-picture] render failed:", err);
      return { result: null, failed: true };
    }
  };

  let outcome: { result: PdfRendered | null; failed: boolean } | null = null;
  let keepFor: string | null = null;

  if (privately) {
    const refusal = PRIVATE_UPLOAD_HEADERS;
    // Only the canonical `upload:<hash16>` is an upload id, and only its owner is answered.
    const hash16 = bareUploadId(paperId);
    const meta = hash16 ? await ownedUpload(hash16) : null;
    if (!hash16 || !meta) return fail(404, "Upload not found.", refusal);
    if (meta.pageCount && page > meta.pageCount) return fail(404, "No such page", refusal);
    if (request.keepAs) {
      const kept = await readUploadFigureCut(hash16, page, request.keepAs);
      if (kept) return picture(kept.png);
      keepFor = hash16;
    }
    // The page's own file (made by the figure route) is a file of kilobytes. A page file that draws nothing is
    // as good as none: the whole PDF is then asked.
    const pageFile = await readUploadPageFile(hash16, page);
    if (pageFile) {
      const onPage = await draw(pageFile, 1);
      if (onPage.result) outcome = onPage;
      else if (onPage.failed) return fail(502, "Could not read the page");
    }
    if (!outcome) {
      outcome = await withUploadPdfSource(hash16, (source) => draw(source, page));
      if (!outcome) return fail(404, "Upload not found.", refusal);
    }
  } else {
    const raw = await fetchPaperById(paperId).catch(() => undefined);
    if (raw === undefined) return fail(503, "Paper source temporarily unavailable", NO_STORE);
    if (!raw) return fail(404, "Paper not found", NO_STORE);
    const paper = rawItemToPaper(raw);
    const fullText = await getFullText({
      paperId: paper.id,
      url: paper.linkPaper ?? paper.linkArxiv ?? null,
      doi: paper.doi ?? null,
      arxivId: paper.id.startsWith("arxiv:") ? paper.id.slice("arxiv:".length) : raw.metadata.externalIds?.arxivId ?? null,
      openAlexId: paper.id.startsWith("openalex:") ? paper.id.slice("openalex:".length) : raw.metadata.externalIds?.openalexId ?? null,
    });
    const link = fullText.status === "ok" ? fullText.sourceLink : undefined;
    if (!link || link.kind !== "pdf") return fail(404, "No PDF behind this reading", NO_STORE);
    if (fullText.doc?.pageCount && page > fullText.doc.pageCount) return fail(404, "No such page", NO_STORE);
    const pdf = await getPdfBytes(link.url);
    if ("error" in pdf) return fail(502, pdf.error, NO_STORE);
    outcome = await draw(pdf.bytes, page);
  }

  if (outcome.failed) return fail(502, "Could not read the page");
  const found = outcome.result;
  if (!found || found.png.byteLength === 0) return fail(404, request.nothingToDraw);

  if (keepFor && request.keepAs) {
    try {
      await writeUploadFigureCut(keepFor, page, request.keepAs, { png: found.png, width: found.width, height: found.height });
    } catch (err) {
      console.warn("[pdf-picture] could not keep the picture:", err);
    }
  }
  return picture(found.png);
}
