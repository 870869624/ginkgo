import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, eq, gt, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { COOKIE_NAME } from "@shared/const";
import { invites, members, users } from "../drizzle/schema";
import { router, publicProcedure, protectedProcedure } from "./_core/trpc";
import { getSessionCookieOptions } from "./_core/cookies";
import { ENV } from "./_core/env";
import { database } from "./hubAuth";
import { hashInvite } from "./auth/inviteToken";
import * as db from "./db";
import {
  hashPassword,
  normalizeEmail,
  normalizePassword,
  passwordPolicyError,
  verifyPassword,
} from "./auth/password";
import { createSessionToken, sessionDurationMs } from "./auth/session";
import { clientIp, createIpLimiter } from "./auth/ipLimiter";
import { toPublicUser } from "./auth/user";

const loginLimiter = createIpLimiter({
  windowMs: ENV.loginIpWindowMinutes * 60 * 1000,
  max: ENV.loginIpMaxAttempts,
});

const genericLoginError = "邮箱或密码不正确";

function ipKey(req: { headers: Record<string, unknown>; socket?: { remoteAddress?: string } }) {
  return clientIp(req.headers, req.socket?.remoteAddress);
}

async function issueSession(
  user: { id: number; openId: string; name: string | null; role: "user" | "admin"; sessionVersion?: number },
  res: Response,
  req: Request,
) {
  const token = await createSessionToken({
    openId: user.openId,
    userId: user.id,
    name: user.name ?? "",
    role: user.role,
    sessionVersion: user.sessionVersion ?? 0,
  });
  const maxAge = sessionDurationMs();
  res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge });
  return token;
}

function requireDatabase() {
  if (!ENV.databaseUrl) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "服务器尚未配置数据库，请联系管理员",
    });
  }
}

