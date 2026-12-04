#!/usr/bin/env node
/**
 * 导出已就绪素材的完整性清单，用于迁移后逐条核对。
 *
 *   pnpm export:manifest > manifest.csv
 *
 * 清单包含：素材 ID、所属作品、存储键、字节数、SHA-256。
 * 把原文件另行用 sha256sum / certutil 计算后与清单比对即可确认"原片未被改动"。
 */
import "dotenv/config";
import mysql from "mysql2/promise";

if (!process.env.DATABASE_URL) {
  console.error("缺少 DATABASE_URL");
  process.exit(1);
}

const connection = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const [rows] = await connection.query(
    `SELECT a.id, a.workId, a.kind, a.name, a.size, a.sha256, a.storageKey, a.createdAt
     FROM hub_assets a WHERE a.status = 'ready' ORDER BY a.createdAt ASC`,
  );
  const quote = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  console.log(["asset_id", "work_id", "kind", "filename", "size", "sha256", "storage_key", "created_at"].join(","));
  for (const row of rows) {
    console.log(
      [
        row.id,
        row.workId,
        row.kind,
        row.name,
        row.size,
        row.sha256 || "",
        row.storageKey,
        new Date(Number(row.createdAt)).toISOString(),
      ]
        .map(quote)
        .join(","),
    );
  }
  console.error(`已导出 ${rows.length} 条素材记录`);
} finally {
  await connection.end();
}
