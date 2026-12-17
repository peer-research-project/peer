// GET /api/papers/[id]/page-image?page=N — page N of a paper's PDF, whole, as it was printed, drawn as a PNG
// (PDF garbled text, E1: the "Original pages" view). A scan's text is an OCR guess and a math font's text is
// wrong; the page itself is faithful, so the reader can show it.
//
// Access, the PDF's source and caching are the equation route's and the figure route's
// (`lib/figures/pdf-picture-route.ts`): an upload's page is answered to its owner only, `private, no-store`
// on every answer; a public paper's page keeps the edge cache. Work is bounded: a page from 1 to 300, one page
// opened, drawn at 1.5 pixels per point (918 x 1188 for US Letter) and never over 4.5 megapixels.
// Nothing is kept: a page is cheap to draw, and a kept page of a scan would be a copy of the paper.
// No model, no key. The body is the PNG's bytes.

import { type NextRequest } from "next/server";
import { renderPdfPage } from "@/lib/figures/pdf-engine";
import { claimsUploadId } from "@/lib/papers/upload-id";
import { MAX_PICTURE_PAGE, pictureError, servePdfPicture, wholeNumber } from "@/lib/figures/pdf-picture-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const paperId = decodeURIComponent(id);
  const page = wholeNumber(req.nextUrl.searchParams.get("page"), MAX_PICTURE_PAGE);
  if (page === null) return pictureError(paperId, 400, "page required");
  // Ruling 14: a whole page of a public paper, edge-cached, would be a re-hosted copy of someone else's PDF. Original
  // pages are the owner's own uploads only; a public id is refused before any lookup, fetch or engine run.
  if (!claimsUploadId(paperId)) return pictureError(paperId, 404, "Original pages are offered for your own uploaded PDFs.");
  return servePdfPicture({
    paperId,
    page,
    nothingToDraw: `No page ${page} to draw.`,
    render: (source, pageInSource) => renderPdfPage(source, pageInSource),
  });
}
