import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

process.env.SESSION_SECRET = "flow-test-secret-0123456789abcdef0123456789";
process.env.DATABASE_URL = "mysql://flow:flow@127.0.0.1:3306/flow_test";

type FakeUser = {
  id: number;
  openId: string;
  name: string | null;
  email: string | null;
  passwordHash: string | null;
  role: "user" | "admin";
  failedLogins: number;
  lockedUntil: number | null;
  sessionVersion: number;
  lastSignedIn: Date;
  createdAt: Date;
  updatedAt: Date;
  loginMethod?: string | null;
};

const state: {
  users: FakeUser[];
  invites: Array<{ id: string; tokenHash: string; createdBy: number; expiresAt: number; usedBy: number | null; usedAt: number | null }>;
  members: Array<{ userId: number; role: "admin" | "creator"; joinedAt: number }>;
  nextUserId: number;
} = { users: [], invites: [], members: [], nextUserId: 1 };

function rowsFor(table: unknown): unknown[] {
  if (table === tables.users) return state.users;
  if (table === tables.invites) {
    return state.invites.filter((invite) => invite.usedBy === null && invite.expiresAt > Date.now());
  }
  if (table === tables.members) return state.members;
  return [];
}

function fakeSelect() {
  return {
    from(table: unknown) {
      const dataset = rowsFor(table);
      return {
        where() {
          return { limit: () => Promise.resolve(dataset) };
        },
      };
    },
  };
}

const fakeDb = {
  select: fakeSelect,
  transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      select: fakeSelect,
      insert(table: unknown) {
        return {
          values(input: Record<string, unknown>) {
            if (table === tables.users) {
              const id = state.nextUserId++;
              state.users.push({
                id,
                openId: String(input.openId),
                name: (input.name as string) ?? null,
                email: (input.email as string) ?? null,
                passwordHash: (input.passwordHash as string) ?? null,
                role: (input.role as "user" | "admin") ?? "user",
                failedLogins: 0,
                lockedUntil: null,
                sessionVersion: 0,
                lastSignedIn: new Date(),
                createdAt: new Date(),
                updatedAt: new Date(),
              });
              return Promise.resolve([{ insertId: id }]);
            }
            if (table === tables.members) {
              state.members.push({
                userId: Number(input.userId),
                role: (input.role as "admin" | "creator") ?? "creator",
                joinedAt: Number(input.joinedAt ?? Date.now()),
              });
            }
            return Promise.resolve([{ insertId: 0 }]);
          },
        };
      },
      update(table: unknown) {
        let patch: Record<string, unknown> = {};
        return {
          set(input: Record<string, unknown>) {
            patch = input;
            return this;
          },
          where() {
            if (table === tables.invites) {
              const target = state.invites.find((invite) => invite.usedBy === null);
              if (!target) return Promise.resolve([{ affectedRows: 0 }]);
              target.usedBy = Number(patch.usedBy);
              target.usedAt = Number(patch.usedAt);
              return Promise.resolve([{ affectedRows: 1 }]);
            }
            return Promise.resolve([{ affectedRows: 1 }]);
          },
        };
      },
    }),
};

let tables: typeof import("../drizzle/schema");
let authRouter: typeof import("./authRouter")["authRouter"];
let password: typeof import("./auth/password");
let inviteToken: typeof import("./auth/inviteToken");

vi.mock("./db", () => ({
  getDb: async () => fakeDb,
  findUsersByEmail: async (email: string) => state.users.filter((user) => user.email === email),
  createUser: async () => 0,
  getUserByOpenId: async (openId: string) => state.users.find((user) => user.openId === openId),
  getUserById: async (id: number) => state.users.find((user) => user.id === id),
  touchLastSignedIn: async () => {},
  updatePasswordHash: async (id: number, hash: string) => {
    const target = state.users.find((user) => user.id === id);
    if (target) {
      target.passwordHash = hash;
      target.sessionVersion = (target.sessionVersion ?? 0) + 1;
    }
    return target?.sessionVersion ?? 0;
  },
  recordLoginFailure: async (id: number, max: number) => {
    const target = state.users.find((user) => user.id === id);
    if (!target) return null;
    target.failedLogins += 1;
    if (target.failedLogins >= max) {
      target.lockedUntil = Date.now() + 60_000;
      target.failedLogins = 0;
      return target.lockedUntil;
    }
    return null;
  },
  clearLoginFailures: async (id: number) => {
    const target = state.users.find((user) => user.id === id);
    if (target) {
      target.failedLogins = 0;
      target.lockedUntil = null;
    }
  },
  countAdmins: async () => state.users.filter((user) => user.role === "admin").length,
}));

