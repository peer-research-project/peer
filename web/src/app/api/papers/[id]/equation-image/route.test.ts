// PDF garbled text, G3 item 2 — GET /api/papers/[id]/equation-image?page=N&box=x0,y0,x1,y1 answers the picture of
// an equation cut from the page of a paper's PDF: for a public paper, and for an upload to its owner only. The
// real chain runs in-process (as figure-image/route.test.ts does): the upload store on a temp directory, the
// real owner check with only the cookie jar stubbed, the real engine on an invented PDF. Only the public
// paper's lookup, full text and download are stubbed — those are the network.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { figurePdf, pngInfo } from "@/lib/figures/figure-pdf.test-helper";

const uploadDir = await vi.hoisted(async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "peer-equation-image-test-"));
  process.env.PEER_PRIVATE_UPLOAD_DIR = dir;
  return dir;
});

const mocks = vi.hoisted(() => ({
  token: { value: undefined as string | undefined },
  fetchPaperById: vi.fn(),
  getFullText: vi.fn(),
  getPdfBytes: vi.fn(),
  renderPdfRegion: vi.fn(),
  withUploadPdfSource: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "peer-private-uploads" && mocks.token.value ? { name, value: mocks.token.value } : undefined),
    set: (name: string, value: string) => {
      if (name === "peer-private-uploads") mocks.token.value = value;
    },
  }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/papers/fetch-by-id", () => ({ fetchPaperById: mocks.fetchPaperById }));
vi.mock("@/lib/papers/full-text", () => ({ getFullText: mocks.getFullText }));
vi.mock("@/lib/papers/pdf-text", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/papers/pdf-text")>()),
  getPdfBytes: mocks.getPdfBytes,
}));
vi.mock("@/lib/figures/pdf-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/figures/pdf-engine")>();
  mocks.renderPdfRegion.mockImplementation(actual.renderPdfRegion);
  return { ...actual, renderPdfRegion: mocks.renderPdfRegion };
});
vi.mock("@/lib/papers/upload-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/papers/upload-store")>();
  mocks.withUploadPdfSource.mockImplementation(actual.withUploadPdfSource);
  return { ...actual, withUploadPdfSource: mocks.withUploadPdfSource };
});

import { GET } from "./route";
import { sha16, writeUploadMeta, writeUploadPdfIfAbsent, type UploadMeta } from "@/lib/papers/upload-store";
import { uploadOwner } from "@/lib/papers/upload-access";

afterAll(async () => {
  delete process.env.PEER_PRIVATE_UPLOAD_DIR;
  await rm(uploadDir, { recursive: true, force: true });
});

// Page 1: a 100 x 50 pt black mark whose top is 200 pt from the page top, so 542..592 up from the bottom.
const PDF = figurePdf([{ shapes: [{ kind: "rect", x: 100, top: 200, w: 100, h: 50, fill: [0, 0, 0] }] }, {}]);
const BOX = "90,532,210,602";
const BLANK_BOX = "300,100,400,150";

const PUBLIC_ID = "arxiv:2610.00002";
const PUBLIC_CACHE = "public, s-maxage=86400, stale-while-revalidate=604800";
const PRIVATE_CACHE = "private, no-store";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const HASH = sha16(PDF);
const UPLOAD_ID = `upload:${HASH}`;

function call(id: string, search: string): Promise<Response> {
  const encoded = encodeURIComponent(id);
  return GET(new NextRequest(`http://localhost/api/papers/${encoded}/equation-image${search}`), {
    params: Promise.resolve({ id: encoded }),
  });
}

function publicPaper(): void {
  mocks.fetchPaperById.mockResolvedValue({
    id: PUBLIC_ID, source: "arxiv", title: "A paper with equations", authors: ["A. Researcher"], abstract: "Invented.",
    url: "https://arxiv.org/abs/2610.00002", publishedAt: "2026-10-01", venue: "arXiv", metadata: {},
  });
  mocks.getFullText.mockResolvedValue({
    status: "ok",
    doc: { source: "pdf", pageCount: 2, sections: [], figureCaptions: [] },
    sourceLink: { url: "https://arxiv.org/pdf/2610.00002", kind: "pdf", label: "arxiv", rank: 1 },
    attempts: [],
  });
  mocks.getPdfBytes.mockResolvedValue({ bytes: Buffer.from(PDF) });
}

