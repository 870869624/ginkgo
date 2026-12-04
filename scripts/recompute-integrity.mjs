#!/usr/bin/env node
/**
 * 迁移/上线后重建素材完整性记录：逐个读取存储对象，写回真实大小与 SHA-256。
 *
 *   pnpm integrity:recompute
 *
 * 输出每个素材的核对结果；大小与数据库记录不一致时以 ❌ 标出并以非 0 退出，
 * 便于在切换正式站前发现漏传、截断或错传。
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import mysql from "mysql2/promise";

const driver = (process.env.STORAGE_DRIVER || "local").toLowerCase();
const bucket = process.env.S3_BUCKET || "";
const localRoot = path.resolve(process.env.STORAGE_LOCAL_DIR || "./data/storage");

function localPath(key) {
  const resolved = path.resolve(localRoot, key);
  if (!resolved.startsWith(localRoot + path.sep)) throw new Error(`非法存储键：${key}`);
  return resolved;
}

let s3 = null;
let GetObjectCommand;
let HeadObjectCommand;
if (driver === "s3") {
  const sdk = await import("@aws-sdk/client-s3");
  GetObjectCommand = sdk.GetObjectCommand;
  HeadObjectCommand = sdk.HeadObjectCommand;
  s3 = new sdk.S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION || "us-east-1",
    forcePathStyle: (process.env.S3_FORCE_PATH_STYLE || "true") !== "false",
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    },
  });
}

async function readObject(key) {
  if (driver === "s3") {
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    const body = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return { size: Number(head.ContentLength || 0), stream: body.Body };
  }
  const info = await stat(localPath(key));
  return { size: info.size, stream: createReadStream(localPath(key)) };
}

async function sha256Of(stream) {
  const hash = createHash("sha256");
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest("hex");
}

if (!process.env.DATABASE_URL) {
  console.error("缺少 DATABASE_URL");
  process.exit(1);
}

const connection = await mysql.createConnection(process.env.DATABASE_URL);
let failures = 0;
let checked = 0;
try {
  const [rows] = await connection.query(
    "SELECT id, storageKey, size, sha256, status FROM hub_assets WHERE status = 'ready' ORDER BY createdAt ASC",
  );
  console.log(`共 ${rows.length} 个已就绪素材，存储驱动：${driver}`);
  for (const row of rows) {
    checked++;
    try {
      const object = await readObject(row.storageKey);
      const digest = await sha256Of(object.stream);
      const sizeOk = Number(row.size) === object.size;
      const hashOk = !row.sha256 || row.sha256 === digest;
      if (!sizeOk || !hashOk) failures++;
      console.log(
        `${sizeOk && hashOk ? "✅" : "❌"} ${row.id} size=${object.size}${sizeOk ? "" : ` (记录 ${row.size})`} sha256=${digest}${hashOk ? "" : " (与记录不一致)"}`,
      );
      await connection.execute("UPDATE hub_assets SET sha256 = ?, size = ? WHERE id = ?", [digest, object.size, row.id]);
    } catch (error) {
      failures++;
      console.log(`❌ ${row.id} 读取失败：${error.message}`);
    }
  }
} finally {
  await connection.end();
}

console.log(`\n核对完成：${checked} 个，异常 ${failures} 个。`);
process.exit(failures ? 1 : 0);