vi.mock("./hubAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./hubAuth")>();
  return { ...actual, database: async () => fakeDb };
});

function fakeContext(user: unknown = null, ip = "127.0.0.1") {
  const cookies: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];
  return {
    cookies,
    ctx: {
      user,
      req: { headers: { origin: "http://localhost:3000", "x-forwarded-for": ip }, protocol: "http", socket: { remoteAddress: ip } },
      res: {
        cookie(name: string, value: string, options: Record<string, unknown>) {
          cookies.push({ name, value, options });
        },
        clearCookie() {},
      },
      requestId: "test",
    } as unknown,
  };
}

beforeEach(async () => {
  state.users = [];
  state.invites = [];
  state.members = [];
  state.nextUserId = 2;
  tables = await import("../drizzle/schema");
  authRouter = (await import("./authRouter")).authRouter;
  password = await import("./auth/password");
  inviteToken = await import("./auth/inviteToken");

  const hash = await password.hashPassword("TeamPass2026");
  state.users.push({
    id: 1,
    openId: "local:admin",
    name: "管理员",
    email: "admin@company.com",
    passwordHash: hash,
    role: "admin",
    failedLogins: 0,
    lockedUntil: null,
    sessionVersion: 0,
    lastSignedIn: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
});

describe("登录与邀请的真实路由流程", () => {
  it("正确密码签发 HttpOnly 会话，返回的用户信息不含密码哈希", async () => {
    const { ctx, cookies } = fakeContext();
    const caller = authRouter.createCaller(ctx as never);

    const result = await caller.login({ email: " ADMIN@company.com ", password: "TeamPass2026" });
    expect(result.user).toMatchObject({ id: 1, email: "admin@company.com", role: "admin" });
    expect(result.user).not.toHaveProperty("passwordHash");
    expect(cookies).toHaveLength(1);
    expect(cookies[0]!.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: expect.any(Number) });
  });

  it("错误密码统一提示，不泄露账号是否存在", async () => {
    const { ctx } = fakeContext();
    const caller = authRouter.createCaller(ctx as never);
    await expect(caller.login({ email: "admin@company.com", password: "wrong" })).rejects.toThrow("邮箱或密码不正确");
    await expect(caller.login({ email: "nobody@company.com", password: "wrong" })).rejects.toThrow("邮箱或密码不正确");
  });

  it("邀请链接可自助开通账号并加入团队，重复使用被拒绝", async () => {
    const token = "a".repeat(64);
    state.invites.push({
      id: "invite-1",
      tokenHash: inviteToken.hashInvite(token),
      createdBy: 1,
      expiresAt: Date.now() + 86_400_000,
      usedBy: null,
      usedAt: null,
    });

    const first = fakeContext();
    const caller = authRouter.createCaller(first.ctx as never);
    const joined = await caller.join({
      token,
      name: "小林",
      email: "creator@company.com",
      password: "CreatorPass2026",
    });
    expect(joined.success).toBe(true);
    expect(state.members.find((member) => member.userId === joined.user.id)?.role).toBe("creator");
    expect(first.cookies).toHaveLength(1);

    const second = fakeContext();
    await expect(
      authRouter.createCaller(second.ctx as never).join({
        token,
        name: "另一个人",
        email: "other@company.com",
        password: "OtherPass2026",
      }),
    ).rejects.toThrow(/已被使用|失效/);
  });

  it("过期邀请不能开通账号", async () => {
    const token = "b".repeat(64);
    state.invites.push({
      id: "invite-expired",
      tokenHash: inviteToken.hashInvite(token),
      createdBy: 1,
      expiresAt: Date.now() - 1000,
      usedBy: null,
      usedAt: null,
    });
    const { ctx } = fakeContext();
    await expect(
      authRouter.createCaller(ctx as never).join({
        token,
        name: "过期",
        email: "expired@company.com",
        password: "ExpiredPass2026",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("sessionVersion 不一致时，SDK 直接拒绝旧会话", async () => {
    const { sdk } = await import("./_core/sdk");
    const { createSessionToken } = await import("./auth/session");
    const { COOKIE_NAME } = await import("@shared/const");
    const token = await createSessionToken({
      openId: "local:admin",
      userId: 1,
      name: "管理员",
      role: "admin",
      sessionVersion: 0,
    });
    state.users[0]!.sessionVersion = 1;
    await expect(
      sdk.authenticateRequest({ headers: { cookie: `${COOKIE_NAME}=${token}` } } as never),
    ).rejects.toThrow(/登录状态已失效/);
  });

  it("改密后会话版本递增，旧会话令牌随之失效", async () => {
    const { ctx } = fakeContext(state.users[0]);
    const caller = authRouter.createCaller(ctx as never);
    const { createSessionToken, verifySessionToken } = await import("./auth/session");
    const before = await createSessionToken({ openId: "local:admin", userId: 1, name: "管理员", role: "admin", sessionVersion: 0 });

    await caller.changePassword({ currentPassword: "TeamPass2026", newPassword: "NewTeamPass2026" });
    expect(state.users[0]!.sessionVersion).toBe(1);

    const payload = await verifySessionToken(before);
    expect(payload?.sessionVersion).toBe(0);
  });

  it("弱口令与无密码账号被拒绝", async () => {
    await expect(
      authRouter.createCaller(fakeContext(state.users[0]).ctx as never).changePassword({
        currentPassword: "TeamPass2026",
        newPassword: "12345678",
      }),
    ).rejects.toThrow(/数字/);

    state.users[0]!.passwordHash = null;
    await expect(
      authRouter.createCaller(fakeContext().ctx as never).login({ email: "admin@company.com", password: "TeamPass2026" }),
    ).rejects.toThrow("邮箱或密码不正确");
  });

  it("同一邀请并发兑换只会成功一次", async () => {
    const token = "c".repeat(64);
    state.invites.push({
      id: "invite-concurrent",
      tokenHash: inviteToken.hashInvite(token),
      createdBy: 1,
      expiresAt: Date.now() + 86_400_000,
      usedBy: null,
      usedAt: null,
    });
    const attempts = await Promise.allSettled([
      authRouter.createCaller(fakeContext(null, "10.1.1.1").ctx as never).join({
        token,
        name: "并发甲",
        email: "race-a@company.com",
        password: "RacePass2026",
      }),
      authRouter.createCaller(fakeContext(null, "10.1.1.2").ctx as never).join({
        token,
        name: "并发乙",
        email: "race-b@company.com",
        password: "RacePass2026",
      }),
    ]);
    expect(attempts.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(state.invites[0]!.usedBy).not.toBeNull();
  });

  it("无效邀请重复请求会实际计入限流并最终拦截", async () => {
    const ip = "10.9.9.9";
    const token = "d".repeat(64);
    let blocked = false;
    for (let attempt = 0; attempt < 31; attempt++) {
      try {
        await authRouter.createCaller(fakeContext(null, ip).ctx as never).join({
          token,
          name: "无效邀请",
          email: `invalid-${attempt}@company.com`,
          password: "InvalidPass2026",
        });
      } catch (error) {
        if ((error as { code?: string }).code === "TOO_MANY_REQUESTS") {
          blocked = true;
          break;
        }
        expect((error as { code?: string }).code).toBe("BAD_REQUEST");
      }
    }
    expect(blocked).toBe(true);
  });

  it("登录失败达到上限后锁定", async () => {
    const { ctx } = fakeContext();
    const caller = authRouter.createCaller(ctx as never);
    for (let attempt = 0; attempt < 4; attempt++) {
      await expect(caller.login({ email: "admin@company.com", password: "bad" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    }
    await expect(caller.login({ email: "admin@company.com", password: "bad" })).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
  });
});
