import type { Express, Request, Response } from "express";
import { pipeline } from "node:stream/promises";
import { contentTypeForKey, headObject, readObject } from "./index";
import { verifyReadToken } from "./readToken";
import { parseRangeHeader } from "./types";

function tokenFrom(req: Request): string | undefined {
  const value = req.query.t;
  return typeof value === "string" ? value : undefined;
}

async function serveObject(req: Request, res: Response, includeBody: boolean) {
  const token = tokenFrom(req);
  if (!token) {
    res.status(403).send("链接无效");
    return;
  }
  const verified = verifyReadToken(token);
  if (!verified) {
    res.status(403).send("链接已过期，请刷新页面后重试");
    return;
  }

  try {
    const head = await headObject(verified.key);
    const range = parseRangeHeader(req.headers.range, head.size);
    if (range === "invalid") {
      res.status(416).set({ "Content-Range": `bytes */${head.size}` }).end();
      return;
    }

    const object = await readObject(verified.key, range ?? undefined);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Type", head.contentType || object.contentType || contentTypeForKey(verified.key));
    res.setHeader("Content-Disposition", "inline");
    res.setHeader("Content-Length", String(object.contentLength));
    if (object.contentRange) {
      res.status(206);
      res.setHeader("Content-Range", object.contentRange);
    }

    if (!includeBody) {
      object.stream.destroy();
      res.end();
      return;
    }

    res.on("close", () => object.stream.destroy());
    await pipeline(object.stream, res);
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name === "NoSuchKey" || name === "NotFound" || (error as NodeJS.ErrnoException).code === "ENOENT") {
      if (!res.headersSent) res.status(404).send("文件不存在");
      return;
    }
    console.warn("[StorageRead] failed", name ?? error);
    if (!res.headersSent) res.status(502).send("文件服务暂不可用");
  }
}

export function registerStorageRead(app: Express) {
  app.get("/api/storage-read", (req, res) => void serveObject(req, res, true));
  app.head("/api/storage-read", (req, res) => void serveObject(req, res, false));
}
