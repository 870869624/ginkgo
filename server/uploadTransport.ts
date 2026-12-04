import type { Express } from "express";
import { Readable, Transform } from "node:stream";
import { eq, and } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { HttpError } from "../shared/_core/errors";
import { assets } from "../drizzle/schema";
import { sdk } from "./_core/sdk";
import { database, membership } from "./hubAuth";
import { deleteObjects, putObject, readObject } from "./storage";

export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
type Asset = typeof assets.$inferSelect;

/**
 * 把 SDK 抛出的 HttpError 与 tRPC 的鉴权错误统一成 401/403。
 * 上传路由是原生 Express，不能把 HttpError 当成普通请求错误落到 400。
 */
export function uploadAuthStatus(error: unknown): 401 | 403 | null {
  if (error instanceof HttpError && (error.statusCode === 401 || error.statusCode === 403)) {
    return error.statusCode;
  }
  if (error instanceof TRPCError) {
    if (error.code === "UNAUTHORIZED") return 401;
    if (error.code === "FORBIDDEN") return 403;
  }
  return null;
}

export function partSize(size: number, index: number) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= Math.ceil(size / UPLOAD_CHUNK_BYTES)) {
    throw new Error("Invalid upload part");
  }
  return Math.min(UPLOAD_CHUNK_BYTES, size - index * UPLOAD_CHUNK_BYTES);
}

function partKey(a: Asset, index: number) {
  return `${a.storageKey}.parts/${index}`;
}

// 每个浏览器请求最多 8 MiB，字节直接转存到私有存储；
// 视频本体与单个分片都不会整体留在内存或容器临时目录。
export function registerUploads(app: Express) {
  app.put("/api/uploads/:id/parts/:index", async (req, res) => {
    try {
      const user = await sdk.authenticateRequest(req);
      if (!(await membership(user))) {
        res.sendStatus(403);
        return;
      }
      const db = await database();
      const a = (
        await db
          .select()
          .from(assets)
          .where(and(eq(assets.id, req.params.id), eq(assets.ownerId, user.id)))
          .limit(1)
      )[0];
      if (!a || a.status !== "initiated" || a.createdAt < Date.now() - 24 * 3600000) {
        res.status(400).send("上传记录无效或已完成");
        return;
      }

      const index = Number(req.params.index);
      const expected = partSize(a.size, index);
      if (Number(req.headers["content-length"]) !== expected) {
        res.status(400).send("分片大小不匹配");
        return;
      }

      const key = a.size <= UPLOAD_CHUNK_BYTES ? a.storageKey : partKey(a, index);
      let received = 0;
      const counter = new Transform({
        transform(chunk, _encoding, done) {
          received += chunk.length;
          done(received > expected ? new Error("Part too large") : null, chunk);
        },
        flush(done) {
          done(received === expected ? null : new Error("Incomplete upload part"));
        },
      });

      const abort = () => counter.destroy(new Error("客户端已中断上传"));
      req.once("aborted", abort);
      const input = req.pipe(counter);
      try {
        await putObject(key, input, { contentType: a.mime, contentLength: expected });
        res.json({ success: true, index });
      } finally {
        req.off("aborted", abort);
        input.destroy();
      }
    } catch (error) {
      const authStatus = uploadAuthStatus(error);
      console.warn("[Upload] part failed", (error as Error).name);
      if (!res.headersSent) {
        if (authStatus === 401) res.status(401).send("登录已过期，请重新登录后继续上传");
        else if (authStatus === 403) res.status(403).send("请先登录");
        else res.status(400).send("分片上传未完成，请检查网络后重试");
      }
    }
  });
}

// 多分片对象保持私有。合并时按顺序流式拼接，直接写入原始对象，
// 不转码、不改变任何字节。
const assembling = new Set<string>();

export async function assembleAsset(a: Asset) {
  if (a.size <= UPLOAD_CHUNK_BYTES) return;
  if (assembling.has(a.id)) throw new Error("此文件正在合并，请稍后重试");
  assembling.add(a.id);
  try {
    const count = Math.ceil(a.size / UPLOAD_CHUNK_BYTES);
    const chunks = async function* () {
      for (let index = 0; index < count; index++) {
        const expected = partSize(a.size, index);
        const part = await readObject(partKey(a, index));
        if (part.size !== expected) {
          part.stream.destroy();
          throw new Error("上传分片缺失，请重新上传");
        }
        let bytes = 0;
        try {
          for await (const chunk of part.stream) {
            bytes += chunk.length;
            if (bytes > expected) throw new Error("分片内容大小不匹配");
            yield chunk;
          }
        } finally {
          part.stream.destroy();
        }
        if (bytes !== expected) throw new Error("上传分片不完整");
      }
    };
    await putObject(a.storageKey, Readable.from(chunks(), { objectMode: false }), {
      contentType: a.mime,
      contentLength: a.size,
    });
    await deleteObjects(Array.from({ length: count }, (_, index) => partKey(a, index)));
  } finally {
    assembling.delete(a.id);
  }
}
