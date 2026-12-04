import { int, mysqlEnum, mysqlTable, text, timestamp, varchar, bigint, json, uniqueIndex } from "drizzle-orm/mysql-core";
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"), email: varchar("email", { length: 320 }), loginMethod: varchar("loginMethod", { length: 64 }),
  // 国内版：团队账号密码（scrypt）。保留可空，便于迁移期存在无密码的历史账号。
  passwordHash: varchar("passwordHash", { length: 255 }),
  failedLogins: int("failedLogins").default(0).notNull(),
  lockedUntil: bigint("lockedUntil", { mode: "number" }),
  // 改密后 +1，使其他设备上已签发的会话立即失效
  sessionVersion: int("sessionVersion").default(0).notNull(),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});
export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export const members = mysqlTable("hub_members", {
  id: int("id").autoincrement().primaryKey(), userId: int("userId").notNull().unique(),
  role: mysqlEnum("role", ["admin", "creator"]).notNull().default("creator"),
  joinedAt: bigint("joinedAt", { mode: "number" }).notNull(),
});
export const invites = mysqlTable("hub_invites", {
  id: varchar("id", { length: 36 }).primaryKey(), tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  createdBy: int("createdBy").notNull(), expiresAt: bigint("expiresAt", { mode: "number" }).notNull(),
  usedBy: int("usedBy"), usedAt: bigint("usedAt", { mode: "number" }),
});
export const assets = mysqlTable("hub_assets", {
  id: varchar("id", { length: 36 }).primaryKey(), ownerId: int("ownerId").notNull(),
  workId: varchar("workId", { length: 36 }), storageKey: text("storageKey").notNull(),
  name: varchar("name", { length: 255 }).notNull(), mime: varchar("mime", { length: 128 }).notNull(),
  size: bigint("size", { mode: "number" }).notNull(), kind: mysqlEnum("kind", ["video", "cover"]).notNull(),
  status: mysqlEnum("status", ["initiated", "ready"]).notNull().default("initiated"),
  // 上传完成后按存储对象实际字节计算，用于迁移与下载后的完整性核对。
  sha256: varchar("sha256", { length: 64 }),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
});
export const works = mysqlTable("hub_works", {
  id: varchar("id", { length: 36 }).primaryKey(), creatorId: int("creatorId").notNull(),
  ip: varchar("ip", { length: 32 }).notNull(), episode: int("episode"), topic: varchar("topic", { length: 240 }).notNull(),
  scene: varchar("scene", { length: 32 }).notNull().default("life"), platform: varchar("platform", { length: 32 }).notNull(),
  notes: text("notes").notNull(), transcript: text("transcript"),
  status: mysqlEnum("status", ["draft", "processing", "needs_info", "ready", "approved"]).notNull().default("draft"),
  videoId: varchar("videoId", { length: 36 }).notNull(), coverId: varchar("coverId", { length: 36 }),
  duration: int("duration"), title: varchar("title", { length: 1000 }).notNull().default(""),
  body: text("body").notNull(), tags: json("tags").$type<string[]>().notNull(),
  summary: text("summary"), warnings: json("warnings").$type<string[]>().notNull(),
  revision: int("revision").notNull().default(0), skillVersion: varchar("skillVersion", { length: 32 }).notNull().default("1.0"),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(), updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
});
export const versions = mysqlTable("hub_versions", {
  id: int("id").autoincrement().primaryKey(), workId: varchar("workId", { length: 36 }).notNull(),
  revision: int("revision").notNull(), authorId: int("authorId").notNull(), source: mysqlEnum("source", ["ai", "manual"]).notNull(),
  title: varchar("title", { length: 1000 }).notNull(), body: text("body").notNull(),
  tags: json("tags").$type<string[]>().notNull(), createdAt: bigint("createdAt", { mode: "number" }).notNull(),
}, (t) => [uniqueIndex("work_revision").on(t.workId,t.revision)]);
