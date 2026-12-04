import { createHash } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalDriver } from "./storage/local";
import {
  contentTypeForKey,
  hashObject,
  headObject,
  putObject,
  readObject,
  setStorageDriverForTests,
} from "./storage/index";
import { createReadToken, verifyReadToken } from "./storage/readToken";
import { parseRangeHeader } from "./storage/types";
import { assembleAsset, partSize, UPLOAD_CHUNK_BYTES } from "./uploadTransport";

let root = "";
const KEY = "ginkgo-private/7/demo.mp4";
const BODY = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyz");

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ginkgo-storage-"));
  setStorageDriverForTests(createLocalDriver(root));
});

afterAll(async () => {
  setStorageDriverForTests(null);
  await rm(root, { recursive: true, force: true });
});

describe("私有对象存储（本地驱动）", () => {
  it("写入后可读、可头部探测，并按 Range 返回 206 片段", async () => {
    await putObject(KEY, BODY, { contentType: "video/mp4", contentLength: BODY.length });

    const head = await headObject(KEY);
    expect(head.size).toBe(BODY.length);

    const full = await readObject(KEY);
    const chunks: Buffer[] = [];
    for await (const chunk of full.stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(BODY)).toBe(true);

    const slice = await readObject(KEY, { start: 10, end: 19 });
    expect(slice.contentRange).toBe(`bytes 10-19/${BODY.length}`);
    expect(slice.contentLength).toBe(10);
    const sliceChunks: Buffer[] = [];
    for await (const chunk of slice.stream) sliceChunks.push(chunk as Buffer);
    expect(Buffer.concat(sliceChunks).toString()).toBe("abcdefghij");
  });

  it("流式写入同样落地为完整文件", async () => {
    const key = "ginkgo-private/7/stream.webm";
    await putObject(key, Readable.from([Buffer.from("abc"), Buffer.from("def")]), {
      contentType: "video/webm",
      contentLength: 6,
    });
    const info = await stat(path.join(root, key));
    expect(info.size).toBe(6);
    const expected = createHash("sha256").update("abcdef").digest("hex");
    expect(await hashObject(key)).toBe(expected);
  });

  it("计算整对象的 SHA-256，用于上传后核对", async () => {
    const key = "ginkgo-private/7/hash.mp4";
    await putObject(key, BODY, { contentType: "video/mp4", contentLength: BODY.length });
    const digest = await hashObject(key);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    // 同样的内容再次写入得到同样的摘要
    const again = await hashObject(key);
    expect(again).toBe(digest);
  });

  it("拒绝目录穿越键", async () => {
    await expect(putObject("../escape.mp4", BODY, { contentType: "video/mp4" })).rejects.toThrow();
    await expect(putObject("a//b.mp4", BODY, { contentType: "video/mp4" })).rejects.toThrow();
  });
});

describe("多分片上传合并", () => {
  it("按 8MB 分片流式合并为原始文件，并清理分片", async () => {
    const key = "ginkgo-private/9/large.mp4";
    const first = Buffer.alloc(UPLOAD_CHUNK_BYTES, 1);
    const second = Buffer.alloc(37, 2);
    const total = Buffer.concat([first, second]);

    await putObject(`${key}.parts/0`, first, { contentType: "video/mp4", contentLength: first.length });
    await putObject(`${key}.parts/1`, second, { contentType: "video/mp4", contentLength: second.length });

    const asset = {
      id: "asset-large",
      ownerId: 9,
      name: "large.mp4",
      mime: "video/mp4",
      size: total.length,
      kind: "video" as const,
      storageKey: key,
      status: "initiated" as const,
      sha256: null,
      createdAt: Date.now(),
    };

    expect(partSize(asset.size, 1)).toBe(37);
    await assembleAsset(asset);

    expect((await headObject(key)).size).toBe(total.length);
    expect(await hashObject(key)).toBe(createHash("sha256").update(total).digest("hex"));
    await expect(headObject(`${key}.parts/0`)).rejects.toThrow();
    await expect(headObject(`${key}.parts/1`)).rejects.toThrow();
  });
});

describe("私有读取令牌", () => {
  it("令牌绑定对象键，过期或篡改都无效", () => {
    const token = createReadToken(KEY, 900);
    expect(verifyReadToken(token)).toEqual({ key: KEY });

    const [payload, signature] = token.split(".");
    const tampered = `${payload}.${signature!.slice(0, -1)}${signature!.endsWith("A") ? "B" : "A"}`;
    expect(verifyReadToken(tampered)).toBeNull();
    expect(verifyReadToken("not-a-token")).toBeNull();

    const tokenWithShortTtl = createReadToken(KEY, 60);
    expect(verifyReadToken(tokenWithShortTtl, Date.now() + 61_000)).toBeNull();
  });
});

describe("HTTP Range 解析", () => {
  it("支持闭区间、开放结尾与后缀范围，非法范围返回 invalid", () => {
    expect(parseRangeHeader("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRangeHeader("bytes=100-", 1000)).toEqual({ start: 100, end: 999 });
    expect(parseRangeHeader("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRangeHeader("bytes=0-9999", 1000)).toEqual({ start: 0, end: 999 });
    expect(parseRangeHeader("bytes=1000-", 1000)).toBe("invalid");
    expect(parseRangeHeader("bytes=abc", 1000)).toBe("invalid");
    expect(parseRangeHeader(undefined, 1000)).toBeNull();
  });
});

describe("对象类型", () => {
  it("按扩展名给出移动端可播放的 Content-Type", () => {
    expect(contentTypeForKey("a/b.mp4")).toBe("video/mp4");
    expect(contentTypeForKey("a/b.mov")).toBe("video/quicktime");
    expect(contentTypeForKey("a/b.webm")).toBe("video/webm");
    expect(contentTypeForKey("a/b.heic")).toBe("application/octet-stream");
  });
});
