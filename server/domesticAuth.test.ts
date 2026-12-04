import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// ENV 在模块加载时读取环境变量，因此必须在动态 import 之前设置。
process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef0123456789";
process.env.SESSION_MAX_AGE_DAYS = "1";

let password: typeof import("./auth/password");
let session: typeof import("./auth/session");
let limiter: typeof import("./auth/ipLimiter");
let user: typeof import("./auth/user");

beforeAll(async () => {
  password = await import("./auth/password");
  session = await import("./auth/session");
  limiter = await import("./auth/ipLimiter");
  user = await import("./auth/user");
});

afterAll(() => {
  delete process.env.SESSION_SECRET;
});

describe("团队账号密码", () => {
  it("哈希后可验证，错误密码与畸形记录都拒绝", async () => {
    const hash = await password.hashPassword("Ginkgo2026!");
    expect(hash.startsWith("scrypt$16384$8$1$")).toBe(true);
    expect(await password.verifyPassword("Ginkgo2026!", hash)).toBe(true);
    expect(await password.verifyPassword("Ginkgo2026?", hash)).toBe(false);
    expect(await password.verifyPassword("Ginkgo2026!", "plain-text-password")).toBe(false);
    expect(await password.verifyPassword("Ginkgo2026!", null)).toBe(false);
  });

  it("相同密码两次哈希结果不同（随机盐）", async () => {
    const a = await password.hashPassword("TeamPass123");
    const b = await password.hashPassword("TeamPass123");
    expect(a).not.toBe(b);
    expect(await password.verifyPassword("TeamPass123", b)).toBe(true);
  });

  it("密码策略覆盖弱口令但不限制正常中文密码", () => {
    expect(password.passwordPolicyError("short")).toMatch(/8/);
    expect(password.passwordPolicyError("123456789")).toMatch(/数字/);
    expect(password.passwordPolicyError("aaaaaaaa")).toMatch(/同一个字符/);
    expect(password.passwordPolicyError("password")).toMatch(/常见/);
    expect(password.passwordPolicyError("团队创作2026")).toBeNull();
  });

  it("邮箱规范化统一大小写与空白", () => {
    expect(password.normalizeEmail("  Creator@Company.COM ")).toBe("creator@company.com");
  });
});

describe("本地会话", () => {
  it("签发的会话能验回用户，篡改的令牌被拒绝", async () => {
    const token = await session.createSessionToken({
      openId: "local:abc",
      userId: 12,
      name: "小林",
      role: "user",
      sessionVersion: 3,
    });
    expect(await session.verifySessionToken(token)).toMatchObject({
      openId: "local:abc",
      userId: 12,
      name: "小林",
      role: "user",
      sessionVersion: 3,
    });

    const tampered = token.slice(0, -2) + (token.endsWith("a") ? "bb" : "aa");
    expect(await session.verifySessionToken(tampered)).toBeNull();
    expect(await session.verifySessionToken("")).toBeNull();
  });

  it("过期会话不通过", async () => {
    const token = await session.createSessionToken(
      { openId: "local:abc", userId: 1, name: "A", role: "admin", sessionVersion: 0 },
      { expiresInMs: -1000 },
    );
    expect(await session.verifySessionToken(token)).toBeNull();
  });
});

describe("登录尝试节流", () => {
  it("窗口内超过上限则拒绝，窗口滑过后恢复", () => {
    const gate = limiter.createIpLimiter({ windowMs: 60_000, max: 2 });
    const now = 1_000_000;
    gate.recordFailure("1.1.1.1", now);
    gate.recordFailure("1.1.1.1", now + 1000);
    const blocked = gate.check("1.1.1.1", now + 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
    expect(gate.check("1.1.1.1", now + 61_001).allowed).toBe(true);
  });

  it("只取最靠近应用的一跳 IP", () => {
    expect(limiter.clientIp({ "x-forwarded-for": "10.0.0.1, 172.16.0.2" }, "127.0.0.1")).toBe("10.0.0.1");
    expect(limiter.clientIp({}, "127.0.0.1")).toBe("127.0.0.1");
  });
});

describe("对外用户信息", () => {
  it("绝不返回密码哈希与锁定状态", () => {
    const publicUser = user.toPublicUser({
      id: 1,
      openId: "local:abc",
      name: "小林",
      email: "a@b.com",
      loginMethod: "password",
      passwordHash: "scrypt$...",
      failedLogins: 3,
      lockedUntil: 123,
      role: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    });
    expect(publicUser).not.toHaveProperty("passwordHash");
    expect(publicUser).not.toHaveProperty("lockedUntil");
    expect(publicUser).toMatchObject({ id: 1, name: "小林", role: "user" });
  });
});
