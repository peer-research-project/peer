// The same paper uploaded again in other bytes: the reader gets the copy they have (`lib/papers/same-document.ts`).

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UploadMeta } from "@/lib/papers/upload-store";

const mocks = vi.hoisted(() => ({ extract: vi.fn(), pdf: vi.fn(async () => undefined), meta: vi.fn<(hash16: string, meta: UploadMeta) => Promise<void>>(async () => undefined), list: vi.fn<() => Promise<UploadMeta[]>>(async () => []), attach: vi.fn(async () => undefined) }));
vi.mock("@/lib/papers/upload-access", async (original) => ({ ...(await original<typeof import("@/lib/papers/upload-access")>()), uploadOwner: async () => "me", hostedUploadsEnabled: () => true }));
vi.mock("@/lib/papers/pdf-text", () => ({ extractPdfTextFromBytes: mocks.extract }));
vi.mock("@/lib/llm/providers/registry", () => ({ resolveProvider: () => null }));
vi.mock("@/lib/papers/upload-store", async (original) => ({
  ...(await original<typeof import("@/lib/papers/upload-store")>()),
  writeUploadPdfIfAbsent: mocks.pdf, writeUploadDoc: async () => undefined, writeUploadMeta: mocks.meta, readUploadMeta: async () => null,
  listUploadMeta: mocks.list, uploadFileExists: () => false, deleteUpload: async () => undefined, purgeExpiredUploads: async () => undefined, attachUpload: mocks.attach,
}));
import { POST } from "./route";

const TITLE = "Crystal Tectonics in Crack-Resistant Cathode Films";
const DOI = "10.1021/jacs.5c15436";
const had = (more: Partial<UploadMeta> = {}) => ({ hash16: "a".repeat(16), title: TITLE, doi: DOI, pageCount: 12, textStatus: "ok", status: "ready", ownerKey: "me", uploadedAt: "2026-12-01T00:00:00.000Z", expiresAt: "2026-12-31T00:00:00.000Z", ...more }) as UploadMeta;
function read(title: string, doi: string | null, pageCount: number) {
  mocks.extract.mockResolvedValue({ ok: true, page1Text: doi ? `https://doi.org/${doi}` : "", doc: { title, sections: [{ id: "s", heading: "Results", canonical: "results", text: "words", paragraphs: [] }], figureCaptions: [], source: "pdf", pageCount, reason: null } });
}
function upload(more: Record<string, string> = {}) {
  const form = new FormData();
  form.set("rightsVersion", "2026-09-19");
  form.set("file", new File([`%PDF-1.4\n${"x".repeat(64)}`], "paper.pdf", { type: "application/pdf" }));
  for (const [key, value] of Object.entries(more)) form.set(key, value);
  return POST(new Request("http://localhost/api/papers/upload", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: form }));
}
beforeEach(() => { for (const m of [mocks.pdf, mocks.meta, mocks.attach]) m.mockClear(); mocks.list.mockResolvedValue([]); read(TITLE, DOI, 12); });

describe("POST /api/papers/upload — a paper the reader already has", () => {
  it("answers with the copy they have, for another 30 days, and stores no second one", async () => {
    mocks.list.mockResolvedValue([had()]);
    const res = await upload();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ id: `upload:${"a".repeat(16)}`, alreadyUploaded: true, paper: { id: `upload:${"a".repeat(16)}`, title: TITLE } });
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now() + 29 * 86400_000);
    expect(mocks.pdf).not.toHaveBeenCalled();
    expect(mocks.meta.mock.calls.map(([hash]) => hash)).toEqual(["a".repeat(16)]);
  });

  it("of several copies, answers with the one kept longest, as the browser's tidying does", async () => {
    mocks.list.mockResolvedValue([had(), had({ hash16: "b".repeat(16), expiresAt: "2027-01-20T00:00:00.000Z" })]);
    expect((await (await upload()).json()).id).toBe(`upload:${"b".repeat(16)}`);
  });

  it("asks when it is not sure, and stores the PDF once the reader says it is another paper", async () => {
    mocks.list.mockResolvedValue([had()]);
    read(TITLE, null, 12);
    const asked = await upload();
    expect(asked.status).toBe(409);
    expect(await asked.json()).toEqual({ duplicateOf: { id: `upload:${"a".repeat(16)}`, title: TITLE }, extractedTitle: TITLE });
    expect(mocks.meta).not.toHaveBeenCalled();
    const kept = await upload({ duplicate: "keep" });
    expect(kept.status).toBe(200);
    expect((await kept.json()).alreadyUploaded).toBeUndefined();
    expect(mocks.pdf).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another paper", had({ title: "Something else about anodes entirely", doi: "10.1/other" })],
    ["a copy with no readable text", had({ textStatus: "empty" })],
    ["a copy that was blocked", had({ status: "blocked" } as Partial<UploadMeta>)],
  ])("stores the PDF as new beside %s", async (_, other) => {
    mocks.list.mockResolvedValue([other]);
    const res = await upload();
    expect(res.status).toBe(200);
    expect((await res.json()).alreadyUploaded).toBeUndefined();
    expect(mocks.pdf).toHaveBeenCalledTimes(1);
  });

  it("still attaches a PDF brought for a paper of the briefing to that paper", async () => {
    mocks.list.mockResolvedValue([had()]);
    const res = await upload({ targetPaper: JSON.stringify({ id: "openalex:W1", title: TITLE, doi: DOI }) });
    expect(res.status).toBe(200);
    expect(mocks.attach).toHaveBeenCalledTimes(1);
  });
});