async function storeUpload(owner: string): Promise<void> {
  mocks.token.value = owner;
  const ownerKey = await uploadOwner();
  await writeUploadPdfIfAbsent(HASH, Buffer.from(PDF));
  const meta: UploadMeta = {
    hash16: HASH, fileName: "paper.pdf", title: "An invented upload", pageCount: 2,
    uploadedAt: new Date().toISOString(), textStatus: "ok", ownerKey: ownerKey ?? undefined,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(), status: "ready", revision: 1,
  };
  await writeUploadMeta(HASH, meta);
}

beforeEach(async () => {
  await rm(join(uploadDir, "figure-cuts"), { recursive: true, force: true });
  mocks.fetchPaperById.mockReset();
  mocks.getFullText.mockReset();
  mocks.getPdfBytes.mockReset();
  mocks.renderPdfRegion.mockClear();
  mocks.withUploadPdfSource.mockClear();
  mocks.token.value = undefined;
  publicPaper();
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/papers/[id]/equation-image — the parameters", () => {
  it.each([
    ["no page", `?box=${BOX}`],
    ["page 0", `?page=0&box=${BOX}`],
    ["a page past 300", `?page=301&box=${BOX}`],
    ["no box", "?page=1"],
    ["a box of three numbers", "?page=1&box=1,2,3"],
    ["a box of five numbers", "?page=1&box=1,2,3,4,5"],
    ["a box with a word in it", "?page=1&box=1,2,3,x"],
    ["an exponent", "?page=1&box=1e2,2,300,400"],
    ["an empty box (x1 <= x0)", "?page=1&box=100,100,100,200"],
    ["an upside-down box", "?page=1&box=100,300,200,200"],
    ["a box far larger than a page and a half", "?page=1&box=0,0,2000,2000"],
    ["a box off the page's scale altogether", "?page=1&box=0,0,99999,99999"],
  ])("answers 400 for %s, before any lookup or any reading of a PDF", async (_name, search) => {
    const res = await call(PUBLIC_ID, search);
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.fetchPaperById).not.toHaveBeenCalled();
    expect(mocks.renderPdfRegion).not.toHaveBeenCalled();
  });

  it("answers 400 to an upload id with a bad box privately, without reading the store", async () => {
    await storeUpload(OWNER);
    const res = await call(UPLOAD_ID, "?page=1&box=nope");
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    expect(mocks.withUploadPdfSource).not.toHaveBeenCalled();
  });
});

