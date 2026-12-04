import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { members, invites, users } from "../drizzle/schema";
import { router, protectedProcedure } from "./_core/trpc";
import { adminProcedure, database, membership } from "./hubAuth";
import { hashInvite } from "./auth/inviteToken";
import { acceptInviteForUser } from "./authRouter";
import * as db from "./db";
import { hashPassword, normalizeEmail, normalizePassword, passwordPolicyError } from "./auth/password";

export { hashInvite };

export const teamRouter = router({
  access: protectedProcedure.query(async ({ ctx }) => {
    const member = await membership(ctx.user);
    return { member, isAdmin: member?.role === "admin" };
  }),

  list: adminProcedure.query(async () => {
    const handle = await database();
    return handle
      .select({
        id: members.id,
        userId: members.userId,
        role: members.role,
        joinedAt: members.joinedAt,
        name: users.name,
        email: users.email,
      })
      .from(members)
      .leftJoin(users, eq(members.userId, users.id));
  }),

  invite: adminProcedure.mutation(async ({ ctx }) => {
    const handle = await database();
    const token = randomBytes(32).toString("hex");
    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
    await handle.insert(invites).values({
      id: randomUUID(),
      tokenHash: hashInvite(token),
      createdBy: ctx.user.id,
      expiresAt,
    });
    return { token, expiresAt };
  }),

  /** 已登录账号兑换邀请。未登录的同事走 auth.join（邀请 + 自助开通账号）。 */
  accept: protectedProcedure
    .input(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }))
    .mutation(async ({ ctx, input }) => {
      const existing = await membership(ctx.user);
      if (existing) return { success: true as const };
      return acceptInviteForUser(input.token, ctx.user.id);
    }),

  /** 管理员直接开通团队账号（不依赖同事自己注册），可指定创作者或管理员。 */
  createMember: adminProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(60),
        email: z.string().trim().min(3).max(320),
        password: z.string().max(256),
        role: z.enum(["creator", "admin"]).default("creator"),
      }),
    )
    .mutation(async ({ input }) => {
      const email = normalizeEmail(input.email);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "请填写有效的邮箱地址" });
      }
      const policy = passwordPolicyError(input.password);
      if (policy) throw new TRPCError({ code: "BAD_REQUEST", message: policy });

      const existing = await db.findUsersByEmail(email);
      if (existing.length > 0) {
        throw new TRPCError({ code: "CONFLICT", message: "该邮箱已存在账号" });
      }

      const passwordHash = await hashPassword(normalizePassword(input.password));
      const handle = await database();
      await handle.transaction(async (tx) => {
        const [inserted] = await tx.insert(users).values({
          openId: `local:${randomUUID()}`,
          name: input.name.trim(),
          email,
          passwordHash,
          loginMethod: "password",
          role: input.role === "admin" ? "admin" : "user",
          lastSignedIn: new Date(),
        });
        await tx.insert(members).values({
          userId: Number(inserted.insertId),
          role: input.role,
          joinedAt: Date.now(),
        });
      });
      return { success: true as const };
    }),
});
