/**
 * 私有对象的短期读取令牌。
 *
 * 浏览器和 ffmpeg 都通过 /api/storage-read?t=... 读取对象，桶本身保持私有。
 * 令牌绑定对象键与过期时间，并用服务端密钥做 HMAC，无法枚举其他作品。
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { ENV } from "../_core/env";
import { normalizeKey } from "./types";

type TokenPayload = { k: string; e: number; n: string };

function hmac(text: string) {
  return createHmac("sha256", ENV.cookieSecret || "insecure-development-secret").update(text).digest("base64url");
}

export function createReadToken(key: string, ttlSeconds = ENV.storageReadTokenTtlSeconds, now = Date.now()) {
  const payload: TokenPayload = {
    k: normalizeKey(key),
    e: now + Math.max(60, ttlSeconds) * 1000,
    n: randomUUID(),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${hmac(body)}`;
}

export function verifyReadToken(token: string, now = Date.now()): { key: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = Buffer.from(hmac(parts[0]));
  const actual = Buffer.from(parts[1]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as TokenPayload;
  } catch {
    return null;
  }
  if (!payload?.k || typeof payload.e !== "number") return null;
  if (payload.e <= now) return null;
  try {
    normalizeKey(payload.k);
  } catch {
    return null;
  }
  return { key: payload.k };
}