describe("GET /api/papers/[id]/equation-image — a public paper", () => {
  it("answers the trimmed PNG of the box with the public edge cache", async () => {
    const res = await call(PUBLIC_ID, `?page=1&box=${BOX}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe(PUBLIC_CACHE);
    expect(res.headers.get("Vary")).toBeNull();
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(res.headers.get("Content-Length")).toBe(String(bytes.length));
    const info = pngInfo(bytes);
    expect(info.signature).toBe(true);
    // 100 pt of mark plus 3 pt either side, at 3 px/pt — not the 360 px the 120 pt box would give.
    expect(Math.abs(info.width - 318)).toBeLessThanOrEqual(8);
    expect(mocks.renderPdfRegion).toHaveBeenCalledWith(expect.any(Uint8Array), 1, [90, 532, 210, 602]);
  });

  it("answers 404 for a box of blank paper, 404 for a page past the document, 404 for no paper and no PDF", async () => {
    const blank = await call(PUBLIC_ID, `?page=1&box=${BLANK_BOX}`);
    expect(blank.status).toBe(404);
    expect(blank.headers.get("Cache-Control")).toBe("no-store");
    expect((await call(PUBLIC_ID, `?page=3&box=${BOX}`)).status).toBe(404);
    mocks.fetchPaperById.mockResolvedValueOnce(null);
    expect((await call("arxiv:0000.00000", `?page=1&box=${BOX}`)).status).toBe(404);
    mocks.getFullText.mockResolvedValueOnce({ status: "ok", doc: { source: "html", sections: [], figureCaptions: [] }, sourceLink: { url: "https://x/y", kind: "html", label: "x", rank: 1 }, attempts: [] });
    expect((await call(PUBLIC_ID, `?page=1&box=${BOX}`)).status).toBe(404);
  });

  it("answers 502 when the PDF cannot be fetched and when the engine will not load", async () => {
    mocks.getPdfBytes.mockResolvedValueOnce({ error: "download failed" });
    expect((await call(PUBLIC_ID, `?page=1&box=${BOX}`)).status).toBe(502);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.renderPdfRegion.mockRejectedValueOnce(new Error("no wasm"));
    const res = await call(PUBLIC_ID, `?page=1&box=${BOX}`);
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("GET /api/papers/[id]/equation-image — an upload", () => {
  it("answers its owner the PNG privately, from the stored file, never looking the id up as a public paper", async () => {
    await storeUpload(OWNER);
    const res = await call(UPLOAD_ID, `?page=1&box=${BOX}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    expect(res.headers.get("Vary")).toBe("Cookie");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(pngInfo(new Uint8Array(await res.arrayBuffer())).signature).toBe(true);
    expect(mocks.fetchPaperById).not.toHaveBeenCalled();
    expect(mocks.getFullText).not.toHaveBeenCalled();
    expect(mocks.getPdfBytes).not.toHaveBeenCalled();
    expect(mocks.renderPdfRegion).toHaveBeenCalledWith(expect.objectContaining({ filePath: expect.any(String) }), 1, [90, 532, 210, 602]);
  });

  it("answers another reader's upload 404, privately, and reads neither its bytes nor its pages", async () => {
    await storeUpload(OWNER);
    mocks.token.value = STRANGER;
    const res = await call(UPLOAD_ID, `?page=1&box=${BOX}`);
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    expect(res.headers.get("Content-Type")).not.toBe("image/png");
    expect(mocks.withUploadPdfSource).not.toHaveBeenCalled();
    expect(mocks.renderPdfRegion).not.toHaveBeenCalled();
    expect(mocks.fetchPaperById).not.toHaveBeenCalled();
  });

  it("answers a browser with no capability cookie 404, and a made-up upload id 404, never as a public paper", async () => {
    await storeUpload(OWNER);
    mocks.token.value = undefined;
    const noCookie = await call(UPLOAD_ID, `?page=1&box=${BOX}`);
    expect(noCookie.status).toBe(404);
    expect(noCookie.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    mocks.token.value = OWNER;
    const spoofed = await call("upload:../../etc/passwd", `?page=1&box=${BOX}`);
    expect(spoofed.status).toBe(404);
    expect(spoofed.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    expect(mocks.renderPdfRegion).not.toHaveBeenCalled();
    expect(mocks.fetchPaperById).not.toHaveBeenCalled();
  });

  it("answers a page past the upload's page count 404 without opening the PDF", async () => {
    await storeUpload(OWNER);
    const res = await call(UPLOAD_ID, `?page=9&box=${BOX}`);
    expect(res.status).toBe(404);
    expect(mocks.withUploadPdfSource).not.toHaveBeenCalled();
  });

  it("keeps the first cut: a second look at the same box is answered with no PDF read and no engine run", async () => {
    await storeUpload(OWNER);
    const first = await call(UPLOAD_ID, `?page=1&box=${BOX}`);
    const firstBytes = new Uint8Array(await first.arrayBuffer());
    expect(mocks.renderPdfRegion).toHaveBeenCalledTimes(1);
    mocks.renderPdfRegion.mockClear();
    mocks.withUploadPdfSource.mockClear();
    const second = await call(UPLOAD_ID, `?page=1&box=${BOX}`);
    expect(second.status).toBe(200);
    expect(second.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(firstBytes);
    expect(mocks.renderPdfRegion).not.toHaveBeenCalled();
    expect(mocks.withUploadPdfSource).not.toHaveBeenCalled();
    // A different box is its own cut, and a stranger still gets nothing from the kept one.
    await call(UPLOAD_ID, "?page=1&box=95,535,205,600");
    expect(mocks.renderPdfRegion).toHaveBeenCalledTimes(1);
    mocks.token.value = STRANGER;
    expect((await call(UPLOAD_ID, `?page=1&box=${BOX}`)).status).toBe(404);
  });

  it("never keeps a box that drew nothing", async () => {
    await storeUpload(OWNER);
    expect((await call(UPLOAD_ID, `?page=1&box=${BLANK_BOX}`)).status).toBe(404);
    mocks.renderPdfRegion.mockClear();
    expect((await call(UPLOAD_ID, `?page=1&box=${BLANK_BOX}`)).status).toBe(404);
    expect(mocks.renderPdfRegion).toHaveBeenCalledTimes(1);
  });
});
