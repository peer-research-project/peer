// GET /api/papers/[id]/equation-image?page=N&box=x0,y0,x1,y1 — the picture of an equation: the box
// (PDF user space, points, origin bottom left — what the reading carries as an equation's `box`) of page N of a
// paper's PDF, its blank margin trimmed. PDF garbled text, G3: an equation's text from a PDF is wrong by
// construction (Greek read as Latin letters, big brackets as control characters), so the reader shows this
// picture and never the text as the equation.
//
// Access, caching and the PDF's source are the figure route's (`lib/figures/pdf-picture-route.ts`): an
// upload's picture is answered to its owner only, `private, no-store`, and its first successful cut is kept
// owner-private; a public paper's picture keeps the edge cache. Work is bounded: a page up to 300, a box of
// finite numbers no larger than a page and a half, one page opened, at most 4.5 megapixels drawn.
// No model, no key. The body is the PNG's bytes.

import { type NextRequest } from "next/server";
import { renderPdfRegion } from "@/lib/figures/pdf-engine";
import { MAX_PICTURE_PAGE, parseBox, pictureError, servePdfPicture, wholeNumber } from "@/lib/figures/pdf-picture-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const paperId = decodeURIComponent(id);
  const page = wholeNumber(req.nextUrl.searchParams.get("page"), MAX_PICTURE_PAGE);
  if (page === null) return pictureError(paperId, 400, "page required");
  const box = parseBox(req.nextUrl.searchParams.get("box"));
  if (box === null) return pictureError(paperId, 400, "box required");

  return servePdfPicture({
    paperId,
    page,
    keepAs: `equation:${box.join(",")}`,
    nothingToDraw: `Nothing to draw in that box on page ${page}.`,
    render: (source, pageInSource) => renderPdfRegion(source, pageInSource, box),
  });
}
