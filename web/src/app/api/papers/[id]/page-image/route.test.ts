// PDF garbled text, E1 — GET /api/papers/[id]/page-image?page=N answers page N of a paper's PDF, whole, as a PNG: for a public paper, and for an upload to its owner only. The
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
  const dir = mkdtempSync(join(tmpdir(), "peer-page-image-test-"));
  process.env.PEER_PRIVATE_UPLOAD_DIR = dir;
  return dir;
});

const mocks = vi.hoisted(() => ({
  token: { value: undefined as string | undefined },
  fetchPaperById: vi.fn(),
  getFullText: vi.fn(),
  getPdfBytes: vi.fn(),
  renderPdfPage: vi.fn(),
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
  mocks.renderPdfPage.mockImplementation(actual.renderPdfPage);
  return { ...actual, renderPdfPage: mocks.renderPdfPage };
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
const PUBLIC_ID = "arxiv:2610.00003";
const PUBLIC_CACHE = "public, s-maxage=86400, stale-while-revalidate=604800";
const PRIVATE_CACHE = "private, no-store";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const HASH = sha16(PDF);
const UPLOAD_ID = `upload:${HASH}`;

function call(id: string, search: string): Promise<Response> {
  const encoded = encodeURIComponent(id);
  return GET(new NextRequest(`http://localhost/api/papers/${encoded}/page-image${search}`), {
    params: Promise.resolve({ id: encoded }),
  });
}

function publicPaper(): void {
  mocks.fetchPaperById.mockResolvedValue({
    id: PUBLIC_ID, source: "arxiv", title: "A paper with equations", authors: ["A. Researcher"], abstract: "Invented.",
    url: "https://arxiv.org/abs/2610.00003", publishedAt: "2026-10-01", venue: "arXiv", metadata: {},
  });
  mocks.getFullText.mockResolvedValue({
    status: "ok",
    doc: { source: "pdf", pageCount: 2, sections: [], figureCaptions: [] },
    sourceLink: { url: "https://arxiv.org/pdf/2610.00003", kind: "pdf", label: "arxiv", rank: 1 },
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
  mocks.renderPdfPage.mockClear();
  mocks.withUploadPdfSource.mockClear();
  mocks.token.value = undefined;
  publicPaper();
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/papers/[id]/page-image — the parameters", () => {
  it.each([
    ["no page", ""],
    ["page 0", "?page=0"],
    ["a page past 300", "?page=301"],
    ["a fractional page", "?page=1.5"],
    ["a word", "?page=one"],
    ["an exponent", "?page=1e1"],
  ])("answers 400 for %s, before any lookup or any reading of a PDF", async (_name, search) => {
    const res = await call(PUBLIC_ID, search);
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.fetchPaperById).not.toHaveBeenCalled();
    expect(mocks.renderPdfPage).not.toHaveBeenCalled();
  });

  it("answers 400 to an upload id privately, without reading the store", async () => {
    await storeUpload(OWNER);
    const res = await call(UPLOAD_ID, "?page=0");
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    expect(mocks.withUploadPdfSource).not.toHaveBeenCalled();
  });
});

describe("GET /api/papers/[id]/page-image — a public paper", () => {
  it("answers the whole page as a PNG of the bounded size, with the public edge cache", async () => {
    const res = await call(PUBLIC_ID, "?page=1");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toBe(PUBLIC_CACHE);
    expect(res.headers.get("Vary")).toBeNull();
    const info = pngInfo(new Uint8Array(await res.arrayBuffer()));
    expect(info.signature).toBe(true);
    expect(info.width).toBe(918); // 612 pt at 1.5 px/pt
    expect(info.height).toBe(1188);
    expect(mocks.renderPdfPage).toHaveBeenCalledWith(expect.any(Uint8Array), 1);
  });

  it("answers 404 for a page past the document and for no PDF, 502 when the PDF cannot be fetched or the engine fails", async () => {
    expect((await call(PUBLIC_ID, "?page=3")).status).toBe(404);
    mocks.getFullText.mockResolvedValueOnce({ status: "ok", doc: { source: "html", sections: [], figureCaptions: [] }, sourceLink: { url: "https://x/y", kind: "html", label: "x", rank: 1 }, attempts: [] });
    expect((await call(PUBLIC_ID, "?page=1")).status).toBe(404);
    mocks.getPdfBytes.mockResolvedValueOnce({ error: "download failed" });
    expect((await call(PUBLIC_ID, "?page=1")).status).toBe(502);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.renderPdfPage.mockRejectedValueOnce(new Error("no wasm"));
    const res = await call(PUBLIC_ID, "?page=1");
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("GET /api/papers/[id]/page-image — an upload", () => {
  it("answers its owner the page privately, from the stored file, never as a public paper", async () => {
    await storeUpload(OWNER);
    const res = await call(UPLOAD_ID, "?page=2");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    expect(res.headers.get("Vary")).toBe("Cookie");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(pngInfo(new Uint8Array(await res.arrayBuffer())).signature).toBe(true);
    expect(mocks.fetchPaperById).not.toHaveBeenCalled();
    expect(mocks.getPdfBytes).not.toHaveBeenCalled();
    expect(mocks.renderPdfPage).toHaveBeenCalledWith(expect.objectContaining({ filePath: expect.any(String) }), 2);
  });

  it("answers another reader's upload, a browser with no cookie, and a made-up id 404, privately, drawing nothing", async () => {
    await storeUpload(OWNER);
    mocks.token.value = STRANGER;
    const stranger = await call(UPLOAD_ID, "?page=1");
    expect(stranger.status).toBe(404);
    expect(stranger.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    expect(stranger.headers.get("Content-Type")).not.toBe("image/png");
    mocks.token.value = undefined;
    expect((await call(UPLOAD_ID, "?page=1")).status).toBe(404);
    mocks.token.value = OWNER;
    const spoofed = await call("upload:../../etc/passwd", "?page=1");
    expect(spoofed.status).toBe(404);
    expect(spoofed.headers.get("Cache-Control")).toBe(PRIVATE_CACHE);
    expect(mocks.renderPdfPage).not.toHaveBeenCalled();
    expect(mocks.withUploadPdfSource).not.toHaveBeenCalled();
    expect(mocks.fetchPaperById).not.toHaveBeenCalled();
  });

  it("answers a page past the upload's page count 404 without opening the PDF", async () => {
    await storeUpload(OWNER);
    expect((await call(UPLOAD_ID, "?page=9")).status).toBe(404);
    expect(mocks.withUploadPdfSource).not.toHaveBeenCalled();
  });

  it("keeps nothing: a second look draws again (a page of a scan is not stored a second time)", async () => {
    await storeUpload(OWNER);
    await call(UPLOAD_ID, "?page=1");
    await call(UPLOAD_ID, "?page=1");
    expect(mocks.renderPdfPage).toHaveBeenCalledTimes(2);
  });
});
