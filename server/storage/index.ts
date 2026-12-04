import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import type { Readable } from "node:stream";
import { ENV } from "../_core/env";
import { getRuntimePort } from "../_core/runtimePort";
import { createS3Driver, s3DriverFromEnv } from "./s3";
import { createLocalDriver } from "./local";
import { createReadToken } from "./readToken";
import { normalizeKey, type ByteRange, type ObjectHead, type ObjectStream, type PutOptions, type StorageDriver } from "./types";

let driver: StorageDriver | null = null;

export function getStorageDriver(): StorageDriver {
  if (driver) return driver;
  if (ENV.storageDriver === "s3") {
    driver = s3DriverFromEnv();
  } else {
    driver = createLocalDriver(ENV.storageLocalDir);
  }
  return driver;
}

/** 测试或多环境切换时可以注入驱动。 */
export function setStorageDriverForTests(next: StorageDriver | null) {
  driver = next;
}

export function storageDriverName() {
  return getStorageDriver().name;
}

export async function putObject(key: string, body: Readable | Buffer, options: PutOptions) {
  return getStorageDriver().put(normalizeKey(key), body, options);
}

export async function readObject(key: string, range?: ByteRange): Promise<ObjectStream> {
  return getStorageDriver().get(normalizeKey(key), range);
}

export async function headObject(key: string): Promise<ObjectHead> {
  return getStorageDriver().head(normalizeKey(key));
}

export async function deleteObject(key: string) {
  await getStorageDriver().delete(normalizeKey(key));
}

export async function deleteObjects(keys: string[]) {
  await Promise.all(keys.map((key) => deleteObject(key).catch(() => {})));
}

/** 流式读取对象并计算 SHA-256；大文件不进入内存。 */
export async function hashObject(key: string): Promise<string> {
  const hash = createHash("sha256");
  const { stream } = await readObject(key);
  try {
    for await (const chunk of stream) {
      hash.update(chunk as Buffer);
    }
  } finally {
    stream.destroy();
  }
  return hash.digest("hex");
}

function absoluteUrl(pathname: string) {
  const base = ENV.publicBaseUrl || `http://127.0.0.1:${getRuntimePort()}`;
  return `${base}${pathname}`;
}

export function readTokenUrl(key: string, ttlSeconds?: number) {
  return absoluteUrl(`/api/storage-read?t=${encodeURIComponent(createReadToken(key, ttlSeconds))}`);
}

function appendHashSuffix(relKey: string): string {
  const key = normalizeKey(relKey);
  const hash = randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = key.lastIndexOf(".");
  const slash = key.lastIndexOf("/");
  if (lastDot <= slash) return `${key}_${hash}`;
  return `${key.slice(0, lastDot)}_${hash}${key.slice(lastDot)}`;
}

/**
 * 兼容旧调用面：小对象直接写入并返回内部读取地址。
 * 大文件（视频）走分片上传，不经过这里。
 */
export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const key = appendHashSuffix(relKey);
  const body = typeof data === "string" ? Buffer.from(data) : Buffer.from(data as Uint8Array);
  await putObject(key, body, { contentType, contentLength: body.length });
  return { key, url: readTokenUrl(key) };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);
  return { key, url: readTokenUrl(key) };
}

/** 返回私有对象的短期可读地址；调用方必须是已鉴权的服务端逻辑。 */
export async function storageGetSignedUrl(relKey: string, ttlSeconds?: number): Promise<string> {
  return readTokenUrl(relKey, ttlSeconds);
}

export function contentTypeForKey(key: string, fallback = "application/octet-stream") {
  const ext = path.extname(key).toLowerCase();
  const map: Record<string, string> = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".wav": "audio/wav",
    ".json": "application/json",
  };
  return map[ext] ?? fallback;
}

export { createS3Driver, createLocalDriver };