export const authRouter = router({
  status: publicProcedure.query(async () => {
    try {
      const admins = await db.countAdmins();
      return { needsAdmin: admins === 0, login: "password" as const };
    } catch {
      return { needsAdmin: false, login: "password" as const, database: "unavailable" as const };
    }
  }),

  me: publicProcedure.query(({ ctx }) => (ctx.user ? toPublicUser(ctx.user) : null)),

  login: publicProcedure
    .input(
      z.object({
        email: z.string().min(1).max(320),
        password: z.string().min(1).max(256),
        inviteToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireDatabase();
      const email = normalizeEmail(input.email);
      const ip = ipKey(ctx.req);
      const gate = loginLimiter.check(ip);
      if (!gate.allowed) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "登录尝试过于频繁，请稍后再试",
        });
      }

      const matches = await db.findUsersByEmail(email);
      if (matches.length !== 1) {
        loginLimiter.recordFailure(ip);
        if (matches.length > 1) {
          console.error("[Auth] Duplicate email accounts; login refused", email);
        }
        throw new TRPCError({ code: "UNAUTHORIZED", message: genericLoginError });
      }
      const user = matches[0]!;

      if (user.lockedUntil && user.lockedUntil > Date.now()) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `尝试次数过多，请 ${Math.ceil((user.lockedUntil - Date.now()) / 60000)} 分钟后再试`,
        });
      }

      const ok = await verifyPassword(normalizePassword(input.password), user.passwordHash);
      if (!ok) {
        loginLimiter.recordFailure(ip);
        const locked = await db.recordLoginFailure(
          user.id,
          ENV.loginMaxFailures,
          ENV.loginLockMinutes * 60 * 1000,
        );
        if (locked) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: `尝试次数过多，请 ${ENV.loginLockMinutes} 分钟后再试`,
          });
        }
        throw new TRPCError({ code: "UNAUTHORIZED", message: genericLoginError });
      }

      await db.clearLoginFailures(user.id);
      loginLimiter.reset(ip);

      // 邀请链接可在登录时一并兑换：只对已登录但尚未加入团队的账号生效。
      if (input.inviteToken) {
        try {
          await acceptInviteForUser(input.inviteToken, user.id);
        } catch (error) {
          if (!(error instanceof TRPCError) || error.code !== "BAD_REQUEST") throw error;
          // 邀请失效不应阻止本人登录自己的账号。
          console.warn("[Auth] Invite not applied on login:", error.message);
        }
      }

      await issueSession(user, ctx.res, ctx.req);
      await db.touchLastSignedIn(user.id);
      return { user: toPublicUser(user) };
    }),

  logout: publicProcedure.mutation(({ ctx }) => {
    ctx.res.clearCookie(COOKIE_NAME, { ...getSessionCookieOptions(ctx.req), maxAge: -1 });
    return { success: true } as const;
  }),

  changePassword: protectedProcedure
    .input(z.object({ currentPassword: z.string().max(256), newPassword: z.string().max(256) }))
    .mutation(async ({ ctx, input }) => {
      const policy = passwordPolicyError(input.newPassword);
      if (policy) throw new TRPCError({ code: "BAD_REQUEST", message: policy });
      const ok = await verifyPassword(normalizePassword(input.currentPassword), ctx.user.passwordHash);
      if (!ok) throw new TRPCError({ code: "BAD_REQUEST", message: "当前密码不正确" });
      const passwordHash = await hashPassword(normalizePassword(input.newPassword));
      const sessionVersion = await db.updatePasswordHash(ctx.user.id, passwordHash);
      await issueSession({ ...ctx.user, sessionVersion }, ctx.res, ctx.req);
      return { success: true } as const;
    }),

  /** 邀请链接 + 自助开通账号：管理员发链接，同事自己设置姓名、邮箱和密码。 */
  join: publicProcedure
    .input(
      z.object({
        token: z.string().regex(/^[a-f0-9]{64}$/),
        name: z.string().trim().min(1).max(60),
        email: z.string().trim().min(3).max(320),
        password: z.string().max(256),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireDatabase();
      const ip = ipKey(ctx.req);
      const gate = loginLimiter.check(ip);
      if (!gate.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "操作过于频繁，请稍后再试" });
      }
      // 先计数再处理：无效邀请、重复邮箱、密码不合格等失败请求都占用窗口额度。
      loginLimiter.recordFailure(ip);

      const email = normalizeEmail(input.email);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "请填写有效的邮箱地址" });
      }
      const policy = passwordPolicyError(input.password);
      if (policy) throw new TRPCError({ code: "BAD_REQUEST", message: policy });

      // 先用一次廉价查询确认邀请仍然有效，避免无效邀请触发昂贵的 scrypt。
      const tokenHash = hashInvite(input.token);
      const databaseHandle = await database();
      const activeInvite = (
        await databaseHandle
          .select()
          .from(invites)
          .where(
            and(
              eq(invites.tokenHash, tokenHash),
              isNull(invites.usedBy),
              gt(invites.expiresAt, Date.now()),
            ),
          )
          .limit(1)
      )[0];
      if (!activeInvite) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "邀请已失效或已被使用，请联系管理员获取新链接",
        });
      }

      const existing = await db.findUsersByEmail(email);
      if (existing.length > 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "该邮箱已注册，请直接登录后在页面中粘贴邀请链接",
        });
      }

      const passwordHash = await hashPassword(normalizePassword(input.password));
      const openId = `local:${randomUUID()}`;

      const created = await databaseHandle.transaction(async (tx) => {
        // 事务内再次按“未使用且未过期”做最终条件校验，防止并发重复兑换。
        const found = (
          await tx
            .select()
            .from(invites)
            .where(
              and(
                eq(invites.tokenHash, tokenHash),
                isNull(invites.usedBy),
                gt(invites.expiresAt, Date.now()),
              ),
            )
            .limit(1)
        )[0];
        if (!found) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "邀请已失效或已被使用，请联系管理员获取新链接",
          });
        }

        const [inserted] = await tx.insert(users).values({
          openId,
          name: input.name.trim(),
          email,
          passwordHash,
          loginMethod: "password",
          role: "user",
          lastSignedIn: new Date(),
        });
        const userId = Number(inserted.insertId);

        await tx.insert(members).values({ userId, role: "creator", joinedAt: Date.now() });
        const [claimed] = await tx
          .update(invites)
          .set({ usedBy: userId, usedAt: Date.now() })
          .where(and(eq(invites.id, found.id), isNull(invites.usedBy)));
        if (claimed.affectedRows !== 1) {
          throw new TRPCError({ code: "CONFLICT", message: "该邀请已被使用" });
        }
        return { id: userId, openId, name: input.name.trim(), email, role: "user" as const };
      });

      loginLimiter.reset(ip);
      await issueSession({ ...created, name: created.name, role: "user" }, ctx.res, ctx.req);
      return { success: true as const, user: { id: created.id, name: created.name, email: created.email } };
    }),
});

/**
 * 兑换邀请：已登录但尚未加入团队的账号使用。
 * 由 team.accept 与登录时携带邀请码两处共用。
 */
export async function acceptInviteForUser(token: string, userId: number) {
  const databaseHandle = await database();
  return databaseHandle.transaction(async (tx) => {
    const found = (
      await tx
        .select()
        .from(invites)
        .where(
          and(
            eq(invites.tokenHash, hashInvite(token)),
            isNull(invites.usedBy),
            gt(invites.expiresAt, Date.now()),
          ),
        )
        .limit(1)
    )[0];
    if (!found) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "邀请已失效或已被使用，请联系管理员获取新链接",
      });
    }
    const [claimed] = await tx
      .update(invites)
      .set({ usedBy: userId, usedAt: Date.now() })
      .where(and(eq(invites.id, found.id), isNull(invites.usedBy)));
    if (claimed.affectedRows !== 1) {
      throw new TRPCError({ code: "CONFLICT", message: "该邀请已被使用" });
    }
    await tx.insert(members).values({ userId, role: "creator", joinedAt: Date.now() });
    return { success: true as const };
  });
}
