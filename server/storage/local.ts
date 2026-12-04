/**
 * 本地磁盘存储：适合本地联调、单机小团队部署，也是国内版默认驱动。
 * 对象沿用与对象存储相同的 key 结构，后续切到 OSS/COS 时无需改业务逻辑。
 */
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { normalizeKey, type ByteRange, type ObjectHead, type ObjectStream, type StorageDriver } from "./types";

function safePath(root: string, key: string) {
  const filename = path.resolve(root, normalizeKey(key));
  const boundary = path.resolve(root) + path.sep;
  if (!filename.startsWith(boundary)) throw new Error("无效的存储路径");
  return filename;
}

export function createLocalDriver(rootDir: string): StorageDriver {
  const root = path.resolve(rootDir);

  return {
    name: "local",

    async put(key, body, options) {
      const target = safePath(root, key);
      await mkdir(path.dirname(target), { recursive: true });
      const temp = `${target}.tmp-${randomUUID()}`;
      try {
        if (Buffer.isBuffer(body)) {
          await writeFile(temp, body);
        } else {
          await pipeline(body as Readable, createWriteStream(temp));
        }
        await rename(temp, target);
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {});
        throw error;
      }
      void options;
    },

    async get(key, range?: ByteRange): Promise<ObjectStream> {
      const target = safePath(root, key);
      const info = await stat(target);
      if (!info.isFile()) throw new Error("对象不存在");
      const size = info.size;
      if (range) {
        const start = range.start;
        const end = Math.min(range.end, size - 1);
        if (start < 0 || start >= size || end < start) throw new Error("无效的读取范围");
        return {
          stream: createReadStream(target, { start, end }),
          size,
          contentLength: end - start + 1,
          contentRange: `bytes ${start}-${end}/${size}`,
        };
      }
      return { stream: createReadStream(target), size, contentLength: size };
    },

    async head(key): Promise<ObjectHead> {
      const info = await stat(safePath(root, key));
      if (!info.isFile()) throw new Error("对象不存在");
      return { size: info.size };
    },

    async delete(key) {
      await rm(safePath(root, key), { force: true });
    },
  };
}
