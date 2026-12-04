#!/usr/bin/env node
/**
 * 为已有账号设置/重置密码（迁移旧站成员、或运维帮同事重置）。
 *
 *   ADMIN_PASSWORD=... pnpm auth:set-password --email creator@company.com
 *   pnpm auth:set-password --email creator@company.com --password '...'
 *
 * 只改密码与失败计数，不改角色、不动作品与权限。
 */
import "dotenv/config";
import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { createInterface } from "node:readline/promises";
import mysql from "mysql2/promise";
import { updateUserPassword } from "./lib/password-update.mjs";

const scrypt = promisify(scryptCallback);
const N = 16_384;

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--email") result.email = argv[++i];
    else if (argv[i] === "--password") result.password = argv[++i];
  }
  return result;
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password.normalize("NFKC"), salt, 64, { N, r: 8, p: 1 });
  return ["scrypt", N, 8, 1, salt.toString("base64url"), derived.toString("base64url")].join("$");
}

const args = parseArgs(process.argv.slice(2));
const email = (args.email || process.env.MEMBER_EMAIL || "").trim().toLowerCase();
let password = args.password || process.env.MEMBER_PASSWORD || "";

if (!process.env.DATABASE_URL) {
  console.error("缺少 DATABASE_URL");
  process.exit(1);
}
if (!email) {
  console.error("请用 --email 指定账号邮箱");
  process.exit(1);
}
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question(`为 ${email} 设置新密码：`);
  rl.close();
}
if (password.length < 8) {
  console.error("密码至少 8 位");
  process.exit(1);
}

const connection = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const [rows] = await connection.execute("SELECT id FROM users WHERE email = ? LIMIT 2", [email]);
  if (rows.length !== 1) {
    console.error(rows.length ? "该邮箱对应多个账号，请先清理" : "没有找到该邮箱账号；新成员请由管理员在工作台开通");
    process.exit(1);
  }
  const passwordHash = await hashPassword(password);
  // 同一条 UPDATE 递增 sessionVersion，撤销该账号此前签发的所有会话。
  await updateUserPassword(connection, { id: rows[0].id, passwordHash });
  console.log(`已更新密码：${email}`);
} finally {
  await connection.end();
}
