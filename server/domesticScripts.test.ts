import { describe, expect, it } from "vitest";
import {
  ADMIN_RESET_SQL,
  PASSWORD_UPDATE_SQL,
  resetAdminPassword,
  updateUserPassword,
} from "../scripts/lib/password-update.mjs";

describe("运维改密脚本的会话撤销", () => {
  it("set-password 在同一条 UPDATE 中递增 sessionVersion", async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const connection = {
      execute: async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        return [{}];
      },
    };
    await updateUserPassword(connection, { id: 7, passwordHash: "scrypt$hash" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sql).toContain("sessionVersion = sessionVersion + 1");
    expect(calls[0]!.sql).not.toMatch(/SET[^;]*sessionVersion\s*=\s*\?/i);
    expect(calls[0]!.params).toEqual(["scrypt$hash", 7]);
  });

  it("init-admin --reset 重设管理员时同样撤销旧会话", async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const connection = {
      execute: async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        return [{}];
      },
    };
    await resetAdminPassword(connection, { id: 3, passwordHash: "scrypt$new" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sql).toContain("role = 'admin'");
    expect(calls[0]!.sql).toContain("sessionVersion = sessionVersion + 1");
    expect(calls[0]!.params).toEqual(["scrypt$new", 3]);
  });

  it("两条语句都保留固定 WHERE id，不做全表更新", () => {
    expect(PASSWORD_UPDATE_SQL).toContain("WHERE id = ?");
    expect(ADMIN_RESET_SQL).toContain("WHERE id = ?");
  });
});
