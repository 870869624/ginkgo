/**
 * 本地会话：HS256 JWT，放在 HttpOnly Cookie 中。
 * 不再与任何平台交换 OAuth code，也不再依赖 appId / projectId。
 */
import { SignJWT, jwtVerify } from "jose";
import { ENV } from "../_core/env";
import { ONE_YEAR_MS } from "@shared/const";

export type SessionPayload = {
  openId: string;
  userId: number;
  name: string;
  role: "user" | "admin";
  /** 与 users.sessionVersion 对齐；改密后旧会话失效 */
  sessionVersion: number;
};

const encoder = new TextEncoder();

function secretKey() {
  if (!ENV.cookieSecret || ENV.cookieSecret.length < 16) {
    throw new Error("SESSION_SECRET 未配置或过短，无法签发登录会话");
  }
  return encoder.encode(ENV.cookieSecret);
}

export function sessionDurationMs() {
  return Math.min(ENV.sessionMaxAgeDays * 24 * 60 * 60 * 1000, ONE_YEAR_MS);
}

export async function createSessionToken(
  payload: SessionPayload,
  options: { expiresInMs?: number } = {},
): Promise<string> {
  const expiresInMs = options.expiresInMs ?? sessionDurationMs();
  const expirationSeconds = Math.floor((Date.now() + expiresInMs) / 1000);
  return new SignJWT({
    sub: payload.openId,
    uid: payload.userId,
    name: payload.name,
    role: payload.role,
    sv: payload.sessionVersion,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime(expirationSeconds)
    .sign(secretKey());
}

export async function verifySessionToken(
  token: string | undefined | null,
): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey(), { algorithms: ["HS256"] });
    const openId = typeof payload.sub === "string" ? payload.sub : "";
    const userId = typeof payload.uid === "number" ? payload.uid : Number(payload.uid);
    const name = typeof payload.name === "string" ? payload.name : "";
    const role = payload.role === "admin" ? "admin" : "user";
    const sessionVersion = Number(payload.sv ?? 0);
    if (!openId || !Number.isInteger(userId) || userId <= 0 || !Number.isInteger(sessionVersion)) return null;
    return { openId, userId, name, role, sessionVersion };
  } catch {
    return null;
  }
}
