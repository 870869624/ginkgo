import type { Readable } from "node:stream";

export type ByteRange = { start: number; end: number };

export type PutOptions = {
  contentType: string;
  contentLength?: number;
};

export type ObjectStream = {
  stream: Readable;
  /** 对象总大小 */
  size: number;
  /** 本次响应字节数 */
  contentLength: number;
  /** 形如 bytes 0-1023/4096 */
  contentRange?: string;
  contentType?: string;
};

export type ObjectHead = { size: number; contentType?: string };

export interface StorageDriver {
  readonly name: "local" | "s3";
  put(key: string, body: Readable | Buffer, options: PutOptions): Promise<void>;
  get(key: string, range?: ByteRange): Promise<ObjectStream>;
  head(key: string): Promise<ObjectHead>;
  delete(key: string): Promise<void>;
}

/** 只允许服务端生成的相对键，避免对象存储键被拼成目录穿越。 */
export function normalizeKey(key: string): string {
  const value = key.replace(/^\/+/, "").replace(/\\/g, "/");
  if (!value || value.length > 1024) throw new Error("无效的存储键");
  if (!/^[A-Za-z0-9._\-]+(?:\/[A-Za-z0-9._\-]+)*$/.test(value)) throw new Error("无效的存储键");
  if (value.split("/").some((part) => part === "." || part === "..")) throw new Error("无效的存储键");
  return value;
}

export function parseRangeHeader(header: string | undefined, size: number): ByteRange | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return "invalid";
  const [, startText, endText] = match;
  if (!startText && !endText) return "invalid";

  if (!startText) {
    const suffix = Number(endText);
    if (!Number.isInteger(suffix) || suffix <= 0) return "invalid";
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }

  const start = Number(startText);
  const rawEnd = endText ? Number(endText) : size - 1;
  if (!Number.isInteger(start) || !Number.isInteger(rawEnd) || start < 0 || start >= size) return "invalid";
  return { start, end: Math.min(rawEnd, size - 1) };
}
