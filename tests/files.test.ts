/**
 * Files namespace: what each call sends, how the upload path is chosen, and
 * that the API key never reaches the storage host. The HTTP client is replaced
 * with mocks, so nothing leaves the process.
 */

import axios from "axios";
import { Valyu } from "../src/index";

const BASE = "https://api.valyu.ai/v1";
const FILE_ID = "file_abcdefghi0123456789abcdef";
const FILE = { file_id: FILE_ID, name: "a.txt", media_type: "text/plain", bytes: 3, metadata: { k: "v" }, created_at: "2026-12-21T00:00:00Z" };

function makeClient() {
  const valyu = new Valyu("val_test");
  const mocks = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
  (valyu as any).client = mocks;
  return { valyu, ...mocks };
}

const ok = (data: any, status = 200, headers: Record<string, string> = {}) => ({ status, data, headers });

afterEach(() => jest.restoreAllMocks());

describe("files.list", () => {
  it("encodes metadata filters as metadata[key]=value", async () => {
    const { valyu, get } = makeClient();
    get.mockResolvedValue(ok({ files: [FILE], next_cursor: null }));
    const r: any = await valyu.files.list({ limit: 5, cursor: "c1", metadata: { project: "alpha beta", "a.b:c": "x&y" } });
    expect(r.success).toBe(true);
    expect(r.files).toHaveLength(1);
    const url = new URL(get.mock.calls[0][0]);
    expect(url.pathname).toBe("/v1/files");
    expect(url.searchParams.get("limit")).toBe("5");
    expect(url.searchParams.get("cursor")).toBe("c1");
    expect(url.searchParams.get("metadata[project]")).toBe("alpha beta");
    expect(url.searchParams.get("metadata[a.b:c]")).toBe("x&y");
  });

  it("rejects a non-string metadata filter before any request", async () => {
    const { valyu, get } = makeClient();
    const r: any = await valyu.files.list({ metadata: { n: 1 as any } });
    expect(r.success).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  it("listAll follows next_cursor", async () => {
    const { valyu, get } = makeClient();
    get.mockResolvedValueOnce(ok({ files: [FILE], next_cursor: "c2" })).mockResolvedValueOnce(ok({ files: [{ ...FILE, file_id: "file_2" }], next_cursor: null }));
    const seen: string[] = [];
    for await (const f of valyu.files.listAll()) seen.push(f.file_id);
    expect(seen).toEqual([FILE_ID, "file_2"]);
    expect(new URL(get.mock.calls[1][0]).searchParams.get("cursor")).toBe("c2");
  });

  it("returns the API error code", async () => {
    const { valyu, get } = makeClient();
    get.mockRejectedValue({ response: { status: 503, data: { error: "off", code: "files.unavailable" }, headers: {} } });
    const r: any = await valyu.files.list();
    expect(r).toMatchObject({ success: false, code: "files.unavailable", httpStatus: 503 });
  });
});

describe("files.upload", () => {
  it("sends small files inline as a data URL with metadata", async () => {
    const { valyu, post } = makeClient();
    post.mockResolvedValue(ok(FILE, 201));
    const r: any = await valyu.files.upload({ file: Buffer.from("abc"), filename: "a.txt", mediaType: "text/plain", metadata: { k: "v" } });
    expect(r.success).toBe(true);
    expect(r.file_id).toBe(FILE_ID);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe(`${BASE}/files`);
    expect(post.mock.calls[0][1]).toEqual({
      filename: "a.txt",
      mediaType: "text/plain",
      data: `data:text/plain;base64,${Buffer.from("abc").toString("base64")}`,
      metadata: { k: "v" },
    });
  });

  it("goes direct above the limit: sign, PUT the exact headers without the API key, complete", async () => {
    const { valyu, post } = makeClient();
    post
      .mockResolvedValueOnce(ok({ upload_id: "fup_1", url: "https://s3.example/x", method: "PUT", headers: { "content-type": "text/plain", "x-amz-meta-a": "1" }, expires_at: "t" }, 201))
      .mockResolvedValueOnce(ok(FILE, 201));
    const request = jest.spyOn(axios, "request").mockResolvedValue({ status: 200 } as any);
    const bytes = Buffer.alloc(20);
    const r: any = await valyu.files.upload({ file: bytes, filename: "big.txt", mediaType: "text/plain", inlineMaxBytes: 10, metadata: { k: "v" } });
    expect(r.success).toBe(true);
    expect(post.mock.calls[0][0]).toBe(`${BASE}/files/uploads`);
    expect(post.mock.calls[0][1]).toEqual({ filename: "big.txt", mediaType: "text/plain", bytes: 20, metadata: { k: "v" } });
    const cfg: any = request.mock.calls[0][0];
    expect(cfg.method).toBe("PUT");
    expect(cfg.url).toBe("https://s3.example/x");
    expect(cfg.headers).toEqual({ "content-type": "text/plain", "x-amz-meta-a": "1" });
    expect(JSON.stringify(cfg.headers).toLowerCase()).not.toContain("x-api-key");
    expect(post.mock.calls[1][0]).toBe(`${BASE}/files/uploads/fup_1/complete`);
  });

  it("does not complete when the PUT fails", async () => {
    const { valyu, post } = makeClient();
    post.mockResolvedValueOnce(ok({ upload_id: "fup_1", url: "https://s3.example/x", method: "PUT", headers: {} }, 201));
    jest.spyOn(axios, "request").mockRejectedValue({ response: { status: 403 } });
    const r: any = await valyu.files.upload({ file: Buffer.alloc(20), filename: "b", mediaType: "text/plain", inlineMaxBytes: 10 });
    expect(r).toMatchObject({ success: false, httpStatus: 403 });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("reads a path, and guesses name and type", async () => {
    const { valyu, post } = makeClient();
    post.mockResolvedValue(ok(FILE, 201));
    const fs = await import("fs");
    const os = await import("os");
    const path = await import("path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "files-test-"));
    const p = path.join(dir, "notes.csv");
    fs.writeFileSync(p, "a,b");
    await valyu.files.upload({ file: p });
    fs.rmSync(dir, { recursive: true });
    expect(post.mock.calls[0][1]).toMatchObject({ filename: "notes.csv", mediaType: "text/csv" });
  });

  it("needs a filename and media type for bytes", async () => {
    const { valyu, post } = makeClient();
    expect(((await valyu.files.upload({ file: Buffer.from("x") })) as any).success).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });
});

describe("files get / updateMetadata / delete", () => {
  it("replaces metadata with PATCH", async () => {
    const { valyu, patch } = makeClient();
    patch.mockResolvedValue(ok(FILE));
    await valyu.files.updateMetadata(FILE_ID, { k: "v" });
    expect(patch.mock.calls[0][0]).toBe(`${BASE}/files/${FILE_ID}`);
    expect(patch.mock.calls[0][1]).toEqual({ metadata: { k: "v" } });
  });

  it("reads and deletes", async () => {
    const { valyu, get, delete: del } = makeClient();
    get.mockResolvedValue(ok({ ...FILE, tasks: [] }));
    del.mockResolvedValue(ok({ file_id: FILE_ID, deleted: true }));
    expect(((await valyu.files.get(FILE_ID)) as any).tasks).toEqual([]);
    expect(((await valyu.files.delete(FILE_ID)) as any).deleted).toBe(true);
    expect(del.mock.calls[0][0]).toBe(`${BASE}/files/${FILE_ID}`);
  });
});

describe("files download", () => {
  const redirect = { status: 302, data: Buffer.alloc(0), headers: { location: "https://s3.example/signed?sig=1" } };

  it("follows the redirect without the API key", async () => {
    const { valyu, get } = makeClient();
    get.mockResolvedValue(redirect);
    const s3 = jest.spyOn(axios, "get").mockResolvedValue({ status: 200, data: new Uint8Array([1, 2, 3]).buffer, headers: { "content-type": "text/plain" } } as any);
    const r: any = await valyu.files.download(FILE_ID, { inline: true });
    expect(r.success).toBe(true);
    expect([...r.data]).toEqual([1, 2, 3]);
    const first = get.mock.calls[0];
    expect(first[0]).toBe(`${BASE}/files/${FILE_ID}/content`);
    expect(first[1].maxRedirects).toBe(0);
    expect(first[1].params).toEqual({ inline: 1 });
    expect(first[1].headers["x-api-key"]).toBe("val_test");
    expect(s3.mock.calls[0][0]).toBe("https://s3.example/signed?sig=1");
    expect(JSON.stringify(s3.mock.calls[0][1] ?? {}).toLowerCase()).not.toContain("x-api-key");
    expect((s3.mock.calls[0][1] as any)?.headers).toBeUndefined();
  });

  it("returns the signed URL only", async () => {
    const { valyu, get } = makeClient();
    get.mockResolvedValue(redirect);
    const s3 = jest.spyOn(axios, "get");
    const r: any = await valyu.files.getContentUrl(FILE_ID);
    expect(r).toEqual({ success: true, url: "https://s3.example/signed?sig=1" });
    expect(s3).not.toHaveBeenCalled();
  });

  it("reads an error body that came as bytes", async () => {
    const { valyu, get } = makeClient();
    get.mockRejectedValue({ response: { status: 404, data: Buffer.from(JSON.stringify({ error: "nope", code: "files.not_found" })), headers: {} } });
    const r: any = await valyu.files.download(FILE_ID);
    expect(r).toMatchObject({ success: false, code: "files.not_found", httpStatus: 404 });
  });
});

describe("deepresearch.create with library files", () => {
  it("accepts { file_id, context } beside an upload with metadata", async () => {
    const valyu = new Valyu("val_test");
    const post = jest.fn().mockResolvedValue({ status: 200, data: { deepresearch_id: "dr_1", status: "queued" } });
    (valyu as any).client = { post };
    const files = [
      { file_id: FILE_ID, context: "the 10-K" },
      { data: "data:text/plain;base64,YWJj", filename: "a.txt", mediaType: "text/plain", metadata: { k: "v" } },
    ];
    const r: any = await valyu.deepresearch.create({ query: "summarise", files });
    expect(r.success).toBe(true);
    expect(post.mock.calls[0][1].files).toEqual(files);
  });
});
