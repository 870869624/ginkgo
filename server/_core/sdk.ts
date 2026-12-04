/**
 * 本地会话鉴权（替代 Manus OAuth）。
 *
 * 保留原来的调用面：媒体、上传等路由仍调用 sdk.authenticateRequest(req)。
 * 现在只做三件事：
 *   1. 从 Cookie 或 Authorization: Bearer 读取本地签发的会话 JWT；
 *   2. 校验签名与过期时间；
 *   3. 用 openId 找到数据库中的团队成员记录。
 */
import { COOKIE_NAME } from "@shared/const";
import { ForbiddenError } from "@shared/_core/errors";
import { parse as parseCookieHeader } from "cookie";
import type { Request } from "express";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import { createSessionToken, sessionDurationMs, verifySessionToken, type SessionPayload } from "../auth/session";

const LAST_SIGN_IN_WRITE_INTERVAL_MS = 5 * 60 * 1000;

class SDKServer {
  /** 登录成功后签发会话；name 仅用于兼容旧调用面。 */
  async createSessionToken(
    openId: string,
    options: { expiresInMs?: number; name?: string; userId?: number; role?: "user" | "admin" } = {},
  ): Promise<string> {
    return createSessionToken(
      {
        openId,
        userId: options.userId ?? 0,
        name: options.name ?? "",
        role: options.role ?? "user",
        sessionVersion: 0,
      },
      { expiresInMs: options.expiresInMs ?? sessionDurationMs() },
    );
  }

  async signSession(payload: SessionPayload, options: { expiresInMs?: number } = {}): Promise<string> {
    return createSessionToken(payload, options);
  }

  async verifySession(token: string | undefined | null): Promise<SessionPayload | null> {
    return verifySessionToken(token);
  }

  private readToken(req: Request): string | undefined {
    const cookies = parseCookieHeader(req.headers.cookie ?? "");
    const cookieToken = cookies[COOKIE_NAME];
    if (cookieToken) return cookieToken;

    // 兼容部分内置浏览器（Safari ITP / WebView）拦截第三方 Cookie 的场景：
    // 前端可以把同一枚会话令牌放进 Authorization，但仍必须是本地签发的。
    const header = req.headers.authorization;
    if (typeof header === "string" && header.startsWith("Bearer ")) {
      return header.slice(7);
    }
    return undefined;
  }

  async authenticateRequest(req: Request): Promise<User> {
    const session = await verifySessionToken(this.readToken(req));
    if (!session) throw ForbiddenError("登录状态无效或已过期");

    const user = await db.getUserByOpenId(session.openId);
    if (!user) throw ForbiddenError("账号不存在或已停用");
    if ((user.sessionVersion ?? 0) !== session.sessionVersion) {
      throw ForbiddenError("登录状态已失效，请重新登录");
    }

    const last = user.lastSignedIn ? new Date(user.lastSignedIn).getTime() : 0;
    if (Date.now() - last > LAST_SIGN_IN_WRITE_INTERVAL_MS) {
      try {
        await db.touchLastSignedIn(user.id);
      } catch (error) {
        // 记录最近登录时间失败不应影响正常使用。
        console.warn("[Auth] Failed to update lastSignedIn", error);
      }
    }
    return user;
  }
}

export const sdk = new SDKServer();
