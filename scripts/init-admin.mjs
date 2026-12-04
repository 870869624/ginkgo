#!/usr/bin/env node
/**
 * 初始化国内版管理员账号（不依赖任何平台）。
 *
 *   pnpm auth:init-admin --email admin@company.com --name 管理员
 *   密码通过环境变量提供：ADMIN_PASSWORD=... pnpm auth:init-admin --email ...
 *   或交互输入（不会回显）。
 *
 * 已存在同邮箱账号时默认拒绝；用 --reset 可重设密码并提升为管理员。
 */
import "dotenv/config";
import { randomBytes, randomUUID, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { createInterface } from "node:readline/promises";
import mysql from "mysql2/promise";
import { resetAdminPassword } from "./lib/password-update.mjs";

const scrypt = promisify(scryptCallback);
const N = 16_384;
const R = 8;
const P = 1;

function parseArgs(argv) {
  const result = { reset: false };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key === "--reset") result.reset = true;
    else if (key === "--email") result.email = argv[++i];
    else if (key === "--name") result.name = argv[++i];
    else if (key === "--password") result.password = argv[++i];
  }
  return result;
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password.normalize("NFKC"), salt, 64, { N, r: R, p: P });
  return ["scrypt", N, R, P, salt.toString("base64url"), derived.toString("base64url")].join("$");
}

function policyError(password) {
  if (!password || password.length < 8) return "密码至少 8 位";
  if (password.length > 128) return "密码不能超过 128 位";
  if (/^(.)\1+$/.test(password)) return "密码不能全部是同一个字符";
  if (/^\d+$/.test(password)) return "密码不能全部是数字";
  return null;
}

const args = parseArgs(process.argv.slice(2));
const email = (args.email || process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const name = (args.name || process.env.ADMIN_NAME || "管理员").trim();

if (!process.env.DATABASE_URL) {
  console.error("缺少 DATABASE_URL。请先在 .env 中配置数据库连接。");
  process.exit(1);
}
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error("请用 --email 指定管理员邮箱，例如：pnpm auth:init-admin --email admin@company.com");
  process.exit(1);
}

let password = args.password || process.env.ADMIN_PASSWORD || "";
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question(`为 ${email} 设置密码（至少 8 位）：`);
  rl.close();
}
const policy = policyError(password);
if (policy) {
  console.error(`密码不符合要求：${policy}`);
  process.exit(1);
}

const connection = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const [tables] = await connection.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('users','hub_members')",
  );
  const names = tables.map((row) => row.table_name || row.TABLE_NAME);
  if (!names.includes("users") || !names.includes("hub_members")) {
    console.error("数据表不存在，请先执行 pnpm db:migrate。");
    process.exit(1);
  }

  const [existing] = await connection.execute("SELECT id FROM users WHERE email = ? LIMIT 2", [email]);
  if (existing.length > 1) {
    console.error("数据库中该邮箱对应多个账号，请先清理重复账号再执行。");
    process.exit(1);
  }

  const passwordHash = await hashPassword(password);

  if (existing.length === 1) {
    if (!args.reset) {
      console.error("该邮箱已有账号。如确认要重设密码并设为管理员，请加 --reset。");
      process.exit(1);
    }
    const id = existing[0].id;
    // 重设密码/提升角色时同一条 UPDATE 递增 sessionVersion，旧会话立即失效。
    await resetAdminPassword(connection, { id, passwordHash });
    await connection.execute(
      "INSERT INTO hub_members (userId, role, joinedAt) VALUES (?, 'admin', ?) ON DUPLICATE KEY UPDATE role = 'admin'",
      [id, Date.now()],
    );
    console.log(`已重设管理员密码：${email}（用户 ID ${id}）`);
  } else {
    const openId = `local:${randomUUID()}`;
    const [inserted] = await connection.execute(
      "INSERT INTO users (openId, name, email, passwordHash, loginMethod, role, failedLogins, createdAt, updatedAt, lastSignedIn) VALUES (?, ?, ?, ?, 'password', 'admin', 0, NOW(), NOW(), NOW())",
      [openId, name, email, passwordHash],
    );
    const id = inserted.insertId;
    await connection.execute(
      "INSERT INTO hub_members (userId, role, joinedAt) VALUES (?, 'admin', ?) ON DUPLICATE KEY UPDATE role = 'admin'",
      [id, Date.now()],
    );
    console.log(`已创建管理员账号：${email}（用户 ID ${id}）`);
  }
  console.log("请登录后立即在账号设置中修改初始密码，并通过“团队”页为其他同事开通账号。");
} finally {
  await connection.end();
}
