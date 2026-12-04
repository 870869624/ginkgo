import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { InsertUser, users } from "../drizzle/schema";
import { ENV } from "./_core/env";

let _db: ReturnType<typeof drizzle> | null = null;

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function closeDb() {
  const db = _db as unknown as { $client?: { end?: () => Promise<void> } } | null;
  if (db?.$client?.end) await db.$client.end();
  _db = null;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) throw new Error("数据库暂不可用");

  const values: InsertUser = { openId: user.openId };
  const updateSet: Record<string, unknown> = {};

  const textFields = ["name", "email", "loginMethod", "passwordHash"] as const;
  for (const field of textFields) {
    if (user[field] === undefined) continue;
    values[field] = user[field] as never;
    updateSet[field] = user[field] as never;
  }
  if (user.lastSignedIn !== undefined) {
    values.lastSignedIn = user.lastSignedIn;
    updateSet.lastSignedIn = user.lastSignedIn;
  }
  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  }
  if (!values.lastSignedIn) values.lastSignedIn = new Date();
  if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();

  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return rows[0];
}

export async function getUserById(id: number) {
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0];
}

/** 登录只按规范化后的邮箱查找；重复邮箱视为配置错误，由调用方提示联系管理员。 */
export async function findUsersByEmail(email: string) {
  const db = await getDb();
  if (!db) throw new Error("数据库暂不可用");
  return db.select().from(users).where(eq(users.email, email)).limit(3);
}

export async function createUser(input: {
  openId: string;
  name: string;
  email: string;
  passwordHash: string;
  role?: "user" | "admin";
}) {
  const db = await getDb();
  if (!db) throw new Error("数据库暂不可用");
  const [result] = await db.insert(users).values({
    openId: input.openId,
    name: input.name,
    email: input.email,
    passwordHash: input.passwordHash,
    role: input.role ?? "user",
    loginMethod: "password",
    lastSignedIn: new Date(),
  });
  return Number(result.insertId);
}

export async function touchLastSignedIn(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, id));
}

export async function updatePasswordHash(id: number, passwordHash: string) {
  const db = await getDb();
  if (!db) throw new Error("数据库暂不可用");
  await db
    .update(users)
    .set({ passwordHash, failedLogins: 0, lockedUntil: null, sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, id));
  const updated = await getUserById(id);
  return updated?.sessionVersion ?? 0;
}

/**
 * 登录失败累计。连续失败达到上限后锁定一段时间。
 * 放在数据库里，多实例部署时同样生效（不依赖单进程内存）。
 */
export async function recordLoginFailure(
  id: number,
  maxFailures: number,
  lockMs: number,
): Promise<number | null> {
  const db = await getDb();
  if (!db) throw new Error("数据库暂不可用");
  await db
    .update(users)
    .set({ failedLogins: sql`${users.failedLogins} + 1` })
    .where(eq(users.id, id));
  const current = await getUserById(id);
  const failures = current?.failedLogins ?? 0;
  if (failures >= maxFailures) {
    const lockedUntil = Date.now() + lockMs;
    await db.update(users).set({ lockedUntil, failedLogins: 0 }).where(eq(users.id, id));
    return lockedUntil;
  }
  return null;
}

export async function clearLoginFailures(id: number) {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, id));
}

export async function countAdmins() {
  const db = await getDb();
  if (!db) throw new Error("数据库暂不可用");
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.role, "admin"));
  return rows.length;
}
